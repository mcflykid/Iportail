// Remarques de relecture de #509 : raison des pastilles lisible par les lecteurs d’écran, pastille du mot de passe, sous-pages en colonnes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, temoinReglages } from './temoin-reglages.mjs';

// Texte visible et texte annoncé d’une pastille (le texte annoncé inclut la raison, masquée à l’écran).
const PASTILLE = (selecteurLigne) => `(() => {
  const ligne = [...document.querySelectorAll('#reglages .ios-ligne')].find((l) => l.textContent.includes(${JSON.stringify(selecteurLigne)}));
  const p = ligne?.querySelector('.ios-pastille');
  if (!p) return null;
  const cache = p.querySelector('.ios-visuellement-cache');
  return { visible: [...p.childNodes].filter((n) => n !== cache).map((n) => n.textContent).join(''), annonce: p.textContent, raison: p.title,
    masquee: cache ? getComputedStyle(cache).clipPath : null };
})()`;

test('les pastilles « Géré par le serveur » disent leur raison aux lecteurs d’écran', { skip: !chromium }, async () => {
  const temoin = await temoinReglages();
  const { evaluer, ouvrir, attendre } = temoin;
  try {
    await ouvrir('securite', 1180, 820);
    assert.deepEqual(await evaluer(PASTILLE('Durée de la session')), { visible: 'Géré par le serveur',
      annonce: 'Géré par le serveur : Le serveur applique cette durée fixe.', raison: 'Le serveur applique cette durée fixe.', masquee: 'inset(50%)' });

    // Mot de passe : en mode de test, le serveur interdit de couper le mot de passe ; l’interrupteur est figé et dit pourquoi.
    await ouvrir('motdepasse', 1180, 820);
    await attendre(`!!document.querySelector('#reglages .ios-detail-contenu .ios-pastille.geree')`);
    assert.deepEqual(await evaluer(PASTILLE('Demander le mot de passe')), { visible: 'Géré par le serveur',
      annonce: 'Géré par le serveur : Modifiable seulement en essai sur le poste local.', raison: 'Modifiable seulement en essai sur le poste local.', masquee: 'inset(50%)' });
    assert.equal(await evaluer(`[...document.querySelectorAll('#reglages label')].find((l) => l.textContent.includes('Demander le mot de passe')).querySelector('[role="switch"]').disabled`), true);

    // Cet appareil : la raison est annoncée aussi.
    await ouvrir('multitache', 1180, 820);
    assert.equal(await evaluer(`document.querySelector('#reglages .ios-pastille.appareil').textContent`), 'Cet appareil : Enregistré dans ce navigateur seulement');
    assert.deepEqual([...temoin.erreurs], [], 'aucune erreur navigateur');
  } finally {
    await temoin.fermer();
  }
});

test('les sous-pages Mot de passe et Coffre suivent la mise en colonnes', { skip: !chromium }, async () => {
  const temoin = await temoinReglages();
  const { evaluer, ouvrir } = temoin;
  try {
    for (const section of ['motdepasse', 'coffre']) {
      await ouvrir(section, 1180, 820);
      assert.ok(await evaluer(`!!document.querySelector('#reglages .ios-detail-contenu.colonnes > .ios-colonnes > .ios-groupe')`), `${section} en colonnes`);
    }
  } finally {
    await temoin.fermer();
  }
});
