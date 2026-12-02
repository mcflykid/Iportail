// #537 : nom du compte jamais coupé au milieu d’un mot, même texte agrandi. #538 : option cochée annoncée aux lecteurs d’écran.
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, temoinReglages } from './temoin-reglages.mjs';

test('à 140 %, le nom de la carte Administrateur tient sur une ligne sans coupure de mot (#537)', { skip: !chromium }, async () => {
  const temoin = await temoinReglages();
  const { evaluer, ouvrir } = temoin;
  try {
    for (const [largeur, hauteur] of [[1180, 820], [820, 1180], [1440, 900], [1032, 1376]]) {
      for (const sombre of [false, true]) {
        await ouvrir('general', largeur, hauteur, sombre);
        const mesure = await evaluer(`(() => {
          document.documentElement.style.setProperty('--echelle-texte', '1.4');
          const nom = document.querySelector('.ios-liste-col button.compte-portail .compte-identite strong');
          const style = getComputedStyle(nom);
          return { hauteur: nom.clientHeight, ligne: parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.25,
            coupure: style.overflowWrap, defile: document.querySelector('.ios-liste-col').scrollWidth - document.querySelector('.ios-liste-col').clientWidth };
        })()`);
        const lieu = `${largeur} × ${hauteur}${sombre ? ' sombre' : ''}`;
        assert.ok(mesure.hauteur < mesure.ligne * 1.1, `nom sur une ligne à ${lieu} (${mesure.hauteur} px pour ${mesure.ligne})`);
        assert.notEqual(mesure.coupure, 'anywhere', `pas de coupure au milieu d’un mot à ${lieu}`);
        assert.ok(mesure.defile <= 1, `pas de défilement horizontal de la barre à ${lieu}`);
      }
    }
    assert.deepEqual([...temoin.erreurs], [], 'aucune erreur navigateur');
  } finally {
    await temoin.fermer();
  }
});

test('une liste à coche annonce l’option choisie et suit le choix (#538)', { skip: !chromium }, async () => {
  const temoin = await temoinReglages();
  const { evaluer, ouvrir, attendre } = temoin;
  try {
    await ouvrir('accessibilite', 1180, 820);   // le zoom de l’écran est dans Accessibilité depuis l’étape 3a
    const ZOOM = `[...document.querySelectorAll('#reglages .ios-groupe')].find((g) => g.querySelector('.ios-titre-groupe')?.textContent.startsWith('Zoom de l’écran'))`;
    const etat = () => evaluer(`(() => { const g = ${ZOOM}; const liste = g.querySelector('.ios-liste');
      return { groupe: liste.getAttribute('role'), nom: liste.getAttribute('aria-label'),
        options: [...liste.querySelectorAll('[role="radio"]')].map((o) => [o.textContent.replace('✓', '').trim(), o.getAttribute('aria-checked')]) }; })()`);
    const avant = await etat();
    assert.equal(avant.groupe, 'radiogroup');
    assert.equal(avant.nom, 'Zoom de l’écran');
    assert.equal(avant.options.length, 3, 'trois options annoncées');
    assert.deepEqual(avant.options.filter(([, coche]) => coche === 'true').map(([nom]) => nom), ['Standard'], 'une seule option sélectionnée');
    await evaluer(`[...(${ZOOM}).querySelectorAll('[role="radio"]')].find((o) => o.textContent.includes('Agrandi')).click()`);
    await attendre(`[...(${ZOOM}).querySelectorAll('[role="radio"][aria-checked="true"]')].map((o) => o.textContent.replace('✓', '').trim()).join() === 'Agrandi'`);
    await evaluer(`[...(${ZOOM}).querySelectorAll('[role="radio"]')].find((o) => o.textContent.includes('Standard')).click()`);   // remet le zoom par défaut
    assert.deepEqual([...temoin.erreurs], [], 'aucune erreur navigateur');
  } finally {
    await temoin.fermer();
  }
});
