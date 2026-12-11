// Depuis la refonte de Réglages (#498), la rubrique s’appelle « Compte et sécurité » partout.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { creerContributionsModules } from '../server/prive/contributions-modules.js';
import airvpn from '../modules/airvpn/manifest.json' with { type: 'json' };
import { definirModules } from '../web/public/modules-apps.js';
import { definirContributionsReglages, REGLAGES_RECHERCHABLES, reglagesCorrespondants } from '../web/public/recherche-reglages.js';

const racine = new URL('../', import.meta.url).pathname;
const ANCIEN = 'Code et sécurité';

test('la recherche du portail nomme la rubrique « Compte et sécurité » comme Réglages', () => {
  const reglages = readFileSync(join(racine, 'web/admin/fenetre-reglages.js'), 'utf8');
  const titre = /securite: '([^']+)'/.exec(reglages)?.[1];
  assert.equal(titre, 'Compte et sécurité', 'titre de la rubrique dans la fenêtre Réglages');
  const securite = REGLAGES_RECHERCHABLES.find((r) => r.id === 'securite');
  const echeances = REGLAGES_RECHERCHABLES.find((r) => r.id === 'echeances');
  assert.equal(securite.label, titre);
  assert.deepEqual(echeances.chemin, ['Accès et échéances'], 'rubrique de premier niveau depuis la refonte du 8/12/2026');
  // L’ancien nom reste un mot de recherche : quelqu’un qui tape « code » trouve encore la rubrique.
  assert.ok(reglagesCorrespondants('code', { session: true }).some((r) => r.id === 'securite'));
});

test('aucun texte de l’interface ni du module AirVPN ne garde l’ancien nom de la rubrique', () => {
  const fichiers = [];
  const parcourir = (dossier) => {
    for (const nom of readdirSync(dossier)) {
      const chemin = join(dossier, nom);
      if (statSync(chemin).isDirectory()) { if (nom !== 'node_modules') parcourir(chemin); }
      else if (/\.(js|mjs|html|css|md|json)$/.test(nom)) fichiers.push(chemin);
    }
  };
  parcourir(join(racine, 'web'));
  parcourir(join(racine, 'modules'));
  const restes = fichiers.filter((f) => readFileSync(f, 'utf8').includes(ANCIEN)).map((f) => f.slice(racine.length));
  assert.deepEqual(restes, []);
});

test('AirVPN se trouve dans la recherche seulement avec son module actif et les pages privées', () => {
  const projeter = ids => {
    definirModules(ids);
    definirContributionsReglages(creerContributionsModules(new Map([[airvpn.id, airvpn]]), ids).reglages);
  };
  projeter([]);
  assert.equal(reglagesCorrespondants('vpn', { session: true }).some((r) => r.section === 'airvpn'), false, 'module absent');
  projeter(['airvpn']);
  try {
    assert.ok(reglagesCorrespondants('airvpn', { session: true }).some((r) => r.section === 'airvpn'), 'module actif');
    assert.equal(reglagesCorrespondants('vpn', { session: true, privees: false }).some((r) => r.section === 'airvpn'), false, 'pages privées masquées');
  } finally { projeter([]); }
});
