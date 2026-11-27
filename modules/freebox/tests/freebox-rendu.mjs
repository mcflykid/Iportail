import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { access, readdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { trouverChromium } from '../../../outils/banc/chromium.mjs';

const executer = promisify(execFile);

const racine = new URL('../../../', import.meta.url);
const lire = (chemin) => readFileSync(new URL(chemin, racine));
async function trouverShellHeadless() {
  const dossiers = [join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')];
  const executables = ['chrome-headless-shell-mac-arm64/chrome-headless-shell', 'chrome-headless-shell-mac-x64/chrome-headless-shell',
    'chrome-headless-shell-linux64/chrome-headless-shell'];
  for (const dossier of dossiers) {
    const versions = (await readdir(dossier).catch(() => [])).filter((nom) => /^chromium_headless_shell-\d+$/.test(nom)).sort().reverse();
    for (const version of versions) for (const executable of executables) {
      const chemin = join(dossier, version, executable);
      if (await access(chemin, 1).then(() => true, () => false)) return chemin;
    }
  }
  return null;
}
const chrome = process.env.CHROMIUM_BIN || await trouverChromium() || await trouverShellHeadless();
assert.ok(chrome, 'Chromium est requis pour le rendu Freebox');
const resume = {
  demo: false, nom: 'Freebox Delta', mesures: [
    { libelle: 'État', valeur: 'En ligne' }, { libelle: 'Débit ↓', valeur: 2500000 }, { libelle: 'Débit ↑', valeur: 130000 },
  ], systeme: { modele: 'Freebox Delta', firmware: '4.9.2', duree: 90000 },
  fibre: { etat: 'Connectée' }, bornes: [{ numero: 1, bande: '5', total: 1,
    stations: [{ nom: '<img src=x onerror=alert(1)>', signal: -42, descendant: 520, montant: 110 }] }],
  ports: [{ numero: 1, lien: true, vitesse: 2500 }],
  appels: [{ type: 'Manqué', nom: 'A. B.', date: 1800000000 }],
};
const details = {
  appels: [{ type: 'Manqué', nom: 'Contact fictif', numero: '•••• 42', date: 1800000000 }],
  dhcp: { actif: true, debut: '192.0.2.10', fin: '192.0.2.200', baux: [{ ip: '192.0.2.42', fixe: true, restant: 1200 }] },
  redirections: [{ protocole: 'TCP', debut: 8080, fin: 8080, destination: '192.0.2.8', local: 80, active: true }],
  maison: { alarme: 'Désarmée', capteurs: [{ nom: 'Entrée', mesures: [{ libelle: 'Ouverture', valeur: false }] }] },
};
const reponses = {
  '/admin/api/prive/serveur/freebox': { ...resume, complements: { ports: resume.ports } },
  '/admin/api/prive/freebox/details': details,
  '/admin/api/prive/appareil/freebox': { nom: 'Freebox Delta', etat: 'En ligne' },
};
const fichiers = new Map([
  ['/app/modules/freebox/freebox.js', lire('modules/freebox/portail/freebox.js')],
  ['/app/modules/freebox/freebox.css', lire('modules/freebox/portail/freebox.css')],
]);
const scriptCommun = `
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue;
    if (key === 'classe') node.className = value;
    else if (key === 'texte') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  node.append(...children.flat().filter((child) => child != null && child !== false));
  return node;
}
export function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) if (value != null) node.setAttribute(key, String(value));
  node.append(...children.flat().filter(Boolean));
  return node;
}
export async function jsonGet(path) {
  const response = await fetch(path + (location.search.includes('offline') ? '?offline=1' : ''), { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}`;
const fenetres = `export function restaurerFenetre() { return false; } export function equiperFenetre() {}`;
const serveur = createServer((req, res) => {
  if (req.url === '/' || req.url.startsWith('/?')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    const url = new URL(req.url, 'http://localhost');
    return res.end(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Freebox module test</title><style>body{font-family:system-ui,sans-serif;margin:0}</style><body class="session-ouverte"><script type="module">
      const module = await import('/app/modules/freebox/freebox.js');
      const dialogue = await module.ouvrirFreebox();
      const erreurs = [];
      const verifie = (condition, nom) => { if (!condition) erreurs.push(nom); };
      await new Promise((resolve) => setTimeout(resolve, 100));
      verifie(Boolean(dialogue?.open), 'dialog ouvert');
      if (location.search.includes('offline')) {
        verifie(dialogue.querySelector('.freebox-statut').textContent.includes('indisponible'), 'erreur explicite');
      } else {
        verifie(dialogue.textContent.includes('Freebox Delta'), 'nom du matériel');
        verifie(dialogue.textContent.includes('Connectée'), 'fibre');
        const couleurClaire = getComputedStyle(dialogue).backgroundColor;
        const wiFi = [...dialogue.querySelectorAll('[role=tab]')].find((bouton) => bouton.textContent === 'Wi-Fi');
        wiFi.focus();
        wiFi.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        verifie(dialogue.querySelector('[role=tab][aria-selected=true]').textContent === 'Appels', 'onglets clavier');
        verifie([...dialogue.querySelectorAll('[role=tab]')].every((bouton) => parseFloat(getComputedStyle(bouton).minHeight) >= 44), 'cibles tactiles');
        for (const [onglet, attendu] of [['Wi-Fi', 'Borne 1'], ['Appels', 'Contact fictif'], ['DHCP', '192.0.2.42'], ['Redirections', '192.0.2.8:80'], ['Maison', 'Désarmée']]) {
          dialogue.querySelectorAll('[role=tab]').forEach((bouton) => { if (bouton.textContent === onglet) bouton.click(); });
          verifie(dialogue.querySelector('[role=tabpanel]').textContent.includes(attendu), 'onglet ' + onglet);
        }
        verifie(!dialogue.querySelector('img'), 'texte distant traité comme texte');
        verifie(document.documentElement.scrollWidth <= innerWidth, 'pas de débordement horizontal');
        dialogue.querySelectorAll('[role=tab]').forEach((bouton) => { if (bouton.textContent === 'Aperçu') bouton.click(); });
        document.body.classList.add('sombre');
        verifie(getComputedStyle(dialogue).backgroundColor !== couleurClaire, 'thème sombre distinct');
      }
      document.activeElement.blur();
      document.querySelector('#resultat').textContent = erreurs.length ? JSON.stringify(erreurs) : 'OK';
    </script><output id="resultat">En attente</output></body></html>`);
  }
  if (req.url.startsWith('/admin/api/prive/')) {
    const url = new URL(req.url, 'http://localhost');
    const body = reponses[url.pathname];
    if (url.searchParams.has('offline')) {
      res.writeHead(503, { 'content-type': 'application/json' }); return res.end('{}');
    }
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(body ?? {}));
  }
  if (req.url === '/app/fenetres.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(fenetres);
  }
  if (req.url === '/app/dom.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(scriptCommun);
  }
  const fichier = fichiers.get(req.url.split('?')[0]);
  if (fichier) {
    res.writeHead(200, { 'content-type': req.url.endsWith('.css') ? 'text/css' : 'text/javascript' }); return res.end(fichier);
  }
  res.writeHead(404); res.end();
});

await new Promise((resolve) => serveur.listen(0, '127.0.0.1', resolve));
try {
  const adresse = `http://127.0.0.1:${serveur.address().port}/`;
  for (const [largeur, hauteur] of [[1280, 800], [768, 1024], [430, 932]]) {
    let rendu;
    try {
      const capture = process.env.FREEBOX_CAPTURE && largeur === 1280 ? [`--screenshot=${process.env.FREEBOX_CAPTURE}`] : [];
      ({ stdout: rendu } = await executer(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-breakpad', '--disable-crash-reporter', '--disable-background-networking', '--disable-dev-shm-usage',
        `--window-size=${largeur},${hauteur}`, '--virtual-time-budget=1500', ...capture, '--dump-dom', adresse],
      { encoding: 'utf8', timeout: 20_000, maxBuffer: 4 * 1024 * 1024 }));
    } catch (erreur) { throw new Error(`${erreur.message}\nDOM: ${erreur.stdout ?? ''}\nChrome: ${erreur.stderr ?? ''}`); }
    assert.match(rendu, /<output id="resultat">OK<\/output>/, `${largeur}×${hauteur}: ${rendu.match(/<output id="resultat">(.*?)<\/output>/s)?.[1]}`);
  }
  const { stdout: renduIndisponible } = await executer(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-breakpad', '--disable-crash-reporter', '--disable-background-networking', '--disable-dev-shm-usage',
    '--window-size=430,932', '--virtual-time-budget=1500', '--dump-dom', adresse + '?offline=1'],
  { encoding: 'utf8', timeout: 20_000, maxBuffer: 4 * 1024 * 1024 });
  assert.match(renduIndisponible, /<output id="resultat">OK<\/output>/,
    `erreur explicite: ${renduIndisponible.match(/<output id="resultat">(.*?)<\/output>/s)?.[1]}`);
  console.log('Freebox native · six onglets, texte non fiable, erreur, 1280×800, 768×1024, 430×932, clair/sombre simulé.');
} finally {
  await new Promise((resolve) => serveur.close(resolve));
}
