import { readFileSync } from 'node:fs';

const racine = new URL('../../../', import.meta.url);
const lire = (chemin) => readFileSync(new URL(chemin, racine));

const fichiers = new Map([
  ['/app/modules/freebox/freebox.js', lire('modules/freebox/portail/freebox.js')],
  ['/app/modules/freebox/autorisation.js', lire('modules/freebox/portail/autorisation.js')],
  ['/app/modules/freebox/apercu.js', lire('modules/freebox/portail/apercu.js')],
  ['/app/modules/freebox/dhcp.js', lire('modules/freebox/portail/dhcp.js')],
  ['/app/modules/freebox/redirections.js', lire('modules/freebox/portail/redirections.js')],
  ['/app/modules/freebox/freebox.css', lire('modules/freebox/portail/freebox.css')],
  // Feuilles du socle chargées par le portail (barre d’app commune) : jetons et couche partagée des apps.
  ['/app/jetons.css', lire('web/public/jetons.css')],
  ['/app/apps-apparence.css', lire('web/public/apps-apparence.css')],
  ['/app/modules/freebox/switch.js', lire('modules/freebox/portail/switch.js')],
  ['/app/modules/freebox/reseau.js', lire('modules/freebox/portail/reseau.js')],
  ['/app/modules/freebox/wifi.js', lire('modules/freebox/portail/wifi.js')],
  ['/app/modules/freebox/occupation.js', lire('modules/freebox/portail/occupation.js')],
  ['/app/modules/freebox/freebox-resume.js', lire('modules/freebox/portail/freebox-resume.js')],
  ['/app/feuilles.js', lire('web/public/feuilles.js')],
  ['/app/connexion.js', lire('web/public/connexion.js')],
  ['/app/bibliotheque.js', lire('web/public/bibliotheque.js')],
  ['/app/historique-recherche.js', lire('web/public/historique-recherche.js')],
  ['/app/memoire-widgets.js', lire('web/public/memoire-widgets.js')],   // importé par connexion.js
  ['/app/historique-courbes.js', lire('web/public/historique-courbes.js')],
  ['/app/contexte-app.js', lire('web/public/contexte-app.js')],
  ['/app/barre-app.js', lire('web/public/barre-app.js')],
]);
export function servirRessourceFreebox(req, res) {
  const fichier = fichiers.get(req.url.split('?')[0]);
  if (!fichier) return false;
  res.writeHead(200, { 'content-type': req.url.endsWith('.css') ? 'text/css' : 'text/javascript' });
  res.end(fichier);
  return true;
}
