import assert from 'node:assert/strict';
import test from 'node:test';
import { textePublic } from '../server/sources/commun.js';
import { creerReponsesWidgetsEditoriaux } from './exemples/widgets-sources-editoriales.mjs';

const maintenant = Date.parse('2026-03-31T22:05:00Z');
const url = chemin => new URL(chemin, 'https://recette.invalid');

test('Actualités utilise la projection publique ou les sections privées avec un âge vérifiable', () => {
  const reponse = creerReponsesWidgetsEditoriaux({ maintenant });
  const publique = reponse(url('/api/actualites'));
  const privee = reponse(url('/admin/api/prive/actualites'));
  assert.equal(publique.status, 200);
  assert.equal(publique.json.demo, false);
  assert.equal(privee.status, 200);
  assert.equal(privee.json.demo, false);
  const [connue, inconnue] = publique.json.elements;
  assert.match(connue.titre, /^Éclairage/);
  assert.ok(connue.titre.length > 75);
  assert.equal(Date.parse(connue.date), maintenant - 12 * 60_000);
  assert.equal(inconnue.date, null);
  assert.deepEqual(privee.json.sections.map(s => s.id), ['non-lus', 'favoris', 'recents']);
  assert.deepEqual(privee.json.sections[2].elements.map(a => a.quand), [connue.date, null]);
});

test('Les ajouts Plex et Kavita et le classement fournissent des cartes normalisées', () => {
  const reponse = creerReponsesWidgetsEditoriaux({ maintenant });
  for (const [sorte, titre] of [['livres', /^À l’orée/], ['recents', /^Échos/]]) {
    const publique = reponse(url('/api/medias/' + sorte));
    const privee = reponse(url('/admin/api/prive/medias/' + sorte));
    assert.deepEqual(publique, privee);
    assert.equal(privee.status, 200);
    assert.equal(privee.json.demo, false);
    assert.equal(privee.json.elements.length, 4);
    assert.match(privee.json.elements[0].titre, titre);
    assert.ok(privee.json.elements[0].titre.length > 60);
    for (const carte of privee.json.elements) {
      assert.deepEqual(carte, { titre: textePublic(carte.titre), sousTitre: textePublic(carte.sousTitre), imageId: null });
    }
  }
  for (const prefixe of ['/api', '/admin/api/prive']) {
    const chemin = prefixe + '/widget/classement';
    const courant = reponse(url(chemin));
    assert.equal(courant.status, 200);
    assert.equal(courant.json.demo, false);
    assert.equal(courant.json.mois, 'avril 2026');
    assert.equal(courant.json.numero, 4);
    assert.deepEqual(courant.json.elements.map(e => e.rang), [1, 2, 3, 4, 5, 6]);
    assert.match(courant.json.elements[0].titre, /^L’Équipée/);
    assert.equal(reponse(url(chemin + '/3')).json.mois, 'mars 2026');
    assert.equal(reponse(url(chemin + '/5')).status, 404);
  }
});

test('La panne fixture couvre les huit routes et laisse passer les appels hors périmètre', () => {
  const reponse = creerReponsesWidgetsEditoriaux({ maintenant, panne: true });
  for (const chemin of [
    '/api/actualites', '/admin/api/prive/actualites',
    '/api/medias/livres', '/admin/api/prive/medias/livres',
    '/api/medias/recents', '/admin/api/prive/medias/recents',
    '/api/widget/classement', '/admin/api/prive/widget/classement',
  ]) {
    assert.deepEqual(reponse(url(chemin)), {
      status: 503, headers: { 'Cache-Control': 'no-store' }, json: { erreur: 'Indisponible' },
    });
  }
  for (const chemin of ['/api/actualites?vue=app', '/admin/api/prive/actualites/compteur',
    '/api/widget/historique', '/api/widget/classement/0', '/api/medias/image/fixture']) {
    assert.equal(reponse(url(chemin)), undefined);
  }
  assert.equal(reponse(url('/api/actualites'), 'POST'), undefined);
});

test('La reprise fournit un nouveau titre identifiable sur toutes les projections', () => {
  const reponse = creerReponsesWidgetsEditoriaux({ maintenant, reprise: true });
  for (const prefixe of ['/api', '/admin/api/prive']) {
    const actualites = reponse(url(prefixe + '/actualites')).json;
    const articles = actualites.elements ?? actualites.sections[0].elements;
    assert.match(articles[0].titre, /^Retour de collecte · Éclairage des quais/);
    assert.match(articles[1].titre, /^À vélo/);
    for (const chemin of ['/medias/livres', '/medias/recents', '/widget/classement']) {
      const { elements } = reponse(url(prefixe + chemin)).json;
      assert.match(elements[0].titre, /^Retour de collecte · /);
      assert.doesNotMatch(elements[1].titre, /^Retour de collecte · /);
    }
  }
});
