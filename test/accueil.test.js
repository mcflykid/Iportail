import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { projectionPublique, valider } from '../server/disposition.js';
import { creerGroupeMinuteurs, planifier } from '../web/public/dom.js';
import { widgetsAujourdHui } from '../web/public/accueil-modele.js';

const base = () => JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));

test('le serveur valide les options des activités et omet les sources privées dans la projection publique', () => {
  const d = base();
  assert.deepEqual(valider(d).disposition.reglages.activites, { active: true, plex: true, qbittorrent: false, supervision: false });
  d.reglages.activites = { active: true, plex: false, qbittorrent: true, supervision: true };
  assert.deepEqual(projectionPublique(valider(d).disposition).reglages.activites, { active: true, plex: false });
  for (const mauvais of [null, { plex: 'oui' }, { inconnu: true }]) {
    d.reglages.activites = mauvais;
    assert.equal(valider(d).ok, false);
  }
});

test('Aujourd’hui conserve l’ordre et écarte les widgets placés seulement dans une page privée', () => {
  const d = base();
  d.widgets['horloge-privee'] = { type: 'horloge', label: 'Horloge privée', config: {} };
  d.widgets['horloge-panneau'] = { type: 'horloge', label: 'Horloge du panneau', config: {} };
  d.pages[2].elements.push({ type: 'widget', id: 'horloge-privee', col: 0, lig: 14, w: 2, h: 2 });
  d.reglages.aujourdhui = ['horloge-privee', 'ctr-plex', 'horloge-panneau', 'horloge'];
  const v = valider(d);
  assert.equal(v.ok, true, JSON.stringify(v.erreurs));
  assert.deepEqual(widgetsAujourdHui(v.disposition, true), d.reglages.aujourdhui);
  assert.deepEqual(widgetsAujourdHui(v.disposition, false), ['horloge']);
  const publique = projectionPublique(v.disposition);
  assert.deepEqual(publique.reglages.aujourdhui, ['horloge']);
  assert.ok(!Object.hasOwn(publique.widgets, 'horloge-panneau'));
  assert.ok(!JSON.stringify(publique).includes('horloge-privee'));
  v.disposition.pages[2].elements = v.disposition.pages[2].elements.filter((it) => it.id !== 'horloge-privee');
  assert.ok(!JSON.stringify(projectionPublique(v.disposition)).includes('horloge-privee'));
  for (const mauvais of [null, ['inexistant'], ['horloge', 'horloge'], Object.keys(v.disposition.widgets).slice(0, 9)]) {
    d.reglages.aujourdhui = mauvais;
    assert.equal(valider(d).ok, false);
  }
});

test('la fermeture d’Aujourd’hui annule ses rafraîchissements sans arrêter les widgets de la page', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let panneau = 0, page = 0;
  const groupe = creerGroupeMinuteurs();
  groupe.construire(() => planifier(() => {
    panneau++;
    planifier(() => panneau++, 20, { repete: false });
  }, 10, { repete: false }));
  planifier(() => page++, 30, { repete: false });
  t.mock.timers.tick(10);
  groupe.arreter();
  t.mock.timers.tick(20);
  assert.equal(panneau, 1);
  assert.equal(page, 1);
});

test('les profils filtrent par identifiants stables et respectent la session et le commutateur', async () => {
  const { pagesSelonProfil } = await import('../web/public/accueil-modele.js');
  const d = base();
  for (const p of d.pages) delete p.id;
  const migree = valider(d).disposition;
  assert.deepEqual(migree.pages.map((p) => p.id), ['page-1', 'page-2', 'page-3', 'page-4', 'page-5', 'page-6', 'page-7', 'page-8', 'page-9']);   // 9 pages : la suite de la page 3 (grille moyenne 12 × 6)
  assert.deepEqual(migree.profils.map((p) => p.id), ['tout']);
  migree.profils.push(
    { id: 'maison', nom: 'Maison', icone: 'maison', public: true, pages: ['page-2', 'page-3'] },
    { id: 'famille', nom: 'Famille privée', icone: 'famille', public: false, pages: ['page-3'] });
  migree.pages.reverse();
  const v = valider(migree);
  assert.equal(v.ok, true);
  const pages = (options) => pagesSelonProfil(v.disposition, options).map(({ p }) => p.id);
  assert.deepEqual(pages({ profil: 'maison', privees: true }), ['page-2']);
  assert.deepEqual(pages({ profil: 'maison', session: true, privees: true }), ['page-3', 'page-2']);
  assert.deepEqual(pages({ profil: 'famille', session: false, privees: true }), ['page-2', 'page-1']);
  assert.deepEqual(pages({ profil: 'famille', session: true, privees: false }), ['page-2', 'page-1']);
  assert.deepEqual(pages({ profil: 'famille', session: true, privees: true }), ['page-3']);
  const publique = projectionPublique(v.disposition);
  assert.ok(!JSON.stringify(publique).includes('Famille privée'));
  assert.ok(!JSON.stringify(publique).includes('page-3'));
  assert.deepEqual(publique.profils.find((p) => p.id === 'maison').pages, ['page-2']);
});

test('les profils et les pages refusent les références, doublons et formes invalides', () => {
  const d = valider(base()).disposition;
  const profil = { id: 'maison', nom: 'Maison', icone: 'maison', public: true, pages: ['page-1'] };
  for (const variante of [{ icone: 'arbitraire' }, { public: 1 }, { pages: ['inconnue'] }, { pages: ['page-1', 'page-1'] }, { nom: '' }]) {
    d.profils = [{ ...profil, ...variante }];
    assert.equal(valider(d).ok, false);
  }
  d.profils = [profil, profil];
  assert.equal(valider(d).ok, false);
  d.profils = Array.from({ length: 12 }, (_, i) => ({ ...profil, id: 'profil-' + i }));
  assert.equal(valider(d).ok, false, 'Tout compte dans les douze profils');
  d.profils = [profil];
  d.pages[1].id = d.pages[0].id;
  assert.equal(valider(d).ok, false);
});
