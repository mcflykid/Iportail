// Recette #494 : rouvrir la fiche Météo pendant son animation de fermeture (ou juste après close()) l'ouvre bien,
// sans double fenêtre. Chromium et WebKit, animations normales et réduites. Données entièrement fictives.
// Usage : PLAYWRIGHT_MODULE=/chemin/vers/playwright/index.mjs [CHROMIUM_BIN=…] node test/meteo-reouverture-rendu.mjs
// Sans Playwright, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { creerApplication } from './serveur-fixture.mjs';

process.on('unhandledRejection', (e) => { console.error(e); process.exitCode = 1; });
if (!process.env.PLAYWRIGHT_MODULE) {
  if (process.env.RECETTE_SANS_NAVIGATEUR === '1') {
    console.log('IGNORÉE · Réouverture de Météo : RECETTE_SANS_NAVIGATEUR=1, rien n’a été vérifié.');
    process.exit(77);
  }
  console.error('ÉCHEC · Réouverture de Météo : navigateur introuvable. Définir PLAYWRIGHT_MODULE '
    + '(ou RECETTE_SANS_NAVIGATEUR=1 pour sauter explicitement la recette).');
  process.exit(1);
}
const playwright = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const { chromium, webkit } = playwright.chromium ? playwright : playwright.default;

const METEO = { ville: 'Villefictive', temperature: 14, code: 2, jour: true, min: 9, max: 17,
  heures: Array.from({ length: 24 }, (_, i) => ({ h: (10 + i) % 24, code: 2, temperature: 14, pluie: 0 })),
  jours: Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-0${i + 1}`, code: 2, min: 6, max: 13, pluie: 0 })),
  details: { humidite: 72, vent: 18, rafales: 41, uv: 2, lever: '08:21', coucher: '16:56', pression: 1018 } };
const TEMOIN = '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/app/apps-apparence.css">'
  + '<body><main id="pages"><button id="lanceur-meteo" type="button">Météo</button></main></body></html>';

async function ouvrirTemoinMeteo(page, origine, mode) {
  await page.goto(origine + '/temoin-meteo');
  await page.evaluate(async mode => {
    localStorage.setItem('nexus-ouverture-apps', mode);
    const { ouvrirApp } = await import('/app/modules/meteo/meteo.js');
    const source = document.querySelector('#lanceur-meteo');
    source.addEventListener('click', () => ouvrirApp({ source }));
  }, mode);
  return page.locator('#lanceur-meteo');
}

async function verifierDefilementClavier(navigateur, origine, nomMoteur, mode) {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  try {
    const page = await contexte.newPage();
    const lanceur = await ouvrirTemoinMeteo(page, origine, mode);
    // Le premier Tab du document témoin dépend des réglages clavier du moteur.
    // On part du lanceur pour tester uniquement la navigation à partir de l’ouverture.
    await lanceur.focus();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'lanceur-meteo');
    await page.keyboard.press('Enter');
    const dialogue = page.locator('#meteo-detail[open]');
    const defile = dialogue.locator('.md-defile');
    await defile.waitFor({ timeout: 5000 });
    const cas = `${nomMoteur} · ${mode}`;
    assert.equal(await dialogue.evaluate(fiche => fiche.classList.contains('app-plein-ecran')),
      mode === 'plein-ecran', `${cas} · mode demandé`);
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const position = () => defile.evaluate(zone => ({
      focus: document.activeElement === zone,
      haut: zone.scrollTop,
      maximum: zone.scrollHeight - zone.clientHeight,
    }));
    const depart = await position();
    assert.ok(depart.maximum > 1, `${cas} · la fiche compacte déborde`);
    assert.equal(depart.haut, 0, `${cas} · départ en haut`);
    for (let i = 0; i < 6 && !(await position()).focus; i++) await page.keyboard.press('Tab');
    assert.ok((await position()).focus, `${cas} · les prévisions sont accessibles au clavier`);
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => document.querySelector('.md-defile').scrollTop > 0, null, { timeout: 3000 });
    const apresFleche = await position();
    assert.ok(apresFleche.haut < apresFleche.maximum - 1, `${cas} · il reste du contenu pour Page suivante`);
    const nombrePages = Math.ceil(depart.maximum / 200) + 2;
    for (let i = 0; i < nombrePages; i++) {
      if (i > 0 && (await position()).haut >= depart.maximum - 1) break;
      await page.keyboard.press('PageDown');
    }
    await page.waitForFunction(() => {
      const zone = document.querySelector('.md-defile');
      return zone.scrollHeight - zone.clientHeight - zone.scrollTop <= 1;
    }, null, { timeout: 3000 });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#meteo-detail')
      && document.activeElement.id === 'lanceur-meteo', null, { timeout: 5000 });
    console.log(`${cas} · Météo 390 × 844 : défilement clavier et retour au lanceur`);
  } finally { await contexte.close(); }
}

async function verifierMeteoTactileWebKit(navigateur, origine) {
  const contexte = await navigateur.newContext({
    viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce',
  });
  try {
    const page = await contexte.newPage();
    page.setDefaultTimeout(5000);
    const lanceur = await ouvrirTemoinMeteo(page, origine, 'plein-ecran');
    await lanceur.tap();
    const panneau = page.locator('#meteo-detail[open] .md-defile');
    await panneau.waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const depart = await panneau.evaluate(zone => zone.scrollHeight - zone.clientHeight);
    assert.ok(depart > 1, 'WebKit compact · la fiche déborde');
    assert.equal(await panneau.evaluate(zone => zone.scrollTop), 0);

    // Le contexte tactile de bureau permet de vérifier le tap et le défilement natif à la molette.
    const cadre = await panneau.boundingBox();
    assert.ok(cadre, 'WebKit compact · le panneau possède une surface visible');
    await page.mouse.move(cadre.x + cadre.width / 2, cadre.y + cadre.height / 2);
    await page.mouse.wheel(0, depart + 100);
    await page.waitForFunction(() => {
      const zone = document.querySelector('#meteo-detail[open] .md-defile');
      return zone.scrollTop > 0 && zone.scrollHeight - zone.clientHeight - zone.scrollTop <= 1;
    }, null, { timeout: 5000 });
    const derniere = await panneau.locator(':scope > .md-source').evaluate(source => {
      const ligne = source.getBoundingClientRect();
      const zone = source.closest('.md-defile').getBoundingClientRect();
      return { haut: ligne.top, bas: ligne.bottom, zoneHaut: zone.top, zoneBas: zone.bottom, ecran: innerHeight };
    });
    assert.ok(derniere.bas > derniere.haut && derniere.haut >= Math.max(0, derniere.zoneHaut) - 1
      && derniere.bas <= Math.min(derniere.ecran, derniere.zoneBas) + 1,
    'WebKit compact · pied de la fiche visible ' + JSON.stringify(derniere));

    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#meteo-detail')
      && document.activeElement.id === 'lanceur-meteo', null, { timeout: 5000 });
    await page.keyboard.press('Enter');
    await panneau.waitFor();
    assert.equal(await panneau.evaluate(zone => zone.scrollTop), 0, 'WebKit compact · réouverture en haut');
    console.log('webkit compact 390 × 844 · ouverture tactile, défilement à la molette et réouverture clavier');
  } finally { await contexte.close(); }
}

const dossier = await mkdtemp(join(tmpdir(), 'iportail-meteo-reouverture-'));
const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { DEV: '1' }, journal() {} });
const gerer = app.publique.listeners('request')[0];
app.publique.removeListener('request', gerer);
app.publique.on('request', (req, res) => {
  if (req.url === '/temoin-meteo') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(TEMOIN);
  if (req.url === '/api/meteo') return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(METEO));
  return gerer(req, res);
});
let navigateur;

try {
  await new Promise((ok) => app.publique.listen(0, '127.0.0.1', ok));
  const origine = 'http://127.0.0.1:' + app.publique.address().port;
  const mobileSeulement = process.argv.includes('--webkit-mobile');
  const defilementSeulement = process.argv.includes('--defilement');
  const moteurs = mobileSeulement ? [['webkit', webkit]] : [['chromium', chromium], ['webkit', webkit]];
  for (const [nomMoteur, moteur] of moteurs) {
    navigateur = await moteur.launch(nomMoteur === 'chromium' && process.env.CHROMIUM_BIN ? { executablePath: process.env.CHROMIUM_BIN } : {});
    if (nomMoteur === 'webkit') await verifierMeteoTactileWebKit(navigateur, origine);
    if (mobileSeulement) break;
    for (const mode of ['fenetres', 'plein-ecran']) {
      await verifierDefilementClavier(navigateur, origine, nomMoteur, mode);
    }
    if (defilementSeulement) {
      await navigateur.close();
      navigateur = undefined;
      continue;
    }
    for (const mouvement of ['normal', 'réduit']) {
      const contexte = await navigateur.newContext({ viewport: { width: 1180, height: 820 }, reducedMotion: mouvement === 'réduit' ? 'reduce' : 'no-preference' });
      try {
        const page = await contexte.newPage();
        page.setDefaultTimeout(8000);
        await page.goto(origine + '/temoin-meteo');
        if (mouvement === 'réduit') await page.evaluate(() => document.body.classList.add('reduire-animations'));
        const ouvrir = () => page.evaluate(async () => {
          const { ouvrirApp } = await import('/app/modules/meteo/meteo.js');
          await ouvrirApp({ autorise: () => true });
        });
        // Exactement une fiche, ouverte, et qui le reste une fois toutes les animations terminées.
        const verifierUneFiche = async (cas) => {
          await page.waitForFunction(() => document.querySelectorAll('#meteo-detail').length === 1
            && document.querySelector('#meteo-detail').open, null, { timeout: 4000 }).catch(() => {});
          await page.waitForTimeout(900);
          const etat = await page.evaluate(() => ({ fiches: document.querySelectorAll('#meteo-detail').length,
            ouverte: Boolean(document.querySelector('#meteo-detail')?.open), dialogues: document.querySelectorAll('dialog[open]').length,
            visible: document.body.classList.contains('meteo-ouverte') }));
          assert.deepEqual(etat, { fiches: 1, ouverte: true, dialogues: 1, visible: true }, `${nomMoteur} ${mouvement} · ${cas}`);
        };
        const fermerVraiment = async () => {
          await page.evaluate(() => document.querySelector('#meteo-detail [data-commande="fermer"]').click());
          await page.waitForFunction(() => !document.querySelector('#meteo-detail'));
        };

        await ouvrir();
        await verifierUneFiche('première ouverture');
        // 1. Réouverture pendant l’animation de fermeture lancée par la croix.
        await page.evaluate(async () => {
          document.querySelector('#meteo-detail [data-commande="fermer"]').click();
          const { ouvrirApp } = await import('/app/modules/meteo/meteo.js');
          await ouvrirApp({ autorise: () => true });
        });
        await verifierUneFiche('réouverture pendant l’animation de fermeture');
        // 2. Réouverture juste après close(), avant le retrait de la fiche.
        await page.evaluate(async () => {
          document.querySelector('#meteo-detail').close();
          const { ouvrirApp } = await import('/app/modules/meteo/meteo.js');
          await ouvrirApp({ autorise: () => true });
        });
        await verifierUneFiche('réouverture juste après close()');
        // 2 bis. L’événement close de l’ancienne fiche peut arriver tard (machine chargée) : il ne doit pas masquer la
        // nouvelle fiche (relecture DeepSeek de #550 : fiche ouverte mais page plus marquée « meteo-ouverte »).
        await page.evaluate(async () => {
          const ancienne = document.querySelector('#meteo-detail');
          ancienne.close();
          const { ouvrirApp } = await import('/app/modules/meteo/meteo.js');
          await ouvrirApp({ autorise: () => true });
          await new Promise((r) => setTimeout(r, 700));
          ancienne.dispatchEvent(new Event('close'));
        });
        await verifierUneFiche('événement close tardif de l’ancienne fiche');
        // 3. Deux ouvertures d’une fiche déjà ouverte : toujours une seule fenêtre.
        await ouvrir();
        await ouvrir();
        await verifierUneFiche('double ouverture');
        await fermerVraiment();
        console.log(`${nomMoteur} ${mouvement} · réouvertures sans double fenêtre`);
      } finally { await contexte.close(); }
    }
    await navigateur.close();
    navigateur = undefined;
  }
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await navigateur?.close();
  await new Promise((ok) => app.publique.close(ok));
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
