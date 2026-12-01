import { creerLimiteur, enTetesSecurite, lireJson, repondreErreur, repondreJson } from '../../../server/securite.js';

const limiteurApercu = creerLimiteur({ max: 20, fenetreMs: 60_000 });

export function servirImageActualites(req, res, image) {
  if (!image) return repondreErreur(res, 404);
  enTetesSecurite(res, { cache: 'no-store' });
  res.writeHead(200, { 'Content-Type': image.type, 'Content-Length': image.octets.length });
  return res.end(req.method === 'HEAD' ? undefined : image.octets);
}

export async function servirActualites(moteur, req, res, chemin, parametres, session) {
  const cache = { 'Cache-Control': 'private, no-store' };
  const repondre = (d) => repondreJson(res, 200, d, cache);
  const id = /^article\/([a-f0-9]{32})$/.exec(chemin)?.[1];
  const source = /^sources\/([1-9]\d{0,8})$/.exec(chemin)?.[1];
  const retirer = /^sources\/([1-9]\d{0,8})\/supprimer$/.exec(chemin)?.[1];
  const deplacer = /^sources\/([1-9]\d{0,8})\/deplacer$/.exec(chemin)?.[1];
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
        res.writeHead(200, { ...cache, 'Content-Type': 'text/x-opml; charset=utf-8',
          'Content-Disposition': 'attachment; filename="abonnements.opml"' });
        return res.end(document);
      }
      if (id) return repondre(moteur.lire(id));
    }
    if (chemin === 'vues' && req.method === 'POST') return repondre({ vues: moteur.ajouterVue(await lireJson(req, 2048)) });
    if (vue && req.method === 'PATCH') return repondre({ vues: moteur.renommerVue(vue, await lireJson(req, 2048)) });
    if (vue && req.method === 'DELETE') return repondre({ vues: moteur.supprimerVue(vue) });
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
    if ([400, 409, 422].includes(e?.statut) && e.message !== 'Actualités indisponibles.')
      return repondreJson(res, e.statut, { erreur: e.message }, cache);
    return repondreErreur(res, [400, 404, 413, 429].includes(e?.statut) ? e.statut : 503);
  }
}
