// Socle de visualisation des widgets (choix du propriétaire, 1er décembre 2026 : planche d’idées 1 à 9) : petits composants
// SVG et CSS, sans bibliothèque, accessibles (nom ou tableau caché), lisibles par les daltoniens (forme + mot pour les états),
// en clair et en sombre. Données fictives.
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

test('les composants de visualisation se dessinent, bornés et accessibles, en clair et en sombre', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'visualisation-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { DEV: '1' }, journal() {} });
  const gerer = app.publique.listeners('request')[0];
  app.publique.removeListener('request', gerer);
  app.publique.on('request', (req, res) => {
    if (req.url === '/temoin-visualisation') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta charset="utf-8"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body><main id="pages"><article class="carte" id="zone" style="width:340px"></article></main></body></html>');
    return gerer(req, res);
  });
  let navigateur;
  try {
    await new Promise((resolve) => app.publique.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.publique.address().port}`;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    await appeler('Page.navigate', { url: origine + '/temoin-visualisation' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    for (const theme of ['clair', 'sombre']) {
      await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
      const m = await evaluer(`(async () => {
        const v = await import('/app/visualisation.js');
        const zone = document.querySelector('#zone');
        zone.replaceChildren(
          v.miniCourbe([10, 12, null, 18, 15, 22], { libelle: 'Processeur', unite: '%' }),
          v.barreCapacite(1.4, { libelle: 'Volume 1', texte: '7,2 To sur 10,9 To', seuils: { attention: .85, critique: .95 } }),
          v.listeBarres([{ nom: '<b>Volume</b>', ratio: .66, texte: '66 %' }, { nom: 'Sauvegardes', ratio: .9, texte: '90 %' }], { seuils: { attention: .85 } }),
          v.barreSegmentee([{ nom: 'Heures creuses', valeur: 15 }, { nom: 'Heures pleines', valeur: 21 }, { nom: 'Vide', valeur: 0 }], { unite: 'kWh' }),
          v.etat('ok', 'En bonne santé'), v.etat('attention', 'À surveiller'), v.etat('critique', 'Arrêté'),
          v.petitsMultiples([{ nom: 'plex', valeurs: [1, 5, 3] }, { nom: 'sonarr', valeurs: [0, 1, null] }], { unite: '%' }),
          v.carteChaleur({ colonnes: Array.from({ length: 24 }, (_, h) => h + ' h'), lignes: [{ nom: 'lun.', valeurs: Array.from({ length: 24 }, (_, h) => h * 10) }, { nom: 'mar.', valeurs: Array(24).fill(null) }] }, { unite: 'W', libelle: 'Consommation' }),
          v.tableauDense(['Heure', 'Utilisateur'], [['14:02', 'admin'], ['13:58', '<img src=x>']], { legende: 'Connexions' }));
        await new Promise((r) => requestAnimationFrame(r));
        const rgb = (c) => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); };
        const lum = (c) => rgb(c).map((n) => { n /= 255; return n <= .03928 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4; }).reduce((t, n, i) => t + n * [.2126, .7152, .0722][i], 0);
        const fond = getComputedStyle(zone).backgroundColor;
        const ratio = (c) => { const [a, b] = [lum(c), lum(fond === 'rgba(0, 0, 0, 0)' ? getComputedStyle(document.body).backgroundColor : fond)].sort((x, y) => y - x); return (a + .05) / (b + .05); };
        const textes = [...zone.querySelectorAll('.viz-texte, .viz-nom, .viz-etat span, .viz-tableau td, .viz-tableau th')].filter((n) => n.getClientRects().length && !n.closest('.sr-only'));
        const courbe = zone.querySelector('.viz-courbe');
        const capacite = zone.querySelector('.viz-capacite');
        return {
          courbeNom: courbe.getAttribute('aria-label'), courbeTraces: courbe.querySelectorAll('path.viz-trait').length,
          capaciteValeur: capacite.getAttribute('aria-valuenow'), capaciteRemplie: capacite.querySelector('.viz-remplissage').style.inlineSize,
          capaciteNiveau: capacite.dataset.niveau,
          nomLitteral: zone.querySelector('.viz-liste .viz-nom').textContent, injecte: !!zone.querySelector('.viz-liste b, .viz-tableau img'),
          niveauListe: [...zone.querySelectorAll('.viz-liste .viz-ligne')].map((n) => n.dataset.niveau),
          segments: zone.querySelectorAll('.viz-segment').length, segmentsNom: zone.querySelector('.viz-segmentee').getAttribute('aria-label'),
          etats: [...zone.querySelectorAll('.viz-etat')].map((n) => [n.dataset.niveau, n.querySelector('.viz-forme').textContent, n.textContent.trim()]),
          multiples: [...zone.querySelectorAll('.viz-multiple')].map((n) => n.querySelector('svg').getAttribute('viewBox')),
          chaleurCellules: zone.querySelectorAll('.viz-chaleur rect').length, chaleurTable: zone.querySelectorAll('.viz-chaleur-table td').length,
          chaleurVides: zone.querySelectorAll('.viz-chaleur rect[data-vide]').length,
          contrastes: textes.map((n) => [n.textContent.trim().slice(0, 20), +ratio(getComputedStyle(n).color).toFixed(2)]).filter(([, r]) => r < 4.5),
        };
      })()`);
      const ou = theme;
      assert.match(m.courbeNom, /Processeur.*22 %.*10.*22/, `${ou} : mini-courbe nommée (valeur actuelle, min, max) ${m.courbeNom}`);
      assert.equal(m.courbeTraces, 2, `${ou} : la valeur manquante coupe la courbe en deux tracés`);
      assert.equal(m.capaciteValeur, '100', `${ou} : capacité bornée à 100 %`);
      assert.equal(m.capaciteRemplie, '100%');
      assert.equal(m.capaciteNiveau, 'critique', `${ou} : au-delà du seuil critique`);
      assert.equal(m.nomLitteral, '<b>Volume</b>', `${ou} : noms insérés comme texte`);
      assert.equal(m.injecte, false, `${ou} : aucun balisage injecté`);
      assert.deepEqual(m.niveauListe, ['normal', 'attention']);
      assert.equal(m.segments, 2, `${ou} : une part nulle ne dessine rien`);
      assert.match(m.segmentsNom, /Heures creuses 15 kWh \(42 %\).*Heures pleines 21 kWh \(58 %\)/);
      assert.deepEqual(m.etats, [['ok', '✓', '✓En bonne santé'], ['attention', '!', '!À surveiller'], ['critique', '×', '×Arrêté']]);
      assert.equal(m.multiples.length, 2);
      assert.equal(m.multiples[0], m.multiples[1], `${ou} : petits multiples à la même échelle`);
      assert.equal(m.chaleurCellules, 48);
      assert.equal(m.chaleurVides, 24, `${ou} : cases sans donnée marquées`);
      assert.equal(m.chaleurTable, 48, `${ou} : tableau caché pour les lecteurs d’écran`);
      assert.deepEqual(m.contrastes, [], `${ou} : textes au contraste AA`);
    }
  } finally {
    await navigateur?.fermer?.();
    await new Promise((resolve) => app.publique.close(resolve));
  }
});

// Relecture croisée DeepSeek : contraste des marques (3:1), niveaux nommés, tailles liées à --echelle-texte, couleurs forcées, entrées mal formées.
test('marques contrastées, niveaux nommés, texte à l’échelle et couleurs forcées', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'visualisation-a11y-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { DEV: '1' }, journal() {} });
  const gerer = app.publique.listeners('request')[0];
  app.publique.removeListener('request', gerer);
  app.publique.on('request', (req, res) => {
    if (req.url === '/temoin-visualisation') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta charset="utf-8"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body class="pret"><main id="pages"><article class="carte" id="zone" style="width:340px"></article></main></body></html>');
    return gerer(req, res);
  });
  let navigateur;
  try {
    await new Promise((resolve) => app.publique.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.publique.address().port}`;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    await appeler('Page.navigate', { url: origine + '/temoin-visualisation' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    const rendre = `(async () => {
      const v = await import('/app/visualisation.js');
      const zone = document.querySelector('#zone');
      zone.replaceChildren(
        v.barreCapacite(.5, { libelle: 'Normal' }), v.barreCapacite(.9, { libelle: 'Volume', texte: '90 %', seuils: { attention: .85, critique: .95 } }),
        v.barreCapacite(.97, { libelle: 'Sauvegardes', seuils: { attention: .85, critique: .95 } }),
        v.listeBarres([{ nom: 'Sauvegardes', ratio: .9, texte: '90 %' }], { seuils: { attention: .85 } }),
        v.barreSegmentee([{ nom: 'A', valeur: 1 }, { nom: 'B', valeur: 1 }, { nom: 'C', valeur: 1 }, { nom: 'D', valeur: 1 }, { nom: 'E', valeur: 1 }, { nom: 'F', valeur: 1 }]),
        v.etat('ok', 'Bien'), v.etat('attention', 'Attention'), v.etat('critique', 'Arrêté'),
        v.carteChaleur({ colonnes: [0, 1], lignes: [{ nom: 'lun.', valeurs: [1, 2] }] }),
        v.petitsMultiples([{ nom: 'x', valeurs: 'abc' }]), v.carteChaleur({ colonnes: [0], lignes: [{ nom: 'y', valeurs: 'abc' }] }),
        v.miniCourbe([1, 2, null], { libelle: 'Série' }));
      await new Promise((r) => requestAnimationFrame(r));
      return true;
    })()`;
    const mesurer = `(() => {
      const zone = document.querySelector('#zone');
      const rgb = (c) => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const lum = (c) => rgb(c).map((n) => { n /= 255; return n <= .03928 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4; }).reduce((t, n, i) => t + n * [.2126, .7152, .0722][i], 0);
      const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return +((x + .05) / (y + .05)).toFixed(2); };
      const fond = getComputedStyle(zone).backgroundColor;
      const capacites = [...zone.querySelectorAll(':scope > .viz-capacite')];
      return {
        remplissages: capacites.map((c) => ratio(getComputedStyle(c.querySelector('.viz-remplissage')).backgroundColor, fond)),
        noms: capacites.map((c) => c.getAttribute('aria-label')), nomListe: zone.querySelector('.viz-liste .viz-capacite').getAttribute('aria-label'),
        segments: [...zone.querySelectorAll('.viz-segment')].map((s) => getComputedStyle(s).backgroundColor),
        segmentsContraste: [...zone.querySelectorAll('.viz-segment')].map((s) => ratio(getComputedStyle(s).backgroundColor, fond)),
        formes: [...zone.querySelectorAll('.viz-etat .viz-forme')].map((f) => [ratio(getComputedStyle(f).backgroundColor, fond), ratio(getComputedStyle(f).color, getComputedStyle(f).backgroundColor)]),
        texte: parseFloat(getComputedStyle(zone.querySelector('.viz-ligne .viz-texte')).fontSize), etat: parseFloat(getComputedStyle(zone.querySelector('.viz-etat')).fontSize),
        chaleur: parseFloat(getComputedStyle(zone.querySelector('.viz-chaleur-nom')).fontSize),
        courbe: [...zone.querySelectorAll(':scope > .viz-courbe')].at(-1).getAttribute('aria-label'),
        canvasText: (() => { const s = document.createElement('i'); s.style.color = 'CanvasText'; document.body.append(s); const c = getComputedStyle(s).color; s.remove(); return c; })(),
        forcees: [...zone.querySelectorAll('.viz-capacite .viz-remplissage, .viz-segment, .viz-etat .viz-forme')].map((n) => getComputedStyle(n).backgroundColor),
      };
    })()`;
    for (const theme of ['clair', 'sombre']) {
      await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'}); document.documentElement.style.removeProperty('--echelle-texte')`);
      assert.equal(await evaluer(rendre), true, `${theme} : entrées mal formées sans erreur`);
      const m = await evaluer(mesurer);
      const ou = theme;
      for (const r of m.remplissages) assert.ok(r >= 3, `${ou} : remplissage contrasté (${m.remplissages})`);
      assert.match(m.noms[1], /attention|à surveiller/i, `${ou} : niveau nommé (${m.noms[1]})`);
      assert.match(m.noms[2], /critique/i, `${ou} : niveau nommé (${m.noms[2]})`);
      assert.match(m.nomListe, /attention|à surveiller/i, `${ou} : niveau nommé dans la liste`);
      assert.equal(m.segments.length, 4, `${ou} : 4 parts au plus`);
      assert.equal(new Set(m.segments).size, 4, `${ou} : parts toutes différentes ${m.segments}`);
      for (const r of m.segmentsContraste) assert.ok(r >= 3, `${ou} : part contrastée (${m.segmentsContraste})`);
      for (const [fondForme, glyphe] of m.formes) assert.ok(fondForme >= 3 && glyphe >= 3, `${ou} : forme d’état contrastée (${JSON.stringify(m.formes)})`);
      assert.ok(m.chaleur >= 11, `${ou} : libellés de la carte de chaleur à 11 px au moins (${m.chaleur})`);
      assert.match(m.courbe, /dernière valeur connue/, `${ou} : série finissant par un trou nommée honnêtement (${m.courbe})`);
      // Texte agrandi du portail.
      await evaluer(`document.documentElement.style.setProperty('--echelle-texte', '1.4')`);
      const g = await evaluer(mesurer);
      assert.ok(Math.abs(g.texte - m.texte * 1.4) < .6 && Math.abs(g.etat - m.etat * 1.4) < .6, `${ou} : textes à l’échelle (${m.texte} → ${g.texte}, ${m.etat} → ${g.etat})`);
    }
    await appeler('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
    await evaluer(rendre);
    const f = await evaluer(mesurer);
    assert.ok(f.forcees.length >= 8 && f.forcees.every((c) => c === f.canvasText), `couleurs forcées : marques en CanvasText ${JSON.stringify(f.forcees)} / ${f.canvasText}`);
  } finally {
    await navigateur?.fermer?.();
    await new Promise((resolve) => app.publique.close(resolve));
  }
});
