// Widget Gluetun aux formats Moyen (4 × 2) et Grand (4 × 4), en cellules de 62 et 72 px (#567) : la région, même longue,
// reste entière quand la carte a de la place ; rien ne déborde ni ne défile.
// Réponses de démonstration des sources privées (données fictives), servies à la place du serveur.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();

async function reponsesFictives() {
  const privees = creerSourcesPrivees({ env: {}, journal() {} });
  const racine = '/admin/api/prive/';
  return { [racine + 'conteneurs']: await privees.lire('conteneurs'), [racine + 'service/gluetun']: await privees.lire('service', 'gluetun') };
}

test('Gluetun en 4 × 2 et 4 × 4 garde ses valeurs entières, la région comprise', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'gluetun-rendu-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { DEV: '1' }, journal() {} });
  const gerer = app.publique.listeners('request')[0];
  app.publique.removeListener('request', gerer);
  app.publique.on('request', (req, res) => {
    if (req.url === '/temoin-gluetun') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta charset="utf-8"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body class="pret session-ouverte"><main id="pages"><div id="grille" style="display:flex;flex-wrap:wrap;gap:12px;padding:12px;align-items:flex-start"></div></main></body></html>');
    return gerer(req, res);
  });
  let navigateur;
  try {
    await new Promise((resolve) => app.publique.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.publique.address().port}`;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    await appeler('Emulation.setDeviceMetricsOverride', { width: 1180, height: 1400, deviceScaleFactor: 1, mobile: false });
    await appeler('Page.navigate', { url: origine + '/temoin-gluetun' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    await evaluer(`(() => { const reponses = ${JSON.stringify(await reponsesFictives())};
      window.fetch = async (chemin) => Object.hasOwn(reponses, chemin) ? Response.json(reponses[chemin]) : new Response(null, { status: 503 }); })()`);
    const FORMATS = [[4, 2, 62], [4, 2, 72], [4, 4, 62], [4, 4, 72]];
    for (const theme of ['clair', 'sombre']) {
      await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
      await evaluer(`(async () => {
        const { fabriquerWidget } = await import('/app/widgets.js');
        const grille = document.querySelector('#grille'); grille.replaceChildren();
        for (const [w, h, c] of ${JSON.stringify(FORMATS)}) {
          const n = fabriquerWidget({ type: 'prive-conteneur', label: 'Gluetun', config: { service: 'gluetun', conteneur: 'gluetun' } }, { w, h, rafraichir: false });
          n.dataset.test = w + '×' + h + ' · ' + c + ' px';
          n.style.inlineSize = (w * c + (w - 1) * 12) + 'px'; n.style.blockSize = (h * c + (h - 1) * 12) + 'px';
          grille.append(n);
        }
      })()`);
      await pause(900);
      const m = await evaluer(`(() => Object.fromEntries([...document.querySelectorAll('[data-test]')].map((n) => {
        const carte = n.getBoundingClientRect();
        const visibles = (sel) => [...n.querySelectorAll(sel)].filter((x) => x.getClientRects().length && !x.closest('[hidden]'));
        return [n.dataset.test, {
          tuiles: visibles('.metriques-service .metrique > .lib').map((x) => x.textContent.trim()),
          valeurs: visibles('.metriques-service .metrique > b').map((x) => x.textContent.trim()),
          deborde: visibles('*').filter((x) => !x.closest('.sr-only')).filter((x) => { const r = x.getBoundingClientRect();
            return r.bottom > carte.bottom - 4 || r.right > carte.right + 1; }).map((x) => x.textContent.trim().slice(0, 30)).slice(0, 4),
          coupes: visibles('.metrique > *').filter((x) => x.scrollWidth > x.clientWidth + 1 || x.scrollHeight > x.clientHeight + 1).map((x) => x.textContent.trim()),
          defilement: visibles('.riche-corps, .metriques-service').filter((x) => x.scrollHeight > x.clientHeight + 1).map((x) => x.className),
        }];
      })))()`);
      for (const [id, r] of Object.entries(m)) {
        const ou = `${id} (${theme})`;
        assert.ok(r.valeurs.includes('203.0.113.11'), `${ou} : l’IP publique reste affichée ${JSON.stringify(r)}`);
        if (id.startsWith('4×2')) {
          assert.deepEqual(r.tuiles, ['Pays', 'IP publique'], `${ou} : pays du serveur avant l’IP ${JSON.stringify(r)}`);
          assert.ok(r.valeurs.includes('Pays-Bas'), `${ou} : pays du serveur affiché ${JSON.stringify(r)}`);
        }
        if (id.startsWith('4×4')) {
          assert.deepEqual(r.tuiles, ['IP publique', 'Région', 'Pays'], `${ou} : IP, région et pays ${JSON.stringify(r)}`);
          assert.ok(r.valeurs.includes('Hollande-Septentrionale'), `${ou} : région affichée ${JSON.stringify(r)}`);
        }
        assert.deepEqual(r.coupes, [], `${ou} : aucune valeur coupée, la région longue comprise (#567) ${JSON.stringify(r)}`);
        assert.deepEqual(r.deborde, [], `${ou} : rien ne déborde de la carte ${JSON.stringify(r)}`);
        assert.deepEqual(r.defilement, [], `${ou} : pas de défilement ${JSON.stringify(r)}`);
      }
    }
  } finally {
    await navigateur?.fermer?.();
    await new Promise((resolve) => app.publique.close(resolve));
  }
});
