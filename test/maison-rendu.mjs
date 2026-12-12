// Recette réelle dans Chromium. Les requêtes du navigateur passent par DevTools puis par le serveur Node en mémoire.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { avecChromium } from './chromium-94.mjs';
import { creerLampesMaison, creerEnergieMaisonRecette, observerLampesMaison } from './exemples/maison-recette.mjs';
import { viaMemoire } from './maison-http-memoire.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { chromium: CHROMIUM } = await exigerNavigateur('Maison', { chromium: true });

const [racine = '.', captures = '', mode] = process.argv.slice(2);
const avant = mode === 'avant';
const navigateur = CHROMIUM;
const { creerApplication } = await import(pathToFileURL(resolve(racine, 'server/index.js')));
const { versionner } = await import(pathToFileURL(resolve(racine, 'server/statique.js')));
const dossier = await mkdtemp(join(tmpdir(), 'nexus-maison-103-'));
const origine = 'http://127.0.0.1:18081';
const compte = { utilisateur: 'recette', motDePasse: 'mot-de-passe-factice-103' };
// La route réelle présente des identifiants opaques. La source simulée comporte la même résolution que l'adaptateur.
const { identifiantMaison } = await import(pathToFileURL(resolve(racine, 'server/prive/sources/energie-maison.js')));
const lampes = creerLampesMaison();
const energieMaison = creerEnergieMaisonRecette(identifiantMaison(lampes[0].id));
let code, commandes = [], enVol = 0, pic = 0, refus = false;
const compteurs = new Map();
if (!avant) {
  const { creerActivite } = await import(pathToFileURL(resolve(racine, 'server/prive/sources/activite.js')));
  const activite = creerActivite({ fichierSupervision: join(dossier, 'supervision.sqlite'), env: {} });
  const date = Date.now();
  const lireSource = async () => null;
  async function relever(dateLampes, etat, xbox) {
    lireSource.lireTableaux = async () => ({ dateLampes, lampes: [{ ...lampes[0], etat }], appareils: { xbox } });
    await activite.relever(lireSource, dateLampes);
  }
  try {
    await relever(date - 86_400_000 - 4000, 'off', 'online');
    await relever(date - 86_400_000 - 3000, 'on', 'online');
    await relever(date - 4000, 'indisponible', 'offline');
    await relever(date - 3000, 'off', 'offline');
    await relever(date - 1000, 'on', 'offline');
  } finally { activite.fermer(); }
}
const app = creerApplication({
  dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0' },
  journal(m) { code ??= /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(m)?.[1]; },
  sourcesPrivees: {
    energieMaison,
    async lire(nom, ordre) {
      if (nom === 'lumieres') return { elements: observerLampesMaison(lampes) };
      if (nom === 'historique-lumieres') return { debut: 0, fin: 1, lampes: [] };
      if (nom === 'scenes') return { elements: [{ id: 'lecture', nom: 'Lecture' }] };
      if (nom === 'scenes-activer') { await pause(2100); return { ok: true }; }
      if (nom === 'commande-lumiere') {
        commandes.push(ordre);
        pic = Math.max(pic, ++enVol);
        try {
          await pause(2400);
          if (refus) throw Object.assign(new Error('Refus simulé'), { statut: 503 });
          const lampe = lampes.find((l) => identifiantMaison(l.id) === ordre.id);
          assert(lampe, 'Identifiant résolu par la source simulée');
          const { action, valeur } = ordre;
          if (action === 'basculer') lampe.etat = lampe.etat === 'on' ? 'off' : 'on';
          else if (action === 'allumer' || action === 'eteindre') lampe.etat = action === 'allumer' ? 'on' : 'off';
          else if (action === 'couleur') { lampe.teinte = valeur; lampe.etat = 'on'; }
          else if (action === 'blanc') { lampe.kelvin.actuel = valeur; lampe.etat = 'on'; }
          else { lampe[action] = valeur; if (['luminosite', 'teinte'].includes(action)) lampe.etat = 'on'; }
          return { ok: true };
        } finally { enVol--; }
      }
      throw Object.assign(new Error('Source absente en essai'), { statut: 503 });
    },
  },
});
const html = Buffer.from(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Recette Maison</title><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body class="session-ouverte"><main id="ecran"></main></body></html>`);
const apercu = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#585d6e"/><rect x="235" width="160" height="310" fill="#827463"/><circle cx="440" cy="245" r="80" fill="#c6b4a3"/></svg>');
function reponse(corps, type) {
  return { statut: 200, entetes: { 'content-type': type }, corps: Buffer.from(corps) };
}

try {
  assert.equal((await viaMemoire(app.admin, '/admin/api/installer', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...compte, code, confirmationMotDePasse: compte.motDePasse }),
  })).statut, 200);
  if (!avant) {
    assert.equal((await viaMemoire(app.admin, '/admin/api/prive/maison/activite')).statut, 401);
    assert.equal((await viaMemoire(app.publique, '/admin/api/prive/maison/activite')).statut, 404);
  }
  // Les imports de la recette doivent partager la même instance de connexion que Maison.
  const accueil = await viaMemoire(app.publique, '/');
  assert.equal(accueil.statut, 200);
  const version = /\/app\/main\.js\?v=([a-f0-9]+)/.exec(accueil.corps.toString())?.[1];
  assert.ok(version, 'La page du portail fournit la version de ses modules');
  if (captures) await mkdir(captures, { recursive: true });
  await avecChromium(navigateur, join(dossier, 'profil'), async (cdp, sur) => {
    let erreurRoute;
    sur('Fetch.requestPaused', async ({ requestId, request }) => {
      const url = new URL(request.url);
      try {
        if (url.origin !== origine) return await cdp('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
        const chemin = url.pathname;
        compteurs.set(chemin, (compteurs.get(chemin) ?? 0) + 1);
        let resultat;
        if (chemin === '/essai-103') resultat = reponse(html, 'text/html; charset=utf-8');
        else if (chemin === '/admin/api/prive/camera/liste') {
          await pause(900);
          resultat = reponse(JSON.stringify({ cameras: ['chambre', 'bureau'] }), 'application/json');
        } else if (/^\/admin\/api\/prive\/camera\/(chambre|bureau)$/.test(chemin)) {
          await pause(1600);
          resultat = reponse(apercu, 'image/svg+xml');
        } else if (avant && chemin === '/admin/api/prive/activite-tableaux') {
          await pause(800);
          resultat = reponse(JSON.stringify({ groupes: [{ titre: 'Lumières', appareils: [{ nom: 'Veilleuse', libelleEtat: 'Allumée' }] }] }), 'application/json');
        } else {
          if (chemin === '/admin/api/prive/lumieres') await pause(1100);
          if (chemin === '/admin/api/prive/maison/energie') await pause(3000);
          resultat = await viaMemoire(app.admin, url.pathname + url.search, {
            method: request.method, headers: request.headers, body: request.postData,
          });
        }
        const responseHeaders = Object.entries(resultat.entetes).filter(([nom]) => !['transfer-encoding', 'connection', 'content-length'].includes(nom))
          .flatMap(([name, valeurs]) => [valeurs].flat().map((value) => ({ name, value: String(value) })));
        await cdp('Fetch.fulfillRequest', { requestId, responseCode: resultat.statut, responseHeaders, body: resultat.corps.toString('base64') });
      } catch (e) {
        try { await cdp('Fetch.failRequest', { requestId, errorReason: 'Failed' }); }
        catch { return; } // La requête a déjà été annulée par le navigateur.
        erreurRoute ??= e;
      }
    });
    const evaluer = async (expression) => {
      const { result, exceptionDetails } = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      if (erreurRoute) throw erreurRoute;
      return result.value;
    };
    async function attendre(condition, description = condition) {
      const verifier = typeof condition === 'function' ? condition : () => evaluer(condition);
      for (let i = 0; i < 180; i++) {
        if (erreurRoute) throw erreurRoute;
        if (await verifier()) return;
        await pause(25);
      }
      throw new Error('Condition non atteinte : ' + description);
    }
    const dimensions = (width, height) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await dimensions(1920, 1080);
    await cdp('Page.navigate', { url: origine + '/essai-103' });
    await attendre("document.readyState === 'complete'");
    await evaluer(versionner(`(async () => {
      const { api, setCsrf } = await import('/app/connexion.js');
      const connexion = await api('connexion', { method: 'POST', corps: ${JSON.stringify(compte)} });
      if (!connexion.ok) throw Error('Connexion d’essai refusée : ' + connexion.statut);
      setCsrf(connexion.donnees.csrf);
      const { ouvrirMaison } = await import('/app/modules/maison/maison.js');
      const maison = await ouvrirMaison({ onglet: 'Maison' });
      window.recette = {
        maison,
        onglet: (nom) => [...maison.querySelectorAll('[role=tab]')].find((b) => b.textContent === nom),
        chercher: (sel) => [...maison.querySelectorAll(sel)].find((n) => n.checkVisibility({ checkVisibilityCSS: true })),
        bouton(sel, texte) { return [...maison.querySelectorAll(sel)].find((b) => b.textContent.includes(texte) && b.checkVisibility({ checkVisibilityCSS: true })); },
      };
    })()`, version));
    const retours = {};
    async function mesurer(nom, action, visible, rapide = true) {
      const temps = await evaluer(`(async () => {
        const t = performance.now();
        ${action};
        const gestionnaire = Math.round(performance.now() - t);
        do {
          await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
          if (${visible}) return { gestionnaire, rendu: Math.round(performance.now() - t) };
        } while (performance.now() - t < 6500);
        throw Error('Retour visuel absent : ' + ${JSON.stringify(nom)} + ' ' + recette.maison.innerText.slice(0,350));
      })()`);
      retours[nom] = temps;
      if (!avant && rapide) assert(temps.rendu < 800, `${nom} : le retour semble attendre la réponse de la source`);
    }
    const chercher = (sel) => `recette.chercher(${JSON.stringify(sel)})`;
    const bouton = (sel, texte) => `recette.bouton(${JSON.stringify(sel)}, ${JSON.stringify(texte)})`;
    const onglet = (nom) => `recette.onglet(${JSON.stringify(nom)})`;
    const bascule = bouton('.maison-tuile', 'Veilleuse');
    const menu = bascule + ".dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }))";
    await attendre(bascule);
    if (!avant) {
      const lancer = 'document.querySelector(".maison-detail-lampe[open] .maison-detail-suivi button")';
      await evaluer(menu);
      await attendre(lancer);
      await evaluer(lancer + '.click()');
      const historique = 'document.querySelector(".maison-historique[open]")';
      await attendre(historique + '?.querySelector(".maison-activite-ligne")');
      const texte = await evaluer(historique + '.innerText');
      assert.match(texte, /Cet appareil/);
      assert.match(texte, /Mesuré/);
      assert.match(texte, /Heure estimée/);
      assert.match(texte, /Relevé absent/);
      assert.doesNotMatch(texte, /Xbox|Lampadaire/);
      await evaluer(historique + '.querySelector("button").click()');
      await attendre('!' + historique);
      assert.equal(await evaluer('document.activeElement === ' + bascule), true);
      if (mode === 'historique') return console.log('Historique Maison : parcours Chromium réussi.');
    }
    async function simulerAppui(expression, toucher = false) {
      const { x, y } = await evaluer(`(() => {
        const r = (${expression}).getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      })()`);
      if (toucher) await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      else await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x, y });
      await pause(620);
      if (toucher) await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x, y });
    }
    const feuille = 'document.querySelector(".maison-detail-lampe[open]")';
    if (!avant) {
      await simulerAppui(bascule);
      await attendre(feuille);
      assert.equal(commandes.length, 0, 'L’appui long ne bascule pas la lampe');
      const niveau = feuille + '.querySelector("input[aria-label=Luminosité]")';
      assert.equal(await evaluer('getComputedStyle(' + niveau + ').writingMode'), 'vertical-lr');
      await evaluer(`for (const v of [42, 54, 65]) {
        const i = ${niveau};
        i.value = v;
        i.dispatchEvent(new Event('input'));
      }`);
      assert.equal(await evaluer(feuille + '.querySelector("output").textContent'), '65 %');
      assert.equal(commandes.length, 0, 'Le curseur attend la fin des crans');
      const attendreFinCommande = () => attendre(() => enVol === 0, 'réponse de la source fictive');
      await attendre(() => commandes.some(({ action, valeur }) => action === 'luminosite' && valeur === 65), 'luminosité à 65 %');
      assert.deepEqual(commandes.map(({ action, valeur }) => [action, valeur]), [['luminosite', 65]]);
      await attendreFinCommande();
      await evaluer(feuille + '.querySelector("[aria-label=Bleu]").click()');
      await attendre(() => commandes.some(({ action, valeur }) => action === 'couleur' && valeur.h === 224 && valeur.s === 100), 'couleur bleue');
      assert.deepEqual(commandes.at(-1).valeur, { h: 224, s: 100 });
      assert.equal(commandes.at(-1).action, 'couleur');
      await attendreFinCommande();
      await evaluer(`const blanc = ${feuille}.querySelector('[aria-label=Blanc]'); blanc.value = 4300; blanc.dispatchEvent(new Event('input'))`);
      await attendre(() => commandes.some(({ action, valeur }) => action === 'blanc' && valeur === 4300), 'blanc à 4 300 K');
      assert.equal(commandes.at(-1).action, 'blanc');
      assert.equal(commandes.at(-1).valeur, 4300);
      await attendreFinCommande();
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27 });
      // La fermeture rend le focus à la lampe d’origine avant le prochain appui.
      await attendre('!document.querySelector(".maison-detail-lampe")');
      const lampeSimple = bouton('.maison-tuile', 'Lampadaire');
      await evaluer(lampeSimple + '.focus()');
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', windowsVirtualKeyCode: 13 });
      await pause(620);
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', windowsVirtualKeyCode: 13 });
      await attendre(feuille);
      assert.equal(await evaluer(feuille + '.querySelectorAll("input, fieldset").length'), 0);
      assert.equal(commandes.length, 3, 'Les capacités absentes ne déclenchent aucune commande');
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x: 18, y: 178 });
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: 18, y: 178 });
      await attendre('!' + feuille);
    }
    if (!avant) await attendre(bascule + '?.getAttribute("aria-disabled") !== "true"');
    const avantInterrupteur = await evaluer(bascule + '.getAttribute("aria-pressed")');
    await mesurer('Interrupteur', bascule + '.click()', bascule + '?.getAttribute("aria-pressed") !== ' + JSON.stringify(avantInterrupteur));
    await pause(2700);
    await mesurer('Scène native', bouton('.maison-scene-native', 'Lecture') + '.click()',
      'recette.maison.querySelector(".maison-statut").textContent.includes("en cours")');
    await pause(2200);
    const actionOnglet = async (nom, contenu) => mesurer(nom, onglet(nom) + '.click()', onglet(nom) + '?.getAttribute("aria-selected") === "true" && ' + contenu);
    await actionOnglet('Caméras', chercher('.maison-contenu [role=status]'));
    const image = chercher('.maison-camera img[src]');
    await mesurer('Premier aperçu caméra', '', image + '?.complete', false);
    await evaluer(onglet('Maison') + '.click()');
    await mesurer('Retour à l’aperçu caméra', onglet('Caméras') + '.click()', image + '?.complete', !avant);
    if (!avant) {
      await evaluer(`recette.camera = ${chercher('.maison-camera .carte')}; recette.image = recette.camera.querySelector('img'); recette.src = recette.image.src`);
      const nombre = compteurs.get('/admin/api/prive/camera/liste');
      const images = compteurs.get('/admin/api/prive/camera/chambre');
      await evaluer(bouton('.maison-filtres-cameras .maison-pastille', 'Bureau') + '.click()');
      assert.equal(await evaluer("[...recette.maison.querySelectorAll('.maison-camera > .carte')].filter((c) => c.checkVisibility()).length"), 1, 'Le filtre masque les autres caméras');
      await evaluer(bouton('.maison-filtres-cameras .maison-pastille', 'Toutes les caméras') + '.click()');
      await evaluer(`${onglet('Maison')}.click(); recette.lampe = ${bascule};`);
      commandes = [];
      pic = 0;
      await evaluer('recette.lampe.click(); recette.lampe.click(); recette.lampe.click();');
      assert.equal(await evaluer(`${bascule} === recette.lampe`), true, 'La lampe conserve son bouton');
      assert(await evaluer('Boolean(' + chercher('.maison-tuile.envoi') + ')'), 'Une tuile signale l’ordre en cours');
      await pause(2600);
      await attendre('recette.lampe?.getAttribute("aria-disabled") !== "true"');
      assert.equal(commandes.length, 1, 'Trois bascules rapides fusionnent en une commande');
      assert.equal(pic, 1);
      const confirme = await evaluer('recette.lampe.getAttribute("aria-pressed")');
      refus = true;
      await evaluer('recette.lampe.click()');
      await attendre('recette.maison.querySelector(".maison-statut").textContent.includes("échoué")');
      assert.equal(await evaluer('recette.lampe.getAttribute("aria-pressed")'), confirme, 'Retour à l’état confirmé après le refus');
      refus = false;
      await evaluer(onglet('Caméras') + '.click()');
      assert.equal(await evaluer(`${chercher('.maison-camera .carte')} === recette.camera && recette.image.src === recette.src && recette.camera.querySelector('img') === recette.image`), true);
      assert.equal(compteurs.get('/admin/api/prive/camera/liste'), nombre);
      assert.equal(compteurs.get('/admin/api/prive/camera/chambre'), images);
    }
    await actionOnglet('Électricité', chercher('.maison-energie, .maison-contenu [role=status]'));
    const vueEnergie = chercher('.maison-energie');
    // La courbe n’est là qu’une fois les relevés lus : c’est ce graphique qui doit être réutilisé au retour.
    await attendre(chercher('.energie-courbe'));
    await pause(3200); // La lecture des lampes (retardée de 3 s par la recette) redessine la vue une dernière fois.
    await evaluer('recette.energie = ' + vueEnergie);
    const lecturesEnergie = compteurs.get('/admin/api/prive/maison/energie');
    const journal = 'document.querySelector(".maison-journal[open]")';
    await evaluer(onglet('Maison') + '.click()');
    await mesurer('Activité', chercher('.maison-puce[data-puce=activite]') + '.click()', journal + '?.querySelector(".maison-activite-ligne")');
    if (!avant) {
      const filtrer = (nom) => `[...${journal}.querySelectorAll('.maison-pastille')].find((b) => b.textContent === '${nom}').click()`;
      await evaluer(filtrer('Appareils'));
      assert.equal(await evaluer(journal + '.querySelector(".maison-activite-ligne").textContent.includes("Xbox")'), true);
      await evaluer(filtrer('Caméras'));
      assert.equal(await evaluer(journal + '.querySelector(".maison-vide").textContent'), 'Aucun événement dans cette catégorie.');
      await evaluer(filtrer('Tout'));
      await evaluer(journal + '.close()');
      await evaluer(onglet('Caméras') + '.click()');
      await evaluer(chercher('.maison-camera [aria-label^="Chambre"]') + '.click()');
      await attendre('document.querySelector(".camera-direct[open]")');
      await attendre(`fetch('/admin/api/prive/maison/activite').then((r) => r.json())
        .then(({ evenements }) => evenements[0].texte === 'Caméra Chambre : direct ouvert')`);
      await evaluer('document.querySelector(".camera-direct[open]").close()');
      await attendre('!document.querySelector(".camera-direct[open]")');
    }
    if (!avant) {
      await evaluer(onglet('Électricité') + '.click()');
      assert.equal(await evaluer(vueEnergie + ' === recette.energie'), true, 'Le graphique est réutilisé');
      assert.equal(compteurs.get('/admin/api/prive/maison/energie'), lecturesEnergie, 'Aucune demande d’énergie au retour');
    }
    await actionOnglet('Maison', bascule);
    console.log(JSON.stringify(retours));
    if (captures) for (const [w, h] of [[1920, 1080], [1080, 1920]]) {
      await dimensions(w, h);
      for (const theme of ['clair', 'sombre']) {
        await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
        for (const [nom, sel] of [['Maison', '.maison-tuile'], ['Caméras', '.maison-camera img[src]'], ['Électricité', '.maison-energie']]) {
          await evaluer(onglet(nom) + '.click()');
          await attendre(chercher(sel));
          await pause(100);
          assert.equal(await evaluer('(() => { const c = recette.maison.querySelector(".maison-contenu"); return c.scrollWidth <= c.clientWidth + 1; })()'), true,
            `Débordement en ${w}×${h} ${theme}, ${nom}`);
          if (!avant) {
            const { capsule, trait, ouvert } = await evaluer(`(() => {
              const t = recette.maison.querySelector('.trait-accueil');
              const o = recette.maison.querySelector('.maison-onglets');
              return { capsule: o.getBoundingClientRect().bottom, trait: t.getBoundingClientRect().top, ouvert: t.matches(':popover-open') };
            })()`);
            assert(trait > capsule, `La capsule reste au-dessus du trait d’accueil (${w}×${h} ${theme} ${nom}: ${capsule}, ${trait}, ${ouvert})`);
          }
          if (!avant && nom === 'Caméras') assert(await evaluer(`(() => {
            const t = Array.from(recette.maison.querySelectorAll('.maison-camera .carte'), (c) => c.getBoundingClientRect());
            return t.length === 2 && Math.abs(t[0].top - t[1].top) < 2 && t.every((r) => Math.abs(r.width / r.height - 16 / 9) < .02);
          })()`), 'Deux tuiles 16:9 alignées en haut');
          const { data } = await cdp('Page.captureScreenshot', { format: 'png', fromSurface: true });
          await writeFile(join(captures, `${w}x${h}-${theme}-${nom}.png`), Buffer.from(data, 'base64'));
        }
        if (!avant) {
          await evaluer(onglet('Maison') + '.click()');
          await evaluer(bascule + ".dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }))");
          await attendre(feuille);
          const { data } = await cdp('Page.captureScreenshot', { format: 'png', fromSurface: true });
          await writeFile(join(captures, `${w}x${h}-${theme}-Lampe.png`), Buffer.from(data, 'base64'));
          await evaluer(feuille + '.querySelector(".maison-detail-fermer").click()');
          await attendre('!' + feuille);
        }
      }
    }
    if (!avant) {
      await evaluer(versionner(`(async () => {
        recette.maison.close();
        await new Promise((r) => setTimeout(r, 0));
        const { fabriquerWidget } = await import('/app/widgets.js');
        const { installerMenuContextuel } = await import('/app/menu-contextuel.js');
        installerMenuContextuel({ autorise: () => true, options: () => [{ texte: 'Action du portail', action() {} }] });
        const widget = fabriquerWidget({ type: 'prive-lumieres', label: 'Lumières', config: {} }, { w: 4, h: 2 });
        widget.classList.add('element');
        widget.dataset.type = 'widget';
        widget.style.cssText = 'position:fixed;left:32px;top:120px;width:470px;height:190px';
        document.body.append(widget);
      })()`, version));
      const widget = 'document.querySelector(".lumieres-grille .lumiere")';
      await attendre(widget);
      const nombre = commandes.length;
      await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
      const cible = await evaluer(`(() => {
        const b = ${widget}, r = b.getBoundingClientRect();
        return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })()`);
      assert(cible, 'La tuile du widget est visible et reçoit le toucher');
      await simulerAppui(widget, true);
      await attendre(feuille);
      assert.equal(await evaluer('document.querySelector(".menu-contextuel").hidden'), true);
      assert.equal(commandes.length, nombre);
      await evaluer('document.body.classList.remove("session-ouverte")');
      await attendre('!' + feuille);
    }
  }, 10_000);
} finally {
  await app.supervision.arreter();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
