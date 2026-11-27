// Les tests d’une app accompagnent son code. Un module retiré ne laisse pas de chemin obligatoire.
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const modules = existsSync('modules') ? readdirSync('modules', { withFileTypes: true }).filter(e => e.isDirectory()) : [];
const dossiers = ['test', ...modules.map(e => join('modules', e.name, 'tests'))];
const fichiers = dossiers.filter(existsSync).flatMap(d => readdirSync(d).filter(n => n.endsWith('.test.js')).sort().map(n => join(d, n)));
const run = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...fichiers], { stdio: 'inherit' });
process.exitCode = run.status ?? 1;
