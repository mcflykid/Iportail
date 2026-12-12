import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, temoinReglages } from './temoin-reglages.mjs';

async function verifierCentrage(temoin, selecteur) {
  const boutons = await temoin.evaluer(`[...document.querySelectorAll(${JSON.stringify(selecteur)})].map((bouton) => {
    const texte = document.createRange();
    texte.selectNodeContents(bouton);
    const cadre = bouton.getBoundingClientRect();
    const contenu = texte.getBoundingClientRect();
    return { nom: bouton.getAttribute('aria-label') || bouton.textContent,
      x: (contenu.left + contenu.right - cadre.left - cadre.right) / 2,
      y: (contenu.top + contenu.bottom - cadre.top - cadre.bottom) / 2 };
  })`);
  assert.ok(boutons.length, selecteur);
  for (const { nom, x, y } of boutons) assert.ok(Math.abs(x) <= 1 && Math.abs(y) <= 1, `${nom} · x = ${x} px · y = ${y} px`);
}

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


test('Réglages commence par la recherche et affiche les cadres des segments et du Dock avec des coins concentriques', { skip: !chromium }, async (t) => {
  const temoin = await temoinReglages();
  t.after(() => temoin.fermer());
  for (const [largeur, hauteur, sombre] of [[1180, 820, false], [768, 1024, true], [390, 844, false]]) {
    await temoin.ouvrir('accueil', largeur, hauteur, sombre);
    const rendu = await temoin.evaluer(`(() => {
      const nav = document.querySelector('#reglages nav.ios-liste-col');
      const segment = document.querySelector('.ios-placement-accueil');
      const dock = document.querySelector('.ios-apercu-dock');
      const cadreDock = getComputedStyle(dock.closest('.ios-liste'));
      const styleSegment = getComputedStyle(segment);
      const styleDock = getComputedStyle(dock);
      const rayon = (style) => parseFloat(style.borderTopLeftRadius);
      return {
        titre: nav.textContent.includes('Réglages Iportail'),
        recherche: nav.firstElementChild.firstElementChild.matches('label:has(input[type="search"])'),
        segmentSansCadre: getComputedStyle(segment.parentElement).backgroundColor === 'rgba(0, 0, 0, 0)'
          && getComputedStyle(segment.parentElement, '::before').content === 'none',
        ecartSegment: rayon(styleSegment) - parseFloat(styleSegment.paddingLeft) - rayon(getComputedStyle(segment.firstElementChild)),
        ecartDockX: rayon(cadreDock) - parseFloat(styleDock.marginLeft) - rayon(styleDock),
        ecartDockY: rayon(cadreDock) - parseFloat(styleDock.marginTop) - rayon(styleDock),
      };
    })()`);
    assert.deepEqual(rendu, { titre: false, recherche: true, segmentSansCadre: true, ecartSegment: 0, ecartDockX: 0, ecartDockY: 0 }, `${largeur} × ${hauteur}`);
    await verifierCentrage(temoin, '.ios-placement-accueil > .ios-segment');
  }
  await temoin.ouvrir('accueil', 1180, 820);
  assert.ok((await temoin.noeudsAccessibles('Catégories des réglages')).some((n) => n.role === 'navigation'));
});

test('en modification, un déplacement réussi est annoncé sans bulle et un refus reste visible', { skip: !chromium }, async (t) => {
  const temoin = await temoinReglages({ modulesActifs: ['musique', 'actualites'] });
  t.after(() => temoin.fermer());
  await temoin.ouvrirAccueil();
  await temoin.evaluer(`(async () => {
    // L’éditeur utilise le même registre de modules et la même session que l’accueil.
    const accueil = document.querySelector('script[type="module"][src*="/app/main.js"]');
    const version = new URL(accueil.src).search;
    const { chargerFeuille } = await import('/app/feuilles.js' + version);
    await chargerFeuille('/admin/app/editeur.css' + version);
    const { lancerEditeur } = await import('/admin/app/editeur.js' + version);
    const modele = await (await fetch('/admin/api/disposition')).json();
    modele.pages = [{ id: 'accueil', elements: [{ type: 'systeme', id: 'musique', col: 0, lig: 0, w: 1, h: 1 }] }];
    modele.profils = [];
    modele.widgets = {};
    modele.dock = ['systeme:actualites', 'reglages'];
    lancerEditeur({ disposition: modele, demarrerEnEdition: true, verrouiller() {} });
  })()`);
  await temoin.attendre("!!document.querySelector('body.edition .element[data-id=musique]')");
  await verifierCentrage(temoin, '.element[data-id=musique] > .retirer');
  await verifierCentrage(temoin, '#dock [data-dock="systeme:actualites"] > .retirer');
  const deplacer = (key) => temoin.evaluer(`document.querySelector('.element[data-id=musique]').dispatchEvent(
    new KeyboardEvent('keydown', { key: '${key}', altKey: true, bubbles: true, cancelable: true }))`);
  await deplacer('ArrowRight');
  const statut = await temoin.evaluer(`(() => {
    const annonce = document.querySelector('#barre .sr-only[role=status]');
    const bulle = document.querySelector('#barre .barre-msg');
    return [annonce.textContent, getComputedStyle(annonce).clipPath, getComputedStyle(annonce).display, bulle.getClientRects().length];
  })()`);
  assert.deepEqual(statut, ['Déplacé en colonne 2, ligne 1.', 'inset(50%)', 'block', 0]);
  assert.ok((await temoin.noeudsAccessibles(statut[0])).some((n) => n.role === 'StaticText'));
  await deplacer('ArrowLeft');
  await deplacer('ArrowLeft');
  assert.equal(await temoin.evaluer(`(() => {
    const bulle = document.querySelector('#barre .barre-msg');
    return bulle.getBoundingClientRect().width > 0 && bulle.textContent;
  })()`), 'Case indisponible.');
});
