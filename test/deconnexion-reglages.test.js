import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium, trouverChromium } from '../outils/banc/chromium.mjs';

const chromium = await trouverChromium();

test('déconnexion depuis la carte Administrateur ferme uniquement la session courante', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'deconnexion-reglages-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'tout', env: {}, journal() {} });
  let navigateur;
  try {
    await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.admin.address().port}`;
    const sessionA = app.auth.creerSession();
    const sessionB = app.auth.creerSession();
    const profil = join(dossier, 'chromium');
    await mkdir(profil);
    navigateur = await ouvrirChromium(chromium, profil, origine);
    const { appeler, evaluer, erreurs, echecs } = navigateur;
    await appeler('Network.setCookie', { url: origine, name: app.auth.nomCookie, value: sessionA.jeton });

    for (const width of [430, 1280]) {
      await appeler('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width === 430 });
      await appeler('Page.navigate', { url: origine + '/' });
      for (let i = 0; i < 150 && !(await evaluer('document.readyState === "complete" && !!document.querySelector("[data-systeme=reglages]")')); i++) await pause(40);
      await evaluer(`sessionStorage.removeItem('nexus-privees')`);
      await evaluer(`document.querySelector('[data-systeme="reglages"]').click()`);
      for (let i = 0; i < 150 && !(await evaluer('!!document.querySelector(".fenetre-visiteur[open]")')); i++) await pause(40);
      const carte = await evaluer(`(() => {
        const compte=document.querySelector('.compte-bloc');
        const sortie=compte?.querySelector('.compte-deconnexion');
        return {visible:Boolean(sortie && getComputedStyle(sortie).display!=='none' && sortie.getBoundingClientRect().width),
          privees:sessionStorage.getItem('nexus-privees'), largeur:innerWidth};
      })()`);
      assert.deepEqual(carte, { visible: true, privees: null, largeur: width }, 'le bouton reste accessible même quand les pages privées sont masquées');
      if (width === 430) continue;
      await evaluer(`document.querySelector('.compte-bloc .compte-deconnexion').click()`);
      for (let i = 0; i < 150 && (await evaluer('document.body.classList.contains("session-ouverte")')); i++) await pause(40);
      assert.equal(await evaluer('document.body.classList.contains("session-ouverte")'), false, 'le portail revient au mode visiteur');
      assert.equal(await evaluer("sessionStorage.getItem('nexus-privees')"), null, 'le choix des pages privées est effacé');
      await appeler('Page.reload', { ignoreCache: true });
      for (let i = 0; i < 150 && !(await evaluer('document.readyState === "complete"')); i++) await pause(40);
      assert.equal(await evaluer(`(async () => (await fetch('/admin/api/prive/journal-connexions')).status)()`), 401,
        'après rechargement, le navigateur ne peut plus lire le journal privé');
      assert.equal((await fetch(origine + '/admin/api/prive/journal-connexions', { headers: { cookie: `${app.auth.nomCookie}=${sessionA.jeton}` } })).status, 401,
        'la session déconnectée est refusée côté serveur');
    }

    const reponseB = await fetch(origine + '/admin/api/prive/journal-connexions', { headers: { cookie: `${app.auth.nomCookie}=${sessionB.jeton}` } });
    assert.equal(reponseB.status, 200, 'la seconde session reste active');
    const journal = await reponseB.json();
    assert.ok(journal.lignes.some((ligne) => ligne.evenement === 'deconnexion'), 'la déconnexion a laissé une trace au journal');
    const erreursAvantDeconnexion = [...erreurs].filter((message) => !message.includes('401 (Unauthorized) · /admin/api/prive/'));
    const echecsInattendus = [...echecs].filter((message) => !message.startsWith('HTTP 401 · /admin/api/prive/'));
    assert.deepEqual(erreursAvantDeconnexion, [], 'aucune erreur navigateur avant déconnexion');
    assert.deepEqual(echecsInattendus, [], 'aucun échec réseau autre que le refus attendu des API privées');
  } finally {
    await navigateur?.fermer();
    for (const serveur of [app.admin, app.publique]) {
      serveur.closeAllConnections();
      if (serveur.listening) await new Promise((resolve) => serveur.close(resolve));
    }
    app.connexions?.fermer?.();
    await rm(dossier, { recursive: true, force: true });
  }
});
