// Portail installé sur l’écran d’accueil (#893) : la barre système d’iPadOS passe par-dessus la page. En plein écran,
// l’accueil reste sous la zone sûre sans doubler l’heure ; dans un onglet de navigateur, rien ne change.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();
const PLEIN_ECRAN = '<link rel="stylesheet" href="/app/plein-ecran.css" media="(display-mode: standalone)">';
// Chromium n’émule pas « display-mode » : la condition de la feuille est forcée dès son insertion, après avoir été contrôlée ci-dessous.
const FORCER = `new MutationObserver((_, o) => { const l = document.querySelector('link[href*="/app/plein-ecran.css"]');
  if (l) { l.media = 'all'; o.disconnect(); } }).observe(document, { childList: true, subtree: true });`;
const BARRE = 32, BAS = 20;
const HAUT_SUR = BARRE + 16;   // zone sûre et marge pour le flou d’iPadOS
const ECART = 8;   // blanc minimal entre la barre d’état (date, boutons) et la première rangée, comme sur iPad
const FORMATS_IPAD = [[820, 1180], [1180, 820]];
// Téléphone debout et couché, tablette debout et couchée, fenêtre de 928 × 803 (là où la date touchait les widgets), bureau.
const FORMATS = [[390, 844], [844, 390], [667, 375], ...FORMATS_IPAD, [928, 803], [1280, 800]];

test('la feuille du plein écran n’est appliquée qu’au portail installé', async () => {
  const page = await readFile(new URL('../web/public/index.html', import.meta.url), 'utf8');
  assert.ok(page.includes(PLEIN_ECRAN), 'un onglet et l’ordinateur ne doivent jamais l’appliquer');
});

test('la feuille du plein écran laisse les insets dimensionner le cadre', async () => {
  const css = await readFile(new URL('../web/public/plein-ecran.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /#ecran\)?\s*\{[^}]*\b(?:height|block-size)\s*:/);
});

test('en plein écran, l’accueil passe sous la barre système sans doubler l’heure', { skip: !chromium }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'plein-ecran-rendu-'));
  const app = creerApplication({ modulesActifs: ['horloge'], dossierDonnees: dossier, role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
  let navigateur;
  await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    await navigateur?.fermer();
    await app.arreterModules?.();
    await new Promise((ok) => { app.admin.close(ok); app.admin.closeAllConnections(); });
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
  const { appeler, evaluer } = navigateur;
  const session = app.auth.creerSession();
  await appeler('Network.setCookie', { name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true });

  let force;
  const mesurer = async (dimensions, pleinEcran) => {
    const [largeur, hauteur] = dimensions;
    if (force) await appeler('Page.removeScriptToEvaluateOnNewDocument', { identifier: force });
    force = pleinEcran ? (await appeler('Page.addScriptToEvaluateOnNewDocument', { source: FORCER })).identifier : null;
    await appeler('Emulation.setDeviceMetricsOverride', { width: largeur, height: hauteur, deviceScaleFactor: 1, mobile: false });
    await appeler('Emulation.setSafeAreaInsetsOverride', { insets: { top: BARRE, bottom: BAS } });
    await appeler('Page.navigate', { url: origine + '/' });
    for (let i = 0; ; i++) {
      if (await evaluer("document.readyState === 'complete' && !!document.body?.classList.contains('session-ouverte') && !!document.querySelector('.page .carte')")) break;
      assert.ok(i < 300, 'portail prêt');
      await pause(50);
    }
    await evaluer(`(async () => { await document.fonts.ready;
      await Promise.race([Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, 5000))]);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); })()`);
    return evaluer(`(async () => {
      if (${pleinEcran && FORMATS_IPAD.includes(dimensions)}) {
        // Chromium ne reconnaît pas la propriété d’iPadOS : appliquer les règles de ce bloc pendant la simulation.
        const autonome = document.querySelector('link[href^="/app/plein-ecran.css"]').sheet;
        const ipadOS = [...autonome.cssRules].find((regle) => regle.conditionText === '(-webkit-touch-callout: none)');
        for (const regle of ipadOS?.cssRules ?? []) {
          autonome.insertRule(regle.cssText, autonome.cssRules.length);
        }
      }
      const boite = (n) => { const r = n.getBoundingClientRect(); return r.width ? { haut: r.top, bas: r.bottom, hauteur: r.height } : null; };
      const un = (s) => boite(document.querySelector(s));
      const texte = document.createRange(); texte.selectNodeContents(document.querySelector('#st-date'));
      const barre = [texte.getBoundingClientRect(), ...['#ouvrir-recherche', '#cadenas'].map((s) => document.querySelector(s).getBoundingClientRect())];
      const rangee = [...document.querySelector('.page').querySelectorAll(':scope > .element')].map((n) => n.getBoundingClientRect().top);
      const accueil = { ecart: Math.min(...rangee) - Math.max(...barre.filter((r) => r.width).map((r) => r.bottom)), pages: un('#pages'), carte: un('.page .carte'), dock: un('#dock'),
        heure: un('#st-heure'), date: un('#st-date'), notifications: un('#bouton-notifications'), recherche: un('#ouvrir-recherche'),
        racine: un('html'), ecran: innerHeight, fond: Math.min(un('#fond').bas, un('#ecran').bas),
        defilement: document.documentElement.scrollHeight - innerHeight,
        libelle: document.querySelector('#bouton-notifications').getAttribute('aria-label') };
      if (${pleinEcran}) {
        const commandes = ['bouton-notifications', 'bouton-centre-controle', 'ouvrir-recherche', 'cadenas'];
        const cibles = commandes.map(id => {
          const bouton = document.getElementById(id);
          const r = bouton.getBoundingClientRect();
          const x = r.left + r.width / 2, y = r.top + r.height / 2;
          return [[-21.5, 0], [21.5, 0], [0, -21.5], [0, 21.5]].every(([dx, dy]) =>
            bouton.contains(document.elementFromPoint(x + dx, y + dy)));
        });
        accueil.cibles = commandes.filter((_, i) => !cibles[i]);
      }
      if (${FORMATS_IPAD.includes(dimensions)}) {
        const feuille = document.querySelector('link[href^="/app/style.css"]').sheet;
        // Simuler la zone raccourcie qu’iPadOS donne aux éléments positionnés par inset.
        feuille.insertRule('#ecran { bottom: calc(${BARRE}px / var(--zoom-page, 1)); }', feuille.cssRules.length);
        if (${pleinEcran}) {
          feuille.insertRule('#ecran > :is(#fond, #fond-prive) { bottom: calc(${BARRE}px / var(--zoom-page, 1)); }', feuille.cssRules.length);
        }
        const calque = document.querySelector('#fond');
        const cadre = un('#ecran').bas, fondPublic = un('#fond'), fondPrive = un('#fond-prive');
        const atteintEnBas = [1, innerWidth / 2, innerWidth - 1].every((x) => document.elementsFromPoint(x, innerHeight - 1).includes(calque));
        // Faire déborder la page de démonstration pour activer le voile par son écouteur de défilement.
        feuille.insertRule("#pages > .page[data-p]::after { content: ''; grid-column: 1 / -1; min-height: 100vh; }", feuille.cssRules.length);
        const pages = document.querySelector('#pages');
        const page = pages.children[Math.round(pages.scrollLeft / pages.clientWidth)];
        page.scrollTo({ top: page.scrollHeight, behavior: 'instant' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        accueil.ipad = { fond: fondPublic.bas, cadre, fondPublic, fondPrive, atteintEnBas,
          defilement: page.scrollTop, voile: document.body.classList.contains('statut-voile'), statut: un('#statut') };
      }
      return accueil;
    })()`);
  };

  // Sous la référence de 1280 × 800 la page est réduite : la zone sûre et l’écart sous la barre d’état doivent rester entiers.
  for (const dimensions of FORMATS) {
    const [largeur, hauteur] = dimensions;
    const format = `${largeur}×${hauteur}`;
    const onglet = await mesurer(dimensions, false);
    const plein = await mesurer(dimensions, true);

    assert.ok(onglet.date, `${format}, onglet : date affichée`);   // l’heure, elle, est masquée sur écran étroit
    assert.ok(Math.abs(plein.pages.haut - onglet.pages.haut - HAUT_SUR) <= 1, `${format} : seul le plein écran ajoute la zone sûre`);
    for (const [nom, m] of [['onglet', onglet], ['plein écran', plein]]) {
      assert.ok(m.ecart >= ECART, `${format}, ${nom} : la barre d’état touche les widgets (${m.ecart.toFixed(1)} px)`);
      assert.ok(m.defilement <= 0, `${format}, ${nom} : aucun défilement`);
      assert.ok(m.fond >= m.ecran - 1, `${format}, ${nom} : le fond atteint le bas (${m.fond} px sur ${m.ecran})`);
    }

    assert.deepEqual(plein.cibles, [], `${format} : chaque commande répond aux quatre bords de sa cible de 44 px`);
    assert.equal(plein.heure, null, `${format} : pas d’heure en double`);
    assert.equal(plein.date, null, `${format} : pas de date en double`);
    assert.ok(plein.libelle, `${format} : le bouton des notifications garde son libellé`);
    for (const nom of ['notifications', 'recherche', 'pages', 'carte']) {
      assert.ok(plein[nom], `${format} : ${nom} affiché`);
      assert.ok(plein[nom].haut >= HAUT_SUR - 1, `${format} : ${nom} sous la barre système (${plein[nom].haut})`);
    }
    // La grille se recalcule sur la hauteur restante, sans déborder ni faire défiler.
    assert.ok(Math.abs(onglet.pages.hauteur - plein.pages.hauteur - HAUT_SUR) <= 1, `${format} : hauteur des pages ${plein.pages.hauteur} pour ${onglet.pages.hauteur}`);
    assert.ok(plein.carte.bas <= plein.dock.haut, `${format} : widgets au-dessus du Dock`);
    assert.ok(plein.racine.hauteur >= plein.ecran - 1, `${format} : la page couvre tout l’écran`);
    if (FORMATS_IPAD.includes(dimensions)) {
      assert.ok(Math.abs(onglet.ipad.fond - (onglet.ecran - BARRE)) <= 1, `${format}, onglet : le témoin garde le cadre raccourci (${onglet.ipad.fond} px)`);
      assert.ok(plein.ipad.fond >= plein.ecran - 1, `${format}, plein écran : le fond couvre aussi les ${BARRE} px manquants (${plein.ipad.fond} px sur ${plein.ecran})`);
      assert.equal(plein.ecran, hauteur, `${format} : hauteur de référence de la fenêtre (100vh)`);
      assert.ok(Math.abs(plein.ipad.cadre - (hauteur - BARRE)) <= 1, `${format} : le cadre seul perd la hauteur de la barre (${plein.ipad.cadre} px)`);
      assert.equal(onglet.ipad.atteintEnBas, false, `${format}, onglet : le fond reste dans le cadre`);
      for (const [nom, couche] of [['public', plein.ipad.fondPublic], ['privé', plein.ipad.fondPrive]]) {
        assert.ok(couche.haut <= 1 && couche.bas >= hauteur - 1, `${format} : le fond ${nom} couvre la fenêtre (${couche.haut} à ${couche.bas} px)`);
      }
      assert.ok(plein.ipad.atteintEnBas, `${format} : le fond n’est pas rogné par le cadre au bas de la fenêtre`);
      for (const [nom, m] of [['onglet', onglet], ['plein écran', plein]]) {
        assert.ok(m.ipad.defilement > 2 && m.ipad.voile && m.ipad.statut, `${format}, ${nom} : le défilement rend le voile visible`);
        const hautAttendu = nom === 'onglet' ? 0 : HAUT_SUR;
        assert.ok(Math.abs(m.ipad.statut.haut - hautAttendu) <= 1, `${format}, ${nom} : le voile commence à ${hautAttendu} px (${m.ipad.statut.haut} px mesurés)`);
      }
    }
  }
});
