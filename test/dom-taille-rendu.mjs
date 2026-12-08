// Taille du DOM : compte les éléments et la profondeur maximale de chaque écran (accueil, apps, Réglages)
// avec les données de démonstration, et échoue si un écran dépasse son plafond de test/dom-plafonds.json.
// PLAYWRIGHT_MODULE=<chemin du module> node test/dom-taille-rendu.mjs
// DOM_ECRIRE_PLAFONDS=1 réécrit le fichier de plafonds (mesure + 10 %) ; à n'employer qu'après une réduction voulue.
// Un écran sans plafond est refusé : l'ajouter au fichier, sinon il échapperait au garde-fou.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Taille du DOM', { playwright: true });
const FICHIER_PLAFONDS = new URL('./dom-plafonds.json', import.meta.url);
const MARGE = 1.1;
const donnees = await mkdtemp(join(tmpdir(), 'iportail-dom-'));
const app = creerApplication({ dossierDonnees: donnees, role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
const origine = 'http://127.0.0.1:' + app.admin.address().port;
const session = app.auth.creerSession();
const mesures = {};

const mesurer = () => {
  let profondeur = 0;
  for (const n of document.querySelectorAll('*')) {
    let d = 0;
    for (let p = n; p; p = p.parentElement) d++;
    if (d > profondeur) profondeur = d;
  }
  return { elements: document.querySelectorAll('*').length, profondeur };
};

const nav = await playwright.chromium.launch({ executablePath: process.env.CHROMIUM_BIN || undefined });
try {
  const ctx = await nav.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await ctx.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine }]);
  await ctx.addInitScript(() => localStorage.setItem('nexus-ouverture-apps', 'plein-ecran'));
  const p = await ctx.newPage();
  p.setDefaultTimeout(10_000);
  await p.route('**/*', (r) => (r.request().url().startsWith(origine) ? r.continue() : r.abort()));
  await p.addLocatorHandler(p.locator('dialog.nouveautes-feuille[open]'), (f) => f.getByRole('button', { name: 'J’ai vu' }).click());
  const accueil = async () => {
    await p.goto(origine + '/');
    await p.waitForFunction(() => document.body.classList.contains('pret'));
    await p.waitForTimeout(1200);
  };
  await accueil();
  mesures.accueil = await p.evaluate(mesurer);
  const apps = await p.evaluate(() => [...new Set([...document.querySelectorAll('.app[data-systeme]')].map((n) => n.dataset.systeme))].sort());
  for (const id of ['reglages', ...apps]) {
    await accueil();
    const ouvert = await p.evaluate((id) => {
      const n = id === 'reglages' ? document.querySelector('[data-dock="reglages"], [data-systeme="reglages"]')
        : document.querySelector(`.app[data-systeme="${id}"]`);
      if (!n) return false;
      n.scrollIntoView({ block: 'center', inline: 'center' });
      n.click();
      return true;
    }, id);
    assert.ok(ouvert, `l'écran « ${id} » ne s'ouvre pas : il échapperait au garde-fou`);
    await p.waitForTimeout(1500);
    mesures[id === 'reglages' ? 'reglages' : 'app:' + id] = await p.evaluate(mesurer);
  }
} finally {
  try {
    await nav.close();
    await app.arreterModules?.();
  } finally {
    try { await new Promise((ok) => app.admin.close(ok)); } finally {
      await rm(donnees, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
}

const ecrire = process.env.DOM_ECRIRE_PLAFONDS === '1';
const plafonds = ecrire ? {} : JSON.parse(await readFile(FICHIER_PLAFONDS, 'utf8'));
console.log('écran'.padEnd(26) + 'éléments'.padStart(10) + 'profondeur'.padStart(12) + 'plafond'.padStart(10) + 'plafond prof.'.padStart(15));
const depassements = [];
for (const [nom, m] of Object.entries(mesures)) {
  const cible = ecrire
    ? (plafonds[nom] = { elements: Math.ceil(m.elements * MARGE), profondeur: Math.ceil(m.profondeur * MARGE) })
    : plafonds[nom];
  console.log(nom.padEnd(26) + String(m.elements).padStart(10) + String(m.profondeur).padStart(12)
    + String(cible?.elements ?? '—').padStart(10) + String(cible?.profondeur ?? '—').padStart(15));
  if (!cible) depassements.push(`${nom} : aucun plafond enregistré`);
  else {
    if (m.elements > cible.elements) depassements.push(`${nom} : ${m.elements} éléments > plafond ${cible.elements}`);
    if (m.profondeur > cible.profondeur) depassements.push(`${nom} : profondeur ${m.profondeur} > plafond ${cible.profondeur}`);
  }
}
if (ecrire) {
  await writeFile(FICHIER_PLAFONDS, JSON.stringify(plafonds, null, 2) + '\n');
  console.log('Plafonds réécrits : ' + fileName(FICHIER_PLAFONDS));
} else assert.deepEqual(depassements, [], 'DOM trop gros :\n' + depassements.join('\n'));
function fileName(u) { return u.pathname.split('/').pop(); }
