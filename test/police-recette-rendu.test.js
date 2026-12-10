// Police commune des rendus de test (#885) : Inter est imposée à chaque page ouverte par une recette, sous Chromium
// (Playwright ou pilotage direct) et sous WebKit, sans toucher à la CSP ni à la police du produit.
// La largeur attendue vient des chasses d'Inter : elle est la même sur le Mac et sous Linux si la police s'applique.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { EMPREINTE_POLICE_RECETTE, FICHIER_POLICE_RECETTE, NOM_POLICE_RECETTE } from '../outils/banc/police-recette.mjs';
import { chargerPlaywright, chromiumPourTests } from '../outils/navigateur.mjs';

const LARGEUR = 374.64; // « Iportail · Réglages généraux 0123456789 » en Inter 600, 16 px
// WebKit sous Linux (WPE/GTK) arrondit les avances de glyphe au pixel : la même police chargée y mesure 377,11 px (CI du lot 6).
// La tolérance reste de 0,5 px ; seule la référence change, et le chargement d'Inter est prouvé à part (faces « loaded »).
const LARGEUR_WEBKIT_LINUX = 377.11;
const MESURE = `(async () => {
  await document.fonts.ready;
  const t = document.querySelector('#t');
  // La famille calculée ne prouve pas le chargement : la face doit être chargée et servir le texte (sans repli).
  const nom = getComputedStyle(t).fontFamily.replaceAll('"', '');
  const faces = [...document.fonts].filter((f) => f.family.replaceAll('"', '') === nom).map((f) => f.status);
  return { largeur: t.getBoundingClientRect().width, police: nom, faces, servie: document.fonts.check('600 16px "' + nom + '"', t.textContent) };
})()`;
const playwright = await chargerPlaywright();
const chromium = playwright ? null : await chromiumPourTests();

async function serveur(t) {
  // CSP du portail, sans style ni script en ligne : la police ne doit rien demander de plus.
  const srv = createServer((req, res) => {
    const css = req.url === '/s.css';
    res.writeHead(200, { 'Content-Type': css ? 'text/css' : 'text/html',
      'Content-Security-Policy': "default-src 'self'; style-src 'self'; font-src 'self'; script-src 'self'" });
    res.end(css ? '#t { font: 600 16px -apple-system, system-ui, sans-serif !important }'
      : '<!doctype html><link rel=stylesheet href=/s.css><span id=t>Iportail · Réglages généraux 0123456789</span>');
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  t.after(() => srv.close());
  return 'http://127.0.0.1:' + srv.address().port;
}

function verifier(moteur, { largeur, police, faces, servie }, erreurs) {
  assert.equal(police, NOM_POLICE_RECETTE, `police imposée (${moteur})`);
  assert.deepEqual(faces, ['loaded'], `police chargée (${moteur})`);
  assert.equal(servie, true, `police prête pour tout le texte (${moteur})`);
  const attendue = moteur === 'webkit' && process.platform === 'linux' ? LARGEUR_WEBKIT_LINUX : LARGEUR;
  assert.ok(Math.abs(largeur - attendue) < 0.5, `largeur d'Inter (${moteur}) : ${largeur}`);
  assert.deepEqual([...erreurs], [], `aucune erreur ni refus de CSP (${moteur})`);
}

test('la police des recettes est Inter, embarquée dans les tests et absente du produit', () => {
  assert.equal(createHash('sha256').update(readFileSync(FICHIER_POLICE_RECETTE)).digest('hex'), EMPREINTE_POLICE_RECETTE);
  assert.match(readFileSync(new URL('polices/Inter-OFL.txt', import.meta.url), 'utf8'), /SIL Open Font License, Version 1\.1/);
  assert.match(readFileSync(new URL('../.dockerignore', import.meta.url), 'utf8'), /^\*\*$/m, 'test/ reste hors de l’image');
  const produit = (dossier) => readdirSync(new URL('../' + dossier, import.meta.url), { recursive: true })
    .filter((f) => /\.(?:css|js|mjs|html)$/.test(f))
    .filter((f) => statSync(new URL(`../${dossier}/${f}`, import.meta.url)).size < 2_000_000)
    .filter((f) => /InterVariable|Iportail Recette/.test(readFileSync(new URL(`../${dossier}/${f}`, import.meta.url), 'utf8')));
  assert.deepEqual(['web', 'server', 'modules', 'assets'].flatMap(produit), [], 'la police du produit ne change pas');
});

test('Playwright impose la police sous Chromium et WebKit', { skip: !playwright && 'Playwright absent' }, async (t) => {
  const origine = await serveur(t);
  for (const moteur of ['chromium', 'webkit']) {
    const navigateur = await playwright[moteur].launch(moteur === 'chromium' && process.env.CHROMIUM_BIN
      ? { executablePath: process.env.CHROMIUM_BIN } : {});
    try {
      const page = await navigateur.newPage();
      const erreurs = new Set();
      page.on('console', (m) => { if (m.type() === 'error') erreurs.add(m.text()); });
      page.on('pageerror', (e) => erreurs.add(e.message));
      await page.goto(origine + '/');
      verifier(moteur, await page.evaluate(MESURE), erreurs);
    } finally { await navigateur.close(); }
  }
});

test('le pilotage direct de Chromium impose la même police', { skip: !playwright && !chromium && 'Chromium absent' }, async (t) => {
  const origine = await serveur(t);
  const dossier = await mkdtemp(join(tmpdir(), 'police-recette-'));
  t.after(() => rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const n = await ouvrirChromium(chromium ?? await chromiumPourTests(), join(dossier, 'profil'), origine);
  try {
    await n.appeler('Page.navigate', { url: origine + '/' });
    for (let i = 0; i < 100 && await n.evaluer('!document.querySelector("#t")'); i++) await new Promise((ok) => setTimeout(ok, 50));
    verifier('chromium direct', await n.evaluer(MESURE), n.erreurs);
  } finally { await n.fermer(); }
});
