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
import { origineService, reunirSignaux } from '../../server/socle.js';
import { creerTransportPrive } from '../../server/prive/sources/destinations.js';
import { lireCorps } from '../../server/prive/sources/http.js';
import { lireSecret } from '../../server/medias/secret.js';

export const ID = /^[1-9]\d{0,11}$/;
export const ID_OPAQUE = /^[A-Za-z0-9_-]{22}$/;
const CHEMIN_IMAGE = /^\/library\/metadata\/\d{1,12}\/(?:thumb|art)\/\d{1,16}$/;
const CHEMIN_PARTIE = /^\/library\/parts\/\d{1,12}\/(?:\d{1,16}\/)?file\.[A-Za-z0-9]{1,8}$/;
const LIMITE_JSON = 4 * 1024 * 1024;
const LIMITE_IMAGE = 768 * 1024;
const PAGE_ARTISTES = 500;
const MAX_ENFANTS = 500;
export const MAX_ARTISTES = 5000;
const MAX_PAGES_ARTISTES = Math.ceil(MAX_ARTISTES / PAGE_ARTISTES) + 1;
const MAX_REFERENCES = 50_000;
const DUREE_SECTIONS = 5 * 60_000;
// Vue « Titres », lecture aléatoire et derniers albums (#887) : tout est borné.
const MAX_TITRES = 30_000;        // au-delà, la liste est annoncée comme tronquée
const PAGE_PLEX_TITRES = 1000;
const PAGE_TITRES = 100;          // titres envoyés au navigateur par demande
const MAX_ALEATOIRE = 500;
export const MAX_RECENTS = 12;
const DELAI_TITRES = 45_000;             // relecture complète de la bibliothèque
const DELAI_BIBLIOTHEQUE = 14_000;       // laisse une seconde avant le délai de l’interface
const DELAI_REESSAI_ALBUMS = 5000;
const INTERVALLE_RELECTURE = 60_000;     // délai après un échec et limite des relectures de la vue Titres
export const TRIS = Object.freeze(['nom', 'artiste', 'ajout']);
// Champs lourds inutiles à la liste des titres.
const SANS_DETAILS = 'excludeElements=Media,Genre,Mood,Country,Style,Collection&excludeFields=summary';
const plier = (valeur) => valeur.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr');
const normaliserNom = (nom) => nom.normalize('NFC').toLocaleLowerCase('fr');
const ordre = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
const COMPARER = {
  nom: (a, b) => ordre.compare(a.titre, b.titre) || ordre.compare(a.artiste, b.artiste),
  artiste: (a, b) => ordre.compare(a.artiste, b.artiste) || ordre.compare(a.album, b.album) || ordre.compare(a.titre, b.titre),
  ajout: (a, b) => b.ajout - a.ajout,
};
const idPlex = (valeur) => (ID.test(String(valeur ?? '')) ? String(valeur) : null);
const cleArtiste = (section, cle) => section + ':' + cle;
// Listes Plex (artistes, albums, titres) gardées en mémoire pour rouvrir l’app sans attendre Plex : durée, nombre
// d’entrées et taille totale bornés. Jamais de flux, de jaquette ni de jeton ; une réponse qui contiendrait le jeton
// n’est pas gardée. « Actualiser » relit Plex (en-tête Cache-Control: no-cache).
const CACHE_LISTES = Object.freeze({ duree: 30 * 60_000, entrees: 64, octets: 16 * 1024 * 1024 });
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
const cheminPage = (section, type, debut, taille) => `/library/sections/${section}/all?type=${type}`
  + `&X-Plex-Container-Start=${debut}&X-Plex-Container-Size=${taille}`;
const lirePage = (conteneur, debut, taille) => {
  const page = Array.isArray(conteneur.Metadata) ? conteneur.Metadata.slice(0, taille) : [];
  const total = entier(conteneur.totalSize, 0, 1e7);
  return { page, fin: page.length < taille || (total !== null && debut + page.length >= total) };
};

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
  let octetsListes = 0, revisionLecture = 0;
  async function liste(etat, chemin, frais = false, annulation, { ajouterAuCache = true } = {}) {
    annulation?.throwIfAborted();
    const cle = etat.generation + ' ' + chemin;
    const garde = listes.get(cle);
    if (garde && !frais && Date.now() < garde.expiration) {
      listes.delete(cle);
      listes.set(cle, garde);   // replacée en fin : les entrées les moins récemment lues partent les premières
      const secret = await lireSecret(etat.jeton, etat.fichier).catch(() => { throw refus(503, 'Jeton Plex indisponible'); });
      return { conteneur: garde.conteneur, secret, lu: garde.expiration - cache.duree, revision: garde.revision };
    }
    // Une relecture qui échoue laisse l’ancienne entrée en place ; une relecture réussie la remplace.
    const { conteneur, secret, taille, avecJeton } = await json(etat, chemin, annulation);
    const lu = Date.now(), revision = ++revisionLecture;
    const ancienneEntree = listes.get(cle);
    if (ancienneEntree) { octetsListes -= ancienneEntree.taille; listes.delete(cle); }
    if ((ajouterAuCache || ancienneEntree) && !avecJeton && taille <= cache.octets) {
      listes.set(cle, { conteneur, taille, expiration: lu + cache.duree, revision });
      octetsListes += taille;
      for (const [ancienne, entree] of listes) {
        if (listes.size <= cache.entrees && octetsListes <= cache.octets) break;
        listes.delete(ancienne);
        octetsListes -= entree.taille;
      }
    }
    return { conteneur, secret, lu, revision };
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

  async function releverTitres(etat, sections, annulation, retenir) {
    const titres = [], completes = new Set();
    let examines = 0;
    for (const section of sections) {
      for (let debut = 0; ; debut += PAGE_PLEX_TITRES) {
        const reste = MAX_TITRES - examines;
        if (!reste) return { titres, completes, tronque: true };
        const chemin = cheminPage(section, 10, debut, PAGE_PLEX_TITRES) + '&' + SANS_DETAILS;
        const { conteneur, secret } = await (retenir ? liste(etat, chemin, false, annulation) : json(etat, chemin, annulation));
        const { page, fin } = lirePage(conteneur, debut, PAGE_PLEX_TITRES);
        for (const m of page.slice(0, reste)) {
          const cle = idPlex(m?.ratingKey);
          if (!cle || m.type !== 'track') continue;
          const titre = texte(m.title, secret) || 'Titre sans nom';
          const artisteAlbum = texte(m.grandparentTitle, secret);
          const artiste = texte(m.originalTitle, secret) || artisteAlbum;
          const credit = artiste && normaliserNom(artiste) !== normaliserNom(artisteAlbum) ? normaliserNom(artiste) : '';
          const artisteCle = idPlex(m.grandparentRatingKey);
          const album = texte(m.parentTitle, secret);
          const piste = { cle, section, titre, artiste, credit, album, albumCle: idPlex(m.parentRatingKey), artisteCle,
            image: imageValide(m.parentThumb, m.thumb), duree: entier(m.duration, 0, 24 * 3_600_000),
            ajout: entier(m.addedAt, 0, 1e11) ?? 0, cherche: plier(`${titre}\n${artiste}\n${album}`) };
          if (!retenir || retenir(piste)) titres.push(piste);
        }
        if (page.length > reste) return { titres, completes, tronque: true };
        examines += page.length;
        if (fin) { completes.add(section); break; }
      }
    }
    return { titres, completes, tronque: false };
  }

  async function lireCatalogue(etat, sections, revision) {
    const annulation = AbortSignal.timeout(DELAI_TITRES);
    const bibliotheques = sections ?? (await sectionsMusique(etat)).map(s => s.id);
    const releve = await releverTitres(etat, bibliotheques, annulation);
    const parents = new Set(), parentsCredites = new Set(), credits = new Map();
    for (const t of releve.titres) {
      if (t.artisteCle) (t.credit ? parentsCredites : parents).add(cleArtiste(t.section, t.artisteCle));
      if (!t.credit) continue;
      if (!credits.has(t.credit)) credits.set(t.credit, new Set());
      credits.get(t.credit).add(t.section);
    }
    return { ...releve, parents, parentsCredites, credits, albumsArtistes: new Map(), ordres: new Map(), lu: Date.now(), revision };
  }

  // Les deux vues partagent une seule relecture. En cas d’échec, le dernier index de cette configuration reste utilisable.
  async function tousLesTitres(etat, frais, { sections, revisionMin = 0 } = {}) {
    const garde = etat.catalogue ??= {};
    // L’index doit avoir commencé après la dernière page d’artistes relue. Garder un seul relevé en vol.
    if (garde.promesse && garde.revision < revisionMin) await garde.promesse.catch(() => {});
    if (garde.promesse) return garde.promesse;
    const maintenant = Date.now();
    if (garde.erreur && maintenant - garde.echec < INTERVALLE_RELECTURE) {
      if (garde.valeur) return garde.valeur;
      throw garde.erreur;
    }
    const age = maintenant - (garde.valeur?.lu ?? -Infinity);
    if (age < cache.duree && garde.valeur.revision >= revisionMin
      && (!frais || (!sections && age < INTERVALLE_RELECTURE))) return garde.valeur;
    garde.revision = ++revisionLecture;
    garde.promesse = lireCatalogue(etat, sections, garde.revision).then((releve) => {
      garde.erreur = null;
      garde.valeur = releve;
      return releve;
    }, (erreur) => {
      garde.erreur = erreur;
      garde.echec = Date.now();
      if (garde.valeur) return garde.valeur;
      throw erreur;
    }).finally(() => { garde.promesse = null; });
    return garde.promesse;
  }

  // Si le catalogue ne couvre pas la section, un seul parcours de secours à la fois, partagé pour la même fiche.
  // Il ne retient que ses titres et réutilise le cache borné de pages Plex.
  let releveSection;
  async function completerSection(etat, section, cle, retenir) {
    if (releveSection) {
      const enCours = releveSection;
      return enCours.etat === etat && enCours.section === section && enCours.cle === cle ? enCours.promesse : null;
    }
    const annulation = AbortSignal.timeout(DELAI_TITRES);
    const promesse = releverTitres(etat, [section], annulation, retenir).catch(() => null).finally(() => { releveSection = null; });
    releveSection = { etat, section, cle, promesse };
    return promesse;
  }

  async function lireArtistes(etat, sections, frais) {
    const artistes = [];
    let pages = 0, revision = 0;
    for (const section of sections) {
      for (let debut = 0; ; debut += PAGE_ARTISTES) {
        if (pages >= MAX_PAGES_ARTISTES) return { artistes, tronque: true, revision };
        pages++;
        const { conteneur, secret, revision: revisionPage } = await liste(etat, cheminPage(section, 8, debut, PAGE_ARTISTES), frais);
        revision = Math.max(revision, revisionPage);
        const { page, fin } = lirePage(conteneur, debut, PAGE_ARTISTES);
        for (const m of page) {
          const cle = idPlex(m?.ratingKey), nom = texte(m?.title, secret);
          if (!cle || !nom || m.type !== 'artist') continue;
          artistes.push({ cle, section, nom, image: imageValide(m.thumb), tri: texte(m.titleSort, secret) || nom });
        }
        if (fin) break;
      }
    }
    return { artistes, tronque: false, revision };
  }

  function creditsUniques({ artistes, tronque }) {
    const noms = new Map();
    if (tronque) return noms;
    for (const a of artistes) {
      const nom = normaliserNom(a.nom), cle = cleArtiste(a.section, a.cle);
      if (!noms.has(nom)) noms.set(nom, cle);
      else if (noms.get(nom) !== cle) noms.set(nom, null);
    }
    return noms;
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
    function nommer(type, cle, section, image, nom) {
      const id = opaque ? createHmac('sha256', cleSignature).update(type + ':' + cle).digest('base64url').slice(0, 22) : cle;
      if (!references.has(id) && references.size >= MAX_REFERENCES) references.delete(references.keys().next().value);
      // Un élément renommé sans jaquette (artiste cité par un titre) garde celle de sa liste.
      const avant = references.get(id);
      references.set(id, { type, cle, section, image: image ?? avant?.image ?? null, nom: nom ?? avant?.nom });
      return id;
    }
    function reference(id, type) {
      if (!(opaque ? ID_OPAQUE : ID).test(id ?? '')) throw refus(404, 'Introuvable');
      const ref = references.get(id);
      if (ref?.type !== type) throw refus(404, 'Introuvable');
      return ref;
    }
    // Enfants d’un élément listé, à condition que la réponse appartienne à une bibliothèque permise.
    async function enfants(etat, ref, typeAttendu, { frais, annulation, permis, ajouterAuCache }) {
      permis ??= await autorisees(etat);
      if (!permis.has(ref.section)) throw refus(404, 'Introuvable');
      const chemin = '/library/metadata/' + ref.cle + '/children';
      const { conteneur, secret } = await liste(etat, chemin, frais, annulation, { ajouterAuCache });
      const section = String(conteneur.librarySectionID ?? ref.section);
      if (section !== ref.section || !permis.has(section)) throw refus(404, 'Introuvable');
      const elements = (Array.isArray(conteneur.Metadata) ? conteneur.Metadata : [])
        .filter((m) => m?.type === typeAttendu && ID.test(String(m.ratingKey ?? ''))).slice(0, MAX_ENFANTS);
      return { elements, secret, section };
    }

    async function verifierAlbumsArtistes(etat, catalogue, artistes, permis, annulation) {
      // Seuls les parents de titres attribués à d’autres interprètes peuvent nécessiter une lecture de leurs albums.
      // Les vues partagent les résultats du catalogue. Un échec indique seulement la date du prochain essai.
      if (annulation.aborted || etat.verificationAlbums) return;
      const albums = catalogue.albumsArtistes;
      etat.verificationAlbums = true;
      try {
        for (const [cle, a] of artistes) {
          if (annulation.aborted) break;
          const decision = albums.get(cle);
          if (typeof decision === 'boolean' || (decision ?? 0) > Date.now()) continue;
          if (decision === undefined && albums.size >= MAX_ARTISTES) continue;
          // Rafraîchir les fiches déjà en cache sans évincer les pages pour des fiches jamais ouvertes.
          const fiche = await enfants(etat, a, 'album', { frais: true, permis, annulation, ajouterAuCache: false }).catch(() => null);
          albums.set(cle, fiche ? fiche.elements.length > 0 : Date.now() + DELAI_REESSAI_ALBUMS);
        }
      } finally {
        etat.verificationAlbums = false;
      }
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
        const annulation = AbortSignal.timeout(DELAI_BIBLIOTHEQUE);
        const sections = await autorisees(etat, frais);
        const inventaire = await lireArtistes(etat, sections, frais);
        const catalogue = await tousLesTitres(etat, frais, { sections, revisionMin: inventaire.revision }).catch(() => null);
        // Seul un index complet et assez récent permet de conclure qu’un artiste est vide.
        const peutFiltrer = catalogue && !catalogue.tronque && catalogue.revision >= inventaire.revision
          && [...sections].every(section => catalogue.completes.has(section));
        let artistes = inventaire.artistes;
        if (peutFiltrer) {
          const uniques = creditsUniques(inventaire), aVerifier = new Map();
          artistes = artistes.filter(a => {
            const cle = cleArtiste(a.section, a.cle), nom = normaliserNom(a.nom);
            const credits = catalogue.credits.get(nom);
            if (catalogue.parents.has(cle) || credits?.has(a.section)
              || (uniques.get(nom) === cle && credits && [...credits].some(s => sections.has(s)))) return true;
            if (!catalogue.parentsCredites.has(cle)) return false;
            aVerifier.set(cle, a);
            return true;
          });
          if (aVerifier.size) {
            await verifierAlbumsArtistes(etat, catalogue, aVerifier, sections, annulation);
            artistes = artistes.filter(a => {
              const cle = cleArtiste(a.section, a.cle);
              return !aVerifier.has(cle) || catalogue.albumsArtistes.get(cle) !== false;
            });
          }
        }
        return { tronque: inventaire.tronque || artistes.length > MAX_ARTISTES,
          artistes: artistes.slice(0, MAX_ARTISTES).sort((a, b) => ordre.compare(a.tri, b.tri)).map(a => ({
            id: nommer('artist', a.cle, a.section, a.image, a.nom), nom: a.nom, image: Boolean(a.image),
          })) };
      },

      async ficheArtiste(id, { debut = 0, frais = false } = {}) {
        const etat = etatCourant();
        if (!etat) return null;
        const artiste = reference(id, 'artist');
        const [{ elements, secret, section }, catalogue] = await Promise.all([
          enfants(etat, artiste, 'album', { frais }), tousLesTitres(etat, frais).catch(() => null),
        ]);
        const albums = elements.map((m) => {
          const image = imageValide(m.thumb, m.parentThumb);
          return { id: nommer('album', String(m.ratingKey), section, image), titre: texte(m.title, secret) || 'Album sans titre',
            annee: entier(m.year, 1000, 3000), image: Boolean(image) };
        });
        const nom = normaliserNom(artiste.nom ?? '');
        const sections = await autorisees(etat);
        const credits = catalogue?.credits.get(nom);
        // Le nom d’un interprète doit désigner un seul artiste dans les bibliothèques permises pour relier deux sections.
        const interSection = credits && [...credits].some(s => s !== section && sections.has(s))
          && await lireArtistes(etat, sections, frais).then(inventaire => creditsUniques(inventaire).get(nom) === cleArtiste(section, artiste.cle), () => false);
        const correspond = (t) => t.credit ? t.credit === nom && (t.section === section || interSection)
          : t.section === section && t.artisteCle === artiste.cle;
        let titres = catalogue?.titres.filter(t => sections.has(t.section) && correspond(t)) ?? [];
        if (catalogue?.tronque && !catalogue.completes.has(section)) {
          const local = await completerSection(etat, section, artiste.cle, correspond);
          if (local) {
            const autres = titres.filter(t => t.section !== section).slice(0, MAX_TITRES - local.titres.length);
            titres = [...local.titres, ...autres];
          }
        }
        const apparitions = new Map(), propres = new Set(albums.map(a => a.id));
        let apparitionsTronquees = false;
        for (const t of titres) {
          if (!t.albumCle || (t.section === section && t.artisteCle === artiste.cle) || apparitions.has(t.albumCle)) continue;
          const idAlbum = nommer('album', t.albumCle, t.section, t.image);
          if (propres.has(idAlbum)) continue;
          if (apparitions.size === MAX_ENFANTS) { apparitionsTronquees = true; break; }
          apparitions.set(t.albumCle, { id: idAlbum, titre: t.album || 'Album sans titre', image: Boolean(t.image) });
        }
        const precedent = debut > 0 ? Math.max(0, debut - PAGE_TITRES) : null;
        const suivant = debut + PAGE_TITRES < titres.length ? debut + PAGE_TITRES : null;
        return { albums, apparitions: [...apparitions.values()], titres: titres.slice(debut, debut + PAGE_TITRES).map(titrePublie),
          totalTitres: titres.length, precedent, suivant, tronque: !catalogue || catalogue.tronque || apparitionsTronquees };
      },

      async titres(id, { frais = false } = {}) {
        const etat = etatCourant();
        if (!etat) return null;
        const album = reference(id, 'album');
        const { elements, secret, section } = await enfants(etat, album, 'track', { frais });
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
