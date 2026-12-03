#!/usr/bin/env node
// Import ponctuel, hors ligne, des seules correspondances d’identifiants AiDot.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { creerAliasDepuisRegistre } from '../../server/prive/sources/maison-alias.js';

const [registreArg, sortieArg] = process.argv.slice(2);
if (!registreArg || !sortieArg) {
  console.error('Usage : node outils/home-assistant/importer-alias-lumieres.mjs <registre-entites.json> <maison/alias-lumieres.json>');
  process.exitCode = 2;
} else {
  try {
    const registre = JSON.parse(await readFile(resolve(registreArg), 'utf8'));
    const aliases = creerAliasDepuisRegistre(registre);
    const sortie = resolve(sortieArg);
    await mkdir(dirname(sortie), { recursive: true, mode: 0o700 });
    await writeFile(sortie, JSON.stringify({ version: 1, aliases }, null, 2) + '\n', { mode: 0o600 });
    console.log('Correspondances AiDot importées : ' + Object.keys(aliases).length);
  } catch {
    console.error('Le registre est illisible ou invalide.');
    process.exitCode = 1;
  }
}
