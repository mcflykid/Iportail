// Client Plex de l’app Musique, côté serveur uniquement (#704).
// - Le jeton Plex reste ici : il part dans l’en-tête X-Plex-Token vers le serveur Plex configuré, jamais dans une URL,
//   une réponse, un journal ou un cache. Les textes reçus qui le contiendraient sont vidés.
// - La destination est l’origine exacte de PLEX_URL : adresses résolues vérifiées et épinglées, aucune redirection,
//   TLS vérifié (transport privé commun, server/prive/sources/destinations.js).
// - Seules les bibliothèques musicales (sections « artist ») sont lues, en privé comme en public. Un identifiant n’est
//   accepté que s’il a été rencontré dans une liste de la même vue (artiste → albums → titres) : le navigateur ne peut
//   pas désigner un film, une photo ou un fichier arbitraire.
// - Vue publique : les identifiants internes Plex ne sortent pas ; chaque élément reçoit un identifiant opaque signé
//   (HMAC d’une clé tirée au démarrage).
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { Readable } from 'node:stream';
import { creerTransportPrive, origineService } from '../../server/prive/sources/destinations.js';
import { lireCorps } from '../../server/prive/sources/http.js';
import { lireSecret } from '../../server/medias/secret.js';
import { reunirSignaux } from '../../server/sources/annulation.js';

export const ID = /^[1-9]\d{0,11}$/;
export const ID_OPAQUE = /^[A-Za-z0-9_-]{22}$/;
const CHEMIN_IMAGE = /^\/library\/metadata\/\d{1,12}\/(?:thumb|art)\/\d{1,16}$/;
const CHEMIN_PARTIE = /^\/library\/parts\/\d{1,12}\/(?:\d{1,16}\/)?file\.[A-Za-z0-9]{1,8}$/;
const LIMITE_JSON = 4 * 1024 * 1024;
const LIMITE_IMAGE = 768 * 1024;
const PAGE_ARTISTES = 500;
export const MAX_ARTISTES = 5000;
const MAX_REFERENCES = 50_000;
const DUREE_SECTIONS = 5 * 60_000;
// Vue « Titres », lecture aléatoire et derniers albums (#887) : tout est borné.
export const MAX_TITRES = 30_000;        // au-delà, la liste est annoncée comme tronquée
const PAGE_PLEX_TITRES = 1000;
export const PAGE_TITRES = 100;          // titres envoyés au navigateur par demande
export const MAX_ALEATOIRE = 500;
export const MAX_RECENTS = 12;
const DELAI_TITRES = 45_000;             // relecture complète de la bibliothèque
const INTERVALLE_RELECTURE = 60_000;     // « Actualiser » ne la relit pas plus souvent
export const TRIS = Object.freeze(['nom', 'artiste', 'ajout']);
// Champs lourds inutiles à la liste des titres.
const SANS_DETAILS = 'excludeElements=Media,Genre,Mood,Country,Style,Collection&excludeFields=summary';
const plier = (valeur) => valeur.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr');
const ordre = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
const COMPARER = {
  nom: (a, b) => ordre.compare(a.titre, b.titre) || ordre.compare(a.artiste, b.artiste),
  artiste: (a, b) => ordre.compare(a.artiste, b.artiste) || ordre.compare(a.album, b.album) || ordre.compare(a.titre, b.titre),
  ajout: (a, b) => b.ajout - a.ajout,
};
const idPlex = (valeur) => (ID.test(String(valeur ?? '')) ? String(valeur) : null);
// Listes Plex (artistes, albums, titres) gardées en mémoire pour rouvrir l’app sans attendre Plex : durée, nombre
// d’entrées et taille totale bornés. Jamais de flux, de jaquette ni de jeton ; une réponse qui contiendrait le jeton
// n’est pas gardée. « Actualiser » relit Plex (en-tête Cache-Control: no-cache).
export const CACHE_LISTES = Object.freeze({ duree: 30 * 60_000, entrees: 64, octets: 16 * 1024 * 1024 });
// Formats lus directement par les navigateurs, d’après le conteneur déclaré par Plex. Le type renvoyé au navigateur
// vient de cette table, jamais de l’en-tête du serveur Plex.
export const FORMATS = Object.freeze({
  mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac',
  ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav',
});

const refus = (statut, message) => Object.assign(new Error(message), { statut });

// Texte affichable : le jeton n’apparaît jamais, les caractères de contrôle sont retirés, la longueur est bornée.
export function texte(valeur, secret, max = 160) {
  if (typeof valeur !== 'string') return '';
  if (secret && (valeur.includes(secret) || valeur.includes(encodeURIComponent(secret)))) return '';
  return valeur.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

const entier = (valeur, min, max) => {
  const n = typeof valeur === 'string' && /^\d{1,12}$/.test(valeur) ? Number(valeur) : valeur;
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
};
const imageValide = (...chemins) => chemins.find((c) => typeof c === 'string' && CHEMIN_IMAGE.test(c)) ?? null;

// lireAcces() → { url, jeton, fichier } relu à chaque appel : un changement dans le coffre est pris en compte
// sans redémarrage, et les références de l’ancien serveur sont alors oubliées.
export function creerClientPlex({ lireAcces, transport = creerTransportPrive, resoudre , cache: bornesCache } = {}) {
  const cache = { ...CACHE_LISTES, ...bornesCache };
  let courant = null;

  function configuration() {
    const { url, jeton, fichier } = lireAcces?.() ?? {};
    if (!url || (!jeton?.trim?.() && !fichier)) return null;
    const cle = [url, jeton, fichier].join('\n');
    if (courant?.cle !== cle) {
      // Pas de chemin, d’identifiants ni de paramètres dans l’adresse : seule l’origine compte.
      let base = null;
      try {
        const u = new URL(url);
        if (origineService(url) && !u.username && !u.password && !u.search && !u.hash) base = u.href.replace(/\/$/, '');
      } catch { /* adresse invalide */ }
      courant = { cle, base, jeton, fichier, generation: (courant?.generation ?? 0) + 1, sections: null,
        appeler: base ? transport(base, { delai: 60 * 60_000, ...(resoudre && { resoudre }) }) : null };
    }
    return courant;
  }

  async function demander(etat, chemin, { accepte, signal, headers = {}, methode = 'GET' }) {
    if (!etat.base || !etat.appeler) throw refus(503, 'Adresse Plex invalide');
    const secret = await lireSecret(etat.jeton, etat.fichier).catch(() => { throw refus(503, 'Jeton Plex indisponible'); });
    const reponse = await etat.appeler(etat.base + chemin, {
      method: methode, signal,
      headers: { accept: accepte, 'X-Plex-Token': secret, 'X-Plex-Product': 'Iportail', 'X-Plex-Client-Identifier': 'iportail-musique', ...headers },
    }).catch((cause) => { throw signal?.aborted ? cause : refus(503, 'Plex indisponible'); });
    return { reponse, secret };
  }

  // `annulation` : signal de l’appelant (navigateur parti) ; un signal déjà annulé n’envoie rien à Plex.
  async function json(etat, chemin, annulation) {
    if (annulation?.aborted) throw refus(499, 'Annulé');
    const controle = new AbortController();
    const signal = reunirSignaux([AbortSignal.timeout(8000), controle.signal, ...(annulation ? [annulation] : [])]);
    try {
      const { reponse, secret } = await demander(etat, chemin, { accepte: 'application/json', signal });
      const type = reponse.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
      if (reponse.status === 404) throw refus(404, 'Introuvable');
      if (!reponse.ok || type !== 'application/json' || Number(reponse.headers.get('content-length')) > LIMITE_JSON) {
        throw refus(503, 'Réponse Plex refusée');
      }
      const corps = await lireCorps(reponse.body, LIMITE_JSON);
      const conteneur = JSON.parse(corps)?.MediaContainer;
      if (!conteneur || typeof conteneur !== 'object') throw refus(503, 'Réponse Plex invalide');
      return { conteneur, secret, taille: Buffer.byteLength(corps), avecJeton: corps.includes(secret) || corps.includes(encodeURIComponent(secret)) };
    } catch (erreur) {
      throw erreur?.statut ? erreur : refus(503, 'Plex indisponible');
    } finally {
      controle.abort();
    }
  }

  // Liste Plex lue à travers le cache (clé : génération de la configuration + chemin). `frais` : relit Plex.
  const listes = new Map();
  let octetsListes = 0;
  async function liste(etat, chemin, frais = false) {
    const cle = etat.generation + ' ' + chemin;
    const garde = listes.get(cle);
    if (garde && !frais && Date.now() < garde.expiration) {
      listes.delete(cle);
      listes.set(cle, garde);   // replacée en fin : les entrées les moins récemment lues partent les premières
      const secret = await lireSecret(etat.jeton, etat.fichier).catch(() => { throw refus(503, 'Jeton Plex indisponible'); });
      return { conteneur: garde.conteneur, secret, lu: garde.expiration - cache.duree };
    }
    // Une relecture qui échoue laisse l’ancienne entrée en place ; une relecture réussie la remplace.
    const { conteneur, secret, taille, avecJeton } = await json(etat, chemin);
    if (listes.get(cle)) { octetsListes -= listes.get(cle).taille; listes.delete(cle); }
    if (!avecJeton && taille <= cache.octets) {
      listes.set(cle, { conteneur, taille, expiration: Date.now() + cache.duree });
      octetsListes += taille;
      for (const [ancienne, entree] of listes) {
        if (listes.size <= cache.entrees && octetsListes <= cache.octets) break;
        listes.delete(ancienne);
        octetsListes -= entree.taille;
      }
    }
    return { conteneur, secret, lu: Date.now() };
  }

  // Bibliothèques musicales du serveur (type « artist »), relues toutes les 5 minutes : [{ id, titre }].
  async function sectionsMusique(etat, frais = false) {
    if (!frais && etat.sections && Date.now() < etat.sections.expiration) return etat.sections.liste;
    const { conteneur, secret } = await json(etat, '/library/sections');
    const liste = (Array.isArray(conteneur.Directory) ? conteneur.Directory : [])
      .filter((s) => s?.type === 'artist' && ID.test(String(s.key ?? '')))
      .map((s) => ({ id: String(s.key), titre: texte(s.title, secret, 80) || 'Musique' }));
    etat.sections = { liste, expiration: Date.now() + DUREE_SECTIONS };
    return liste;
  }

  // Tous les titres des bibliothèques musicales, sous une forme réduite, partagés par les deux vues. Une seule relecture à
  // la fois : les demandes simultanées attendent la même.
  let catalogue = null;
  async function lireCatalogue(etat) {
    const annulation = AbortSignal.timeout(DELAI_TITRES);
    const titres = [];
    let tronque = false;
    for (const { id: section } of await sectionsMusique(etat)) {
      for (let debut = 0; !tronque; debut += PAGE_PLEX_TITRES) {
        const { conteneur, secret } = await json(etat, `/library/sections/${section}/all?type=10&${SANS_DETAILS}`
          + `&X-Plex-Container-Start=${debut}&X-Plex-Container-Size=${PAGE_PLEX_TITRES}`, annulation);
        const page = Array.isArray(conteneur.Metadata) ? conteneur.Metadata : [];
        for (const m of page) {
          const cle = idPlex(m?.ratingKey);
          if (!cle || m.type !== 'track') continue;
          if (titres.length === MAX_TITRES) { tronque = true; break; }
          const titre = texte(m.title, secret) || 'Titre sans nom';
          const artiste = texte(m.originalTitle, secret) || texte(m.grandparentTitle, secret);
          const album = texte(m.parentTitle, secret);
          titres.push({ cle, section, titre, artiste, album, albumCle: idPlex(m.parentRatingKey), artisteCle: idPlex(m.grandparentRatingKey),
            image: imageValide(m.parentThumb, m.thumb), duree: entier(m.duration, 0, 24 * 3_600_000),
            ajout: entier(m.addedAt, 0, 1e11) ?? 0, cherche: plier(`${titre}\n${artiste}\n${album}`) });
        }
        const total = entier(conteneur.totalSize, 0, 1e7);
        if (page.length < PAGE_PLEX_TITRES || (total !== null && debut + page.length >= total)) break;
      }
    }
    return { titres, tronque, ordres: new Map() };
  }
  async function tousLesTitres(etat, frais) {
    const age = catalogue?.lu ? Date.now() - catalogue.lu : Infinity;
    const perime = catalogue?.generation !== etat.generation || (catalogue.lu && (age >= cache.duree || (frais && age >= INTERVALLE_RELECTURE)));
    if (perime) {
      const nouveau = { generation: etat.generation, lu: 0 };
      nouveau.promesse = lireCatalogue(etat).then((contenu) => Object.assign(nouveau, contenu, { lu: Date.now() }))
        .catch((erreur) => { if (catalogue === nouveau) catalogue = null; throw erreur; });
      catalogue = nouveau;
    }
    return catalogue.promesse;
  }

  // Une vue : son périmètre de bibliothèques et sa façon de nommer les éléments.
  // Périmètre : toutes les bibliothèques musicales. opaque : identifiants signés au lieu des identifiants Plex.
  function creerVue({ opaque = false } = {}) {
    const cleSignature = randomBytes(32);
    let references = new Map(), generation = 0;

    function etatCourant() {
      const etat = configuration();
      if (etat && etat.generation !== generation) { references = new Map(); generation = etat.generation; }
      return etat;
    }
    const autorisees = async (etat, frais) => new Set((await sectionsMusique(etat, frais)).map((s) => s.id));
    function nommer(type, cle, section, image) {
      const id = opaque ? createHmac('sha256', cleSignature).update(type + ':' + cle).digest('base64url').slice(0, 22) : cle;
      if (!references.has(id) && references.size >= MAX_REFERENCES) references.delete(references.keys().next().value);
      // Un élément renommé sans jaquette (artiste cité par un titre) garde celle de sa liste.
      references.set(id, { type, cle, section, image: image ?? references.get(id)?.image ?? null });
      return id;
    }
    function reference(id, type) {
      if (!(opaque ? ID_OPAQUE : ID).test(id ?? '')) throw refus(404, 'Introuvable');
      const ref = references.get(id);
      if (ref?.type !== type) throw refus(404, 'Introuvable');
      return ref;
    }
    // Enfants d’un élément listé, à condition que la réponse appartienne à une bibliothèque permise.
    async function enfants(etat, ref, typeAttendu, frais) {
      const permis = await autorisees(etat);
      if (!permis.has(ref.section)) throw refus(404, 'Introuvable');
      const { conteneur, secret } = await liste(etat, '/library/metadata/' + ref.cle + '/children', frais);
      const section = String(conteneur.librarySectionID ?? ref.section);
      if (section !== ref.section || !permis.has(section)) throw refus(404, 'Introuvable');
      const elements = (Array.isArray(conteneur.Metadata) ? conteneur.Metadata : [])
        .filter((m) => m?.type === typeAttendu && ID.test(String(m.ratingKey ?? ''))).slice(0, 500);
      return { elements, secret, section };
    }

    const artisteDe = (cle, section) => (cle ? nommer('artist', cle, section, null) : null);
    const titrePublie = (t) => ({ id: nommer('track', t.cle, t.section, t.image), titre: t.titre, artiste: t.artiste, album: t.album,
      albumId: t.albumCle ? nommer('album', t.albumCle, t.section, t.image) : null, artisteId: artisteDe(t.artisteCle, t.section),
      duree: t.duree, image: Boolean(t.image && t.albumCle) });

    return {
      configure: () => Boolean(configuration()),

      // Vue « Titres » : tri, recherche (titre, artiste, album) et pages de PAGE_TITRES.
      async feuilleter({ tri = 'nom', debut = 0, q = '', frais = false } = {}) {
        const etat = etatCourant();
        if (!etat) return null;
        const tout = await tousLesTitres(etat, frais);
        if (!tout.ordres.has(tri)) tout.ordres.set(tri, [...tout.titres].sort(COMPARER[tri]));
        const permis = await autorisees(etat);
        const cherche = plier(q.trim());
        const liste = tout.ordres.get(tri).filter((t) => permis.has(t.section) && (!cherche || t.cherche.includes(cherche)));
        return { titres: liste.slice(debut, debut + PAGE_TITRES).map(titrePublie), total: liste.length, tronque: tout.tronque, lu: tout.lu };
      },

      // Lecture aléatoire de toute la bibliothèque : MAX_ALEATOIRE titres différents au plus.
      async aleatoire() {
        const etat = etatCourant();
        if (!etat) return null;
        const tout = await tousLesTitres(etat, false);
        const permis = await autorisees(etat);
        const liste = tout.titres.filter((t) => permis.has(t.section));
        // Mélange de Fisher-Yates arrêté dès que la file est pleine.
        const combien = Math.min(MAX_ALEATOIRE, liste.length);
        for (let i = 0; i < combien; i++) {
          const j = randomInt(i, liste.length);
          [liste[i], liste[j]] = [liste[j], liste[i]];
        }
        return { titres: liste.slice(0, combien).map(titrePublie) };
      },

      // Derniers albums ajoutés, toutes bibliothèques musicales confondues.
      async recents({ frais = false } = {}) {
        const etat = etatCourant();
        if (!etat) return null;
        const albums = [];
        let lu = Date.now();
        for (const section of await autorisees(etat, frais)) {
          const page = await liste(etat, `/library/sections/${section}/all?type=9&sort=addedAt:desc`
            + `&X-Plex-Container-Start=0&X-Plex-Container-Size=${MAX_RECENTS}`, frais);
          lu = Math.min(lu, page.lu);
          for (const m of (Array.isArray(page.conteneur.Metadata) ? page.conteneur.Metadata : []).slice(0, MAX_RECENTS)) {
            const cle = idPlex(m?.ratingKey);
            if (!cle || m.type !== 'album') continue;
            albums.push({ cle, section, image: imageValide(m.thumb, m.parentThumb), ajout: entier(m.addedAt, 0, 1e11) ?? 0,
              artisteCle: idPlex(m.parentRatingKey), titre: texte(m.title, page.secret) || 'Album sans titre',
              artiste: texte(m.parentTitle, page.secret), annee: entier(m.year, 1000, 3000) });
          }
        }
        return { lu, duree: cache.duree, albums: albums.sort(COMPARER.ajout).slice(0, MAX_RECENTS).map((a) => ({
          id: nommer('album', a.cle, a.section, a.image), titre: a.titre, artiste: a.artiste,
          artisteId: artisteDe(a.artisteCle, a.section), annee: a.annee, image: Boolean(a.image) })) };
      },

      async artistes({ frais = false } = {}) {
        const etat = etatCourant();
        if (!etat) return null;
        const artistes = [];
        let tronque = false;
        for (const section of await autorisees(etat, frais)) {
          for (let debut = 0; ; debut += PAGE_ARTISTES) {
            const { conteneur, secret } = await liste(etat, `/library/sections/${section}/all?type=8`
              + `&X-Plex-Container-Start=${debut}&X-Plex-Container-Size=${PAGE_ARTISTES}`, frais);
            const page = Array.isArray(conteneur.Metadata) ? conteneur.Metadata : [];
            for (const m of page) {
              const cle = String(m?.ratingKey ?? '');
              const nom = texte(m?.title, secret);
              if (!ID.test(cle) || !nom || m?.type !== 'artist') continue;
              if (artistes.length === MAX_ARTISTES) { tronque = true; break; }
              const image = imageValide(m.thumb);
              artistes.push({ id: nommer('artist', cle, section, image), nom, image: Boolean(image), tri: texte(m.titleSort, secret) || nom });
            }
            const total = entier(conteneur.totalSize, 0, 1e7);
            if (tronque || page.length < PAGE_ARTISTES || (total !== null && debut + page.length >= total)) break;
          }
          if (tronque) break;
        }
        const ordre = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
        artistes.sort((a, b) => ordre.compare(a.tri, b.tri));
        return { artistes: artistes.map(({ tri, ...a }) => a), tronque };
      },

      async albums(id, { frais = false } = {}) {
        const etat = etatCourant();
        if (!etat) return null;
        const { elements, secret, section } = await enfants(etat, reference(id, 'artist'), 'album', frais);
        return elements.map((m) => {
          const image = imageValide(m.thumb, m.parentThumb);
          return { id: nommer('album', String(m.ratingKey), section, image), titre: texte(m.title, secret) || 'Album sans titre',
            annee: entier(m.year, 1000, 3000), image: Boolean(image) };
        });
      },

      async titres(id, { frais = false } = {}) {
        const etat = etatCourant();
        if (!etat) return null;
        const album = reference(id, 'album');
        const { elements, secret, section } = await enfants(etat, album, 'track', frais);
        return elements.map((m) => ({ id: nommer('track', String(m.ratingKey), section, album.image),
          titre: texte(m.title, secret) || 'Titre sans nom', numero: entier(m.index, 0, 9999),
          disque: entier(m.parentIndex, 0, 999), duree: entier(m.duration, 0, 24 * 3_600_000),
          artiste: texte(m.originalTitle, secret) || texte(m.grandparentTitle, secret) }));
      },

      // Jaquette d’un artiste, d’un album ou d’un titre déjà listé, réduite par Plex (transcodeur photo) : `petite` pour
      // les vignettes de liste (36 à 72 px affichés), sinon pour les pochettes et le lecteur (240 px au plus).
      async image(id, { petite = false } = {}) {
        const etat = etatCourant();
        if (!etat || !(opaque ? ID_OPAQUE : ID).test(id ?? '')) throw refus(404, 'Introuvable');
        const ref = references.get(id);
        if (!ref?.image || !(await autorisees(etat)).has(ref.section)) throw refus(404, 'Introuvable');
        const controle = new AbortController();
        const signal = reunirSignaux([AbortSignal.timeout(8000), controle.signal]);
        try {
          const cote = petite ? '128' : '480';
          const parametres = new URLSearchParams({ url: ref.image, width: cote, height: cote, minSize: '1' });
          const { reponse } = await demander(etat, '/photo/:/transcode?' + parametres, { accepte: 'image/jpeg, image/png, image/webp', signal });
          const type = reponse.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
          if (!reponse.ok || !['image/jpeg', 'image/png', 'image/webp'].includes(type)
              || Number(reponse.headers.get('content-length')) > LIMITE_IMAGE) throw refus(503, 'Image refusée');
          const morceaux = [];
          let taille = 0;
          for await (const morceau of reponse.body ?? []) {
            taille += morceau.byteLength;
            if (taille > LIMITE_IMAGE) throw refus(503, 'Image trop volumineuse');
            morceaux.push(morceau);
          }
          return { octets: Buffer.concat(morceaux, taille), type };
        } catch (erreur) {
          throw erreur?.statut ? erreur : refus(503, 'Plex indisponible');
        } finally {
          controle.abort();
        }
      },

      // Ouvre le flux d’un titre listé. Renvoie la réponse Plex (en-têtes contrôlés par l’appelant) et son format.
      async flux(id, { plage, signal, methode = 'GET' }) {
        const etat = etatCourant();
        if (!etat) throw refus(404, 'Introuvable');
        const ref = reference(id, 'track');
        const permis = await autorisees(etat);
        const { conteneur } = await json(etat, '/library/metadata/' + ref.cle, signal);
        const titre = Array.isArray(conteneur.Metadata) ? conteneur.Metadata[0] : null;
        // Comme pour les listes : sans bibliothèque déclarée, celle où le titre a été listé (toujours vérifiée ensuite).
        const section = String(titre?.librarySectionID ?? conteneur.librarySectionID ?? ref.section);
        if (titre?.type !== 'track' || String(titre.ratingKey) !== ref.cle || section !== ref.section || !permis.has(section)) {
          throw refus(404, 'Introuvable');
        }
        const partie = (Array.isArray(titre.Media) ? titre.Media : []).flatMap((m) => (Array.isArray(m?.Part) ? m.Part : [])
          .map((p) => ({ cle: p?.key, format: String(p?.container ?? m?.container ?? '').toLowerCase() })))
          .find((p) => typeof p.cle === 'string' && CHEMIN_PARTIE.test(p.cle) && Object.hasOwn(FORMATS, p.format));
        if (!partie) throw refus(415, 'Format non pris en charge');
        const { reponse } = await demander(etat, partie.cle, { accepte: 'audio/*, application/octet-stream', signal, methode,
          headers: plage ? { range: plage } : {} });
        return { reponse, type: FORMATS[partie.format] };
      },
    };
  }

  return {
    configure: () => Boolean(configuration()),
    creerVue,
  };
}

// Corps web → flux Node, pour le relais vers le navigateur.
export const fluxNode = (corps) => (corps ? Readable.fromWeb(corps) : Readable.from([]));
