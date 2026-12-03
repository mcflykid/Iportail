import { adresseValide } from './acces.js';

const NATIFS = new Set(['freebox', 'synology', 'imprimante', 'hp', 'playstation', 'xbox', 'appletv', 'enedis', 'hue', 'aidot', 'homeassistant', 'atelier3d', 'anycubic', 'freshrss']);
// L’adresse de Gluetun donne accès à ses mesures VPN, sans créer de raccourci.
const WIDGETS_SEULS = new Set(['gluetun']);
// L’identifiant historique Réseau est réservé à la migration vers Freebox.
const FUSIONNES = new Set(['reseau']);
const normaliser = valeur => String(valeur || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Cette vue enrichit seulement la disposition authentifiée. Elle ne modifie pas le fichier enregistré.
export function avecAppsServices(disposition, acces, icone) {
  const apps = { ...disposition.apps };
  const connus = new Set(Object.entries(apps).flatMap(([id, app]) => [normaliser(id), normaliser(app.label)]));
  for (const [id, champs] of Object.entries(acces)) {
    if (NATIFS.has(id) || WIDGETS_SEULS.has(id) || FUSIONNES.has(id) || connus.has(normaliser(id)) || !/^[a-z][a-z0-9-]{0,39}$/.test(id)) continue;
    const url = champs.find(c => c.id === 'url' && c.secret !== true)?.valeur;
    if (!adresseValide(url)) continue;
    const widget = Object.values(disposition.widgets).find(w => [w.config?.service, w.config?.conteneur].includes(id));
    const label = (widget?.label || id[0].toUpperCase() + id.slice(1)).slice(0, 40);
    apps[id] = { label, href: url, icone: icone(id) };
    connus.add(normaliser(id));
  }
  return { ...disposition, apps };
}
