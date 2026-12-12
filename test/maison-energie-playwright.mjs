// Recette isolée : PLAYWRIGHT_MODULE pointe vers l’installation locale de Playwright.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { demoEnedis } from '../server/prive/sources/enedis.js';
import { DEMO_ENERGIE } from '../web/public/maison-energie.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Énergie de Maison', { playwright: true });

const { chromium, webkit } = PLAYWRIGHT;
const [captures, mode] = process.argv.slice(2);
const dossier = await mkdtemp(join(tmpdir(), 'maison-energie-playwright-'));
const linky = demoEnedis(Date.parse('2026-11-24T10:00:00Z'));
const app = creerApplication({ modulesActifs: ['maison'], dossierDonnees: dossier, role: 'prive',
  env: {}, sourcesPrivees: {
    energieMaison: { lire: () => DEMO_ENERGIE, demarrer() {}, arreter() {} },
    lire: async (nom) => nom === 'enedis' ? linky : { elements: [] },
  }, journal() {} });
const gerer = app.admin.listeners('request')[0];
app.admin.removeListener('request', gerer);
app.admin.on('request', (req, res) => {
  if (req.url !== '/recette') return gerer(req, res);
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
    '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body class="session-ouverte"><main id="ecran"></main></body></html>');
});
async function verifierFermeture(page, moteur, tactile) {
  const maison = page.locator('.maison-fenetre');
  await page.keyboard.press('Escape');
  await maison.waitFor({ state: 'detached' });
  await page.evaluate(async () => {
    const { ouvrirMaison } = await import('/app/modules/maison/maison.js');
    const icone = document.createElement('button');
    icone.id = 'lancer-maison';
    icone.textContent = 'Ouvrir Maison';
    icone.addEventListener('click', () => void ouvrirMaison({ exemple: true, source: icone }));
    document.querySelector('#ecran').append(icone);
  });
  const icone = page.getByRole('button', { name: 'Ouvrir Maison' });
  const ouvrir = async (mode) => {
    await page.evaluate((choix) => localStorage.setItem('nexus-ouverture-apps', choix), mode);
    // Après le balayage envoyé par CDP, le défilement inertiel peut durer : un toucher pendant ce temps l'interrompt sans clic.
    // On attend donc que les positions de défilement restent identiques pendant deux images consécutives, puis on touche une fois.
    await page.waitForFunction(() => new Promise((resolve) => {
      const positions = () => [document.scrollingElement, document.querySelector('#ecran')].map((n) => (n ? n.scrollTop + ',' + n.scrollLeft : ''));
      let precedent = positions().join(), stables = 0;
      const image = () => {
        const courant = positions().join();
        stables = courant === precedent ? stables + 1 : 0;
        precedent = courant;
        if (stables >= 2) resolve(true); else requestAnimationFrame(image);
      };
      requestAnimationFrame(image);
    }));
    // Constaté en CI Linux (Chromium) : le premier toucher qui suit le balayage CDP ne produit aucun clic, même après la fin du
    // défilement et un délai de 600 ms testé (2 clics reçus pour 3 touchers) ; le second aboutit. On retouche donc une fois.
    await (tactile ? icone.tap() : icone.click());
    if (!(await maison.waitFor({ timeout: 2000 }).then(() => true, () => false))) await (tactile ? icone.tap() : icone.click());
    await maison.waitFor();
    assert.equal(await maison.locator('.maison-fermer').count(), 0);
  };
  const retour = async () => {
    await maison.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement.id), 'lancer-maison');
  };

  await ouvrir('plein-ecran');
  await page.keyboard.press('Escape');
  await retour();

  await ouvrir('plein-ecran');
  const accueil = maison.getByRole('button', { name: 'Accueil', exact: true });
  assert.ok((await accueil.boundingBox()).height >= 44);
  if (tactile && moteur === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    try {
      const r = await accueil.boundingBox();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      for (const [type, touchPoints] of [['touchStart', [{ x, y }]],
        ['touchMove', [{ x, y: y - 45 }]], ['touchEnd', []]]) {
        await cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      }
    } finally { await cdp.detach(); }
  } else if (tactile) await accueil.tap();
  else await accueil.click();
  await retour();

  await ouvrir('fenetres');
  const capsule = maison.getByRole('button', { name: 'Afficher les commandes de la fenêtre' });
  assert.equal(await capsule.isVisible(), true);
  await (tactile ? capsule.tap() : capsule.click());
  const fermer = maison.getByRole('button', { name: 'Fermer', exact: true });
  await (tactile ? fermer.tap() : fermer.click());
  await retour();
}

try {
  if (captures) await mkdir(captures, { recursive: true });
  await new Promise((ok, echec) => {
    app.admin.once('error', echec);
    app.admin.listen(0, '127.0.0.1', ok);
  });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const session = app.auth.creerSession();
  for (const [moteur, navigateur] of Object.entries({ chromium, webkit })) {
    if (mode === 'avant' && moteur !== 'chromium') continue;
    const instance = await navigateur.launch();
    try {
      for (const [format, width, height] of [['telephone', 390, 844], ['tablette', 768, 1024],
        ['tablette-paysage', 1024, 768], ['bureau', 1280, 800]]) {
        for (const [theme, colorScheme] of [['clair', 'light'], ['sombre', 'dark']]) {
          const page = await instance.newPage({ viewport: { width, height }, colorScheme,
            hasTouch: format !== 'bureau', reducedMotion: 'reduce' });
          try {
            page.setDefaultTimeout(7500);
            const erreurs = [], erreursPage = [];
            page.on('pageerror', (erreur) => erreurs.push(erreur.message));
            page.on('console', (m) => { if (m.type() === 'error') erreursPage.push(m.text()); });
            const automne = theme === 'sombre';
            let lecturesLinky = 0;
            if (mode !== 'avant') {
              const points = linky.courbe.points.filter(({ heure }) => !['09:30', '10:00'].includes(heure)
                && (automne || !['02:30', '03:00'].includes(heure))).map((p) => ({ ...p, w: 1000 }));
              if (automne) points.push({ heure: '02:30', w: 1000 }, { heure: '03:00', w: 1000 });
              await page.route('**/admin/api/prive/enedis', (route) => {
                lecturesLinky++;
                return route.fulfill({ json: { ...linky, tarifs: null,
                  courbe: { date: automne ? '2026-10-25' : '2026-03-29', intervalleMinutes: 30, points } } });
              });
              await page.route('**/admin/api/prive/maison/energie', (route) => route.fulfill({
                json: { ...DEMO_ENERGIE, tarifKwh: automne ? 0.2 : null },
              }));
            }
            await page.context().addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
            await page.goto(origine + '/recette');
            // Mode diagnostic : police plus large (Linux, Android) pour reproduire les libellés qui passent sur deux lignes.
            if (process.env.ENERGIE_POLICE_LARGE) await page.addStyleTag({ content: `body, body * { font-family: Verdana, 'DejaVu Sans', sans-serif !important; letter-spacing: .04em !important; }` });
            await page.evaluate(async (theme) => {
              document.body.classList.toggle('sombre', theme === 'sombre');
              const { ouvrirMaison } = await import('/app/modules/maison/maison.js');
              await ouvrirMaison({ onglet: 'Énergie' });
            }, theme);
            await page.locator('.energie-figure').first().waitFor();
            if (captures && moteur === 'chromium') {
              await page.locator('.energie-avance').click();
              await page.getByRole('button', { name: 'Année', exact: true }).click();
              await page.getByRole('tab', { name: 'Relevés' }).focus();
              await page.screenshot({ path: join(captures, `${mode ?? 'apres'}-${format}-${theme}.png`) });
              await page.getByRole('button', { name: 'Revenir au bilan' }).click();
            }
            if (mode !== 'avant') {
              const panneau = page.locator('.energie-panneau');
              async function verifierHauteur(vue) {
                const { x, y } = await panneau.evaluate((n) =>
                  ({ x: n.scrollWidth - n.clientWidth, y: n.scrollHeight - n.clientHeight }));
                const contexte = `${vue} sur ${width} × ${height} en ${theme}`;
                assert.ok(x <= 1, `${contexte} déborde de ${x} px en largeur`);
                if (width >= 768) assert.ok(y <= 1, `${contexte} défile sur ${y} px`);
              }
              const titre = panneau.locator('.energie-courbe h2');
              assert.ok(await titre.isVisible());
              await verifierHauteur('Bilan');
              assert.match(await panneau.innerText(), /Hier\s+[\d,.\s]+kWh/);
              const ayantDesBords = panneau.locator('.energie-graphique > svg').first();
              const trace = await ayantDesBords.boundingBox();
              const lire = async (position) => {
                if (format === 'bureau') await ayantDesBords.click({ position });
                else await ayantDesBords.tap({ position });
                return panneau.locator('output').first().textContent();
              };
              assert.match(await lire({ x: 2, y: trace.height / 2 }), /17 novembre · .* kWh/);
              assert.match(await lire({ x: trace.width - 2, y: trace.height / 2 }), /23 novembre · .* kWh/);
              const periodeBilan = (id) => panneau.locator('[data-periode-bilan="' + id + '"]');
              const avantPeriode = lecturesLinky;
              await periodeBilan('semaine').press('Home');
              await page.waitForFunction(() => document.activeElement?.dataset.periodeBilan === 'jour');
              assert.equal(await periodeBilan('jour').getAttribute('aria-pressed'), 'true');
              assert.equal(await panneau.getByLabel('Heure', { exact: true }).locator('option').count(), 24);
              const heures = panneau.getByLabel('Heure', { exact: true });
              await heures.selectOption('2');
              const detail = panneau.locator('output');
              assert.match(await detail.textContent(), automne ? /2 kWh · ≈ 0,40\s€.*doublée/ : /Heure inexistante/);
              await heures.selectOption('9');
              assert.match(await detail.textContent(), /Aucun relevé/);
              const zoneJour = await ayantDesBords.boundingBox();
              assert.match(await lire({ x: 1, y: zoneJour.height / 2 }), /0 h–1 h · .* kWh/);
              assert.match(await lire({ x: zoneJour.width - 1, y: zoneJour.height / 2 }), /23 h–24 h · .* kWh/);
              for (const [id, texte] of [['mois', '30 derniers jours'], ['annuel', '12 derniers mois'], ['semaine', '7 derniers jours']]) {
                await periodeBilan(id).click();
                assert.equal(await titre.textContent(), texte);
              }
              assert.equal(lecturesLinky, avantPeriode);
              await panneau.locator('.energie-avance').press('Enter');
              assert.equal(await page.evaluate(() => document.activeElement.dataset.vueEnergie), 'conso');
              const periodes = panneau.getByRole('group', { name: 'Période des relevés' });
              const mesures = await periodes.getByRole('button').evaluateAll((boutons) => boutons.map((bouton) => {
                const { x, y, width, height } = bouton.getBoundingClientRect();
                const texte = document.createRange();
                texte.selectNodeContents(bouton);
                return { x, y, width, height, lignes: texte.getClientRects().length };
              }));
              assert.equal(mesures.length, 4);
              assert.ok(mesures.every(({ y }) => Math.abs(y - mesures[0].y) < 1),
                `Les quatre périodes doivent apparaître sur une seule ligne : ${JSON.stringify(mesures)}`);
              assert.ok(mesures.every(({ width, height }) =>
                Math.abs(width - mesures[0].width) < 1 && width >= 44 && height >= 44));
              assert.ok(mesures.every(({ lignes }) => lignes === 1),
                `Les libellés restent sur une ligne (${moteur} ${format} ${theme}) : ${JSON.stringify(mesures)}`);
              const jour = periodes.getByRole('button', { name: 'Jour', exact: true });
              const annee = periodes.getByRole('button', { name: 'Année', exact: true });
              assert.equal(await periodes.locator('button[tabindex="0"]').count(), 1);
              await jour.press('Home');
              await jour.press('ArrowLeft');
              assert.equal(await annee.getAttribute('aria-pressed'), 'true');
              assert.ok(await annee.evaluate((b) => {
                const style = getComputedStyle(b);
                return document.activeElement === b && b.matches(':focus-visible')
                  && style.outlineStyle === 'solid' && Number.parseFloat(style.outlineWidth) >= 2;
              }));
              await annee.press('ArrowRight');
              assert.equal(await jour.getAttribute('aria-pressed'), 'true');
              if (format !== 'bureau') {
                await annee.tap();
                assert.equal(await annee.getAttribute('aria-pressed'), 'true');
              }
              for (const [nom, points] of [['Jour', 1], ['Semaine', 7], ['Mois', 30], ['Année', 12]]) {
                const filtre = panneau.getByRole('button', { name: nom, exact: true });
                await filtre.focus();
                await filtre.press('Enter');
                assert.equal(await filtre.getAttribute('aria-pressed'), 'true');
                assert.ok((await filtre.boundingBox()).height >= 44);
                assert.equal(await panneau.locator('.energie-valeurs li').count(), points);
                assert.ok(await panneau.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
                await verifierHauteur('Relevés · ' + nom);
              }
              await panneau.getByLabel('Autres analyses').selectOption('comparaison');
              assert.equal(await panneau.getByRole('row').count(), 7);
              await verifierHauteur('Comparaison annuelle');
              await panneau.getByLabel('Autres analyses').selectOption('annee');
              assert.ok(await panneau.getByLabel('Saison à explorer').isVisible());
              await verifierHauteur('Saison Tempo');
              await panneau.getByLabel('Autres analyses').selectOption('hchp');
              assert.match(await panneau.innerText(), /Heures (creuses|pleines)/i);
              await verifierHauteur('Heures creuses et pleines');
              await page.getByRole('tab', { name: 'Puissance' }).click();
              assert.match(await panneau.innerText(), /Moyenne · .* W/);
              await verifierHauteur('Puissance');
              const heure = panneau.getByLabel('Relevé', { exact: true });
              await heure.selectOption({ index: 0 });
              await heure.focus();
              assert.match(await panneau.locator('output').textContent(), /00:30 · .* W/);
              await heure.press('Escape');
              assert.match(await panneau.locator('output').textContent(), /Sélectionnez un relevé/);
              assert.equal(await page.evaluate(() => Boolean(document.querySelector('.maison-fenetre[open]'))), true);
              await page.getByRole('tab', { name: 'Coûts' }).click();
              assert.match(await panneau.locator('.energie-echelle').innerText(), /€/);
              await verifierHauteur('Coûts');
              await panneau.getByText('Toutes les valeurs', { exact: true }).click();
              assert.ok(await panneau.locator('.energie-valeurs li').first().isVisible());
              assert.ok(await panneau.getByRole('heading', { name: 'Détail d’un mois' }).isVisible());
              await page.getByRole('tab', { name: 'Appareils', exact: true }).first().click();
              assert.match(await panneau.innerText(), /Prise du bureau\s*0,036 kWh\s*Mesurée/);
              assert.match(await panneau.innerText(), /Lampe de la chambre\s*—\s*Aucun relevé/);
              assert.doesNotMatch(await panneau.innerText(), /Estimation incluse|Coût estimé/);
              await verifierHauteur('Appareils');
              const moisAppareils = panneau.getByRole('group', { name: 'Période', exact: true })
                .getByRole('button', { name: 'Mois', exact: true });
              await moisAppareils.press('End');
              assert.equal(await moisAppareils.getAttribute('aria-pressed'), 'true');
              assert.ok(await moisAppareils.evaluate((b) => document.activeElement === b));
              assert.ok(await panneau.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
              if (format !== 'telephone' && theme === 'clair') {
                let tentative = 0;
                await page.route('**/admin/api/prive/enedis', async (route) => {
                  tentative++;
                  if (tentative === 1) await route.fulfill({ json: { jours: [], courbeEtat: 'non-souscrite' } });
                  else if (tentative === 2) await route.fulfill({ status: 503, json: { erreur: 'connexion' } });
                  else await route.fulfill({ json: { ...linky, cout: null, tarifs: null } });
                });
                await page.reload();
                await page.evaluate(async () => {
                  const { ouvrirMaison } = await import('/app/modules/maison/maison.js');
                  await ouvrirMaison({ onglet: 'Énergie' });
                });
                await panneau.getByText('Aucun relevé Enedis disponible.').waitFor();
                assert.match(await panneau.innerText(), /MyElectricalData/);
                await periodeBilan('jour').click();
                assert.match(await panneau.innerText(), /autorisez la collecte.*MyElectricalData/);
                assert.equal(await panneau.locator('.energie-graphique').count(), 0);
                const reessayer = panneau.getByRole('button', { name: 'Réessayer' });
                await reessayer.focus();
                await reessayer.press('Enter');
                await panneau.getByText('Impossible de récupérer les relevés Enedis.').waitFor();
                const requete = page.waitForResponse('**/admin/api/prive/enedis');
                await reessayer.press('Enter');
                await requete;
                await reessayer.waitFor({ state: 'hidden' });
                // Le focus passe à « Avancé » au rendu qui suit la réponse : on l'attend plutôt que de le lire aussitôt.
                await page.waitForFunction(() => document.activeElement?.dataset.energieChamp === 'avance', null, { timeout: 5000 })
                  .catch(() => {});
                assert.equal(await page.evaluate(() => document.activeElement.dataset.energieChamp), 'avance');
                const tarif = panneau.getByRole('button', { name: 'Renseigner mon tarif' });
                if (format === 'tablette') await tarif.tap();
                else {
                  await tarif.focus();
                  await tarif.press('Enter');
                }
                await page.waitForFunction(() => document.activeElement.matches('.maison-feuille input[type=number]'));
                await page.getByRole('button', { name: 'Terminé' }).click();
                assert.equal(await page.evaluate(() => document.activeElement.dataset.energieChamp), 'tarif');
              }
            }
            if (mode !== 'avant') {
              try { await verifierFermeture(page, moteur, format !== 'bureau'); } catch (e) {
                // Le lanceur n'affiche que les 15 dernières lignes : le diagnostic tient en lignes courtes, puis on sort sans pile.
                const ligne = (nom, valeur) => console.log(`DIAG ${nom}: ${String(valeur).replace(/\s+/g, ' ').slice(0, 1800)}`);
                const etat = await page.evaluate(() => ({ html: document.body.innerHTML.slice(0, 1500),
                  stockage: localStorage.getItem('nexus-ouverture-apps'), grossier: matchMedia('(pointer: coarse)').matches,
                  dialogues: [...document.querySelectorAll('dialog')].map((d) => d.className + (d.open ? ' ouvert' : '')).join(',') }))
                  .catch((x) => ({ html: 'évaluation impossible : ' + x.message }));
                ligne('contexte', `${moteur} ${format} ${theme} tactile=${format !== 'bureau'} url=${page.url()} pointeurGrossier=${etat.grossier} stockage=${etat.stockage} dialogues=${etat.dialogues}`);
                ligne('erreurs', JSON.stringify(erreursPage));
                ligne('pageerror', JSON.stringify(erreurs));
                ligne('html', etat.html);
                console.error('Échec : ' + String(e.message).split('\n')[0]);
                process.exit(1);
              }
            }
            assert.deepEqual(erreurs, []);
            console.log(moteur, format, theme, 'OK');
          } finally { await page.close(); }
        }
      }
    } finally { await instance.close(); }
  }
} finally {
  await new Promise((ok) => app.admin.close(ok));
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
