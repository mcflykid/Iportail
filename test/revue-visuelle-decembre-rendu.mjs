// Recette de la revue visuelle du 8 décembre 2026, sur une disposition fictive dense (sept pages privées).
// PLAYWRIGHT_MODULE=/chemin/vers/playwright/index.mjs [MOTEUR=webkit] [CAPTURES=/dossier] node test/revue-visuelle-decembre-rendu.mjs
// Contrôles : chaque page de tablette debout tient sans défiler ; sur téléphone, un bandeau de verre passe sous l’heure
// quand la page défile ; sur bureau, aucun libellé d’icône ne déborde et le titre des disques reste
// stable ; les menus contextuels se posent à côté de l’élément, avec « ‹ Retour » ; « Annuler » et Échap quittent la modification ;
// la fiche App Store garde ses libellés entiers. Clair et sombre à chaque format.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
import { creerApplication } from './serveur-fixture.mjs';

const { playwright } = await exigerNavigateur('Revue visuelle de décembre', { playwright: true });
const captures = process.env.CAPTURES;
if (captures) await mkdir(captures, { recursive: true });

// Disposition fictive : widgets privés sans service joignable (états vides ou en attente), pages pleines 12 × 6.
function dispositionDense() {
  const widgets = {};
  const pages = [{ id: 'page-publique', elements: [{ type: 'widget', id: 'horloge-publique', col: 0, lig: 0, w: 2, h: 2 }] }];
  widgets['horloge-publique'] = { type: 'horloge', label: 'Horloge', config: { style: 'numerique' } };
  const modeles = {
    cout: ['prive-appareil', 'Coût', { appareil: 'enedis', variante: 'enedis-cout' }],
    conso: ['prive-appareil', 'Consommation', { appareil: 'enedis', variante: 'enedis-resume' }],
    debits: ['prive-appareil', 'Freebox', { appareil: 'freebox', variante: 'freebox-debits' }],
    appareils: ['prive-appareil', 'Freebox', { appareil: 'freebox', variante: 'freebox-appareils' }],
    qbit: ['prive-conteneur', 'qBittorrent', { conteneur: 'qbittorrent', service: 'qbittorrent' }],
    prowlarr: ['prive-conteneur', 'Prowlarr', { conteneur: 'prowlarr', service: 'prowlarr' }],
    conteneurs: ['prive-conteneurs', 'Conteneurs', {}],
    docker: ['prive-conteneurs-sante', 'Docker', {}],
    imprimante: ['prive-appareil', 'Imprimante', { appareil: 'imprimante' }],
    disques: ['disques', 'Disques - Synology', { source: 'synology' }],
    historique: ['media-historique', 'Activité Plex', {}],
    recents: ['media-recents', 'Ajouts récents', {}],
    services: ['prive-services', 'Services', {}],
    meteo: ['meteo', 'Météo', { variante: 'actuelle', ville: 'Villefictive', lat: 45, lon: 5 }],
    horloge: ['horloge', 'Horloge', { style: 'analogique' }],
  };
  const page = (elements) => {
    const id = `page-${pages.length}`;
    pages.push({ id, prive: true, elements: elements.map(([modele, col, lig, w, h]) => {
      const cle = `${modele}-${id}`;
      const [type, label, config] = modeles[modele];
      widgets[cle] = { type, label, config };
      return { type: 'widget', id: cle, col, lig, w, h };
    }) });
  };
  page([['horloge', 0, 0, 2, 2], ['meteo', 2, 0, 2, 2], ['cout', 4, 0, 4, 2], ['conso', 8, 0, 4, 2], ['debits', 0, 2, 4, 2],
    ['appareils', 4, 2, 4, 2], ['qbit', 8, 2, 4, 2], ['prowlarr', 0, 4, 4, 2], ['historique', 4, 4, 4, 2], ['docker', 8, 4, 2, 2],
    ['cout', 10, 4, 2, 2]]);
  page([['conteneurs', 0, 0, 4, 4], ['imprimante', 4, 0, 4, 2], ['disques', 8, 0, 4, 2], ['debits', 4, 2, 4, 2],
    ['qbit', 8, 2, 4, 2], ['historique', 0, 4, 4, 2], ['conso', 4, 4, 4, 2], ['appareils', 8, 4, 4, 2]]);
  page([['recents', 0, 0, 4, 4], ['services', 4, 0, 4, 4], ['conteneurs', 8, 0, 4, 4], ['cout', 0, 4, 4, 2], ['prowlarr', 4, 4, 4, 2],
    ['imprimante', 8, 4, 4, 2]]);
  page([['recents', 0, 0, 4, 6], ['conteneurs', 4, 0, 4, 4], ['services', 8, 0, 4, 4], ['cout', 4, 4, 4, 2], ['prowlarr', 8, 4, 4, 2]]);
  return { version: 3, rev: 1, reglages: { grilleMoyenne: true, langue: 'fr', region: { fuseau: 'Europe/Paris', locale: 'fr-FR' } },
    apps: {}, dossiers: {}, widgets, piles: {}, pages, dock: [], profils: [] };
}

const dossier = await mkdtemp(join(tmpdir(), 'iportail-revue-decembre-'));
const fichier = cheminsDonnees(dossier).disposition;
await mkdir(dirname(fichier), { recursive: true });
await writeFile(fichier, JSON.stringify(dispositionDense()));
const application = creerApplication({ role: 'tout', dossierDonnees: dossier, env: { SUPERVISION_ACTIVE: '0', DEV: '1', EXIGER_2FA: '0' }, journal() {} });
application.admin.listen(0, '127.0.0.1');
await once(application.admin, 'listening');
const origine = `http://127.0.0.1:${application.admin.address().port}`;
// MOTEUR=webkit rejoue la recette dans WebKit (Safari sur iPad) ; par défaut, Chromium.
const webkit = process.env.MOTEUR === 'webkit';
const navigateur = await (webkit ? playwright.webkit.launch() : playwright.chromium.launch({ executablePath: process.env.CHROMIUM_BIN }));

async function ouvrir({ width, height, theme, mobile = false }) {
  const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme: theme, hasTouch: width < 1100, isMobile: mobile,
    reducedMotion: 'reduce' });
  const session = application.auth.creerSession();
  await contexte.addCookies([{ name: application.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
  const page = await contexte.newPage();
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));
  await page.goto(origine);
  await page.locator('#pages > .page[data-p]').nth(2).waitFor({ state: 'attached' });
  await page.waitForTimeout(800);
  return { contexte, page, erreurs };
}

const allerPage = (page, n) => page.evaluate((i) => {
  const pages = document.querySelector('#pages');
  pages.scrollTo({ left: pages.children[i].offsetLeft, behavior: 'instant' });
}, n);

async function photographier(page, nom) {
  if (captures) await page.screenshot({ path: join(captures, `${nom}.png`) });
}

try {
  for (const theme of ['light', 'dark']) {
    // 1. Tablette debout : chaque page tient au-dessus des points et du Dock, sans défilement.
    for (const [width, height] of [[820, 1180], [1024, 1366]]) {
      const { contexte, page, erreurs } = await ouvrir({ width, height, theme });
      const nombre = await page.locator('#pages > .page').count();
      assert.ok(nombre >= 5, `${nombre} pages`);
      for (let n = 0; n < nombre; n++) {
        await allerPage(page, n);
        await page.waitForTimeout(150);
        const mesure = await page.evaluate((i) => {
          const pg = document.querySelector('#pages').children[i];
          const cartes = [...pg.querySelectorAll('.carte, .tuile')].map((c) => c.getBoundingClientRect().bottom);
          return { deborde: pg.scrollHeight - pg.clientHeight, bas: Math.max(0, ...cartes),
            points: document.querySelector('#points')?.getBoundingClientRect().top ?? innerHeight };
        }, n);
        assert.ok(mesure.deborde <= 1, `${width} × ${height} ${theme}, page ${n + 1} : ${mesure.deborde} px à faire défiler`);
        assert.ok(mesure.bas <= mesure.points + 1, `${width} × ${height} ${theme}, page ${n + 1} : widgets sous les points`);
      }
      await photographier(page, `tablette-${width}-${theme}`);
      assert.deepEqual(erreurs, []);
      await contexte.close();
    }

    // 2. Téléphone : le bandeau de verre n’apparaît que lorsque la page défile, et l’heure reste lisible.
    {
      const { contexte, page, erreurs } = await ouvrir({ width: 390, height: 844, theme, mobile: true });
      await allerPage(page, 1);
      await page.waitForTimeout(300);
      const voile = () => page.evaluate(() => document.body.classList.contains('statut-voile'));
      assert.equal(await voile(), false, 'pas de bandeau en haut de page');
      await page.evaluate(() => { document.querySelector('#pages').children[1].scrollTop = 160; });
      await page.waitForFunction(() => document.body.classList.contains('statut-voile'));
      const statut = await page.evaluate(() => {
        const s = getComputedStyle(document.querySelector('#statut'));
        return { fond: s.backgroundColor, ombre: s.textShadow, bas: document.querySelector('#statut').getBoundingClientRect().bottom };
      });
      const alpha = Number(/rgba?\([^)]*?([\d.]+)\)$/.exec(statut.fond.replace(/ \/ /, ', '))?.[1] ?? 1);
      assert.notEqual(statut.fond, 'rgba(0, 0, 0, 0)', `${theme} : bandeau sans fond`);
      assert.ok(alpha >= 0.7, `${theme} : bandeau trop transparent (${statut.fond})`);
      assert.equal(statut.ombre, 'none', 'pas d’effet lumineux');
      await photographier(page, `telephone-${theme}`);
      await page.evaluate(() => { document.querySelector('#pages').children[1].scrollTop = 0; });
      await page.waitForFunction(() => !document.body.classList.contains('statut-voile'));
      assert.deepEqual(erreurs, []);
      await contexte.close();
    }

    // 3. Bureau : libellés entiers, titre des disques stable, fiche App Store lisible.
    for (const [width, height] of [[1280, 800], [390, 844]]) {
      const { contexte, page, erreurs } = await ouvrir({ width, height, theme, mobile: width < 600 });
      if (width > 600) {
        await allerPage(page, 2);
        await page.waitForTimeout(2500);
        const coupes = await page.evaluate(() => [...document.querySelectorAll('#pages .etiquette, #dock .etiquette')]
          .filter((e) => e.checkVisibility() && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
        assert.deepEqual(coupes, [], `${theme} : libellés coupés`);
        const titre = await page.locator('#pages [data-id="disques-page-2"]').innerText();
        assert.match(titre, /Disques - Synology/, 'le titre choisi reste après le chargement');
        await photographier(page, `bureau-${theme}`);

        // Menus contextuels : posés à côté de l’élément, sans ligne surlignée par le pointeur, sous-menu avec « ‹ Retour ».
        const menu = page.locator('.menu-contextuel');
        const icone = page.locator('#dock [data-systeme="appstore"]');
        await icone.click({ button: 'right' });
        await menu.waitFor({ state: 'visible' });
        const [ri, rm] = [await icone.boundingBox(), await menu.boundingBox()];
        const chevauche = ri.x < rm.x + rm.width && rm.x < ri.x + ri.width && ri.y < rm.y + rm.height && rm.y < ri.y + ri.height;
        assert.equal(chevauche, false, `${theme} : le menu couvre l’icône`);
        assert.ok(await menu.evaluate((m) => m.classList.contains('menu-sans-survol')), 'aucun survol avant un mouvement');
        await menu.getByRole('menuitem', { name: 'Options' }).click();
        assert.match(await menu.getByRole('menuitem').first().innerText(), /Retour/);
        await menu.getByRole('menuitem', { name: /Retour/ }).click();
        await menu.getByRole('menuitem', { name: 'Options' }).waitFor({ state: 'visible' });
        await page.keyboard.press('Escape');
        await menu.waitFor({ state: 'hidden' });
        // Fond : le clic droit ouvre un petit menu ; en modification, « Annuler » puis Échap quittent sans enregistrer.
        const fond = page.locator('#pages > .page[data-p]').nth(2);
        const boite = await fond.boundingBox();
        await page.mouse.click(boite.x + boite.width - 12, boite.y + boite.height - 8, { button: 'right' });
        await menu.getByRole('menuitem', { name: 'Modifier l’écran d’accueil' }).click();
        await page.waitForFunction(() => document.body.classList.contains('edition'));
        await page.locator('#barre').getByRole('button', { name: 'Annuler', exact: true }).click();
        await page.waitForFunction(() => !document.body.classList.contains('edition'));
        await page.mouse.click(boite.x + boite.width - 12, boite.y + boite.height - 8, { button: 'right' });
        await menu.getByRole('menuitem', { name: 'Modifier l’écran d’accueil' }).click();
        await page.waitForFunction(() => document.body.classList.contains('edition'));
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.body.classList.contains('edition'));
      }
      await page.locator('#dock [data-systeme="appstore"]').click();
      await page.getByRole('button', { name: 'Installées' }).or(page.getByRole('link', { name: 'Installées' })).first().click();
      await page.locator('.appstore-cartes-detaillees').first().waitFor();
      await page.locator('.appstore-app', { hasText: 'AirVPN' }).first().locator('.appstore-app-lien').click();
      await page.locator('.appstore-fenetre .ios-ligne', { hasText: 'Emplacement' }).first().waitFor();
      const libelles = await page.evaluate(() => [...document.querySelectorAll('.appstore-fenetre .ios-ligne:not(.cat-texte) > .ios-texte')]
        .filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
      assert.deepEqual(libelles, [], `${width} px ${theme} : libellés de la fiche coupés`);
      await photographier(page, `appstore-${width}-${theme}`);
      assert.deepEqual(erreurs, []);
      await contexte.close();
    }
  }
  console.log('Revue visuelle de décembre : tablette, téléphone, bureau et App Store conformes en clair et en sombre.');
} finally {
  await navigateur.close();
  application.admin.close();
  await rm(dossier, { recursive: true, force: true });
}
