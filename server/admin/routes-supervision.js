// Routes privées de la supervision et des notifications (#811). « informations » est servie avant la barrière.
import { join } from 'node:path';
import { lstat, opendir, statfs } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { idMaintenance, repondreMaintenance } from '../supervision/routes-maintenance.js';
import { CHEMIN_SMART, repondreSmart } from '../smart/routes.js';
import { repondreJson, repondreErreur, lireJson } from '../securite.js';
import { SERVICES_PRIVES, FENETRES_SUPERVISION, MESURES_SUPERVISION } from '../disposition.js';
import { cartesDuService } from '../../web/public/services-cartes.js';
import { decrireSourcesNotifications } from '../supervision/centre-notifications.js';
import paquet from '../../package.json' with { type: 'json' };
import donneesDefaut from '../../data/disposition.defaut.json' with { type: 'json' };
import { PAS } from '../supervision/stockage.js';
import { mesureDemo } from '../supervision/demo.js';
import { NON_TRAITEE } from '../routes-commun.js';
import { lireRangement } from '../chemins-donnees.js';

// Extension de la réponse privée existante. Seuls des états bornés sortent de la base en lecture seule.
function lireActivitesSupervision(fichier, regles, maintenant) {
  const familleDuSignal = (nom) => nom === 'raid' ? 'raid'
    : nom === 'temperature' || nom.startsWith('temperature:') ? 'temperature'
      : nom === 'volume' || nom.startsWith('volume_') ? 'espace'
        : nom === 'memoire' ? 'memoire'
          : nom === 'docker' ? 'conteneurs'
            : nom === 'systemd' ? 'systemd'
              : nom.startsWith('synology:') ? (nom.startsWith('synology:partage:') ? 'montages' : 'synology')
                : '';
  const db = new DatabaseSync(fichier, { readOnly: true });
  try {
    const signaux = db.prepare(`SELECT nom FROM signaux WHERE actif = 1 AND date BETWEEN ? AND ? LIMIT 64`)
      .all(maintenant - 2 * PAS, maintenant);
    const bilans = db.prepare(`SELECT DISTINCT substr(bilan, -5, 2) AS heure FROM envois
      WHERE bilan IS NOT NULL AND livre IS NULL AND date BETWEEN ? AND ? LIMIT 2`).all(maintenant - 60 * 60_000, maintenant);
    return {
      alertesActives: [...new Set(signaux.map(({ nom }) => familleDuSignal(nom)))]
        .filter((id) => id && regles?.[id]?.active === true),
      bilanEnCours: bilans.some(({ heure }) => ['08', '21'].includes(heure) && regles?.['bilan' + heure]?.active === true),
    };
  } finally { db.close(); }
}

export function creerRoutesSupervision(app) {
  const { stockage, privees, cameras, boutique, dossierDonnees } = app;
  let diagnosticSources, expirationDiagnostic = 0;
  async function lireDiagnosticSources() {
    const widgets = Object.values(stockage.lire().widgets);
    const catalogue = new Set(widgets.filter((w) => w.type === 'prive-catalogue').map((w) => w.config.service));
    // File Browser et Beszel sont absorbés par le portail et leurs conteneurs retirés du serveur (vérifié le 26/11/2026) :
    // on ne les sonde plus, sauf si un widget de la disposition les utilise encore.
    const absorbes = new Set(['filebrowser', 'beszel'].filter((id) => !catalogue.has(id) && !widgets.some((w) => w.config?.service === id)));
    const services = new Set([...SERVICES_PRIVES, ...catalogue].filter((id) => !absorbes.has(id)).slice(0, 48));
    // Chaque lecture est accompagnée du cache qui l'a servie : le diagnostic attend le renouvellement
    // déjà lancé et signale un échec, même quand la dernière valeur a été servie immédiatement.
    const lectures = [
      ['docker', () => privees.lire('conteneurs'), () => privees.dernierEtat?.('conteneurs')],
      ...['nexus', 'synology', 'freebox'].map((id) => ['serveur-' + id, () => privees.lire('serveur', id),
        () => privees.dernierEtat?.('serveur', id)]),
      ...['netgear', 'hp'].map((id) => ['appareil-' + id, () => privees.lire('appareil', id),
        () => privees.dernierEtat?.('appareil', id)]),
      ...['lumieres', 'reseau', 'sorties'].map((id) => [id, () => privees.lire(id), () => privees.dernierEtat?.(id)]),
      ['cameras', async () => {
        const noms = cameras?.noms() ?? [];
        if (!noms.length) return { etat: 'inconnu' };
        // Une seule lecture d’aperçu à la fois, sans ouvrir de flux ni renvoyer d’image.
        for (const nom of noms) if (!(await cameras.lire(nom))) return null;
        return { etat: 'ok' };
      }],
      ...[...services].map((id) => ['service-' + id, async () => {
        const donnees = await boutique?.lire(id, { legacy: !catalogue.has(id) });
        return donnees ?? privees.lire('service', id);
      }, () => boutique?.etatCache?.(id) ?? privees.dernierEtat?.('service', id)]),
    ];
    const etats = [];
    // Les lecteurs existants bornent leurs requêtes. Six lectures à la fois, partagées entre les sessions.
    for (let i = 0; i < lectures.length; i += 6) {
      etats.push(...await Promise.all(lectures.slice(i, i + 6).map(async ([id, lire, cache]) => {
        let etat = 'indisponible';
        try {
          const d = await lire();
          if (cache) {
            const entree = cache();
            await entree?.attendre?.();
            if (entree?.echec?.()) throw new Error('Dernière collecte en échec');
          }
          if (d?.demo === true) etat = 'demo';
          else if (d?.etat === 'hors-ligne') etat = 'hors-ligne';
          else if (d?.etat === 'inconnu' || d?.etat === 'retire') etat = 'inconnu';
          else if (d) etat = 'ok';
        } catch { /* Les réponses et erreurs des sources restent côté serveur. */ }
        return [id, etat];
      })));
    }
    return Object.fromEntries(etats);
  }
  // Mesure logique des fichiers du dossier de données, sans ouvrir leur contenu.
  async function espaceDonnees() {
    const volume = await statfs(dossierDonnees);
    const disponible = volume.bsize * volume.bavail;
    const dossiers = [dossierDonnees];
    const limite = AbortSignal.timeout(2000);
    let utilise = 0, compte = 0;
    try {
      while (dossiers.length) {
        limite.throwIfAborted();
        const parent = dossiers.pop();
        for await (const entree of await opendir(parent)) {
          limite.throwIfAborted();
          if (++compte > 10000) return { utilise: null, disponible };
          const chemin = join(parent, entree.name);
          if (entree.isDirectory()) dossiers.push(chemin);
          else if (entree.isFile()) {
            const fichier = await lstat(chemin);
            if (fichier.isFile()) utilise += fichier.size;
          }
        }
      }
    } catch { return { utilise: null, disponible }; }
    return { utilise, disponible };
  }

  async function avantBarriere({ req, res, chemin, s, ouvert }) {
    const { auth, versionExecution, canalVersion, licencePolices } = app;
    if (chemin === '/admin/api/prive/informations' && req.method === 'GET') {
      const cache = { 'Cache-Control': 'no-store' };
      if (!s || (ouvert && !auth.session(req, { passif: true }))) {
        return repondreJson(res, 401, { erreur: 'Connexion requise' }, cache);
      }
      try {
        const d = stockage.lire();
        const [stockageDonnees, docker] = await Promise.all([
          espaceDonnees().catch(() => ({ utilise: null, disponible: null })),
          privees.lire('conteneurs').catch(() => null),
        ]);
        return repondreJson(res, 200, {
          nom: 'Iportail', version: versionExecution, canalVersion,
          versionDeclaree: paquet.version, versionCompatibilite: paquet.version,
          dernierEnregistrement: stockage.dernierEnregistrement(),
          pages: d.pages.length, apps: Object.keys(d.apps).length, widgets: Object.keys(d.widgets).length,
          etatConteneurs: docker?.demo ? 'non_configure' : docker ? 'disponible' : 'indisponible',
          conteneurs: docker && !docker.demo ? docker.elements.length : null,
          stockage: stockageDonnees,
          rangementVolume: app.opts.rangementVolume ?? (lireRangement(dossierDonnees) ? 'v1' : 'historique'),
          credits: donneesDefaut.creditsReglages, licencePolices,
        }, cache);
      } catch { return repondreJson(res, 503, { erreur: 'Indisponible' }, cache); }
    }
    return NON_TRAITEE;
  }

  async function apresBarriere({ req, res, chemin, parametres, ouvert, sessionReelle }) {
    const { auth, echeances, reseau, sessionDeverrouillee, salonsDiscord, supervision, suiviServices, smart, modules,
      TYPE_NOTIFICATION_RESEAU, opts, chemins, texteAppareil, env, essaiLocal, sansAuth } = app;
    if (chemin === '/admin/api/prive/diagnostic') {
      if (req.method !== 'GET') return repondreErreur(res, 405);
      if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
      if (parametres.size) return repondreErreur(res, 400);
      if (!diagnosticSources || Date.now() >= expirationDiagnostic) {
        expirationDiagnostic = Infinity;
        diagnosticSources = lireDiagnosticSources().finally(() => { expirationDiagnostic = Date.now() + 15_000; });
      }
      const sources = await diagnosticSources;
      if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
      return repondreJson(res, 200, { sources }, { 'Cache-Control': 'no-store' });
    }

    const routeEcheances = /^\/admin\/api\/prive\/echeances(?:\/(verifier))?$/.exec(chemin);
    if (routeEcheances) {
      const action = routeEcheances[1];
      const cache = { 'Cache-Control': 'no-store' };
      try {
        if (!action && req.method === 'GET') return repondreJson(res, 200, echeances.lire(), cache);
        if (action === 'verifier' && req.method === 'POST') return repondreJson(res, 200, await echeances.verifier(), cache);
        return repondreErreur(res, 405);
      } catch (e) { return repondreErreur(res, [400, 413].includes(e.statut) ? e.statut : 503); }
    }

    if (chemin === '/admin/api/prive/reseau') {
      if (!['GET', 'POST'].includes(req.method)) { res.setHeader('Allow', 'GET, POST'); return repondreErreur(res, 405); }
      if (parametres.size) return repondreErreur(res, 400);
      try {
        const donnees = req.method === 'GET' ? await reseau.lire() : await reseau.modifier(await lireJson(req, 1024));
        // Une lecture peut se terminer après la fermeture de la session.
        if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      } catch (e) { return repondreErreur(res, [400, 404, 413].includes(e.statut) ? e.statut : 503); }
    }

    const routeDiscord = /^\/admin\/api\/prive\/notifications\/discord(?:\/([a-z0-9-]{1,36})(\/test)?)?$/.exec(chemin);
    if (routeDiscord) {
      const [, id, test] = routeDiscord;
      const cache = { 'Cache-Control': 'no-store' };
      if (parametres.size) return repondreErreur(res, 400);
      const sessionValide = () => sessionDeverrouillee(req);
      try {
        if (!id && req.method === 'GET') {
          const groupes = await salonsDiscord.lire();
          if (!sessionValide()) return repondreErreur(res, 401);
          return repondreJson(res, 200, { groupes }, cache);
        }
        if (id && req.method === 'POST') {
          const statut = test ? await salonsDiscord.tester(id)
            : await salonsDiscord.modifier(id, await lireJson(req, 512), sessionValide);
          return statut === 200 ? repondreJson(res, 200, { ok: true }, cache) : repondreErreur(res, statut);
        }
        res.setHeader('Allow', id ? 'POST' : 'GET');
        return repondreErreur(res, 405);
      } catch (e) { return repondreErreur(res, [400, 413].includes(e.statut) ? e.statut : 503); }
    }

    // Bilan à la demande (matin ou soir) : écriture, donc POST avec session et contrôle anti-falsification comme les autres routes.
    const routeBilan = /^\/admin\/api\/prive\/notifications\/bilan\/(matin|soir)$/.exec(chemin);
    if (routeBilan) {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return repondreErreur(res, 405);
      }
      if (parametres.size) return repondreErreur(res, 400);
      try {
        await lireJson(req, 64);
        const { statut, ...resultat } = await supervision.bilanMaintenant(routeBilan[1]);
        return statut === 200 ? repondreJson(res, 200, resultat, { 'Cache-Control': 'no-store' }) : repondreErreur(res, statut);
      } catch (e) { return repondreErreur(res, e.statut === 400 || e.statut === 413 ? e.statut : 503); }
    }

    // Nombre de non lues, sans aucun contenu : il sert aussi l’écran verrouillé (issue #513).
    if (chemin === '/admin/api/prive/notifications/non-lues') {
      const cache = { 'Cache-Control': 'no-store' };
      if (req.method !== 'GET') return repondreErreur(res, 405);
      try { return repondreJson(res, 200, { nonLues: supervision.compterNonLues() }, cache); }
      catch { return repondreErreur(res, 503); }
    }

    const actionCentre = /^\/admin\/api\/prive\/notifications\/centre(?:\/(lire|effacer))?$/.exec(chemin);
    if (actionCentre) {
      const action = actionCentre[1];
      const cache = { 'Cache-Control': 'no-store' };
      try {
        if (!action && req.method === 'GET') return repondreJson(res, 200, supervision.lireCentre(), cache);
        if (!action || req.method !== 'POST') return repondreErreur(res, 405);
        const corps = await lireJson(req, action === 'effacer' ? 4096 : 512);
        const idValide = (id) => Number.isSafeInteger(id) && id > 0;
        if (action === 'effacer' && corps && Object.hasOwn(corps, 'ids')) {
          const { ids } = corps;
          if (Object.hasOwn(corps, 'id') || !Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every(idValide)) {
            return repondreErreur(res, 400);
          }
          supervision.modifierCentre(action, ids);
        } else {
          if (!idValide(corps?.id)) return repondreErreur(res, 400);
          supervision.modifierCentre(action, corps.id);
        }
        return repondreJson(res, 200, { ok: true }, cache);
      } catch (e) { return repondreErreur(res, e.statut === 400 || e.statut === 413 ? e.statut : 503); }
    }
    if (idMaintenance(chemin)) return repondreMaintenance(req, res, idMaintenance(chemin), suiviServices);
    if (chemin === CHEMIN_SMART) return repondreSmart(req, res, smart, modules.has('serveur'));
    const ficheService = /^\/admin\/api\/prive\/services-supervises\/([a-z][a-z0-9-]{0,39})$/.exec(chemin)?.[1];
    if (chemin === '/admin/api/prive/services-supervises' || ficheService) {
      if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return repondreErreur(res, 405); }
      const idIncident = parametres.get('incident');
      if (parametres.size && (!ficheService || parametres.size !== 1 || !/^[1-9]\d{0,14}$/.test(idIncident ?? '')))
        return repondreErreur(res, 400);
      try {
        const cache = { 'Cache-Control': 'no-store' };
        if (!ficheService) return repondreJson(res, 200, suiviServices.lire(), cache);
        const fiche = suiviServices.lireFiche(ficheService);
        if (!fiche) return repondreErreur(res, 404);
        const incident = idIncident ? suiviServices.lireIncident(ficheService, Number(idIncident)) : null;
        if (idIncident && !incident) return repondreErreur(res, 404);
        return repondreJson(res, 200, { ...fiche, cartes: cartesDuService(stockage.lire(), ficheService),
          ...(incident && { incident }) }, cache);
      } catch { return repondreErreur(res, 503); }
    }
    const mesure = /^\/admin\/api\/prive\/supervision\/([a-z-]+)$/.exec(chemin)?.[1];
    if (mesure === 'direct') {
      if (!sessionReelle) return repondreErreur(res, 401);
      if (req.method !== 'GET') return repondreErreur(res, 405);
      if (parametres.size) return repondreErreur(res, 400);
      if (!privees?.lireStatistiquesDirectes) return repondreErreur(res, 503);
      try {
        const direct = await privees.lireStatistiquesDirectes();
        return repondreJson(res, 200, direct, { 'Cache-Control': 'no-store, private' });
      } catch { return repondreErreur(res, 503); }
    }
    if (mesure && req.method === 'GET') {
      const historiqueDedie = ['capteurs', 'conteneurs-cpu', 'nas'].includes(mesure);
      if (mesure !== 'notifications' && !historiqueDedie && !MESURES_SUPERVISION.includes(mesure)) return repondreErreur(res, 404);
      const fenetre = parametres.get('fenetre') ?? '24h';
      if (historiqueDedie && [...parametres.keys()].some((cle) => cle !== 'fenetre')) return repondreErreur(res, 400);
      // La vue Activité partage les routes des widgets, qui conservent leur fenêtre de 30 jours.
      const heure = fenetre === '1h' && ['nas', 'cpu', 'memoire', 'reseau'].includes(mesure);
      if ((mesure === 'nas' || heure) && !sessionReelle) return repondreErreur(res, 401);
      if (mesure === 'conteneurs-cpu' && fenetre !== '24h'
        || mesure === 'nas' && !heure && !['24h', '7j'].includes(fenetre)) return repondreErreur(res, 400);
      if (mesure !== 'notifications' && ((!heure && !FENETRES_SUPERVISION.includes(fenetre)) || parametres.getAll('fenetre').length > 1)) {
        return repondreErreur(res, 400);
      }
      try {
        const donnees = mesure === 'notifications' ? supervision.notifications() : await supervision.lire(mesure, fenetre);
        if (mesure === 'notifications' && privees.reseauConfigure?.()) {
          donnees.sources.push(...decrireSourcesNotifications(new Set([TYPE_NOTIFICATION_RESEAU])));
        }
        if (mesure === 'notifications' && donnees.disponible) {
          const horloge = opts.horlogeSupervision || Date.now;
          Object.assign(donnees, lireActivitesSupervision(chemins.supervision,
            stockage.lire().reglages.supervision, horloge()));
        }
        const nomServeur = mesure === 'notifications' || mesure === 'nas' ? null : texteAppareil(env.SERVEUR_NOM);
        return repondreJson(res, 200, nomServeur ? { ...donnees, nomServeur } : donnees, { 'Cache-Control': 'no-store' });
      } catch {
        const demo = mesure !== 'notifications' && !historiqueDedie && essaiLocal(req) && (!ouvert || sansAuth) ? mesureDemo(mesure, fenetre) : null;
        if (demo) {
          const nomServeur = texteAppareil(env.SERVEUR_NOM);
          return repondreJson(res, 200, nomServeur ? { ...demo, nomServeur } : demo, { 'Cache-Control': 'no-store' });
        }
        return repondreErreur(res, 503);
      }
    }
    return NON_TRAITEE;
  }
  return { avantBarriere, apresBarriere };
}
