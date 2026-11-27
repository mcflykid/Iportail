// Tâche 137 : variantes rapides des widgets et piles refaites (règles pures + validation serveur).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { configPourVariante, tailleAdaptee, variantesDuWidget } from '../web/public/variantes-widgets.js';
import { actionsContextuelles } from '../web/public/menu-contextuel.js';
import { valider } from '../server/disposition.js';

const defaut = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
const copie = (x) => JSON.parse(JSON.stringify(x));

// Disposition d'essai : la page publique d'origine + une page privée qui ne porte que le widget testé.
function avecWidget(id, widget, w, h) {
  const d = copie(defaut);
  d.widgets[id] = widget;
  const publique = copie(d.pages.find((p) => !p.prive));
  publique.elements = publique.elements.filter((e) => e.id !== id);
  d.pages = [publique, { id: 'essai', prive: true, elements: [{ type: 'widget', id, col: 0, lig: 0, w, h }] }];
  return d;
}
const tailleDe = (liste, courante) => tailleAdaptee(liste, courante);

test('chaque widget à variantes expose sa liste, y compris la Freebox et le Synology « appareil »', () => {
  const nexus = variantesDuWidget(defaut.widgets['serveur-nexus']);
  assert.ok(nexus.options.length >= 5 && nexus.options[0].id === '');
  assert.ok(variantesDuWidget({ type: 'horloge', config: { fuseau: 'Europe/Paris', style: 'analogique' } }).options.some((o) => o.id === 'mondiale'));
  assert.deepEqual(variantesDuWidget({ type: 'meteo', config: {} }).options.map((o) => o.id), ['', 'actuelle', 'heures', 'jours']);
  assert.deepEqual(variantesDuWidget({ type: 'disques', config: { source: 'nexus' } }).options.map((o) => o.id), ['', 'nexus', 'synology']);
  // Bug d'origine : la carte Freebox (type prive-appareil) n'offrait aucune variante.
  const freebox = variantesDuWidget(defaut.widgets['app-freebox']);
  assert.deepEqual(freebox.options.map((o) => o.id), ['', 'freebox-debits', 'freebox-thermique', 'freebox-stockage', 'freebox-appareils']);
  assert.deepEqual(variantesDuWidget(defaut.widgets['app-synology']).options.map((o) => o.id).slice(0, 2), ['', 'synology-resume']);
  assert.deepEqual(variantesDuWidget(defaut.widgets['serveur-freebox']).options.map((o) => o.id)[1], 'freebox-debits');
  // Les consoles n'ont pas de variantes déclarées : seulement des formats.
  assert.equal(variantesDuWidget(defaut.widgets['app-xbox']), null);
  assert.equal(variantesDuWidget({ type: 'sorties', config: {} }), null);
});

test('la taille est ramenée à un format valide de la variante', () => {
  assert.deepEqual(tailleDe([[2, 2], [4, 2]], { w: 4, h: 2 }), [4, 2]);
  assert.deepEqual(tailleDe([[4, 4], [6, 4]], { w: 4, h: 2 }), [4, 4]);
  assert.deepEqual(tailleDe([[4, 2], [4, 4]], { w: 2, h: 2 }), [4, 2]);
  assert.deepEqual(tailleDe([[6, 4]], { w: 2, h: 2 }), [6, 4]);
  assert.equal(tailleAdaptee([[6, 4]], { w: 2, h: 2 }, 4), null);
});

test('chaque variante de chaque type concerné donne une disposition acceptée par le serveur', () => {
  const cas = [
    ['horloge', defaut.widgets.horloge],
    ['meteo', defaut.widgets.meteo],
    ['disques-nexus', defaut.widgets['disques-nexus']],
    ['serveur-nexus', defaut.widgets['serveur-nexus']],
    ['serveur-synology', defaut.widgets['serveur-synology']],
    ['serveur-freebox', defaut.widgets['serveur-freebox']],
    ['app-freebox', defaut.widgets['app-freebox']],
    ['app-synology', defaut.widgets['app-synology']],
  ];
  let essais = 0;
  for (const [id, widget] of cas) {
    for (const option of variantesDuWidget(widget).options) {
      const suite = configPourVariante(widget, option.id);
      assert.ok(suite, `${id} / ${option.id}`);
      const [w, h] = tailleDe(option.tailles, { w: 4, h: 2 });
      const d = avecWidget(id, { ...widget, ...suite }, w, h);
      const r = valider(d);
      assert.equal(r.ok, true, `${id} / ${option.id || 'classique'} : ${r.erreurs?.join(' | ')}`);
      essais++;
    }
  }
  assert.ok(essais > 30);
});

test('une variante inconnue est refusée et la config d’origine n’est pas modifiée', () => {
  const widget = copie(defaut.widgets['app-freebox']);
  assert.equal(configPourVariante(widget, 'nexus-resume'), null);
  assert.deepEqual(widget, defaut.widgets['app-freebox']);
  const suite = configPourVariante(widget, 'freebox-debits');
  assert.deepEqual(suite, { type: 'prive-serveur', config: { machine: 'freebox', variante: 'freebox-debits' } });
});

test('la bascule d’horloge conserve un fuseau valide et la clé « app »', () => {
  const horloge = { type: 'horloge', label: 'H', config: { fuseau: 'Europe/Paris', style: 'analogique', app: 'aucune' } };
  const mondiale = configPourVariante(horloge, 'mondiale');
  assert.equal(mondiale.config.app, 'aucune');
  assert.equal(mondiale.config.fuseaux.length, 3);
  const retour = configPourVariante({ ...horloge, config: mondiale.config }, '');
  assert.equal(retour.config.fuseau, 'Europe/Paris');
  assert.equal(retour.config.fuseaux, undefined);
});

test('le menu contextuel d’un widget propose Variante (coche) et Empiler avec…', () => {
  const appels = [];
  const actions = actionsContextuelles({ session: true, type: 'widget', changer: (...a) => appels.push(a), empilable: true,
    variantes: [{ id: '', texte: 'Classique', coche: true }, { id: 'jours', texte: 'Cinq jours', coche: false }] });
  assert.deepEqual(actions.map((a) => a.texte), ['Variante', 'Modifier le widget', 'Empiler avec…', 'Modifier l’écran d’accueil', 'Supprimer le widget']);
  assert.deepEqual(actions[0].enfants.map((a) => [a.texte, a.coche]), [['Classique', true], ['Cinq jours', false]]);
  actions[0].enfants[1].action(); actions[2].action();
  assert.deepEqual(appels, [['variante', 'jours'], ['empiler']]);
  const sans = actionsContextuelles({ session: true, type: 'widget', changer() {}, variantes: [{ id: '', texte: 'Seule', coche: true }] });
  assert.ok(!sans.some((a) => a.texte === 'Variante' || a.texte === 'Empiler avec…'));
  assert.ok(!actionsContextuelles({ session: false, type: 'widget', variantes: [{ id: 'a', texte: 'A' }, { id: 'b', texte: 'B' }] }).some((a) => a.texte === 'Variante'));
});

test('le menu d’une pile propose Modifier, Ajouter, Dépiler et Supprimer', () => {
  const appels = [];
  const actions = actionsContextuelles({ session: true, type: 'pile', changer: (...a) => appels.push(a) });
  assert.deepEqual(actions.map((a) => a.texte),
    ['Modifier la pile', 'Ajouter un widget à la pile…', 'Dépiler', 'Modifier l’écran d’accueil', 'Supprimer la pile']);
  actions[2].action();
  assert.deepEqual(appels, [['depiler']]);
});

test('la validation serveur refuse une pile aux tailles incompatibles et une pile privée sur page publique', () => {
  const d = copie(defaut);
  const publique = d.pages.find((p) => !p.prive);
  d.widgets.a = { type: 'prive-camera', label: 'A', config: {} };
  d.widgets.b = { type: 'prive-camera', label: 'B', config: {} };
  d.piles = { pile1: { label: 'Pile', widgets: ['a', 'b'], auto: false, secondes: 10 } };
  const privee = { id: 'priv', prive: true, elements: [{ type: 'pile', id: 'pile1', col: 0, lig: 0, w: 4, h: 2 }] };
  d.pages = [publique, privee];
  publique.elements = publique.elements.filter((e) => !['pile', 'widget'].includes(e.type) || !['a', 'b'].includes(e.id));
  assert.equal(valider(d).ok, true);
  privee.elements[0].w = 3; privee.elements[0].h = 2;   // ce format ne convient à aucun des deux widgets caméra
  assert.equal(valider(d).ok, false, 'tailles incompatibles');
  privee.elements[0].w = 4; privee.elements[0].h = 2;
  d.pages = [{ ...publique, elements: [{ type: 'pile', id: 'pile1', col: 0, lig: 0, w: 4, h: 2 }] }, { id: 'v', prive: true, elements: [] }];
  assert.equal(valider(d).ok, false, 'un widget privé ne peut pas être dans une pile de page publique');
});
