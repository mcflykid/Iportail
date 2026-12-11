// Générateurs « nouveau » (outils/nouveau/) : chacun est lancé dans un dossier temporaire, puis la suite de tests de son résultat est exécutée.
// Le dépôt ne change pas : toutes les écritures vont dans la racine temporaire (option --racine), qui n'emprunte au dépôt que
// des liens vers server/ et web/. Seul server/sources/ est un vrai dossier, pour recevoir les sources générées.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lireManifestesModules } from '../server/prive/modules.js';
import { creerOutils } from '../server/prive/outils-modules.js';

const depot = fileURLToPath(new URL('../', import.meta.url));
const generateur = (nom) => join(depot, 'outils', 'nouveau', nom + '.mjs');
let racine;

// Empreinte des dossiers que les générateurs sont susceptibles de toucher : noms et contenus.
function empreinteDepot() {
  const hash = createHash('sha256');
  for (const dossier of ['modules', 'server/sources', 'test', 'outils']) {
    for (const nom of readdirSync(join(depot, dossier), { recursive: true }).sort()) {
      hash.update(nom + '\0');
      try { hash.update(readFileSync(join(depot, dossier, nom))); } catch { /* dossier */ }
    }
  }
  return hash.digest('hex');
}
const avant = empreinteDepot();
after(() => {
  assert.equal(empreinteDepot(), avant, 'les générateurs ne doivent rien changer dans le dépôt');
  if (racine) rmSync(racine, { recursive: true, force: true });
});

before(() => {
  racine = mkdtempSync(join(tmpdir(), 'iportail-generateurs-'));
  writeFileSync(join(racine, 'package.json'), '{ "type": "module" }\n');
  symlinkSync(join(depot, 'web'), join(racine, 'web'));
  // server/ : liens vers le dépôt, sauf server/sources/ (fichiers liés un à un) qui reçoit les sources générées.
  mkdirSync(join(racine, 'server', 'sources'), { recursive: true });
  for (const nom of readdirSync(join(depot, 'server'))) {
    if (nom !== 'sources') symlinkSync(join(depot, 'server', nom), join(racine, 'server', nom));
  }
  for (const nom of readdirSync(join(depot, 'server', 'sources'))) {
    symlinkSync(join(depot, 'server', 'sources', nom), join(racine, 'server', 'sources', nom));
  }
});

function lancer(script, args) {
  const resultat = spawnSync(process.execPath, [generateur(script), ...args, '--racine', racine], { encoding: 'utf8', cwd: racine });
  assert.ifError(resultat.error);
  return { code: resultat.status, sortie: resultat.stdout, erreur: resultat.stderr };
}
const contenu = (chemin) => readFileSync(join(racine, chemin), 'utf8');
const listing = () => ['modules', 'server/sources', 'test'].flatMap((d) => existsSync(join(racine, d)) ? readdirSync(join(racine, d), { recursive: true }) : []).sort();

function refuse(script, args, motif) {
  const avantListe = listing();
  const { code, erreur } = lancer(script, args);
  assert.equal(code, 2, script + ' ' + args.join(' ') + ' : ' + erreur);
  assert.match(erreur, motif);
  assert.deepEqual(listing(), avantListe, 'rien n’a été écrit');
}

test('app : identifiants et options invalides sont refusés sans rien écrire', () => {
  for (const id of ['Majuscule', '1chiffre', 'a--b', 'fin-', '../evasion', 'a/b', 'a'.repeat(41), '']) refuse('app', [id], /invalide/);
  refuse('app', ['exemple', '--privee', '--publique'], /pas les deux/);
  refuse('app', ['exemple', '--publique', '--serveur'], /module\.mjs/);
  refuse('app', ['exemple', '--inconnue'], /Option inconnue/);
  refuse('app', [], /Usage/);
  refuse('widget', ['inexistante', 'exemple'], /n’existe pas/);
  refuse('source', ['exemple-prive', 'exemple', '--locale', '--publique'], /une seule portée/);
});

test('app : --plan ne crée rien', () => {
  const avantListe = listing();
  const { code, sortie } = lancer('app', ['exemple-plan', '--plan']);
  assert.equal(code, 0);
  assert.match(sortie, /modules\/exemple-plan\/manifest\.json/);
  assert.deepEqual(listing(), avantListe);
});

test('app privée, app privée avec serveur et app publique : fichiers créés, jamais écrasés', () => {
  for (const [id, options] of [['exemple-prive', ['--privee']], ['exemple-serveur', ['--serveur']], ['exemple-public', ['--publique']]]) {
    const { code, erreur } = lancer('app', [id, ...options]);
    assert.equal(code, 0, erreur);
    const manifeste = JSON.parse(contenu('modules/' + id + '/manifest.json'));
    assert.equal(manifeste.id, id);
    assert.equal(manifeste.portee, options[0] === '--publique' ? 'publique' : 'privee');
    assert.equal(manifeste.sessionReelle, options[0] === '--publique' ? undefined : true);
    assert.deepEqual(manifeste.interface, {});
    // Arborescence type (docs/regles/apps.md), exacte : rien de plus, rien de vide.
    assert.deepEqual(readdirSync(join(racine, 'modules', id), { recursive: true }).sort(), [
      'manifest.json', ...(options[0] === '--serveur' ? ['module.mjs', 'routes.mjs', 'sources.mjs'] : []),
      'portail', 'portail/' + id + '.css', 'portail/' + id + '.js', 'tests', 'tests/module.test.js',
    ].sort());
    // Relancer refuse, et le fichier existant garde son contenu.
    writeFileSync(join(racine, 'modules', id, 'manifest.json'), contenu('modules/' + id + '/manifest.json').replace('Utilitaires', 'Modifié'));
    const avantListe = listing();
    const second = lancer('app', [id, ...options]);
    assert.equal(second.code, 2);
    assert.match(second.erreur, /Refus d’écraser/);
    assert.deepEqual(listing(), avantListe);
    assert.match(contenu('modules/' + id + '/manifest.json'), /Modifié/, 'le manifeste existant n’est pas réécrit');
    writeFileSync(join(racine, 'modules', id, 'manifest.json'), contenu('modules/' + id + '/manifest.json').replace('Modifié', 'Utilitaires'));
  }
});

test('un seul fichier existant suffit à tout refuser : aucun fichier partiel', () => {
  mkdirSync(join(racine, 'modules', 'exemple-partiel', 'tests'), { recursive: true });
  writeFileSync(join(racine, 'modules', 'exemple-partiel', 'tests', 'module.test.js'), '// existant\n');
  refuse('app', ['exemple-partiel'], /module\.test\.js/);
  assert.equal(existsSync(join(racine, 'modules', 'exemple-partiel', 'manifest.json')), false);
});

test('widget : créé dans l’app, jamais écrasé', () => {
  const { code, erreur, sortie } = lancer('widget', ['exemple-prive', 'mesure-demo']);
  assert.equal(code, 0, erreur);
  assert.doesNotMatch(sortie, /web\/public|server\/disposition/, 'tout le branchement reste dans l’app');
  for (const fichier of ['portail/widgets/mesure-demo.js', 'tests/widget-mesure-demo.test.js']) {
    assert.ok(existsSync(join(racine, 'modules', 'exemple-prive', fichier)), fichier);
  }
  assert.match(contenu('modules/exemple-prive/portail/widgets/mesure-demo.js'), /export function rendreWidgetMesureDemo/);
  assert.match(contenu('modules/exemple-prive/portail/widgets/mesure-demo.js'), /export function monter\(cadre, widget, emplacement\)/);
  assert.deepEqual(JSON.parse(contenu('modules/exemple-prive/manifest.json')).widgets, [
    { id: 'mesure-demo', nom: 'Mesure demo', formats: [[2, 2], [4, 2], [4, 4]] },
  ], 'le manifeste déclare le widget généré');
  const feuille = contenu('modules/exemple-prive/portail/exemple-prive.css');
  assert.match(feuille, /\.exemple-prive-contenu[\s\S]*\.widget-exemple-prive-mesure-demo \{/, 'le style du widget suit celui de l’app');
  const avantListe = listing();
  assert.equal(lancer('widget', ['exemple-prive', 'mesure-demo']).code, 2);
  assert.deepEqual(listing(), avantListe);
  assert.equal(contenu('modules/exemple-prive/portail/exemple-prive.css'), feuille, 'la feuille n’est pas complétée deux fois');
  refuse('widget', ['exemple-prive', 'Mauvais_Nom'], /invalide/);
});

test('source : une source par portée, jamais écrasée', () => {
  for (const [nom, options] of [['service-public', []], ['service-lan', ['--locale']], ['service-voisin', ['--boucle-locale']]]) {
    const { code, erreur } = lancer('source', ['exemple-serveur', nom, ...options]);
    assert.equal(code, 0, erreur);
    assert.match(contenu('modules/exemple-serveur/sources/' + nom + '.mjs'), /outils\.transport/);
    assert.ok(existsSync(join(racine, 'modules/exemple-serveur/tests/source-' + nom + '.test.js')));
    const avantListe = listing();
    assert.equal(lancer('source', ['exemple-serveur', nom, ...options]).code, 2);
    assert.deepEqual(listing(), avantListe);
  }
});

test('la source générée se branche sur le budget et la fabrique de transport du module', async () => {
  const id = 'exemple-serveur', nom = 'service-public';
  const meta = lireManifestesModules(join(racine, 'modules')).get(id);
  assert.ok(meta.permissions.includes('internet'));
  assert.ok(meta.sources.some(s => s.id === nom && s.cible === 'internet'));
  const outils = creerOutils(id, meta, {});
  const { creerSourceServicePublic } = await import(pathToFileURL(join(meta.dossier, 'sources', nom + '.mjs')));
  let lectures = 0;
  const lire = creerSourceServicePublic({ adresse: 'https://service.example.test', outils: { ...outils,
    transport(origine, options) {
      assert.equal(origine, 'https://service.example.test');
      assert.equal(options.publiqueSeulement, true);
      return async url => {
        assert.equal(new URL(url).pathname, '/etat');
        lectures++;
        return Response.json({ libelle: 'Essai', valeur: 12 });
      };
    },
  } });
  assert.equal((await lire()).valeur, 12);
  await lire();
  assert.equal(lectures, 1);
});

test('les tests générés passent, apps, widget et sources ensemble', () => {
  const env = { ...process.env };
  // Le lanceur imbriqué ne doit pas hériter du contexte du lanceur courant.
  delete env.NODE_TEST_CONTEXT;
  const fichiers = [
    ...['exemple-prive', 'exemple-serveur', 'exemple-public'].map((id) => 'modules/' + id + '/tests/module.test.js'),
    'modules/exemple-prive/tests/widget-mesure-demo.test.js',
    ...['service-public', 'service-lan', 'service-voisin'].map((nom) => 'modules/exemple-serveur/tests/source-' + nom + '.test.js'),
  ];
  for (const fichier of fichiers) assert.ok(existsSync(join(racine, fichier)), fichier);
  const resultat = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...fichiers], { cwd: racine, env, encoding: 'utf8', timeout: 180_000 });
  assert.ifError(resultat.error);
  assert.equal(resultat.status, 0, resultat.stdout.slice(-4000) + resultat.stderr.slice(-2000));
  assert.match(resultat.stdout, /^# fail 0$/m);
  assert.doesNotMatch(resultat.stdout, /^# pass 0$/m);
});
