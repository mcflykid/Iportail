// Tests Node : résout les adresses du navigateur comme le serveur les sert, pour charger le code d’une app tel quel.
// /app/modules/<id>/<fichier> → modules/<id>/portail/<fichier> ; /app/<fichier> → web/public/<fichier> (porte /app/socle.js comprise).
// À importer avant le fichier d’app ; un même fichier garde une seule instance, qu’on l’importe par /app/ ou par son chemin.
import { registerHooks } from 'node:module';

const RACINE = new URL('..', import.meta.url);

registerHooks({
  resolve(specifiant, contexte, suivant) {
    const app = /^\/app\/modules\/([a-z][a-z0-9-]*)\/([\w./-]+)$/.exec(specifiant);
    if (app) return suivant(new URL(`modules/${app[1]}/portail/${app[2]}`, RACINE).href, contexte);
    if (/^\/app\/[\w./-]+$/.test(specifiant)) return suivant(new URL('web/public/' + specifiant.slice('/app/'.length), RACINE).href, contexte);
    return suivant(specifiant, contexte);
  },
});
