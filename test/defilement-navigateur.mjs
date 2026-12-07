import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

function mesurerPagination({ rang, attendreAlignement, anciennePage }) {
  const zone = document.querySelector('#pages');
  const points = [...document.querySelectorAll('#points .point:not(.nouvelle)')];
  const cible = zone.querySelectorAll(':scope > .page')[rang];
  const cadre = zone.getBoundingClientRect();
  const rect = cible?.getBoundingClientRect();
  const actifs = points.flatMap((point, i) => point.getAttribute('aria-current') === 'page' ? [i + 1] : []);
  const actifsVisuels = points.flatMap((point, i) => point.classList.contains('actif') ? [i + 1] : []);
  // L’accroche est au bord gauche. Les deux rectangles incluent le zoom CSS de l’écran.
  const ecart = rect ? rect.left - cadre.left : null;
  const aligne = cadre.width > 0 && rect?.width > 0 && Math.abs(ecart) <= 1;
  const synchronise = actifs.length === 1 && actifs[0] === rang + 1
    && actifsVisuels.length === 1 && actifsVisuels[0] === rang + 1;
  const pageReconstruite = !anciennePage || !anciennePage.isConnected;
  if (attendreAlignement) return pageReconstruite && aligne && synchronise;
  return {
    viewport: { largeur: innerWidth, hauteur: innerHeight },
    zoom: getComputedStyle(document.documentElement).zoom,
    zone: { clientWidth: zone.clientWidth, largeur: cadre.width, gauche: cadre.left, scrollLeft: zone.scrollLeft },
    pointsActifs: actifs, pointsActifsVisuels: actifsVisuels, pageReconstruite,
    cible: rect ? { largeur: rect.width, gauche: rect.left, ecart } : null,
  };
}

const moteur = process.argv[2] ?? 'chromium';
if (!['chromium', 'webkit'].includes(moteur)) throw new Error('Choisir chromium ou webkit.');
const { playwright } = await exigerNavigateur('Balayage Accueil', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-defilement-'));
let app, navigateur;
try {
  const d = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  const recents = d.pages[0].elements.find(({ id }) => id === 'recents');
  d.pages = d.pages.slice(0, 4).map(({ id }, rang) => {
    const horloge = `horloge-${rang + 1}`;
    d.widgets[horloge] = { ...d.widgets.horloge, label: `Horloge ${rang + 1}` };
    const placement = { type: 'widget', id: horloge, col: 0, lig: 0, w: 2, h: 2 };
    return { id, elements: rang === 0 ? [placement, recents] : [placement] };
  });
  delete d.profils;
  await writeFile(join(dossier, 'disposition.json'), JSON.stringify(d));
  let code;
  app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0' },
    journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; } });
  const utilisateur = 'administrateur-fictif', motDePasse = randomBytes(24).toString('hex');
  assert.ok((await app.auth.installer(code, motDePasse, utilisateur)).ok);
  await new Promise((resolve, reject) => app.admin.listen(0, '127.0.0.1', resolve).once('error', reject));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const manuel = process.argv.includes('--manuel');
  const options = moteur === 'chromium' ? { executablePath: process.env.CHROMIUM_BIN, args: argumentsChromium() } : {};
  navigateur = await playwright[moteur].launch({ ...options, headless: !manuel });
  for (const [width, height] of [[390, 844], [844, 390], [820, 1180], [1440, 900]]) {
    for (const reduire of [false, true]) {
      const contexte = await navigateur.newContext({ viewport: { width, height }, hasTouch: width < 1000,
        colorScheme: reduire ? 'dark' : 'light', reducedMotion: reduire ? 'reduce' : 'no-preference' });
      try {
        const page = await contexte.newPage();
        await page.route('**/*', (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== origine) return route.abort();
          if (['/api/medias/recents', '/admin/api/prive/medias/recents'].includes(url.pathname)) {
            return route.fulfill({ json: { elements: Array.from({ length: 10 }, (_, i) => ({ titre: `Média fictif ${i + 1}` })) } });
          }
          return route.continue();
        });
        await page.addLocatorHandler(page.locator('dialog.nouveautes-feuille[open]'),
          (feuille) => feuille.getByRole('button', { name: 'J’ai vu' }).click());
        await page.goto(origine);
        const connexion = await page.request.post(origine + '/admin/api/connexion', { data: { utilisateur, motDePasse },
          headers: { Origin: origine } });
        assert.equal(connexion.status(), 200);
        await page.reload();
        await page.locator('body.session-ouverte').waitFor();
        const points = page.locator('#points .point:not(.nouvelle)');
        await points.nth(4).waitFor();
        const nombre = await points.count();
        assert.equal(nombre, 5, 'quatre pages et la bibliothèque');
        const verifier = async (rang, etape, anciennePage = null) => {
          try {
            await page.waitForFunction(mesurerPagination, { rang, attendreAlignement: true, anciennePage }, { timeout: 5000 });
          } catch (erreur) {
            if (erreur.name !== 'TimeoutError') throw erreur;
            const mesure = await page.evaluate(mesurerPagination, { rang, attendreAlignement: false, anciennePage });
            const profil = `${moteur} ${width}×${height}, mouvements ${reduire ? 'réduits' : 'normaux'}`;
            throw new Error(`${profil} · ${etape} · page attendue ${rang + 1} · ${JSON.stringify(mesure)}`, { cause: erreur });
          }
        };

        await points.nth(3).click();
        await verifier(3, 'clic sur le quatrième point');
        await page.keyboard.press('ArrowLeft');
        await verifier(2, 'flèche gauche');
        await points.last().click();
        await verifier(nombre - 1, 'clic sur le point Bibliothèque');
        const bibliotheque = await page.locator('#pages > .bibliotheque').elementHandle();
        await page.setViewportSize({ width: height, height: width });
        await verifier(nombre - 1, 'redimensionnement', bibliotheque);
        const bibliothequeApresRotation = await page.locator('#pages > .bibliotheque').elementHandle();
        await points.nth(3).evaluate((point) => {
          window.dispatchEvent(new Event('resize'));
          point.click();
        });
        await verifier(3, 'clic pendant la stabilisation du redimensionnement', bibliothequeApresRotation);
        console.log(moteur, width, height, reduire ? 'mouvements réduits' : 'mouvements normaux',
          '· points, clavier, dernière page et redimensionnement');
        if (manuel) {
          console.log('Rejouer les gestes, puis fermer la page pour passer au profil suivant.');
          await page.waitForEvent('close', { timeout: 0 });
        }
      } finally { await contexte.close(); }
    }
  }
} finally {
  await navigateur?.close();
  await app?.arreterModules?.();
  if (app?.admin.listening) {
    app.admin.closeAllConnections();
    await new Promise((resolve) => app.admin.close(resolve));
  }
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
