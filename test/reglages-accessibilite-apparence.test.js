// Accessibilité et Apparence (refonte, étape 3a) : plus de sous-page d’une ligne, plus de doublon, style des icônes dans Apparence.
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, temoinReglages } from './temoin-reglages.mjs';

const TITRE = 'document.querySelector("#reglages .ios-titre-barre")?.textContent';
const DEBORDE = `(() => { const c = document.querySelector('#reglages .ios-detail-contenu'); return c.scrollHeight - c.clientHeight; })()`;
// Interrupteurs (et curseurs) du panneau, par nom accessible ou libellé.
const COMMANDES = `[...document.querySelectorAll('#reglages .ios-detail-contenu :is(input, select)')]
  .map((i) => i.getAttribute('aria-label') || i.closest('label')?.textContent.trim()).filter(Boolean)`;
const VERS = `[...document.querySelectorAll('#reglages .ios-detail-contenu [data-destination]')].map((n) => n.dataset.destination)`;

test('la réfraction du panneau Verre se compose avec le filtre du fond', { skip: !chromium }, async () => {
  const { evaluer, ouvrir, fermer } = await temoinReglages();
  try {
    await ouvrir('apparence', 1180, 820);
    const styles = `(() => {
      const panneau = document.querySelector('.ios-verre-apercu');
      const refraction = panneau.querySelector(':scope > .ios-apercu-refraction');
      const fond = refraction.querySelector(':scope > .ios-apercu-fond');
      const voile = getComputedStyle(panneau.querySelector(':scope > span'));
      const pixel = document.createElement('canvas').getContext('2d');
      pixel.fillStyle = voile.backgroundColor;
      pixel.fillRect(0, 0, 1, 1);
      return {
        refraction: getComputedStyle(refraction).filter,
        fond: getComputedStyle(fond).filter,
        flou: voile.backdropFilter,
        opaque: pixel.getImageData(0, 0, 1, 1).data[3] === 255,
      };
    })()`;
    const normal = await evaluer(styles);
    const filtreAttendu = /verre-apercu\.svg#refraction/;
    if (!filtreAttendu.test(normal.refraction)) {
      const diagnostic = await evaluer(`(() => {
        const chemin = '/admin/app/fenetre-reglages.css';
        const lien = document.querySelector('link[href="' + chemin + '"]');
        const apparence = Array.from(lien?.sheet?.cssRules ?? [])
          .find(regle => regle.href?.endsWith('reglages-apparence.css'))?.styleSheet;
        const panneau = document.querySelector('.ios-verre-apercu');
        return {
          navigateur: navigator.userAgent,
          feuilleReglages: {
            chargee: Boolean(lien?.sheet),
            contientRefraction: Array.from(apparence?.cssRules ?? [])
              .some((regle) => regle.cssText.includes('--refraction-apercu')),
            statutHttp: performance.getEntriesByName(location.origin + chemin).at(-1)?.responseStatus,
          },
          classes: {
            transparenceReduite: document.body.classList.contains('transparence-reduite'),
            contraste: document.body.classList.contains('contraste'),
          },
          medias: {
            transparenceReduite: matchMedia('(prefers-reduced-transparency: reduce)').matches,
            contraste: matchMedia('(prefers-contrast: more)').matches,
            couleursForcees: matchMedia('(forced-colors: active)').matches,
          },
          support: {
            filtreSvg: CSS.supports('filter', 'url("verre-apercu.svg#refraction")'),
            melangeCouleurs: CSS.supports('background', 'color-mix(in srgb, white, transparent)'),
          },
          jetonRefraction: getComputedStyle(panneau).getPropertyValue('--refraction-apercu').trim(),
        };
      })()`);
      assert.match(normal.refraction, filtreAttendu, JSON.stringify({ normal, ...diagnostic }));
    }
    assert.match(normal.fond, /^brightness\([^)]+\) blur\([^)]+\)$/);
    const statut = await evaluer("fetch('/admin/app/verre-apercu.svg').then((r) => r.status)");
    assert.equal(statut, 200, 'la ressource du filtre est servie par le portail');

    for (const classe of ['transparence-reduite', 'contraste']) {
      const repli = await evaluer(`(() => {
        const avait = document.body.classList.contains('${classe}');
        document.body.classList.add('${classe}');
        try { return ${styles}; }
        finally { document.body.classList.toggle('${classe}', avait); }
      })()`);
      assert.deepEqual(repli, { refraction: 'none', fond: normal.fond, flou: 'none', opaque: true }, classe);
    }
  } finally {
    await fermer();
  }
});

test('Accessibilité et Apparence regroupent leurs réglages sans doublon ni sous-page d’une ligne', { skip: !chromium }, async () => {
  const temoin = await temoinReglages();
  const { evaluer, ouvrir } = temoin;
  try {
    await ouvrir('accessibilite', 1180, 820);
    const acces = await evaluer(COMMANDES);
    for (const nom of ['Taille du texte', 'Texte en gras', 'Réduire la transparence', 'Contraste renforcé', 'Repères I et O sur les interrupteurs', 'Réduire les animations']) {
      assert.ok(acces.includes(nom), `Accessibilité contient « ${nom} » (${acces.join(', ')})`);
    }
    const titres = await evaluer(`[...document.querySelectorAll('#reglages .ios-titre-groupe')].map((t) => t.textContent)`);
    assert.ok(titres.includes('Zoom de l’écran'), 'le titre Zoom de l’écran est affiché sans pastille');
    assert.ok(titres.some((t) => t.startsWith('Clavier') && t.includes('Cet appareil')), 'la pastille locale reste sur Clavier');
    assert.deepEqual((await evaluer(VERS)).filter((d) => ['texte', 'animation'].includes(d)), [], 'plus de sous-page Texte ni Animation');

    const curseur = await evaluer(`(() => { const c = document.querySelector('#reglages input[type="range"]');
      return { cible: c.getBoundingClientRect().height, rangee: c.closest('.taille-texte-rangee').getBoundingClientRect().height }; })()`);
    assert.ok(curseur.cible >= 44, `cible tactile du curseur : ${curseur.cible} px`);
    assert.ok(curseur.rangee < 36, `la rangée du curseur ne grandit pas : ${curseur.rangee} px`);

    await ouvrir('apparence', 1180, 820);
    const apparence = await evaluer(COMMANDES);
    assert.ok(apparence.includes('Intensité du verre'), 'le verre se règle dans Apparence');
    assert.ok(await evaluer('!!document.querySelector("#reglages .ios-detail-contenu .ios-icones-styles")'), 'style des icônes dans Apparence');
    for (const nom of ['Texte en gras', 'Réduire les animations']) assert.ok(!apparence.includes(nom), `plus de doublon « ${nom} » dans Apparence`);
    assert.ok(!await evaluer(`[...document.querySelectorAll('#reglages .ios-titre-groupe')].some((t) => t.textContent.startsWith('Zoom'))`), 'plus de zoom dans Apparence');
    assert.deepEqual((await evaluer(VERS)).filter((d) => ['texte', 'verre', 'programmation'].includes(d)), [], 'plus de sous-page Verre, Programmation ni Texte');
    // Apparence automatique : le programme se choisit sur place, en retrait sous « Automatique ».
    await evaluer(`document.querySelector('#reglages [aria-label="Automatique"]').checked || document.querySelector('#reglages [aria-label="Automatique"]').click()`);
    await temoin.attendre(`[...document.querySelectorAll('#reglages .ios-detail-contenu .ios-titre')].some((t) => t.textContent === 'Programme personnalisé')`);

    await ouvrir('accueil', 1180, 820);
    assert.ok(!await evaluer('!!document.querySelector("#reglages .ios-detail-contenu .ios-icones-styles")'), 'le style des icônes a quitté Écran d’accueil');

    // Les anciens liens directs mènent à la rubrique qui contient désormais le réglage.
    for (const [ancien, titre] of [['texte', 'Accessibilité'], ['animation', 'Accessibilité'], ['verre', 'Apparence'], ['programmation', 'Apparence']]) {
      await ouvrir(ancien, 1180, 820);
      assert.equal(await evaluer(TITRE), titre, `ouvrir('${ancien}')`);
    }

    // Sans défilement en iPad paysage, iPad portrait et sur bureau, en clair et en sombre.
    for (const section of ['accessibilite', 'apparence']) {
      for (const [largeur, hauteur] of [[1180, 820], [820, 1180], [1440, 900]]) {
        for (const sombre of [false, true]) {
          await ouvrir(section, largeur, hauteur, sombre);
          const deborde = await evaluer(DEBORDE);
          assert.ok(deborde <= 1, `${section} à ${largeur} × ${hauteur}${sombre ? ' sombre' : ''} : ${deborde} px de trop`);
          if (section === 'accessibilite') {
            const lignes = await evaluer(`[...document.querySelectorAll('#reglages .ios-detail-contenu .ios-ligne')]
              .map((n) => n.offsetHeight)`);
            assert.ok(lignes.length > 0 && lignes.every((h) => h >= 44), 'lignes d’Accessibilité de 44 px de haut');
          }
        }
      }
    }
    assert.deepEqual([...temoin.erreurs], [], 'aucune erreur navigateur');
  } finally {
    await temoin.fermer();
  }
});
