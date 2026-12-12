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
const css = await lire('../portail/synology.css');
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
const routeDsm = creerModule({ adresseDsm: 'https://nas.example.test:5001/' });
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
    return res.end(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Recette Synology</title><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/verre-reflets.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/app/apps-apparence.css"><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;margin:0}</style><body class="session-ouverte"><script>if(matchMedia('(prefers-color-scheme: dark)').matches)document.body.classList.add('sombre')</script><script type="module">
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
  // Porte du socle (/app/socle.js) : elle réexporte ici les seules doublures servies par cette recette.
  if (url.pathname === '/app/socle.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`export * from '/app/barre-app.js'; export * from '/app/dom.js'; export * from '/app/durees.js'; export * from '/app/fenetres.js'; export * from '/app/seuils.js'; export * from '/app/vues-machine.js'; export { creerPeriodesActivite } from '/app/periodes-activite.js';`);
  }
  if (url.pathname === '/app/fenetres.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`export function fermerFenetreReduite(){} export function restaurerFenetre(){return false} export function equiperFenetre(d,barre){barre.classList.add("barre-fenetre")}`);
  }
  if (url.pathname === '/app/dom.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`export function el(tag,attrs={},...children){const n=document.createElement(tag);for(const [k,v] of Object.entries(attrs)){if(v===false||v==null)continue;if(k==='classe')n.className=v;else if(k==='texte')n.textContent=v;else if(k.startsWith('on'))n.addEventListener(k.slice(2),v);else n.setAttribute(k,v===true?'':String(v))}n.append(...children.flat().filter(x=>x!=null&&x!==false));return n} export function svg(tag,attrs={},...children){const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))if(v!=null&&v!==false)n.setAttribute(k,String(v));n.append(...children.flat().filter(Boolean));return n} export async function jsonGet(path){const r=await fetch(path);if(!r.ok)throw Error('HTTP '+r.status);return r.json()}`);
  }
  if (url.pathname === '/app/modules/synology/synology.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(js);
  }
  if (url.pathname === '/app/modules/synology/synology-facade.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(facade);
  }
  if (url.pathname === '/app/modules/synology/synology.css') {
    res.writeHead(200, { 'content-type': 'text/css' }); return res.end(css);
  }
  const commun = /^\/app\/([a-z-]+\.(js|css))$/.exec(url.pathname);
  if (commun) {
    const contenu = await readFile(new URL('../../../web/public/' + commun[1], import.meta.url)).catch(() => null);
    if (contenu) { res.writeHead(200, { 'content-type': commun[2] === 'js' ? 'text/javascript' : 'text/css' }); return res.end(contenu); }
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
const capturer = async (page, nom) => {
  if (process.env.SYNOLOGY_CAPTURE_DIR) await page.screenshot({ path: join(process.env.SYNOLOGY_CAPTURE_DIR, nom + '.png') });
};
// Tout tient sur un écran, sans débordement latéral ni commande masquée par la capsule d'onglets.
const mesurer = (dialogue) => dialogue.locator('.vm-corps').evaluate((c) => {
  const nav = c.closest('dialog').querySelector('.vm-onglets').getBoundingClientRect();
  const fin = c.querySelector('.vm-zone').getBoundingClientRect().bottom;
  return { large: c.scrollWidth <= c.clientWidth + 1, hauteur: `${c.scrollHeight}/${c.clientHeight}`, tient: c.scrollHeight <= c.clientHeight + 1,
    degage: nav.top < c.getBoundingClientRect().top || fin <= nav.top + 1,
    coupes: [...c.querySelectorAll('h2, dt, dd, strong, span, small')].filter((n) => getComputedStyle(n).textOverflow === 'ellipsis' && n.scrollWidth > n.clientWidth + 1).length };
});
const RUBRIQUES = ['Aperçu', 'Activité', 'Stockage', 'Système'];
try {
  for (const [width, height, colorScheme] of [[820, 1180, 'light'], [820, 1180, 'dark'], [1024, 768, 'light'], [1024, 768, 'dark'],
    [1440, 900, 'light'], [1440, 900, 'dark'], [1280, 720, 'light'], [1920, 1080, 'dark'], [430, 932, 'light'], [430, 932, 'dark'], [320, 700, 'light']]) {
    const tactile = width < 600;
    const page = await navigateur.newPage({ viewport: { width, height }, colorScheme, hasTouch: tactile });
    const activer = (cible) => tactile ? cible.tap() : cible.click();
    const format = `${width} × ${height} ${colorScheme}`;
    await page.goto(origine);
    const dialogue = page.locator('.synology-fenetre');
    await dialogue.getByRole('tab', { name: 'Aperçu' }).waitFor();
    assert.equal(await dialogue.getByRole('region', { name: 'État général' }).count(), 0, 'aucun bandeau lorsque la baie répond normalement');
    assert.equal(await dialogue.locator('h1').textContent(), 'NAS de recette');
    assert.equal(await dialogue.locator('.vm-onglets.verre-reflet, .synology-action.verre-reflet').count(), 3, 'reflet sur les onglets et les boutons');
    assert.equal(await dialogue.locator('a.synology-dsm').evaluate((n) => getComputedStyle(n).borderRadius), '50%', 'bouton rond');
    // Cartes opaques : jamais de flou d'arrière-plan (WebKit viderait la colonne qui défile).
    assert.deepEqual(await dialogue.locator('.vm-corps .verre-reflet').evaluateAll((n) => [n.length > 3, ...new Set(n.map((c) => {
      const s = getComputedStyle(c); return s.backdropFilter || s.webkitBackdropFilter; }))]), [true, 'none']);
    assert.deepEqual(await dialogue.getByRole('tab').allTextContents(), RUBRIQUES);
    assert.equal(await dialogue.getByText('Sauvegarde', { exact: true }).count(), 1, 'les services du NAS sont dans l’Aperçu');
    for (const nom of RUBRIQUES) {
      const onglet = dialogue.getByRole('tab', { name: nom });
      await activer(onglet);
      assert.equal(await onglet.getAttribute('aria-selected'), 'true');
      if (nom === 'Activité') {
        const ecarts = await dialogue.locator('.vm-periodes button').evaluateAll((boutons) => boutons.map((bouton) => {
          const cadre = bouton.getBoundingClientRect();
          const plage = document.createRange();
          plage.selectNodeContents(bouton);
          const texte = plage.getBoundingClientRect();
          return Math.max(Math.abs(texte.left + texte.right - cadre.left - cadre.right),
            Math.abs(texte.top + texte.bottom - cadre.top - cadre.bottom)) / 2;
        }));
        assert.equal(ecarts.length, 3);
        assert.ok(ecarts.every((ecart) => ecart <= 1), `centrage des périodes à ${format} : ${ecarts}`);
      }
      const m = await mesurer(dialogue);
      await capturer(page, `${width}x${height}-${colorScheme}-${nom.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()}`);
      assert.ok(m.large, `${nom} sans débordement horizontal à ${format}`);
      assert.equal(m.coupes, 0, `${nom} sans texte tronqué à ${format}`);
      // Tablette et bureau : chaque onglet tient sur un écran (demande du propriétaire) ; le téléphone peut défiler.
      if (!tactile) assert.ok(m.tient && m.degage, `${nom} tient sur un écran à ${format} (${m.hauteur}, dégagé : ${m.degage})`);
    }
    assert.equal(await dialogue.locator('.vm-onglets button, .synology-action, .synology-fermer:visible').evaluateAll((noeuds) =>
      noeuds.every((n) => !n.offsetParent && getComputedStyle(n).display === 'none' || (n.getBoundingClientRect().width >= 43.5 && n.getBoundingClientRect().height >= 43.5))), true,
      `commandes ≥ 44 px à ${format}`);
    // Flèches du clavier entre les onglets.
    await dialogue.getByRole('tab', { name: 'Aperçu' }).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    assert.equal(await dialogue.getByRole('tab', { name: 'Activité' }).getAttribute('aria-selected'), 'true');
    await dialogue.getByText('1,1 Mio/s', { exact: true }).first().waitFor();   // débits en unités lisibles
    for (const n of ['bond0', 'eth0', 'eth1', 'eth2', 'eth3']) assert.equal(await dialogue.locator('.vm-ligne dt').getByText(n, { exact: true }).count(), 1);
    await page.keyboard.press('End');
    await dialogue.getByText('1 j 1 h', { exact: true }).waitFor();   // « En service » en durée, jamais en secondes (#817)
    for (const t of ['Mesures du NAS', 'Système', 'Conseiller de sécurité', 'Mises à jour DSM']) {
      assert.ok((await dialogue.locator('.vm-corps h2').allTextContents()).includes(t), `Système montre « ${t} »`);
    }
    await activer(dialogue.getByRole('tab', { name: 'Stockage' }));
    // Les huit baies ensemble, dans l'ordre physique, avec état et température.
    assert.deepEqual(await dialogue.locator('.vm-disque strong').allTextContents(), Array.from({ length: 8 }, (_, i) => `Baie ${i + 1}`));
    assert.equal(await dialogue.locator('.vm-disque').first().textContent(), 'Baie 1Normal35 °C');
    assert.equal(await dialogue.locator('.vm-disque').evaluateAll((t) => t.every((n) => n.scrollWidth <= n.clientWidth + 1)), true, `baies entières à ${format}`);
    const baie = dialogue.locator('.vm-disque').first();
    const fiche = page.getByRole('dialog', { name: 'Baie 1' });
    // Fiche : à la souris ou au doigt, un appui dans sa marge la garde, un appui à côté la ferme, le focus revient.
    await activer(baie);
    await fiche.waitFor();
    for (const valeur of ['35 °C', 'Volume 1', 'Vérification terminée', 'avant-hier', 'Disque de démonstration']) {
      assert.equal(await fiche.getByText(valeur, { exact: true }).count(), 1);
    }
    await capturer(page, `${width}x${height}-${colorScheme}-fiche`);
    const cadre = await fiche.boundingBox();
    await page.mouse.click(cadre.x + 6, cadre.y + cadre.height / 2);
    assert.equal(await fiche.isVisible(), true, 'un appui dans la marge garde la fiche');
    await page.mouse.click(cadre.x + cadre.width / 2, Math.max(2, cadre.y - 20));
    await fiche.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.dataset.cle === 'Baie 1');
    await page.keyboard.press('Enter');
    await fiche.waitFor();
    await page.keyboard.press('Escape');
    await fiche.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.dataset.cle === 'Baie 1');
    assert.equal(await dialogue.isVisible(), true, 'Échap ne ferme que la fiche');
    const volumeUn = dialogue.locator('button.vm-volume').first();
    assert.ok((await volumeUn.boundingBox()).height >= 43.5, 'cible de volume ≥ 44 px');
    await activer(volumeUn);
    const ficheVolume = page.getByRole('dialog', { name: 'Volume 1' });
    await ficheVolume.getByText('SHR', { exact: true }).waitFor();
    await ficheVolume.getByRole('button', { name: 'Fermer la fiche' }).click();
    await ficheVolume.waitFor({ state: 'hidden' });
    const lien = dialogue.getByRole('link', { name: 'Ouvrir DSM dans un nouvel onglet' });
    assert.equal(await lien.getAttribute('target'), '_blank');
    assert.equal(await lien.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(await lien.getAttribute('href'), '/admin/api/prive/synology/dsm');
    const lecturesAvant = lecturesSynology;
    await activer(dialogue.getByRole('button', { name: 'Actualiser Synology' }));
    await dialogue.getByText('Informations actualisées.').waitFor({ state: 'attached' });
    assert.ok(lecturesSynology > lecturesAvant, 'Actualiser relit les données du NAS');
    // Échec : reprise sur place, focus conservé, puis rendu à l'onglet actif.
    await page.goto(origine + '/?offline=1');
    const reessayer = page.locator('.synology-erreur').getByRole('button', { name: 'Réessayer' });
    await reessayer.waitFor();
    assert.ok((await reessayer.boundingBox()).height >= 44, 'Réessayer atteint 44 px');
    await reessayer.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.textContent === 'Réessayer');
    await fetch(origine + '/__panne?etat=200');
    await page.keyboard.press('Enter');
    await dialogue.getByRole('tab', { name: 'Aperçu' }).waitFor();
    assert.equal(await dialogue.getByRole('region', { name: 'État général' }).count(), 0, 'aucun bandeau lorsque la baie répond normalement');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role') + ':' + document.activeElement?.textContent), 'tab:Aperçu');
    const demandeDsm = page.context().waitForEvent('request', (requete) => requete.url().includes('/admin/api/prive/synology/dsm'));
    await page.context().route('https://nas.example.test/**', (route) => route.abort());
    const popupPromise = page.waitForEvent('popup');
    await activer(page.locator('.synology-fenetre a.synology-dsm'));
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
    await page.keyboard.press('Escape');
    await dialogue.waitFor({ state: 'detached' });
    await page.close();
  }
  const interdit = await navigateur.newPage({ viewport: { width: 430, height: 932 } });
  await interdit.goto(origine + '/?locked=1');
  assert.equal(await interdit.locator('.synology-fenetre').count(), 0, 'aucune fenêtre privée sans autorisation');
  await interdit.close();
  // Régression : un RAID « Critique » ne se présente jamais en bon état (clair et sombre).
  for (const schema of ['light', 'dark']) {
    const rouge = await navigateur.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: schema });
    await rouge.goto(origine + '/?critique=1');
    await rouge.getByRole('heading', { name: 'Erreur', exact: true }).waitFor();
    assert.equal(await rouge.getByRole('region', { name: 'État général' }).count(), 1);
    assert.equal(await rouge.locator('.vm-etat').getAttribute('data-ton'), 'erreur');
    for (const cause of ['Protection des données à vérifier', 'Volume 1 · Presque plein : 92 %']) await rouge.getByRole('button', { name: cause }).waitFor();   // #821
    await capturer(rouge, `critique-${schema}`);
    await rouge.getByRole('button', { name: 'Protection des données à vérifier' }).click();
    assert.equal(await rouge.getByRole('tab', { name: 'Stockage' }).getAttribute('aria-selected'), 'true');
    assert.equal(await rouge.locator('.vm-point', { hasText: 'Critique' }).getAttribute('data-ton'), 'erreur');
    await rouge.close();
  }
  // NAS de 32 baies (maximum renvoyé par DSM) : toutes ensemble, sans pagination ; six disques : huit emplacements.
  for (const [largeur, hauteur] of [[1280, 800], [820, 1180], [1024, 768], [390, 844]]) {
    for (const requete of ['vingtcinq', 'six']) {
      const grand = await navigateur.newPage({ viewport: { width: largeur, height: hauteur } });
      await grand.goto(`${origine}/?${requete}=1`);
      const fenetre = grand.locator('.synology-fenetre');
      await fenetre.getByRole('tab', { name: 'Stockage' }).click();
      const total = requete === 'six' ? 8 : 32;
      assert.deepEqual(await fenetre.locator('.vm-disque strong').allTextContents(), Array.from({ length: total }, (_, i) => `Baie ${i + 1}`),
        `les ${total} baies dans l'ordre à ${largeur} × ${hauteur}`);
      if (requete === 'six') assert.equal(await fenetre.locator('.vm-disque').getByText('Disque non détecté', { exact: true }).count(), 2);
      else assert.equal(await fenetre.locator('.vm-disque[data-ton="erreur"] strong').textContent(), 'Baie 32');
      const m = await mesurer(fenetre);
      await capturer(grand, `${largeur}x${hauteur}-${requete}`);
      assert.ok(m.large, `sans débordement à ${largeur} × ${hauteur}`);
      if (largeur > 760) assert.ok(m.tient, `${total} baies sans défilement à ${largeur} × ${hauteur} (${m.hauteur})`);
      await grand.close();
    }
  }
  // Téléphone : un autre onglet s'ouvre en haut ; une actualisation garde la position dans l'onglet courant.
  const tel = await navigateur.newPage({ viewport: { width: 390, height: 600 }, hasTouch: true });
  await tel.goto(origine);
  const fenetreTel = tel.locator('.synology-fenetre');
  const contenuTel = fenetreTel.locator('.vm-corps');
  await fenetreTel.getByRole('tab', { name: 'Système' }).tap();
  await contenuTel.evaluate((c) => { c.scrollTop = 120; });
  const avant = await contenuTel.evaluate((c) => c.scrollTop);
  assert.ok(avant > 0, 'Système défile sur téléphone');
  await fenetreTel.getByRole('button', { name: 'Actualiser Synology' }).tap();
  await fenetreTel.getByText('Informations actualisées.').waitFor({ state: 'attached' });
  assert.equal(await contenuTel.evaluate((c) => c.scrollTop), avant, 'une actualisation garde la position');
  await fenetreTel.getByRole('tab', { name: 'Activité' }).tap();
  assert.equal(await contenuTel.evaluate((c) => c.scrollTop), 0, 'Activité s’ouvre en haut');
  await tel.close();
  // Thème clair avec icônes sombres : ce style ne vise que l'accueil, la fenêtre garde le bleu DSM clair.
  const iconesSombres = await navigateur.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
  await iconesSombres.addInitScript(() => document.addEventListener('DOMContentLoaded', () => document.body.dataset.icones = 'sombre'));
  await iconesSombres.goto(origine);
  await iconesSombres.getByRole('tab', { name: 'Aperçu' }).waitFor();
  assert.equal(await iconesSombres.getByRole('region', { name: 'État général' }).count(), 0);
  assert.equal(await iconesSombres.locator('a.synology-dsm').evaluate((a) => getComputedStyle(a).color), 'rgb(10, 102, 183)', 'bleu DSM clair sur fenêtre claire');
  await iconesSombres.close();
  console.log('Synology rendu privé : quatre onglets sur un écran (tablette et bureau), baies jusqu’à 32, fiches, clavier, tactile, erreur et reprise, clair/sombre et redirection DSM vérifiés.');
} finally {
  await navigateur.close();
  await new Promise((resolve) => serveur.close(resolve));
}
