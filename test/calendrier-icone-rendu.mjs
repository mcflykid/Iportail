import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Icône du Calendrier', { playwright: true });

const { chromium, webkit } = PLAYWRIGHT;
const dossierDonnees = await mkdtemp(join(tmpdir(), 'iportail-calendrier-icone-'));
const { publique, arreterModules } = creerApplication({ dossierDonnees, role: 'public', env: { DEV: '1' }, journal() {} });
const ecarts = [];
let cas = 0;
try {
  await new Promise(resolve => publique.listen(0, '127.0.0.1', resolve));
  const origine = 'http://127.0.0.1:' + publique.address().port;
  const disposition = await (await fetch(origine + '/api/disposition')).json();
  for (const moteur of [chromium, webkit]) {
    if (process.env.MOTEUR && process.env.MOTEUR !== moteur.name()) continue;
    const navigateur = await moteur.launch();
    try {
      for (const [ecran, width, height] of [['telephone', 390, 844], ['tablette', 820, 1180], ['bureau', 1366, 900]]) {
        if (process.env.ECRAN && process.env.ECRAN !== ecran) continue;
        for (const colorScheme of ['light', 'dark']) {
          const page = await navigateur.newPage({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce', hasTouch: ecran !== 'bureau' });
          try {
            await page.route('**/*', route => route.request().url().startsWith(origine + '/') ? route.continue() : route.abort());
            const dispositionRecette = structuredClone(disposition);
            dispositionRecette.reglages.apparence = 'automatique';
            dispositionRecette.reglages.apparenceAuto = { mode: 'systeme' };
            await page.route('**/api/disposition', route => route.fulfill({ json: dispositionRecette }));
            for (const [zone, selecteur] of [['accueil', '#pages [data-page-id="recette"]'], ['dock', '#dock']]) {
              const calendrier = { type: 'systeme', id: 'calendrier', col: 0, lig: 0, w: 1, h: 1 };
              dispositionRecette.pages = [{ id: 'recette', elements: zone === 'accueil' ? [calendrier] : [] }];
              dispositionRecette.dock = zone === 'dock' ? ['calendrier', 'reglages'] : ['reglages'];
              for (const style of ['automatique', 'transparent', 'teinte']) {
                dispositionRecette.reglages.icones = { ...dispositionRecette.reglages.icones, style };
                const mini = style !== 'automatique';
                dispositionRecette.reglages.dock = { taille: mini ? 'petit' : 'moyen', agrandir: false };
                for (const [locale, fuseau, instant, attendu] of [
                  ['fr-FR', 'Europe/Paris', '2026-12-03T00:30:00Z', ['Jeu.', '3']],
                  ['en-GB', 'America/New_York', '2026-12-03T00:30:00Z', ['Wed', '2']],
                  ['fr-FR', 'Europe/Paris', '2026-12-14T12:00:00Z', ['Lun.', '14']],
                  ['en-GB', 'Europe/Paris', '2026-12-11T12:00:00Z', ['Fri', '11']],
                  ['fr-FR', 'Europe/Paris', '2026-12-16T12:00:00Z', ['Mer.', '16']],
                  ['en-GB', 'Europe/Paris', '2026-12-17T12:00:00Z', ['Thu', '17']],
                ]) {
                  const contexte = [moteur.name(), ecran, colorScheme, zone, style, locale, ...attendu].join(' · ');
                  dispositionRecette.reglages.region = { locale, fuseau };
                  await page.clock.setFixedTime(new Date(instant));
                  await page.goto(origine);
                  const bouton = page.locator(`body[data-icones="${style}"] ${selecteur} [data-systeme="calendrier"]`);
                  const tuile = bouton.locator('.cal-icone');
                  const date = tuile.locator('.cal-date');
                  await date.waitFor();
                  assert.equal(await bouton.getAttribute('aria-label'), 'Calendrier', contexte);
                  assert.deepEqual(await date.locator('small, b').allTextContents(), attendu, contexte);
                  assert.equal(await tuile.locator('img, svg').count(), 0, contexte);
                  const mesures = await date.evaluate(fond => {
                    const tuile = fond.parentElement.getBoundingClientRect();
                    const cadre = fond.getBoundingClientRect();
                    const [jour, numero] = [...fond.children].map(element => element.getBoundingClientRect());
                    return {
                      x: (cadre.left + cadre.right - tuile.left - tuile.right) / 2,
                      y: (cadre.top + cadre.bottom - tuile.top - tuile.bottom) / 2,
                      ratio: cadre.width / tuile.width,
                      marge: Math.min(...[jour, numero].flatMap(texte => [
                        texte.top - cadre.top, cadre.bottom - texte.bottom,
                        texte.left - cadre.left, cadre.right - texte.right,
                      ])),
                      espace: numero.top - jour.bottom,
                    };
                  });
                  assert.ok(Math.abs(mesures.ratio - (mini ? .78 : 1)) < .03, `${contexte} · taille du fond`);
                  assert.ok(mesures.marge >= 1, `${contexte} · marge de texte ${mesures.marge}px`);
                  assert.ok(mesures.espace >= .5, `${contexte} · espace entre les lignes ${mesures.espace}px`);
                  cas++;
                  if (Math.abs(mesures.x) > .5 || Math.abs(mesures.y) > .5) {
                    ecarts.push(`${contexte} · x=${mesures.x}, y=${mesures.y}`);
                  }
                  if (process.env.CAPTURES_CALENDRIER && ecran === 'tablette') {
                    await tuile.screenshot({ animations: 'disabled', path: join(process.env.CAPTURES_CALENDRIER,
                      `${moteur.name()}-${colorScheme}-${zone}-${style}-${locale}-${attendu[1]}.png`) });
                  }
                }
              }
            }
          } finally { await page.context().close(); }
        }
      }
    } finally { await navigateur.close(); }
  }
  assert.ok(cas > 0, 'aucune configuration exécutée');
  assert.deepEqual(ecarts, [], 'fonds du Calendrier décentrés');
  console.log(`Calendrier · ${cas} vérifications de centrage et de lisibilité réussies`);
} finally {
  publique.closeAllConnections();
  await new Promise(resolve => publique.close(resolve));
  await arreterModules();
  await rm(dossierDonnees, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
