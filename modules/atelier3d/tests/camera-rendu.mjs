import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { exigerNavigateur } from '../../../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Caméra de l’Atelier', { playwright: true });

// Part des pixels clairs d'une capture PNG (RGBA ou RGB 8 bits, sans entrelacement) : détecte un fond blanc (#510).
function partPixelsClairs(png) {
  let i = 8, largeur, hauteur, canaux;
  const donnees = [];
  while (i < png.length) {
    const longueur = png.readUInt32BE(i), type = png.toString('latin1', i + 4, i + 8), bloc = png.subarray(i + 8, i + 8 + longueur);
    if (type === 'IHDR') {
      largeur = bloc.readUInt32BE(0); hauteur = bloc.readUInt32BE(4);
      assert.equal(bloc[8], 8); assert.equal(bloc[12], 0);
      canaux = { 2: 3, 6: 4 }[bloc[9]];
      assert.ok(canaux, 'Format PNG inattendu');
    } else if (type === 'IDAT') donnees.push(bloc);
    i += 12 + longueur;
  }
  const brut = inflateSync(Buffer.concat(donnees)), ligne = largeur * canaux, image = Buffer.alloc(ligne * hauteur);
  for (let y = 0; y < hauteur; y++) {
    const filtre = brut[y * (ligne + 1)];
    for (let x = 0; x < ligne; x++) {
      const v = brut[y * (ligne + 1) + 1 + x], a = x >= canaux ? image[y * ligne + x - canaux] : 0;
      const b = y ? image[(y - 1) * ligne + x] : 0, c = y && x >= canaux ? image[(y - 1) * ligne + x - canaux] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const prediction = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filtre];
      image[y * ligne + x] = (v + prediction) & 255;
    }
  }
  let clairs = 0;
  for (let j = 0; j < image.length; j += canaux) if (Math.min(image[j], image[j + 1], image[j + 2]) > 200) clairs++;
  return clairs / (largeur * hauteur);
}

const { chromium, webkit } = PLAYWRIGHT;
const maison = process.argv.includes('--maison');
const desactive = process.argv.includes('--sans-atelier');
const omis = process.argv.includes('--atelier-omis');
const sansAtelier = desactive || omis;
// Direct de la chambre (#510) : vidéo fictive centrée en contain, barre de contrôles visible, Échap et retour du focus.
async function directChambre(page, tactile) {
  const tuile = page.getByRole('button', { name: 'Chambre : ouvrir le direct' });
  if (tactile) await tuile.tap(); else await tuile.click();
  const dialogue = page.locator('.camera-direct[open]');
  await dialogue.waitFor();
  // Sans flux réel, le lecteur se replie sur l'image fixe ; la vidéo fictive arrive ensuite, comme un flux qui reprend.
  await dialogue.locator('.camera-direct-fixe:not([hidden])').waitFor();
  await page.evaluate(() => {
    const toile = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
    const pinceau = toile.getContext('2d');
    setInterval(() => { pinceau.fillStyle = '#6d5a49'; pinceau.fillRect(0, 0, 640, 360); }, 100);
    const video = document.querySelector('.camera-direct-video');
    video.srcObject = toile.captureStream(10);
    void video.play();
  });
  await dialogue.locator('.camera-direct-video:not([hidden])').waitFor();
  const fermer = dialogue.getByRole('button', { name: 'Fermer le direct' });
  for (const nom of ['Fermer le direct', 'Plein écran', 'Activer le son']) {
    const b = await dialogue.getByRole('button', { name: nom }).boundingBox();
    assert.ok(b, nom + ' absent');
    const vue = page.viewportSize();
    assert.ok(b.width >= 43.5 && b.height >= 43.5, nom + ' : cible trop petite');
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= vue.width && b.y + b.height <= vue.height, nom + ' hors écran');
  }
  const cadrage = await dialogue.evaluate(d => {
    const v = d.querySelector('.camera-direct-video'), s = d.querySelector('.camera-direct-scene');
    const rv = v.getBoundingClientRect(), rs = s.getBoundingClientRect(), rd = d.getBoundingClientRect();
    return { contain: getComputedStyle(v).objectFit, fond: getComputedStyle(v).backgroundColor,
      ecartX: Math.abs(rv.left + rv.width / 2 - (rs.left + rs.width / 2)), ecartY: Math.abs(rv.top + rv.height / 2 - (rs.top + rs.height / 2)),
      remplitScene: Math.abs(rv.width - rs.width) < 1 && Math.abs(rv.height - rs.height) < 1,
      plein: d.classList.contains('fenetre-plein-ecran'), sceneBas: rd.bottom - rs.bottom, sceneHaut: rs.top - rd.top };
  });
  assert.equal(cadrage.contain, 'contain');
  assert.equal(cadrage.fond, 'rgb(0, 0, 0)');
  assert.ok(cadrage.remplitScene && cadrage.ecartX < 1 && cadrage.ecartY < 1, 'Vidéo mal cadrée : ' + JSON.stringify(cadrage));
  if (cadrage.plein) assert.ok(cadrage.sceneBas < 1 && cadrage.sceneHaut < 1, 'Scène plus petite que l’écran : ' + JSON.stringify(cadrage));
  await fermer.focus();
  await page.keyboard.press('Escape');
  await dialogue.waitFor({ state: 'detached' });
  assert.equal(await tuile.evaluate(n => n === document.activeElement), true);
  // Fermeture au toucher ou au clic par le bouton de la barre.
  if (tactile) await tuile.tap(); else await tuile.click();
  await page.locator('.camera-direct[open]').waitFor();
  const bouton = page.locator('.camera-direct[open]').getByRole('button', { name: 'Fermer le direct' });
  if (tactile) await bouton.tap(); else await bouton.click();
  await page.locator('.camera-direct').waitFor({ state: 'detached' });
  assert.equal(await tuile.evaluate(n => n === document.activeElement), true);
}

const navigateur = await (process.env.MOTEUR === 'webkit' ? webkit : chromium).launch();
const dossierDonnees = await mkdtemp(join(tmpdir(), 'atelier3d-camera-'));
const racineModules = omis ? join(dossierDonnees, 'modules') : undefined;
if (omis) {
  await mkdir(racineModules);
  await cp(new URL('../../maison/', import.meta.url), join(racineModules, 'maison'), { recursive: true });
}
const app = creerApplication({ dossierDonnees, modulesActifs: [...(omis ? [] : ['atelier3d']), ...(maison ? ['maison'] : [])], role: 'tout',
  racineModules, env: { DEV: '1', ...(desactive && { MODULES_DESACTIVES: 'atelier3d' }) }, journal() {} });
const session = app.auth.creerSession();
try {
  await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const accueil = await fetch(origine + '/', { headers: { cookie } });
  const politique = accueil.headers.get('Content-Security-Policy');
  const versionWeb = (await accueil.text()).match(/\/app\/main\.js(\?v=[^"]+)/)[1];
  const csrf = app.auth.session({ headers: { cookie } }).csrf;
  const tailles = maison ? [[402, 874], [744, 1133], [1024, 768], [1280, 800]] : [[402, 874], [820, 1180], [1920, 1080]];
  for (const [width, height] of tailles) {
    for (const colorScheme of ['light', 'dark']) {
      const tactile = width <= 1024;
      const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, hasTouch: tactile });
      try {
        await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine }]);
        await contexte.addInitScript(() => {
          // Délai borné du direct (#875) raccourci dans la page qui porte le lecteur.
          if (location.pathname === '/recette-camera') {
            const minuterie = window.setTimeout.bind(window);
            window.setTimeout = (action, delai, ...args) => minuterie(action, delai === 25_000 ? 4_000 : delai, ...args);
            return;
          }
          if (!location.pathname.endsWith('/camera/visionneuse')) return;
          // Lecteur vidéo non chargé (réseau coupé, réponse 503) : le document ne reçoit pas de SDK (#692).
          if (sessionStorage.getItem('camera-sdk-absent')) return sessionStorage.removeItem('camera-sdk-absent');
          // Vidéo fictive en 4:3 : un cadre 16:9 fait apparaître des bandes latérales, qui doivent rester sombres.
          const toile = Object.assign(document.createElement('canvas'), { width: 640, height: 480 });
          const pinceau = toile.getContext('2d');
          const evenements = new Map();
          let piste, rafraichissement;
          const client = {
            remoteUsers: [],
            on: (nom, action) => evenements.set(nom, action),
            removeAllListeners: () => evenements.clear(),
            setEncryptionConfig() {},
            async join(_appid, canal) {
              if (canal === 'sans-piste') return;
              piste = toile.captureStream(10).getVideoTracks()[0];
              rafraichissement = setInterval(() => {
                pinceau.fillStyle = '#2f7a55';
                pinceau.fillRect(0, 0, 640, 480);
              }, 100);
              this.remoteUsers = [{ uid: 13, hasVideo: true, videoTrack: { getMediaStreamTrack: () => piste } }];
            },
            async leave() {
              clearInterval(rafraichissement);
              piste?.stop();
              const sorties = Number(sessionStorage.getItem('camera-clients-quittes'));
              sessionStorage.setItem('camera-clients-quittes', String(sorties + 1));
            },
            async subscribe() {},
          };
          const minuterie = window.setTimeout.bind(window);
          window.setTimeout = (action, delai, ...args) => minuterie(action, delai === 20_000 ? 2_000 : delai, ...args);
          globalThis.expirerSourceFictive = () => evenements.get('token-privilege-did-expire')();
          // Coupure réseau en plein direct (#186), telle qu’Agora la signale.
          globalThis.couperSourceFictive = () => evenements.get('connection-state-change')('DISCONNECTED', 'CONNECTED');
          globalThis.AgoraRTC = { setLogLevel() {}, disableLogUpload() {}, createClient: () => client };
        });
        const page = await contexte.newPage();
        page.setDefaultTimeout(7500);
        const sorties = [];
        const cheminsAtelier = [];
        page.on('request', r => {
          const chemin = new URL(r.url()).pathname;
          if (chemin.includes('/atelier3d/')) cheminsAtelier.push(chemin);
        });
        await page.route('**/*', route => {
          const url = new URL(route.request().url());
          if (url.origin === origine) return route.continue();
          sorties.push(url.hostname || url.protocol);
          return route.abort();
        });
        await page.route('**/recette-camera', route => route.fulfill({
          contentType: 'text/html', headers: { 'Content-Security-Policy': politique },
          body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
            '<link rel="icon" href="/assets/icons/portail.png">' +
            '<link rel="stylesheet" href="/app/jetons.css' + versionWeb + '"><link rel="stylesheet" href="/app/style.css' + versionWeb + '">' +
            '<body class="session-ouverte' + (colorScheme === 'dark' ? ' sombre' : '') + '"><main id="pages" tabindex="-1">' +
            '<button id="ouvrir" type="button">Ouvrir</button></main>',
        }));
        const appels = [];
        const echecs = [];
        // Caméra muette : la visionneuse ne se signale jamais, seul le délai borné peut conclure (#875).
        let muette = false;
        await page.route('**/camera-agora-lecteur.js*', route => muette ? route.abort() : route.continue());
        const lecteurs = new Set();
        let proprietaire = null;
        let ouvertureSansPiste = maison;
        // Réponses d’échec rendues, dans l’ordre, aux prochaines demandes de session (#692).
        const refus = [];
        const id = 'a'.repeat(32);
        const entrees = [];
        // La liste arrive après la visionneuse de l'imprimante : l'ordre affiché ne doit pas en dépendre (#510).
        await page.route('**/admin/api/prive/camera/liste', async route => {
          if (maison && !sansAtelier) await new Promise(ok => setTimeout(ok, 1200));
          return route.fulfill({ json: { cameras: ['chambre', 'bureau'] } });
        });
        await page.route(/\/admin\/api\/prive\/camera\/(?:chambre|bureau)\/(?:flux|direct|hls\/.*)$/, route => route.fulfill({ status: 503, body: '' }));
        // Sans sa feuille de style, l'iframe ne doit pas laisser voir de fond blanc (#510).
        const sansStyleIframe = width === 744 || width === 1280;
        if (sansStyleIframe) await page.route('**/camera-agora.css*', route => route.abort());
        await page.route(/\/admin\/api\/prive\/camera\/(?:chambre|bureau)$/, route => route.fulfill({
          contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"/>',
        }));
        await page.route(origine + '/admin/api/prive/atelier3d/**', async route => {
          const requete = route.request();
          const action = new URL(requete.url()).pathname.split('/atelier3d/')[1];
          if (action === 'camera/visionneuse') {
            const reponse = await route.fetch();
            let body = await reponse.text();
            // Le récepteur réel utilise le SDK fictif posé au démarrage de ce document.
            body = body.replace(/<script defer src="[^"]+"\s+integrity="[^"]+"><\/script>/, '');
            return route.fulfill({ response: reponse, body });
          }
          if (action === 'etat') return route.fulfill({ json: {
            etat: 'disponible', commandes_actives: false, camera_disponible: true,
            imprimante: id, imprimantes: [{ id, nom: 'Kobra S1 fictive' }],
            machine: {}, ace: { boitiers: [] }, version: '0.2.31',
          } });
          if (action === 'camera/echec') {
            assert.equal(requete.headers()['x-csrf'], csrf);
            const corps = requete.postDataJSON();
            assert.deepEqual(Object.keys(corps).sort(), ['lecteur', 'raison']);
            assert.match(corps.lecteur, /^[a-f0-9]{32}$/);
            echecs.push(corps.raison);
            return route.fulfill({ json: { etat: 'notee' } });
          }
          if (action === 'commandes/journal') return route.fulfill({ json: { actives: false, journal: entrees } });
          if (action === 'camera/ouvrir' || action === 'camera/fermer') {
            assert.equal(requete.method(), 'POST');
            assert.equal(requete.headers()['x-csrf'], csrf);
            const corps = requete.postDataJSON();
            assert.match(corps.lecteur, /^[a-f0-9]{32}$/);
            if (action === 'camera/ouvrir') {
              assert.deepEqual(corps, { imprimante: id, lecteur: corps.lecteur });
              assert.equal(proprietaire, null, 'Deux ouvertures simultanées');
              assert.ok(!lecteurs.has(corps.lecteur), 'Identifiant de tentative réutilisé');
              lecteurs.add(corps.lecteur);
              if (refus.length) {
                const etat = refus.shift();
                appels.push('refus');
                return etat === 503 ? route.fulfill({ status: 503, json: { ok: false } })
                  : route.fulfill({ json: typeof etat === 'object' ? etat : { etat } });
              }
              proprietaire = corps.lecteur;
              const channel = ouvertureSansPiste ? 'sans-piste' : 'fictif';
              ouvertureSansPiste = false;
              appels.push('obtenir');
              entrees.push({ action: 'ouvrir-camera', resultat: 'acceptee', date: Date.now() });
              return route.fulfill({ json: { etat: 'ouverte', session: {
                appid: 'a'.repeat(32), channel, rtc_token: 'fictif', client_uid: 12, printer_uid: 13,
                encryption_mode: 'aes-128-gcm2', encryption_key: 'fictive', encryption_kdf_salt: 'AAAA', duree_s: 30,
              } } });
            }
            assert.deepEqual(corps, { lecteur: corps.lecteur });
            // Une tentative refusée libère son identifiant sans toucher à la session d’un autre lecteur.
            if (corps.lecteur !== proprietaire) {
              assert.equal(proprietaire, null);
              appels.push('liberer-sans-session');
              return route.fulfill({ json: { etat: 'fermee' } });
            }
            if (maison) await new Promise(ok => setTimeout(ok, 250));
            proprietaire = null;
            appels.push('liberer');
            entrees.push({ action: 'fermer-camera', resultat: 'acceptee', date: Date.now() });
            return route.fulfill({ json: { etat: 'fermee' } });
          }
          if (action === 'camera/diagnostic') return route.fulfill({ json: { etat: 'fermee', diagnostic: [
            { id: 'demande', etat: 'ok' }, { id: 'session', etat: 'ok' }, { id: 'acquittee', etat: 'ok' },
            { id: 'initialisee', etat: 'ok' }, { id: 'canal_rejoint', etat: 'attente' }, { id: 'envoi_demarre', etat: 'attente' },
            { id: 'initialisation_echouee', etat: 'echec' }] } });
          return route.fulfill({ json: {} });
        });
        await page.goto(origine + '/recette-camera');
        await page.evaluate(async ({ csrf, versionWeb, maison }) => {
          const { setCsrf } = await import('/app/connexion.js' + versionWeb);
          setCsrf(csrf);
          const source = document.querySelector('#ouvrir');
          if (maison) {
            const { definirModules } = await import('/app/modules-apps.js' + versionWeb);
            const disposition = await (await fetch('/admin/api/disposition')).json();
            definirModules(disposition.modulesActifs);
            const { ouvrirMaison } = await import('/app/modules/maison/maison.js' + versionWeb);
            source.addEventListener('click', () => ouvrirMaison({ source, onglet: 'Caméras' }));
          } else {
            const { ouvrirApp } = await import('/app/modules/atelier3d/atelier3d.js' + versionWeb);
            source.addEventListener('click', () => ouvrirApp({ source, autorise: () => true }));
          }
        }, { csrf, versionWeb, maison });
        await page.getByRole('button', { name: 'Ouvrir', exact: true }).click();
        const ouvrir = page.getByRole('button', { name: maison ? 'Imprimante 3D : ouvrir le direct' : 'Afficher la caméra' });
        if (maison) {
          const chambre = page.getByRole('button', { name: 'Chambre : ouvrir le direct' });
          await chambre.waitFor();
          if (!sansAtelier) await ouvrir.waitFor();
          else assert.equal(await ouvrir.count(), 0);
          const grille = page.locator('.maison-camera');
          const tuiles = await grille.locator(':scope > .carte').evaluateAll(cartes => cartes.map(carte =>
            ({ nom: carte.querySelector('h3').textContent, y: carte.getBoundingClientRect().top })));
          assert.deepEqual(tuiles.map(t => t.nom), sansAtelier ? ['Chambre', 'Bureau'] : ['Chambre', 'Imprimante 3D', 'Bureau']);
          // Filtres dans l'ordre des tuiles, quel que soit l'ordre d'arrivée des réponses.
          assert.deepEqual(await page.locator('.maison-filtres-cameras button').allTextContents(),
            ['Toutes les caméras', ...tuiles.map(t => t.nom)]);
          // L'aperçu flouté de la chambre reste visible ; aucune tuile n'est une case claire vide.
          await page.locator('.maison-camera img.camera-apercu[src]').first().waitFor();
          const rendu = await grille.evaluate(n => {
            const opacite = (e) => { let o = 1; for (; e && e !== n; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o; };
            const clarte = (couleur) => {
              const [r, g, b, a = 1] = couleur.match(/[\d.]+/g).map(Number);
              return a < .5 ? 1 : (r + g + b) / 765;
            };
            return [...n.querySelectorAll(':scope > .carte')].map(carte => ({
              opacite: carte.querySelector('img') ? opacite(carte.querySelector('img')) : null,
              fond: clarte(getComputedStyle(carte.querySelector('.camera-cadre')).backgroundColor),
            }));
          });
          for (const { opacite, fond } of rendu) {
            if (opacite !== null) assert.ok(opacite > .9, 'Aperçu presque invisible : ' + opacite);
            assert.ok(fond < .3, 'Cadre de caméra clair ou transparent : ' + fond);
          }
          // La disposition (une rangée ou une grille) dépend de la place : le contrôle d'occupation ci-dessous la vérifie (#510).
          if (width >= 744) {
            assert.ok(await grille.evaluate(n => {
              const contenu = n.closest('.maison-contenu');
              return contenu.scrollHeight <= contenu.clientHeight + 1;
            }));
            // Pas de grande zone vide : les tuiles occupent toute la largeur ou toute la hauteur disponible.
            const occupation = await grille.evaluate(n => {
              const r = n.getBoundingClientRect(), cartes = [...n.children].map(c => c.getBoundingClientRect());
              const contenu = n.closest('.maison-contenu'), c = contenu.getBoundingClientRect();
              const disponible = c.bottom - parseFloat(getComputedStyle(contenu).paddingBottom) - r.top;
              return { largeur: (Math.max(...cartes.map(t => t.right)) - Math.min(...cartes.map(t => t.left))) / r.width,
                hauteur: (Math.max(...cartes.map(t => t.bottom)) - r.top) / disponible };
            });
            assert.ok(occupation.largeur > .97 || occupation.hauteur > .9, 'Grille sous-occupée : ' + JSON.stringify(occupation));
          }
          await directChambre(page, tactile);
          assert.deepEqual(appels, []);
          if (sansAtelier) {
            assert.deepEqual(sorties, []);
            assert.deepEqual(cheminsAtelier, []);
            console.log(width + ' × ' + height + ' ' + colorScheme + ' · Atelier absent ou désactivé · OK');
            continue;
          }
          await page.getByText('Caméra disponible', { exact: true }).waitFor();
        }
        assert.equal(await page.locator('iframe').count(), 0);
        if (maison) muette = true;
        if (maison && tactile) await ouvrir.tap();
        else await ouvrir.click();
        // Dans Maison, la caméra s’ouvre en fenêtre ; dans le résumé de l’Atelier, dans sa tuile (même lecteur, mêmes protections).
        const boite = maison ? page.getByRole('dialog', { name: 'Caméra de la Kobra S1' })
          : page.locator('.atelier3d-tuile-camera').getByRole('group', { name: 'Caméra de la Kobra S1' });
        async function verifierPremiereImage() {
          await boite.getByText('Caméra en direct', { exact: true }).waitFor();
          const video = boite.frameLocator('iframe').locator('video:not([hidden])');
          assert.ok(await video.evaluate(v => v.readyState >= v.HAVE_CURRENT_DATA && v.videoWidth > 0 && v.videoHeight > 0));
        }
        if (maison) {
          const reprendre = boite.getByRole('button', { name: 'Réessayer' });
          const reprendreDirect = () => tactile ? reprendre.tap() : reprendre.click();
          // #875 : même lecteur plein écran que la chambre, sans commande de son ; un seul type de fenêtre.
          assert.equal(await boite.evaluate(n => n.matches('dialog.camera-direct')), true);
          assert.equal(await page.locator('dialog.atelier3d-camera').count(), 0);
          assert.equal(await boite.getByRole('button', { name: 'Activer le son' }).count(), 0);
          await boite.getByRole('button', { name: 'Plein écran' }).waitFor();
          // Délai borné : « Caméra injoignable » et une reprise, au lieu de rester sur « Connexion… ».
          await boite.getByText('Caméra injoignable.', { exact: true }).waitFor();
          await reprendre.waitFor();
          for (let i = 0; !echecs.length && i < 40; i++) await page.waitForTimeout(50);
          assert.deepEqual(echecs, ['injoignable']);
          assert.deepEqual(appels, []);
          muette = false;
          await page.evaluate(() => sessionStorage.setItem('camera-sdk-absent', '1'));
          refus.push('occupee', 503);
          await reprendreDirect();
          // #692 : chaque échec a son message et sa reprise ; aucune session n’est demandée sans lecteur vidéo.
          await boite.getByText('Lecteur vidéo non chargé. Réessayez dans un instant.', { exact: true }).waitFor();
          assert.deepEqual(appels, []);
          await reprendreDirect();
          await boite.getByText('Une caméra est déjà ouverte ou vient de se fermer.', { exact: true }).waitFor();
          await reprendreDirect();
          await boite.getByText('Impossible d’ouvrir la session vidéo.', { exact: true }).waitFor();
          // La libération part après l’affichage du message (la fixture la retarde de 250 ms).
          for (let i = 0; appels.length < 4 && i < 40; i++) await page.waitForTimeout(50);
          assert.deepEqual(appels, ['refus', 'liberer-sans-session', 'refus', 'liberer-sans-session']);
          assert.equal(proprietaire, null);
          assert.equal(await boite.getByText('Caméra en direct', { exact: true }).count(), 0);
          appels.length = 0;
          await reprendreDirect();
          // Étapes de démarrage relevées côté imprimante, rendues en texte seul ; elles remplacent le constat générique
          // (« aucune image reçue ») par une explication simple (#892).
          const etapes = boite.getByRole('list', { name: 'Étapes de démarrage de la caméra' });
          await etapes.getByText('Vidéo initialisée par l’imprimante : fait', { exact: true }).waitFor();
          await etapes.getByText('Canal vidéo rejoint : non reçu', { exact: true }).waitFor();
          await etapes.getByText('L’imprimante n’a pas pu préparer la vidéo : échec', { exact: true }).waitFor();
          await boite.getByText('L’imprimante n’a pas pu démarrer sa caméra. Réessayez ; si cela continue, redémarrez l’imprimante.',
            { exact: true }).waitFor();
          assert.equal(await boite.getByText('Connectée, mais aucune image reçue.', { exact: true }).count(), 0);
          assert.equal(await etapes.evaluate(n => n.scrollWidth <= n.clientWidth), true);
          assert.equal(await boite.locator('iframe').count(), 0);
          assert.equal(await boite.getByText('Caméra en direct', { exact: true }).count(), 0);
          await reprendre.focus();
          await page.keyboard.press('Enter');
          await verifierPremiereImage();
          assert.deepEqual(appels, ['obtenir', 'liberer', 'obtenir']);
          await boite.frameLocator('iframe').locator('video').evaluate(() => {
            setTimeout(() => void globalThis.expirerSourceFictive(), 0);
          });
          await boite.getByText('Session vidéo expirée.', { exact: true }).waitFor();
          assert.equal(await boite.locator('iframe').count(), 0);
          if (tactile) await reprendre.tap(); else await reprendre.click();
          // Coupure du flux en plein direct (#186) : état explicite, session libérée, puis reprise par une session neuve.
          await verifierPremiereImage();
          await boite.frameLocator('iframe').locator('video').evaluate(() => {
            setTimeout(() => void globalThis.couperSourceFictive(), 0);
          });
          await boite.getByText('Vidéo interrompue.', { exact: true }).waitFor();
          assert.equal(await boite.locator('iframe').count(), 0);
          await page.waitForFunction(() => Number(sessionStorage.getItem('camera-clients-quittes')) === 3);
          if (tactile) await reprendre.tap(); else await reprendre.click();
        }
        await verifierPremiereImage();
        assert.equal(await boite.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        // Aucune zone blanche dans le cadre de la vidéo, en clair comme en sombre, même sans la feuille de l'iframe.
        await page.waitForTimeout(400);
        const clairs = partPixelsClairs(await boite.locator('iframe').screenshot());
        assert.ok(clairs < .005, 'Zone claire dans le cadre vidéo : ' + clairs.toFixed(3));
        const fermeture = page.waitForResponse(r => r.url().endsWith('/camera/fermer'));
        await boite.getByRole('button', { name: maison ? 'Fermer le direct' : 'Fermer', exact: true }).click();
        await fermeture;
        await boite.waitFor({ state: 'hidden' });
        assert.equal(await page.locator('iframe').count(), 0);
        assert.equal(await ouvrir.evaluate(n => n === document.activeElement), true);
        if (!maison) {
          // Le journal des commandes est rangé dans Réglages › Avancé.
          await page.getByRole('button', { name: 'Réglages', exact: true }).click();
          await page.locator('details.atelier3d-avance > summary').click();
          await page.getByText('Journal des commandes', { exact: true }).click();
          await page.getByText('Arrêt caméra · Reçue par Anycubic', { exact: true }).waitFor();
          await page.getByRole('button', { name: 'Maintenant', exact: true }).click();
        }
        assert.equal(proprietaire, null);
        assert.equal(await page.evaluate(() => Number(sessionStorage.getItem('camera-clients-quittes'))), maison ? 4 : 1);
        assert.deepEqual(appels, maison ? ['obtenir', 'liberer', 'obtenir', 'liberer', 'obtenir', 'liberer', 'obtenir', 'liberer']
          : ['obtenir', 'liberer']);
        if (maison) {
          // Flux Kinesis : message explicite, aucune reprise proposée, diagnostic sans valeur du Cloud.
          refus.push({ etat: 'indisponible', echec: { raison: 'transport_non_pris_en_charge', diagnostic: [
            { id: 'demande', etat: 'ok' }, { id: 'session', etat: 'echec' }] } });
          if (tactile) await ouvrir.tap(); else await ouvrir.click();
          await boite.getByText('Cette caméra envoie son image par un flux de type Kinesis, que l’Atelier ne sait pas lire.',
            { exact: true }).waitFor();
          assert.equal(await boite.getByRole('button', { name: 'Réessayer' }).isHidden(), true);
          await boite.getByText('Accès vidéo reçus : échec', { exact: true }).waitFor();
          assert.equal(await boite.evaluate(n => n.scrollWidth <= n.clientWidth), true);
          await boite.getByRole('button', { name: maison ? 'Fermer le direct' : 'Fermer', exact: true }).click();
          await boite.waitFor({ state: 'hidden' });
          await directChambre(page, tactile);
        }
        assert.deepEqual(sorties, []);
        console.log(width + ' × ' + height + ' ' + colorScheme + (sansStyleIframe ? ' · iframe sans feuille' : '') + ' · OK');
      } finally { await contexte.close(); }
    }
  }
} finally {
  await navigateur.close();
  await app.arreterModules();
  await new Promise(ok => { app.admin.close(ok); app.admin.closeAllConnections(); });
  await rm(dossierDonnees, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
