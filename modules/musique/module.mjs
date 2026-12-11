// App Musique (#704) : lecture de la bibliothèque musicale Plex.
//
// Routes privées (/admin/api/prive/musique/…) : vraie session exigée par le routeur des modules. Lecture seule (GET, HEAD)
// de toutes les bibliothèques musicales ; aucune écriture. « titres » (tri, recherche, pages), « aleatoire » et « recents »
// existent aussi en public, avec les mêmes bornes.
//
// Routes publiques (/api/musique/…) : écoute sans connexion, toujours permise (décision du propriétaire, 8 décembre 2026 :
// plus de réglage pour l’activer). Tant que Plex n’est pas configuré, elles répondent 404 sans rien contacter.
// Lecture seule, identifiants opaques signés, bibliothèques musicales seulement, débit limité par adresse, flux
// simultanés plafonnés, flux uniquement par plages de 2 Mio au plus (aucun fichier complet d’un seul tenant).
// Un ancien fichier DATA_DIR/reglages/modules/musique/reglages.json (réglage retiré) n’est plus lu.
// Elles n’existent qu’en rôle unique ou privé : le rôle public séparé ne charge jamais ce fichier (AGENTS.md) et
// n’affiche que la vitrine de l’app.
//
// Le jeton Plex ne quitte jamais le serveur (voir plex.mjs).
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { creerLimiteur, repondreErreur, repondreJson, surFermetureReponse, noterReleve, reunirSignaux } from '../../server/socle.js';
import { creerClientPlex, fluxNode, ID, TRIS } from './plex.mjs';

const PRIVE = /^\/admin\/api\/prive\/musique\/(?:(bibliotheque)|(artistes|albums)\/(\d{1,12})|images\/(\d{1,12})(\/petite)?|titres\/(\d{1,12})\/flux|(titres|aleatoire|recents))$/;
const PUBLIC = /^\/api\/musique\/(?:(bibliotheque)|(artistes|albums)\/([A-Za-z0-9_-]{22})|images\/([A-Za-z0-9_-]{22})(\/petite)?|titres\/([A-Za-z0-9_-]{22})\/flux|(titres|aleatoire|recents))$/;
const ENTETES = { 'Cache-Control': 'private, no-store' };
// Jaquettes : cache du navigateur seulement (une journée), jamais d’un intermédiaire.
const ENTETES_IMAGE = { 'Cache-Control': 'private, max-age=86400' };
const PLAGE = /^bytes=(\d{1,15})-(\d{0,15})$/;
const RECHERCHE_MAX = 100;
// « Actualiser » envoie Cache-Control: no-cache : les listes sont relues chez Plex au lieu du cache mémoire.
const veutFrais = (req) => /(?:^|,)\s*no-cache\s*(?:,|$)/i.test(req.headers['cache-control'] ?? '');

// Paramètres de la vue « Titres » : seuls tri, debut et q, une fois chacun et bornés ; sinon `null`.
function demandeTitres(parametres) {
  const demande = {};
  for (const [nom, valeur] of parametres) {
    if (Object.hasOwn(demande, nom)) return null;
    if (nom === 'tri' && TRIS.includes(valeur)) demande.tri = valeur;
    else if (nom === 'debut' && /^\d{1,6}$/.test(valeur)) demande.debut = Number(valeur);
    else if (nom === 'q' && valeur.length <= RECHERCHE_MAX) demande.q = valeur;
    else return null;
  }
  return demande;
}
const PLAGE_REPONSE = /^bytes (\d{1,15})-(\d{1,15})\/(\d{1,15}|\*)$/;

// Taille réellement autorisée pour un 206. Plex peut raccourcir la plage au dernier octet.
function taillePlage(entete, demandee) {
  const match = PLAGE_REPONSE.exec(entete ?? '');
  if (!match || !demandee) return 0;
  const debut = Number(match[1]), fin = Number(match[2]);
  if (debut !== Number(demandee[1]) || fin < debut || (demandee[2] && fin > Number(demandee[2]))
      || (match[3] !== '*' && fin >= Number(match[3]))) return 0;
  return fin - debut + 1;
}

export const LIMITES = Object.freeze({
  octets: 1024 ** 3,        // 1 Gio par réponse : bien au-delà d’un album entier en FLAC
  inactivite: 60_000,       // un flux en pause (le navigateur ne lit plus) est coupé ; il reprend par une plage
  duree: 60 * 60_000,       // durée maximale d’une réponse
  attente: 15_000,          // délai de premier octet de Plex
  simultanes: 6,            // flux privés ouverts en même temps
  jaquettes: 4,             // jaquettes demandées à Plex en même temps (privé et public confondus)
  jaquettesAttente: 32,     // jaquettes en file au-delà : 503 avec « Retry-After », Plex n’est jamais submergé
});
const LIMITES_PUBLIQUES = Object.freeze({
  plage: 2 * 1024 * 1024,   // une réponse publique ne dépasse jamais 2 Mio : la lecture avance par plages successives
  duree: 2 * 60_000,
  simultanes: 4,            // flux publics ouverts en même temps, tous visiteurs confondus
  parAdresse: 2,            // flux publics ouverts en même temps par adresse
  requetes: 600,            // requêtes publiques par adresse et par fenêtre (listes, jaquettes, plages)
  fenetre: 10 * 60_000,
});

// Le jeton Plex est lu à la demande par le coffre limité aux clés de l’app, jamais transmis au navigateur.
export function creerModule({ coffre, lireAccesPlex = coffre && (() => ({ url: coffre.lire('PLEX_URL'), jeton: coffre.lire('PLEX_TOKEN'),
  fichier: coffre.lire('PLEX_TOKEN_FILE') })), journal = () => {}, transport, resoudre, cacheListes,
  limites: limitesDemandees, limitesPubliques = LIMITES_PUBLIQUES } = {}) {
  // Une borne omise garde sa valeur par défaut : jamais de file sans limite.
  const limites = { ...LIMITES, ...limitesDemandees };
  const plex = creerClientPlex({ lireAcces: lireAccesPlex, lireJetonMonte: () => coffre?.lireSecret('PLEX_TOKEN'), transport, resoudre, cache: cacheListes });
  const prive = plex.creerVue();
  const publique = plex.creerVue({ opaque: true });
  const limiteur = creerLimiteur({ max: limitesPubliques.requetes, fenetreMs: limitesPubliques.fenetre });
  const flux = { prives: 0, publics: 0, parAdresse: new Map() };
  const jaquettes = { actives: 0, file: [] };
  // Une jaquette à la fois par place : les suivantes attendent dans une file bornée ; une requête dont le navigateur est
  // parti pendant l’attente n’est jamais envoyée à Plex.
  async function avecPlace(res, travail) {
    if (jaquettes.actives < limites.jaquettes) jaquettes.actives++;
    else if (jaquettes.file.length >= limites.jaquettesAttente) throw Object.assign(new Error('Jaquettes en attente'), { statut: 503, occupe: true });
    else await new Promise((suite) => jaquettes.file.push(suite));   // la place est transmise par la jaquette qui se termine
    try {
      if (res.destroyed) throw Object.assign(new Error('Navigateur parti'), { statut: 499 });
      return await travail();
    } finally {
      const suivante = jaquettes.file.shift();
      if (suivante) suivante(); else jaquettes.actives--;
    }
  }
  let prochainJournal = 0;
  const signaler = (message) => {
    if (Date.now() < prochainJournal) return;
    prochainJournal = Date.now() + 10 * 60_000;
    try { journal('[AVERTISSEMENT] [musique] ' + message); } catch { /* le journal ne change pas la réponse */ }
  };

  // Relais d’un flux audio. `public` : plage obligatoire, découpée à `limitesPubliques.plage`, bornes publiques.
  async function relayer(req, res, vue, id, { public: estPublic = false, adresse } = {}) {
    const bornes = estPublic ? { ...limites, duree: limitesPubliques.duree, octets: limitesPubliques.plage } : limites;
    const demandee = typeof req.headers.range === 'string' && PLAGE.exec(req.headers.range.trim());
    let plage = demandee && (demandee[2] === '' || Number(demandee[2]) >= Number(demandee[1])) ? demandee : null;
    if (estPublic) {
      // Pas de fichier complet en public : une plage est exigée, et elle est découpée.
      if (!plage) { res.writeHead(416, { ...ENTETES, 'Accept-Ranges': 'bytes' }); return res.end(); }
      const debut = Number(plage[1]);
      const fin = Math.min(plage[2] === '' ? Infinity : Number(plage[2]), debut + limitesPubliques.plage - 1);
      plage = [null, String(debut), String(fin)];
    }
    const entete = plage ? `bytes=${plage[1]}-${plage[2]}` : null;
    const parAdresse = flux.parAdresse.get(adresse) ?? 0;
    if (estPublic ? flux.publics >= limitesPubliques.simultanes || parAdresse >= limitesPubliques.parAdresse : flux.prives >= limites.simultanes) {
      res.writeHead(503, { ...ENTETES, 'Retry-After': '2', 'Content-Type': 'application/json; charset=utf-8' });
      return res.end('{"erreur":"Trop de lectures en cours"}');
    }
    if (estPublic) { flux.publics++; flux.parAdresse.set(adresse, parAdresse + 1); } else flux.prives++;
    const controle = new AbortController();
    const signal = reunirSignaux([AbortSignal.timeout(bornes.duree), controle.signal]);
    const retirer = surFermetureReponse(res, () => controle.abort());
    let inactivite;
    const relancer = () => {
      clearTimeout(inactivite);
      inactivite = setTimeout(() => controle.abort(), bornes.inactivite);
      inactivite.unref?.();
    };
    try {
      relancer();
      const premier = setTimeout(() => controle.abort(), bornes.attente);
      let ouverture;
      try { ouverture = await vue.flux(id, { plage: entete, signal, methode: req.method }); }
      finally { clearTimeout(premier); }
      const { reponse, type } = ouverture;
      const longueur = reponse.headers.get('content-length');
      const plageRecue = reponse.headers.get('content-range');
      const recu = reponse.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() ?? '';
      if (reponse.status === 416) {
        await reponse.body?.cancel().catch(() => {});
        res.writeHead(416, { ...ENTETES, ...(plageRecue && /^bytes \*\/\d{1,15}$/.test(plageRecue) && { 'Content-Range': plageRecue }) });
        return res.end();
      }
      const taille = reponse.status === 206 ? taillePlage(plageRecue, plage) : bornes.octets;
      if (![200, 206].includes(reponse.status) || (estPublic && reponse.status !== 206)
          || !(recu.startsWith('audio/') || recu === 'application/octet-stream')
          || (longueur !== null && (!/^\d{1,15}$/.test(longueur) || Number(longueur) > bornes.octets))
          || (reponse.status === 206 && (!taille || taille > bornes.octets || (longueur !== null && Number(longueur) !== taille)))) {
        await reponse.body?.cancel().catch(() => {});
        throw Object.assign(new Error('Flux Plex refusé'), { statut: 503 });
      }
      res.writeHead(reponse.status, {
        ...ENTETES, 'Content-Type': type, 'Accept-Ranges': 'bytes',
        ...(longueur !== null && { 'Content-Length': longueur }),
        ...(reponse.status === 206 && { 'Content-Range': plageRecue }),
      });
      if (req.method === 'HEAD') { await reponse.body?.cancel().catch(() => {}); return res.end(); }
      let total = 0;
      const compteur = new Transform({
        transform(morceau, _codage, suite) {
          total += morceau.byteLength;
          if (total > taille) return suite(new Error('Flux trop volumineux'));
          relancer();
          suite(null, morceau);
        },
        flush(suite) { suite(reponse.status === 206 && total !== taille ? new Error('Plage incomplète') : null); },
      });
      await pipeline(fluxNode(reponse.body), compteur, res, { signal }).catch(() => {
        // Coupure (pause prolongée, fermeture, taille) : la réponse est interrompue, le navigateur redemandera une plage.
        res.destroy();
      });
    } catch (erreur) {
      if (res.headersSent) { res.destroy(); return; }
      const statut = [404, 415].includes(erreur?.statut) ? erreur.statut : 503;
      if (statut === 503 && !controle.signal.aborted) signaler('Flux Plex indisponible.');
      return repondreErreur(res, statut, statut === 415 ? 'Format audio non pris en charge' : '');
    } finally {
      clearTimeout(inactivite);
      retirer();
      controle.abort();
      if (estPublic) {
        flux.publics--;
        const reste = (flux.parAdresse.get(adresse) ?? 1) - 1;
        if (reste > 0) flux.parAdresse.set(adresse, reste); else flux.parAdresse.delete(adresse);
      } else flux.prives--;
    }
  }

  // Titres, lecture aléatoire et derniers albums (#887), communs aux deux vues.
  async function parcourir(req, res, vue, route, parametres) {
    const demande = route === 'titres' ? demandeTitres(parametres) : parametres.size ? null : {};
    if (!demande) return repondreErreur(res, 404);
    const frais = veutFrais(req);
    try {
      if (route === 'aleatoire') return repondreJson(res, 200, await vue.aleatoire(), ENTETES);
      const { lu, duree, ...contenu } = await (route === 'titres' ? vue.feuilleter({ ...demande, frais }) : vue.recents({ frais }));
      // Le widget affiche l’âge de ce relevé.
      if (route === 'recents') noterReleve({ mesure: lu, cycle: duree });
      return repondreJson(res, 200, contenu, ENTETES);
    } catch (erreur) {
      const statut = erreur?.statut === 404 ? 404 : 503;
      if (statut === 503) signaler('Bibliothèque Plex indisponible.');
      return repondreErreur(res, statut);
    }
  }

  // Listes et jaquettes, communes aux deux vues.
  async function lister(req, res, vue, [, liste, idListe, idImage, petite], entetes, parametres) {
    const frais = veutFrais(req);
    try {
      if (idImage) {
        const { octets, type } = await avecPlace(res, () => vue.image(idImage, { petite: Boolean(petite) }));
        res.writeHead(200, { ...ENTETES_IMAGE, 'Content-Type': type, 'Content-Length': octets.length });
        return res.end(req.method === 'HEAD' ? undefined : octets);
      }
      if (liste === 'artistes') {
        const demande = demandeTitres(parametres);
        if (!demande || 'tri' in demande || 'q' in demande) return repondreErreur(res, 404);
        return repondreJson(res, 200, await vue.ficheArtiste(idListe, { ...demande, frais }), entetes);
      }
      if (liste === 'albums') return repondreJson(res, 200, { titres: await vue.titres(idListe, { frais }) }, entetes);
      const { artistes, tronque } = await vue.artistes({ frais });
      return repondreJson(res, 200, { etat: 'pret', artistes, tronque }, entetes);
    } catch (erreur) {
      if (erreur?.statut === 499) return res.destroy();
      if (erreur?.occupe) {
        res.writeHead(503, { ...ENTETES, 'Retry-After': '2', 'Content-Type': 'application/json; charset=utf-8' });
        return res.end('{"erreur":"Trop de jaquettes en attente"}');
      }
      const statut = erreur?.statut === 404 ? 404 : 503;
      if (statut === 503) signaler('Bibliothèque Plex indisponible.');
      return repondreErreur(res, statut);
    }
  }

  return {
    accepte: (chemin) => PRIVE.test(chemin),
    async servir(req, res, url) {
      const route = PRIVE.exec(url.pathname);
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(405, { ...ENTETES, Allow: 'GET, HEAD' });
        return res.end();
      }
      const id = route[3] ?? route[4] ?? route[6];
      if (id !== undefined && !ID.test(id)) return repondreErreur(res, 404);
      if (route[6]) return relayer(req, res, prive, route[6]);
      if (!route[4] && !plex.configure()) return repondreJson(res, 200, { etat: 'non-configure' }, ENTETES);
      if (route[7]) return parcourir(req, res, prive, route[7], url.searchParams);
      return lister(req, res, prive, [null, ...route.slice(2, 6)], ENTETES, url.searchParams);
    },

    // Écoute publique : appelée par le routeur sans session, en GET ou HEAD seulement (voir server/index.js).
    acceptePublic: (chemin) => PUBLIC.test(chemin),
    async servirPublic(req, res, url, { adresse = '?' } = {}) {
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(405, { ...ENTETES, Allow: 'GET, HEAD' });
        return res.end();
      }
      // Plex non configuré : même réponse qu’une route absente, sans aucun appel réseau.
      if (!plex.configure()) return repondreErreur(res, 404);
      const essai = limiteur.verifier(adresse);
      if (!essai.ok) {
        res.writeHead(429, { ...ENTETES, 'Retry-After': String(Math.ceil(essai.reessayerMs / 1000)), 'Content-Type': 'application/json; charset=utf-8' });
        return res.end('{"erreur":"Trop de requêtes"}');
      }
      limiteur.echec(adresse);   // chaque requête publique compte
      const route = PUBLIC.exec(url.pathname);
      if (route[7]) return parcourir(req, res, publique, route[7], url.searchParams);
      if (url.search && route[2] !== 'artistes') return repondreErreur(res, 404);
      if (route[6]) return relayer(req, res, publique, route[6], { public: true, adresse });
      return lister(req, res, publique, [null, ...route.slice(2, 6)], ENTETES, url.searchParams);
    },
  };
}
