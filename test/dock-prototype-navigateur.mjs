import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Comparatif Dock GH-706', { playwright: true });
const captures = process.env.CAPTURES_DOCK;
if (captures) await mkdir(captures, { recursive: true });
console.log('Base Git · ' + execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim());
const dossier = await mkdtemp(join(tmpdir(), 'iportail-gh706-'));
let app;

try {
  const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  for (const page of disposition.pages) page.elements = page.elements.filter(({ type }) => type !== 'widget');
  disposition.dock = ['plex', 'kavita', 'reglages'];
  Object.assign(disposition.reglages, {
    apparence: 'automatique', apparenceAuto: { mode: 'systeme' },
    dock: { taille: 'petit', agrandir: true, masquer: false, bibliotheque: true, recentes: false },
  });
  await writeFile(join(dossier, 'disposition.json'), JSON.stringify(disposition));

  let code;
  app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0' },
    journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; } });
  const utilisateur = 'administrateur-fictif';
  const motDePasse = randomBytes(24).toString('hex');
  assert.ok((await app.auth.installer(code, motDePasse, utilisateur)).ok);
  await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', resolve));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;

  for (const moteur of ['chromium', 'webkit']) {
    const options = moteur === 'chromium' ? { executablePath: process.env.CHROMIUM_BIN, args: argumentsChromium() } : {};
    const navigateur = await playwright[moteur].launch(options);
    try {
      for (const mode of ['fenetres', 'plein-ecran']) for (const colorScheme of ['light', 'dark']) {
        for (const [width, height, hasTouch] of [[1440, 900, false], [820, 1180, true], [390, 844, true]]) {
          const profil = `${moteur} ${mode} ${colorScheme} ${width}×${height}`;
          let temoin;
          for (const variante of ['', 'verre', 'zoom']) {
            const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, hasTouch });
            try {
              await contexte.addInitScript(({ variante, mode }) => {
                if (variante) {
                  const activer = () => { document.documentElement.dataset.prototypeDock = variante; };
                  if (document.documentElement) activer();
                  else new MutationObserver((_, observateur) => {
                    if (document.documentElement) {
                      activer();
                      observateur.disconnect();
                    }
                  }).observe(document, { childList: true });
                }
                localStorage.setItem('nexus-ouverture-apps', mode);
              }, { variante, mode });
              const page = await contexte.newPage();
              page.setDefaultTimeout(10_000);
              await page.route('**/*', (route) => route.request().url().startsWith(origine + '/') ? route.continue() : route.abort());
              await page.addLocatorHandler(page.locator('dialog.nouveautes-feuille[open]'),
                (feuille) => feuille.getByRole('button', { name: 'J’ai vu' }).click());
              await page.goto(origine);
              const connexion = await page.request.post(origine + '/admin/api/connexion', { data: { utilisateur, motDePasse },
                headers: { Origin: origine } });
              assert.equal(connexion.status(), 200);
              await page.reload();
              await page.locator('body.session-ouverte').waitFor();
              assert.equal(await page.locator('body').evaluate((n) => n.classList.contains('sombre')), colorScheme === 'dark');
              const dock = page.locator('#dock');
              const lanceur = dock.locator('[data-systeme="reglages"]');
              await lanceur.waitFor();
              await dock.evaluate(async (n) => {
                await Promise.allSettled(n.getAnimations().map((animation) => animation.finished));
              });
              const raccourcis = dock.locator('.app:visible');
              // Témoin visuel de pastille, sans abonnement Actualités ni collecte réseau.
              await lanceur.evaluate((n) => {
                const pastille = document.createElement('span');
                pastille.className = 'actualites-pastille';
                pastille.setAttribute('aria-hidden', 'true');
                pastille.textContent = '3';
                n.append(pastille);
              });
              const pastille = lanceur.locator('.actualites-pastille');
              const ordre = await raccourcis.evaluateAll((apps) => apps.map((n) => n.getAttribute('aria-label') ?? n.title));
              const surface = () => dock.evaluate((n) => {
                const style = getComputedStyle(n);
                return { fond: style.background, flou: style.backdropFilter ?? style.webkitBackdropFilter };
              });
              const vitree = await surface();
              if (captures) await dock.screenshot({ path: join(captures, `${profil.replaceAll(' ', '-')}-${variante || 'temoin'}.png`) });
              await page.locator('body').evaluate((n) => n.classList.add('transparence-reduite'));
              const opaque = await surface();
              if (captures) await dock.screenshot({ path: join(captures, `${profil.replaceAll(' ', '-')}-${variante || 'temoin'}-opaque.png`) });
              assert.equal(opaque.flou, 'none', profil);
              await page.locator('body').evaluate((n) => n.classList.remove('transparence-reduite'));
              if (!variante) temoin = { ordre, vitree, opaque };
              else {
                assert.deepEqual(ordre, temoin.ordre, profil);
                assert.deepEqual(opaque, temoin.opaque, profil);
                if (variante === 'verre') assert.notDeepEqual(vitree, temoin.vitree, profil);
                else assert.deepEqual(vitree, temoin.vitree, profil);
              }
              assert.equal(await pastille.innerText(), '3', profil);
              if (variante === 'zoom' && !hasTouch) {
                const geometrie = () => raccourcis.evaluateAll((apps) => apps.map((n) => n.getBoundingClientRect().toJSON()));
                const avant = await geometrie();
                const centres = avant.map((r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }));
                for (const { x, y } of centres) await page.mouse.move(x, y);
                await lanceur.hover();
                await page.waitForFunction(() => Number(document.querySelector('#dock [data-systeme="reglages"] .tuile')
                  .style.getPropertyValue('--dock-influence')) > .9);
                assert.deepEqual(await geometrie(), avant, profil);
                if (captures) await dock.screenshot({ path: join(captures, `${profil.replaceAll(' ', '-')}-zoom-survol.png`) });
                assert.ok(await raccourcis.evaluateAll((apps) => apps.every((app) => {
                  const r = app.getBoundingClientRect();
                  return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.app') === app;
                })), profil);
                await page.mouse.move(0, 0);
                await page.waitForFunction(() => !document.querySelector('#dock [style*="--dock-influence"]'));
                for (const option of ['dock-sans-zoom', 'reduire-animations', 'système']) {
                  if (option === 'système') await page.emulateMedia({ reducedMotion: 'reduce' });
                  else await page.locator('body').evaluate((n, option) => n.classList.add(option), option);
                  await lanceur.hover();
                  assert.equal(await dock.locator('[style*="--dock-influence"]').count(), 0, profil);
                  if (option !== 'système') await page.locator('body').evaluate((n, option) => n.classList.remove(option), option);
                  await page.mouse.move(0, 0);
                }
              }
              if (hasTouch) await lanceur.tap();
              else await lanceur.click();
              if (hasTouch) assert.equal(await dock.locator('[style*="--dock-influence"]').count(), 0, profil);
              const fenetre = page.locator('#reglages[open]');
              await fenetre.waitFor();
              assert.equal(await fenetre.evaluate((n) => n.classList.contains('app-plein-ecran')), mode === 'plein-ecran', profil);
              await page.keyboard.press('Escape');
              await fenetre.waitFor({ state: 'hidden' });
              assert.equal(await fenetre.count(), 0, profil + ' · fermeture depuis le pointeur');
              if (!hasTouch) {
                await page.locator('body').evaluate((n) => n.classList.add('dock-masque'));
                await lanceur.focus();
                await lanceur.press('Enter');
                await fenetre.waitFor();
                await page.keyboard.press('Escape');
                await fenetre.waitFor({ state: 'hidden' });
                await page.waitForFunction(() => document.activeElement?.matches('#dock [data-systeme="reglages"]'));
              }
              console.log(`${variante || 'témoin'} · ${profil} · OK`);
            } finally { await contexte.close(); }
          }
        }
      }
    } finally { await navigateur.close(); }
  }
} finally {
  await app?.arreterModules?.();
  if (app?.admin.listening) {
    app.admin.closeAllConnections();
    await new Promise((resolve) => app.admin.close(resolve));
  }
  await rm(dossier, { recursive: true, force: true });
}
