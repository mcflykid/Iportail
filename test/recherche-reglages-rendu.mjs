// Recette Chromium sur serveur de démonstration : node test/recherche-reglages-rendu.mjs
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { REGLAGES_RECHERCHABLES } from '../web/public/recherche-reglages.js';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { chromium: CHROMIUM } = await exigerNavigateur('Recherche dans Réglages', { chromium: true });

const navigateur = CHROMIUM;
const dossier = await mkdtemp(join(tmpdir(), 'nx-recherche-reglages-'));
const app = creerApplication({
  env: { DEV: '1', MODULES_DESACTIVES: 'fichiers,freebox' }, dossierDonnees: dossier, journal() {},
});
await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
const origine = `http://127.0.0.1:${app.admin.address().port}`;
const apiDiscord = '/admin/api/prive/notifications/discord';
let chrome;
try {
  chrome = await ouvrirChromium(navigateur, join(dossier, 'profil'), origine);
  {
    const { appeler: cdp, evaluer, erreurs } = chrome;
    await cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: `globalThis.erreursRecette = [];
        addEventListener('error', e => erreursRecette.push(e.message));
        addEventListener('unhandledrejection', e => erreursRecette.push(String(e.reason)));`,
    });
    async function attendre(expression) {
      for (let i = 0; i < 100; i++) {
        if (await evaluer(expression)) return;
        await pause(50);
      }
      assert.fail(`Délai dépassé pour ${expression} (${[...erreurs].join(', ')})`);
    }
    const q = JSON.stringify;
    const elem = (s) => `document.querySelector(${q(s)})`;
    const clic = (s) => evaluer(`${elem(s)}.click()`);
    const focus = (s) => attendre(`document.activeElement === ${elem(s)} && Boolean(${elem(s)})`);
    const touche = async (key) => {
      const virtual = { Enter: 13, Escape: 27 };
      for (const type of ['rawKeyDown', 'keyUp'])
        await cdp('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: virtual[key] });
    };
    const recherche = '#ouvrir-recherche';
    const champ = '.recherche-rapide input';
    const dialogue = '#reglages[open]';
    const titre = dialogue + ' .ios-titre-barre';
    const contenu = dialogue + ' .ios-detail-contenu';
    const actions = '.recherche-rapide .recherche-action';
    const fermerReglages = async ({ clavier = false } = {}) => {
      if (clavier) await touche('Escape');
      else await evaluer(`${elem(dialogue)}.close()`);
      await attendre(`!${elem('#reglages')}`);
    };
    const chercher = async (texte) => {
      await evaluer(`${elem(recherche)}.focus()`);
      await clic(recherche);
      await focus(champ);
      await cdp('Input.insertText', { text: texte });
    };
    const action = (libelle, groupe) => `[...document.querySelectorAll(${q(actions)})].find(b =>
      b.querySelector('.recherche-libelle > span')?.textContent === ${q(libelle)}
      && (!${q(groupe ?? '')} || b.closest('section')?.querySelector('h2')?.textContent === ${q(groupe ?? '')}))`;
    const ouvrirResultat = async (libelle) => {
      await chercher(libelle);
      assert.ok(await evaluer(`Boolean(${action(libelle, 'Réglages')})`), libelle);
      await evaluer(`${action(libelle, 'Réglages')}.click()`);
      await attendre(`!!${elem(titre)} /* ${libelle} */`);
      return evaluer(`${elem(titre)}.textContent`);
    };

    await cdp('Page.navigate', { url: origine });
    await attendre(`!!${elem('body.pret ' + recherche)}`);
    await chercher('Salons Discord');
    assert.equal(await evaluer(`Boolean(${action('Salons Discord')})`), false);
    await touche('Escape');
    await focus(recherche);
    assert.equal(await evaluer(`fetch(${q(apiDiscord)}).then(r => r.status)`), 401);
    assert.deepEqual(await evaluer('erreursRecette'), []);

    const session = app.auth.creerSession();
    await cdp('Network.setCookie', { name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true });
    await evaluer("sessionStorage.setItem('nexus-privees', '1'); localStorage.setItem('nexus-ouverture-apps', 'fenetres')");
    await cdp('Page.reload');
    await attendre(`!!${elem('body.session-ouverte ' + recherche)}`);
    assert.equal(await evaluer(`fetch(${q(apiDiscord)}).then(r => r.status)`), 200);
    const statutFreebox = await evaluer("fetch('/admin/api/prive/modules').then(r => r.json()).then(r => r.modules.includes('freebox'))");
    assert.equal(statutFreebox, false);
    await chercher('Fichiers');
    assert.equal(await evaluer(`Boolean(${action('Fichiers')})`), false);
    await touche('Escape');
    await chercher('Freebox');
    assert.equal(await evaluer(`Boolean(${action('Réseau')})`), false, 'Réseau suit la disponibilité du module Freebox');
    await touche('Escape');

    // Pages fondues dans un panneau plus large (refonte des Réglages) : leur résultat ouvre ce panneau et porte son titre.
    const fondues = { informations: 'Général', langue: 'Général', reinitialisation: 'Général', lisibilite: 'Accessibilité',
      texte: 'Accessibilité', animation: 'Accessibilité', verre: 'Apparence', programmation: 'Apparence', dock: 'Écran d’accueil et Dock', accueil: 'Écran d’accueil et Dock' };
    async function verifierDestination({ label, id, section, sous }) {
      const affiche = await ouvrirResultat(label);
      assert.equal(affiche, fondues[sous ?? section] ?? label, id);
      assert.ok(await evaluer(`${elem(contenu)}.childElementCount > 0`), id);
      await fermerReglages();
    }
    assert.ok(REGLAGES_RECHERCHABLES.length);
    for (const reglage of REGLAGES_RECHERCHABLES.filter((r) => r.section !== 'reseau')) await verifierDestination(reglage);

    for (const [width, height, mobile] of [[390, 844, true], [834, 1194, true], [1440, 900, false]]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
      for (const theme of ['light', 'dark']) {
        await cdp('Emulation.setEmulatedMedia', { features: [
          { name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' },
        ] });
        await attendre(`document.body.classList.contains('sombre') === ${theme === 'dark'}`);
        await chercher('Salons Discord');
        const resultat = action('Salons Discord', 'Meilleur résultat');
        assert.match(await evaluer(`${resultat}.innerText`), /Notifications › Salons Discord/);
        await touche('Enter');
        await attendre(`${elem(titre)}?.textContent === 'Salons Discord'`);
        await attendre(`${elem(contenu)}.querySelector('.ios-notif-cartes')?.childElementCount > 0`);
        await focus(titre);
        assert.equal(await evaluer(`${elem(contenu)}.scrollWidth <= ${elem(contenu)}.clientWidth`), true);
        const retour = dialogue + ' [aria-label="Retour à Notifications"]';
        await clic(retour);
        await attendre(`${elem(titre)}?.textContent === 'Notifications'`);
        await focus(dialogue + ' [data-destination="notif-discord"]');
        await fermerReglages({ clavier: true });
        await focus(recherche);
      }
    }

    assert.equal(await ouvrirResultat('Salons Discord'), 'Salons Discord');
    const reduire = async () => {
      await clic(dialogue + ' .capsule-fenetre');
      await clic(dialogue + ' [data-commande="reduire"]');
      await attendre(`!${elem('#reglages')}`);
      await attendre(`!!${elem('.dock-fenetre-reduite[aria-label="Restaurer Réglages"]')}`);
    };
    await reduire();
    await clic('.dock-fenetre-reduite[aria-label="Restaurer Réglages"]');
    await attendre(`${elem(titre)}?.textContent === 'Salons Discord'`);
    await reduire();
    assert.equal(await ouvrirResultat('Général'), 'Général', 'une destination explicite prime sur la rubrique réduite');
    await fermerReglages();

    await evaluer("sessionStorage.removeItem('nexus-privees')");
    await cdp('Page.reload');
    await attendre(`!!${elem('body.session-ouverte ' + recherche)}`);
    await chercher('Réseau');
    assert.equal(await evaluer(`Boolean(${action('Réseau')})`), false);
    await touche('Escape');

    // Même index que la recherche : le test doit détecter un ancien résultat malgré le repli.
    const index = await evaluer(`performance.getEntriesByType('resource').find(r => new URL(r.name).pathname === '/app/recherche-reglages.js').name`);
    for (const [section, sous, repli] of [['page-supprimee-test', null, 'Général'], ['notifications', 'salon-supprime-test', 'Notifications']]) {
      const label = 'Destination fantôme';
      const id = section + (sous ? '/' + sous : '');
      await evaluer(`import(${q(index)}).then(m => m.REGLAGES_RECHERCHABLES.push(${q({
        type: 'Réglage', id, label, chemin: [label], section, sous, cle: 'destination fantome',
      })}))`);
      await assert.rejects(verifierDestination({ label, id }), { code: 'ERR_ASSERTION', actual: repli, expected: label });
      assert.ok(await evaluer(`${elem(contenu)}.childElementCount > 0`));
      await fermerReglages();
      await evaluer(`import(${q(index)}).then(m => m.REGLAGES_RECHERCHABLES.pop())`);
    }
    assert.deepEqual(await evaluer('erreursRecette'), []);
  }
  console.log(`${REGLAGES_RECHERCHABLES.filter((r) => r.section !== 'reseau').length} destinations vérifiées et deux destinations fictives détectées.`);
} finally {
  await chrome?.fermer();
  await app.arreterModules();
  await new Promise(ok => { app.admin.close(ok); app.admin.closeAllConnections(); });
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
