import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../outils/verifier-publication.mjs', import.meta.url));
const racineDepot = fileURLToPath(new URL('..', import.meta.url));
const lancer = (cwd) => spawnSync(process.execPath, [script], { cwd, encoding: 'utf8', timeout: 20_000 });

// Les adresses de ce plan fictif hors liste et les courriels non réservés
// sont assemblés dans les fixtures soumises au vérificateur.
const PLAN_FICTIF_NON_LISTE = '172.31.242';
const AROBASE = '@';
const HORS_LISTE = ['172', '16', '5', '5'].join('.');
const fichiers = {
  'test/plan-non-liste.test.js': `const pont = '${PLAN_FICTIF_NON_LISTE}.42';\n`,
  'modules/exemple/tests/plan.test.js': [
    `const hote = '${PLAN_FICTIF_NON_LISTE}.43';`,
    "const bail = '10.99.1.5'; // plan privé fictif listé, toléré dans un dossier de tests",
    `const passerelle = '${PLAN_FICTIF_NON_LISTE}.1'; // même la passerelle du plan hors liste est signalée`,
    `const autre = '${HORS_LISTE}'; // plan privé non listé`,
  ].join('\n') + '\n',
  'test/plans-fictifs.test.js': "export const hotes = ['10.20.30.2', '192.168.99.7', '10.0.0.3', '192.168.1.4'];\n",
  'server/adresse-documentaire.js': "export const cible = '192.0.2.12';\n",
  'server/exemple.js': "export const cible = '10.99.1.5';\n",
  // Option Compose publiée : même un plan fictif listé y est signalé ; l’exemple « 192.168.X.0/24 » ne l’est pas.
  'deploiement/options/compose.homekit.yaml': 'networks:\n  homekit:\n    ipam:\n      config:\n        - subnet: 192.168.X.0/24\n'
    + 'services:\n  portail:\n    networks:\n      homekit:\n        ipv4_address: 192.168.42.60\n',
  'modules/exemple/tests/url.test.js': [
    "const refusee = 'https://compte@box.example.test/';",
    `const contact = 'personne${AROBASE}exemple.fr';`,
  ].join('\n') + '\n',
  'assets/licences/projet.txt': `MIT License\n\nCopyright (c) 2026 Auteur Fictif (auteur${AROBASE}exemple.fr)\n`,
  'server/notice.js': `// Copyright (c) 2026 Auteur Fictif (auteur${AROBASE}exemple.fr)\n`,
};

test('le contrôle de publication protège le plan hors liste partout et ne tolère que les plans fictifs listés et les exemples justifiés', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-publication-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  for (const [nom, contenu] of Object.entries(fichiers)) {
    await mkdir(join(dossier, dirname(nom)), { recursive: true });
    await writeFile(join(dossier, nom), contenu);
  }
  execFileSync('git', ['init', '-q'], { cwd: dossier, stdio: 'ignore' });
  execFileSync('git', ['add', '.'], { cwd: dossier, stdio: 'ignore' });

  const r = lancer(dossier);
  assert.equal(r.status, 1);
  assert.equal(r.stderr, '');
  assert.deepEqual(r.stdout.trim().split('\n').sort(), [
    'adresse de courriel · 1', // server/notice.js : hors texte de licence
    'adresse de courriel · 2', // url.test.js : domaine non réservé
    'adresse du réseau local · 1', // modules/exemple/tests/plan.test.js : plan hors liste
    'adresse du réseau local · 3', // modules/exemple/tests/plan.test.js : passerelle du plan hors liste
    'adresse du réseau local · 4', // modules/exemple/tests/plan.test.js : plan privé non listé
    'adresse du réseau local · 1', // server/exemple.js : adresse privée hors tests
    'adresse du réseau local · 10', // deploiement/options/compose.homekit.yaml : adresse fixée dans une option publiée
    'adresse du réseau local · 1', // test/plan-non-liste.test.js : plan hors liste, même sous test/
  ].sort());
  // Le constat ne révèle jamais la valeur ni le fichier.
  assert.doesNotMatch(r.stdout, /192\.168|10\.99|172\.16|@|exemple|plan-non-liste/);
});

test('le dépôt ne contient aucun constat de publication', () => {
  const r = lancer(racineDepot);
  assert.equal(r.stdout, '', 'lancer node outils/verifier-publication.mjs et corriger chaque constat');
  assert.equal(r.status, 0);
});
