import assert from 'node:assert/strict';
import test from 'node:test';
import { creerTransitionArticle } from '../modules/actualites/portail/transition-article.js';

function element() {
  return {
    style: { removeProperty() { delete this.viewTransitionName; } },
    getClientRects: () => [{}],
  };
}

test('la transition relie uniquement le titre et l’image de la carte et du lecteur, dans les deux sens', async () => {
  const racine = { dataset: {} };
  const doc = { documentElement: racine };
  let mutation, fin;
  doc.startViewTransition = (fn) => {
    mutation = fn;
    fin = Promise.withResolvers();
    return { ready: Promise.resolve(), finished: fin.promise, skipTransition() { fin.resolve(); } };
  };
  const carte = [element(), element()];
  const lecteur = [element(), element()];
  const transition = creerTransitionArticle(doc, () => true);

  for (const [avant, apres] of [[carte, lecteur], [lecteur, carte]]) {
    let miseAJour = false;
    transition.jouer(avant, () => { miseAJour = true; return apres; });
    assert.equal(miseAJour, false);
    assert.deepEqual(avant.map((n) => n.style.viewTransitionName), ['actualites-transition-titre', 'actualites-transition-image']);
    mutation();
    assert.equal(miseAJour, true);
    assert.deepEqual(apres.map((n) => n.style.viewTransitionName), ['actualites-transition-titre', 'actualites-transition-image']);
    assert.ok(avant.every((n) => !n.style.viewTransitionName));
    fin.resolve();
    await fin.promise;
    assert.ok(apres.every((n) => !n.style.viewTransitionName));
    assert.equal(racine.dataset.transitionActualites, undefined);
  }
});

test('la navigation reste immédiate en mouvements réduits ou sans API', () => {
  const titre = element();
  let misesAJour = 0;
  const maj = () => { misesAJour++; return [titre]; };
  creerTransitionArticle({}, () => true).jouer([titre], maj);
  creerTransitionArticle({ startViewTransition: assert.fail }, () => false).jouer([titre], maj);
  assert.equal(misesAJour, 2);
});

test('une nouvelle navigation interrompt la précédente et une image absente laisse le titre animé', async () => {
  const titre = element(), destination = element();
  const fin = Promise.withResolvers();
  let mutation, annulations = 0;
  const doc = { documentElement: { dataset: {} }, startViewTransition(fn) {
    mutation = fn;
    return { ready: Promise.reject(new Error('interrompue')), finished: fin.promise, skipTransition() { annulations++; } };
  } };
  const transition = creerTransitionArticle(doc, () => true);
  let misesAJour = 0;
  transition.jouer([titre], () => { misesAJour++; return [destination]; });
  transition.annuler();
  mutation();
  fin.resolve();
  await fin.promise;
  assert.equal(annulations, 1);
  assert.equal(misesAJour, 0);
  assert.equal(titre.style.viewTransitionName, undefined);
  transition.jouer([titre], () => [destination]);
  mutation();
  assert.equal(destination.style.viewTransitionName, 'actualites-transition-titre');
});
