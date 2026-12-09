// Panneaux de Réglages (refonte, étape 2) : colonnes selon la largeur, en-tête compact, pastilles.
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, temoinReglages } from './temoin-reglages.mjs';

// Nombre de colonnes réellement occupées par les groupes du panneau.
const COLONNES = `new Set([...document.querySelectorAll('#reglages .ios-detail-contenu .ios-groupe')]
  .map((g) => g.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => Math.round(r.left))).size`;
const DEBORDE = `(() => { const c = document.querySelector('#reglages .ios-detail-contenu'); return c.scrollHeight - c.clientHeight; })()`;

test('les panneaux de Réglages se répartissent en colonnes et gardent un en-tête compact', { skip: !chromium }, async () => {
  const temoin = await temoinReglages();
  const { evaluer, ouvrir } = temoin;
  try {
    // iPad paysage et bureau : deux colonnes ; iPad portrait : une seule.
    for (const [largeur, hauteur, colonnes] of [[1180, 820, 2], [1440, 900, 2], [820, 1180, 1]]) {
      await ouvrir('securite', largeur, hauteur);
      assert.equal(await evaluer(COLONNES), colonnes, `Compte et sécurité à ${largeur} × ${hauteur}`);
      assert.ok(await evaluer(DEBORDE) <= 1, `Compte et sécurité tient sans défiler à ${largeur} × ${hauteur}`);
    }
    for (const section of ['apparence', 'informations']) {
      await ouvrir(section, 1180, 820);
      assert.ok(await evaluer(DEBORDE) <= 1, `${section} tient sans défiler en iPad paysage`);
    }

    // En-tête compact (niveau 1) : sur toute la largeur, au plus 80 px de haut.
    await ouvrir('general', 1180, 820);
    const entete = await evaluer(`(() => {
      const h = document.querySelector('#reglages .ios-detail-contenu > .ios-hero').getBoundingClientRect();
      const c = document.querySelector('#reglages .ios-detail-contenu').getBoundingClientRect();
      return { hauteur: Math.round(h.height), pleine: h.width > c.width * .8 };
    })()`);
    assert.ok(entete.hauteur <= 80, `en-tête compact (${entete.hauteur} px)`);
    assert.equal(entete.pleine, true, 'l’en-tête couvre toutes les colonnes');

    await ouvrir('accessibilite', 1180, 820);
    assert.deepEqual(await evaluer(`(() => {
      const titre = [...document.querySelectorAll('#reglages .ios-titre-groupe')].find((t) => t.textContent.startsWith('Zoom de l’écran'));
      return { titre: titre?.textContent, note: titre?.closest('.ios-groupe')?.querySelector('.ios-pied')?.textContent };
    })()`), { titre: 'Zoom de l’écran', note: 'Agrandit ou réduit tout le portail, sur cet appareil seulement.' });
    // Les autres réglages locaux gardent leur pastille et sa raison.
    for (const [section, libelle] of [['accessibilite', 'Clavier'], ['multitache', 'Ouverture des apps']]) {
      await ouvrir(section, 1180, 820);
      assert.equal(await evaluer(`[...document.querySelectorAll('#reglages .ios-titre-groupe')]
        .find((t) => t.textContent.startsWith(${JSON.stringify(libelle)}))?.querySelector('.ios-pastille.appareil')?.textContent`),
      // Texte visible puis raison annoncée aux lecteurs d’écran.
      'Cet appareil : Enregistré dans ce navigateur seulement', `${section} › ${libelle}`);
    }
    await ouvrir('accueil', 1180, 820);
    assert.equal(await evaluer(`document.querySelector('#reglages .choix-rythme-widgets')
      ?.closest('label')?.querySelector('.ios-pastille.appareil')?.textContent`),
    'Cet appareil : Enregistré dans ce navigateur seulement', 'accueil › Mise à jour des widgets');
    // Pastille « Géré par le serveur » : durée de session fixée par le serveur, avec sa raison.
    await ouvrir('securite', 1180, 820);
    const geree = await evaluer(`(() => {
      const ligne = [...document.querySelectorAll('#reglages .ios-ligne')].find((l) => l.textContent.includes('Durée de la session'));
      const p = ligne?.querySelector('.ios-pastille.geree');
      return p && { texte: p.firstChild.textContent, raison: p.querySelector('.ios-visuellement-cache').textContent.replace(/^ : /, '') };
    })()`);
    assert.deepEqual(geree, { texte: 'Géré par le serveur', raison: 'Le serveur applique cette durée fixe.' });
    // Panneau trop long : un panneau plus long que deux hauteurs défile vers le bas, jamais vers la droite.
    // Fenêtre basse (bureau réduit) et texte agrandi : le panneau dépasse largement deux hauteurs.
    await ouvrir('accueil', 1180, 480);
    await evaluer(`document.documentElement.style.setProperty('--echelle-texte', '1.6')`);
    const defilement = await evaluer(`(() => { const c = document.querySelector('#reglages .ios-detail-contenu');
      return { horizontal: c.scrollWidth - c.clientWidth, vertical: c.scrollHeight - c.clientHeight }; })()`);
    assert.ok(defilement.horizontal <= 1, `pas de débordement horizontal (${defilement.horizontal} px)`);
    assert.ok(defilement.vertical > 0, 'le surplus défile verticalement');
    assert.deepEqual([...temoin.erreurs], [], 'aucune erreur navigateur');
  } finally {
    await temoin.fermer();
  }
});
