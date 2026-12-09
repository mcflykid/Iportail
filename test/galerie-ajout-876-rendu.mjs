// Mode modification et galerie « Ajouter un widget » (#876) : bouton Annuler, hauteur de la liste, aperçu d'Actualités,
// légende de taille, cadenas des widgets privés. Données fictives, aux formats téléphone, tablette et bureau, en clair et en sombre.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Galerie Ajouter (#876)', { playwright: true });
const captures = process.env.RECETTE_CAPTURES;   // dossier hors du dépôt, facultatif
const FORMATS = [['téléphone', 375, 812], ['tablette portrait', 768, 1024], ['tablette paysage', 1024, 768], ['bureau', 1440, 900]];
const THEMES = ['light', 'dark'];

// 1. La largeur du bouton « Annuler » suit son texte : il ne passe pas sous le bouton ✓ voisin.
async function verifierBoutonAnnuler(page, contexte) {
  const mesure = await page.evaluate(() => {
    const annuler = document.querySelector('#barre .pb-verre.texte');
    const ok = document.querySelector('#barre .pb-verre.ok');
    const a = annuler.getBoundingClientRect(), o = ok.getBoundingClientRect();
    // Le texte est mesuré par sa propre boîte : le prolongement tactile invisible du bouton élargit scrollWidth.
    const plage = document.createRange();
    plage.selectNodeContents(annuler);
    const t = plage.getBoundingClientRect();
    // offsetWidth : la largeur de mise en page, sans le zoom adaptatif de l'écran d'accueil.
    return { largeur: annuler.offsetWidth, debordement: Math.max(a.left - t.left, t.right - a.right), droite: a.right, gaucheOk: o.left };
  });
  assert.ok(mesure.largeur > 50, `${contexte} : Annuler mesure ${mesure.largeur} px, il doit suivre son texte`);
  assert.ok(mesure.debordement <= 0.5, `${contexte} : le texte d'Annuler déborde de ${mesure.debordement} px`);
  assert.ok(mesure.droite <= mesure.gaucheOk, `${contexte} : Annuler chevauche le bouton ✓`);
}

// Ouvre « Ajouter un widget » depuis le menu du pinceau, déjà ouvert (sur téléphone, la liste d'apps s'affiche d'abord : on entre dans la première).
async function ouvrirGalerie(page) {
  await page.locator('#menu-personnaliser').getByRole('button', { name: 'Ajouter un widget', exact: true }).click();
  const lignes = page.locator('#panneau .galerie-ligne');
  await lignes.first().waitFor();
  if (!await page.locator('#panneau .galerie-detail').count()) await lignes.first().click();
  await page.locator('#panneau .galerie-piste').waitFor();
}

// 4. La légende de taille suit la taille choisie, dès l'ouverture de la galerie (sans avoir changé d'app avant).
async function verifierLegende(page, contexte) {
  const legende = page.locator('#panneau .galerie-legende');
  for (const [nom, cases] of [['Moyen', '4 × 2 cases'], ['Grand', '4 × 4 cases'], ['Petit', '2 × 2 cases']]) {
    await page.locator('#panneau .ios-segmente button', { hasText: nom }).click();
    await page.waitForFunction(([n, c]) => document.querySelector('#panneau .galerie-legende')?.textContent.includes(n)
      && document.querySelector('#panneau .galerie-legende').textContent.includes(c), [nom, cases], { timeout: 4000 })
      .catch(async () => assert.fail(`${contexte} : après « ${nom} », la légende affiche « ${await legende.textContent()} »`));
  }
}

// 3. L'aperçu d'Actualités montre des articles (de démonstration tant qu'aucun flux n'est suivi), pas un fond vide.
async function verifierApercuActualites(page, contexte) {
  const apercu = page.locator('#panneau .galerie-slide[aria-hidden="false"] .galerie-widget-apercu');
  await apercu.locator('.actu-titre', { hasText: /\S{3}/ }).first().waitFor({ timeout: 5000 })
    .catch(() => assert.fail(`${contexte} : l'aperçu d'Actualités n'affiche aucun article`));
  assert.equal(await apercu.evaluate((n) => n.classList.contains('galerie-source-absente')), false, `${contexte} : l'aperçu d'Actualités est masqué`);
  assert.equal(await page.locator('#panneau .galerie-slide[aria-hidden="false"] .galerie-etat-source').isVisible(), false, `${contexte} : « source non configurée » affiché`);
}

// 7. La légende est centrée sous le sélecteur de taille.
async function verifierLegendeCentree(page, contexte) {
  const ecart = await page.evaluate(() => {
    const plage = document.createRange();
    plage.selectNodeContents(document.querySelector('#panneau .galerie-legende'));
    const t = plage.getBoundingClientRect(), c = document.querySelector('#panneau .ios-segmente').getBoundingClientRect();
    return Math.abs((t.left + t.right) / 2 - (c.left + c.right) / 2);
  });
  assert.ok(ecart <= 3, `${contexte} : la légende est décalée de ${Math.round(ecart)} px par rapport au sélecteur de taille`);
}

// 2 et 6. En grande feuille, la liste de gauche et la colonne de droite occupent toute la hauteur : pas de vide mort sous
// « Ajouter le widget », et la liste ne défile que si elle déborde vraiment.
async function verifierHauteurs(page, contexte) {
  const m = await page.evaluate(() => {
    const haut = (s) => document.querySelector(s).getBoundingClientRect();
    const feuille = document.querySelector('#panneau'), liste = document.querySelector('#panneau .galerie-liste-laterale');
    const style = getComputedStyle(feuille);
    const fond = feuille.getBoundingClientRect().bottom - parseFloat(style.paddingBottom) - parseFloat(style.borderBottomWidth);
    return { vide: fond - haut('#panneau .galerie-deposer').bottom, videListe: fond - liste.getBoundingClientRect().bottom,
      defile: liste.scrollHeight > liste.clientHeight + 1, feuille: feuille.getBoundingClientRect().height, fenetre: innerHeight,
      voisinage: fond - haut('#panneau .galerie-detail').bottom };
  });
  assert.ok(m.vide <= 8, `${contexte} : ${Math.round(m.vide)} px de vide sous « Ajouter le widget »`);
  assert.ok(m.videListe <= 8, `${contexte} : la liste s'arrête ${Math.round(m.videListe)} px avant le bas de la feuille`);
  assert.ok(!m.defile || m.videListe <= 8, `${contexte} : la liste défile alors qu'il reste de la place`);
}

// 5. Le cadenas d'un widget privé se comprend sans survol : bouton nommé, phrase affichée au toucher ; la galerie le dit aussi.
async function verifierCadenas(page, contexte) {
  await page.evaluate(async () => {
    const { fabriquerWidget } = await import('/app/widgets.js');
    const noeud = fabriquerWidget({ type: 'prive-lumieres', label: 'Lumières', config: {} }, { w: 2, h: 2 });
    noeud.id = 'essai-verrou';
    document.body.append(noeud);
  });
  // Le menu ouvert rend le reste de la page inerte pour l'arbre d'accessibilité : le nom est lu dans l'attribut.
  const verrou = page.locator('#essai-verrou button.widget-verrou-prive');
  assert.match(await verrou.getAttribute('aria-label') ?? '', /Privé uniquement.*connecté/, `${contexte} : le cadenas n'a pas de nom accessible`);
  assert.match(await verrou.getAttribute('title'), /Privé uniquement/, `${contexte} : le cadenas n'a pas d'infobulle`);
  const bulle = page.locator('#essai-verrou .widget-verrou-bulle');
  assert.equal(await bulle.isVisible(), false, `${contexte} : la phrase s'affiche avant tout appui`);
  await verrou.evaluate((n) => n.click());   // un appui (le clic synthétique évite le menu ouvert qui recouvre l'accueil)
  assert.equal(await bulle.isVisible(), true, `${contexte} : un appui sur le cadenas n'affiche rien`);
  assert.match(await bulle.textContent(), /visible seulement une fois connecté/i);
  await page.evaluate(() => document.querySelector('#essai-verrou').remove());
}

async function verifierMentionPrive(page, contexte) {
  const lignes = page.locator('#panneau .galerie-ligne');
  for (const [groupe, prive] of [['Apple TV', true], ['Calendrier', false]]) {
    if (!await lignes.count()) await page.locator('#panneau .ajout-retour').click();   // téléphone : retour à la liste d'apps
    await lignes.filter({ hasText: groupe }).first().click();
    await page.locator(`#panneau .galerie-piste[aria-label="Widgets ${groupe}"]`).waitFor();
    const mention = page.locator('#panneau .galerie-slide[aria-hidden="false"] .galerie-prive');
    assert.equal(await mention.count(), prive ? 1 : 0, `${contexte} : mention « visible seulement une fois connecté » pour ${groupe}`);
    if (prive) assert.equal((await mention.textContent()).trim(), 'Visible seulement une fois connecté');
  }
}

// 8 et 9. Chaque entrée a son icône (jamais l'icône générique du portail quand une icône existe) et un libellé à majuscule.
async function verifierIconesEtNoms(page, contexte) {
  if (!await page.locator('#panneau .galerie-ligne').count()) await page.locator('#panneau .ajout-retour').click();   // téléphone
  const lignes = await page.locator('#panneau .galerie-ligne').evaluateAll((noeuds) => noeuds.map((n) => ({
    nom: n.querySelector('.galerie-texte b').textContent, icone: n.querySelector('img.galerie-icone')?.getAttribute('src') ?? '' })));
  const noms = lignes.map((l) => l.nom);
  for (const nom of ['Actualités', 'Apple TV', 'Cross-seed', 'Agregarr', 'Deunhealth']) assert.ok(noms.includes(nom), `${contexte} : l'entrée « ${nom} » manque (${noms.join(', ')})`);
  for (const minuscule of ['agregarr', 'cross-seed', 'deunhealth']) assert.ok(!noms.includes(minuscule), `${contexte} : « ${minuscule} » s'affiche en minuscules`);
  for (const nom of ['Actualités', 'Apple TV', 'Cross-seed', 'Agregarr']) {
    assert.doesNotMatch(lignes.find((l) => l.nom === nom).icone, /portail/, `${contexte} : « ${nom} » affiche l'icône générique du portail`);
  }
}

const dossier = await mkdtemp(join(tmpdir(), 'galerie-876-'));
let app;
try {
  let code;
  // Le module Actualités est actif, sans flux suivi : le serveur renvoie alors ses articles de démonstration.
  app = creerApplication({ dossierDonnees: dossier, modulesActifs: ['actualites'], env: { DEV: '1', EXIGER_2FA: '0', SUPERVISION_ACTIVE: '0' },
    journal: (texte) => { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1] ?? /Code d'installation .* : ([A-Z0-9-]+)$/.exec(texte)?.[1]; } });
  assert.equal((await app.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok, true);
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origine = `http://127.0.0.1:${app.admin.address().port}`;
  const session = app.auth.creerSession();
  const navigateur = await playwright.chromium.launch({ executablePath: process.env.CHROMIUM_BIN || undefined, args: argumentsChromium() });
  try {
    for (const [nomFormat, largeur, hauteur] of FORMATS) for (const theme of THEMES) {
      const contexte = `${nomFormat} ${largeur}×${hauteur} ${theme === 'dark' ? 'sombre' : 'clair'}`;
      const ctx = await navigateur.newContext({ viewport: { width: largeur, height: hauteur }, colorScheme: theme, reducedMotion: 'no-preference' });
      await ctx.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
      await ctx.route('**/*', (route) => new URL(route.request().url()).origin === origine ? route.continue() : route.fulfill({ json: {} }));
      await ctx.route('**/admin/api/prive/conteneurs', (route) => route.fulfill({ json: { demo: false,
        elements: ['agregarr', 'cross-seed', 'deunhealth'].map((nom) => ({ nom, etat: 'running' })) } }));
      const page = await ctx.newPage();
      try {
        await page.goto(origine + '/');
        await page.locator('body.pret.session-ouverte').waitFor();
        await page.evaluate(() => document.querySelector('dialog.nouveautes-feuille[open]')?.close());
        await page.locator('#cadenas').click();
        await page.locator('.menu-pinceau').click();
        await page.locator('#barre .pb-verre.texte').waitFor();
        await verifierBoutonAnnuler(page, contexte);
        if (captures) await page.screenshot({ path: join(captures, `edition-${largeur}-${theme}.png`) });
        await verifierCadenas(page, contexte);
        await ouvrirGalerie(page);
        await verifierApercuActualites(page, contexte);
        await verifierLegende(page, contexte);
        await verifierLegendeCentree(page, contexte);
        if (largeur >= 761) await verifierHauteurs(page, contexte);
        await verifierIconesEtNoms(page, contexte);
        await verifierMentionPrive(page, contexte);
        console.log(`ok ${contexte}`);
      } finally { await ctx.close(); }
    }
  } finally { await navigateur.close(); }
} finally {
  if (app?.admin.listening) { app.admin.closeAllConnections(); await new Promise((resolve) => app.admin.close(resolve)); }
  await app?.arreterModules?.();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
