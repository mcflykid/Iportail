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
  return { visible: [...p.childNodes].filter((n) => n !== cache).map((n) => n.textContent).join(''), annonce: p.textContent,
    masquee: cache ? getComputedStyle(cache).clipPath : null };
})()`;

test('les pastilles disent leur raison une seule fois, sans infobulle native', { skip: !chromium }, async () => {
  const temoin = await temoinReglages();
  const { evaluer, ouvrir, attendre, noeudsAccessibles } = temoin;
  // Combien de fois une raison apparaît dans un nœud accessible (nom ou description) : jamais en double.
  const occurrences = (noeuds, raison) => noeuds.reduce((n, x) => n + x.nom.split(raison).length - 1 + x.description.split(raison).length - 1, 0);
  try {
    await ouvrir('securite', 1180, 820);
    assert.deepEqual(await evaluer(`[...document.querySelectorAll('#reglages .ios-pastille[title]')].length`), 0, 'pas de title natif sur les pastilles');
    assert.deepEqual(await evaluer(PASTILLE('Durée de la session')), { visible: 'Géré par le serveur',
      annonce: 'Géré par le serveur : Le serveur applique cette durée fixe.', masquee: 'inset(50%)' });
    // Dans l’arbre calculé : la raison de la pastille est un seul texte « : raison », sans description ; la note visible du groupe est à part.
    const duree = (await noeudsAccessibles(': Le serveur applique cette durée fixe.')).filter((n) => n.role !== 'InlineTextBox');
    assert.deepEqual(duree, [{ role: 'StaticText', nom: ': Le serveur applique cette durée fixe.', description: '' }]);

    // Mot de passe : l’interrupteur figé porte la pastille dans son nom accessible, sans description en double.
    await ouvrir('motdepasse', 1180, 820);
    await attendre(`!!document.querySelector('#reglages .ios-detail-contenu .ios-pastille.geree')`);
    const raison = 'Modifiable seulement en essai sur le poste local.';
    const interrupteur = (await noeudsAccessibles('Demander le mot de passe')).filter((n) => n.role === 'switch' || n.role === 'checkbox');
    assert.equal(interrupteur.length, 1, JSON.stringify(interrupteur));
    assert.ok(interrupteur[0].nom.includes('Géré par le serveur : ' + raison), interrupteur[0].nom);
    assert.equal(interrupteur[0].description, '', 'pas de description redondante');
    assert.equal(occurrences(interrupteur, raison), 1);
    assert.equal(await evaluer(`[...document.querySelectorAll('#reglages label')].find((l) => l.textContent.includes('Demander le mot de passe')).querySelector('[role="switch"]').disabled`), true);

    // Cet appareil : même règle.
    await ouvrir('multitache', 1180, 820);
    assert.equal(await evaluer(`document.querySelector('#reglages .ios-pastille.appareil').textContent`), 'Cet appareil : Enregistré dans ce navigateur seulement');
    assert.equal(await evaluer(`document.querySelector('#reglages .ios-pastille.appareil').hasAttribute('title')`), false);
    assert.deepEqual([...temoin.erreurs], [], 'aucune erreur navigateur');
  } finally {
    await temoin.fermer();
  }
});

test('Mot de passe garde ses colonnes et Coffre occupe le panneau en paysage', { skip: !chromium }, async () => {
  const temoin = await temoinReglages();
  const { evaluer, ouvrir } = temoin;
  try {
    await ouvrir('motdepasse', 1180, 820);
    assert.ok(await evaluer(`!!document.querySelector('#reglages .ios-detail-contenu.colonnes > .ios-colonnes > .ios-groupe')`));
    await ouvrir('coffre', 1440, 900);
    const coffre = await evaluer(`(() => {
      const panneau = document.querySelector('#reglages .ios-detail-contenu.ios-coffre');
      return { max: getComputedStyle(panneau).maxWidth, colonnes: panneau.classList.contains('colonnes') };
    })()`);
    assert.deepEqual(coffre, { max: 'none', colonnes: false });
  } finally {
    await temoin.fermer();
  }
});
