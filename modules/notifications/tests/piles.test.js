import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';

const doublures = {
  'fenetres.js': 'export const equiperFenetre = () => {}, fermerFenetreReduite = () => {}, restaurerFenetre = () => false;',
  'barre-app.js': 'export const actionBarre = () => null, equiperBarreApp = (barre) => barre;',
  'connexion.js': 'export const lireCsrf = () => "fictif", etat = async () => null, api = (...args) => globalThis.apiNotifications(...args);',
  'region.js': 'export const fuseauReglages = () => "Europe/Paris";',
  'icones-apps.js': 'export const ICONES_APPS = {}, ICONES_SYSTEME = {}, cheminIconeSysteme = () => "", imageIconeApp = () => null;',
  'notifications-apps.js': 'export const ALIAS_APPS = {}, appLiee = () => null, destination = () => null;',
};
const hooks = registerHooks({ resolve(specifier, contexte, suivant) {
  if (!specifier.startsWith('/app/')) return suivant(specifier, contexte);
  const fichier = specifier.slice('/app/'.length);
  return { shortCircuit: true, url: doublures[fichier] ? 'data:text/javascript,' + encodeURIComponent(doublures[fichier])
    : new URL('../../../web/public/' + fichier, import.meta.url).href };
} });
const { ouvrirApp } = await import('../portail/notifications.js');
hooks.deregister();

class Element extends EventTarget {
  attributs = new Map();
  enfants = [];
  dataset = {};
  classList = { contains: () => false };
  isConnected = true;
  setAttribute(nom, valeur) {
    this.attributs.set(nom, valeur);
    if (nom === 'data-focus') this.dataset.focus = valeur;
  }
  getAttribute(nom) { return this.attributs.get(nom) ?? null; }
  hasAttribute(nom) { return this.attributs.has(nom); }
  toggleAttribute(nom, actif) { if (actif) this.setAttribute(nom, ''); else this.attributs.delete(nom); }
  append(...enfants) { this.enfants.push(...enfants); }
  replaceChildren(...enfants) { if (this.contains(document.activeElement)) document.activeElement = document.body; this.enfants = enfants; this.rempli = enfants; }
  contains(noeud) { return noeud === this || this.enfants.some((e) => e?.contains?.(noeud)); }
  focus() { document.activeElement = this; }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
  remove() { this.isConnected = false; }
  click() { this.dispatchEvent(new Event('click')); }
  *parcourir() { yield this; for (const e of this.enfants) if (e instanceof Element) yield* e.parcourir(); }
  querySelector(selecteur) {
    const focus = /^\[data-focus="(.*)"\]$/.exec(selecteur)?.[1];
    return focus ? [...this.parcourir()].find((e) => e.dataset.focus === focus) : null;
  }
}

async function monter(t, entrees) {
  const date = Date.parse('2026-12-04T12:00:00Z');
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: date });
  const appels = [];
  const document = Object.assign(new EventTarget(), {
    body: new Element(), head: new Element(), activeElement: null,
    createElement: () => new Element(), createElementNS: () => new Element(), querySelector: () => null,
  });
  t.mock.method(globalThis, 'setInterval', () => undefined);
  const globals = { document, CSS: { escape: (s) => s }, requestAnimationFrame: () => {},
    apiNotifications: async (route, options) => { appels.push([route, options?.corps]); return { ok: true, donnees: { entrees } }; } };
  Object.assign(globalThis, globals);
  const dialogue = ouvrirApp();
  t.after(() => { if (dialogue.open) dialogue.close(); for (const cle of Object.keys(globals)) delete globalThis[cle]; });
  await setImmediate();
  const elements = () => [...dialogue.parcourir()];
  const classe = (nom) => elements().filter((e) => e.className?.split(' ').includes(nom));
  const bouton = (texte) => elements().find((e) => e.textContent === texte);
  const ecritures = () => appels.filter(([route]) => !route.endsWith('/historique'));
  return { dialogue, document, elements, classe, bouton, ecritures };
}

const entree = (id, titre, extra = {}) => ({ id, titre, date: Date.parse('2026-12-04T12:00:00Z') - id * 1000, texte: '', type: 'conteneurs',
  source: 'conteneurs', nomSource: 'Conteneurs', gravite: 'info', lu: true, ...extra });
const securite = entree(4, 'Connexion refusée', { source: 'securite', nomSource: 'Sécurité', type: 'refus', securite: true });
const titres = (classe) => classe('notif-titre').map((e) => e.textContent);

test('une pile se déplie dans l’ordre, se replie et rend le focus', async (t) => {
  const { document, classe, bouton } = await monter(t, [entree(2, 'Ancienne'), entree(1, 'Récente'), securite]);
  const repliee = () => classe('notif-carte').find((e) => e.getAttribute('aria-expanded') === 'false');
  const cle = repliee().dataset.focus;
  assert.deepEqual(titres(classe), ['Récente', 'Connexion refusée']);
  assert.equal(classe('notif-autres')[0].textContent, '1 autre');
  repliee().click();
  assert.deepEqual(titres(classe), ['Récente', 'Ancienne', 'Connexion refusée']);
  assert.equal(document.activeElement.dataset.focus, 'n-1');
  bouton('Réduire').click();
  assert.equal(document.activeElement.dataset.focus, cle);
  document.dispatchEvent(new Event('visibilitychange'));
  await setImmediate();
  assert.ok(repliee(), 'une actualisation ne rouvre pas la pile');
});

test('le menu respecte la sécurité et n’écrit jamais « null »', async (t) => {
  const sansDiscord = entree(5, 'Sans Discord', { source: 'anycubic', nomSource: 'Anycubic', discordDisponible: false });
  const { classe, bouton } = await monter(t, [securite, sansDiscord, entree(1, 'Ordinaire')]);
  const menuDe = (titre) => { classe('notif-plus').find((e) => e.getAttribute('aria-label') === 'Actions : ' + titre).click(); return classe('notif-menu')[0]; };
  const roles = (menu) => [...menu.parcourir()].filter((e) => e.getAttribute('role') === 'menuitem').map((e) => e.textContent);
  assert.deepEqual(roles(menuDe('Connexion refusée')), ['Ouvrir le Journal']);
  assert.deepEqual(roles(menuDe('Sans Discord')), ['Effacer']);
  assert.deepEqual(roles(menuDe('Ordinaire')), ['30 min', '1 h', '4 h', '8 h', 'Effacer']);
  // Un enfant nul s’écrirait « null » dans un vrai navigateur.
  assert.equal(classe('notif-menu').concat(classe('notif-liste')).flatMap((n) => [...n.parcourir()]).some((e) => e.rempli?.some((x) => x == null)), false);
  assert.ok(bouton('Tout effacer'));
});

test('un effacement reste annulable 5 s, puis part ; la sécurité n’y est jamais', async (t) => {
  const { classe, bouton, ecritures } = await monter(t, [securite, entree(1, 'Une'), entree(2, 'Deux')]);
  bouton('Tout effacer').click();
  assert.deepEqual(titres(classe), ['Connexion refusée']);
  bouton('Annuler').click();
  assert.deepEqual(titres(classe), ['Une', 'Connexion refusée']);
  t.mock.timers.tick(10_000);
  await setImmediate();
  assert.deepEqual(ecritures(), []);
  bouton('Tout effacer').click();
  t.mock.timers.tick(5_000);
  await setImmediate();
  assert.deepEqual(ecritures(), [['prive/notifications/historique/effacer', { ids: [1, 2] }]]);
});

test('fermer l’app envoie l’effacement en attente', async (t) => {
  const { dialogue, bouton, ecritures } = await monter(t, [entree(1, 'Une')]);
  bouton('Tout effacer').click();
  dialogue.close();
  await setImmediate();
  assert.deepEqual(ecritures(), [['prive/notifications/historique/effacer', { ids: [1] }]]);
});
