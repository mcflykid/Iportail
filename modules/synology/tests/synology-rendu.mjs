// Recette navigateur autonome du module : toutes les réponses sont des fixtures locales.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { creerModule } from '../module.mjs';

if (!process.env.PLAYWRIGHT_MODULE) {
  console.log('Recette Synology ignorée : PLAYWRIGHT_MODULE doit désigner une installation Playwright existante.');
  process.exit(0);
}
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
const lire = (chemin) => readFile(new URL(chemin, import.meta.url), 'utf8');
const js = await lire('../portail/synology.js');
const css = await lire('../portail/synology.css');
const donnees = {
  demo: true,
  nom: 'Synology DS1813+',
  mesures: [{ libelle: 'Processeur', valeur: 24, unite: '%' }, { libelle: 'RAM', valeur: 61, unite: '%' },
    { libelle: 'Temp. NAS', valeur: 43, unite: '°C' }, { libelle: 'Démarrage', valeur: 1800000000000, unite: 'date' },
    { libelle: 'RAID', valeur: 'Normal' }],
  sections: [{ titre: 'Mises à jour DSM', mesures: [{ libelle: 'État', valeur: 'À jour' }] },
    { titre: 'Températures', mesures: [{ libelle: 'Processeur', valeur: 42, unite: '°C' }] }],
  volumes: [{ position: 1, etat: 'Normal', total: 1000000000000, utilise: 520000000000, libre: 480000000000 }],
  disquesDisponibles: true,
  disques: [{ position: 1, etat: 'ok', modele: 'Disque de démonstration', temperature: 35,
    smart: { etat: 'ok', heures: 1200, secteursRealloues: 0, vieRestante: 98 } }],
};
const routeDsm = creerModule({ env: { SYNOLOGY_DSM_URL: 'https://nas.example.test:5001/' } });
let indisponible = false;
const serveur = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/') {
    indisponible = url.searchParams.has('offline');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Recette Synology</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;margin:0}</style><body class="session-ouverte"><script>if(matchMedia('(prefers-color-scheme: dark)').matches)document.body.classList.add('sombre')</script><script type="module">
      const { ouvrirSynology } = await import('/app/modules/synology/synology.js');
      const dialogue = await ouvrirSynology({ autorise: () => !location.search.includes('locked') });
      window.synologyDialogue = dialogue;
    </script></body></html>`);
  }
  if (url.pathname === '/admin/api/prive/serveur/synology') {
    if (indisponible) { res.writeHead(503); return res.end('{}'); }
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(donnees));
  }
  if (url.pathname === '/admin/api/prive/synology/dsm') return routeDsm.servir(req, res, url);
  if (url.pathname === '/app/fenetres.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`export function restaurerFenetre(){return false} export function equiperFenetre(){}`);
  }
  if (url.pathname === '/app/dom.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`export function el(tag,attrs={},...children){const n=document.createElement(tag);for(const [k,v] of Object.entries(attrs)){if(v===false||v==null)continue;if(k==='classe')n.className=v;else if(k==='texte')n.textContent=v;else if(k.startsWith('on'))n.addEventListener(k.slice(2),v);else n.setAttribute(k,v===true?'':String(v))}n.append(...children.flat().filter(x=>x!=null&&x!==false));return n} export async function jsonGet(path){const r=await fetch(path);if(!r.ok)throw Error('HTTP '+r.status);return r.json()}`);
  }
  if (url.pathname === '/app/modules/synology/synology.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(js);
  }
  if (url.pathname === '/app/modules/synology/synology.css') {
    res.writeHead(200, { 'content-type': 'text/css' }); return res.end(css);
  }
  res.writeHead(404); return res.end();
});
await new Promise((resolve) => serveur.listen(0, '127.0.0.1', resolve));
const origine = `http://127.0.0.1:${serveur.address().port}`;
const navigateur = await chromium.launch({ headless: true });
if (process.env.SYNOLOGY_CAPTURE_DIR) await mkdir(process.env.SYNOLOGY_CAPTURE_DIR, { recursive: true });
try {
  for (const [width, height, colorScheme] of [[1280, 800, 'light'], [1280, 800, 'dark'],
    [430, 932, 'light'], [430, 932, 'dark'], [320, 700, 'light']]) {
    const page = await navigateur.newPage({ viewport: { width, height }, colorScheme, hasTouch: width < 600 });
    await page.goto(origine);
    const dialogue = page.locator('.synology-fenetre');
    await dialogue.waitFor({ state: 'visible' });
    await page.getByText('Disque de démonstration').waitFor();
    assert.equal(await dialogue.evaluate((dialogue) => dialogue.getBoundingClientRect().right <= innerWidth + 1), true, 'fenêtre dans les bords');
    assert.equal(await dialogue.locator('.synology-contenu').evaluate((contenu) => contenu.scrollWidth <= contenu.clientWidth + 1), true, 'pas de débordement horizontal');
    assert.equal(await dialogue.evaluate((dialogue) => {
      const titre = dialogue.querySelector('h1').getBoundingClientRect();
      return [...dialogue.querySelectorAll('.synology-fermer,.synology-action')].every((bouton) => {
        const rect = bouton.getBoundingClientRect();
        return rect.right <= titre.left || rect.left >= titre.right || rect.bottom <= titre.top || rect.top >= titre.bottom;
      });
    }), true, 'titre et commandes séparés');
    if (process.env.SYNOLOGY_CAPTURE_DIR) await page.screenshot({ path: join(process.env.SYNOLOGY_CAPTURE_DIR,
      `${width}x${height}-${colorScheme}.png`), fullPage: true });
    assert.equal(await dialogue.locator('h1').textContent(), 'Synology DS1813+');
    const lien = dialogue.getByRole('link', { name: 'Ouvrir DSM dans un nouvel onglet' });
    assert.equal(await lien.getAttribute('target'), '_blank');
    assert.equal(await lien.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(await lien.getAttribute('href'), '/admin/api/prive/synology/dsm');
    await dialogue.getByRole('tab', { name: 'Aperçu' }).focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await dialogue.getByRole('tab', { name: 'Stockage' }).getAttribute('aria-selected'), 'true');
    await page.keyboard.press('Enter');
    await dialogue.getByText('Volume 1').waitFor();
    await dialogue.getByText('Baie 1').waitFor();
    await dialogue.getByRole('tab', { name: 'Système' }).click();
    await dialogue.getByText('Mises à jour DSM').waitFor();
    await page.goto(origine + '/?offline=1');
    await page.locator('.synology-erreur').waitFor();
    const demandeDsm = page.context().waitForEvent('request', (requete) => requete.url().includes('/admin/api/prive/synology/dsm'));
    const popupPromise = page.waitForEvent('popup');
    if (width < 600) await page.locator('.synology-fenetre a.synology-dsm').tap();
    else await page.locator('.synology-fenetre a.synology-dsm').click();
    const popup = await popupPromise;
    const requeteDsm = await demandeDsm;
    assert.equal(new URL(requeteDsm.url()).origin, origine);
    await popup.close();
    await page.close();
  }
  const interdit = await navigateur.newPage({ viewport: { width: 430, height: 932 } });
  await interdit.goto(origine + '/?locked=1');
  assert.equal(await interdit.locator('.synology-fenetre').count(), 0, 'aucune fenêtre privée sans autorisation');
  await interdit.close();
  console.log('Synology rendu privé : résumé, stockage, système, erreur réseau, nouvel onglet, clavier et tactile vérifiés sur bureau/téléphone et thèmes clair/sombre.');
} finally {
  await navigateur.close();
  await new Promise((resolve) => serveur.close(resolve));
}
