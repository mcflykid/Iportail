// La recette Réglages 110 ne passe jamais pour réussie : sans navigateur, elle échoue (sortie 1) sauf saut
// explicite RECETTE_SANS_NAVIGATEUR=1 (sortie 77, affiché en clair) ; une erreur pendant la recette donne une sortie non nulle.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const recette = fileURLToPath(new URL('./reglages-110-rendu.mjs', import.meta.url));
function lancer(env) {
  const propre = { ...process.env, ...env };
  for (const nom of ['CHROMIUM_BIN', 'PLAYWRIGHT_MODULE', 'RECETTE_SANS_NAVIGATEUR', 'IPORTAIL_EXIGER_NAVIGATEUR']) if (!(nom in env)) delete propre[nom];
  return new Promise((resolve) => {
    const enfant = spawn(process.execPath, [recette], { env: propre, stdio: ['ignore', 'pipe', 'pipe'] });
    let sortie = '', erreur = '';
    enfant.stdout.on('data', (b) => { sortie += b; });
    enfant.stderr.on('data', (b) => { erreur += b; });
    enfant.on('close', (code) => resolve({ code, sortie, erreur }));
  });
}

test('sans navigateur, la recette Réglages 110 échoue avec un message clair', async () => {
  const r = await lancer({ IPORTAIL_SANS_NAVIGATEUR: '1' });
  assert.equal(r.code, 1);
  assert.match(r.erreur, /ÉCHEC · Réglages 110 : navigateur introuvable/);
});

test('le saut de la recette n’a lieu qu’avec RECETTE_SANS_NAVIGATEUR=1, affiché en clair et avec un code distinct', async () => {
  const r = await lancer({ IPORTAIL_SANS_NAVIGATEUR: '1', RECETTE_SANS_NAVIGATEUR: '1' });
  assert.equal(r.code, 77);
  assert.match(r.sortie, /IGNORÉE · Réglages 110 : RECETTE_SANS_NAVIGATEUR=1, rien n’a été vérifié/);
});

test('une erreur asynchrone pendant la recette donne une sortie non nulle', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-110-sortie-'));
  t.after(() => rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  // Faux navigateur qui ne répond jamais sur le tube DevTools : la recette rencontre « Délai Chromium ».
  const faux = join(dossier, 'faux-chromium.sh');
  await writeFile(faux, '#!/usr/bin/env node\nsetInterval(() => {}, 1000);\n');
  await chmod(faux, 0o700);
  // TMPDIR dans le dossier du test : le compte fictif créé par la recette est supprimé avec lui.
  const r = await lancer({ CHROMIUM_BIN: faux, IPORTAIL_SANS_NAVIGATEUR: '0', TMPDIR: dossier });
  assert.notEqual(r.code, 0, r.sortie + r.erreur);
  assert.match(r.erreur, /Délai Chromium/);
  assert.ok((await readdir(dossier)).some((nom) => nom.startsWith('nexus-110-rendu-')), 'dossier de la recette hors du test');
});
