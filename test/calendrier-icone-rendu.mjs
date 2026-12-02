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
              for (const style of ['transparent', 'teinte']) {
                dispositionRecette.reglages.icones = { ...dispositionRecette.reglages.icones, style };
                await page.goto(origine);
                const tuile = page.locator(`body[data-icones="${style}"] ${selecteur} [data-systeme="calendrier"] .cal-icone.tuile-generee`);
                await tuile.waitFor();
                assert.match(await tuile.locator('b').textContent(), /^\d{1,2}$/);
                const mesures = await tuile.evaluate(e => {
                  const tuile = e.getBoundingClientRect();
                  const fond = e.querySelector('img');
                  const image = fond.getBoundingClientRect();
                  const niveau = noeud => Number(getComputedStyle(noeud).zIndex) || 0;
                  return {
                    x: (image.left + image.right - tuile.left - tuile.right) / 2,
                    y: (image.top + image.bottom - tuile.top - tuile.bottom) / 2,
                    ratio: image.width / tuile.width,
                    dateVisible: [...e.querySelectorAll('small, b')].every(texte => niveau(texte) > niveau(fond)),
                  };
                });
                assert.ok(mesures.ratio > .75 && mesures.ratio < .81, `${zone} · ${style} · taille du fond`);
                assert.ok(mesures.dateVisible, `${zone} · ${style} · date devant le fond`);
                cas++;
                if (Math.abs(mesures.x) > .5 || Math.abs(mesures.y) > .5) {
                  ecarts.push(`${moteur.name()} · ${ecran} · ${colorScheme} · ${zone} · ${style} · x=${mesures.x}, y=${mesures.y}`);
                }
                if (process.env.CAPTURES_CALENDRIER && ecran === 'tablette') {
                  await tuile.screenshot({ animations: 'disabled', path: join(process.env.CAPTURES_CALENDRIER, `${moteur.name()}-${colorScheme}-${zone}-${style}.png`) });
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
  console.log(`Calendrier · ${cas} vérifications de centrage réussies`);
} finally {
  publique.closeAllConnections();
  await new Promise(resolve => publique.close(resolve));
  await arreterModules();
  await rm(dossierDonnees, { recursive: true, force: true });
}
