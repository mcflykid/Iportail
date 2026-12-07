// #693 : Gluetun, Cloudflare et Kavita partagent la même typographie de libellés.
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromiumPourTests } from '../outils/navigateur.mjs';
import { avecTemoin } from './widgets-temoin.mjs';

const chromium = await chromiumPourTests();
const services = {
  gluetun: [['IP publique', '203.0.113.7'], ['Pays', 'Nouvelle-Zélande']],
  cloudflared: [['Statut', 'degraded'], ['IP publique', '203.0.113.254']],
  kavita: [['Séries', 318], ['Fichiers', 1234567]],
};
const entetes = { 'X-Releve-Age': '26', 'X-Releve-Cycle': '60' };
function repondre(url) {
  if (url === '/admin/api/prive/conteneurs') return { entetes, corps: { elements: Object.keys(services).map((nom) =>
    ({ nom, etat: 'running', sante: 'sain', cpu: 12.5, memoire: 168000000, rxTotal: 6310000, txTotal: 6480000 })) } };
  const valeurs = services[url.startsWith('/admin/api/prive/service/') && url.split('/').pop()];
  return valeurs && { entetes, corps: { valeurs: valeurs.map(([libelle, valeur]) => ({ libelle, valeur })) } };
}

test('les libellés de même niveau ont la même taille, graisse et interligne', { skip: !chromium, timeout: 90_000 }, async () => {
  await avecTemoin(chromium, repondre, async ({ evaluer, attendre, ouvrir }) => {
    for (const taille of [[390, 844], [820, 1180], [1440, 900]]) for (const theme of ['light', 'dark']) {
      await ouvrir(taille, theme);
      await evaluer(`(async () => {
        const { fabriquerWidget } = await import('/app/widgets.js');
        const main = document.querySelector('main');
        main.style.cssText = 'display:grid;grid-template-columns:364px;grid-auto-rows:148px';
        for (const id of ${JSON.stringify(Object.keys(services))}) {
          main.append(fabriquerWidget({ type: 'prive-conteneur', label: id, config: { conteneur: id, service: id } }, { w: 4, h: 2 }));
        }
      })()`);
      await attendre(`document.querySelectorAll('.metriques-service .metrique > .lib').length >= 6`);
      const styles = await evaluer(`[...document.querySelectorAll('.metrique > .lib')].map((n) => {
        const s = getComputedStyle(n); return [s.fontSize, s.fontWeight, s.lineHeight].join(' '); })`);
      assert.equal(new Set(styles).size, 1, `${taille} ${theme} : ${[...new Set(styles)].join(' | ')}`);
      const valeurs = await evaluer(`[...document.querySelectorAll('.metrique > b')].map((n) => getComputedStyle(n).fontWeight)`);
      assert.deepEqual([...new Set(valeurs)], ['400'], `${taille} ${theme} : valeurs en graisse normale`);
    }
  });
});
