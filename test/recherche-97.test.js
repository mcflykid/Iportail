import { definirModules } from '../web/public/modules-apps.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { appsRecentes, appsVisibles, categoriser, classerApps, compterOuverture, groupesAlphabetiques, noterAppRecente, suggestions } from '../web/public/bibliotheque.js';
import { raccourciRecherche } from '../web/public/navigation-clavier.js';
import { definirSessionMemoire, viderMemoirePrivee } from '../web/public/memoire-widgets.js';
import { lireRecentes, memoriser } from '../web/public/historique-recherche.js';
import { resultatsRecherche, sectionsRecherche } from '../web/public/recherche.js';

const app = (label, hote = 'exemple.test') => ({ label, href: 'https://' + hote + '/' });
const apps = {
  publique: app('Écran public', 'public.exemple.test'),
  privee: { ...app('Écran privé', 'prive.exemple.test'), bibliothequePublique: true },
  libre: { ...app('Écran libre'), bibliothequePublique: true },
  brouillon: app('Écran brouillon'),
  dossier: app('Écran en dossier'),
};
const disposition = {
  apps, dock: [], reglages: {},
  dossiers: { outils: { label: 'Écran dossier', enfants: ['dossier'] } },
  widgets: { prive: { label: 'Écran serveur', type: 'prive-conteneur' } },
  piles: { serveur: { widgets: ['prive'] } },
  pages: [
    { elements: [{ type: 'app', id: 'publique' }, { type: 'dossier', id: 'outils' }, { type: 'pile', id: 'serveur' }] },
    { prive: true, elements: [{ type: 'app', id: 'privee' }] },
  ],
};

test('la bibliothèque classe les préfixes avant les autres correspondances, sans accents', () => {
  const catalogue = { piano: app('Piano'), alpha: app('Alpha'), phrase: app('Prêt'), espace: app('Espace'), numero: app('42') };
  assert.deepEqual(classerApps(catalogue, ' P ').toutes.map(([id]) => id), ['piano', 'phrase', 'alpha', 'espace']);
  assert.deepEqual(classerApps(catalogue, 'pret').toutes.map(([id]) => id), ['phrase']);
  const groupes = groupesAlphabetiques(classerApps(catalogue).toutes);
  assert.deepEqual([...groupes.keys()], ['A', 'E', 'P', '#']);
  assert.deepEqual(groupes.get('P').map(([id]) => id), ['piano', 'phrase']);
  assert.deepEqual(groupes.get('#').map(([id]) => id), ['numero']);
});

test('la recherche respecte la session et le commutateur des pages privées', () => {
  const ids = (q, options) => resultatsRecherche(disposition, q, options).map(({ id }) => id);
  for (const options of [{}, { privees: true }, { session: true }]) {
    assert.deepEqual(new Set(ids('ecran', options)), new Set(['publique', 'libre', 'outils', 'dossier']));
    assert.deepEqual(ids('page 2', options), []);
    assert.deepEqual(ids('prive.exemple.test', options), []);
  }
  assert.deepEqual(ids('ecran prive', { session: true, privees: true }), ['privee']);
  assert.deepEqual(ids('ecran serveur', { session: true, privees: true }), ['prive']);
});

test('la recherche propose les chemins de Réglages uniquement pendant une session', () => {
  for (const [requete, id, chemin] of [
    ['Accessibilite', 'accessibilite', ['Accessibilité']],
    ['Salons Discord', 'notifications/discord', ['Notifications', 'Salons Discord']],
  ]) {
    assert.deepEqual(sectionsRecherche(disposition, requete, { privees: true }).reglages, []);
    const [reglage] = sectionsRecherche(disposition, requete, { session: true }).reglages;
    assert.equal(reglage.id, id);
    assert.deepEqual(reglage.chemin, chemin);
  }
});

test('le catalogue du public garde les références publiques et range les catégories en français', () => {
  const catalogue = appsVisibles(disposition);
  assert.deepEqual(catalogue.map(([id]) => id), ['publique', 'libre', 'dossier']);
  assert.deepEqual(categoriser([['plex', apps.publique], ...catalogue]).map(({ nom }) => nom), ['Jeux et médias', 'Autres']);
  definirModules(['fichiers']);
  assert.deepEqual(resultatsRecherche(disposition, 'fichiers'), []);
  assert.equal(resultatsRecherche(disposition, 'fichiers', { session: true, privees: true })[0].id, 'systeme:fichiers');
  definirModules([]);
  assert.deepEqual(resultatsRecherche(disposition, 'fichiers', { session: true, privees: true }), []);
});

test('la recherche regroupe les apps et les liens configurés et conserve les préférences', () => {
  const sections = sectionsRecherche(disposition, 'ecran');
  assert.equal(sections.meilleurs[0].type, 'App');
  assert.ok(sections.apps.some(({ id }) => id === 'publique'));
  assert.ok(sections.sites.some(({ id }) => id === 'publique'));
  assert.deepEqual(sectionsRecherche(disposition, 'public.exemple.test').sites.map(({ id }) => id), ['publique']);
  const restreinte = { ...disposition, reglages: { recherche: { apps: false, pages: false } } };
  assert.deepEqual(resultatsRecherche(restreinte, 'écran'), []);
});

test('le Dock sélectionne les trois récentes autorisées dans l’ordre de dernière ouverture', () => {
  assert.deepEqual(appsRecentes(new Set(['a', 'b', 'c', 'd', 'e']), ['e'],
    ['e', 'd', 'invisible', 'd', 'c', 'b', 'a']), ['d', 'c', 'b']);
});

test('les raccourcis de recherche ignorent la saisie, la composition et les répétitions', () => {
  assert.equal(raccourciRecherche({ key: '/' }), true);
  assert.equal(raccourciRecherche({ code: 'Space', ctrlKey: true }), true);
  assert.equal(raccourciRecherche({ code: 'Space', metaKey: true }), true);
  for (const event of [{ repeat: true }, { isComposing: true }, { defaultPrevented: true }, { target: { closest: () => true } }]) {
    assert.equal(raccourciRecherche({ key: '/', ...event }), false);
    assert.equal(raccourciRecherche({ code: 'Space', metaKey: true, ...event }), false);
  }
});

test('une app masquée quitte les résultats, sites et suggestions de la recherche', () => {
  const d = { ...disposition, reglages: { recherche: { suggestions: 3, appsMasquees: ['publique'] } } };
  const sections = sectionsRecherche(d, 'Écran public');
  for (const nom of ['meilleurs', 'apps', 'sites', 'suggestions']) {
    assert.ok(sections[nom].every(entree => entree.id !== 'publique'), nom);
  }
  assert.ok(appsVisibles(d).some(([id]) => id === 'publique'));
});

test('un masquage s’applique aux apps natives et à leurs entrées de recherche', () => {
  const options = { session: true, privees: true };
  const id = 'reglages';
  assert.ok(sectionsRecherche(disposition, 'réglages', options).apps.some(a => a.app.systeme === id));
  const d = { ...disposition, reglages: { recherche: { appsMasquees: [id] } } };
  assert.ok(sectionsRecherche(d, 'réglages', options).apps.every(a => a.app.systeme !== id));
});

function stockageFictif(t, donnees) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: nom => donnees.get(nom), setItem: (nom, valeur) => donnees.set(nom, valeur), removeItem: nom => donnees.delete(nom),
  } });
  t.after(() => {
    definirSessionMemoire(false);
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
}

test('les recherches privées disparaissent au verrouillage et au changement de session', (t) => {
  const cle = 'nexus-recherches-recentes';
  const donnees = new Map([[cle + '-privees', '["ancienne"]']]);
  stockageFictif(t, donnees);
  memoriser('publique', false);
  definirSessionMemoire(true);
  assert.deepEqual(lireRecentes(true), []);
  assert.equal(donnees.has(cle + '-privees'), false);
  memoriser('Écran', true);
  memoriser(' ecran ', true);
  assert.deepEqual(lireRecentes(true), ['ecran']);
  assert.deepEqual([...donnees], [[cle, '["publique"]']]);
  viderMemoirePrivee();
  assert.deepEqual(lireRecentes(true), []);
  memoriser('première session', true);
  definirSessionMemoire(true, true);
  assert.deepEqual(lireRecentes(true), []);
  memoriser('seconde session', true);
  definirSessionMemoire(false);
  assert.deepEqual(lireRecentes(true), []);
  assert.deepEqual(lireRecentes(false), ['publique']);
});

test('la recherche privée reste bornée même si le navigateur refuse le stockage', (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('refus'); } });
  definirSessionMemoire(true);
  t.after(() => {
    definirSessionMemoire(false);
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  memoriser('publique', false);
  assert.deepEqual(lireRecentes(false), []);
  for (let i = 0; i < 10; i++) memoriser(String(i).repeat(110), true);
  assert.deepEqual(lireRecentes(true), Array.from('98765432', chiffre => chiffre.repeat(100)));
});

test('Dock et suggestions séparent le visiteur, deux sessions et les anciennes ouvertures communes', (t) => {
  const donnees = new Map([['nexus-apps-recentes', '["ancienne"]'], ['nexus-usage-apps', '{"/ancienne":3}']]);
  stockageFictif(t, donnees);
  const ids = new Set(['ancienne', 'publique', 'alpha', 'beta']);
  const liste = [...ids].map(id => [id, { href: '/' + id }]);
  const ouvrir = id => { noterAppRecente(id); compterOuverture('/' + id); };
  const verifier = attendues => {
    assert.deepEqual(appsRecentes(ids, []), attendues);
    assert.deepEqual(suggestions(liste).map(([id]) => id), attendues);
  };
  viderMemoirePrivee();
  verifier([]);
  assert.equal(donnees.size, 0);
  ouvrir('publique');
  verifier(['publique']);
  const visiteur = [...donnees];
  definirSessionMemoire(true);
  verifier([]);
  ouvrir('alpha');
  verifier(['alpha']);
  viderMemoirePrivee();
  verifier([]);
  ouvrir('alpha');
  definirSessionMemoire(true, true);
  verifier([]);
  ouvrir('beta');
  verifier(['beta']);
  assert.deepEqual([...donnees], visiteur);
  definirSessionMemoire(false);
  verifier(['publique']);
});

test('la mémoire privée limite les récentes à douze et le classement à quarante', (t) => {
  stockageFictif(t, new Map());
  definirSessionMemoire(true);
  const liste = Array.from({ length: 45 }, (_, i) => [String(i), { href: '/' + i }]);
  for (const [id, app] of liste) { noterAppRecente(id); compterOuverture(app.href); }
  const ids = new Set(liste.map(([id]) => id));
  assert.deepEqual(appsRecentes(ids, []), ['44', '43', '42']);
  assert.deepEqual(appsRecentes(ids, [...ids].slice(-12)), []);
  assert.equal(suggestions(liste, undefined, 45).length, 40);
});
