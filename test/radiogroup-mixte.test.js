// #563 : un groupe qui mêle options à coche et actions garde ses options dans un vrai radiogroup nommé, actions à part.
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, temoinReglages } from './temoin-reglages.mjs';

// Options orphelines : role="radio" hors de tout radiogroup.
const ORPHELINES = `[...document.querySelectorAll('#reglages [role="radio"], #essai [role="radio"]')].filter((o) => !o.closest('[role="radiogroup"]')).length`;

test('groupe() met les options d’un groupe mixte dans un radiogroup nommé, les actions à part (#563)', { skip: !chromium }, async () => {
  const temoin = await temoinReglages();
  const { evaluer, ouvrir, attendre, touche } = temoin;
  try {
    await ouvrir('general', 1180, 820);
    // Groupe mixte comme Actualités › Catégorie : trois options puis une action.
    await evaluer(`(async () => {
      const { groupe, rangee } = await import('/admin/app/composants-ios.js');
      let choisie = 'Sans catégorie';
      const option = (titre) => { const l = rangee({ titre, coche: titre === choisie, onclick: () => {
        choisie = titre; document.querySelectorAll('#essai [role="radio"]').forEach((o) => o.setAttribute('aria-checked', String(o.textContent.startsWith(choisie)))); } });
        return l; };
      const zone = document.createElement('div'); zone.id = 'essai';
      zone.append(groupe('Catégories', [option('Sans catégorie'), option('Nature'), option('Sport'), rangee({ titre: 'Nouvelle catégorie…', onclick() {} })]));
      document.querySelector('#reglages .ios-detail-contenu').append(zone);   // dans le dialogue modal : le reste de la page est inerte
    })()`);
    const structure = await evaluer(`(() => { const g = document.querySelector('#essai [role="radiogroup"]');
      return { nom: g?.getAttribute('aria-label'), options: [...(g?.querySelectorAll('[role="radio"]') ?? [])].map((o) => o.textContent.replace('✓', '').trim()),
        actionDedans: !!g?.querySelector('[role="radio"] ~ button:not([role])') || [...(g?.querySelectorAll('button') ?? [])].some((b) => b.textContent.includes('Nouvelle')),
        action: !!document.querySelector('#essai button:not([role])'), pressees: document.querySelectorAll('#essai [role="radio"][aria-pressed]').length }; })()`);
    assert.deepEqual(structure, { nom: 'Catégories', options: ['Sans catégorie', 'Nature', 'Sport'], actionDedans: false, action: true, pressees: 0 });
    assert.equal(await evaluer(ORPHELINES), 0, 'aucune option orpheline');
    // Clavier : un arrêt de tabulation, flèches et Début/Fin dans les seules options.
    assert.deepEqual(await evaluer(`[...document.querySelectorAll('#essai [role="radio"]')].map((o) => o.tabIndex)`), [0, -1, -1]);
    await evaluer(`document.querySelector('#essai [role="radio"]').focus()`);
    await touche('ArrowDown', 40);
    await attendre(`document.activeElement?.textContent.replace('✓', '').trim() === 'Nature' && document.activeElement.getAttribute('aria-checked') === 'true'`);
    await touche('End', 35);
    await attendre(`document.activeElement?.textContent.replace('✓', '').trim() === 'Sport'`);
    await touche('ArrowDown', 40);
    await attendre(`document.activeElement?.textContent.replace('✓', '').trim() === 'Sans catégorie'`);   // boucle sans passer par l’action

    // Réglages : le programme de l’apparence automatique est son propre radiogroup ; aucune option orpheline.
    await ouvrir('apparence', 1180, 820);
    await evaluer(`document.querySelector('#reglages [aria-label="Automatique"]').checked || document.querySelector('#reglages [aria-label="Automatique"]').click()`);
    await attendre(`!!document.querySelector('#reglages [role="radiogroup"][aria-label="Programme de l’apparence automatique"]')`);
    assert.equal(await evaluer(`document.querySelectorAll('#reglages [role="radiogroup"][aria-label="Programme de l’apparence automatique"] [role="radio"]').length`), 3);
    assert.equal(await evaluer(ORPHELINES), 0, 'aucune option orpheline dans Apparence');
    for (const section of ['accessibilite', 'accueil', 'general', 'securite']) {
      await ouvrir(section, 1180, 820);
      assert.equal(await evaluer(ORPHELINES), 0, `aucune option orpheline dans ${section}`);
    }
    assert.deepEqual([...temoin.erreurs], [], 'aucune erreur navigateur');
  } finally {
    await temoin.fermer();
  }
});
