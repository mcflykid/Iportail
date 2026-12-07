// Onglet Accueil de Maison (#527) dans un vrai Chromium : bandeau de cinq capsules, scènes, pièces,
// énergie et activité ; un seul écran sur iPad et bureau, défilement permis sur téléphone. Données fictives.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();

// Réponses fictives des lectures privées de Maison (aucune adresse réelle, aucun appareil réel).
// Le navigateur et les données partagent le 1er décembre 2026 à 19 h à Paris.
const maintenant = Date.parse('2026-12-01T18:00:00Z');
const dateParis = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const iso = (decalage) => new Date(maintenant - decalage).toISOString();
const jour = (n) => dateParis.format(maintenant - n * 86_400_000);
const FIXTURES = {
  lumieres: { elements: [
    { id: 'a1', nom: 'Lampadaire', piece: 'Salon', etat: 'on', luminosite: 35, capacites: { luminosite: true } },
    { id: 'a2', nom: 'Plafonnier', piece: 'Salon', etat: 'on', luminosite: 80, capacites: { luminosite: true } },
    { id: 'a3', nom: 'Guirlande', piece: 'Salon', etat: 'off', capacites: {} },
    { id: 'a4', nom: 'Suspension', piece: 'Cuisine', etat: 'on', luminosite: 35, capacites: { luminosite: true } },
    { id: 'a5', nom: 'Chevet', piece: 'Chambre', etat: 'off', capacites: {} },
    { id: 'a6', nom: 'Lampe de bureau', piece: 'Bureau', etat: 'indisponible', capacites: {} },
  ] },
  'lumieres/historique': { debut: 0, fin: 1, lampes: [] },
  scenes: { elements: [] },
  enedis: { jours: [6, 5, 4, 3, 2, 1].map((n, i) => ({ date: jour(n), wh: 9000 + i * 900 })) },
  'maison/energie': { aujourdhui: jour(0), lampes: [], maison: { watts: 0, jours: [] } },
  'camera/liste': { cameras: ['entree', 'jardin'] },
  'maison/activite': { evenements: [
    { categorie: 'lumieres', texte: 'Salon · Lampadaire allumé', quand: iso(60_000), qualite: 'mesure' },
    { categorie: 'cameras', texte: 'Entrée · mouvement', quand: iso(120_000), qualite: 'mesure' },
    { categorie: 'appareils', texte: 'Apple TV en veille', quand: iso(180_000), qualite: 'estime' },
  ] },
  telecommande: { appareils: [{ id: 'appletv', etat: 'allumee' }, { id: 'freebox-player', etat: 'veille' }], freebox: 'ok' },
  'service/appletv': { demo: true },
};

const installerFixtures = `(() => {
  Date.now = () => ${maintenant};
  const fixtures = ${JSON.stringify(FIXTURES)};
  const natif = window.fetch.bind(window);
  window.__commandes = [];
  window.__confirmerExtinction = () => {
    const lampe = fixtures.lumieres.elements.find((l) => l.id === 'a4');
    lampe.etat = 'off';
    lampe.observeLe = 1;
  };
  window.__mettreAppleTvEnVeille = () => {
    fixtures.telecommande.appareils[0].etat = 'veille';
    const temps = performance.now.bind(performance);
    performance.now = () => temps() + 16_000;
  };
  window.__lectures = [];
  window.fetch = (entree, options) => {
    const url = new URL(typeof entree === 'string' ? entree : entree.url, location.href);
    if (url.pathname === '/api/meteo') return Promise.resolve(new Response('{}', { headers: { 'content-type': 'application/json' } }));
    const cle = url.pathname.replace(/^\\/admin\\/api\\/prive\\//, '');
    if (cle === 'lumieres/commande' && options?.method === 'POST') {
      window.__commandes.push(JSON.parse(options.body));
      return new Promise((ok) => {
        window.__repondreCommande = (status) => ok(new Response('{}', {
          status, headers: { 'content-type': 'application/json' },
        }));
      });
    }
    if (url.pathname.startsWith('/admin/api/prive/') && Object.hasOwn(fixtures, cle)) {
      window.__lectures.push([options?.method ?? 'GET', cle]);
      return Promise.resolve(new Response(JSON.stringify(fixtures[cle]), { headers: { 'content-type': 'application/json' } }));
    }
    return natif(entree, options);
  };
})()`;

test('Maison s’ouvre sur l’Accueil, résumé sur un écran', { skip: !chromium }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'maison-accueil-'));
  const app = creerApplication({ modulesActifs: ['maison'], dossierDonnees: join(dossier, 'donnees'), role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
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
  const { appeler, evaluer, erreurs } = navigateur;
  // Les premiers widgets peuvent lire la météo dès le démarrage du portail.
  await appeler('Page.addScriptToEvaluateOnNewDocument', { source: installerFixtures });
  const session = app.auth.creerSession();
  await appeler('Network.setCookie', { name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true });
  const attendre = async (expression, quoi) => {
    for (let i = 0; i < 150; i++) { if (await evaluer(expression)) return; await pause(40); }
    assert.fail('absent : ' + quoi);
  };

  for (const [width, height] of [[320, 844], [390, 844], [820, 1180], [1180, 820], [1440, 900]]) {
    for (const sombre of [false, true]) {
      const ou = `${width}×${height} ${sombre ? 'sombre' : 'clair'}`;
      await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await appeler('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: sombre ? 'dark' : 'light' }] });
      await appeler('Page.navigate', { url: origine + '/' });
      await attendre("document.readyState === 'complete' && document.body?.classList.contains('pret') && document.body.classList.contains('session-ouverte')", 'portail prêt ' + ou);
      await evaluer("import('/app/modules/maison/maison.js').then((m) => m.ouvrirMaison()).then(() => true)");
      await attendre("[...document.querySelectorAll('.maison-capsule')].length === 5 && !document.querySelector('.maison-capsule[aria-busy=\"true\"]')", 'capsules ' + ou);
      await attendre("document.querySelectorAll('.maison-accueil-piece').length === 4 && document.querySelectorAll('.maison-accueil-evenement').length === 3", 'pièces et activité ' + ou);
      await attendre("document.querySelector('.maison-fenetre').getAnimations().every((a) => a.playState !== 'running')", 'fenêtre stabilisée ' + ou);
      assert.equal(await evaluer("document.querySelectorAll('.maison-accueil-lumieres .maison-lumiere').length"), 4, ou);
      assert.deepEqual(await evaluer("[...document.querySelectorAll('.maison-accueil-lumieres .maison-lumiere-etat')].map((n) => n.textContent)"),
        ['Injoignable', 'Éteinte', 'Allumée · 35 %', 'Éteinte'], ou);

      const m = await evaluer(`(() => {
        const onglet = document.querySelector('.maison-onglets [aria-selected="true"]')?.textContent.trim();
        const capsules = [...document.querySelectorAll('.maison-capsule')].map((c) => c.querySelector('strong').textContent + ' · ' + c.querySelector('small').textContent);
        const panneau = document.querySelector('.maison-panneau-accueil');
        const contenu = document.querySelector('.maison-contenu');
        const boite = contenu.getBoundingClientRect();
        const deborde = [...panneau.querySelectorAll('*')].filter((n) => {
          const r = n.getBoundingClientRect();
          return r.width > 0 && (r.right > boite.right + 1 || r.left < boite.left - 1);
        }).map((n) => n.className).slice(0, 4);
        const cibles = [...panneau.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().width > 0)
          .map((b) => [b.offsetHeight, b.className + ' ' + b.textContent.trim().slice(0, 20)])
          .sort((x, y) => x[0] - y[0]);
        const lumieres = document.querySelector('.maison-capsule[data-vue="Lumières"]');
        const signal = [lumieres.classList.contains('signal'), lumieres.classList.contains('alerte'), lumieres.getAttribute('aria-label')];
        const onglets = [...document.querySelectorAll('.maison-onglets [role=tab]')].map((b) => Math.round(b.getBoundingClientRect().top));
        const bureau = [...document.querySelectorAll('.maison-accueil-piece')].find((b) => b.textContent.includes('Bureau'));
        return { onglet, capsules, deborde, signal, rangees: new Set(onglets).size, cibles: cibles[0], defilement: contenu.scrollHeight - contenu.clientHeight,
          bureau: bureau?.getAttribute('aria-label'), lectures: window.__lectures.filter(([methode]) => methode !== 'GET') };
      })()`);
      const tailleRelativeTitre = await evaluer(`parseFloat(getComputedStyle(document.querySelector('.maison-accueil h2')).fontSize)
        / parseFloat(getComputedStyle(document.documentElement).fontSize)`);
      assert.ok(tailleRelativeTitre >= .9 && tailleRelativeTitre < 1, `${ou} : les titres des rubriques restent compacts`);
      assert.equal(m.onglet, 'Accueil', ou);
      assert.deepEqual(m.capsules.map((c) => c.split(' · ')[0]), ['Lumières', 'Énergie', 'Caméras', 'Activité', 'Appareils'], ou);
      assert.ok(m.capsules[0].includes('3 allumées sur 6'), `${ou} : ${m.capsules[0]}`);
      assert.ok(m.capsules[1].includes('Hier') && m.capsules[1].includes('kWh'), `${ou} : ${m.capsules[1]}`);
      assert.ok(m.capsules[2].includes('2 caméras'), `${ou} : ${m.capsules[2]}`);
      assert.ok(m.capsules[3].includes('3 aujourd’hui'), `${ou} : ${m.capsules[3]}`);
      assert.ok(m.capsules[4].includes('1 allumé sur 2'), `${ou} : ${m.capsules[4]}`);
      assert.match(m.bureau ?? '', /Bureau.*Injoignable/, ou);
      // Une lampe injoignable signale la capsule sans la peindre en erreur : le reste de l’éclairage fonctionne.
      assert.deepEqual(m.signal.slice(0, 2), [true, false], ou);
      assert.match(m.signal[2], /1 injoignable/, ou);
      assert.equal(m.rangees, 1, `${ou} : onglets sur une ligne`);
      assert.deepEqual(m.deborde, [], `${ou} : débordement horizontal`);
      assert.ok(m.cibles[0] >= 44, `${ou} : cible de ${m.cibles[0]} px (${m.cibles[1]})`);
      assert.deepEqual(m.lectures, [], `${ou} : l’Accueil n’écrit rien`);
      if (width >= 744) assert.ok(m.defilement <= 1, `${ou} : l’Accueil défile (${m.defilement} px)`);

      if (width === 320 && !sombre) {
        const ongletAppareils = "document.querySelector('.maison-onglets [role=tab]:last-child')";
        const ongletVisible = `(() => {
          const onglet = ${ongletAppareils};
          const limites = onglet.parentElement.getBoundingClientRect();
          const bouton = onglet.getBoundingClientRect();
          return bouton.width > 0 && bouton.left >= limites.left - 1 && bouton.right <= limites.right + 1;
        })()`;
        await evaluer(`document.querySelector('.maison-onglets').scrollLeft = 0;
          document.querySelector('.maison-capsule[data-vue="Appareils"]').focus({ preventScroll: true });`);
        assert.equal(await evaluer(ongletVisible), false, 'Appareils est hors champ au départ à 320 px');
        await appeler('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
        await appeler('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        assert.equal(await evaluer(`document.activeElement === ${ongletAppareils}`), true, 'Appareils reçoit le focus');
        assert.equal(await evaluer(ongletVisible), true, 'Appareils est visible dans la barre après activation');
      }

      if (width === 1180 && !sombre) {
        const suspension = "document.querySelector('.maison-accueil-lumieres [aria-label=\"Réglages de Suspension\"]')";
        await evaluer(`${suspension}.click()`);
        await attendre("document.querySelector('.maison-detail-lampe[open]')", 'feuille de lampe depuis Accueil');
        await evaluer("document.querySelector('.maison-detail-fermer').click()");
        await attendre(`document.activeElement === ${suspension}`, 'retour de focus à la tuile');
        const bascule = `${suspension}.parentElement.querySelector('.maison-bascule')`;
        await evaluer(`${bascule}.click(); ${bascule}.click();`);
        await attendre("window.__commandes.length === 1", 'commande différée');
        assert.equal(await evaluer(`${bascule}.getAttribute('aria-disabled')`), 'true');
        assert.equal(await evaluer(`${suspension}.querySelector('[role=status]:not([hidden])')?.textContent`), 'Envoi…');
        assert.deepEqual(await evaluer('window.__commandes'), [{ id: 'a4', action: 'eteindre' }]);
        await evaluer('window.__repondreCommande(409)');
        await attendre(`${suspension}.querySelector('.maison-lumiere-etat:not([hidden])')?.textContent === 'Allumée · 35 %'`, 'état restauré après échec');
        await evaluer(`${bascule}.click()`);
        await attendre('window.__commandes.length === 2', 'deuxième commande après échec');
        await evaluer('window.__repondreCommande(200)');
        // L'accusé HTTP est reçu, mais le relevé reste antérieur à la commande.
        await pause(80);
        assert.equal(await evaluer(`${suspension}.querySelector('[role=status]:not([hidden])')?.textContent`), 'Envoi…');
        assert.equal(await evaluer(`${bascule}.getAttribute('aria-disabled')`), 'true');
        await evaluer(`${bascule}.click()`);
        assert.equal(await evaluer('window.__commandes.length'), 2);
        assert.deepEqual(await evaluer(`[getComputedStyle(${suspension}.closest('article')).opacity,
          getComputedStyle(${suspension}.querySelector('[role=status]')).opacity]`), ['1', '1']);
        await evaluer('window.__confirmerExtinction()');
        await attendre(`${bascule}.getAttribute('aria-disabled') === 'false'
          && ${suspension}.querySelector('.maison-lumiere-etat:not([hidden])')?.textContent === 'Éteinte'`, 'extinction confirmée');

        const choisirOnglet = (nom) => evaluer(`[...document.querySelectorAll('.maison-onglets [role=tab]')].find((b) => b.textContent.trim() === ${JSON.stringify(nom)}).click()`);
        const etatAppleTv = "document.querySelector('.maison-appareil-telecommande p')?.textContent";
        const nbLecturesAppareils = "window.__lectures.filter(([, cle]) => cle === 'telecommande').length";
        await choisirOnglet('Appareils');
        assert.equal(await evaluer(etatAppleTv), 'Allumée');
        await choisirOnglet('Accueil');
        await evaluer('window.__mettreAppleTvEnVeille()');
        await attendre(`[...document.querySelectorAll('.maison-capsule')].find((b) => b.dataset.vue === 'Appareils').querySelector('small').textContent === 'En veille'`, 'nouvel état des appareils sur l’Accueil');
        const lecturesAvantRetour = await evaluer(nbLecturesAppareils);
        await choisirOnglet('Appareils');
        assert.equal(await evaluer(etatAppleTv), 'En veille');
        assert.equal(await evaluer(nbLecturesAppareils), lecturesAvantRetour);
        await choisirOnglet('Accueil');

        const releve = await evaluer(`(() => {
          const panneau = document.querySelector('.maison-panneau-accueil');
          const resume = panneau.querySelector('.maison-capsule[data-vue="Énergie"] small');
          panneau.style.inlineSize = '640px';
          try {
            return { texte: resume.textContent, largeur: resume.clientWidth, contenu: resume.scrollWidth };
          } finally {
            panneau.style.removeProperty('inline-size');
          }
        })()`);
        assert.match(releve.texte, /Hier.*kWh/);
        assert.ok(releve.largeur > 0 && releve.contenu <= releve.largeur + 1,
          `Relevé Linky tronqué à 640 px : ${JSON.stringify(releve)}`);
        const focusApresReleve = await evaluer(`(async () => {
          const { creerAccueil } = await import('/app/modules/maison/maison-accueil.js');
          const accueil = creerAccueil({
            ouvrir() {}, choisirPiece() {}, icone: () => document.createElement('span'),
            scenes: document.createElement('div'),
          });
          const panneau = document.querySelector('.maison-panneau-accueil');
          panneau.append(accueil.noeud);
          const actualiser = (etat) => accueil.actualiser({ groupes: [{ nom: 'Salon', lampes: [{ etat }] }] });
          actualiser('off');
          accueil.noeud.querySelector('[data-piece="Salon"]').focus();
          actualiser('on');
          const focus = document.activeElement.getAttribute('aria-label');
          accueil.noeud.remove();
          return focus;
        })()`);
        assert.match(focusApresReleve ?? '', /Salon.*1 allumée/);
        // Une capsule ouvre son onglet et y place le focus ; l’Activité déjà lue s’affiche sans attendre.
        await evaluer("[...document.querySelectorAll('.maison-capsule')].find((c) => c.textContent.includes('Activité')).click()");
        await attendre("document.querySelector('.maison-onglets [aria-selected=\"true\"]')?.textContent.trim() === 'Activité'", 'onglet Activité');
        await attendre("document.activeElement?.textContent.trim() === 'Activité' && document.querySelectorAll('.maison-activite-ligne').length === 3", 'activité affichée');
        // Une pièce ouvre Lumières filtré sur cette pièce.
        await evaluer("[...document.querySelectorAll('.maison-onglets [role=tab]')].find((b) => b.textContent.trim() === 'Accueil').click()");
        await evaluer("[...document.querySelectorAll('.maison-accueil-piece')].find((b) => b.textContent.includes('Salon')).click()");
        await attendre("document.querySelector('.maison-onglets [aria-selected=\"true\"]')?.textContent.trim() === 'Lumières'", 'onglet Lumières');
        const visibles = await evaluer("[...document.querySelectorAll('.maison-panneau-lumieres .maison-lumiere')].filter((c) => c.getClientRects().length).map((c) => c.querySelector('h3').textContent)");
        assert.deepEqual(visibles.sort(), ['Guirlande', 'Lampadaire', 'Plafonnier']);
      }
    }
  }
  await appeler('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await appeler('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await evaluer("document.querySelector('.maison-fenetre .trait-accueil').click()");
  await attendre("!document.querySelector('.maison-fenetre[open]')", 'retour de Maison');
  const cadreRetour = await evaluer(`(() => {
    const pages = document.getElementById('pages');
    pages.focus({ preventScroll: true });
    const style = getComputedStyle(pages);
    return { contour: style.outlineStyle, ombre: style.boxShadow };
  })()`);
  assert.deepEqual(cadreRetour, { contour: 'none', ombre: 'none' }, 'le retour ne dessine aucun cadre autour de la grille entière');
  assert.deepEqual([...erreurs], []);
});
