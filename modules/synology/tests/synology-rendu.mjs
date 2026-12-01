// Recette navigateur autonome du module : toutes les réponses sont des fixtures locales.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { creerModule } from '../module.mjs';
import { trouverChromium } from '../../../outils/banc/chromium.mjs';

if (!process.env.PLAYWRIGHT_MODULE) {
  console.log('Recette Synology ignorée : PLAYWRIGHT_MODULE doit désigner une installation Playwright existante.');
  process.exit(0);
}
const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE);
// SYNOLOGY_MOTEUR=webkit rejoue la recette dans le moteur de Safari (WebKit de Playwright) ; Chromium par défaut.
const moteurWebkit = process.env.SYNOLOGY_MOTEUR === 'webkit';
const lire = (chemin) => readFile(new URL(chemin, import.meta.url), 'utf8');
const js = await lire('../portail/synology.js');
const facade = await lire('../portail/synology-facade.js');
const dom = await lire('../../../web/public/dom.js');
const css = await lire('../portail/synology.css');
// Couche partagée chargée en production par le portail : la recette la reprend pour juger le rendu réel.
const apparence = await lire('../../../web/public/apps-apparence.css');
const jetons = await lire('../../../web/public/jetons.css');
const donnees = {
  demo: true,
  nom: 'Synology DS1813+',
  mesures: [{ libelle: 'Processeur', valeur: 24, unite: '%' }, { libelle: 'RAM', valeur: 61, unite: '%' },
    { libelle: 'Temp. NAS', valeur: 43, unite: '°C' }, { libelle: 'Démarrage', valeur: 1800000000000, unite: 'date' },
    { libelle: 'RAID', valeur: 'Normal' }],
  sections: [{ titre: 'Mises à jour DSM', mesures: [{ libelle: 'État', valeur: 'À jour' }] },
    { titre: 'Températures', mesures: [{ libelle: 'Processeur', valeur: 42, unite: '°C' }] },
    { titre: 'Services', mesures: [{ libelle: 'Sauvegarde', valeur: 'À jour' }] },
    { titre: 'Réseau', mesures: [{ libelle: 'Interface LAN', valeur: 'Bond 1' }] },
    { titre: 'Volume 1', mesures: [{ libelle: 'RAID', valeur: 'SHR' }, { libelle: 'Reconstruction', valeur: 'Inactif' }] }],
  volumes: Array.from({ length: 3 }, (_, index) => ({ position: index + 1, etat: 'Normal', total: 1000000000000,
    utilise: 520000000000, libre: 480000000000 })),
  disquesDisponibles: true,
  disques: Array.from({ length: 8 }, (_, index) => ({ position: index + 1, etat: 'ok',
    modele: index === 0 ? 'Disque de démonstration' : `Disque ${index + 1}`, temperature: 35 + index,
    smart: { etat: 'ok', heures: 1200 + index, secteursRealloues: index, vieRestante: 98 - index } })),
};
// Une valeur de la vue d'ensemble ne se coupe jamais au milieu d'un mot.
const valeursSurUneLigne = (fenetre) => fenetre.locator('.synology-resume-faits dd').evaluateAll((noeuds) => noeuds.every((n) => {
  const r = document.createRange(); r.selectNodeContents(n); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size === 1; }));
const routeDsm = creerModule({ env: { SYNOLOGY_DSM_URL: 'https://nas.example.test:5001/' } });
let indisponible = false;
let lecturesSynology = 0;
let nombreDisques = 8;
let critique = false;
let vingtCinq = false;
const serveur = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/') {
    indisponible = url.searchParams.has('offline');
    nombreDisques = url.searchParams.has('six') ? 6 : 8;
    critique = url.searchParams.has('critique');
    vingtCinq = url.searchParams.has('vingtcinq');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Recette Synology</title><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/apps-apparence.css"><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;margin:0}</style><body class="session-ouverte"><script>if(matchMedia('(prefers-color-scheme: dark)').matches)document.body.classList.add('sombre')</script><script type="module">
      const { ouvrirSynology } = await import('/app/modules/synology/synology.js');
      const dialogue = await ouvrirSynology({ nom: 'NAS de recette', autorise: () => !location.search.includes('locked') });
      window.synologyDialogue = dialogue;
    </script></body></html>`);
  }
  if (url.pathname === '/__panne') { indisponible = url.searchParams.get('etat') === '503'; res.writeHead(204); return res.end(); }
  if (url.pathname === '/admin/api/prive/serveur/synology') {
    lecturesSynology++;
    if (indisponible) { res.writeHead(503); return res.end('{}'); }
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ...donnees, mesures: critique ? donnees.mesures.map((m) => m.libelle === 'RAID' ? { ...m, valeur: 'Critique' } : m) : donnees.mesures,
      disques: vingtCinq ? Array.from({ length: 25 }, (_, i) => ({ position: i + 1, etat: i === 24 ? 'erreur' : 'ok', modele: 'Disque fictif', temperature: 34 }))
        : donnees.disques.slice(0, nombreDisques) }));
  }
  if (url.pathname === '/admin/api/prive/synology/dsm') return routeDsm.servir(req, res, url);
  if (url.pathname === '/app/fenetres.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`export function restaurerFenetre(){return false} export function equiperFenetre(){}`);
  }
  if (url.pathname === '/app/dom.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(dom);
  }
  if (url.pathname === '/app/modules/synology/synology.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(js);
  }
  if (url.pathname === '/app/modules/synology/synology-facade.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(facade);
  }
  if (url.pathname === '/app/jetons.css') {
    res.writeHead(200, { 'content-type': 'text/css' }); return res.end(jetons);
  }
  if (url.pathname === '/app/apps-apparence.css') {
    res.writeHead(200, { 'content-type': 'text/css' }); return res.end(apparence);
  }
  if (url.pathname === '/app/modules/synology/synology.css') {
    res.writeHead(200, { 'content-type': 'text/css' }); return res.end(css);
  }
  res.writeHead(404); return res.end();
});
await new Promise((resolve) => serveur.listen(0, '127.0.0.1', resolve));
const origine = `http://127.0.0.1:${serveur.address().port}`;
// SYNOLOGY_SERVIR=1 : garde le serveur de fixtures ouvert pour un essai manuel dans le simulateur iOS (Safari).
if (process.env.SYNOLOGY_SERVIR) { console.log('SERVI ' + origine); await new Promise(() => {}); }
const navigateur = moteurWebkit ? await webkit.launch({ headless: true })
  : await chromium.launch({ headless: true, executablePath: await trouverChromium() });
if (process.env.SYNOLOGY_CAPTURE_DIR) await mkdir(process.env.SYNOLOGY_CAPTURE_DIR, { recursive: true });
try {
  for (const [width, height, colorScheme] of [[1280, 800, 'light'], [1280, 800, 'dark'],
    [430, 932, 'light'], [430, 932, 'dark'], [1920, 1080, 'light'], [1920, 1080, 'dark'],
    [1080, 1920, 'light'], [1080, 1920, 'dark'], [320, 700, 'light']]) {
    const page = await navigateur.newPage({ viewport: { width, height }, colorScheme, hasTouch: width < 600 });
    await page.goto(origine);
    const dialogue = page.locator('.synology-fenetre');
    await dialogue.waitFor({ state: 'visible' });
    await page.getByRole('heading', { name: 'Vue d’ensemble' }).waitFor();
    assert.equal(await dialogue.locator('.synology-contenu').evaluate((contenu) => contenu.scrollHeight <= contenu.clientHeight + 1),
      true, `aucun défilement vertical requis dans Aperçu à ${width} × ${height}`);
    assert.equal(await dialogue.locator('.synology-onglets').evaluate((nav) => nav.scrollWidth <= nav.clientWidth + 1),
      true, `navigation entièrement visible à ${width} × ${height}`);
    assert.equal(await dialogue.locator('.synology-onglets').getAttribute('aria-orientation'), width <= 760 ? 'horizontal' : 'vertical');
    await dialogue.getByText('État du RAID', { exact: true }).waitFor();
    // Signature : l'Aperçu s'ouvre sur l'état des disques, une baie par tiroir, dans l'ordre physique.
    assert.equal(await dialogue.locator('.synology-grille > .synology-section').first().getAttribute('class'), 'synology-section synology-facade');
    assert.equal(await dialogue.locator('.synology-facade-etat').textContent(), 'Tous les disques sont normaux');
    const baiesParPage = height <= 700 ? 4 : 8;
    assert.deepEqual(await dialogue.locator('.synology-tiroir strong').allTextContents(), Array.from({ length: baiesParPage }, (_, i) => `Baie ${i + 1}`));
    assert.equal(await dialogue.locator('.synology-tiroir').first().textContent(), 'Baie 1Normal35 °C');
    assert.equal(await dialogue.locator('.synology-chassis').evaluate((n) => n.scrollWidth <= n.clientWidth + 1), true, `baies sans débordement à ${width} × ${height}`);
    assert.equal(await dialogue.locator('.synology-tiroir').evaluateAll((tiroirs) => tiroirs.every((t) => t.scrollWidth <= t.clientWidth + 1)), true, `chaque tiroir garde son texte à ${width} × ${height}`);
    // Rangées équilibrées : huit baies tiennent sur une ligne ou forment deux rangées de quatre ; une page basse en montre quatre.
    assert.equal(await dialogue.locator('.synology-chassis').evaluate((n) => {
      const lignes = {}; for (const t of n.children) { const y = Math.round(t.getBoundingClientRect().top); lignes[y] = (lignes[y] ?? 0) + 1; }
      return Object.values(lignes).join('+'); }).then((r) => ['8', '4+4', '4'].includes(r) ? 'équilibré' : r), 'équilibré', `rangées de baies à ${width} × ${height}`);
    assert.equal(await dialogue.locator('.synology-resume').getByText('Normal', { exact: true }).count(), 1);
    assert.equal(await valeursSurUneLigne(dialogue), true, `valeurs de la vue d'ensemble entières à ${width} × ${height}`);
    assert.equal(await dialogue.getByText('Disque de démonstration', { exact: true }).count(), 0,
      'l’aperçu synthétique ne recopie pas les détails de stockage');
    assert.equal(await dialogue.evaluate((dialogue) => dialogue.getBoundingClientRect().right <= innerWidth + 1), true, 'fenêtre dans les bords');
    assert.equal(await dialogue.locator('.synology-contenu').evaluate((contenu) => contenu.scrollWidth <= contenu.clientWidth + 1), true, 'pas de débordement horizontal');
    assert.equal(await dialogue.locator('.synology-grille').evaluate((grille) => getComputedStyle(grille).gridTemplateColumns.trim().split(/\s+/).length),
      height > width ? 1 : 2, 'colonnes adaptées à l’orientation');
    assert.equal(await dialogue.evaluate((dialogue) => {
      const titre = dialogue.querySelector('h1').getBoundingClientRect();
      return [...dialogue.querySelectorAll('.synology-fermer,.synology-action')].every((bouton) => {
        const rect = bouton.getBoundingClientRect();
        return rect.right <= titre.left || rect.left >= titre.right || rect.bottom <= titre.top || rect.top >= titre.bottom;
      });
    }), true, 'titre et commandes séparés');
    if (process.env.SYNOLOGY_CAPTURE_DIR) await page.screenshot({ path: join(process.env.SYNOLOGY_CAPTURE_DIR,
      `${width}x${height}-${colorScheme}.png`), fullPage: true });
    assert.equal(await dialogue.locator('h1').textContent(), 'NAS de recette');
    const lien = dialogue.getByRole('link', { name: 'Ouvrir DSM dans un nouvel onglet' });
    assert.equal(await lien.getAttribute('target'), '_blank');
    assert.equal(await lien.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(await lien.getAttribute('href'), '/admin/api/prive/synology/dsm');
    const lecturesAvant = lecturesSynology;
    if (width < 600) await dialogue.getByRole('button', { name: 'Actualiser' }).tap();
    else await dialogue.getByRole('button', { name: 'Actualiser' }).click();
    await dialogue.getByText('Informations actualisées.').waitFor();
    assert.ok(lecturesSynology > lecturesAvant, 'Actualiser relit les données du NAS');
    const activerOnglet = async (nom) => {
      const onglet = dialogue.getByRole('tab', { name: nom });
      if (width < 600) await onglet.tap(); else await onglet.click();
      assert.equal(await onglet.getAttribute('aria-selected'), 'true');
      const hauteur = await dialogue.locator('.synology-contenu').evaluate((contenu) => ({ scroll: contenu.scrollHeight, visible: contenu.clientHeight }));
      if (width >= 700) assert.equal(hauteur.scroll <= hauteur.visible + 1, true,
        `aucun défilement vertical requis dans ${nom} à ${width} × ${height} (${hauteur.scroll}/${hauteur.visible})`);
      if (process.env.SYNOLOGY_CAPTURE_DIR) await page.screenshot({ path: join(process.env.SYNOLOGY_CAPTURE_DIR,
        `${width}x${height}-${colorScheme}-${nom.toLowerCase().replaceAll('é', 'e')}.png`), fullPage: true });
    };
    const taillePage = width <= 1100 || height <= 900 ? 1 : 2;
    await dialogue.getByRole('tab', { name: 'Aperçu' }).focus();
    await page.keyboard.press(width <= 760 ? 'ArrowRight' : 'ArrowDown');
    assert.equal(await dialogue.getByRole('tab', { name: 'Système' }).getAttribute('aria-selected'), 'true');
    await activerOnglet('Système');
    await dialogue.getByText('Mesures du NAS').waitFor();
    if (taillePage === 1) {
      await dialogue.getByRole('button', { name: 'Suivant' }).click();
      await dialogue.getByText('Mises à jour DSM').waitFor();
      await dialogue.getByRole('button', { name: 'Suivant' }).click();
    } else await dialogue.getByRole('button', { name: 'Suivant' }).click();
    await dialogue.getByText('Températures').waitFor();
    assert.equal(await dialogue.locator('.synology-contenu').evaluate((contenu) => contenu.scrollHeight <= contenu.clientHeight + 1), true,
      'la deuxième rubrique système est accessible sans défilement');
    await activerOnglet('Services');
    await dialogue.getByText('Sauvegarde').waitFor();
    await activerOnglet('Réseau');
    await dialogue.getByText('Interface LAN').waitFor();
    await activerOnglet('Disques');
    assert.deepEqual(await dialogue.locator('.synology-disque strong').allTextContents(),
      Array.from({ length: 8 }, (_, i) => `Baie ${i + 1}`));
    assert.equal(await dialogue.locator('.synology-disque-etat').first().textContent(), 'Normal', 'état du disque dans les mots de DSM');
    const baie = dialogue.getByRole('button', { name: /^Baie 8 / });
    if (width < 600) await baie.tap(); else await baie.press('Enter');
    const detail = page.getByRole('dialog', { name: 'Baie 8', exact: true });
    await detail.getByText('Secteurs réalloués').waitFor();
    await detail.getByText('Vie restante').waitFor();
    if (width < 600) await detail.getByRole('button', { name: 'Fermer' }).tap(); else await page.keyboard.press('Escape');
    await detail.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.matches('button.synology-disque'));
    assert.ok(await baie.evaluate(n => n === document.activeElement));
    await activerOnglet('Volumes');
    await dialogue.getByText('Volume 1').waitFor();
    await dialogue.getByText('SHR').waitFor();
    for (let pageVolumes = 0; pageVolumes < Math.ceil(3 / taillePage) - 1; pageVolumes++)
      await dialogue.getByRole('button', { name: 'Suivant' }).click();
    await dialogue.getByText('Volume 3').waitFor();
    await page.goto(origine + '/?offline=1');
    await page.locator('.synology-erreur').waitFor();
    // L'échec propose sa reprise sur place, avec une cible tactile d'au moins 44 px.
    const reessayer = page.locator('.synology-erreur').getByRole('button', { name: 'Réessayer' });
    assert.ok((await reessayer.boundingBox()).height >= 44, 'Réessayer atteint 44 px');
    assert.equal(await page.locator('.synology-fenetre :is(.synology-fermer,.synology-action,[role=tab])').evaluateAll((noeuds) =>
      noeuds.every((n) => n.getBoundingClientRect().width >= 43.5 && n.getBoundingClientRect().height >= 43.5)), true, 'commandes de la fenêtre ≥ 44 px');
    // Échec répété : le focus reste sur « Réessayer ».
    await reessayer.focus();
    await page.keyboard.press('Enter');
    await page.locator('.synology-erreur').getByRole('button', { name: 'Réessayer' }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Réessayer', 'focus conservé sur Réessayer');
    // Reprise 503 puis 200 : après « Réessayer » réussi, le focus est sur l'onglet actif.
    await fetch(origine + '/__panne?etat=200');
    await page.locator('.synology-erreur').getByRole('button', { name: 'Réessayer' }).focus();
    await page.keyboard.press('Enter');
    await dialogue.getByRole('tab', { name: 'Aperçu' }).waitFor();
    await page.locator('.synology-resume').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role') + ':' + document.activeElement?.textContent), 'tab:Aperçu', 'focus sur l’onglet actif après reprise');
    await fetch(origine + '/__panne?etat=503');
    await page.getByRole('button', { name: 'Actualiser' }).click();
    await page.locator('.synology-erreur').waitFor();
    const demandeDsm = page.context().waitForEvent('request', (requete) => requete.url().includes('/admin/api/prive/synology/dsm'));
    await page.context().route('https://nas.example.test/**', (route) => route.abort());
    const popupPromise = page.waitForEvent('popup');
    if (width < 600) await page.locator('.synology-fenetre a.synology-dsm').tap();
    else await page.locator('.synology-fenetre a.synology-dsm').click();
    const popup = await popupPromise;
    const requeteDsm = await demandeDsm;
    const reponse = await requeteDsm.response();
    assert.equal(new URL(requeteDsm.url()).origin, origine);
    // WebKit n'expose pas la réponse de redirection d'une fenêtre ouverte : la redirection reste vérifiée dans Chromium.
    if (!moteurWebkit) {
      assert.equal(reponse.status(), 302);
      assert.equal(reponse.headers().location, 'https://nas.example.test:5001/', 'DSM redirige vers la cible HTTPS configurée');
    }
    await popup.close();
    if (width < 600) await dialogue.getByRole('button', { name: 'Fermer Synology' }).tap();
    else await page.keyboard.press('Escape');
    await dialogue.waitFor({ state: 'detached' });
    await page.close();
  }
  const interdit = await navigateur.newPage({ viewport: { width: 430, height: 932 } });
  await interdit.goto(origine + '/?locked=1');
  assert.equal(await interdit.locator('.synology-fenetre').count(), 0, 'aucune fenêtre privée sans autorisation');
  await interdit.close();
  // Régression : un RAID « Critique » ne prend jamais la couleur de succès (clair et sombre).
  for (const schema of ['light', 'dark']) {
    const rouge = await navigateur.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: schema });
    await rouge.goto(origine + '/?critique=1');
    const valeur = rouge.locator('.synology-resume-faits dd[data-ton]').first();
    await valeur.waitFor();
    assert.equal(await valeur.getAttribute('data-ton'), 'erreur');
    assert.equal(await valeur.evaluate((n) => getComputedStyle(n).color), await rouge.evaluate(() => {
      const t = document.createElement('i'); t.style.color = getComputedStyle(document.querySelector('.synology-fenetre')).getPropertyValue('--sy-erreur');
      document.body.append(t); return getComputedStyle(t).color; }), 'couleur d’erreur en ' + schema);
    await rouge.close();
  }
  // NAS de 25 baies dans une fenêtre basse : la façade se pagine, chaque baie reste joignable sans défilement.
  for (const [largeur, hauteur] of [[390, 600], [1280, 800]]) {
    const grand = await navigateur.newPage({ viewport: { width: largeur, height: hauteur } });
    await grand.goto(origine + '/?vingtcinq=1');
    const fenetre = grand.locator('.synology-fenetre');
    await fenetre.locator('.synology-tiroir').first().waitFor();
    assert.equal(await fenetre.locator('.synology-facade-etat').textContent(), '1 disque en défaut');
    assert.equal(await valeursSurUneLigne(fenetre), true, `valeurs entières à ${largeur} × ${hauteur}`);
    const vues = [];
    for (let tour = 0; tour < 25; tour++) {
      assert.equal(await fenetre.locator('.synology-contenu').evaluate((c) => c.scrollHeight <= c.clientHeight + 1), true,
        `façade sans défilement à ${largeur} × ${hauteur}, page ${tour + 1}`);
      vues.push(...await fenetre.locator('.synology-tiroir strong').allTextContents());
      const suivant = fenetre.locator('.synology-facade').getByRole('button', { name: 'Suivant' });
      if (!await suivant.count() || await suivant.isDisabled()) break;
      await suivant.click();
      await grand.waitForFunction(() => document.activeElement?.closest('.synology-facade .synology-pages'), null, { timeout: 2000 });
    }
    assert.deepEqual(vues, Array.from({ length: 25 }, (_, i) => `Baie ${i + 1}`), `toutes les baies dans l'ordre à ${largeur} × ${hauteur}`);
    assert.equal(await fenetre.locator('.synology-tiroir[data-ton="erreur"] strong').textContent(), 'Baie 25');
    if (hauteur === 600) {
      // Le seuil de 700 px franchi : la page se réaligne sur la nouvelle taille, sans répétition dans un sens ni dans l'autre.
      await grand.goto(origine + '/?vingtcinq=1');
      await fenetre.locator('.synology-tiroir').first().waitFor();
      // Au clavier : le focus reste sur « Suivant » à travers le redessin, Entrée poursuit le parcours.
      await fenetre.locator('.synology-facade').getByRole('button', { name: 'Suivant' }).focus();
      await grand.keyboard.press('Enter');
      await fenetre.getByText('Baie 5', { exact: true }).waitFor();
      await grand.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Suivant');
      await grand.setViewportSize({ width: 390, height: 800 });
      await grand.waitForFunction(() => document.querySelectorAll('.synology-tiroir').length === 8);
      assert.deepEqual(await fenetre.locator('.synology-tiroir strong').allTextContents(), Array.from({ length: 8 }, (_, i) => `Baie ${i + 1}`));
      assert.equal(await grand.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Suivant', 'focus rendu à « Suivant » après le redessin');
      await grand.keyboard.press('Enter');
      await fenetre.getByText('Baie 9', { exact: true }).waitFor();
      assert.equal(await fenetre.locator('.synology-tiroir strong').first().textContent(), 'Baie 9');
    }
    await fenetre.getByRole('tab', { name: 'Disques' }).click();
    const disques = [];
    for (let i = 0; i < 4; i++) {
      disques.push(...await fenetre.locator('.synology-disque strong').allTextContents());
      const suivant = fenetre.getByRole('button', { name: 'Suivant' });
      if (await suivant.isDisabled()) break;
      await suivant.click();
    }
    assert.deepEqual(disques, vues, 'le détail des 25 baies reste accessible par pages');
    await grand.close();
  }
  // Thème clair avec icônes sombres : ce style ne vise que l'accueil, la fenêtre garde la sarcelle claire.
  const iconesSombres = await navigateur.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
  await iconesSombres.addInitScript(() => document.addEventListener('DOMContentLoaded', () => document.body.dataset.icones = 'sombre'));
  await iconesSombres.goto(origine);
  await iconesSombres.locator('.synology-tiroir').first().waitFor();
  assert.deepEqual(await iconesSombres.locator('.synology-fenetre').evaluate((d) => {
    const s = getComputedStyle(d); return [document.body.dataset.icones, s.getPropertyValue('--sy-accent').trim(), s.getPropertyValue('--focus').trim() && getComputedStyle(d.querySelector('a.synology-dsm')).color];
  }), ['sombre', '#176563', 'rgb(23, 101, 99)'], 'sarcelle claire sur fenêtre claire');
  await iconesSombres.close();
  // Paysage de téléphone : aucune rubrique n'est rognée, le contenu défile.
  const paysage = await navigateur.newPage({ viewport: { width: 667, height: 375 }, hasTouch: true });
  await paysage.goto(origine);
  await paysage.locator('.synology-fenetre').waitFor({ state: 'visible' });
  await paysage.getByRole('tab', { name: 'Disques' }).tap();
  assert.equal(await paysage.locator('.synology-contenu').evaluate((c) => getComputedStyle(c).overflowY === 'auto'), true, 'défilement possible en paysage');
  await paysage.close();
  const sixDisques = await navigateur.newPage({ viewport: { width: 1024, height: 768 }, colorScheme: 'dark' });
  await sixDisques.goto(origine + '/?six=1');
  const dialogueSix = sixDisques.locator('.synology-fenetre');
  await dialogueSix.waitFor({ state: 'visible' });
  await dialogueSix.getByRole('tab', { name: 'Disques' }).click();
  await dialogueSix.locator('.synology-disque').first().waitFor();
  assert.deepEqual(await dialogueSix.locator('.synology-disque strong').allTextContents(),
    Array.from({ length: 8 }, (_, i) => `Baie ${i + 1}`));
  assert.equal(await dialogueSix.getByText('Vide', { exact: true }).count(), 2, 'les deux baies vides restent visibles');
  assert.equal(await dialogueSix.locator('button.synology-disque').count(), 6, 'les six disques ont un détail');
  await sixDisques.close();
  console.log('Synology rendu privé : six et huit disques, volumes paginés, six rubriques sans défilement, clavier, tactile, thèmes clair/sombre et redirection DSM vérifiés.');
} finally {
  await navigateur.close();
  await new Promise((resolve) => serveur.close(resolve));
}
