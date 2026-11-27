import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionsContextuelles } from '../web/public/menu-contextuel.js';

test('les commandes administratives du menu dépendent de la session et du type', () => {
  const ouvrir = () => {};
  assert.deepEqual(actionsContextuelles({ session: false, ouvrir }), [{ texte: 'Ouvrir', action: ouvrir }]);
  assert.deepEqual(actionsContextuelles({ session: false }), []);
  const appels = [];
  const actions = actionsContextuelles({ session: true, type: 'widget', tailles: [{ w: 2, h: 2, coche: true }, { w: 4, h: 2, coche: false }], changer: (...a) => appels.push(a) });
  assert.deepEqual(actions.map((a) => a.texte), ['Taille', 'Modifier le widget', 'Modifier l’écran d’accueil', 'Supprimer le widget']);
  // La taille est une rangée de pictogrammes (formats triés du plus petit au plus grand), pas un sous-menu.
  assert.deepEqual(actions[0].formats.map((a) => [a.texte, a.coche]), [['Petit', true], ['Moyen', false]]);
  actions[0].formats[1].action();
  assert.equal(actions[3].danger, true);
  actions[3].action();
  assert.deepEqual(appels, [['taille', [4, 2]], ['retirer']]);
});

test('une app range ses commandes d’édition dans « Options › », après les fenêtres et les raccourcis', () => {
  const restaurer = () => {};
  const changer = () => {};
  const actions = actionsContextuelles({ session: true, type: 'app', changer,
    fenetres: [{ texte: 'Calendrier', action: restaurer }] });
  assert.deepEqual(actions.map((a) => a.texte), ['Calendrier', 'Options']);
  assert.equal(actions[0].groupe, 'Fenêtres ouvertes');
  assert.equal(actions[0].action, restaurer);
  assert.deepEqual(actions[1].enfants.map((a) => [a.texte, Boolean(a.danger)]),
    [['Modifier l’écran d’accueil', false], ["Supprimer l’app", true]]);
  // Une app non supprimable (Réglages) garde seulement « Modifier l'écran d'accueil » dans Options.
  const reglages = actionsContextuelles({ session: true, type: 'systeme', changer, supprimable: false });
  assert.deepEqual(reglages.map((a) => a.texte), ['Options']);
  assert.deepEqual(reglages[0].enfants.map((a) => a.texte), ['Modifier l’écran d’accueil']);
});

test('les raccourcis propres à l’app passent entre les fenêtres et « Options › », sans session ils disparaissent', () => {
  const ouvrir = () => {}, alertes = () => {};
  const actions = actionsContextuelles({ session: true, type: 'systeme', ouvrir, changer() {}, supprimable: false,
    raccourcis: [{ texte: 'Notifications', action: alertes }, { texte: 'Réseau', action: () => {} }] });
  assert.deepEqual(actions.map((a) => a.texte), ['Ouvrir', 'Notifications', 'Réseau', 'Options']);
  assert.equal(actions[1].separe, true);
  assert.equal(actions[2].separe, false);
  assert.equal(actions[3].separe, true);
  assert.deepEqual(actionsContextuelles({ session: false, ouvrir, raccourcis: [{ texte: 'Réseau' }] }).map((a) => a.texte), ['Ouvrir']);
});

test('les dossiers et les piles ont leurs commandes propres', () => {
  const changer = () => {};
  const liste = (type) => actionsContextuelles({ session: true, type, changer }).map((a) => a.texte);
  assert.deepEqual(liste('dossier'), ['Renommer', 'Modifier l’écran d’accueil', 'Supprimer le dossier']);
  assert.deepEqual(liste('pile'), ['Modifier la pile', 'Ajouter un widget à la pile…', 'Dépiler', 'Modifier l’écran d’accueil', 'Supprimer la pile']);
});
