// Reflet « Liquid Glass » commun (verre-reflets.css) dans Chromium et WebKit : discret par défaut, fort sur demande,
// éclat seulement au survol ou à l’appui et en transform/opacity, retiré quand l’utilisateur demande moins
// de mouvement ou moins de transparence, aplat sans backdrop-filter.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chargerPlaywright, navigateurExige } from '../outils/navigateur.mjs';

const lire = (chemin) => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8');
const playwright = await chargerPlaywright();
// Comme chromiumPourTests : sans Playwright, le test se déclare ignoré, sauf en mode exigé où il échoue.
if (!playwright && navigateurExige()) throw new Error('Navigateur exigé (IPORTAIL_EXIGER_NAVIGATEUR=1) : Chromium introuvable par Playwright, définir PLAYWRIGHT_MODULE.');
const page = `<!doctype html><html lang="fr"><meta charset="utf-8"><style>${lire('web/public/jetons.css')}</style>
<style>${lire('web/public/verre-reflets.css')}</style>
<body><button id="discret" class="verre-reflet" style="margin:40px;width:200px;height:60px;border:0;border-radius:var(--rayon-pilule)">Retour</button>
<button id="fort" class="verre-reflet reflet-fort" style="width:200px;height:60px;border:0">Fort</button>
<nav id="defile" class="verre-reflet" style="overflow:auto;height:40px"><p style="height:200px">Barre latérale</p></nav>
<main style="overflow:auto;height:80px"><section id="carte" class="verre-reflet reflet-seul" style="background:var(--carte-opaque);height:200px">Groupe opaque</section></main></body></html>`;

// Mesures d’un élément et de ses deux pseudo-éléments.
const mesurer = (id) => `(() => {
  const n = document.getElementById(${JSON.stringify(id)}), s = getComputedStyle(n);
  const avant = getComputedStyle(n, '::before'), apres = getComputedStyle(n, '::after');
  return { fond: s.backgroundColor, flou: s.backdropFilter || s.webkitBackdropFilter || 'none', overflow: s.overflowY,
    lisere: Number(avant.opacity), ombre: avant.boxShadow, eclat: Number(apres.opacity), animation: apres.animationName };
})()`;

test('le reflet de verre commun est discret, réglable et se retire avec les préférences', { skip: !playwright && 'Playwright absent' }, async (t) => {
  // Le mouvement de l’éclat ne touche que transform et opacity (rien de recalculé à chaque image).
  const images = lire('web/public/verre-reflets.css').match(/@keyframes verre-eclat\s*\{([\s\S]*?)\n\}/)[1];
  assert.deepEqual([...new Set(images.match(/[a-z-]+(?=\s*:)/g))].sort(), ['opacity', 'transform']);
  assert.match(lire('web/public/jetons.css'), /@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)/);
  for (const fichier of ['web/public/index.html', 'web/admin/index.html', 'web/admin/atelier.html']) {
    assert.match(lire(fichier), /href="\/app\/jetons\.css">\s*<link rel="stylesheet" href="\/app\/verre-reflets\.css">/, `${fichier} charge la feuille commune`);
  }

  for (const moteur of ['chromium', 'webkit']) await t.test(moteur, async () => {
    const navigateur = await playwright[moteur].launch();
    try {
      const contexte = await navigateur.newContext({ viewport: { width: 600, height: 400 }, reducedMotion: 'no-preference' });
      const p = await contexte.newPage();
      await p.setContent(page);
      const discret = await p.evaluate(mesurer('discret'));
      assert.equal(discret.fond, 'rgba(249, 249, 251, 0.88)', 'fond : jeton --commande-verre');
      assert.match(discret.flou, /blur\(14px\)/, 'flou : jeton --verre-commande');
      assert.ok(Math.abs(discret.lisere - 0.8) < 0.01, `liseré discret par défaut (${discret.lisere})`);
      assert.equal(discret.eclat, 0, 'aucun éclat au repos');
      assert.equal(discret.animation, 'none');
      assert.equal(discret.overflow, 'clip', 'l’éclat reste dans la commande');
      assert.equal((await p.evaluate(mesurer('fort'))).lisere, 1, 'reflet-fort : pleine intensité');
      assert.equal((await p.evaluate(mesurer('defile'))).overflow, 'auto', 'une barre qui défile garde son overflow');
      // reflet-seul : carte opaque dans une colonne qui défile, liseré sans flou (WebKit vidait la colonne).
      const carte = await p.evaluate(mesurer('carte'));
      assert.equal(carte.flou, 'none', 'reflet-seul : pas de flou d’arrière-plan');
      assert.equal(carte.fond, 'rgb(255, 255, 255)', 'reflet-seul : le fond du composant est gardé');
      assert.ok(carte.lisere > 0, 'reflet-seul : le liseré reste');

      await p.hover('#discret');
      assert.equal((await p.evaluate(mesurer('discret'))).animation, 'verre-eclat', 'l’éclat glisse au survol');

      // Sombre : liseré plus faible, même mécanique.
      await p.evaluate(() => document.body.classList.add('sombre'));
      assert.notEqual((await p.evaluate(mesurer('discret'))).ombre, discret.ombre, 'liseré propre au thème sombre');

      // Moins de transparence (réglage du portail) : aplat opaque, plus aucun reflet, même « fort ».
      await p.evaluate(() => { document.body.className = 'transparence-reduite'; });
      for (const id of ['discret', 'fort']) {
        const m = await p.evaluate(mesurer(id));
        assert.equal(m.fond, 'rgb(249, 249, 251)', `${id} : aplat --commande-opaque`);
        assert.equal(m.flou, 'none', `${id} : pas de flou`);
        assert.equal(m.lisere, 0, `${id} : pas de liseré`);
      }
      await p.evaluate(() => { document.body.className = ''; });

      // Moins de mouvement : aucun éclat, même au survol.
      await p.emulateMedia({ reducedMotion: 'reduce' });
      await p.mouse.move(590, 390);
      await p.hover('#fort');
      assert.equal((await p.evaluate(mesurer('fort'))).animation, 'none', 'pas d’éclat quand le mouvement est réduit');
      assert.equal((await p.evaluate(mesurer('fort'))).lisere, 1, 'le liseré, immobile, reste');
      await contexte.close();
    } finally {
      await navigateur.close();
    }
  });
});
