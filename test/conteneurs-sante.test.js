import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { creerBoutique } from '../server/prive/boutique.js';
import { projectionPublique, valider } from '../server/disposition.js';
import { aSurveiller, enService, statutSante } from '../web/public/widgets-sante.js';
import { obtenirRegistre } from '../outils/verifier-registre.mjs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromiumPourTests, chromiumSurDemande } from '../outils/navigateur.mjs';

const type = 'prive-conteneurs-sante';
const formats = [[2, 2], [4, 2], [4, 4], [4, 6]];
const widget = { type, label: 'Santé des conteneurs', config: {} };

function ancienneDisposition(w, h) {
  return {
    version: 2,
    widgets: { sante: widget, horloge: { type: 'horloge', label: 'Horloge', config: {} } },
    paysage: { dock: [], pages: [
      { id: 'public', nom: 'Accueil', elements: [{ type: 'widget', id: 'horloge', w: 2, h: 2, col: 0, lig: 0 }] },
      { id: 'prive', nom: 'Serveur', prive: true, elements: [{ type: 'widget', id: 'sante', w, h, col: 0, lig: 0 }] },
    ] },
  };
}

test('la Boutique et le registre exposent le widget privé dans les quatre formats validés', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-sante-registre-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const boutique = creerBoutique({ dossier, env: {} });
  const entree = (await boutique.lister()).find(({ typeWidget }) => typeWidget === type);
  assert.equal(entree?.nom, 'Santé des conteneurs');
  assert.equal(entree.prive, true);
  assert.equal(entree.categorie, 'Serveur');
  assert.equal(entree.typeWidget, type);
  assert.deepEqual(entree.tailles, formats);
  const { declarations } = await obtenirRegistre();
  assert.ok(declarations.find(([nom]) => nom === 'les types persistés')[1].includes(type));
  assert.equal(valider(ancienneDisposition(6, 4)).ok, false);
});

test('la migration v2 conserve le widget et sa taille sur une page privée', () => {
  for (const [w, h] of formats) {
    const resultat = valider(ancienneDisposition(w, h), { lectureHistorique: true });
    assert.equal(resultat.ok, true, resultat.erreurs?.join(' '));
    const d = resultat.disposition;
    assert.equal(d.version, 3);
    assert.deepEqual(d.widgets.sante, widget);
    assert.deepEqual(d.pages.find(({ id }) => id === 'prive')?.elements[0], { type: 'widget', id: 'sante', w, h, col: 0, lig: 0 });
    assert.equal(valider(d).ok, true);
    assert.equal(projectionPublique(d).widgets.sante, undefined);
  }
});

test('la santé distingue le démarrage Docker, l’absence de sonde et les redémarrages répétés', () => {
  const demarrage = { etat: 'running', sante: 'en-demarrage', redemarrages: 0 };
  assert.equal(statutSante(demarrage), 'Démarrage');
  assert.equal(aSurveiller(demarrage), true);
  const sansSonde = { etat: 'running', sante: 'aucune', redemarrages: 0 };
  assert.equal(enService(sansSonde), true);
  assert.equal(aSurveiller(sansSonde), false);
  assert.equal(statutSante({ ...sansSonde, redemarrages: 3 }), 'Redémarrages répétés');
});

test('l’atelier rend les quatre formats aux quatre échelles dans les deux thèmes', async (t) => {
  if (!chromiumSurDemande()) return t.skip('Chromium sur demande : AVEC_CHROMIUM=1.');
  const executable = await chromiumPourTests();
  if (!executable) return t.skip('Chromium absent.');
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-sante-atelier-'));
  const app = creerApplication({
    dossierDonnees: join(dossier, 'donnees'), role: 'prive',
    env: { DEV: '1', AUTH_DESACTIVEE: '1' }, journal() {},
  });
  let chrome;
  t.after(async () => {
    await chrome?.fermer();
    if (app.admin.listening) {
      app.admin.closeAllConnections();
      await new Promise((resolve) => app.admin.close(resolve));
    }
    await app.supervision?.arreter();
    await rm(dossier, { recursive: true, force: true });
  });
  try {
    app.admin.listen(0, '127.0.0.1');
    await once(app.admin, 'listening');
  } catch (e) {
    if (['EACCES', 'EPERM'].includes(e.code)) return t.skip('Écoute locale interdite par le bac à sable.');
    throw e;
  }
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  chrome = await ouvrirChromium(executable, join(dossier, 'chrome'), origine);
  for (const echelle of [72, 84, 96, 112]) for (const sombre of [0, 1]) {
    const url = origine + '/admin/app/atelier.html?q=sant&case=' + echelle + '&sombre=' + sombre;
    await chrome.appeler('Page.navigate', { url });
    await attendre(chrome, `location.href === ${JSON.stringify(url)} && document.querySelectorAll('.sante-contenu').length === 4`);
    for (let i = 0; i < 4; i++) {
      const carte = `document.querySelectorAll('.sante-contenu')[${i}]`;
      await chrome.evaluer(`${carte}.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })`);
      await attendre(chrome, `!${carte}.textContent.includes('Chargement…')`);
    }
    // Depuis #522, chaque conteneur est une ligne « nom · statut » avec sa forme (plus de .sante-nom séparé).
    assert.equal(await chrome.evaluer(`document.querySelectorAll('.sante-ligne').length`), 8);
    assert.deepEqual(await chrome.evaluer(`[...document.querySelectorAll('.atelier-taille > small')].map(n => n.textContent)`),
      ['Petit · 2×2', 'Moyen · 4×2', 'Grand · 4×4', 'Énorme · 4×6']);
    assert.equal(await chrome.evaluer(`document.querySelector('.sante-contenu b').textContent`), '1 / 3');
    assert.deepEqual(await chrome.evaluer(`[...document.querySelectorAll('.sante-moyen .sante-ligne')].map(n => n.textContent.split(' · ')[0].replace(/^[✓!×]/, ''))`),
      ['indexeur-demo', 'sauvegarde-demo']);
    assert.equal(await chrome.evaluer(`document.querySelectorAll('.sante-infos').length`), 3);
    await chrome.evaluer(`document.querySelector('.sante-moyen button').click()`);
    await attendre(chrome, `document.querySelector('dialog[open] dl')`);
    assert.match(await chrome.evaluer(`document.querySelector('dialog').textContent`), /indexeur-demo.*Défaillant.*bibliotheque:stable.*Redémarrages4.*inconnue/);
    await chrome.evaluer(`document.querySelector('dialog .trait-accueil').click()`);
    await attendre(chrome, `!document.querySelector('dialog')`);
    assert.equal(await chrome.evaluer(`document.activeElement === document.querySelector('.sante-moyen button')`), true);
  }

  for (const [filtre, selecteur] of [['prive-conteneurs', '.conteneur-ligne'], ['prive-conteneur', '.conteneur-titre']]) {
    const url = origine + '/admin/app/atelier.html?q=' + filtre;
    await chrome.appeler('Page.navigate', { url });
    await attendre(chrome, `location.href === ${JSON.stringify(url)} && document.querySelector(${JSON.stringify(selecteur)})`);
    if (filtre === 'prive-conteneur') {
      const carte = `document.querySelector('.conteneur-titre').closest('.conteneur')`;
      await chrome.evaluer(`${carte}.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })`);
      await attendre(chrome, `${carte}.querySelector('.badge-etat.vert')`);
    }
    await chrome.evaluer(`document.querySelector(${JSON.stringify(selecteur)}).click()`);
    await attendre(chrome, `document.querySelector('dialog[open] dl')`);
    assert.equal(await chrome.evaluer(`document.querySelector('dialog h2').textContent`), 'plex');
    assert.match(await chrome.evaluer(`document.querySelector('dialog').textContent`), /Imageinconnue/);
  }
  assert.deepEqual([...chrome.erreurs], []);
});

async function attendre(chrome, expression) {
  for (let i = 0; i < 50; i++) {
    if (await chrome.evaluer(`Boolean(${expression})`)) return;
    await pause(100);
  }
  assert.fail('L’atelier n’a pas atteint l’état attendu. ' + [...chrome.erreurs].join(' · '));
}
