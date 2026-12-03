// Horloge : grand cadran à côté de l’heure locale, villes en regard sur tablette, un écran sans défilement en tablette et bureau.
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

test('Horloge montre un cadran juste, l’heure en texte et les villes sur un écran', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'horloge-identite-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { DEV: '1' }, journal() {} });
  const gerer = app.publique.listeners('request')[0];
  app.publique.removeListener('request', gerer);
  app.publique.on('request', (req, res) => {
    if (req.url === '/temoin-horloge') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/app/apps-apparence.css"><body><main id="pages"></main></body></html>');
    return gerer(req, res);
  });
  let navigateur;
  try {
    await new Promise((resolve) => app.publique.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.publique.address().port}`;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    await appeler('Page.navigate', { url: origine + '/temoin-horloge' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    for (const [width, height] of [[820, 1180], [760, 1024], [1180, 820], [1440, 900], [900, 480], [390, 844]]) for (const theme of ['clair', 'sombre']) {
      await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
      // Heure fixée : 1er décembre 2026, 10 h 08 min 30 s à Paris.
      await evaluer(`(async () => { const { ouvrirApp } = await import('/app/modules/horloge/horloge.js');
        window.horloge = ouvrirApp({ autorise: () => true, maintenant: () => new Date('2026-12-01T09:08:30Z') }); })()`);
      for (let i = 0; i < 100 && !(await evaluer('document.querySelector("[data-app-horloge]") && document.querySelector("link[data-horloge-style]")?.sheet')); i++) await pause(30);
      await pause(150);
      const m = await evaluer(`(() => {
        const d = document.querySelector('[data-app-horloge]'), c = d.querySelector('.app-source-contenu'), cadran = d.querySelector('.horloge-cadran');
        const angle = (cl) => { const n = cadran?.querySelector(cl); return n ? Number(/rotate\\(([-\\d.]+)/.exec(n.getAttribute('transform'))?.[1]) : null; };
        const local = d.querySelector('.horloge-local'), liste = d.querySelector('.horloge-liste');
        const r = (n) => n?.getBoundingClientRect();
        return { cadran: !!cadran, aiguilles: [angle('.aiguille-heures'), angle('.aiguille-minutes'), angle('.aiguille-secondes')],
          heureTexte: local?.querySelector('time')?.textContent, cadranR: r(cadran)?.toJSON(), listeR: r(d.querySelector('.horloge-ville-ligne'))?.toJSON(),
          villes: [...d.querySelectorAll('.horloge-autres .horloge-ville')].map(n => n.textContent),
          scroll: c.scrollHeight - c.clientHeight, large: c.scrollWidth - c.clientWidth,
          // Les styles du widget d’accueil ne s’appliquent pas à l’app : aucune date ni écart tronqué, aucun retrait parasite.
          tronques: [...d.querySelectorAll('.horloge-liste span:not(.horloge-sr), .horloge-liste small')].filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent),
          retraits: [...d.querySelectorAll('.horloge-liste')].map((u) => parseFloat(getComputedStyle(u).paddingLeft) + parseFloat(getComputedStyle(u).paddingRight)),
          classeWidget: !!d.querySelector('.horloge-villes') };
      })()`);
      const ou = `${width}×${height} ${theme}`;
      assert.ok(m.cadran, `${ou} : cadran présent`);
      assert.deepEqual(m.aiguilles, [304.25, 51, 180], `${ou} : aiguilles à 10 h 08 min 30 s`);
      assert.match(m.heureTexte ?? '', /10:08:30/, `${ou} : l’heure reste écrite à côté du cadran`);
      assert.equal(m.villes.length, 8, `${ou} : huit villes à côté de l’heure locale`);
      assert.equal(new Set(m.villes).size, 8, `${ou} : aucun doublon`);
      assert.ok(m.villes.includes('New York') && m.villes.includes('Tokyo'), ou);
      assert.ok(m.large <= 1, `${ou} : aucun débordement horizontal`);
      assert.equal(m.classeWidget, false, `${ou} : la classe du widget d’accueil n’est pas réutilisée`);
      assert.deepEqual(m.tronques, [], `${ou} : dates et écarts entiers`);
      assert.ok(m.retraits.every((x) => x === 0), `${ou} : aucun retrait hérité du widget ${m.retraits}`);
      if (width >= 760) {
        // Tablette et bureau : cadran et villes en regard, sans défilement.
        assert.ok(m.cadranR.right <= m.listeR.left + 1 || m.listeR.right <= m.cadranR.left + 1, `${ou} : cadran et villes côte à côte ${JSON.stringify(m)}`);
        if (height >= 800) assert.ok(m.scroll <= 1, `${ou} : un écran sans défilement (${m.scroll} px de trop)`);
      }
      await evaluer('window.horloge.querySelector("[data-commande=fermer]")?.click() ?? window.horloge.close()');
      await pause(280);
    }
    // Format 12 h (« 10:08:30 AM », plus large) en bas de la plage à deux colonnes : la date de la carte locale garde sa place.
    // Le module servi importe region.js avec une version (?v=…) : on importe exactement la même instance.
    await evaluer(`(async () => { const source = await (await fetch('/app/modules/horloge/horloge.js')).text();
      const { definirRegion } = await import(/'(\\/app\\/region\\.js[^']*)'/.exec(source)[1]); definirRegion({ region: { heures: '12' } }); })()`);
    // Cas le plus serré : la plus petite largeur où cadran et villes passent en deux colonnes, puis deux largeurs courantes.
    const ouvrir = async (width, height) => {
      await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await evaluer(`(async () => { const { ouvrirApp } = await import('/app/modules/horloge/horloge.js');
        window.horloge = ouvrirApp({ autorise: () => true, maintenant: () => new Date('2026-09-30T08:08:30Z') }); })()`);   // « Mercredi 30 septembre »
      await pause(250);
    };
    let seuil = null;
    for (let w = 640; w <= 1000 && !seuil; w += 6) {
      await ouvrir(w, 1024);
      if (await evaluer(`getComputedStyle(document.querySelector('.horloge-disposition')).gridTemplateColumns.trim().split(/\\s+/).length === 2`)) seuil = w;
      await evaluer('window.horloge.close()'); await pause(200);
    }
    assert.ok(seuil, 'deux colonnes atteintes');
    for (const [width, height] of [[seuil, 1024], [760, 1024], [820, 1180]]) {
      await ouvrir(width, height);
      const c = await evaluer(`(() => {
        const l = document.querySelector('[data-app-horloge] .horloge-local'), t = l.querySelector('time').getBoundingClientRect();
        const texte = l.querySelector('.horloge-texte').getBoundingClientRect(), date = l.querySelector('small');
        return { carte: Math.round(l.getBoundingClientRect().width), tempsL: Math.round(t.width), texteL: Math.round(texte.width),
          fenetre: Math.round(document.querySelector('[data-app-horloge]').getBoundingClientRect().width), date: date.textContent,
          heure: l.querySelector('time').textContent, separes: texte.right <= t.left + 1 || t.top >= texte.bottom - 1,
          dateEntiere: date.scrollWidth <= date.clientWidth + 1 };
      })()`);
      const ou = `${width}×${height} en 12 h`;
      assert.match(c.heure, /AM|PM/, `${ou} : format 12 h actif (${c.heure})`);
      assert.ok(c.separes, `${ou} : heure et date ne se chevauchent pas ${JSON.stringify(c)}`);
      assert.ok(c.dateEntiere, `${ou} : date entière ${JSON.stringify(c)}`);
      // La date garde une vraie largeur (elle se coupait lettre à lettre dans 19 px).
      assert.ok(c.texteL >= 110, `${ou} : largeur utile de la date ${c.texteL} px ${JSON.stringify(c)}`);
      await evaluer('window.horloge.close()');
      await pause(280);
    }
  } finally {
    await navigateur?.fermer?.();
    await new Promise((resolve) => app.publique.close(resolve));
  }
});
