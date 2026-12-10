// Démarrage direct (`node server/index.js`) : ports, reprises vers le coffre sous verrou exclusif, verrou du volume,
// écoute et arrêt borné. Déplacé de server/index.js (#811).
import { cheminsDonnees, dossierDonneesConfigure, verifierRangementDemarrage } from '../chemins-donnees.js';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { creerStockage } from '../disposition.js';
import { creerMentions } from '../mentions.js';

const charger = createRequire(import.meta.url);
const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// Démarrage direct : `node server/index.js`
export function demarrerDirectement(env, diagnostic, creerApplication) {
  let repriseMentionsTentee = false;
  const role = env.ROLE || 'tout';
  if (!['public', 'prive', 'unique', 'tout'].includes(role)) throw new Error('ROLE invalide.');
  diagnostic.evenement('demarrage');
  diagnostic.phase('ecoute');
  const hotePublic = env.HOTE_PUBLIC || (env.DEV ? '127.0.0.1' : '0.0.0.0'), hoteAdmin = env.HOTE_ADMIN || (env.DEV ? '127.0.0.1' : '0.0.0.0');
  const portPublic = Number(env.PORT_PUBLIC || 8080), portAdmin = Number(env.PORT_ADMIN || 8081);
  const portsActifs = role === 'tout' ? [portPublic, portAdmin] : [role === 'public' ? portPublic : portAdmin];
  if (portsActifs.some(port => !Number.isInteger(port) || port < 0 || port > 65_535)) {
    throw new RangeError('Port hors plage.');
  }
  diagnostic.phase('volume');
  diagnostic.evenement('volume_verification');
  const volume = dossierDonneesConfigure(env);
  verifierRangementDemarrage(env, role, volume);
  if (role !== 'public') {
    const { reserverVolume } = charger('../stockage/verrou-volume.js');
    const { auth: fichierCompte, maisonAlias, catalogueModules, fichiersReglages, fichiersPartages, atelierCompte, disposition, sauvegardes, mentions, catalogueSources } = cheminsDonnees(volume);
    const compteAncien = existsSync(fichierCompte);
    diagnostic.phase('migration');
    diagnostic.evenement('migration_verification');
    let migrationDegradee = false;
    const signalerMigration = () => { migrationDegradee = true; };
    const reprises = [
      { fichiers: [maisonAlias], module: '../prive/sources/maison-alias.js', migrer: 'migrerAliasLumieres' },
      { fichiers: [catalogueModules], module: '../prive/catalogue-coffre.js', migrer: 'migrerCatalogueApps',
        options: { hpDeplace: existsSync(join(RACINE, 'distribution', 'hp', 'manifest.json')) &&
          !existsSync(join(RACINE, 'modules', 'hp', 'manifest.json')) } },
      { fichiers: [fichiersReglages, fichiersPartages], module: '../prive/fichiers-coffre.js', migrer: 'migrerFichiersDansCoffre' },
      { fichiers: [atelierCompte], module: '../prive/coffre-compte-atelier3d.js', migrer: 'migrerCompteAtelier3d' },
    ].filter(({ fichiers }) => fichiers.some(fichier => existsSync(fichier)));
    const { repriseDispositionNecessaire } = charger('../prive/disposition-coffre.js');
    const reprendreDisposition = repriseDispositionNecessaire(volume, disposition, sauvegardes);
    if (reprendreDisposition || compteAncien || reprises.length || existsSync(catalogueSources) || existsSync(mentions)) {
      diagnostic.evenement('migration_application');
    }
    if (reprendreDisposition) {
      const exclusif = reserverVolume(volume, true);
      try {
        const { creerCoffre } = charger('../prive/coffre.js');
        creerStockage({ dossierDonnees: volume, fichierDefaut: join(RACINE, 'data', 'disposition.defaut.json'),
          coffre: creerCoffre({ dossier: volume, env, lectureStricte: true }) });
      } finally { exclusif.close(); }
    }
    if (existsSync(catalogueSources)) {
      try {
        const exclusif = reserverVolume(volume, true);
        try {
          const { reprendreConnecteurs } = charger('../prive/coffre-connecteurs.js');
          const { creerCoffre } = charger('../prive/coffre.js');
          const nombre = reprendreConnecteurs(volume, creerCoffre({ dossier: volume, env, lectureStricte: true }));
          diagnostic.evenement(nombre ? 'migration_connecteurs_verifies' : 'migration_connecteurs_absents');
        } finally { exclusif.close(); }
      } catch {
        signalerMigration();
      }
    }
    if (existsSync(mentions)) {
      repriseMentionsTentee = true;
      try {
        const exclusif = reserverVolume(volume, true);
        try {
          const { creerCoffre } = charger('../prive/coffre.js');
          creerMentions(volume, { coffre: creerCoffre({ dossier: volume, env, lectureStricte: true }), journal: signalerMigration });
        } finally { exclusif.close(); }
      } catch {
        signalerMigration();
      }
    }
    if (compteAncien || reprises.length) {
      let exclusif;
      try {
        exclusif = reserverVolume(volume, true);
        const { creerCoffre } = charger('../prive/coffre.js');
        const ouvrir = () => creerCoffre({ dossier: volume, env, lectureStricte: true });
        if (compteAncien) {
          const repris = charger('../prive/compte-coffre.js').migrerCompteAdmin(volume, ouvrir);
          diagnostic.evenement(repris ? 'migration_reprise_verifiee' : 'migration_reprise_ignoree');
        }
        for (const reprise of reprises) {
          try {
            const repris = charger(reprise.module)[reprise.migrer](volume, ouvrir, reprise.options);
            diagnostic.evenement(repris ? 'migration_reprise_verifiee' :
              reprise.migrer === 'migrerCompteAtelier3d' ? 'migration_atelier_ignoree' : 'migration_reprise_ignoree');
          } catch { signalerMigration(); }
        }
      } catch {
        if (compteAncien) throw new Error('Reprise du compte interrompue. Vérifiez le coffre et le volume.');
        signalerMigration();
      } finally { exclusif?.close(); }
    }
    diagnostic.evenement(migrationDegradee ? 'migration_degradee' : 'migration_terminee');
    diagnostic.phase('volume');
    const verrou = reserverVolume(volume);
    process.once('exit', () => verrou.close());
    diagnostic.evenement('volume_verrouille');
  }
  if (role === 'public') diagnostic.evenement('volume_lecture_seule');
  diagnostic.phase('application');
  const app = creerApplication({ env, reprendreMentions: !repriseMentionsTentee, reprendreConnecteurs: false,
    diagnosticDemarrage: diagnostic });
  if (app.auth) diagnostic.evenement(app.auth.configure() ? 'administrateur_configure' : 'installation_attendue');
  let arretEnCours = false;
  const arret = async (statut = 0) => {
    if (arretEnCours) return;
    arretEnCours = true;
    // Même ordre que `fermer()` ; filet de sécurité avant le SIGKILL de Docker (10 s).
    diagnostic.evenement('arret_demande');
    const limite = setTimeout(() => {
      diagnostic.evenement('arret_delai');
      process.exit(statut || 1);
    }, 9_000);
    limite.unref();
    try {
      await app.fermer({ ecoutes: [app.publique, app.admin] });
      diagnostic.evenement('arret_termine');
    } catch {
      diagnostic.evenement('arret_echec');
      statut ||= 1;
    } finally { clearTimeout(limite); }
    process.exit(statut);
  };
  const ecouter = (serveur, port, hote, evenement) => {
    serveur?.once('error', () => {
      if (arretEnCours) return;
      diagnostic.phase('ecoute');
      diagnostic.echec();
      void arret(1);
    });
    serveur?.listen(port, hote, () => diagnostic.evenement(evenement));
  };
  diagnostic.phase('ecoute');
  diagnostic.evenement('ecoute_attendue');
  ecouter(app.publique, portPublic, hotePublic, 'public_disponible');
  ecouter(app.admin, portAdmin, hoteAdmin, 'admin_disponible');
  process.on('SIGTERM', () => arret()); process.on('SIGINT', () => arret());
}
