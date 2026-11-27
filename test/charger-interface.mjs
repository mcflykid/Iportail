// Les modules du navigateur importent les aides communes sous /app/. Reproduit la résolution HTTP pour leurs tests Node.
import { register } from 'node:module';

register('./resoudre-interface.mjs', import.meta.url);

export function chargerInterface(app, fichier) {
  return import(new URL('../modules/' + app + '/portail/' + fichier, import.meta.url));
}
