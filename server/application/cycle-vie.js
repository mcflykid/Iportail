// Écoutes HTTP, démarrage et arrêt des services avec elles, fermeture ordonnée (#811).
import { createServer } from 'node:http';
import { DELAI_CORPS_REQUETE, DELAI_CORPS_TRANSFERT } from '../securite.js';
import { surveillerVigilance } from '../supervision/vigilance.js';
import { suspendreSources, attendreSources, annulerSources } from '../sources/commun.js';
import { prechaufferWidgets } from '../prechauffage-widgets.js';

// Temps laissé aux collectes en vol pour finir à l'arrêt, avant leur annulation.
const ATTENTE_COLLECTES = 4_000;
const pause = (ms) => new Promise((resoudre) => { const minuteur = setTimeout(resoudre, ms); minuteur.unref?.(); });

export function creerCycleVie(app) {
  const { env, gestionnaire, role, stockage, dispositionPublique, privees, sourcesWidgetsPrives, sources, journal, modules,
    annoncesLan, cameras, homekit, ouvrirActualites, supervision, reseau, echeances, suiviServices, vigilance, chemins, opts,
    noterDiscord, connexions, activite } = app;
  function creer(admin) {
    const depotsLongs = admin && env.ATELIER3D_COMMANDES === '1';
    const headersTimeout = 10_000;
    const requestTimeout = depotsLongs ? headersTimeout + DELAI_CORPS_TRANSFERT : DELAI_CORPS_REQUETE;
    const s = createServer({ maxHeaderSize: 16 * 1024, headersTimeout, requestTimeout }, gestionnaire(admin, depotsLongs));
    s.keepAliveTimeout = 5_000; s.maxRequestsPerSocket = 200;
    return s;
  }
  const admin = role === 'public' ? null : creer(true);
  const publique = role === 'prive' ? null : creer(false);
  // L'adresse LAN réservée à HomeKit (macvlan) ne sert jamais le portail : toute connexion web qui y arrive est coupée.
  const adresseHomekit = env.HOMEKIT_ADRESSE?.trim();
  if (adresseHomekit) {
    for (const serveur of [admin, publique]) serveur?.on('connection', (socket) => {
      if (socket.localAddress?.replace(/^::ffff:/, '') === adresseHomekit) socket.destroy();
    });
  }
  const controlePrechauffage = env.PRECHAUFFAGE_WIDGETS === '1' ? new AbortController() : null;
  if (controlePrechauffage) {
    const ecoute = admin ?? publique;
    ecoute.once('listening', () => setImmediate(() => {
      const { signal } = controlePrechauffage;
      if (signal.aborted || !ecoute.listening) return;
      const disposition = stockage.lire();
      void prechaufferWidgets({
        publique: dispositionPublique(disposition), privee: admin ? disposition : null, privees, signal,
        sources: { cacheWidget: (nom, arg) => role === 'public' && arg === 'synology' ? null : (sourcesWidgetsPrives ?? sources).cacheWidget?.(nom, arg) },
      }).catch(() => journal('[widgets] Préchauffage interrompu.'));
    }).unref());
    ecoute.once('close', () => controlePrechauffage.abort());
  }
  const arreterModules = () => Promise.all([...modules.values()].map(m => m.arreter?.()));
  if (admin) {
    const suivreReseau = env.DEV !== '1' && privees.reseauConfigure;
    let arreterVigilance;
    admin.once('listening', () => {
      modules.get('atelier3d')?.demarrer?.();
      if (env.NODE_ENV === 'production' && env.DEV !== '1') annoncesLan.demarrer();
      cameras.demarrer();
      if (modules.has('maison')) void homekit?.demarrer();
      if (modules.has('actualites')) {
        void ouvrirActualites().then(service => { if (admin.listening) service?.moteur.demarrer(); });
      }
      supervision.demarrer();
      if (suivreReseau) reseau.demarrer(privees.reseauConfigure);
      echeances.demarrer();
      suiviServices.demarrer();
      void privees.demarrerDocker?.();
      void privees.demarrerEnedis?.();
      if (modules.has('maison')) privees.energieMaison?.demarrer();
      if (vigilance) {
        arreterVigilance = surveillerVigilance({ lire: vigilance, fichier: chemins.supervision,
          reglages: () => stockage.lire().reglages, horloge: opts.horlogeSupervision, journal, noterDiscord });
      }
    });
    admin.once('close', () => {
      annoncesLan.arreter();
      connexions.fermer();
      void cameras.arreter().catch(() => journal('[camera] Arrêt du relais indisponible.'));
      void homekit?.arreter();
      void app.actualites?.then(service => service?.moteur.arreter());
      if (suivreReseau) reseau.arreter();
      void suiviServices.arreter()?.catch(() => {});
      echeances.arreter();
      privees.arreterDocker?.();
      void privees.arreterEnedis?.();
      privees.energieMaison?.arreter();
      arreterVigilance?.();
      void supervision.arreter().catch(() => journal('[supervision] arrêt indisponible'))
        .finally(() => { try { activite?.fermer(); } catch { journal('[activite] arrêt indisponible'); } });
      void arreterModules();
    });
  }
  // Fermeture ordonnée, partagée avec l'arrêt du processus (SIGTERM) et bornée à ~5 s, sous les 10 s
  // de `docker stop` avant SIGKILL :
  // 1. plus aucune collecte ne démarre (un relevé encore valable reste servi) et la supervision s'arrête
  //    aussitôt, sans attendre les collectes : elle ne relance plus de cycle ni d'alerte ;
  // 2. les collectes en vol ont `ATTENTE_COLLECTES` pour finir, puis celles qui restent sont annulées ;
  // 3. caméra et modules s'arrêtent ; 4. les écoutes HTTP ferment en dernier.
  // Aucune écriture d'une source ne suit le retour de cette fonction.
  const fermer = async ({ ecoutes = [], attente = ATTENTE_COLLECTES } = {}) => {
    controlePrechauffage?.abort();
    suspendreSources();
    const arretSupervision = Promise.resolve().then(() => supervision?.arreter?.())
      .catch(() => journal('[supervision] arrêt indisponible'));
    await Promise.race([Promise.allSettled([arretSupervision, attendreSources(attente)]), pause(attente)]);
    annulerSources();
    await Promise.race([Promise.allSettled([arretSupervision, attendreSources(1_000)]), pause(1_000)]);
    await Promise.allSettled([
      Promise.resolve().then(() => cameras?.arreter?.()).catch(() => journal('[camera] Arrêt du relais indisponible.')),
      Promise.resolve().then(() => homekit?.arreter()),
      arreterModules(),
    ]);
    await Promise.allSettled(ecoutes.filter(Boolean).map((serveur) => new Promise((resoudre) => serveur.close(() => resoudre()))));
  };
  return { admin, publique, fermer, arreterModules };
}
