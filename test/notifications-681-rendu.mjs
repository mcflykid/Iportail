import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { viaMemoire } from './maison-http-memoire.mjs';
import { exigerNavigateur, argumentsChromium } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Notifications GH-681', { playwright: true });
const adresse = 'https://discord.com/api/webhooks/123456789012345611/' + 'X'.repeat(40);
const origine = 'http://127.0.0.1:17381';

async function verifierEtat(navigateur, avecSalon) {
  const dossier = await mkdtemp(join(tmpdir(), 'notifications-681-'));
  let code, contexte;
  try {
    const app = creerApplication({
      dossierDonnees: dossier,
      journal: (texte) => { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; },
      env: { DEV: '1', EXIGER_2FA: '0', SUPERVISION_WEBHOOK_NEXUS: avecSalon ? adresse : '' },
      appelerSupervision: async () => Response.json({ fictif: true }),
    });
    assert.equal((await app.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok, true);
    const session = app.auth.creerSession();

    contexte = await navigateur.newContext({ hasTouch: true, reducedMotion: 'reduce' });
    await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
    await contexte.route('**/*', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origine) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      const headers = await req.allHeaders();
      const { statut, entetes, corps } = await viaMemoire(app.admin, url.pathname + url.search, {
        method: req.method(),
        // WebKit ne transmet pas toujours le cookie d’une requête interceptée : la session de recette est reposée ici.
        headers: { ...headers, cookie: app.auth.nomCookie + '=' + session.jeton, host: url.host }, body: req.postDataBuffer() ?? undefined,
      });
      delete entetes.connection;
      delete entetes['transfer-encoding'];
      return route.fulfill({ status: statut, headers: entetes, body: corps });
    });
    const page = await contexte.newPage();
    await page.addLocatorHandler(page.locator('dialog.nouveautes-feuille[open]'),
      feuille => feuille.getByRole('button', { name: 'J’ai vu' }).click());

    for (const [width, height] of [[390, 844], [820, 1180], [1440, 900]]) {
      for (const colorScheme of ['light', 'dark']) {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme });
        // Connecté, /admin/ redirige vers l’accueil ; WebKit ne sait pas rejouer une redirection interceptée.
        await page.goto(origine + '/');
        await page.locator('#dock [data-systeme="reglages"]').click();
        await page.locator('#reglages [data-destination="notifications"]').first().click();
        const panneau = page.locator('#reglages .ios-detail-contenu');
        const entete = panneau.locator('.ios-notif-hero').first();
        const message = avecSalon ? /1 salon Discord répond/ : 'Aucun salon Discord pour l’instant.';
        await entete.getByText(message).waitFor();
        await page.evaluate(async (sombre) => {
          document.body.classList.toggle('sombre', sombre);
          await document.fonts.ready;
        }, colorScheme === 'dark');
        assert.equal(await entete.getByRole('heading', { name: 'Notifications', exact: true }).count(), 1);
        assert.deepEqual(await entete.locator('.ios-notif-puce').allTextContents(), ['Portail', 'Bannières', 'Discord']);
        const mesures = await panneau.evaluate((el) => {
          const panneau = el.getBoundingClientRect();
          const titre = el.querySelector('.ios-notif-hero h3');
          const icone = el.querySelector('.ios-notif-hero > .ios-pict').getBoundingClientRect();
          const textesHorsPanneau = [];
          for (const texte of el.querySelectorAll('.ios-notif-hero :is(h3, .ios-notif-etat > span:last-child, .ios-notif-puce)')) {
            const plage = document.createRange();
            plage.selectNodeContents(texte);
            if ([...plage.getClientRects()].some(r => r.left < panneau.left - 1 || r.right > panneau.left + el.clientWidth + 1)) {
              textesHorsPanneau.push(texte.textContent);
            }
          }
          return {
            document: document.documentElement.scrollWidth,
            panneau: el.clientWidth,
            contenu: el.scrollWidth,
            ecart: titre.getBoundingClientRect().left - icone.right,
            textesHorsPanneau,
          };
        });
        const cas = `${width} × ${height} / ${colorScheme} / ${avecSalon ? 'avec' : 'sans'} salon`;
        assert.ok(mesures.document <= width + 1 && mesures.contenu <= mesures.panneau + 1, cas + ' : ' + JSON.stringify(mesures));
        assert.deepEqual(mesures.textesHorsPanneau, [], cas);
        assert.ok(mesures.ecart >= 0 && mesures.ecart <= 20, cas + ' : espace après le pictogramme ' + mesures.ecart);
        console.log(cas + ' : OK');
      }
    }
  } finally {
    await contexte?.close();
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

for (const moteur of ['chromium', 'webkit']) {
  console.log(moteur);
  const navigateur = await playwright[moteur].launch(moteur === 'chromium'
    ? { executablePath: process.env.CHROMIUM_BIN || undefined, args: argumentsChromium() }
    : {});
  try {
    await verifierEtat(navigateur, false);
    await verifierEtat(navigateur, true);
  } finally {
    await navigateur.close();
  }
}
