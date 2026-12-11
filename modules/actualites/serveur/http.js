import { creerLimiteur, enTetesSecurite, lireJson, repondreErreur, repondreJson } from '../../../server/socle.js';
import { erreur } from './stockage.js';

const limiteurApercu = creerLimiteur({ max: 20, fenetreMs: 60_000 });
const LIMITE_OPML = 512 * 1024;
const CACHE_PRIVE = { 'Cache-Control': 'private, no-store' };
let lecturesOpml = 0;

async function lireOpml(req) {
  const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/xml' || ![undefined, 'identity'].includes(req.headers['content-encoding'])) throw erreur(400);
  if (Number(req.headers['content-length']) > LIMITE_OPML) throw erreur(413);
  if (lecturesOpml >= 4) throw erreur(429);
  lecturesOpml++;
  try {
    const octets = await new Promise((resolve, reject) => {
      let taille = 0, termine = false;
      const morceaux = [];
      const minuteur = setTimeout(() => finir(erreur(408, 'L’envoi du fichier a expiré.')), 10_000);
      minuteur.unref();
      function finir(e) {
        if (termine) return;
        termine = true;
        clearTimeout(minuteur);
        req.off('data', lire);
        req.off('end', terminer);
        if (e) { req.pause(); reject(e); }
        else resolve(Buffer.concat(morceaux, taille));
      }
      function terminer() { finir(); }
      function lire(bloc) {
        taille += bloc.length;
        if (taille > LIMITE_OPML) finir(erreur(413));
        else morceaux.push(bloc);
      }
      req.once('error', () => finir(erreur(400)));
      req.once('close', () => { if (!req.complete) finir(erreur(400)); });
      req.on('data', lire);
      req.once('end', terminer);
    });
    try { return new TextDecoder('utf-8', { fatal: true }).decode(octets); }
    catch { throw erreur(400, 'Choisissez un fichier OPML encodé en UTF-8.'); }
  } finally { lecturesOpml--; }
}

export function servirImageActualites(req, res, image) {
  if (!image) return repondreErreur(res, 404);
  enTetesSecurite(res, { cache: 'no-store' });
  res.writeHead(200, { 'Content-Type': image.type, 'Content-Length': image.octets.length });
  return res.end(req.method === 'HEAD' ? undefined : image.octets);
}

function repondreErreurActualites(res, e) {
  if (e?.code === 'QUOTA_MODULE') return repondreJson(res, 507, { erreur: e.message }, CACHE_PRIVE);
  if ([400, 408, 409, 422].includes(e?.statut) && e.message !== 'Actualités indisponibles.')
    return repondreJson(res, e.statut, { erreur: e.message }, CACHE_PRIVE);
  return repondreErreur(res, [400, 404, 413, 429].includes(e?.statut) ? e.statut : 503);
}

export async function servirSelectionActualites(moteur, req, res) {
  try {
    const corps = await lireJson(req, 8192);
    if (!corps || typeof corps !== 'object' || Array.isArray(corps)) return repondreErreur(res, 400);
    moteur.marquerSelection(corps);
    return repondreJson(res, 200, { nonLus: moteur.compter() }, CACHE_PRIVE);
  } catch (e) { return repondreErreurActualites(res, e); }
}

export async function servirActualites(moteur, req, res, chemin, parametres, session) {
  const repondre = (d) => repondreJson(res, 200, d, CACHE_PRIVE);
  const id = /^article\/([a-f0-9]{32})$/.exec(chemin)?.[1];
  const source = /^sources\/([1-9]\d{0,8})$/.exec(chemin)?.[1];
  const retirer = /^sources\/([1-9]\d{0,8})\/supprimer$/.exec(chemin)?.[1];
  const deplacer = /^sources\/([1-9]\d{0,8})\/deplacer$/.exec(chemin)?.[1];
  const verifier = /^sources\/([1-9]\d{0,8})\/verifier$/.exec(chemin)?.[1];
  const image = /^image\/([a-f0-9]{24})$/.exec(chemin)?.[1];
  const vue = /^vues\/([a-f0-9]{32})$/.exec(chemin)?.[1];
  const filtres = () => ({
    filtre: parametres.get('filtre') ?? undefined,
    source: parametres.has('source') ? Number(parametres.get('source')) : undefined,
    categorie: parametres.get('categorie') ?? undefined,
    recherche: parametres.get('recherche') ?? undefined,
  });
  try {
    if (image && ['GET', 'HEAD'].includes(req.method)) {
      return servirImageActualites(req, res, await moteur.publication.imagePrivee(image));
    }
    if (req.method === 'GET') {
      if (chemin === 'vues') return repondre({ vues: moteur.vues() });
      if (chemin === 'articles') return repondre(moteur.lister({ ...filtres(), page: Number(parametres.get('page') ?? 0) }));
      if (chemin === 'compteur') return repondre({ nonLus: moteur.compter() });
      if (chemin === 'reglages') return repondre(moteur.reglages());
      if (chemin === 'abonnements.opml') {
        const document = moteur.exporter();
        res.writeHead(200, { ...CACHE_PRIVE, 'Content-Type': 'text/x-opml; charset=utf-8',
          'Content-Disposition': 'attachment; filename="abonnements.opml"' });
        return res.end(document);
      }
      if (id) return repondre(moteur.lire(id));
    }
    if (chemin === 'vues' && req.method === 'POST') return repondre({ vues: moteur.ajouterVue(await lireJson(req, 2048)) });
    if (vue && req.method === 'PATCH') return repondre({ vues: moteur.renommerVue(vue, await lireJson(req, 2048)) });
    if (vue && req.method === 'DELETE') return repondre({ vues: moteur.supprimerVue(vue) });
    if (req.method === 'POST' && chemin === 'import-opml/apercu')
      return repondre(moteur.apercuOpml(await lireOpml(req), session));
    if (req.method === 'POST' && chemin === 'import-opml/confirmer') {
      const corps = await lireJson(req, 512);
      if (!corps || typeof corps.lot !== 'string' || Object.keys(corps).length !== 1
        || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(corps.lot)) throw erreur(400);
      return repondre(moteur.confirmerOpml(corps.lot, session));
    }
    // Contrôle de l’article complet à la demande : borné comme l’aperçu d’un flux (une requête sortante par appel).
    if (req.method === 'POST' && verifier) {
      if (!limiteurApercu.verifier('actualites').ok) return repondreErreur(res, 429);
      limiteurApercu.echec('actualites');
      return repondre({ source: await moteur.verifierSource(Number(verifier)) });
    }
    if (req.method === 'POST' && (id || source || retirer || deplacer || ['sources', 'apercu', 'categories', 'tout-lire'].includes(chemin))) {
      const corps = await lireJson(req, 8192);
      if (!corps || typeof corps !== 'object' || Array.isArray(corps)) return repondreErreur(res, 400);
      if (id) {
        moteur.marquer(id, corps);
        return repondre(moteur.lire(id));
      }
      if (chemin === 'apercu') {
        if (!limiteurApercu.verifier('actualites').ok) return repondreErreur(res, 429);
        limiteurApercu.echec('actualites');
        return repondre(await moteur.previsualiser(corps.url, session));
      }
      if (source) moteur.configurer(Number(source), corps);
      else if (retirer) moteur.supprimer(Number(retirer));
      else if (deplacer) moteur.deplacer(Number(deplacer), corps.direction);
      else if (chemin === 'sources') moteur.validerApercu(corps.apercu, session, corps);
      else if (chemin === 'categories') moteur.configurerCategorie(corps.nom, corps.visible);
      else moteur.marquerTout(filtres());
      return repondre({ nonLus: moteur.compter() });
    }
    return repondreErreur(res, 404);
  } catch (e) {
    if (chemin === 'import-opml/apercu' && [408, 413, 429].includes(e?.statut)) res.setHeader('Connection', 'close');
    return repondreErreurActualites(res, e);
  }
}
