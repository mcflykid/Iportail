// Visualisation, famille 1 (choix du propriétaire, 1er décembre 2026 : idée 1 « le chiffre d’abord, avec une mini-courbe »).
// CPU, mémoire et réseau du serveur, débits Freebox (supervision et variante « Débits ») : au petit et au moyen format,
// la valeur actuelle en grand puis la mini-courbe du socle (deux sens côte à côte, à la même échelle). Le grand format garde
// son graphique détaillé. Relevés fictifs servis à la place du serveur ; aucune donnée inventée par le widget.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium, trouverChromium } from '../outils/banc/chromium.mjs';

const chromium = await trouverChromium();

// Réponses fictives : 288 relevés de 5 minutes, valeur actuelle connue.
const FICTIF = `(() => {
  const fin = Date.parse('2026-12-01T12:00:00Z'), PAS = 300000;
  const serie = (n, f) => Array.from({ length: n }, (_, i) => ({ date: fin - (n - 1 - i) * PAS, valeurs: f(i) }));
  const reponses = {
    '/admin/api/prive/supervision/cpu?fenetre=24h': { series: [{ nom: 'CPU', unite: '%' }], points: serie(288, (i) => [i === 287 ? 23 : 10 + (i % 30)]), ageSecondes: 60 },
    '/admin/api/prive/supervision/memoire?fenetre=24h': { series: [{ nom: 'Mémoire', unite: '%' }], points: serie(288, (i) => [i === 287 ? 61 : 55 + (i % 7)]), ageSecondes: 60 },
    '/admin/api/prive/supervision/reseau?fenetre=24h': { interface: 'eno1', series: [{ nom: 'Réception', unite: 'o/s' }, { nom: 'Émission', unite: 'o/s' }],
      points: serie(288, (i) => [i === 287 ? 2800000 : 1000000 + (i % 40) * 50000, i === 287 ? 82000 : 50000 + (i % 20) * 2000]), ageSecondes: 60 },
    '/admin/api/prive/supervision/freebox?fenetre=24h': { series: [{ nom: 'Descendant', unite: 'kB/s' }, { nom: 'Montant', unite: 'kB/s' }],
      points: serie(288, (i) => [i === 287 ? 2800 : 1500 + (i % 50) * 20, i === 287 ? 80 : 40 + (i % 9)]), ageSecondes: 60 },
    '/admin/api/prive/serveur/freebox': { demo: false, mesures: [{ libelle: 'Débit ↓', valeur: 3700000, unite: 'o/s' }, { libelle: 'Débit ↑', valeur: 420000, unite: 'o/s' }],
      complements: { fibre: { signal: true } } },
    '/admin/api/prive/service/freebox': { demo: false, valeurs: [{ libelle: 'Historique des débits', valeur: serie(60, (i) => [3000000 + i * 10000, 400000 + i * 500]) }] },
  };
  window.fetch = async (url) => { const u = new URL(url, location.href); const r = reponses[u.pathname + u.search] ?? reponses[u.pathname];
    return r ? Response.json(r) : new Response('{}', { status: 404 }); };
})()`;

const WIDGETS = [
  ['cpu-petit', { type: 'prive-stats-cpu', config: { fenetre: '24h' } }, 2, 2],
  ['cpu-moyen', { type: 'prive-stats-cpu', config: { fenetre: '24h' } }, 4, 2],
  ['cpu-grand', { type: 'prive-stats-cpu', config: { fenetre: '24h' } }, 4, 4],
  ['memoire-moyen', { type: 'prive-stats-memoire', config: { fenetre: '24h' } }, 4, 2],
  ['reseau-petit', { type: 'prive-stats-reseau', config: { fenetre: '24h' } }, 2, 2],
  ['reseau-moyen', { type: 'prive-stats-reseau', config: { fenetre: '24h' } }, 4, 2],
  ['freebox-moyen', { type: 'prive-stats-freebox', config: { fenetre: '24h' } }, 4, 2],
  ['debits-moyen', { type: 'prive-appareil', label: 'Débits', config: { appareil: 'freebox', variante: 'freebox-debits' } }, 4, 2],
];

test('famille 1 : le chiffre d’abord, avec la mini-courbe du socle, sans défilement', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'visualisation-supervision-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { DEV: '1' }, journal() {} });
  const gerer = app.publique.listeners('request')[0];
  app.publique.removeListener('request', gerer);
  app.publique.on('request', (req, res) => {
    if (req.url === '/temoin-famille-1') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta charset="utf-8"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body class="pret session-ouverte"><main id="pages"><div id="grille" style="display:flex;flex-wrap:wrap;gap:12px;padding:12px"></div></main></body></html>');
    return gerer(req, res);
  });
  let navigateur;
  try {
    await new Promise((resolve) => app.publique.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.publique.address().port}`;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    await appeler('Emulation.setDeviceMetricsOverride', { width: 1180, height: 1400, deviceScaleFactor: 1, mobile: false });
    await appeler('Page.navigate', { url: origine + '/temoin-famille-1' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    await evaluer(FICTIF);
    for (const theme of ['clair', 'sombre']) {
      await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
      await evaluer(`(async () => {
        const { fabriquerWidget } = await import('/app/widgets.js');
        const grille = document.querySelector('#grille'); grille.replaceChildren();
        for (const [id, w, l, h] of ${JSON.stringify(WIDGETS)}) {
          const n = fabriquerWidget({ label: id, ...w }, { w: l, h, rafraichir: false });
          n.dataset.test = id; n.style.inlineSize = (l === 2 ? 172 : 364) + 'px'; n.style.blockSize = (h === 2 ? 172 : 364) + 'px';
          grille.append(n);
        }
      })()`);
      await pause(800);
      const m = await evaluer(`(() => Object.fromEntries([...document.querySelectorAll('[data-test]')].map((n) => {
        const visibles = (sel) => [...n.querySelectorAll(sel)].filter((x) => x.getClientRects().length);
        return [n.dataset.test, {
          heros: visibles('.viz-heros-valeur').map((x) => x.textContent.trim()),
          tronques: visibles('.viz-heros-valeur, .viz-heros-libelle').filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent.trim()),
          libelles: visibles('.viz-heros-libelle').map((x) => x.textContent.trim()),
          courbes: visibles('.viz-courbe').map((x) => ({ nom: x.getAttribute('aria-label'), vue: x.getAttribute('viewBox') })),
          resume: visibles('.viz-resume').map((x) => x.textContent.trim()),
          etats: visibles('.viz-etat').map((x) => x.textContent.trim()),
          ancienGraphique: visibles('.stats-zone svg:not(.viz-courbe), .serveur-courbe').length,
          deborde: [...n.querySelectorAll('*')].filter((x) => x.getClientRects().length && x.getBoundingClientRect().bottom > n.getBoundingClientRect().bottom + 1
            && !x.closest('.sr-only, [hidden]')).map((x) => x.className?.baseVal ?? x.className).slice(0, 3),
        }];
      })))()`);
      const ou = (id) => `${id} (${theme})`;
      for (const id of ['cpu-petit', 'cpu-moyen']) {
        assert.deepEqual(m[id].heros, ['23 %'], `${ou(id)} : valeur actuelle en grand ${JSON.stringify(m[id])}`);
        assert.equal(m[id].courbes.length, 1, `${ou(id)} : mini-courbe du socle`);
        assert.match(m[id].courbes[0].nom, /23 %/);
        assert.equal(m[id].ancienGraphique, 0, `${ou(id)} : plus de graphique à axes au petit et moyen format`);
      }
      assert.match(m['cpu-moyen'].resume.join(' '), /Moyenne .+ · pic .+/, `${ou('cpu-moyen')} : moyenne et pic sur 24 h`);
      assert.deepEqual(m['memoire-moyen'].heros, ['61 %']);
      assert.ok(m['cpu-grand'].ancienGraphique >= 1, `${ou('cpu-grand')} : le grand format garde son graphique détaillé`);
      for (const id of ['reseau-moyen', 'freebox-moyen', 'debits-moyen']) {
        assert.equal(m[id].heros.length, 2, `${ou(id)} : deux sens côte à côte ${JSON.stringify(m[id])}`);
        assert.equal(m[id].courbes.length, 2, `${ou(id)} : une mini-courbe par sens`);
        assert.equal(m[id].courbes[0].vue, m[id].courbes[1].vue, `${ou(id)} : même échelle`);
        assert.match(m[id].libelles.join(' '), /↓.*↑/, `${ou(id)} : sens nommés`);
      }
      assert.equal(m['reseau-petit'].heros.length, 2, `${ou('reseau-petit')} : réception et émission`);
      assert.deepEqual(m['debits-moyen'].etats, ['✓Fibre : signal présent'], `${ou('debits-moyen')} : état de la fibre en forme + mot`);
      for (const [id, r] of Object.entries(m)) assert.deepEqual(r.deborde, [], `${ou(id)} : rien ne déborde de la carte`);
      for (const [id, r] of Object.entries(m)) assert.deepEqual(r.tronques, [], `${ou(id)} : chiffres et sens entiers`);
    }
  } finally {
    await navigateur?.fermer?.();
    await new Promise((resolve) => app.publique.close(resolve));
  }
});
