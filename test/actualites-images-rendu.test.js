import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { creerMoteur } from '../modules/actualites/serveur/index.js';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();

test('les images RSS de contenu s’affichent dans la liste et le lecteur public', { skip: !chromium }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'actualites-images-rendu-'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a37cAAAAASUVORK5CYII=', 'base64');
  const fluxUrl = 'https://journal.example/rss';
  const flux = `<rss version="2.0"><channel><title>Journal de test</title><item>
    <title>Image dans le contenu</title><guid>image-contenu</guid>
    <link>https://journal.example/articles/image</link>
    <description><![CDATA[<p>Article avec image intégrée.</p><img src="https://cdn.example/media/couverture.png" alt="">]]></description>
    <pubDate>${new Date().toUTCString()}</pubDate></item>
    <item><title>Carte sans image RSS</title><guid>image-meta</guid>
    <link>https://journal.example/articles/metadonnees</link><pubDate>${new Date(Date.now() - 10000).toUTCString()}</pubDate></item>
    <item><title>Troisième article</title><guid>image-trois</guid><link>https://journal.example/articles/trois</link>
    <pubDate>${new Date(Date.now() - 20000).toUTCString()}</pubDate></item></channel></rss>`;
  const actualites = {
    telecharger: async (url) => ({ url, texte: flux }),
    resoudre: async () => [{ address: '93.184.216.34', family: 4 }],
    telechargerImage: async () => ({ type: 'image/png', octets: png }),
    telechargerLogo: async () => null,
    telechargerPage: async () => '<head><meta property="og:image" content="https://cdn.example/media/carte.png"></head>',
  };
  const moteurInitial = creerMoteur({ dossier, ...actualites });
  moteurInitial.abonner([{ url: fluxUrl, titre: 'Journal de test', categorie: '' }]);
  const app = creerApplication({ modulesActifs: ['actualites'], dossierDonnees: dossier, role: 'tout', env: { DEV: '1' }, journal() {},
    actualites,
  });
  const gererRequete = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gererRequete);
  app.admin.on('request', (req, res) => {
    if (req.url === '/temoin-images') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body></body></html>');
    return gererRequete(req, res);
  });
  let navigateur;
  try {
    // L’app Actualités est créée par le serveur à son premier accès. L’événement lance sa collecte habituelle.
    app.admin.listen(0, '127.0.0.1');
    await new Promise((resolve) => app.admin.once('listening', resolve));
    const origine = `http://127.0.0.1:${app.admin.address().port}`;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer, erreurs, echecs } = navigateur;
    await appeler('Page.navigate', { url: origine + '/temoin-images' });
    for (let i = 0; i < 150 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    await evaluer(`(async () => {
      const {ouvrirActualites} = await import('/app/modules/actualites/actualites.js');
      ouvrirActualites({prive:false, autorise:()=>true});
    })()`);
    for (let i = 0; i < 150 && !(await evaluer('document.querySelector(".actualites-fenetre[open] .actualites-article .actualites-visuel > img:not(.actualites-logo)")?.naturalWidth > 0')); i++) await pause(30);
    const mesures = await evaluer(`(() => {
      const carte=document.querySelector('.actualites-article');
      const image=carte?.querySelector('.actualites-visuel > img:not(.actualites-logo)');
      return {titre:carte?.textContent, src:image?.getAttribute('src'), chargee:image?.complete && image.naturalWidth > 0,
        largeur:image?.naturalWidth, origine:image ? new URL(image.src).origin : null};
    })()`);
    assert.match(mesures.titre, /Image dans le contenu/);
    assert.match(mesures.src, /^\/api\/actualites\/image\/[a-f0-9]{24}$/);
    assert.equal(mesures.chargee, true, `image de carte non chargée : ${JSON.stringify(mesures)}`);
    assert.equal(mesures.origine, origine, 'le navigateur ne charge que le relais local');
    const carteSuivante = "document.querySelectorAll('.actualites-article')[1]";
    await evaluer(carteSuivante + '.scrollIntoView()');
    for (let i = 0; i < 150 && !(await evaluer(carteSuivante + "?.querySelector('.actualites-visuel > img:not(.actualites-logo)')?.naturalWidth > 0")); i++) await pause(30);
    assert.equal(await evaluer(carteSuivante + "?.querySelector('.actualites-visuel > img:not(.actualites-logo)')?.naturalWidth > 0"), true,
      'la carte sous la une affiche son illustration éditoriale');
    await evaluer(`document.querySelector('.actualites-article').click()`);
    for (let i = 0; i < 150 && !(await evaluer('document.querySelector(".actualites-lecteur img")?.naturalWidth > 0')); i++) await pause(30);
    const lecteur = await evaluer(`(() => {
      const image=document.querySelector('.actualites-lecteur img');
      return {src:image?.getAttribute('src'), chargee:image?.complete && image.naturalWidth > 0,
        origine:image ? new URL(image.src).origin : null, texte:document.querySelector('.actualites-lecteur')?.textContent};
    })()`);
    assert.match(lecteur.src, /^\/api\/actualites\/image\/[a-f0-9]{24}$/);
    assert.equal(lecteur.chargee, true, `image du lecteur non chargée : ${JSON.stringify(lecteur)}`);
    assert.equal(lecteur.origine, origine);
    assert.match(lecteur.texte, /Article avec image intégrée/);
    await evaluer(`(async () => {
      document.querySelectorAll('dialog[open]').forEach(d => d.close());
      const {cadreWidget, chargerFeuille} = await import('/app/socle.js');
      const {monter} = await import('/app/modules/actualites/widgets/actualites.js');
      await chargerFeuille('/app/modules/actualites/actualites.css');
      const carte = cadreWidget('');
      monter(carte, {label:'Actualités'}, {w:4,h:2,rafraichir:false});
      document.body.append(carte);
    })()`);
    for (let i = 0; i < 150 && !(await evaluer("document.querySelectorAll('.actu-moyen .actu-lien').length === 3")); i++) await pause(30);
    for (let i = 0; i < 150 && !(await evaluer("[...document.querySelectorAll('.actu-moyen .actu-miniature')].length === 3 && [...document.querySelectorAll('.actu-moyen .actu-miniature')].every(img => img.complete && img.naturalWidth > 0)")); i++) await pause(30);
    assert.equal(await evaluer("[...document.querySelectorAll('.actu-moyen .actu-miniature')].filter(img => img.complete && img.naturalWidth > 0).length"), 3,
      'le widget moyen charge une vignette pour chacun des trois articles');
    for (const [largeur, hauteur] of [[364,172],[319,151],[296,138]]) {
      const visibles = await evaluer(`(async () => {
        const carte=document.querySelector('.actu-moyen');
        carte.style.cssText='width:${largeur}px;height:${hauteur}px;box-sizing:border-box';
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const liste=carte.querySelector('ul').getBoundingClientRect();
        return Array.from(carte.querySelectorAll('li')).filter(li => !li.hidden &&
          li.querySelector('.actu-titre').getBoundingClientRect().bottom <= liste.bottom+1 &&
          li.getBoundingClientRect().top >= liste.top-1).map(li=>li.querySelector('.actu-titre').textContent);
      })()`);
      assert.deepEqual(visibles, ['Image dans le contenu','Carte sans image RSS','Troisième article'], `Widget ${largeur} × ${hauteur}`);
    }
    await navigateur.appeler('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    for (const [largeur, hauteur] of [[1920,1080],[430,932]]) {
      await navigateur.appeler('Emulation.setDeviceMetricsOverride', { width: largeur, height: hauteur, deviceScaleFactor: 1, mobile: largeur < 600 });
      for (const sombre of [false, true]) {
        await evaluer(`document.body.classList.toggle('sombre', ${sombre})`);
        const zone = await evaluer(`(() => { const e=document.querySelector('.actu-moyen'); const r=e.getBoundingClientRect(); return {debordement:e.scrollWidth-e.clientWidth, w:r.width, h:r.height, vignettes:[...e.querySelectorAll('.actu-miniature')].filter(i=>i.naturalWidth>0).length}; })()`);
        assert.equal(zone.debordement, 0, `widget Actualités sans débordement en ${largeur}×${hauteur}, thème ${sombre ? 'sombre' : 'clair'}`);
        assert.equal(zone.vignettes, 3);
      }
    }
    await navigateur.evaluer("document.querySelector('.actu-moyen .actu-lien')?.focus()");
    await navigateur.appeler('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await navigateur.appeler('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    assert.equal(await navigateur.evaluer("document.activeElement?.matches('.actu-moyen .actu-lien')"), true, 'la navigation clavier atteint l’article suivant');
    assert.deepEqual([...erreurs], []);
    assert.deepEqual([...echecs], []);
  } finally {
    await navigateur?.fermer();
    app.admin.closeAllConnections();
    if (app.admin.listening) await new Promise((resolve) => app.admin.close(resolve));
    await app.supervision.arreter();
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
