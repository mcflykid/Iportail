import test from 'node:test';
import assert from 'node:assert/strict';
import '../../../test/charger-interface.mjs';
import { redirigerReseauHistorique } from '../../../web/public/modules-apps.js';
import { reglagesCorrespondants } from '../../../web/public/recherche-reglages.js';
import { appsNativesVisibles } from '../../../web/public/affichage.js';
import { definirModules } from '../../../web/public/modules-apps.js';

// Disposition fictive : les emplacements sont ceux d’une ancienne installation, sans donnée réelle.
const systeme = (id, col) => ({ type: 'systeme', id, col, lig: 2, w: 1, h: 1 });
const ancienne = (elements, extra = {}) => ({
  dock: ['reglages'], apps: { reglages: { label: 'Réglages', systeme: 'reglages' } },
  dossiers: {}, pages: [{ id: 'privee', prive: true, elements }], ...extra,
});
const ids = (d) => d.pages.flatMap((p) => p.elements).filter((e) => e.type === 'systeme').map((e) => e.id);

test('Réseau seul placé : son emplacement devient Freebox et ouvre la rubrique Réseau', () => {
  const source = ancienne([systeme('reseau', 3)]);
  const avant = JSON.stringify(source);
  const vue = redirigerReseauHistorique(source);
  assert.equal(JSON.stringify(source), avant, 'le modèle conservé sur disque n’est pas réécrit');
  const [element] = vue.pages[0].elements;
  assert.deepEqual([element.id, element.ancienId, element.rubriqueFreebox, element.col, element.lig], ['freebox', 'reseau', 'Réseau', 3, 2]);
});

test('Réseau et Freebox placés : un seul emplacement, celui de Freebox, sans perdre les autres éléments', () => {
  const vue = redirigerReseauHistorique(ancienne([systeme('reseau', 1), systeme('freebox', 4), systeme('synology', 5)]));
  assert.deepEqual(ids(vue), ['freebox', 'synology']);
  assert.equal(vue.pages[0].elements.find((e) => e.id === 'freebox').col, 4, 'l’emplacement Freebox existant est conservé');
  assert.equal(vue.pages[0].elements.find((e) => e.id === 'freebox').rubriqueFreebox, undefined);
});

test('plusieurs raccourcis Réseau : un seul reste, converti', () => {
  const vue = redirigerReseauHistorique(ancienne([systeme('reseau', 0), systeme('reseau', 1)]));
  assert.deepEqual(ids(vue), ['freebox']);
});

test('Dock : Réseau seul devient Freebox (rubrique Réseau), Freebox déjà présente évite le doublon', () => {
  const apps = { reseau: { label: 'Réseau', systeme: 'reseau' } };
  const seul = redirigerReseauHistorique(ancienne([], { dock: ['reglages', 'reseau'], apps }));
  assert.deepEqual(seul.dock, ['reglages', 'freebox']);
  assert.equal(seul.freeboxReseauDock, true);
  assert.equal(seul.apps.freebox.systeme, 'freebox', 'l’icône du Dock a une entrée Freebox');
  assert.equal('reseau' in seul.apps, false, 'plus de seconde icône dans la Bibliothèque');
  const deux = redirigerReseauHistorique(ancienne([], { dock: ['reseau', 'freebox'],
    apps: { ...apps, freebox: { label: 'Freebox', systeme: 'freebox' } } }));
  assert.deepEqual(deux.dock, ['freebox']);
  assert.equal(deux.freeboxReseauDock, false);
});

test('Dossier : le raccourci Réseau se convertit en Freebox sans vider ni perdre le dossier', () => {
  const apps = { reseau: { label: 'Réseau', systeme: 'reseau', icone: 'x' }, plex: { label: 'Plex' } };
  const base = ancienne([{ type: 'dossier', id: 'outils', col: 0, lig: 0, w: 1, h: 1 }],
    { apps, dossiers: { outils: { label: 'Outils', enfants: ['plex', 'reseau'] } } });
  const vue = redirigerReseauHistorique(base);
  assert.deepEqual(vue.dossiers.outils.enfants, ['plex', 'freebox']);
  assert.equal(vue.apps.freebox.rubriqueFreebox, 'Réseau');
  const seul = redirigerReseauHistorique({ ...base, dossiers: { outils: { label: 'Outils', enfants: ['reseau'] } } });
  assert.deepEqual(seul.dossiers.outils.enfants, ['freebox'], 'un dossier qui ne contenait que Réseau garde son contenu');
  const doublon = redirigerReseauHistorique({ ...base, pages: [{ id: 'p', prive: true, elements: [systeme('freebox', 2), ...base.pages[0].elements] }] });
  assert.deepEqual(doublon.dossiers.outils.enfants, ['plex']);
});

test('aucun emplacement n’est supprimé sans équivalent et le résultat est stable', () => {
  const cas = [[systeme('reseau', 0)], [systeme('reseau', 0), systeme('freebox', 1)], [systeme('freebox', 1)], []];
  for (const elements of cas) {
    for (const dock of [['reglages'], ['reglages', 'reseau']]) {
      const source = ancienne(elements, { dock, apps: { reseau: { label: 'Réseau', systeme: 'reseau' }, freebox: { label: 'Freebox', systeme: 'freebox' } } });
      const vue = redirigerReseauHistorique(source);
      const places = (d) => [...d.dock.filter((id) => id === 'freebox'), ...ids(d).filter((id) => id === 'freebox')];
      const avaitReseau = elements.some((e) => e.id === 'reseau') || dock.includes('reseau');
      if (avaitReseau || places(source).length) assert.equal(places(vue).length, 1, 'une seule icône Freebox');
      assert.equal(ids(vue).includes('reseau') || vue.dock.includes('reseau'), false);
      assert.deepEqual(redirigerReseauHistorique(vue), vue, 'deuxième passage sans effet');
    }
  }
});

test('la Bibliothèque ne propose plus Réseau mais garde Freebox', () => {
  definirModules(['freebox', 'synology', 'serveur']);
  const natives = appsNativesVisibles({ session: true, privees: true }).map(([id]) => id);
  assert.ok(natives.includes('systeme:freebox'));
  assert.equal(natives.includes('systeme:reseau'), false);
});

test('la recherche « réseau » mène à Freebox › Réseau, uniquement en session privée', () => {
  const [resultat] = reglagesCorrespondants('réseau', { session: true, privees: true });
  assert.deepEqual(resultat.chemin, ['Freebox', 'Réseau']);
  assert.equal(resultat.section, 'reseau', 'l’ancienne cible reste reconnue par ouvrirReglages, qui la renvoie vers Freebox');
  assert.equal(reglagesCorrespondants('réseau', { session: true, privees: false }).some((r) => r.section === 'reseau'), false);
  assert.deepEqual(reglagesCorrespondants('réseau', { session: false }), []);
});

test('la fenêtre Freebox expose la rubrique Réseau comme entrée principale', async () => {
  const { SECTIONS, destination } = await import('../portail/freebox.js');
  assert.deepEqual(SECTIONS, ['Aperçu', 'Appareils', 'Wi-Fi', 'Appels', 'Avancé']);
  // Aucun ancien nom ne perd sa destination (raccourcis et recherche enregistrés).
  assert.deepEqual(['Réseau', 'DHCP', 'Redirections', 'Switch', 'Maison', 'toString'].map(destination),
    [['Appareils'], ['Avancé', 'DHCP'], ['Avancé', 'Redirections'], ['Avancé', 'Switch'], ['Aperçu', 'Maison'], null]);
});
