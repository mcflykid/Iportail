import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exigerNavigateur } from '../outils/navigateur.mjs';
import { creerApplication } from './serveur-fixture.mjs';

const { playwright } = await exigerNavigateur('Retour au lanceur', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-retour-lanceur-'));
const apps = [
  ['playstation', 'dialog.ps-fenetre[open]'],
  ['xbox', 'dialog.xbox-fenetre[open]'],
  ['maison', 'dialog.maison-fenetre[open]'],
];
const parcours = [
  { fermeture: 'Échap', ouverture: 'clavier', mode: 'fenetres' },
  { fermeture: 'Échap', ouverture: 'clic', mode: 'fenetres' },
  { fermeture: 'Fermer', ouverture: 'clic', mode: 'fenetres' },
  { fermeture: 'Fermer', ouverture: 'toucher', mode: 'fenetres' },
  { fermeture: 'Échap', ouverture: 'clavier', mode: 'plein-ecran' },
  { fermeture: 'Accueil', ouverture: 'clic', mode: 'plein-ecran' },
  { fermeture: 'Accueil', ouverture: 'toucher', mode: 'plein-ecran' },
  { fermeture: 'Accueil', ouverture: 'clavier', mode: 'plein-ecran' },
];

const observer = (bouton) => {
  const decrire = (noeud) => {
    const { outlineStyle, outlineWidth, boxShadow, filter } = getComputedStyle(noeud);
    return { outlineStyle, outlineWidth: outlineStyle === 'none' ? '0px' : outlineWidth, boxShadow, filter };
  };
  const actif = document.activeElement;
  return {
    modalite: document.documentElement.dataset.entree,
    actif: actif?.dataset.systeme || actif?.id || actif?.getAttribute('aria-label') || actif?.localName,
    lanceurActif: actif === bouton,
    focusVisible: bouton.matches(':focus-visible'),
    bouton: decrire(bouton),
    tuile: decrire(bouton.querySelector('.tuile')),
    grille: decrire(document.querySelector('#pages')),
  };
};

let code, app;
const anomalies = [];
try {
  app = creerApplication({
    dossierDonnees: dossier, modulesActifs: apps.map(([nom]) => nom), role: 'prive',
    env: { EXIGER_2FA: '0', SUPERVISION_ACTIVE: '0' },
    journal(texte) { code ??= /Code d'installation .* : ([A-Z0-9-]+)$/.exec(texte)?.[1]; },
  });
  assert.ok((await app.auth.installer(code, randomBytes(24).toString('hex'), 'recette-lanceurs')).ok);
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const session = app.auth.creerSession();

  for (const moteur of [playwright.chromium, playwright.webkit]) {
    const navigateur = await moteur.launch();
    try {
      for (const { fermeture, ouverture, mode } of parcours) {
        const tactile = ouverture === 'toucher';
        const contexte = await navigateur.newContext({
          hasTouch: tactile, isMobile: tactile,
          viewport: tactile ? { width: 820, height: 1180 } : { width: 1280, height: 900 },
        });
        try {
          await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine }]);
          await contexte.addInitScript((valeur) => localStorage.setItem('nexus-ouverture-apps', valeur), mode);
          await contexte.route('**/*', async (route) => {
            const url = new URL(route.request().url());
            if (url.origin !== origine) return route.abort();
            if (/^\/admin\/api\/prive\/service\/(playstation|xbox)$/.test(url.pathname)) {
              return route.fulfill({ json: { demo: true, valeurs: [] } });
            }
            if (url.pathname !== '/admin/api/disposition' || route.request().method() !== 'GET') return route.continue();
            const reponse = await route.fetch();
            assert.ok(reponse.ok(), 'disposition privée de la fixture');
            const disposition = await reponse.json();
            const pagePrivee = disposition.pages.find(p => p.prive);
            pagePrivee.elements = apps.map(([id], col) => ({ type: 'systeme', id, col, lig: 0, w: 1, h: 1 }));
            await route.fulfill({ response: reponse, json: disposition });
          });

          const page = await contexte.newPage();
          const activer = (bouton) => tactile ? bouton.tap() : bouton.click();
          for (const [nom, selecteurDialogue] of apps) {
            await page.goto(origine);
            const lanceur = page.locator(`#pages .page.privee button.app[data-systeme="${nom}"]`).first();
            const index = await lanceur.evaluate(bouton => bouton.closest('.page').dataset.p);
            await page.locator(`[data-page-cible="${index}"]`).evaluate(bouton => bouton.click());
            await page.locator(`#pages .page[data-p="${index}"]:not([inert])`).waitFor();
            const avant = await lanceur.evaluate(observer);
            if (ouverture === 'clavier') await lanceur.press('Enter');
            else await activer(lanceur);

            const dialogue = page.locator(selecteurDialogue);
            await dialogue.waitFor({ state: 'visible' });
            if (fermeture === 'Échap') {
              await page.keyboard.press('Escape');
            } else if (fermeture === 'Fermer') {
              await activer(dialogue.locator('.capsule-fenetre'));
              await activer(dialogue.getByRole('button', { name: 'Fermer', exact: true }));
            } else {
              const accueil = dialogue.getByRole('button', { name: 'Accueil', exact: true });
              if (ouverture === 'clavier') await accueil.press('Enter');
              else await activer(accueil);
            }
            // L’attribut open disparaît après l’animation et le retour synchrone du focus.
            await dialogue.waitFor({ state: 'detached' });
            if (!tactile && ouverture !== 'clavier') await page.mouse.move(1, 1);
            const apres = await lanceur.evaluate(observer);
            const cas = [moteur.name(), nom, mode, ouverture, fermeture].join(' / ');
            console.log(cas, JSON.stringify({ avant, apres }));

            const clavier = ouverture === 'clavier';
            const indicateurClavier = apres.bouton.outlineStyle !== 'none' ||
              apres.bouton.boxShadow !== avant.bouton.boxShadow ||
              (apres.tuile.filter !== avant.tuile.filter && apres.tuile.filter === 'brightness(1.14)');
            const styleIdentique = ['bouton', 'tuile', 'grille'].every(cible =>
              Object.keys(avant[cible]).every(propriete => apres[cible][propriete] === avant[cible][propriete]));
            const attendu = clavier
              ? apres.modalite === 'clavier' && apres.lanceurActif && apres.focusVisible &&
                indicateurClavier
              : apres.modalite === 'pointeur' && styleIdentique;
            if (!attendu) anomalies.push(cas);
          }
        } finally {
          await contexte.close();
        }
      }
    } finally {
      await navigateur.close();
    }
  }
  assert.deepEqual(anomalies, [], 'écarts de modalité, de focus clavier ou de styles au retour au lanceur');
} finally {
  if (app) {
    await app.arreterModules();
    if (app.admin.listening) await new Promise(ok => app.admin.close(ok));
  }
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
