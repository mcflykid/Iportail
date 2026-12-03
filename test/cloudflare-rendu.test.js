// Widget Cloudflare (tunnel cloudflared, réseau hôte : pas de mesures réseau Docker) aux formats 2 × 2, 4 × 2 et 4 × 4,
// en cellules de 62 et 72 px : une mesure réseau absente est masquée à tous les formats (#568) et le statut est en français (#569).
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
  const docker = await privees.lire('conteneurs');
  docker.elements.push({ nom: 'cloudflare', etat: 'running', cpu: 3, memoire: 144 * 1024 ** 2 });
  return { [racine + 'conteneurs']: docker, [racine + 'service/cloudflared']: await privees.lire('service', 'cloudflared') };
}

test('Cloudflare : réseau absent masqué à tous les formats, statut en français', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'cloudflare-rendu-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { DEV: '1' }, journal() {} });
  const gerer = app.publique.listeners('request')[0];
  app.publique.removeListener('request', gerer);
  app.publique.on('request', (req, res) => {
    if (req.url === '/temoin-cloudflare') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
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
    await appeler('Page.navigate', { url: origine + '/temoin-cloudflare' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    await evaluer(`(() => { const reponses = ${JSON.stringify(await reponsesFictives())};
      window.fetch = async (chemin) => Object.hasOwn(reponses, chemin) ? Response.json(chemin.endsWith('service/cloudflared')
        ? { ...reponses[chemin], demo: window.cloudflareSansAcces === true } : reponses[chemin]) : new Response(null, { status: 503 }); })()`);
    const FORMATS = [[2, 2, 62], [2, 2, 72], [4, 2, 62], [4, 2, 72], [4, 4, 62], [4, 4, 72]];
    for (const theme of ['clair', 'sombre']) {
      await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
      await evaluer(`(async () => {
        const { fabriquerWidget } = await import('/app/widgets.js');
        const grille = document.querySelector('#grille'); grille.replaceChildren();
        for (const [w, h, c] of ${JSON.stringify(FORMATS)}) {
          const n = fabriquerWidget({ type: 'prive-conteneur', label: 'Cloudflare', config: { service: 'cloudflared', conteneur: 'cloudflare' } }, { w, h, rafraichir: false });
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
          docker: visibles('.mesures-conteneur .metrique > .lib').map((x) => x.textContent.trim()),
          tirets: visibles('.mesures-conteneur .metrique > b').filter((x) => /^[–—-]$/.test(x.textContent.trim())).length,
          service: Object.fromEntries(visibles('.metriques-service .metrique').map((x) => [x.querySelector('.lib')?.textContent.trim(), x.querySelector('b')?.textContent.trim()])),
          deborde: visibles('*').filter((x) => !x.closest('.sr-only')).filter((x) => { const r = x.getBoundingClientRect();
            return r.bottom > carte.bottom - 4 || r.right > carte.right + 1; }).map((x) => x.textContent.trim().slice(0, 30)).slice(0, 4),
          coupes: visibles('.metrique > *').filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent.trim()),
        }];
      })))()`);
      for (const [id, r] of Object.entries(m)) {
        const ou = `${id} (${theme})`;
        assert.deepEqual(r.docker, ['CPU', 'RAM'], `${ou} : réseau absent masqué, pas de RX ni TX en tiret (#568) ${JSON.stringify(r)}`);
        assert.equal(r.tirets, 0, `${ou} : aucune mesure Docker en tiret`);
        if (id.startsWith('4×')) {
          assert.equal(r.service.Statut, 'Sain', `${ou} : statut traduit (#569) ${JSON.stringify(r)}`);
          assert.ok(!JSON.stringify(r.service).includes('Healthy'), `${ou} : plus de « Healthy »`);
        }
        assert.deepEqual(r.deborde, [], `${ou} : rien ne déborde de la carte ${JSON.stringify(r)}`);
        assert.deepEqual(r.coupes, [], `${ou} : aucune valeur coupée ${JSON.stringify(r)}`);
      }
    }
    await evaluer(`(async () => {
      const { fabriquerWidget } = await import('/app/widgets.js');
      const moduleRafraichissement = performance.getEntriesByType('resource').find((r) => new URL(r.name).pathname === '/app/rafraichissement.js');
      const { viderSourcesPrivees } = await import(moduleRafraichissement.name);
      window.cloudflareSansAcces = true;
      viderSourcesPrivees();
      const n = fabriquerWidget({ type: 'prive-conteneur', label: 'Cloudflare', config: { service: 'cloudflared', conteneur: 'cloudflare' } }, { w: 4, h: 2, rafraichir: false });
      n.style.inlineSize = '364px'; n.style.blockSize = '172px';
      document.querySelector('#grille').replaceChildren(n);
    })()`);
    for (let i = 0; i < 80 && !(await evaluer("document.querySelector('#grille').textContent.includes('API Cloudflare à configurer')")); i++) await pause(30);
    const carteSansAcces = await evaluer("document.querySelector('#grille').textContent");
    assert.match(carteSansAcces, /API Cloudflare à configurer/);
    assert.doesNotMatch(carteSansAcces, /203\.0\.113\.|démonstration|IP publique/);
    assert.match(carteSansAcces, /CPU.*RAM/);
  } finally {
    await navigateur?.fermer?.();
    await new Promise((resolve) => app.publique.close(resolve));
  }
});
