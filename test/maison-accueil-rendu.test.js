// Écran Maison dans un vrai Chromium : résumé, scènes, pièces en tuiles et télécommandes ; un seul écran sur iPad
// et bureau, défilement permis sur téléphone. Données fictives.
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

test('Maison s’ouvre sur ses tuiles, sur un écran', { skip: !chromium }, async (t) => {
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

  const touche = async (key, code) => {
    for (const type of ['keyDown', 'keyUp']) await appeler('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code });
  };
  for (const [width, height] of [[320, 844], [390, 844], [820, 1180], [1180, 820], [1440, 900]]) {
    for (const sombre of [false, true]) {
      const ou = `${width}×${height} ${sombre ? 'sombre' : 'clair'}`;
      await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await appeler('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: sombre ? 'dark' : 'light' }] });
      await appeler('Page.navigate', { url: origine + '/' });
      await attendre("document.readyState === 'complete' && document.body?.classList.contains('pret') && document.body.classList.contains('session-ouverte')", 'portail prêt ' + ou);
      await evaluer("import('/app/modules/maison/maison.js').then((m) => m.ouvrirMaison()).then(() => true)");
      await attendre("document.querySelectorAll('.maison-piece .maison-tuile').length === 8 && !document.querySelector('.maison-puce small')?.textContent.includes('Chargement')", 'tuiles ' + ou);
      await attendre("document.querySelector('[data-puce=\"activite\"] small').textContent === '3 aujourd’hui'", 'activité ' + ou);
      await attendre("document.querySelector('.maison-fenetre').getAnimations().every((a) => a.playState !== 'running')", 'fenêtre stabilisée ' + ou);
      const m = await evaluer(`(() => {
        const panneau = document.querySelector('.maison-panneau-maison');
        const contenu = document.querySelector('.maison-contenu');
        const boite = contenu.getBoundingClientRect();
        const deborde = [...panneau.querySelectorAll('*')].filter((n) => !n.closest('.maison-scenes')).filter((n) => {
          const r = n.getBoundingClientRect();
          return r.width > 0 && (r.right > boite.right + 1 || r.left < boite.left - 1);
        }).map((n) => n.className).slice(0, 4);
        const cibles = [...panneau.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => b.offsetHeight);
        return {
          onglets: [...document.querySelectorAll('.maison-onglets [role=tab]')].map((b) => b.textContent),
          pieces: [...panneau.querySelectorAll('.maison-piece h2')].map((h) => h.textContent),
          coupes: [...panneau.querySelectorAll('.maison-piece h2 span, .maison-tuile strong')].filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent),
          etats: Object.fromEntries([...panneau.querySelectorAll('.maison-tuile')].map((b) => [b.querySelector('strong').textContent, b.querySelector('small').textContent])),
          injoignables: document.querySelector('[data-puce="injoignables"] small').textContent,
          deborde, cible: Math.min(...cibles), defilement: contenu.scrollHeight - contenu.clientHeight,
          ecritures: window.__lectures.filter(([methode]) => methode !== 'GET'),
        };
      })()`);
      assert.deepEqual(m.onglets, ['Maison', 'Caméras', 'Électricité'], ou);
      assert.deepEqual(m.pieces, ['Bureau', 'Chambre', 'Cuisine', 'Salon', 'Télé'], ou);
      assert.deepEqual(m.coupes, [], `${ou} : aucun nom coupé`);
      assert.deepEqual([m.etats.Lampadaire, m.etats.Guirlande, m.etats['Lampe de bureau'], m.etats['Apple TV']], ['35 %', 'Éteinte', 'Injoignable', 'Allumée'], ou);
      assert.equal(m.injoignables, 'Lampe de bureau', ou);
      assert.deepEqual(m.deborde, [], `${ou} : débordement horizontal`);
      assert.ok(m.cible >= 44, `${ou} : cible de ${m.cible} px`);
      assert.deepEqual(m.ecritures, [], `${ou} : l’ouverture n’écrit rien`);
      if (width >= 744) assert.ok(m.defilement <= 1, `${ou} : l’écran Maison défile (${m.defilement} px)`);

      // Réglages sur tablette debout (#842) : la feuille entière tient, sans ligne vide sous le tarif.
      if (width === 820) {
        await evaluer("document.querySelector('.maison-ouvrir-reglages').click()");
        await attendre("!!document.querySelector('.maison-feuille[open] .maison-feuille-aidot') && !document.querySelector('.maison-feuille[open] input[type=number]').disabled", 'réglages ' + ou);
        const r = await evaluer(`(() => {
          const corps = document.querySelector('.maison-feuille[open] .maison-feuille-corps');
          return { defilement: corps.scrollHeight - corps.clientHeight, vide: corps.querySelector('.maison-feuille-actions').offsetHeight,
            enregistrer: [...corps.closest('dialog').querySelectorAll('button')].filter((b) => b.checkVisibility() && b.textContent === 'Enregistrer').length };
        })()`);
        assert.deepEqual(r, { defilement: 0, vide: 0, enregistrer: 1 }, `${ou} : feuille de réglages`);
        await evaluer("document.querySelector('.maison-feuille[open]').close()");
      }

      if (width !== 1180 || sombre) continue;
      assert.equal(await evaluer("(() => { const p = document.querySelector('.maison-puce'); const avant = p.hidden; p.hidden = true; const vu = p.checkVisibility(); p.hidden = avant; return vu; })()"), false, 'une puce masquée disparaît');
      const suspension = "[...document.querySelectorAll('.maison-tuile')].find((b) => b.querySelector('strong').textContent === 'Suspension')";
      const etat = `${suspension}.querySelector('small').textContent`;
      // Clic droit (et touche Menu) : la feuille s’ouvre sans commander, puis rend le focus.
      // De vrais clics : sans geste de l’utilisateur, Chromium ferme la feuille et la fenêtre d’un seul Échap.
      const cliquer = async (noeud, button = 'left') => {
        const centre = await evaluer(`(() => { const r = ${noeud}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
        for (const type of ['mousePressed', 'mouseReleased']) await appeler('Input.dispatchMouseEvent', { type, button, clickCount: 1, ...centre });
      };
      await cliquer(suspension, 'right');
      await attendre("document.querySelector('.maison-detail-lampe[open] input[type=range]')", 'feuille de lampe');
      await touche('Escape', 27);
      await attendre(`!document.querySelector('.maison-detail-lampe') && document.activeElement === ${suspension}`, 'retour de focus à la tuile');
      assert.deepEqual(await evaluer('window.__commandes'), []);
      await evaluer(`${suspension}.click(); ${suspension}.click();`);
      await attendre('window.__commandes.length === 1', 'une seule commande');
      assert.deepEqual(await evaluer('window.__commandes'), [{ id: 'a4', action: 'eteindre' }]);
      assert.equal(await evaluer(etat), 'Envoi…');
      await evaluer('window.__repondreCommande(409)');
      await attendre(`${etat} === '35 %'`, 'état restauré après échec');
      await evaluer(`${suspension}.click()`);
      await attendre('window.__commandes.length === 2', 'deuxième commande');
      await evaluer('window.__repondreCommande(200); window.__confirmerExtinction()');
      await attendre(`${etat} === 'Éteinte'`, 'extinction confirmée');
      // Une lampe injoignable ne commande rien : le toucher en montre l’état.
      await cliquer("document.querySelector('.maison-tuile.etat-indisponible')");
      await attendre("document.querySelector('.maison-detail-lampe[open]')", 'feuille de la lampe injoignable');
      await touche('Escape', 27);
      await attendre("!document.querySelector('.maison-detail-lampe')", 'feuille fermée');
      assert.equal(await evaluer('window.__commandes.length'), 2);
      // Activité : feuille puis retour du focus à la puce.
      await cliquer("document.querySelector('[data-puce=\"activite\"]')");
      await attendre("document.querySelectorAll('.maison-journal[open] .maison-activite-ligne').length === 3", 'journal');
      await touche('Escape', 27);
      await attendre("!document.querySelector('.maison-journal') && document.activeElement?.dataset.puce === 'activite'", 'retour à la puce');
      // Électricité : courbe, puis « Avancé » et retour rond.
      await evaluer("document.querySelector('[data-puce=\"energie\"]').click()");
      await attendre("document.querySelector('.energie-courbe svg')", 'courbe');
      assert.ok(await evaluer("document.querySelector('.maison-contenu').scrollHeight - document.querySelector('.maison-contenu').clientHeight <= 1"));
      await evaluer("document.querySelector('.energie-avance').click()");
      await attendre("document.activeElement?.dataset.vueEnergie === 'conso'", 'détails avancés');
      await evaluer("document.querySelector('.energie-retour').click()");
      await attendre("document.activeElement?.classList.contains('energie-avance')", 'retour au bilan');
      // Ancien nom d’onglet : la fenêtre s’ouvre au bon endroit.
      await evaluer("document.querySelector('.maison-fenetre').close()");
      // La fenêtre fermée quitte la page après son animation ; Maison refuse d'en ouvrir une seconde avant.
      await attendre("!document.querySelector('.maison-fenetre')", 'fenêtre fermée');
      await evaluer("import('/app/modules/maison/maison.js').then((m) => m.ouvrirMaison({ onglet: 'Énergie' })).then(() => true)");
      await attendre("document.querySelector('.maison-onglets [aria-selected=\"true\"]')?.textContent === 'Électricité'", 'alias Énergie');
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
