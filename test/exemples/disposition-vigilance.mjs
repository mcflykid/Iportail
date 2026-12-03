import { readFile } from 'node:fs/promises';

export async function dispositionVigilance() {
  const brut = JSON.parse(await readFile(new URL('./catalogue.json', import.meta.url), 'utf8'));
  brut.widgets = Object.fromEntries([
    ['meteo-petit', { variante: 'actuelle' }],
    ['meteo-moyen', { variante: 'heures' }],
    ['meteo-grand', { variante: 'jours' }],
  ].map(([id, config]) => [id, { type: 'meteo', label: 'Météo · Paris', config: { ville: 'Paris', lat: 48.8566, lon: 2.3522, ...config } }]));
  brut.pages = [{ id: 'accueil', elements: [
    { type: 'widget', id: 'meteo-petit', col: 0, lig: 0, w: 2, h: 2 },
    { type: 'widget', id: 'meteo-moyen', col: 2, lig: 0, w: 4, h: 2 },
    { type: 'widget', id: 'meteo-grand', col: 6, lig: 0, w: 4, h: 4 },
  ] }];
  return brut;
}
