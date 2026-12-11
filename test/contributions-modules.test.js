import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { creerContributionsModules, normaliserContributionsModule, notifierModule, projectionContributionsModulesNormalisee } from '../server/prive/contributions-modules.js';
import { creerReceptionNotificationsModules } from '../server/supervision/contributions-modules.js';
import { creerSupervision } from '../server/supervision/index.js';

const modules = new Map([
  ['airvpn', { id: 'airvpn', portee: 'privee', reglages: [
    { id: 'compte', titre: 'Compte AirVPN', motsCles: ['vpn', 'abonnement'], portee: 'privee', entree: 'airvpn' },
  ] }],
  ['freebox', { id: 'freebox', portee: 'privee', notifications: [
    { type: 'freebox', libelle: 'Freebox', destination: 'freebox', detail: { type: 'texte', max: 80 } },
  ] }],
  ['visiteur', { id: 'visiteur', portee: 'publique', reglages: [
    { id: 'affichage', titre: 'Affichage public', motsCles: ['affichage'], portee: 'publique', entree: 'visiteur' },
  ] }],
]);

test('les contributions de réglages sont bornées et filtrées selon les modules actifs et leur portée', () => {
  const contributions = creerContributionsModules(modules, ['airvpn', 'visiteur'], { role: 'public' });
  assert.deepEqual(contributions.reglages, [{
    module: 'visiteur', id: 'affichage', titre: 'Affichage public', motsCles: ['affichage'],
    portee: 'publique', entree: 'visiteur',
  }]);
  assert.deepEqual(contributions.notifications, {});
});

test('les déclarations invalides sont refusées sans assouplir les champs autorisés', () => {
  for (const contribution of [
    { reglages: [{ id: '../x', titre: 'Réglages', motsCles: [], portee: 'privee', entree: 'airvpn' }] },
    { reglages: [{ id: 'compte', titre: 'x'.repeat(61), motsCles: [], portee: 'privee', entree: 'airvpn' }] },
    { reglages: [{ id: 'compte', titre: 'Compte', motsCles: [], portee: 'publique', entree: 'airvpn' }] },
    { notifications: [{ type: 'freebox', libelle: 'x'.repeat(61), destination: 'freebox', detail: { type: 'texte', max: 500 } }] },
    { notifications: [{ type: 'freebox', libelle: 'Freebox', destination: 'inconnu', detail: null }] },
    { notifications: [{ type: 'freebox', libelle: 'Freebox', destination: 'freebox', detail: Object.assign(Object.create({ max: 80 }), { type: 'texte' }) }] },
    { reglages: [{ id: 'compte', titre: 'Compte', motsCles: [], portee: 'privee', entree: 'freebox' }] },
  ]) {
    assert.equal(normaliserContributionsModule({ id: 'airvpn', portee: 'privee', ...contribution }), null);
  }
});

test('un manifeste est normalisé sans registre et toute déclaration invalide est ignorée sans exception', () => {
  assert.equal(normaliserContributionsModule({ ...modules.get('airvpn'), notifications: [{ type: 'x', destination: 'autre' }] }), null);
  const heritee = Object.assign(Object.create({ id: 'herite' }), modules.get('freebox'));
  assert.equal(normaliserContributionsModule(heritee), null);
  assert.deepEqual(normaliserContributionsModule({ id: 'simple', portee: 'privee' }), { module: 'simple', reglages: [], notifications: {} });
});

test('l’agrégateur n’accepte que les contributions du manifeste normalisées et liées à son ID', () => {
  const normalisees = normaliserContributionsModule(modules.get('freebox'));
  const manifestes = new Map([
    ['freebox', { ...modules.get('freebox'), contributions: normalisees }],
    ['airvpn', { ...modules.get('airvpn'), contributions: { ...normalisees, module: 'airvpn' } }],
  ]);
  const projection = creerContributionsModules(manifestes, ['freebox', 'airvpn']);
  assert.equal(projectionContributionsModulesNormalisee(projection), true);
  assert.deepEqual(projection.notifications, { freebox: { freebox: normalisees.notifications.freebox } });
});

test('les collisions de types sont écartées au lieu de faire échouer la projection', () => {
  const manifestes = new Map([
    ['freebox', { ...modules.get('freebox'), notifications: [{ type: 'commun', libelle: 'A', destination: 'freebox', detail: null }] }],
    ['airvpn', { ...modules.get('airvpn'), notifications: [{ type: 'commun', libelle: 'B', destination: 'airvpn', detail: null }] }],
  ]);
  const contributions = creerContributionsModules(manifestes, ['freebox', 'airvpn']);
  assert.deepEqual(contributions.notifications, {});
});

test('notifierModule n’accepte que les types déclarés et un détail de forme et taille bornées', () => {
  const contribution = creerContributionsModules(modules, ['freebox']).notifications.freebox;
  const appels = [];
  const notifier = notifierModule('freebox', contribution, (...args) => appels.push(args));
  assert.equal(notifier('freebox', 'Wi-Fi indisponible'), true);
  assert.equal(notifier('autre', 'Wi-Fi indisponible'), false);
  assert.equal(notifier('freebox', 'x'.repeat(81)), false);
  assert.equal(notifier('freebox', { secret: 'valeur' }), false);
  assert.deepEqual(appels, [['freebox', 'Wi-Fi indisponible']]);
});

test('la réception supervision authentifie l’app propriétaire et borne le détail', () => {
  const appels = [];
  const declarations = creerContributionsModules(modules, ['freebox']).notifications.freebox;
  const recevoir = creerReceptionNotificationsModules({
    id: 'freebox', declarations,
    notifier: (notification) => appels.push(notification),
  });
  assert.equal(recevoir('freebox', 'Wi-Fi indisponible'), true);
  assert.equal(recevoir('autre', null), false);
  assert.equal(recevoir('freebox', 'x'.repeat(101)), false);
  assert.equal(creerReceptionNotificationsModules({ id: 'airvpn', declarations, notifier: () => {} })('freebox', null), false);
  assert.equal(appels.length, 1);
  assert.deepEqual(appels[0], { module: 'freebox', type: 'freebox', libelle: 'Freebox', destination: 'freebox', detail: 'Wi-Fi indisponible' });
});

test('supervision persiste les notifications module dans le centre existant et déduplique', () => {
  const modulesCentre = new Map(modules);
  modulesCentre.set('freebox', { ...modules.get('freebox'), notifications: [
    { type: 'freebox', libelle: 'Freebox', destination: 'freebox', detail: null },
  ] });
  const contributions = creerContributionsModules(modulesCentre, ['freebox']);
  const maintenant = 1_800_000_000_000;
  const supervision = creerSupervision({ fichier: ':memory:', alertes: { freebox: 'freebox' },
    horloge: () => maintenant, envoyer: async () => ({ livre: true }), collecter: async () => ({}),
    acheminement: () => ({ centre: true, banniere: true, alias: null }), contributionsModules: contributions });
  try {
    assert.equal(supervision.notifierModule('freebox', 'freebox', null), true);
    assert.equal(supervision.notifierModule('freebox', 'freebox', null), false, 'le centre déduplique l’événement récent');
    assert.equal(supervision.notifierModule('freebox', 'type-inconnu', null), false);
    assert.deepEqual(supervision.lireNotificationsCentre().map(({ type, titre, banniere }) => [type, titre, banniere]), [
      ['freebox', 'Freebox', true],
    ]);
  } finally { supervision.fermer(); }
});

test('supervision réévalue les contributions au moment où le module notifie', () => {
  const modulesCentre = new Map(modules);
  modulesCentre.set('freebox', { ...modules.get('freebox'), notifications: [
    { type: 'freebox', libelle: 'Freebox', destination: 'freebox', detail: null },
  ] });
  let actif = false;
  const supervision = creerSupervision({ fichier: ':memory:', alertes: { freebox: 'freebox' },
    horloge: () => 1_800_000_000_000, envoyer: async () => ({ livre: true }), collecter: async () => ({}),
    acheminement: () => ({ centre: true, banniere: true, alias: null }),
    contributionsModules: () => creerContributionsModules(modulesCentre, actif ? ['freebox'] : []),
  });
  try {
    assert.equal(supervision.notifierModule('freebox', 'freebox', null), false);
    actif = true;
    assert.equal(supervision.notifierModule('freebox', 'freebox', null), true);
  } finally { supervision.fermer(); }
});

test('AirVPN et Freebox fournissent leurs réglages et notifications depuis les manifestes', () => {
  const racine = join(import.meta.dirname, '..', 'modules');
  const manifestes = new Map(readdirSync(racine, { withFileTypes: true }).filter((entree) => entree.isDirectory())
    .map(({ name }) => [name, JSON.parse(readFileSync(join(racine, name, 'manifest.json'), 'utf8'))]));
  const contributions = creerContributionsModules(manifestes, ['airvpn', 'freebox']);
  assert.ok(contributions.reglages.some(({ module, entree }) => module === 'airvpn' && entree === 'airvpn'));
  assert.equal(contributions.notifications.freebox.freebox.destination, 'freebox');
});
