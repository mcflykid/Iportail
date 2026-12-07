// #689 : les ajouts récents Plex et Kavita portent le pied commun, avec ou sans date de collecte.
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromiumPourTests } from '../outils/navigateur.mjs';
import { avecTemoin } from './widgets-temoin.mjs';

const chromium = await chromiumPourTests();
const reponses = {
  '/api/medias/recents': { elements: [{ titre: 'Film fictif' }] },
  '/api/medias/livres': { elements: [{ titre: 'Livre fictif' }] },
};
const widgets = ['media-recents', 'media-livres'];

for (const [cas, entetes, attendu] of [
  ['sans date', {}, 'Indisponible'],
  ['avec date', { 'X-Releve-Age': '300', 'X-Releve-Cycle': '900' }, '5 min'],
]) {
  test(`les widgets ${cas} de collecte affichent « ${attendu} » sur une ligne`, { skip: !chromium, timeout: 90_000 }, async () => {
    await avecTemoin(chromium, (url) => reponses[url] && { entetes, corps: reponses[url] }, async ({ evaluer, attendre, ouvrir }) => {
      for (const taille of [[390, 844], [820, 1180], [1440, 900]]) for (const theme of ['light', 'dark']) {
        await ouvrir(taille, theme);
        await evaluer(`(async () => {
          const { fabriquerWidget } = await import('/app/widgets.js');
          const main = document.querySelector('main');
          main.style.cssText = 'display:grid;grid-template-columns:repeat(2,170px);grid-auto-rows:170px;gap:8px';
          for (const type of ${JSON.stringify(widgets)}) {
            const carte = fabriquerWidget({ type, label: type, config: {} }, { w: 2, h: 2 });
            carte.dataset.temoin = type;
            main.append(carte);
          }
        })()`);
        for (const type of widgets) {
          const pied = `document.querySelector('[data-temoin="${type}"] > .widget-releve')`;
          await attendre(`${pied}?.textContent === ${JSON.stringify(attendu)}`);
          assert.equal(await evaluer(`(() => { const t = document.createRange(); t.selectNodeContents(${pied}); return t.getClientRects().length; })()`),
            1, `${type} ${taille} ${theme}`);
        }
      }
    });
  });
}
