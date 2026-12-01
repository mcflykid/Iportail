import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DOSSIER_LOCAL = fileURLToPath(new URL('../data/runtime', import.meta.url));

export function dossierDonneesConfigure(env, defaut = DOSSIER_LOCAL) {
  return env.DATA_DIR || defaut;
}

// Disposition historique du volume. La résolution seule ne lit ni ne crée de fichier.
export function cheminsDonnees(racine) {
  const actualites = join(racine, 'actualites');
  const maison = join(racine, 'maison');
  const atelier = join(racine, 'atelier3d');
  const atelierVendor = join(atelier, 'private', 'vendor');
  return {
    disposition: join(racine, 'disposition.json'),
    sauvegardes: join(racine, 'sauvegardes'),
    auth: join(racine, 'auth.json'),
    sessions: join(racine, 'sessions.json'),
    codeInstallation: join(racine, 'code-installation'),
    appareilsConfiance: join(racine, 'appareils-confiance.cle'),
    modeLocal: join(racine, 'sans-mot-de-passe.json'),
    coffre: join(racine, 'coffre.json'),
    coffreCle: join(racine, 'coffre.cle'),
    coffreIllisible: date => join(racine, `coffre.illisible-${date.toISOString().replace(/[:.]/g, '-')}.json`),
    catalogueSources: join(racine, 'catalogue'),
    catalogueModules: join(racine, 'modules-catalogue.json'),
    modules: join(racine, 'modules'),
    mentions: join(racine, 'mentions-legales.json'),
    fonds: join(racine, 'fonds'),
    iconesBoutique: join(racine, 'icones-boutique'),
    supervision: join(racine, 'supervision.sqlite'),
    supervisionBattement: join(racine, 'supervision.heartbeat.json'),
    supervisionEnvoi: join(racine, 'supervision.envoi.json'),
    supervisionCompteurs: join(racine, 'supervision.compteurs.json'),
    journalConnexions: join(racine, 'journal-connexions.sqlite'),
    actualites,
    actualitesBase: join(actualites, 'actualites.sqlite'),
    maison,
    maisonAllumage: join(maison, 'allumage.json'),
    maisonAlias: join(maison, 'alias-lumieres.json'),
    enedis: join(racine, 'enedis.json'),
    imprimanteEncre: join(racine, 'imprimante-encre.json'),
    fichiersReglages: join(racine, 'fichiers-reglages.json'),
    fichiersPartages: join(racine, 'fichiers-partages.json'),
    atelier,
    atelierClient: join(atelierVendor, 'client.json'),
    atelierMqtt: join(atelierVendor, 'mqtt'),
  };
}
