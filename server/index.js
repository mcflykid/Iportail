import { surveillerMemoire } from './journal-memoire.js';
import { creerJournalDemarrage } from './journal-technique.js';
// Iportail : Node porte les deux écoutes et supervise les modules locaux.
//  - PUBLIQUE (8080)  : lecture seule (GET/HEAD). C'est elle que Cloudflare expose.
//  - ADMIN   (8081)   : la même chose + administration protégée par mot de passe. Réseau local seulement.
import { fileURLToPath } from 'node:url';
import paquet from '../package.json' with { type: 'json' };
import { demarrerDirectement } from './application/demarrage-direct.js';
import { creerAidesWidgets } from './routes-commun.js';
import { creerServirPartage } from './publique/partages.js';
import { creerLimiteurs } from './admin/limiteurs.js';
import { creerReponsesPrivees } from './admin/reponses-privees.js';
import { creerApiPublique } from './publique/routes.js';
import { creerRouteurAdmin } from './admin/routeur.js';
import { creerRoutage } from './routage.js';
import { creerCycleVie } from './application/cycle-vie.js';
import { assembler } from './application/assemblage.js';

export function creerApplication(opts = {}) {
  const app = assembler(opts);
  Object.assign(app, creerAidesWidgets(app));
  Object.assign(app, creerLimiteurs(app));
  Object.assign(app, creerReponsesPrivees(app));
  Object.assign(app, creerServirPartage(app));
  Object.assign(app, creerApiPublique(app));
  Object.assign(app, creerRouteurAdmin(app));
  Object.assign(app, creerRoutage(app));
  Object.assign(app, creerCycleVie(app));
  const { fermer, arreterModules, role, publique, admin, stockage, auth, supervision, cameras } = app;
  return { fermer, arreterModules, role, publique, admin, stockage, auth, supervision, arreterCamera: cameras?.arreter };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const diagnostic = creerJournalDemarrage(process.env, undefined, { version: paquet.version });
  // Une erreur non rattrapée (ou une promesse rejetée sans traitement) devient un événement structuré et expurgé,
  // au lieu de la pile brute de Node ; le processus s'arrête comme avant et Docker le relance.
  process.on('uncaughtException', (erreur) => {
    diagnostic.inattendue(erreur);
    process.exit(1);
  });
  void demarrerDirectement(process.env, diagnostic, creerApplication)
    .then(() => { void surveillerMemoire(diagnostic); })
    .catch(erreur => {
      diagnostic.echec(erreur);
      process.exitCode = 1;
    });
}
