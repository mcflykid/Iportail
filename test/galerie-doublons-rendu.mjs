// Aucune « Variante n » de la galerie Ajouter un widget ne doit ressembler à une autre : chaque aperçu d'un même
// groupe et d'une même taille est comparé, pour tous les widgets. Données fictives, sources absentes.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Variantes de la galerie', { playwright: true });
const captures = process.env.RECETTE_CAPTURES;   // dossier hors du dépôt, facultatif
const dossier = await mkdtemp(join(tmpdir(), 'galerie-doublons-'));
// Un exemplaire non posé de chaque widget configuré par le catalogue d'exemple : le cas d'un widget retiré de l'accueil.
const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
for (const page of disposition.pages) page.elements = page.elements.filter((e) => e.type !== 'widget');
disposition.piles = {};
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(disposition));
let app;
try {
  let code;
  app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0', SUPERVISION_ACTIVE: '0' },
    journal: (texte) => { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1] ?? /Code d'installation .* : ([A-Z0-9-]+)$/.exec(texte)?.[1]; } });
  assert.equal((await app.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok, true);
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origine = `http://127.0.0.1:${app.admin.address().port}`;
  const session = app.auth.creerSession();
  const navigateur = await playwright.chromium.launch({ executablePath: process.env.CHROMIUM_BIN || undefined, args: argumentsChromium() });
  try {
    const contexte = await navigateur.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
    await contexte.route('**/*', (route) => new URL(route.request().url()).origin === origine
      ? route.continue() : route.fulfill({ json: {} }));
    // Les courbes par disque se distinguent par leurs mesures : sans relevé fictif, toutes les cartes vides se ressemblent.
    await contexte.route(/\/admin\/api\/prive\/supervision\/(disques|temperatures)\?/, (route) => {
      const unite = route.request().url().includes('temperatures') ? '°C' : 'o/s';
      return route.fulfill({ json: { series: [{ nom: 'Disque fictif', unite }],
        points: [0, 1, 2].map((i) => ({ t: Date.parse('2026-12-04T10:00:00Z') + i * 3_600_000, valeurs: [30 + i] })) } });
    });
    await contexte.route('**/admin/api/prive/widget/disques/nexus*', (route) => route.fulfill({ json: { nom: 'Serveur de test',
      baies: Array.from({ length: 6 }, (_, i) => ({ numero: i + 1, etat: 'ok', nom: `Disque fictif ${i + 1}`, temperature: 35 })) } }));
    const page = await contexte.newPage();
    await page.clock.setFixedTime(new Date('2026-12-04T12:00:00Z'));
    await page.goto(origine + '/');
    await page.locator('body.pret.session-ouverte').waitFor();
    await page.evaluate(() => document.querySelector('dialog.nouveautes-feuille[open]')?.close());
    await page.locator('#cadenas').click();
    await page.locator('.menu-pinceau').click();
    await page.locator('#menu-personnaliser').getByRole('button', { name: 'Ajouter un widget', exact: true }).click();
    const lignes = page.locator('#panneau .galerie-ligne');
    await lignes.first().waitFor();
    const doublons = [];
    let compares = 0;
    for (let g = 0; g < await lignes.count(); g++) {
      await lignes.nth(g).click();
      const piste = page.locator('#panneau .galerie-piste');
      await piste.waitFor();
      const groupe = await piste.getAttribute('aria-label');
      const slides = piste.locator('.galerie-slide');
      const vus = new Map();
      for (let k = 0; k < await slides.count(); k++) {
        await piste.evaluate((n, i) => n.scrollTo({ left: i * n.clientWidth, behavior: 'instant' }), k);
        const slide = slides.nth(k);
        await page.waitForFunction(([i]) => {
          const s = document.querySelectorAll('#panneau .galerie-slide')[i];
          return s?.getAttribute('aria-hidden') === 'false' && s.querySelector('.galerie-widget-apercu').childElementCount;
        }, [k]);
        await page.waitForLoadState('networkidle');
        const nom = await slide.getAttribute('aria-label');
        const taille = nom.split(' · ').at(-2);
        // Le titre reprend le nom de l'entrée : deux cartes qui ne diffèrent que par leur nom restent des doublons.
        const rendu = await slide.locator('.galerie-widget-apercu').evaluate((n, titre) => n.innerHTML
          .replace(/ (id|for|aria-labelledby|aria-describedby|aria-controls|data-id)="[^"]*"/g, '')
          .replaceAll(titre, ''), await slide.locator('.galerie-nom').textContent());
        if (captures && groupe === 'Widgets Disques') await page.locator('#panneau').screenshot({ path: join(captures, `disques-${k + 1}.png`) });
        const cle = taille + '\n' + rendu;
        compares++;
        if (vus.has(cle)) {
          doublons.push(`${groupe} : « ${vus.get(cle)} » = « ${nom} »`);
          if (captures) await page.screenshot({ path: join(captures, `doublon-${doublons.length}.png`) });
        } else vus.set(cle, nom);
      }
    }
    console.log(`${compares} aperçus comparés dans ${await lignes.count()} groupes`);
    assert.deepEqual(doublons, []);
  } finally { await navigateur.close(); }
} finally {
  if (app?.admin.listening) { app.admin.closeAllConnections(); await new Promise((resolve) => app.admin.close(resolve)); }
  await app?.arreterModules?.();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
