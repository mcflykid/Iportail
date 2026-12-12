import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Âge des collectes Actualités et Médias', { playwright: true });
const moteur = process.env.PLAYWRIGHT_BROWSER ?? 'chromium';
const dossier = await mkdtemp(join(tmpdir(), 'iportail-age-collecte-'));
const app = creerApplication({ dossierDonnees: dossier, role: 'public', journal() {} });
const cssEditeur = await readFile(new URL('../web/admin/editeur.css', import.meta.url));
const formats = [[2, 2], [4, 2], [4, 4], [4, 6]];
const types = ['actualites', 'media-recents', 'media-livres'];
const sections = ['non-lus', 'favoris', 'recents'].map((id, i) => ({
  id, titre: ['Non lus', 'Favoris', 'Récents'][i], elements: [{
    titre: 'Article fictif ' + id, source: 'Journal fictif', date: '2021-01-01T00:00:00Z', lien: 'https://journal.example/article',
  }],
}));
const medias = Array.from({ length: 10 }, (_, i) => ({
  titre: 'Média fictif ' + i, sousTitre: 'Détail fictif', date: '2020-01-01T00:00:00Z', imageId: null,
}));

let navigateur;
try {
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  const origine = 'http://127.0.0.1:' + app.publique.address().port;
  // Les imports du serveur sont versionnés. Charger la même instance du registre que les widgets.
  const source = await (await fetch(origine + '/app/widgets.js')).text();
  const version = /modules-apps\.js(\?v=[0-9a-f]+)/.exec(source)?.[1] ?? '';
  navigateur = await playwright[moteur].launch(moteur === 'chromium' ? { args: argumentsChromium() } : {});
  for (const [width, height] of [[390, 844], [820, 1180], [1440, 900]]) {
    for (const colorScheme of ['light', 'dark']) {
      const page = await navigateur.newPage({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce' });
      try {
        for (const dateConnue of [false, true]) {
          await page.unrouteAll();
          await page.route('**/*', route => {
            const url = new URL(route.request().url());
            if (url.origin !== origine) return route.abort();
            if (url.pathname === '/recette-age') return route.fulfill({
              contentType: 'text/html',
              body: '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/accueil-grille.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/admin/app/editeur.css"><div id="pages"></div>',
            });
            if (url.pathname === '/admin/app/editeur.css') return route.fulfill({ contentType: 'text/css', body: cssEditeur });
            if (/^(?:\/admin\/api\/prive|\/api)\/(?:actualites|medias\/(?:recents|livres))$/.test(url.pathname)) {
              const actualites = url.pathname.endsWith('/actualites');
              const prive = url.pathname.startsWith('/admin/');
              return route.fulfill({
                headers: dateConnue ? { 'X-Releve-Age': '120', 'X-Releve-Cycle': '1800' } : {},
                json: actualites ? (prive ? { sections } : { elements: sections[2].elements }) : { elements: medias },
              });
            }
            return route.continue();
          });
          for (const prive of [false, true]) {
            for (const apercu of [false, true]) {
              for (const [w, h] of formats) {
                for (const type of types) {
                  const chemin = type === 'actualites' ? 'actualites' : 'medias/' + type.slice('media-'.length);
                  await page.goto(origine + '/recette-age');
                  const attendue = page.waitForRequest(r => new URL(r.url()).pathname ===
                    (prive ? '/admin/api/prive/' : '/api/') + chemin);
                  await Promise.all([attendue, page.evaluate(async ({ type, w, h, prive, apercu, colorScheme, version }) => {
                    const { fabriquerWidget } = await import('/app/widgets.js' + version);
                    const { definirModules, definirWidgetsModules } = await import('/app/modules-apps.js' + version);
                    definirModules(['actualites']);
                    definirWidgetsModules({ actualites: { module: 'actualites', script: '/app/modules/actualites/widgets/actualites.js', feuille: '/app/modules/actualites/actualites.css' } });
                    document.body.classList.toggle('session-ouverte', prive);
                    document.body.classList.toggle('sombre', colorScheme === 'dark');
                    const cadre = document.createElement('section');
                    cadre.className = apercu ? 'galerie-widget-apercu' : 'page' + (prive ? ' privee' : '');
                    if (apercu && prive) cadre.classList.add('page', 'privee');
                    if (apercu) {
                      cadre.style.setProperty('--largeur-apercu', (w * 84 - 12) + 'px');
                      cadre.style.setProperty('--hauteur-apercu', (h * 84 - 12) + 'px');
                      cadre.style.setProperty('--zoom-apercu', String(innerWidth > 760 ? .9 : .66));
                    }
                    document.querySelector('#pages').append(cadre);
                    const carte = fabriquerWidget({ type, config: {} }, {
                      w, h, pagePrivee: prive, sourcesPrivees: prive, apercu, rafraichir: !apercu,
                    });
                    Object.assign(carte.style, { position: 'relative', width: (w * 84 - 12) + 'px', height: (h * 84 - 12) + 'px' });
                    cadre.append(carte);
                  }, { type, w, h, prive, apercu, colorScheme, version })]);
                  const carte = page.locator('#pages .carte');
                  const contenu = carte.locator(type === 'actualites' ? '.actu-lien' : 'figure').first();
                  await contenu.waitFor();
                  const pied = carte.locator(':scope > .widget-releve');
                  if (type === 'actualites') {
                    await pied.waitFor({ state: 'hidden' });
                    continue;
                  }
                  await pied.waitFor();
                  const contexte = [moteur, width, colorScheme, dateConnue, prive, apercu, w, h, type].join(' · ');
                  assert.equal(await pied.count(), 1, contexte);
                  assert.equal((await pied.textContent()).trim(), dateConnue ? '2 min' : 'Indisponible', contexte);
                  assert.equal(Boolean(await pied.getAttribute('datetime')), dateConnue, contexte);
                  const mesures = await pied.evaluate(p => {
                    const carte = p.parentElement;
                    const rect = p.getBoundingClientRect();
                    const haut = carte.querySelector('header').getBoundingClientRect().bottom;
                    const corps = carte.querySelector('.actu-liste, .piste').getBoundingClientRect().bottom;
                    return { visible: rect.top + 1 >= Math.max(haut, corps) && rect.bottom <= carte.getBoundingClientRect().bottom,
                      ligne: p.scrollWidth <= p.clientWidth + 1 && p.scrollHeight <= Math.ceil(parseFloat(getComputedStyle(p).lineHeight)) + 1 };
                  });
                  if (dateConnue) {
                    assert.equal(await pied.getAttribute('data-releve'), 'frais', contexte);
                    assert.equal(await pied.evaluate(p => getComputedStyle(p).clipPath), 'inset(50%)', contexte);
                  } else assert.deepEqual(mesures, { visible: true, ligne: true }, contexte);
                  if (!apercu && type !== 'actualites') {
                    if (w >= 4) {
                      const limites = await carte.evaluate(c => {
                        const cadre = c.getBoundingClientRect();
                        return [...c.querySelectorAll('header .nav')].map(b => {
                          const r = b.getBoundingClientRect();
                          return {
                            contenue: r.top >= cadre.top + 2 && r.right <= cadre.right - 2,
                            largeur: b.offsetWidth,
                            ecartHaut: r.top - cadre.top,
                            ecartDroite: cadre.right - r.right,
                          };
                        });
                      });
                      assert.ok(limites.length === 2 && limites.every(limite => limite.contenue && limite.largeur === 22), contexte + ' · flèches dans la carte ' + JSON.stringify(limites));
                    }
                    const deuxAffiches = type === 'media-recents' && w === 4 && h === 4;
                    if (deuxAffiches) assert.equal(await carte.locator('figure').count(), 2, contexte);
                    await carte.getByRole('button', { name: 'Suivant' }).click();
                    if (deuxAffiches) {
                      assert.equal(await carte.locator('figure').count(), 2, contexte);
                      assert.equal(await contenu.locator('strong').textContent(), medias[2].titre, contexte);
                    }
                    assert.notEqual(await contenu.locator('strong').textContent(), medias[0].titre, contexte);
                    assert.equal(await pied.count(), 1, contexte);
                  } else if (!apercu && prive && h >= 4) {
                    await carte.getByRole('button', { name: 'Favoris' }).click();
                    assert.match(await contenu.textContent(), /Article fictif favoris/, contexte);
                  }
                }
              }
            }
          }
        }
      } finally { await page.close(); }
    }
  }
  console.log('Âges, contenus et géométrie des widgets vérifiés sur ' + moteur);
} finally {
  await navigateur?.close();
  if (app.publique.listening) await new Promise(resolve => app.publique.close(resolve));
  await app.arreterModules?.();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
