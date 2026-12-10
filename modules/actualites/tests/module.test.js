// App pilote du contrat de module (docs/etude/architecture-modules.md, § 8, étape 5 ; fiches #883, #884, #889) : widget,
// style, sources et recherche rangés dans modules/actualites/, placements enregistrés gardés, retrait par MODULES_DESACTIVES.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Duplex } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { lireManifestesModules, widgetsDesModules } from '../../../server/prive/modules.js';
import { creerApplication } from '../../../test/serveur-fixture.mjs';

const RACINE = fileURLToPath(new URL('../../../', import.meta.url));
// Types déjà enregistrés dans les dispositions des utilisateurs : ils ne changent jamais.
const TYPES_HISTORIQUES = ['actualites', 'prive-actualites'];

async function get(serveur, chemin) {
  const blocs = [];
  const socket = new Duplex({ read() {}, write(bloc, _, finir) { blocs.push(bloc); finir(); } });
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
  const fin = once(socket, 'finish');
  serveur.emit('connection', socket);
  socket.push(Buffer.from(`GET ${chemin} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`));
  await fin;
  socket.destroy();
  const brut = Buffer.concat(blocs), separateur = brut.indexOf('\r\n\r\n');
  return { statut: Number(brut.toString('utf8', 0, separateur).split(' ')[1]), corps: brut.subarray(separateur + 4).toString('utf8') };
}

// Disposition d’exemple avec un widget Actualités placé sur la page publique, sous l’identifiant historique.
function demarrer(t, env = {}) {
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-module-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const disposition = JSON.parse(readFileSync(join(RACINE, 'test/exemples/catalogue.json'), 'utf8'));
  disposition.widgets['actu-accueil'] = { type: 'actualites', label: 'Actualités', config: {} };
  disposition.pages[0].elements.push({ type: 'widget', id: 'actu-accueil', col: 0, lig: 10, w: 4, h: 2 });
  const fichierDefaut = join(dossier, 'defaut.json');
  writeFileSync(fichierDefaut, JSON.stringify(disposition));
  return creerApplication({ dossierDonnees: join(dossier, 'donnees'), fichierDefaut, role: 'public', env, journal() {} });
}

test('le manifeste déclare le widget sous ses identifiants historiques, rendu par portail/widgets/', () => {
  const manifestes = lireManifestesModules(join(RACINE, 'modules'));
  const widgets = widgetsDesModules(manifestes, ['actualites']);
  assert.deepEqual(Object.keys(widgets).sort(), TYPES_HISTORIQUES.toSorted());
  for (const type of TYPES_HISTORIQUES) {
    assert.deepEqual(widgets[type], { module: 'actualites', script: '/app/modules/actualites/widgets/actualites.js',
      feuille: '/app/modules/actualites/actualites.css' });
  }
  assert.ok(existsSync(join(RACINE, 'modules/actualites/portail/widgets/actualites.js')));
  assert.deepEqual(manifestes.get('actualites').fiche.widgets, ['Actualités (aperçu)'], 'le catalogue garde son libellé');
});

test('un placement enregistré garde son widget, servi depuis l’app, avec sa feuille', async (t) => {
  const app = demarrer(t);
  const disposition = JSON.parse((await get(app.publique, '/api/disposition')).corps);
  assert.ok(disposition.modulesActifs.includes('actualites'));
  assert.equal(disposition.widgets['actu-accueil'].type, 'actualites', 'même identifiant, même type');
  const declaration = disposition.widgetsModules.actualites;
  assert.equal(declaration.module, 'actualites');
  for (const chemin of [declaration.script, declaration.feuille]) assert.equal((await get(app.publique, chemin)).statut, 200, chemin);
  // Seul portail/widgets/ est servi en plus de portail/ : ni le code serveur, ni un fichier caché.
  for (const chemin of ['/app/modules/actualites/serveur/index.js', '/app/modules/actualites/widgets/.cache.js', '/app/modules/actualites/tests/module.test.js']) {
    assert.equal((await get(app.publique, chemin)).statut, 404, chemin);
  }
  const recherche = JSON.parse((await get(app.publique, '/api/recherche?q=ciel')).corps);
  assert.ok(Array.isArray(recherche.resultats) && recherche.resultats.every((r) => r.module === 'actualites'));
});

test('MODULES_DESACTIVES=actualites : les autres apps démarrent, rien d’Actualités n’est servi, la place est gardée', async (t) => {
  const app = demarrer(t, { MODULES_DESACTIVES: 'actualites' });
  const disposition = JSON.parse((await get(app.publique, '/api/disposition')).corps);
  assert.equal(disposition.modulesActifs.includes('actualites'), false);
  assert.ok(['meteo', 'horloge', 'calendrier'].every((id) => disposition.modulesActifs.includes(id)), 'les autres apps restent actives');
  for (const type of TYPES_HISTORIQUES) assert.equal(Object.hasOwn(disposition.widgetsModules, type), false);
  for (const chemin of ['/app/modules/actualites/widgets/actualites.js', '/app/modules/actualites/actualites.css']) {
    assert.equal((await get(app.publique, chemin)).statut, 404, chemin);
  }
  assert.ok(JSON.parse((await get(app.publique, '/api/modules')).corps).modules.includes('meteo'));
  assert.deepEqual(JSON.parse((await get(app.publique, '/api/recherche?q=ciel')).corps).resultats, []);
  assert.equal(app.stockage.lire().widgets['actu-accueil'].type, 'actualites', 'la place enregistrée n’est pas effacée');
});
