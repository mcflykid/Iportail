// Recette navigateur autonome du module : toutes les réponses sont des fixtures locales.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { creerModule } from '../module.mjs';
import { trouverChromium } from '../../../outils/banc/chromium.mjs';
import { exigerNavigateur } from '../../../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Synology', { playwright: true });

const { chromium, webkit } = PLAYWRIGHT;
// SYNOLOGY_MOTEUR=webkit rejoue la recette dans le moteur de Safari (WebKit de Playwright) ; Chromium par défaut.
const moteurWebkit = process.env.SYNOLOGY_MOTEUR === 'webkit';
const lire = (chemin) => readFile(new URL(chemin, import.meta.url), 'utf8');
const js = await lire('../portail/synology.js');
const facade = await lire('../portail/synology-facade.js');
const barreApp = await lire('../../../web/public/barre-app.js');
const css = await lire('../portail/synology.css');
// Couche partagée chargée en production par le portail : la recette la reprend pour juger le rendu réel.
const apparence = await lire('../../../web/public/apps-apparence.css');
const jetons = await lire('../../../web/public/jetons.css');
const donnees = {
  demo: true,
  nom: 'Synology DS1813+',
  // Forme réelle de la réponse du serveur (DS1813+ : bond et quatre ports, huit baies), valeurs fictives.
  mesures: [{ libelle: 'Processeur', valeur: 24, unite: '%' }, { libelle: 'Charge 5m', valeur: 0.8 }, { libelle: 'RAM', valeur: 61, unite: '%' },
    { libelle: 'Temp. NAS', valeur: 43, unite: '°C' }, { libelle: 'Démarrage', valeur: 1800000000000, unite: 'date' },
    { libelle: 'RAID', valeur: 'Normal' }, { libelle: 'En service', valeur: 90_000, unite: 's' }],
  sections: [{ titre: 'Système', mesures: [{ libelle: 'Temp. CPU', valeur: 47, unite: '°C' }, { libelle: 'Boîtier', valeur: 38, unite: '°C' },
      { libelle: 'Mode', valeur: 'Silencieux' }, { libelle: 'Ventilo 1', valeur: 1100, unite: 'tr/min' }, { libelle: 'Ventilo 2', valeur: 1080, unite: 'tr/min' }] },
    { titre: 'Conseiller de sécurité', mesures: [{ libelle: 'État', valeur: 'Sain' }, { libelle: 'Score', valeur: 92, unite: '%' },
      { libelle: 'Alertes', valeur: 1 }, { libelle: 'Avertissement', valeur: 1 }] },
    ...['bond0', 'eth0', 'eth1', 'eth2', 'eth3'].map((n, i) => ({ titre: 'Réseau ' + n, mesures: [
      { libelle: 'Réception', valeur: 1_200_000 - i * 200_000, unite: 'o/s' }, { libelle: 'Émission', valeur: 300_000 - i * 50_000, unite: 'o/s' }] })),
    { titre: 'Mises à jour DSM', mesures: [{ libelle: 'État', valeur: 'À jour' }] },
    { titre: 'Services', mesures: [{ libelle: 'Sauvegarde', valeur: 'À jour' }] },
    { titre: 'Volume 1', mesures: [{ libelle: 'RAID', valeur: 'SHR' }, { libelle: 'Reconstruction', valeur: 'Inactif' }] }],
  volumes: Array.from({ length: 3 }, (_, index) => ({ position: index + 1, etat: 'Normal', total: 1000000000000,
    utilise: 520000000000, libre: 480000000000 })),
  disquesDisponibles: true,
  disques: Array.from({ length: 8 }, (_, index) => ({ position: index + 1, etat: 'ok',
    ...(index === 0 ? { volume: 1, verification: { etat: 'Vérification terminée', date: Date.now() - 2 * 86_400_000 } } : {}),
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
    return res.end(JSON.stringify({ ...donnees, volumes: critique ? donnees.volumes.map((v, i) => i ? v : { ...v, utilise: v.total * 0.92 }) : donnees.volumes,
      mesures: critique ? donnees.mesures.map((m) => m.libelle === 'RAID' ? { ...m, valeur: 'Critique' } : m) : donnees.mesures,
      disques: vingtCinq ? Array.from({ length: 32 }, (_, i) => ({ position: i + 1, etat: i === 31 ? 'erreur' : 'ok', modele: 'Disque fictif', temperature: 34 }))
        : donnees.disques.slice(0, nombreDisques) }));
  }
  if (url.pathname === '/admin/api/prive/synology/dsm') return routeDsm.servir(req, res, url);
  if (url.pathname === '/app/fenetres.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`export function fermerFenetreReduite(){} export function restaurerFenetre(){return false} export function equiperFenetre(){}`);
  }
  if (url.pathname === '/app/dom.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`export function el(tag,attrs={},...children){const n=document.createElement(tag);for(const [k,v] of Object.entries(attrs)){if(v===false||v==null)continue;if(k==='classe')n.className=v;else if(k==='texte')n.textContent=v;else if(k.startsWith('on'))n.addEventListener(k.slice(2),v);else n.setAttribute(k,v===true?'':String(v))}n.append(...children.flat().filter(x=>x!=null&&x!==false));return n} export function svg(tag,attrs={},...children){const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))if(v!=null&&v!==false)n.setAttribute(k,String(v));n.append(...children.flat().filter(Boolean));return n} export async function jsonGet(path){const r=await fetch(path);if(!r.ok)throw Error('HTTP '+r.status);return r.json()}`);
  }
  if (url.pathname === '/app/modules/synology/synology.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(js);
  }
  if (url.pathname === '/app/durees.js' || url.pathname === '/app/seuils.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(await readFile(new URL('../../../web/public' + url.pathname.slice(4), import.meta.url)));
  }
  if (url.pathname === '/app/barre-app.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(barreApp);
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
  for (const [width, height, colorScheme] of [[820, 1180, 'light'], [820, 1180, 'dark'], [1440, 900, 'light'], [1440, 900, 'dark'], [1280, 800, 'light'], [1280, 800, 'dark'],
    [430, 932, 'light'], [430, 932, 'dark'], [1920, 1080, 'light'], [1920, 1080, 'dark'],
    [1080, 1920, 'light'], [1080, 1920, 'dark'], [320, 700, 'light']]) {
    const page = await navigateur.newPage({ viewport: { width, height }, colorScheme, hasTouch: width < 600 });
    // Tablette et bureau : chaque onglet tient sur un écran (demande du propriétaire, 1er décembre 2026) ; le téléphone peut défiler.
    const unEcran = width > 760;
    await page.goto(origine);
    const dialogue = page.locator('.synology-fenetre');
    await dialogue.waitFor({ state: 'visible' });
    await page.getByRole('heading', { name: 'Vue d’ensemble' }).waitFor();
    if (unEcran) assert.equal(await dialogue.locator('.synology-contenu').evaluate((contenu) => contenu.scrollHeight <= contenu.clientHeight + 1),
      true, `aucun défilement vertical requis dans Aperçu à ${width} × ${height}`);
    assert.equal(await dialogue.locator('.synology-onglets').evaluate((nav) => nav.scrollWidth <= nav.clientWidth + 1),
      true, `navigation entièrement visible à ${width} × ${height}`);
    assert.equal(await dialogue.locator('.synology-onglets').getAttribute('aria-orientation'), width <= 760 ? 'horizontal' : 'vertical');
    await dialogue.getByText('État du RAID', { exact: true }).waitFor();
    const baie = dialogue.getByRole('button', { name: 'Baie 1' });
    assert.ok((await baie.boundingBox()).height >= 43.5, 'la baie offre une cible tactile de 44 px');
    await baie.focus();
    await page.keyboard.press('Enter');
    const ficheBaie = page.getByRole('dialog', { name: 'Baie 1' });
    await ficheBaie.waitFor();
    assert.equal(await baie.getAttribute('aria-expanded'), 'true');
    for (const valeur of ['35 °C', 'Volume 1', 'Vérification terminée', 'avant-hier']) {
      assert.equal(await ficheBaie.getByText(valeur, { exact: true }).count(), 1);
    }
    if (process.env.SYNOLOGY_CAPTURE_DIR) await page.screenshot({ path: join(process.env.SYNOLOGY_CAPTURE_DIR,
      `${width}x${height}-${colorScheme}-fiche-baie.png`) });
    const technique = ficheBaie.getByText('Détails techniques', { exact: true });
    assert.equal(await ficheBaie.getByText('Disque de démonstration').isVisible(), false);
    await technique.click();
    assert.equal(await ficheBaie.getByText('Disque de démonstration').isVisible(), true);
    await page.keyboard.press('Escape');
    await ficheBaie.waitFor({ state: 'hidden' });
    await dialogue.locator('button.synology-baie[aria-label="Baie 1"][aria-expanded="false"]').waitFor();
    assert.equal(await baie.evaluate((n) => n === document.activeElement), true);
    assert.equal(await baie.getAttribute('aria-expanded'), 'false');
    // Signature : l'Aperçu s'ouvre sur l'état des disques, une baie par tiroir, dans l'ordre physique.
    assert.equal(await dialogue.locator('.synology-grille > .synology-section').first().getAttribute('class'), 'synology-section synology-facade');
    assert.equal(await dialogue.locator('.synology-facade-etat').textContent(), 'Tous les disques sont normaux');
    // Les huit baies du DS1813+ s'affichent toujours ensemble, avec état et température.
    assert.deepEqual(await dialogue.locator('.synology-tiroir strong').allTextContents(), Array.from({ length: 8 }, (_, i) => `Baie ${i + 1}`));
    assert.equal(await dialogue.locator('.synology-facade .synology-pages').count(), 0, 'façade non paginée pour huit baies');
    assert.equal(await dialogue.locator('.synology-tiroir').first().textContent(), 'Baie 1Normal35 °C');
    assert.equal(await dialogue.locator('.synology-chassis').evaluate((n) => n.scrollWidth <= n.clientWidth + 1), true, `baies sans débordement à ${width} × ${height}`);
    assert.equal(await dialogue.locator('.synology-tiroir').evaluateAll((tiroirs) => tiroirs.every((t) => t.scrollWidth <= t.clientWidth + 1)), true, `chaque tiroir garde son texte à ${width} × ${height}`);
    // Rangées équilibrées : huit baies tiennent sur une ligne ou forment deux rangées de quatre.
    assert.equal(await dialogue.locator('.synology-chassis').evaluate((n) => {
      const lignes = {}; for (const t of n.children) { const y = Math.round(t.getBoundingClientRect().top); lignes[y] = (lignes[y] ?? 0) + 1; }
      return Object.values(lignes).join('+'); }).then((r) => ['8', '4+4'].includes(r) ? 'équilibré' : r), 'équilibré', `rangées de baies à ${width} × ${height}`);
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
      const hauteur = await dialogue.locator('.synology-contenu').evaluate((contenu) => ({ scroll: contenu.scrollHeight, visible: contenu.clientHeight,
        defile: getComputedStyle(contenu).overflowY, large: contenu.scrollWidth <= contenu.clientWidth + 1 }));
      assert.equal(await dialogue.locator('.synology-contenu .synology-pages').count(), 0, `${nom} sans pagination à ${width} × ${height}`);
      assert.ok(hauteur.large, `${nom} sans débordement horizontal à ${width} × ${height}`);
      if (unEcran) assert.equal(hauteur.scroll <= hauteur.visible + 1, true,
        `${nom} tient sur un écran à ${width} × ${height} (${hauteur.scroll}/${hauteur.visible})`);
      else assert.ok(hauteur.scroll <= hauteur.visible + 1 || hauteur.defile === 'auto', `${nom} défile sur téléphone à ${width} × ${height}`);
      // Rien n'est tronqué : aucun texte coupé par une ellipse.
      assert.equal(await dialogue.locator('.synology-contenu').evaluate((c) => [...c.querySelectorAll('h2, h3, dt, dd, strong, span')]
        .filter((n) => getComputedStyle(n).textOverflow === 'ellipsis' && n.scrollWidth > n.clientWidth + 1).length), 0, `${nom} sans texte tronqué à ${width} × ${height}`);
      if (process.env.SYNOLOGY_CAPTURE_DIR) await page.screenshot({ path: join(process.env.SYNOLOGY_CAPTURE_DIR,
        `${width}x${height}-${colorScheme}-${nom.toLowerCase().replaceAll('é', 'e')}.png`), fullPage: true });
    };
    await dialogue.getByRole('tab', { name: 'Aperçu' }).focus();
    await page.keyboard.press(width <= 760 ? 'ArrowRight' : 'ArrowDown');
    assert.equal(await dialogue.getByRole('tab', { name: 'Système' }).getAttribute('aria-selected'), 'true');
    // Chaque onglet montre tout son contenu ensemble.
    const titres = () => dialogue.locator('.synology-contenu h2, .synology-contenu h3').allTextContents();
    await activerOnglet('Système');
    for (const t of ['Mesures du NAS', 'Système', 'Conseiller de sécurité', 'Mises à jour DSM']) assert.ok((await titres()).includes(t), `Système montre « ${t} »`);
    await dialogue.getByText('1 j 1 h', { exact: true }).waitFor();   // « En service » en durée, jamais en secondes (#817)
    await activerOnglet('Services');
    await dialogue.getByText('Sauvegarde').waitFor();
    await activerOnglet('Réseau');
    for (const n of ['bond0', 'eth0', 'eth1', 'eth2', 'eth3']) assert.ok((await titres()).includes('Réseau ' + n), `Réseau montre ${n}`);
    await dialogue.getByText('1,1 Mio/s', { exact: true }).waitFor();   // débits en unités lisibles

    await activerOnglet('Disques');
    assert.deepEqual(await dialogue.locator('.synology-disque h3').allTextContents(), Array.from({ length: 8 }, (_, i) => `Baie ${i + 1}`), 'les huit disques ensemble');
    assert.equal(await dialogue.locator('.synology-disque dd').first().textContent(), 'Normal', 'état du disque dans les mots de DSM');
    assert.equal(await dialogue.locator('.synology-disque dd').first().evaluate((n) => getComputedStyle(n).color),
      await dialogue.evaluate((d) => { const t = document.createElement('i'); t.style.color = getComputedStyle(d).getPropertyValue('--sy-ok'); d.append(t);
        const c = getComputedStyle(t).color; t.remove(); return c; }), 'état « Normal » en couleur de succès');
    assert.equal(await dialogue.locator('.synology-disque').filter({ hasText: '42 °C' }).count(), 1, 'température de chaque disque');
    await activerOnglet('Stockage');
    const resumeStockage = dialogue.locator('.synology-stockage-resume');
    assert.equal(await resumeStockage.locator('.synology-tiroir').count(), 8);
    assert.deepEqual(await resumeStockage.locator('.synology-capacite dt').allTextContents(), ['Utilisé', 'Disponible']);
    assert.deepEqual(await resumeStockage.locator('.synology-capacite dd').allTextContents(), ['1,4 Tio', '1,3 Tio']);
    if (unEcran) {
      const facadeStockage = await resumeStockage.locator('.synology-facade').boundingBox();
      const capaciteStockage = await resumeStockage.locator('.synology-capacite').boundingBox();
      assert.equal(Math.round(facadeStockage.y), Math.round(capaciteStockage.y), 'façade et capacité sur la même rangée');
    }
    assert.deepEqual(await dialogue.locator('.synology-volume h3').allTextContents(), ['Volume 1', 'Volume 2', 'Volume 3'], 'les trois volumes ensemble');
    const detailsVolume = dialogue.getByLabel('Détails de Volume 1');
    assert.ok((await detailsVolume.boundingBox()).height >= 43.5, 'cible de détail de volume ≥ 44 px');
    await detailsVolume.focus();
    await page.keyboard.press('Enter');
    await dialogue.getByText('SHR').waitFor();
    await page.keyboard.press('Enter');
    await page.goto(origine + '/?offline=1');
    await page.locator('.synology-erreur').waitFor();
    // L'échec propose sa reprise sur place, avec une cible tactile d'au moins 44 px.
    const reessayer = page.locator('.synology-erreur').getByRole('button', { name: 'Réessayer' });
    assert.ok((await reessayer.boundingBox()).height >= 44, 'Réessayer atteint 44 px');
    assert.equal(await page.locator('.synology-fenetre :is(.synology-fermer,.synology-action,[role=tab]:not([hidden]))').evaluateAll((noeuds) =>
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
    assert.equal(await rouge.locator('.synology-alerte').textContent(), 'Volume 1 · Presque plein : 92 %');   // #821
    await rouge.close();
  }
  // NAS de 32 baies (maximum renvoyé par DSM) : liste bornée, donc toutes les baies ensemble, en grille dense, sans pagination.
  for (const [largeur, hauteur] of [[1280, 800], [820, 1180], [1440, 900], [390, 844]]) {
    const grand = await navigateur.newPage({ viewport: { width: largeur, height: hauteur } });
    await grand.goto(origine + '/?vingtcinq=1');
    const fenetre = grand.locator('.synology-fenetre');
    await fenetre.locator('.synology-tiroir').first().waitFor();
    assert.equal(await fenetre.locator('.synology-facade-etat').textContent(), '1 disque en défaut');
    assert.equal(await fenetre.locator('.synology-facade .synology-pages').count(), 0, `façade sans pagination à ${largeur} × ${hauteur}`);
    assert.deepEqual(await fenetre.locator('.synology-tiroir strong').allTextContents(), Array.from({ length: 32 }, (_, i) => `Baie ${i + 1}`),
      `les 32 baies ensemble, dans l'ordre, à ${largeur} × ${hauteur}`);
    assert.equal(await fenetre.locator('.synology-tiroir[data-ton="erreur"] strong').textContent(), 'Baie 32');
    assert.equal(await fenetre.locator('.synology-tiroir').evaluateAll((t) => t.every((n) => n.scrollWidth <= n.clientWidth + 1)), true, `tiroirs entiers à ${largeur} × ${hauteur}`);
    if (largeur > 760) assert.equal(await fenetre.locator('.synology-contenu').evaluate((c) => c.scrollHeight <= c.clientHeight + 1), true,
      `Aperçu de 32 baies sans défilement à ${largeur} × ${hauteur}`);
    assert.equal(await valeursSurUneLigne(fenetre), true, `valeurs entières à ${largeur} × ${hauteur}`);
    await grand.close();
  }
  // Téléphone : un autre onglet s'ouvre en haut de son contenu ; une actualisation garde la position dans l'onglet courant.
  const tel = await navigateur.newPage({ viewport: { width: 390, height: 600 }, hasTouch: true });
  await tel.goto(origine);
  const fenetreTel = tel.locator('.synology-fenetre');
  await fenetreTel.locator('.synology-tiroir').first().waitFor();
  const contenuTel = fenetreTel.locator('.synology-contenu');
  await fenetreTel.getByRole('tab', { name: 'Disques' }).tap();
  await contenuTel.evaluate((c) => { c.scrollTop = c.scrollHeight; });
  assert.ok(await contenuTel.evaluate((c) => c.scrollTop) > 0, 'Disques défile sur téléphone');
  await fenetreTel.getByRole('tab', { name: 'Système' }).tap();
  assert.equal(await contenuTel.evaluate((c) => c.scrollTop), 0, 'Système s’ouvre en haut');
  await contenuTel.evaluate((c) => { c.scrollTop = 120; });
  const avant = await contenuTel.evaluate((c) => c.scrollTop);
  await fenetreTel.getByRole('button', { name: 'Actualiser' }).tap();
  await fenetreTel.getByText('Informations actualisées.').waitFor();
  assert.equal(await contenuTel.evaluate((c) => c.scrollTop), avant, 'une actualisation garde la position');
  await tel.close();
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
  assert.deepEqual(await dialogueSix.locator('.synology-disque h3').allTextContents(), Array.from({ length: 8 }, (_, i) => `Baie ${i + 1}`), 'les huit emplacements du châssis restent visibles');
  assert.equal(await dialogueSix.locator('.synology-disque').getByText('Disque non détecté', { exact: true }).count(), 2);
  await dialogueSix.getByRole('tab', { name: 'Aperçu' }).click();
  assert.equal(await dialogueSix.locator('.synology-tiroir').getByText('Disque non détecté', { exact: true }).count(), 2);
  await dialogueSix.getByRole('tab', { name: 'Disques' }).click();
  assert.equal(await dialogueSix.locator('.synology-contenu').evaluate((contenu) => contenu.scrollHeight <= contenu.clientHeight + 1), true,
    'six disques sans défilement à 1024 × 768');
  await sixDisques.close();
  console.log('Synology rendu privé : chaque onglet sur un écran (820 × 1180, 1440 × 900…), sans pagination, six et huit disques, 32 baies sans pagination, défilement remis en haut au changement d’onglet, clavier, tactile, thèmes clair/sombre et redirection DSM vérifiés.');
} finally {
  await navigateur.close();
  await new Promise((resolve) => serveur.close(resolve));
}
