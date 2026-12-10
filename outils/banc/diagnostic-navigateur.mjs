import { writeSync } from 'node:fs';
import { constants } from 'node:os';

let relever;
const typesException = new Set(['Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError',
  'SyntaxError', 'TypeError', 'URIError', 'DOMException']);
const typesRessource = new Set(['document', 'stylesheet', 'image', 'media', 'font', 'script', 'texttrack',
  'xhr', 'fetch', 'eventsource', 'websocket', 'manifest', 'other']);
const exception = (type) => relever('JavaScript · ' + (typesException.has(type) ? type : 'Exception'));
const consoleErreur = () => relever('Console · Erreur');

export function activerDiagnosticsNavigateur(codeIgnore) {
  if (relever) return;
  const erreurs = new Set();
  // Les textes, adresses et valeurs de la page ne sont jamais repris dans le journal.
  relever = (ligne) => {
    erreurs.delete(ligne);
    erreurs.add(ligne);
    // Garder les derniers diagnostics dans l’extrait d’échec de 15 lignes du lanceur.
    if (erreurs.size > 10) erreurs.delete(erreurs.values().next().value);
  };
  process.once('exit', (code) => {
    if (!code || code === codeIgnore || !erreurs.size) return;
    try { writeSync(2, '\nErreurs de la page\n' + [...erreurs].join('\n') + '\n'); }
    catch { /* La sortie d’erreur peut être fermée par le lanceur. */ }
  });
  // Le lanceur conserve le code « délai » et reçoit les diagnostics avant la fin du processus.
  process.once('SIGTERM', () => process.exit(128 + constants.signals.SIGTERM));
}

export function suivreContexte(contexte) {
  if (!relever) return;
  const suivrePage = (page) => {
    page.on('console', (message) => { if (message.type() === 'error') consoleErreur(); });
    page.on('pageerror', (erreur) => exception(erreur.name));
    page.on('response', (reponse) => {
      const statut = reponse.status();
      if (!Number.isInteger(statut) || statut < 400 || statut > 599) return;
      const type = reponse.request().resourceType();
      relever('HTTP ' + statut + ' · ' + (typesRessource.has(type) ? type : 'Ressource'));
    });
  };
  contexte.on('page', suivrePage);
  for (const page of contexte.pages()) suivrePage(page);
}

export function releverDiagnosticCDP(methode, params) {
  if (!relever) return;
  if (methode === 'Runtime.exceptionThrown') exception(params.exceptionDetails.exception?.className);
  if (methode === 'Runtime.consoleAPICalled' && params.type === 'error') consoleErreur();
  if (methode === 'Log.entryAdded' && params.entry.level === 'error') consoleErreur();
}

export const diagnosticsNavigateurActifs = () => Boolean(relever);
