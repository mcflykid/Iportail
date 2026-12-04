import assert from 'node:assert/strict';
import test from 'node:test';
import { suivreDefilement, suivrePageAuRedimensionnement } from '../web/public/defilement.js';

for (const scrollend of [true, false]) {
  test(`les points suivent la page à l’arrêt (scrollend : ${scrollend})`, (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const pages = Object.assign(new EventTarget(), { clientWidth: 400, scrollLeft: 0 });
    if (scrollend) pages.onscrollend = null;
    const points = [0];
    const images = [];
    globalThis.document = { body: { matches: () => true } };
    globalThis.requestAnimationFrame = (dessiner) => images.push(dessiner);
    t.after(() => {
      delete globalThis.document;
      delete globalThis.requestAnimationFrame;
    });
    suivreDefilement(pages, () => points.push(Math.round(pages.scrollLeft / pages.clientWidth)));

    const defiler = (position) => {
      pages.scrollLeft = position;
      pages.dispatchEvent(new Event('scroll'));
      images.splice(0).forEach((dessiner) => dessiner());
    };
    defiler(410);
    assert.deepEqual(points, [0], 'la page intermédiaire ne devient pas active');
    t.mock.timers.tick(100);
    defiler(810);
    t.mock.timers.tick(100);
    assert.deepEqual(points, [0], 'la reprise du geste reporte la mise à jour');
    defiler(1200);
    if (scrollend) pages.dispatchEvent(new Event('scrollend'));
    t.mock.timers.tick(200);
    assert.deepEqual(points, [0, 3], 'la dernière page devient active une seule fois');

    defiler(710);
    defiler(400);
    if (scrollend) pages.dispatchEvent(new Event('scrollend'));
    t.mock.timers.tick(200);
    assert.deepEqual(points, [0, 3, 1], 'un geste interrompu retient la position finale');
  });
}

test('la rotation conserve la Bibliothèque même si le scroll natif arrive avant resize', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const vue = Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 844 });
  const pages = Object.assign(new EventTarget(), { clientWidth: 800, scrollLeft: 3200 });
  const lirePage = () => Math.round(pages.scrollLeft / pages.clientWidth);
  const restaurees = [];
  const finDefilement = suivrePageAuRedimensionnement(pages, vue, {
    lirePage,
    restaurerPage(rang) {
      restaurees.push(rang);
      pages.scrollLeft = rang * pages.clientWidth;
    },
  });
  assert.equal(finDefilement(), true);

  Object.assign(vue, { innerWidth: 844, innerHeight: 390 });
  Object.assign(pages, { clientWidth: 1730, scrollLeft: 3459 });
  assert.equal(finDefilement(), false);
  vue.dispatchEvent(new Event('resize'));
  t.mock.timers.tick(150);
  assert.deepEqual(restaurees, [4]);

  // Le zoom initial peut déclencher resize avant le premier clic sur un point.
  vue.dispatchEvent(new Event('resize'));
  pages.dispatchEvent(new CustomEvent('navigation-page', { detail: 3 }));
  assert.equal(finDefilement(), false);
  t.mock.timers.tick(150);
  assert.deepEqual(restaurees, [4, 3]);
  assert.equal(finDefilement(), true);
});
