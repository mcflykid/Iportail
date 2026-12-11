import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { installerDom } from '../../../test/dom-minimal.mjs';
import { el } from '../../../web/public/dom.js';

// La fenêtre métier et ses écouteurs tournent sur le DOM minimal. Le serveur et le gestionnaire de fenêtres sont doublés.
test('désactiver Assistant ferme sa fenêtre et retire l’historique affiché', async (t) => {
  installerDom();
  let dialogue;
  const evenements = new EventTarget();
  globalThis.addEventListener = evenements.addEventListener.bind(evenements);
  t.after(() => { delete globalThis.addEventListener; });
  document.body = { append(n) { dialogue = n; }, classList: { contains: () => false } };
  const socle = {
    el: (tag, ...args) => {
      const n = el(tag, ...args);
      if (tag === 'dialog') Object.assign(n, {
        showModal() { this.open = true; }, close() { this.open = false; this.dispatchEvent(new Event('close')); },
        remove() { dialogue = null; },
      });
      return n;
    },
    lireCsrf: () => 'session-fictive', moduleDisponible: () => true,
    equiperBarreApp: x => x, equiperFenetre: d => d.showModal(), restaurerFenetre: () => false,
    fermerFenetreReduite() {}, chargerFeuille() {}, chargerFeuilleModule() {},
    api: async () => ({ ok: true, donnees: { restant: 20, historique: [{ date: 0, fiche: 'fiche de test', reponse: 'réponse de test' }] } }),
  };
  globalThis.socleFenetreTest = socle;
  t.after(() => { delete globalThis.socleFenetreTest; });
  const url = 'data:text/javascript,' + encodeURIComponent('export const { ' + Object.keys(socle).join(',') + ' } = globalThis.socleFenetreTest;');
  const crochet = registerHooks({ resolve: (nom, ctx, suite) => nom === '/app/socle.js' ? { url, shortCircuit: true } : suite(nom, ctx) });
  const { ouvrirApp } = await import('../portail/assistant.js').finally(() => crochet.deregister());
  await ouvrirApp();
  assert.match(dialogue.textContent, /réponse de test/);
  evenements.dispatchEvent(Object.assign(new Event('modules-actifs'), { detail: [] }));
  assert.equal(dialogue, null);
});
