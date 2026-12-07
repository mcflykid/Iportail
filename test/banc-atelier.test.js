import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { contraste, intersection, mesurerAtelier } from '../outils/banc/mesure-atelier.mjs';
import { chromiumPourTests, chromiumSurDemande } from '../outils/navigateur.mjs';

test('le banc calcule le contraste et l’intersection avec les seuils usuels', () => {
  assert.equal(contraste([255, 255, 255], [0, 0, 0]), 21);
  assert.equal(contraste([140, 140, 140], [140, 140, 140]), 1);
  assert.ok(contraste([130, 130, 130], [255, 255, 255]) < 4.5);
  assert.deepEqual(intersection({ left: 0, right: 10, top: 0, bottom: 10 }, { left: 8, right: 20, top: 2, bottom: 8 }),
    { largeur: 2, hauteur: 6 });
});

test('petites cartes : repère débordement, superposition, contraste, image cassée et démo', async (t) => {
  // Le navigateur de test ne se lance que sur demande (AVEC_CHROMIUM=1) : sous le bac à sable de certains outils il plante et macOS affiche des alertes « Google Chrome for Testing a quitté de manière inattendue ».
  if (!chromiumSurDemande()) return t.skip('Chromium sur demande : AVEC_CHROMIUM=1.');
  const executable = await chromiumPourTests();
  if (!executable) return t.skip('Chromium absent. CHROMIUM_BIN permet de préciser son chemin.');
  const profil = await mkdtemp(tmpdir() + '/nexus-mesure-');
  let chrome;
  t.after(async () => {
    await chrome?.fermer();
    await rm(profil, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  chrome = await ouvrirChromium(executable, profil, 'http://127.0.0.1:9');
  const { frameTree } = await chrome.appeler('Page.getFrameTree');
  await chrome.appeler('Page.setDocumentContent', { frameId: frameTree.frame.id, html: `
    <section class="atelier-type"><h2>Test · test</h2>
      <div class="atelier-taille"><div class="atelier-cadre" style="position:relative;width:180px;height:120px;background:white">
        <p style="color:#999;margin:0">Faible contraste</p>
        <span style="position:absolute;top:30px;left:0">Superposé</span>
        <span style="position:absolute;top:30px;left:2px">Superposé</span>
        <img style="width:18px;height:18px;position:absolute;top:60px" src="data:image/png,illisible">
        <p style="position:absolute;bottom:0;width:250px;margin:0">Indisponible</p>
      </div><small>Petit · 2×2</small></div>
      <div class="atelier-taille"><div class="atelier-cadre" style="width:180px;height:120px;background:white">
        <p style="max-width:65px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;color:#000">Troncature prévue</p>
      </div><small>Moyen · 4×2</small></div>
    </section>` });
  await chrome.evaluer("Promise.all([...document.images].map(i=>i.decode().catch(()=>null)))");
  const [avec, sans] = await chrome.evaluer(`(${mesurerAtelier})(${contraste},${intersection})`);
  const natures = new Set(avec.constats.map(({ nature }) => nature));
  for (const nature of ['débordement carte', 'chevauchement', 'contraste', 'image cassée', 'démonstration indisponible']) assert.ok(natures.has(nature), nature);
  assert.deepEqual(sans.constats, []);
});
