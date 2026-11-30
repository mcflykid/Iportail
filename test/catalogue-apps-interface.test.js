// Modèle d’affichage du catalogue : états, filtres Tout / Installées, recherche et catégories.
import assert from 'node:assert/strict';
import test from 'node:test';
import './charger-interface.mjs';

const { filtrerCatalogue, libelleEtat } = await import('../web/admin/catalogue-apps.js');
const base = { categorie: 'Utilitaires', description: '', operation: null, redemarrageRequis: false };
const apps = [
  { ...base, id: 'a', nom: 'Horloge', statut: 'active' },
  { ...base, id: 'b', nom: 'Guide iPortail', statut: 'disponible', description: 'Mode d’emploi' },
  { ...base, id: 'c', nom: 'Météo', statut: 'desactivee', categorie: 'Information' },
  { ...base, id: 'd', nom: 'Futur', statut: 'indisponible' },
];

test('les libellés d’état couvrent disponible, active, désactivée, indisponible, attente et opération', () => {
  assert.equal(libelleEtat(apps[0]), 'Installée · active');
  assert.equal(libelleEtat(apps[1]), 'Disponible');
  assert.equal(libelleEtat(apps[2]), 'Installée · désactivée');
  assert.equal(libelleEtat(apps[3]), 'Indisponible');
  assert.equal(libelleEtat({ ...apps[0], redemarrageRequis: true }), 'En attente de redémarrage');
  assert.equal(libelleEtat({ ...apps[1], operation: 'installation' }), 'Installation en cours…');
});

test('Tout affiche le catalogue complet, Installées exclut disponible et indisponible', () => {
  assert.deepEqual(filtrerCatalogue(apps, { vue: 'tout' }).map((a) => a.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(filtrerCatalogue(apps, { vue: 'installees' }).map((a) => a.id), ['a', 'c']);
});

test('la recherche couvre le nom, la catégorie, la description et l’état, sans tenir compte des accents', () => {
  assert.deepEqual(filtrerCatalogue(apps, { recherche: 'meteo' }).map((a) => a.id), ['c']);
  assert.deepEqual(filtrerCatalogue(apps, { recherche: 'information' }).map((a) => a.id), ['c']);
  assert.deepEqual(filtrerCatalogue(apps, { recherche: 'mode emploi' }).map((a) => a.id), ['b']);
  assert.deepEqual(filtrerCatalogue(apps, { recherche: 'desactivee' }).map((a) => a.id), ['c']);
  assert.deepEqual(filtrerCatalogue(apps, { recherche: 'guide', vue: 'installees' }), []);
});
