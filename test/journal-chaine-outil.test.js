// Le journal des connexions ne s’efface ni par l’interface, ni par un outil : seule une vérification en lecture seule existe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerJournalConnexions } from '../server/prive/journal-connexions.js';

const RACINE = fileURLToPath(new URL('..', import.meta.url));
const OUTIL = join(RACINE, 'outils', 'verifier-journal.mjs');
const contexte = n => ({ ip: '198.51.100.' + n, appareil: 'Mac', navigateur: 'Safari 18', systeme: 'macOS', origine: 'direct',
  pays: '', ville: '', region: '' });
const empreinteFichier = f => createHash('sha256').update(readFileSync(f)).digest('hex');

function volume(t) {
  const dossier = mkdtempSync(join(tmpdir(), 'journal-outil-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const fichier = cheminsDonnees(dossier).journalConnexions;
  const coffre = creerCoffre({ dossier, env: {} });
  let date = Date.now() - 60_000;
  const journal = creerJournalConnexions(fichier, { ancre: coffre.journalConnexions, horloge: () => date });
  for (let i = 1; i <= 3; i++) { journal.noter('refus', contexte(i)); date += 6000; }
  journal.fermer();
  const lancer = (...args) => spawnSync(process.execPath, [OUTIL, ...args], { encoding: 'utf8',
    env: { PATH: process.env.PATH, DATA_DIR: dossier } });
  return { dossier, fichier, lancer };
}

test('L’outil vérifie le journal en lecture seule', t => {
  const { fichier, lancer } = volume(t);
  const avant = empreinteFichier(fichier);
  const sortie = lancer('verifier');
  assert.equal(sortie.status, 0, sortie.stderr);
  assert.match(sortie.stdout, /Journal intact : 3 lignes vérifiées/);
  assert.equal(empreinteFichier(fichier), avant, 'aucune écriture dans la base');
  const db = new DatabaseSync(fichier);
  db.exec("UPDATE connexions SET ip = '203.0.113.99' WHERE id = 2");
  db.close();
  const alteree = lancer('verifier');
  assert.equal(alteree.status, 2);
  assert.match(alteree.stdout, /Journal altéré/);
  assert.match(alteree.stdout, /Ligne n° 2 modifiée/);
  assert.doesNotMatch(alteree.stdout + alteree.stderr, /203\.0\.113\.99|"cle"/, 'ni donnée personnelle ni clé affichée');
});

test('L’outil refuse toute action d’effacement sans toucher au journal', t => {
  const { fichier, lancer } = volume(t);
  const avant = empreinteFichier(fichier);
  for (const action of ['vider', 'purger', 'supprimer', 'effacer', 'reinitialiser', '']) {
    const sortie = lancer(...(action ? [action] : []));
    assert.equal(sortie.status, 1, action);
    assert.match(sortie.stderr, /ne peut être ni vidé, ni purgé, ni modifié/);
  }
  assert.equal(empreinteFichier(fichier), avant);
});

test('Aucun outil, aucune route et aucun écran ne supprime de lignes du journal', () => {
  const sources = [];
  const parcourir = dossier => {
    for (const entree of readdirSync(dossier, { withFileTypes: true })) {
      const chemin = join(dossier, entree.name);
      if (entree.isDirectory() && !['node_modules', 'vendor'].includes(entree.name)) parcourir(chemin);
      else if (/\.(?:m?js|sh|py)$/.test(entree.name)) sources.push(chemin);
    }
  };
  for (const dossier of ['server', 'outils', 'web', 'modules']) parcourir(join(RACINE, dossier));
  const suppressions = sources.filter(f => /DELETE\s+FROM\s+connexions|DROP\s+TABLE\s+connexions|UPDATE\s+connexions/i.test(readFileSync(f, 'utf8')))
    .map(f => f.slice(RACINE.length));
  assert.deepEqual(suppressions, [join('server', 'prive', 'journal-connexions.js')], 'seule la purge automatique du journal');
  const ecran = readFileSync(join(RACINE, 'web', 'admin', 'journal-connexions.js'), 'utf8');
  assert.doesNotMatch(ecran, /method\s*:/, 'l’écran du Journal ne fait que lire');
  assert.doesNotMatch(ecran, /\b(?:Effacer|Vider|Purger|Supprimer)\b/);
  assert.doesNotMatch(ecran, /30 jours|5 000/);
});
