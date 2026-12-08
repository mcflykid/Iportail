import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';

const doublures = {
  'fenetres.js': 'export const equiperFenetre = () => {}, fermerFenetreReduite = () => {}, restaurerFenetre = () => false;',
  'barre-app.js': 'export const actionBarre = () => null, equiperBarreApp = (barre) => barre;',
  'connexion.js': 'export const lireCsrf = () => "fictif", api = (...args) => globalThis.apiNotifications(...args);',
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
  replaceChildren(...enfants) { if (this.contains(document.activeElement)) document.activeElement = document.body; this.enfants = enfants; }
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

for (const [compact, reduit] of [[false, true], [true, true], [false, false], [true, false]]) {
  test(`ordre de la pile, repli et focus (${compact ? 'compact' : 'large'}, ${reduit ? 'mouvements réduits' : 'animé'})`, async (t) => {
    const date = Date.parse('2026-12-04T12:00:00Z');
    t.mock.timers.enable({ apis: ['Date'], now: date });
    const entree = (id, titre, extra = {}) => ({ id, titre, date: date - id * 1000, texte: '', type: 'conteneurs',
      source: 'conteneurs', nomSource: 'Conteneurs', gravite: 'info', lu: true, ...extra });
    const entrees = [entree(2, 'Ancienne'), entree(1, 'Récente'), entree(3, 'Unique', { type: 'vpn' }),
      entree(4, 'Connexion refusée', { source: 'securite', nomSource: 'Sécurité', type: 'refus', securite: true })];
    const animations = [];
    class ElementAnime extends Element {
      animate(images) {
        const { promise: finished, resolve } = Promise.withResolvers();
        const animation = { images, finished, finir: resolve, cancel: resolve };
        animations.push(animation);
        return animation;
      }
    }
    const document = Object.assign(new EventTarget(), {
      body: new Element(), head: new Element(), activeElement: null,
      createElement: () => new ElementAnime(), createElementNS: () => new Element(), querySelector: () => null,
    });
    t.mock.method(globalThis, 'setInterval', () => undefined);
    const globals = { document, CSS: { escape: (s) => s }, matchMedia: (q) => Object.assign(new EventTarget(), {
      matches: q.includes('max-width') ? compact : reduit,
    }), apiNotifications: async () => ({ ok: true, donnees: { entrees } }) };
    Object.assign(globalThis, globals);
    const dialogue = ouvrirApp();
    t.after(() => { dialogue.close(); for (const cle of Object.keys(globals)) delete globalThis[cle]; });
    await setImmediate();

    const elements = () => [...dialogue.parcourir()];
    const classe = (nom) => elements().filter((e) => e.className?.split(' ').includes(nom));
    const carte = () => classe('notif-carte').find((e) => e.hasAttribute('data-pile'));
    const detail = () => classe('notif-chrono')[0];
    const cle = carte().dataset.focus;
    const ouvrir = () => carte().click();
    const fermer = async () => {
      const nombre = animations.length;
      (compact ? classe('notif-retour')[0] : carte()).click();
      if (reduit) {
        assert.ok(!detail(), 'fermeture immédiate');
        assert.equal(animations.length, nombre);
      } else {
        assert.ok(detail(), 'le détail reste visible pendant la sortie');
        assert.equal(animations.length, nombre + 1);
        assert.equal(animations.at(-1).images.at(-1).opacity, 0);
        animations.at(-1).finir();
        await setImmediate();
      }
    };

    if (!compact) await fermer(); // Ouverture initiale large sur la plus récente.
    assert.ok(!detail(), 'la pile se replie');
    const avant = animations.length;
    ouvrir();
    assert.equal(animations.length, avant + Number(!reduit));
    assert.equal(carte().getAttribute('aria-expanded'), 'true');
    assert.equal(classe('notif-autres')[0].textContent, '1 autre');
    assert.deepEqual([...detail().parcourir()].filter((e) => ['Récente', 'Ancienne'].includes(e.textContent))
      .map((e) => e.textContent), ['Récente', 'Ancienne']);
    assert.equal(document.activeElement.dataset.focus, compact ? 'retour' : cle);
    await fermer();
    assert.ok(!detail());
    assert.equal(carte().getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement.dataset.focus, cle);
    document.dispatchEvent(new Event('visibilitychange'));
    await setImmediate();
    assert.ok(!detail(), 'une actualisation ne rouvre pas la pile');
    classe('notif-carte').find((e) => !e.hasAttribute('data-pile') && !e.hasAttribute('data-securite')).click();
    assert.equal(detail().enfants.length, 1);
    if (compact) {
      classe('notif-retour')[0].click();
      if (!reduit) {
        animations.at(-1).finir();
        await setImmediate();
      }
    }
    classe('notif-carte').find((e) => e.hasAttribute('data-securite')).click();
    assert.equal(detail().enfants.length, 1);
    assert.equal(dialogue.querySelector('[data-focus="effacer"]'), undefined);
    assert.equal(elements().some((e) => e.dataset.focus?.startsWith('pause-')), false);
    if (compact) {
      classe('notif-retour')[0].click();
      if (!reduit) { animations.at(-1).finir(); await setImmediate(); }
    }
    // Une source sans envoi Discord n’a pas de section de pause : rien ne doit s’écrire à sa place.
    entrees.push(entree(5, 'Sans Discord', { source: 'anycubic', nomSource: 'Anycubic', type: 'anycubic', discordDisponible: false }));
    document.dispatchEvent(new Event('visibilitychange'));
    await setImmediate();
    classe('notif-carte').find((e) => e.dataset.focus.endsWith('/anycubic/anycubic')).click();
    assert.equal(elements().some((e) => e.enfants.includes(null)), false);
  });
}
