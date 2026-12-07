// Client Plex de l’app Musique, côté serveur uniquement (#704).
// - Le jeton Plex reste ici : il part dans l’en-tête X-Plex-Token vers le serveur Plex configuré, jamais dans une URL,
//   une réponse, un journal ou un cache. Les textes reçus qui le contiendraient sont vidés.
// - La destination est l’origine exacte de PLEX_URL : adresses résolues vérifiées et épinglées, aucune redirection,
//   TLS vérifié (transport privé commun, server/prive/sources/destinations.js).
// - Seules les bibliothèques musicales (sections « artist ») sont lues, et pour l’écoute publique seulement celles que
//   l’administrateur a choisies. Un identifiant n’est accepté que s’il a été rencontré dans une liste de la même vue
//   (artiste → albums → titres) : le navigateur ne peut pas désigner un film, une photo ou un fichier arbitraire.
// - Vue publique : les identifiants internes Plex ne sortent pas ; chaque élément reçoit un identifiant opaque signé
//   (HMAC d’une clé tirée au démarrage).
import { createHmac, randomBytes } from 'node:crypto';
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
export function creerClientPlex({ lireAcces, transport = creerTransportPrive, resoudre } = {}) {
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
      const conteneur = JSON.parse(await lireCorps(reponse.body, LIMITE_JSON))?.MediaContainer;
      if (!conteneur || typeof conteneur !== 'object') throw refus(503, 'Réponse Plex invalide');
      return { conteneur, secret };
    } catch (erreur) {
      throw erreur?.statut ? erreur : refus(503, 'Plex indisponible');
    } finally {
      controle.abort();
    }
  }

  // Bibliothèques musicales du serveur (type « artist »), relues toutes les 5 minutes : [{ id, titre }].
  async function sectionsMusique(etat) {
    if (etat.sections && Date.now() < etat.sections.expiration) return etat.sections.liste;
    const { conteneur, secret } = await json(etat, '/library/sections');
    const liste = (Array.isArray(conteneur.Directory) ? conteneur.Directory : [])
      .filter((s) => s?.type === 'artist' && ID.test(String(s.key ?? '')))
      .map((s) => ({ id: String(s.key), titre: texte(s.title, secret, 80) || 'Musique' }));
    etat.sections = { liste, expiration: Date.now() + DUREE_SECTIONS };
    return liste;
  }

  // Une vue : son périmètre de bibliothèques et sa façon de nommer les éléments.
  // permises() → Set des sections autorisées (null : toutes les bibliothèques musicales).
  // opaque : identifiants signés au lieu des identifiants Plex.
  function creerVue({ permises = async () => null, opaque = false } = {}) {
    const cleSignature = randomBytes(32);
    let references = new Map(), generation = 0;

    function etatCourant() {
      const etat = configuration();
      if (etat && etat.generation !== generation) { references = new Map(); generation = etat.generation; }
      return etat;
    }
    async function autorisees(etat) {
      const musique = (await sectionsMusique(etat)).map((s) => s.id);
      const choix = await permises();
      return new Set(choix ? musique.filter((id) => choix.has(id)) : musique);
    }
    function nommer(type, cle, section, image) {
      const id = opaque ? createHmac('sha256', cleSignature).update(type + ':' + cle).digest('base64url').slice(0, 22) : cle;
      if (!references.has(id) && references.size >= MAX_REFERENCES) references.delete(references.keys().next().value);
      references.set(id, { type, cle, section, image });
      return id;
    }
    function reference(id, type) {
      if (!(opaque ? ID_OPAQUE : ID).test(id ?? '')) throw refus(404, 'Introuvable');
      const ref = references.get(id);
      if (ref?.type !== type) throw refus(404, 'Introuvable');
      return ref;
    }
    // Enfants d’un élément listé, à condition que la réponse appartienne à une bibliothèque permise.
    async function enfants(etat, ref, typeAttendu) {
      const permis = await autorisees(etat);
      if (!permis.has(ref.section)) throw refus(404, 'Introuvable');
      const { conteneur, secret } = await json(etat, '/library/metadata/' + ref.cle + '/children');
      const section = String(conteneur.librarySectionID ?? ref.section);
      if (section !== ref.section || !permis.has(section)) throw refus(404, 'Introuvable');
      const elements = (Array.isArray(conteneur.Metadata) ? conteneur.Metadata : [])
        .filter((m) => m?.type === typeAttendu && ID.test(String(m.ratingKey ?? ''))).slice(0, 500);
      return { elements, secret, section };
    }

    return {
      configure: () => Boolean(configuration()),

      async artistes() {
        const etat = etatCourant();
        if (!etat) return null;
        const artistes = [];
        let tronque = false;
        for (const section of await autorisees(etat)) {
          for (let debut = 0; ; debut += PAGE_ARTISTES) {
            const { conteneur, secret } = await json(etat, `/library/sections/${section}/all?type=8`
              + `&X-Plex-Container-Start=${debut}&X-Plex-Container-Size=${PAGE_ARTISTES}`);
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

      async albums(id) {
        const etat = etatCourant();
        if (!etat) return null;
        const { elements, secret, section } = await enfants(etat, reference(id, 'artist'), 'album');
        return elements.map((m) => {
          const image = imageValide(m.thumb, m.parentThumb);
          return { id: nommer('album', String(m.ratingKey), section, image), titre: texte(m.title, secret) || 'Album sans titre',
            annee: entier(m.year, 1000, 3000), image: Boolean(image) };
        });
      },

      async titres(id) {
        const etat = etatCourant();
        if (!etat) return null;
        const album = reference(id, 'album');
        const { elements, secret, section } = await enfants(etat, album, 'track');
        return elements.map((m) => ({ id: nommer('track', String(m.ratingKey), section, album.image),
          titre: texte(m.title, secret) || 'Titre sans nom', numero: entier(m.index, 0, 9999),
          disque: entier(m.parentIndex, 0, 999), duree: entier(m.duration, 0, 24 * 3_600_000),
          artiste: texte(m.originalTitle, secret) || texte(m.grandparentTitle, secret) }));
      },

      // Jaquette d’un artiste, d’un album ou d’un titre déjà listé, réduite par Plex.
      async image(id) {
        const etat = etatCourant();
        if (!etat || !(opaque ? ID_OPAQUE : ID).test(id ?? '')) throw refus(404, 'Introuvable');
        const ref = references.get(id);
        if (!ref?.image || !(await autorisees(etat)).has(ref.section)) throw refus(404, 'Introuvable');
        const controle = new AbortController();
        const signal = reunirSignaux([AbortSignal.timeout(8000), controle.signal]);
        try {
          const parametres = new URLSearchParams({ url: ref.image, width: '320', height: '320', minSize: '1' });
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
    // Bibliothèques musicales proposées au choix de l’administrateur (vue privée seulement).
    async sectionsMusique() {
      const etat = configuration();
      return etat ? sectionsMusique(etat) : null;
    },
    creerVue,
  };
}

// Corps web → flux Node, pour le relais vers le navigateur.
export const fluxNode = (corps) => (corps ? Readable.fromWeb(corps) : Readable.from([]));
