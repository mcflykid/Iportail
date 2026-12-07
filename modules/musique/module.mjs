// App Musique (#704) : lecture de la bibliothèque musicale Plex.
//
// Routes privées (/admin/api/prive/musique/…) : le routeur des modules impose une vraie session, l’origine exacte et le
// jeton CSRF des écritures. Lecture (GET, HEAD) de toutes les bibliothèques musicales, et un seul réglage en écriture
// (PUT reglages) : l’écoute publique et les bibliothèques qu’elle peut lire.
//
// Routes publiques (/api/musique/…) : écoute sans connexion, décidée par le propriétaire et DÉSACTIVÉE par défaut.
// Tant que le réglage est désactivé, ou qu’aucune bibliothèque n’est choisie, elles répondent 404 sans contacter Plex.
// Lecture seule, identifiants opaques signés, bibliothèques choisies seulement, débit limité par adresse, flux
// simultanés plafonnés, flux uniquement par plages de 2 Mio au plus (aucun fichier complet d’un seul tenant).
// Elles n’existent qu’en rôle unique ou privé : le rôle public séparé ne charge jamais ce fichier (AGENTS.md) et
// n’affiche que la vitrine de l’app.
//
// Le jeton Plex ne quitte jamais le serveur (voir plex.mjs).
import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { cheminsDonnees } from '../../server/chemins-donnees.js';
import { creerLimiteur, lireJson, repondreErreur, repondreJson, surFermetureReponse } from '../../server/securite.js';
import { reunirSignaux } from '../../server/sources/annulation.js';
import { lireSourcePrivee } from '../../server/stockage/reprise-coffre.js';
import { creerClientPlex, fluxNode, ID } from './plex.mjs';

const PRIVE = /^\/admin\/api\/prive\/musique\/(?:(bibliotheque|reglages)|(artistes|albums)\/(\d{1,12})|images\/(\d{1,12})|titres\/(\d{1,12})\/flux)$/;
const PUBLIC = /^\/api\/musique\/(?:(bibliotheque)|(artistes|albums)\/([A-Za-z0-9_-]{22})|images\/([A-Za-z0-9_-]{22})|titres\/([A-Za-z0-9_-]{22})\/flux)$/;
const ENTETES = { 'Cache-Control': 'private, no-store' };
// Jaquettes : cache du navigateur seulement, jamais d’un intermédiaire.
const ENTETES_IMAGE = { 'Cache-Control': 'private, max-age=600' };
const PLAGE = /^bytes=(\d{1,15})-(\d{0,15})$/;
const PLAGE_REPONSE = /^bytes (\d{1,15})-(\d{1,15})\/(?:\d{1,15}|\*)$/;
export const LIMITES = Object.freeze({
  octets: 1024 ** 3,        // 1 Gio par réponse : bien au-delà d’un album entier en FLAC
  inactivite: 60_000,       // un flux en pause (le navigateur ne lit plus) est coupé ; il reprend par une plage
  duree: 60 * 60_000,       // durée maximale d’une réponse
  attente: 15_000,          // délai de premier octet de Plex
  simultanes: 6,            // flux privés ouverts en même temps
});
export const LIMITES_PUBLIQUES = Object.freeze({
  plage: 2 * 1024 * 1024,   // une réponse publique ne dépasse jamais 2 Mio : la lecture avance par plages successives
  duree: 2 * 60_000,
  simultanes: 4,            // flux publics ouverts en même temps, tous visiteurs confondus
  parAdresse: 2,            // flux publics ouverts en même temps par adresse
  requetes: 600,            // requêtes publiques par adresse et par fenêtre (listes, jaquettes, plages)
  fenetre: 10 * 60_000,
});

// Réglage de l’écoute publique : DATA_DIR/reglages/modules/musique/reglages.json (0600, dossiers 0700).
function creerReglages(dossierDonnees) {
  const racine = dossierDonnees ? resolve(dossierDonnees) : null;
  const dossier = racine && join(cheminsDonnees(racine).modules, 'musique');
  const fichier = dossier && join(dossier, 'reglages.json');
  const DEFAUT = Object.freeze({ publique: false, sections: [] });
  const normaliser = (brut) => ({ publique: brut?.publique === true,
    sections: Array.isArray(brut?.sections) ? [...new Set(brut.sections.filter((s) => typeof s === 'string' && ID.test(s)))].slice(0, 32) : [] });
  let cache = null;
  return {
    lire() {
      if (cache) return cache;
      if (!fichier) return DEFAUT;
      try {
        const contenu = lireSourcePrivee(racine, fichier, 4096);
        cache = contenu ? normaliser(JSON.parse(contenu.toString('utf8'))) : DEFAUT;
      } catch { cache = DEFAUT; }   // illisible : l’écoute publique reste fermée
      return cache;
    },
    ecrire(valeur) {
      if (!fichier) throw Object.assign(new Error('Réglages indisponibles'), { statut: 503 });
      const propre = normaliser(valeur);
      let parent = racine;
      for (const nom of relative(racine, dossier).split('/')) {
        if (!nom || nom === '..') throw new Error('Dossier de réglages invalide');
        parent = join(parent, nom);
        try { mkdirSync(parent, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
        if (!lstatSync(parent).isDirectory()) throw new Error('Dossier de réglages invalide');
      }
      const temporaire = fichier + '.' + randomBytes(8).toString('hex') + '.tmp';
      writeFileSync(temporaire, JSON.stringify(propre), { mode: 0o600, flag: 'wx' });
      try { renameSync(temporaire, fichier); } catch (e) { unlinkSync(temporaire); throw e; }
      cache = propre;
      return propre;
    },
  };
}

export function creerModule({ lireAccesPlex, dossierDonnees, journal = () => {}, transport, resoudre,
  limites = LIMITES, limitesPubliques = LIMITES_PUBLIQUES } = {}) {
  const plex = creerClientPlex({ lireAcces: lireAccesPlex, transport, resoudre });
  const reglages = creerReglages(dossierDonnees);
  const prive = plex.creerVue();
  const publique = plex.creerVue({ opaque: true, permises: async () => new Set(reglages.lire().sections) });
  const ouverte = () => reglages.lire().publique && reglages.lire().sections.length > 0 && plex.configure();
  const limiteur = creerLimiteur({ max: limitesPubliques.requetes, fenetreMs: limitesPubliques.fenetre });
  const flux = { prives: 0, publics: 0, parAdresse: new Map() };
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
      const bornesRecues = PLAGE_REPONSE.exec(plageRecue ?? '');
      if (![200, 206].includes(reponse.status) || (estPublic && reponse.status !== 206)
          || !(recu.startsWith('audio/') || recu === 'application/octet-stream')
          || (longueur !== null && (!/^\d{1,15}$/.test(longueur) || Number(longueur) > bornes.octets))
          || (reponse.status === 206 && (!bornesRecues || Number(bornesRecues[1]) !== Number(plage?.[1])
            || Number(bornesRecues[2]) - Number(bornesRecues[1]) + 1 > bornes.octets))) {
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
          if (total > bornes.octets) return suite(new Error('Flux trop volumineux'));
          relancer();
          suite(null, morceau);
        },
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

  // Listes et jaquettes, communes aux deux vues.
  async function lister(req, res, vue, [, liste, idListe, idImage], entetes) {
    try {
      if (idImage) {
        const { octets, type } = await vue.image(idImage);
        res.writeHead(200, { ...ENTETES_IMAGE, 'Content-Type': type, 'Content-Length': octets.length });
        return res.end(req.method === 'HEAD' ? undefined : octets);
      }
      if (liste === 'artistes') return repondreJson(res, 200, { albums: await vue.albums(idListe) }, entetes);
      if (liste === 'albums') return repondreJson(res, 200, { titres: await vue.titres(idListe) }, entetes);
      const { artistes, tronque } = await vue.artistes();
      return repondreJson(res, 200, { etat: 'pret', artistes, tronque }, entetes);
    } catch (erreur) {
      const statut = erreur?.statut === 404 ? 404 : 503;
      if (statut === 503) signaler('Bibliothèque Plex indisponible.');
      return repondreErreur(res, statut);
    }
  }

  async function servirReglages(req, res) {
    try {
      if (req.method === 'PUT') {
        const corps = await lireJson(req, 2048);
        if (typeof corps?.publique !== 'boolean' || !Array.isArray(corps.sections) || corps.sections.length > 32
            || !corps.sections.every((s) => typeof s === 'string' && ID.test(s))) return repondreErreur(res, 400);
        // Seules des bibliothèques musicales existantes peuvent être ouvertes au public.
        const musique = new Set(((await plex.sectionsMusique()) ?? []).map((s) => s.id));
        if (corps.sections.some((s) => !musique.has(s))) return repondreErreur(res, 400);
        reglages.ecrire(corps);
      }
      const { publique: ecoute, sections } = reglages.lire();
      const disponibles = plex.configure() ? await plex.sectionsMusique().catch(() => null) : [];
      return repondreJson(res, 200, { publique: ecoute, sections, bibliotheques: disponibles }, ENTETES);
    } catch (erreur) {
      return repondreErreur(res, [400, 413].includes(erreur?.statut) ? erreur.statut : 503);
    }
  }

  return {
    accepte: (chemin) => PRIVE.test(chemin),
    async servir(req, res, url) {
      const route = PRIVE.exec(url.pathname);
      const ecriture = route[1] === 'reglages' && req.method === 'PUT';
      if (!['GET', 'HEAD'].includes(req.method) && !ecriture) {
        res.writeHead(405, { ...ENTETES, Allow: route[1] === 'reglages' ? 'GET, HEAD, PUT' : 'GET, HEAD' });
        return res.end();
      }
      if (route[1] === 'reglages') return servirReglages(req, res);
      const id = route[3] ?? route[4] ?? route[5];
      if (id !== undefined && !ID.test(id)) return repondreErreur(res, 404);
      if (route[5]) return relayer(req, res, prive, route[5]);
      if (!route[4] && !plex.configure()) return repondreJson(res, 200, { etat: 'non-configure' }, ENTETES);
      return lister(req, res, prive, [null, route[2], route[3], route[4]], ENTETES);
    },

    // Écoute publique : appelée par le routeur sans session, en GET ou HEAD seulement (voir server/index.js).
    acceptePublic: (chemin) => PUBLIC.test(chemin),
    async servirPublic(req, res, url, { adresse = '?' } = {}) {
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(405, { ...ENTETES, Allow: 'GET, HEAD' });
        return res.end();
      }
      // Réglage désactivé : même réponse qu’une route absente, sans aucun appel à Plex.
      if (!ouverte()) return repondreErreur(res, 404);
      const essai = limiteur.verifier(adresse);
      if (!essai.ok) {
        res.writeHead(429, { ...ENTETES, 'Retry-After': String(Math.ceil(essai.reessayerMs / 1000)), 'Content-Type': 'application/json; charset=utf-8' });
        return res.end('{"erreur":"Trop de requêtes"}');
      }
      limiteur.echec(adresse);   // chaque requête publique compte
      const route = PUBLIC.exec(url.pathname);
      if (url.search) return repondreErreur(res, 404);
      if (route[5]) return relayer(req, res, publique, route[5], { public: true, adresse });
      return lister(req, res, publique, [null, route[2], route[3], route[4]], ENTETES);
    },
  };
}
