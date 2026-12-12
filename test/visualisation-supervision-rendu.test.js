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
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();

// Réponses fictives : 288 relevés de 5 minutes, valeur actuelle connue.
const FICTIF = `(() => {
  const fin = Date.now() - 300000, PAS = 300000;
  const serie = (n, f) => Array.from({ length: n }, (_, i) => ({ date: fin - (n - 1 - i) * PAS, valeurs: f(i) }));
  const reponses = {
    '/admin/api/prive/supervision/direct': { date: fin + PAS, cpu: 47, memoire: 68, temperature: 76,
      disques: [{ id: 'sda', temperature: 43, lecture: 0, ecriture: 0 }] },
    '/admin/api/prive/supervision/cpu?fenetre=24h': { pasMs: PAS, dateDernierReleve: fin, series: [{ nom: 'CPU', unite: '%' }], points: serie(288, (i) => [i === 287 ? 23 : 10 + (i % 30)]) },
    '/admin/api/prive/supervision/memoire?fenetre=24h': { pasMs: PAS, dateDernierReleve: fin, series: [{ nom: 'Mémoire', unite: '%' }], points: serie(288, (i) => [i === 287 ? 61 : 55 + (i % 7)]) },
    '/admin/api/prive/supervision/memoire?fenetre=7j': { pasMs: PAS, series: [{ nom: 'Mémoire', unite: '%' }], points: serie(12, (i) => [i === 11 ? 61 : 55 + (i % 7)]) },
    '/admin/api/prive/supervision/memoire?fenetre=30j': { pasMs: 180 * 60 * 1000, dateDernierReleve: Date.now() - 11 * 60 * 1000,
      series: [{ nom: 'Mémoire', unite: '%' }], points: serie(24, (i) => [i === 23 ? 61 : 55 + (i % 7)]) },
    '/admin/api/prive/supervision/cpu?fenetre=7j': { pasMs: 60 * 60 * 1000, series: [{ nom: 'CPU', unite: '%' }], points: serie(168, () => [null]) },
    '/admin/api/prive/supervision/reseau?fenetre=24h': { interface: 'eno1', series: [{ nom: 'Réception', unite: 'o/s' }, { nom: 'Émission', unite: 'o/s' }],
      pasMs: PAS, dateDernierReleve: fin, points: serie(288, (i) => [i === 287 ? 2800000 : 1000000 + (i % 40) * 50000, i === 287 ? 82000 : 50000 + (i % 20) * 2000]) },
    '/admin/api/prive/supervision/temperatures?fenetre=24h': { series: [{ id: 'sda', nom: 'Disque témoin', unite: '°C' }, { nom: 'Processeur', unite: '°C' }],
      dateDernierReleve: fin, points: serie(288, () => [38, 64]) },
    '/admin/api/prive/supervision/freebox?fenetre=24h': { series: [{ nom: 'Descendant', unite: 'kB/s' }, { nom: 'Montant', unite: 'kB/s' }],
      pasMs: PAS, dateDernierReleve: fin, points: serie(288, (i) => [i === 287 ? 2800 : 1500 + (i % 50) * 20, i === 287 ? 80 : 40 + (i % 9)]) },
    '/admin/api/prive/serveur/freebox': { demo: false, mesures: [{ libelle: 'Débit ↓', valeur: 3700000, unite: 'o/s' }, { libelle: 'Débit ↑', valeur: 420000, unite: 'o/s' }],
      complements: { fibre: { signal: true } } },
    // Historique natif de la Freebox : 20 minutes au pas de 10 s ; avant les 5 dernières minutes, un pic à 9 Mo/s qui doit sortir de la courbe.
    '/admin/api/prive/service/freebox': { demo: false, valeurs: [{ libelle: 'Historique des débits', valeur: Array.from({ length: 120 }, (_, i) => ({
      date: fin - (119 - i) * 10000, valeurs: i < 80 ? [9000000, 900000] : i === 119 ? [3200000, 410000] : [3000000 + i * 1000, 400000 + i * 50] })) }] },
  };
  window.fetch = async (url) => { const u = new URL(url, location.href); const r = reponses[u.pathname + u.search] ?? reponses[u.pathname];
    return r ? Response.json(r) : new Response('{}', { status: 404 }); };
})()`;

const WIDGETS = [
  ['temperature-cpu', { type: 'prive-stats-temperature-cpu', label: '', config: { fenetre: '24h' } }, 2, 2],
  ['temperature-disques', { type: 'prive-stats-temperatures', label: 'Températures', config: { fenetre: '24h' } }, 4, 4],
  ['cpu-petit', { type: 'prive-stats-cpu', config: { fenetre: '24h' } }, 2, 2],
  ['cpu-moyen', { type: 'prive-stats-cpu', config: { fenetre: '24h' } }, 4, 2],
  ['cpu-grand', { type: 'prive-stats-cpu', config: { fenetre: '24h' } }, 4, 4],
  ['memoire-petit', { type: 'prive-stats-memoire', config: { fenetre: '24h' } }, 2, 2],
  ['memoire-moyen', { type: 'prive-stats-memoire', config: { fenetre: '24h' } }, 4, 2],
  ['memoire-date-absente', { type: 'prive-stats-memoire', config: { fenetre: '7j' } }, 2, 2],
  ['memoire-perimee', { type: 'prive-stats-memoire', config: { fenetre: '30j' } }, 2, 2],
  ['cpu-sans-donnees', { type: 'prive-stats-cpu', config: { fenetre: '7j' } }, 2, 2],
  ['reseau-petit', { type: 'prive-stats-reseau', config: { fenetre: '24h' } }, 2, 2],
  ['reseau-moyen', { type: 'prive-stats-reseau', config: { fenetre: '24h' } }, 4, 2],
  ['freebox-petit', { type: 'prive-stats-freebox', config: { fenetre: '24h' } }, 2, 2],
  ['freebox-moyen', { type: 'prive-stats-freebox', config: { fenetre: '24h' } }, 4, 2],
  ['debits-petit', { type: 'prive-appareil', label: 'Débits', config: { appareil: 'freebox', variante: 'freebox-debits' } }, 2, 2],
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
    const monterWidgets = () => evaluer(`(async () => {
      const { fabriquerWidget } = await import('/app/widgets.js');
      const registre = performance.getEntriesByType('resource').find((e) => new URL(e.name).pathname === '/app/modules-apps.js');
      (await import(registre.name)).definirModules(['freebox']);
      const grille = document.querySelector('#grille'); grille.replaceChildren();
      for (const [id, w, l, h] of ${JSON.stringify(WIDGETS)}) {
        const n = fabriquerWidget({ label: id, ...w }, { w: l, h, rafraichir: false });
        const largeur = l === 2 && /^(cpu|memoire|reseau)-petit$/.test(id) ? 132 : l === 2 ? 172 : 364;
        n.dataset.test = id; n.style.inlineSize = largeur + 'px'; n.style.blockSize = (h === 2 ? 172 : 364) + 'px';
        grille.append(n);
      }
    })()`);
    for (const theme of ['clair', 'sombre']) {
      await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
      await monterWidgets();
      await pause(800);
      const m = await evaluer(`(() => Object.fromEntries([...document.querySelectorAll('[data-test]')].map((n) => {
        const visibles = (sel) => [...n.querySelectorAll(sel)].filter((x) => x.getClientRects().length);
        return [n.dataset.test, {
          titre: n.querySelector('h3')?.textContent,
          decalage: n.querySelector('.titre-serveur') ? Math.abs(n.querySelector('.titre-serveur').getBoundingClientRect().left
            - n.getBoundingClientRect().left - n.clientLeft - parseFloat(getComputedStyle(n).paddingLeft)) : null,
          etiquette: Boolean(n.querySelector('.stats-machine')),
          iconeTitre: Boolean(n.querySelector('header h3 > img, header h3 > svg')),
          legende: n.querySelector('.stats-legende')?.textContent,
          heros: visibles('.viz-heros-valeur').map((x) => x.textContent.trim()),
          tronques: visibles('.viz-heros-valeur, .viz-heros-libelle, .viz-resume').filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent.trim()),
          libelles: visibles('.viz-heros-libelle').map((x) => x.textContent.trim()),
          courbes: visibles('.viz-courbe').map((x) => ({ nom: x.getAttribute('aria-label'), vue: x.getAttribute('viewBox'), min: x.dataset.min, max: x.dataset.max })),
          resume: visibles('.viz-resume').map((x) => x.textContent.trim()),
          releves: visibles('.stats-etat').map((x) => x.textContent.trim()),
          mentionsReleve: visibles('.widget-releve').map((x) => x.textContent.trim()),
          mentionsReleveEtat: visibles('.widget-releve').map((x) => x.dataset.releve),
          mentionsReleveAria: visibles('.widget-releve').map((x) => x.getAttribute('aria-label')),
          etats: visibles('.viz-etat').map((x) => x.textContent.trim()),
          ancienGraphique: visibles('.stats-zone svg:not(.viz-courbe), .serveur-courbe').length,
          deborde: [...n.querySelectorAll('*')].filter((x) => x.getClientRects().length && !x.closest('.sr-only, [hidden]')
            && (x.getBoundingClientRect().bottom > n.getBoundingClientRect().bottom + 1 || x.getBoundingClientRect().right > n.getBoundingClientRect().right + 1)).map((x) => x.className?.baseVal ?? x.className).slice(0, 3),
        }];
      })))()`);
      for (const [id, carte] of Object.entries(m)) {
        if (carte.decalage !== null) assert.ok(carte.decalage <= 1, id + ' à la marge gauche');
        assert.equal(carte.etiquette, false, id);
        assert.equal(carte.iconeTitre, false, id);
      }
      assert.equal(m['temperature-cpu'].titre, 'Serveur - Température CPU');
      assert.deepEqual(m['temperature-cpu'].heros, ['76 °C']);
      assert.equal(m['temperature-disques'].titre, 'Serveur - Température des disques');
      assert.match(m['temperature-disques'].legende, /Disque témoin/);
      assert.doesNotMatch(m['temperature-disques'].legende, /Processeur|64/);
      const ou = (id) => `${id} (${theme})`;
      for (const id of ['cpu-petit', 'cpu-moyen']) {
        assert.deepEqual(m[id].heros, ['47 %'], `${ou(id)} : valeur actuelle en grand ${JSON.stringify(m[id])}`);
        assert.equal(m[id].courbes.length, 1, `${ou(id)} : mini-courbe du socle`);
        assert.match(m[id].courbes[0].nom, /47 %/);
        assert.equal(m[id].ancienGraphique, 0, `${ou(id)} : plus de graphique à axes au petit et moyen format`);
      }
      for (const id of ['cpu-petit', 'memoire-petit', 'reseau-petit']) {
        assert.ok(m[id].releves.every((texte) => texte === ''), `${ou(id)} : aucun libellé d’âge dupliqué dans le statut`);
        assert.equal(m[id].mentionsReleve.length, 1, `${ou(id)} : âge du relevé dans le pied commun`);
        assert.match(m[id].mentionsReleve[0], /^\d+ (?:s|min|h|j)$/, `${ou(id)} : durée relative seule`);
        assert.deepEqual(m[id].mentionsReleveEtat, ['frais']);
        assert.match(m[id].mentionsReleveAria[0], /^Dernier relevé il y a /, `${ou(id)} : âge accessible`);
      }
      assert.deepEqual(m['memoire-date-absente'].mentionsReleve, ['Indisponible'], `${ou('memoire-date-absente')} : date absente annoncée sans inventer un âge`);
      assert.deepEqual(m['memoire-date-absente'].mentionsReleveAria, ['Indisponible']);
      assert.deepEqual(m['memoire-perimee'].mentionsReleveEtat, ['perime'], `${ou('memoire-perimee')} : âge supérieur à deux cycles classé périmé`);
      assert.match(m['memoire-perimee'].mentionsReleveAria[0], /^Relevé périmé · Dernier relevé il y a /);
      assert.deepEqual(m['cpu-sans-donnees'].mentionsReleve, [], `${ou('cpu-sans-donnees')} : aucun pied ne double le message sans données`);
      assert.match(m['cpu-moyen'].resume.join(' '), /Moyenne .+ · pic .+/, `${ou('cpu-moyen')} : moyenne et pic sur 24 h`);
      assert.deepEqual(m['memoire-moyen'].heros, ['68 %']);
      assert.deepEqual(m['memoire-petit'].heros, ['68 %'], `${ou('memoire-petit')} : valeur actuelle en grand`);
      assert.equal(m['memoire-petit'].courbes.length, 1);
      assert.ok(m['cpu-grand'].ancienGraphique >= 1, `${ou('cpu-grand')} : le grand format garde son graphique détaillé`);
      for (const id of ['reseau-petit', 'reseau-moyen', 'freebox-petit', 'freebox-moyen', 'debits-petit', 'debits-moyen']) {
        assert.equal(m[id].heros.length, 2, `${ou(id)} : deux sens côte à côte ${JSON.stringify(m[id])}`);
        assert.equal(m[id].courbes.length, 2, `${ou(id)} : une mini-courbe par sens`);
        assert.equal(m[id].courbes[0].vue, m[id].courbes[1].vue, `${ou(id)} : même cadre`);
        assert.ok(m[id].courbes[0].min !== undefined && m[id].courbes[0].min === m[id].courbes[1].min && m[id].courbes[0].max === m[id].courbes[1].max,
          `${ou(id)} : même échelle (minimum et maximum communs) ${JSON.stringify(m[id].courbes)}`);
        assert.match(m[id].libelles.join(' '), /↓.*↑/, `${ou(id)} : sens nommés`);
      }
      for (const id of ['debits-petit', 'debits-moyen']) {
        assert.deepEqual(m[id].etats, ['✓Fibre : signal présent'], `${ou(id)} : état de la fibre en forme + mot`);
        // Grand chiffre et courbe de la même source (dernier relevé de l’historique), courbe bornée aux 5 dernières minutes.
        assert.deepEqual(m[id].heros, ['3,2 Mo/s', '410 Ko/s'], `${ou(id)} : dernier relevé de la courbe en grand ${JSON.stringify(m[id])}`);
        assert.doesNotMatch(m[id].courbes[0].nom, /maximum 9 Mo\/s/, `${ou(id)} : rien d’antérieur aux 5 dernières minutes`);
        assert.match(m[id].courbes[0].nom, /5 min/, `${ou(id)} : période dite dans le nom de la courbe`);
      }
      for (const [id, r] of Object.entries(m)) assert.deepEqual(r.deborde, [], `${ou(id)} : rien ne déborde de la carte, ni en bas ni à droite`);
      for (const [id, r] of Object.entries(m)) assert.deepEqual(r.tronques, [], `${ou(id)} : chiffres et sens entiers`);
    }
    // Avant la première réponse du serveur : un état de chargement neutre, jamais de chiffre ni de courbe (aucune valeur inventée).
    // Page neuve : aucun relevé déjà reçu dans cet onglet (les derniers relevés disponibles sont sinon réaffichés).
    await appeler('Page.navigate', { url: origine + '/temoin-famille-1' });
    await pause(100);
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    await evaluer('window.fetch = () => new Promise(() => {})');
    await monterWidgets();
    await pause(500);
    const initial = await evaluer(`[...document.querySelectorAll('[data-test]')].map((n) => [n.dataset.test,
      n.querySelectorAll(".viz-heros, .viz-courbe, .viz-etat").length, n.innerText.slice(0, 60), /\\d\\s?(%|[kKMG]?o\\/s|[kM]B\\/s)/.test(n.innerText)])`);
    for (const [id, figures, , chiffres] of initial) assert.deepEqual([figures, chiffres], [0, false], `${id} : rien d’inventé avant les relevés ${JSON.stringify(initial)}`);
  } finally {
    await navigateur?.fermer?.();
    await new Promise((resolve) => app.publique.close(resolve));
  }
});
