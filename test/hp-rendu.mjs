// Rendu HP hors réseau : les deux routes reçoivent uniquement des réponses locales fictives.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { trouverChromium } from '../outils/banc/chromium.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('HP', { playwright: true });

const { chromium } = PLAYWRIGHT;
const racine = new URL('../distribution/hp/portail/', import.meta.url);
const js = await readFile(new URL('hp.js', racine), 'utf8');
const css = await readFile(new URL('hp.css', racine), 'utf8');
const donnees = { valeurs: [{ libelle: 'Modèle', valeur: 'Laser Quartz 42' }, { libelle: 'État', valeur: 'Prête' }, { libelle: 'Encre N.', valeur: 87 },
  { libelle: 'Encre coul', valeur: 52 }, { libelle: 'Connexion', valeur: 'En ligne' },
  { libelle: 'Impressions', valeur: 142 }, { libelle: 'Bac', valeur: 'Papier chargé' }], demo: false };
let horsLigne = false;
const serveur = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:");
  if (url.pathname === '/') {
    horsLigne = url.searchParams.has('hors-ligne');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Essai HP</title><body class="session-ouverte"><script src="/recette.js" type="module"></script></body></html>`);
  }
  if (url.pathname === '/recette.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`import { ouvrirHP } from '/app/modules/hp/hp.js'; window.hp = await ouvrirHP({ autorise: () => !location.search.includes('verrouille') });`);
  }
  if (url.pathname === '/app/modules/hp/hp.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(js); }
  if (url.pathname === '/app/modules/hp/hp.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end(css); }
  if (url.pathname === '/app/fenetres.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end('export function restaurerFenetre(){return false} export function equiperFenetre(){}');
  }
  if (url.pathname === '/app/dom.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`export function el(tag,a={},...c){const n=document.createElement(tag);for(const[k,v]of Object.entries(a)){if(v==null||v===false)continue;if(k==='classe')n.className=v;else if(k==='texte')n.textContent=v;else if(k.startsWith('on'))n.addEventListener(k.slice(2),v);else n.setAttribute(k,v===true?'':String(v))}n.append(...c.flat().filter(x=>x!=null&&x!==false));return n}export function svg(tag,a={},...c){const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const[k,v]of Object.entries(a))n.setAttribute(k,String(v));n.append(...c);return n}export async function jsonGet(p,{signal}={}){const r=await fetch(p,{signal});if(!r.ok)throw Error('HTTP '+r.status);return r.json()}`);
  }
  if (url.pathname === '/admin/api/prive/service/imprimante') {
    if (horsLigne) { res.writeHead(503); return res.end('{}'); }
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(donnees));
  }
  if (url.pathname === '/admin/api/prive/appareil/hp') {
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ etat: horsLigne ? 'hors-ligne' : 'ok', ms: 4 }));
  }
  res.writeHead(404); return res.end();
});
await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
const origine = `http://127.0.0.1:${serveur.address().port}`;
const navigateur = await chromium.launch({ headless: true, executablePath: await trouverChromium() });
try {
  for (const [width, height, theme] of [[1280, 800, 'light'], [1280, 800, 'dark'], [768, 1024, 'light'], [390, 844, 'light'], [320, 568, 'dark']]) {
    const page = await navigateur.newPage({ viewport: { width, height }, colorScheme: theme, hasTouch: width < 600 });
    await page.goto(origine);
    const dialogue = page.locator('.hp-fenetre');
    await dialogue.waitFor({ state: 'visible' });
    await page.getByText('87 %', { exact: true }).waitFor();
    assert.equal(await dialogue.getByRole('heading', { level: 1 }).textContent(), 'Laser Quartz 42');
    const dashboard = dialogue.getByRole('link', { name: 'Ouvrir le tableau de bord' });
    assert.equal(await dashboard.getAttribute('target'), '_blank');
    assert.equal(await dashboard.getAttribute('href'), '/admin/api/prive/hp/dashboard');
    assert.match(await dashboard.getAttribute('rel'), /noopener/);
    assert.equal(await dialogue.locator('progress').count(), 2, 'les deux jauges natives présentent les niveaux connus');
    assert.equal(await dialogue.locator('[style]').count(), 0, 'aucun style inline ne contourne la CSP');
    assert.equal(await dialogue.locator('.hp-contenu').evaluate((e) => e.scrollHeight <= e.clientHeight + 1), true,
      `l’écran tient sans défilement à ${width} × ${height}`);
    assert.equal(await dialogue.evaluate((e) => e.getBoundingClientRect().right <= innerWidth + 1 && e.getBoundingClientRect().bottom <= innerHeight + 1), true,
      `la fenêtre tient dans le viewport à ${width} × ${height}`);
    await page.route('**/admin/api/prive/appareil/hp', (route) => route.fulfill({ status: 503, json: {} }));
    const mesure = page.waitForResponse((reponse) => reponse.url().endsWith('/admin/api/prive/service/imprimante'));
    await dialogue.getByRole('button', { name: 'Actualiser l’état de l’imprimante' }).click();
    assert.equal((await mesure).status(), 200);
    await page.waitForFunction(() => document.querySelector('.hp-statut')?.textContent !== 'Actualisation…');
    assert.equal(await dialogue.locator('.hp-statut').textContent(), '');
    assert.deepEqual(await dialogue.locator('progress').evaluateAll((jauges) => jauges.map((jauge) => jauge.value)), [87, 52]);
    await page.close();
  }
  const hors = await navigateur.newPage({ viewport: { width: 390, height: 844 } });
  await hors.goto(origine + '?hors-ligne');
  const dialogue = hors.locator('.hp-fenetre');
  await dialogue.waitFor({ state: 'visible' });
  await hors.getByText('Lecture momentanément indisponible', { exact: true }).waitFor();
  assert.equal(await dialogue.locator('progress').count(), 0, 'une panne ne fabrique pas un niveau nul');
  assert.deepEqual(await dialogue.locator('.hp-encre-entete strong').allTextContents(), ['—', '—'], 'les deux niveaux restent inconnus');
  await hors.close();

  const verrouille = await navigateur.newPage();
  await verrouille.goto(origine + '?verrouille');
  assert.equal(await verrouille.locator('.hp-fenetre').count(), 0, 'aucune fenêtre HP sans autorisation de session');
  await verrouille.close();
} finally {
  await navigateur.close();
  await new Promise((ok) => serveur.close(ok));
}
