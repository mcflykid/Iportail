// Gabarit commun des widgets : une seule matière et les mêmes couleurs de texte pour toutes les cartes
// d’un écran, comme sur l’accueil d’un iPad, quel que soit le thème, le style d’icônes ou la réduction.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();
const tete = (titre) => `<header><h3><span>${titre}</span></h3><span class="resume">Démonstration</span></header>`;
const temoin = '<!doctype html><html lang="fr"><meta charset="utf-8">'
  + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css">'
  + '<body><main id="pages"><div class="page">'
  + `<article class="carte sorties" id="public">${tete('Prochaines sorties')}<p class="etat">Aucune sortie</p></article>`
  + `<article class="carte prive-carte conteneur" id="prive">${tete('Sonarr')}`
  + '<div class="metriques"><div class="metrique"><span class="lib">CPU</span><b>1,1 %</b></div></div></article>'
  + `<article class="carte disques" id="disques">${tete('Serveur')}<p class="etat">7 / 10 en bon état</p></article>`
  + `<article class="carte prive-carte prive-stats stats-petit hors-ligne" id="stats">${tete('CPU du serveur')}`
  + '<div class="stats-zone"></div><p class="stats-etat">Supervision indisponible.</p></article>'
  + `<article class="carte prive-carte lumieres" id="lumieres">${tete('Lumières')}<div class="lumieres-grille">`
  + '<button type="button" class="lumiere"><svg class="lumiere-ico" viewBox="0 0 24 24"><path d="M9 18h6"/></svg>'
  + '<b>Lampadaire</b><small>Éteinte</small></button></div><p class="lumieres-message">Pont injoignable</p></article>'
  + `<article class="carte prive-carte widget-imprimante" id="imprimante">${tete('Imprimante HP')}<div class="hp-widget-encres">`
  + '<div class="hp-widget-cartouche" data-teinte="noir"><span>Noir</span><strong>50 %</strong><div class="viz-capacite" role="meter" data-niveau="normal"><span class="viz-remplissage"></span></div></div></div></article>'
  + `<article class="carte prive-carte conteneur sante-conteneurs" id="sante">${tete('Santé Docker')}<ul class="sante-liste"><li><button type="button" class="sante-tuile"><span class="sante-nom">sonarr</span><small>Sain</small></button></li></ul></article>`
  + `<article class="carte prive-carte conteneur serveur-variante" data-machine="synology" id="serveur">${tete('Synology')}<div class="serveur-baies"><button type="button" data-statut="attention">2</button><button type="button" data-statut="erreur">3</button></div></article>`
  + `<article class="carte prive-carte camera" id="camera">${tete('Caméra')}<p class="camera-etat">Aperçu en cours de chargement</p></article>`
  + '</div></main></body></html>';

test('toutes les cartes de widget partagent la matière et les couleurs du thème', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'gabarit-widgets-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'tout', env: { DEV: '1' }, journal() {} });
  const gerer = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gerer);
  app.admin.on('request', (req, res) => (req.url === '/temoin-gabarit'
    ? res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(temoin)
    : gerer(req, res)));
  let navigateur;
  try {
    await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
    const origine = 'http://127.0.0.1:' + app.admin.address().port;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    await appeler('Page.navigate', { url: origine + '/temoin-gabarit' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete" && document.styleSheets.length === 2')); i++) await pause(30);
    const etats = [
      ['clair', 'verre-renforce', 'automatique'], ['clair sans curseur', '', 'automatique'],
      ['sombre', 'sombre verre-renforce', 'automatique'], ['icônes sombres', 'verre-renforce', 'sombre'],
      ['transparent', 'verre-renforce', 'transparent'], ['teinté', 'verre-renforce', 'teinte'],
      ['transparence réduite', 'verre-renforce transparence-reduite', 'automatique'],
      ['contraste', 'verre-renforce contraste', 'automatique'], ['sombre et contraste', 'sombre verre-renforce contraste', 'automatique'],
    ];
    for (const [nom, classes, icones] of etats) {
      const mesures = JSON.parse(await evaluer(`(() => {
        document.body.className = ${JSON.stringify(classes)};
        document.body.dataset.icones = ${JSON.stringify(icones)};
        // Couleur attendue d’un texte secondaire, résolue sur la carte publique.
        const sonde = document.createElement('i');
        document.querySelector('#public').append(sonde);
        sonde.style.color = 'var(--texte-2)';
        const secondaire = getComputedStyle(sonde).color;
        sonde.style.color = 'var(--attention)';
        const attention = getComputedStyle(sonde).color;
        sonde.style.color = 'var(--erreur)';
        const erreur = getComputedStyle(sonde).color;
        sonde.style.color = 'var(--voile-texte)';
        const voile = getComputedStyle(sonde).color;
        sonde.remove();
        const lire = (id) => {
          const carte = document.getElementById(id), s = getComputedStyle(carte);
          return { fond: s.backgroundColor, image: s.backgroundImage, filtre: s.backdropFilter, texte: s.color,
            resume: getComputedStyle(carte.querySelector('.resume')).color };
        };
        const lib = getComputedStyle(document.querySelector('#prive .lib')).color;
        const titreWidget = getComputedStyle(document.querySelector('#public header h3')).fontSize;
        const valeurWidget = getComputedStyle(document.querySelector('#prive .metrique b')).fontSize;
        const camera = getComputedStyle(document.querySelector('#camera .camera-etat'));
        const santeEtat = getComputedStyle(document.querySelector('#sante .sante-tuile small')).color;
        const etat = getComputedStyle(document.querySelector('#stats .stats-etat')).display;
        const lampe = document.querySelector('#lumieres .lumiere');
        const lumieres = { nom: getComputedStyle(lampe.querySelector('b')).color, titre: getComputedStyle(document.querySelector('#public h3 > span')).color,
          ico: getComputedStyle(lampe.querySelector('.lumiere-ico')).stroke, tuile: getComputedStyle(lampe).color,
          message: getComputedStyle(document.querySelector('.lumieres-message')).color };
        const jauge = document.querySelector('#imprimante .viz-capacite');
        const encre = { valeur: getComputedStyle(jauge.firstElementChild).backgroundColor, rail: getComputedStyle(jauge).backgroundColor };
        const baies = [...document.querySelectorAll('#serveur .serveur-baies > *')].map((b) => getComputedStyle(b).borderTopColor);
        return JSON.stringify({ secondaire, attention, erreur, voile, baies, lumieres, encre, camera: { texte: camera.color, fond: camera.backgroundColor }, santeEtat, sante: lire('sante'), serveur: lire('serveur'), public: lire('public'), prive: lire('prive'), disques: lire('disques'), stats: lire('stats'), lib, titreWidget, valeurWidget, etat });
      })()`));
      // Transparent et Teinté écrivent tous les textes en blanc sur le fond, comme les widgets teintés d’iPadOS.
      const secondaire = ['transparent', 'teinte'].includes(icones) ? 'rgb(255, 255, 255)' : mesures.secondaire;
      for (const id of ['prive', 'disques', 'stats', 'sante', 'serveur']) {
        for (const cle of ['fond', 'image', 'filtre', 'texte']) {
          assert.equal(mesures[id][cle], mesures.public[cle], `${nom} : ${cle} de #${id}`);
        }
        if (id !== 'disques') assert.equal(mesures[id].resume, secondaire, `${nom} : texte secondaire de #${id}`);
      }
      assert.equal(mesures.lib, secondaire, `${nom} : libellé de mesure`);
      assert.equal(mesures.titreWidget, '12px', `${nom} : titre de widget compact`);
      assert.equal(mesures.valeurWidget, '13px', `${nom} : valeur conservée`);
      // Baies d’un serveur : le filet d’état suit les jetons sémantiques du thème, lisibles sur la matière commune.
      assert.deepEqual(mesures.baies, [mesures.attention, mesures.erreur], `${nom} : filets d’état des baies`);
      // Transparent et Teinté écrivent le texte en blanc sur la teinte : les repères d’état prennent la paire sombre, lisible à côté.
      if (['transparent', 'teinte'].includes(icones)) assert.deepEqual(mesures.baies, ['rgb(255, 211, 139)', 'rgb(255, 129, 121)'], `${nom} : filets sur une teinte`);
      assert.equal(mesures.santeEtat, secondaire, `${nom} : état d’un conteneur dans Santé Docker`);
      // Bandeau d’état de la caméra : texte du widget sur un fond dérivé, jamais un aplat sombre en clair.
      assert.equal(mesures.camera.texte, mesures.public.texte, `${nom} : bandeau de la caméra`);
      assert.notEqual(mesures.camera.fond, 'rgb(38, 38, 44)', `${nom} : fond du bandeau de la caméra`);
      // Sur une teinte (Transparent, Teinté), le texte blanc du bandeau garde une protection sombre, jamais un voile blanc.
      if (['transparent', 'teinte'].includes(icones)) assert.equal(mesures.camera.fond, mesures.voile, `${nom} : protection du bandeau`);
      // Lampe éteinte : nom, icône et message suivent le thème, comme les autres textes.
      assert.equal(mesures.lumieres.nom, mesures.lumieres.titre, `${nom} : nom d’une lampe éteinte`);
      assert.equal(mesures.lumieres.tuile, mesures.public.texte, `${nom} : texte de la tuile de lampe`);
      assert.equal(mesures.lumieres.ico, mesures.secondaire, `${nom} : icône d’une lampe éteinte`);
      // Jauge d’encre noire : couleur du texte du widget sur un rail dérivé de cette couleur.
      assert.equal(mesures.encre.valeur, mesures.public.texte, `${nom} : jauge d’encre noire`);
      assert.notEqual(mesures.encre.rail, mesures.encre.valeur, `${nom} : rail distinct de l’encre`);
      // Convention commune des messages d’absence : couleur du widget.
      if (!['transparent', 'teinte'].includes(icones)) assert.equal(mesures.lumieres.message, mesures.public.texte, `${nom} : message des Lumières`);
      assert.notEqual(mesures.etat, 'none', `${nom} : message d’état visible en petit format`);
    }
    await evaluer('document.documentElement.style.setProperty("--echelle-texte", "1.4")');
    const zoom = JSON.parse(await evaluer(`JSON.stringify({
      titre: getComputedStyle(document.querySelector('#public header h3')).fontSize,
      valeur: getComputedStyle(document.querySelector('#prive .metrique b')).fontSize
    })`));
    assert.equal(zoom.titre, '16.8px', 'le titre de widget suit le zoom de texte');
    assert.equal(zoom.valeur, '13px', 'la valeur mesurée n’est pas réduite');
  } finally {
    await navigateur?.fermer?.();
    await app.arreterModules();
    app.admin.closeAllConnections();
    await new Promise(ok => app.admin.close(ok));
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
