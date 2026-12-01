import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { ouvrirChromium, trouverChromium } from '../outils/banc/chromium.mjs';
import { contraste, intersection, mesurerAtelier } from '../outils/banc/mesure-atelier.mjs';

test('le banc calcule le contraste et l’intersection avec les seuils usuels', () => {
  assert.equal(contraste([255, 255, 255], [0, 0, 0]), 21);
  assert.equal(contraste([140, 140, 140], [140, 140, 140]), 1);
  assert.ok(contraste([130, 130, 130], [255, 255, 255]) < 4.5);
  assert.deepEqual(intersection({ left: 0, right: 10, top: 0, bottom: 10 }, { left: 8, right: 20, top: 2, bottom: 8 }),
    { largeur: 2, hauteur: 6 });
});

test('petites cartes : repère débordement, superposition, contraste, image cassée et démo', async (t) => {
  // Le navigateur de test ne se lance que sur demande (AVEC_CHROMIUM=1) : sous le bac à sable de certains outils il plante et macOS affiche des alertes « Google Chrome for Testing a quitté de manière inattendue ».
  if (process.env.AVEC_CHROMIUM !== '1') return t.skip('Chromium sur demande : AVEC_CHROMIUM=1.');
  const executable = await trouverChromium();
  if (!executable) return t.skip('Chromium absent. CHROMIUM_BIN permet de préciser son chemin.');
  const profil = await mkdtemp(tmpdir() + '/nexus-mesure-');
  let chrome;
  t.after(async () => {
    await chrome?.fermer();
    await rm(profil, { recursive: true, force: true });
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

test('les widgets Docker suivent le verre commun', async (t) => {
  if (process.env.AVEC_CHROMIUM !== '1') return t.skip('Chromium sur demande : AVEC_CHROMIUM=1.');
  const executable = await trouverChromium();
  if (!executable) return t.skip('Chromium absent. CHROMIUM_BIN permet de préciser son chemin.');
  const profil = await mkdtemp(tmpdir() + '/iportail-verre-');
  let chrome;
  t.after(async () => {
    await chrome?.fermer();
    await rm(profil, { recursive: true, force: true });
  });
  chrome = await ouvrirChromium(executable, profil, 'http://127.0.0.1:9');
  const css = await readFile(new URL('../web/public/style.css', import.meta.url), 'utf8');
  const { frameTree } = await chrome.appeler('Page.getFrameTree');
  await chrome.appeler('Page.setDocumentContent', { frameId: frameTree.frame.id, html: `
    <style>${css}</style>
    <main id="pages">
      <article class="carte prive-carte conteneur carte-docker"><h3>Conteneur fictif</h3></article>
      <article class="carte prive-carte"><h3>Widget témoin</h3></article>
    </main>` });
  const mesurer = ({ sombre, icones, renforce, reduite, fond }) => {
    document.body.className = [sombre && 'sombre', renforce && 'verre-renforce',
      reduite && 'transparence-reduite'].filter(Boolean).join(' ');
    document.body.dataset.icones = icones;
    document.body.style.backgroundImage = fond;
    const [docker, reference] = [...document.querySelectorAll('#pages > .carte')].map(n => {
      const { backgroundColor, backgroundImage, backdropFilter } = getComputedStyle(n);
      return { backgroundColor, backgroundImage, backdropFilter };
    });
    return { docker, reference, media: matchMedia('(prefers-reduced-transparency: reduce)').matches };
  };
  for (const mediaReduite of [false, true]) {
    await chrome.appeler('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-reduced-transparency', value: mediaReduite ? 'reduce' : 'no-preference' },
    ] });
    for (const sombre of [false, true]) {
      for (const [icones, renforce, reduite] of [
        ['automatique', false, false], ['automatique', true, false],
        ['transparent', true, false], ['teinte', true, false],
        ['automatique', true, true], ['transparent', true, true],
      ]) {
        for (const fond of ['linear-gradient(90deg, #fdca8b, #5ca9bf)', 'linear-gradient(90deg, #10243b, #344254)']) {
          const cas = { sombre, icones, renforce, reduite, fond };
          const { docker, reference, media } = await chrome.evaluer(`(${mesurer})(${JSON.stringify(cas)})`);
          assert.equal(media, mediaReduite);
          assert.deepEqual(docker, reference, JSON.stringify({ ...cas, mediaReduite }));
          if (reduite || mediaReduite) assert.equal(docker.backdropFilter, 'none');
        }
      }
    }
  }
});
