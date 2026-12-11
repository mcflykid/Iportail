// Ce processus se termine dès l’enregistrement de la route. Le cœur conserve la lecture et toutes les données HTTP.
import { registerHooks } from 'node:module';
import { writeSync } from 'node:fs';

const [id, source] = process.argv.slice(-2);
const app = 'pilote:module', socle = 'pilote:socle';
registerHooks({
  resolve(specifiant, contexte) {
    if (specifiant === app && contexte.parentURL === import.meta.url) return { url: app, shortCircuit: true };
    if (specifiant === '../../server/socle.js' && contexte.parentURL === app) return { url: socle, shortCircuit: true };
    throw new Error();
  },
  load(url) {
    if (url !== app && url !== socle) throw new Error();
    return { format: 'module', shortCircuit: true, source: url === app ? source
      : 'export function creerRouteJeuConsole(id, lecture) { return { id, lecture }; }' };
  },
});
const { creerModule } = await import('pilote:module');
const lecture = Object.freeze({});
const route = await creerModule(Object.freeze({ lireJeuConsole: lecture }));
if (route?.id !== id || route.lecture !== lecture) throw new Error();
writeSync(1, 'fiche-jeu');
