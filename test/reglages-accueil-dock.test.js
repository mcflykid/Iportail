import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, temoinReglages } from './temoin-reglages.mjs';

test('l’ancienne sous-page Dock ouvre Écran d’accueil et Dock, qui porte la commande de masquage', { skip: !chromium }, async () => {
  const temoin = await temoinReglages();
  try {
    await temoin.ouvrir('dock', 1180, 820);
    assert.equal(await temoin.evaluer('document.querySelector("#reglages .ios-titre-barre").textContent'), 'Écran d’accueil et Dock');
    assert.equal(await temoin.evaluer('document.querySelector("#ios-groupes [aria-current=page]").dataset.destination'), 'accueil');
    assert.equal(await temoin.evaluer('document.querySelectorAll("#reglages [data-destination=dock]").length'), 0);
    const masquage = () => temoin.evaluer(`[...document.querySelectorAll('#reglages .ios-detail-contenu label')]
      .filter((n) => /masquer automatiquement/i.test(n.textContent)).length`);
    assert.equal(await masquage(), 1);
    await temoin.ouvrir('multitache', 1180, 820);
    assert.equal(await masquage(), 0);
  } finally { await temoin.fermer(); }
});
