// Recette manuelle dans Chromium. Les vraies routes de développement sont
// reliées au navigateur par DevTools, même quand l’écoute locale est interdite.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { avecChromium } from './chromium-94.mjs';
import { trouverChromium } from '../outils/banc/chromium.mjs';
import { navigateurExige } from '../outils/navigateur.mjs';

// Recette manuelle, hors de `npm test`. Elle ne passe jamais pour réussie : sans Chromium désigné par CHROMIUM_BIN,
// elle échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77, rien n’est vérifié).
// Toute erreur, y compris asynchrone, donne une sortie non nulle.
process.on('unhandledRejection', (e) => { console.error(e); process.exitCode = 1; });
const executable = process.env.CHROMIUM_BIN ? await trouverChromium() : null;
if (!executable) {
  if (process.env.RECETTE_SANS_NAVIGATEUR === '1' && !navigateurExige()) {
    console.log('IGNORÉE · Réglages 110 : RECETTE_SANS_NAVIGATEUR=1, rien n’a été vérifié.');
    process.exit(77);
  }
  console.error('ÉCHEC · Réglages 110 : navigateur introuvable. Définir CHROMIUM_BIN vers un Chromium local '
    + '(ou RECETTE_SANS_NAVIGATEUR=1 pour sauter explicitement la recette).');
  process.exit(1);
}
const dossier = await mkdtemp(join(tmpdir(), 'nexus-110-rendu-'));
const origine = 'http://localhost:8081';
const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url)));
disposition.reglages.apparence = 'automatique';
disposition.reglages.apparenceAuto = { mode: 'systeme' };
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(disposition));

let code;
const app = creerApplication({
  dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0' },
  journal(message) { code ??= /Code d'installation .* : ([A-Z0-9-]+)$/.exec(message)?.[1]; },
});
const motDePasse = randomBytes(24).toString('hex'), utilisateur = 'recette-110';
assert.ok((await app.auth.installer(code, motDePasse, utilisateur)).ok);
const erreurs = [];
// Une requête abandonnée par une navigation (rechargement, déconnexion) ne peut plus recevoir sa réponse simulée :
// Chromium répond « Invalid InterceptionId. », sans effet sur la page. Toute autre erreur reste relevée.
const noterErreurDevTools = (e) => { if (e.message !== 'Invalid InterceptionId.') erreurs.push(e.message); };
try {
  await avecChromium(executable, join(dossier, 'profil'), async (envoyer, ecouter) => {
    ecouter('Fetch.requestPaused', ({ requestId, request }) => {
      const url = new URL(request.url);
      if (url.origin !== origine) {
        void envoyer('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(noterErreurDevTools);
        return;
      }
      const req = Object.assign(Readable.from(request.postData ? [Buffer.from(request.postData)] : []), {
        method: request.method, url: url.pathname + url.search, socket: { remoteAddress: '127.0.0.1' },
        headers: Object.fromEntries(new Headers({ ...request.headers, host: url.host })),
      });
      const headers = {};
      const blocs = [];
      const res = Object.assign(new Writable({
        write(bloc, _, fait) { blocs.push(bloc); fait(); },
      }), {
        setHeader(nom, valeur) { headers[nom.toLowerCase()] = valeur; },
        writeHead(statut, extra) {
          this.statusCode = statut;
          for (const [nom, valeur] of Object.entries(extra ?? {})) this.setHeader(nom, valeur);
        },
        end(contenu) {
          if (contenu) blocs.push(Buffer.from(contenu));
          Writable.prototype.end.call(this);
          const responseHeaders = Object.entries(headers).flatMap(([name, values]) =>
            [values].flat().map((value) => ({ name, value: String(value) })));
          void envoyer('Fetch.fulfillRequest', { requestId, responseCode: this.statusCode, responseHeaders,
            body: Buffer.concat(blocs).toString('base64') }).catch(noterErreurDevTools);
        },
      });
      app.admin.listeners('request')[0](req, res).catch((e) => erreurs.push(e.message));
    });
    ecouter('Runtime.exceptionThrown', ({ exceptionDetails }) =>
      erreurs.push(exceptionDetails.exception?.description ?? exceptionDetails.text));
    await envoyer('Runtime.enable');
    await envoyer('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    const evaluer = async (expression) => {
      const { result, exceptionDetails } = await envoyer('Runtime.evaluate', {
        expression, awaitPromise: true, returnByValue: true,
      });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    async function attendre(expression) {
      for (let i = 0; i < 100; i++) {
        if (await evaluer(expression)) return;
        await pause(65);
      }
      throw new Error(expression + ' ' + JSON.stringify(erreurs));
    }
    async function ouvrir() {
      await attendre('!!document.querySelector(\'#dock [data-systeme="reglages"]\')');
      await evaluer('document.querySelector(\'#dock [data-systeme="reglages"]\').click()');
      await attendre('!!document.querySelector("#reglages[open] .ios-titre-barre")');
    }
    const clic = (selecteur) => evaluer(`document.querySelector(${JSON.stringify(selecteur)}).click()`);
    const rubrique = async (id) => {
      await clic(`.ios-liste-col [data-destination="${id}"]`);
      await pause(415);
    };
    const dimensions = (width, height) => envoyer('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: false,
    });
    const theme = (sombre) => envoyer('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-color-scheme', value: sombre ? 'dark' : 'light' },
      { name: 'prefers-reduced-motion', value: 'no-preference' },
    ] });
    await dimensions(1920,1080);
    await theme(false);
    await envoyer('Page.navigate', { url: origine });
    await attendre('!!document.querySelector(\'#dock [data-systeme="reglages"]\')');
    const login = await evaluer(`fetch('/admin/api/connexion',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify({utilisateur,motDePasse})})}).then(r=>r.status)`);
    assert.equal(login, 200);
    await envoyer('Page.reload');
    await pause(300);
    await ouvrir();
    const mesurer = async () => evaluer(`(() => {
      const n = s=>document.querySelector(s);
      const style = (s,k)=>n(s) && getComputedStyle(n(s))[k];
      const rect = s=>{const r=n(s)?.getBoundingClientRect();return r && [r.x,r.y,r.width,r.height].map(Math.round)};
      return {index:rect('.ios-index'), lettres:rect('.ios-lettres'), liste:rect('.ios-alphabetique'), titre:style('.ios-titre-groupe','fontSize'),
        barre:style('.ios-titre-barre','fontSize'), fond:style('.ios-detail-col','backgroundColor'), carte:style('.ios-detail-contenu .ios-liste','backgroundColor'),
        sous:style('.ios-detail-contenu .ios-sous','fontSize'), sidebar:style('.ios-liste-col .ios-liste','backgroundColor'), detail:rect('.ios-detail-contenu'), picto:rect('.ios-detail-contenu .ios-pict'),
        compte:rect('.compte-avatar'), sortieSidebar:!!n('#ios-groupes .compte-deconnexion'), switch:style('.ios-detail-contenu .ios-switch','backgroundColor'),
        apercu:rect('.ios-choix-visuels .ios-echantillon'), marge:style('.ios-detail-contenu','paddingInlineStart'), valeur:style('.ios-detail-contenu .ios-valeur','fontSize'),
        pied:style('.ios-detail-contenu .ios-pied','fontSize'), débordement:n('.ios-detail-contenu').scrollWidth-n('.ios-detail-contenu').clientWidth};
    })()`);
    const capturer = async (nom) => {
      const { data } = await envoyer('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(dossier, nom + '.png'), Buffer.from(data, 'base64'));
    };
    for (const [width,height] of [[1920,1080],[1080,1920],[1032,1376]]) {
      await dimensions(width,height);
      for (const sombre of [false,true]) {
        await theme(sombre);
        await attendre(`document.body.classList.contains('sombre') === ${sombre}`);
        const taille = width+'x'+height+(sombre?'-sombre':'-clair');
        for (const id of ['apps','apparence','accessibilite','securite','general','accueil','notifications']) {
          await rubrique(id);
          const m = await mesurer();
          assert.equal(m.fond, sombre?'rgb(0, 0, 0)':'rgb(242, 242, 247)', id+' '+taille);
          assert.equal(m.carte, sombre?'rgb(28, 28, 30)':'rgb(255, 255, 255)', id+' '+taille);
          assert.equal(m.sidebar, 'rgba(0, 0, 0, 0)');
          assert.equal(m.sortieSidebar,false);
          // Carte Compte refaite au lot 1 (iPadOS 26) : l’avatar de la barre latérale mesure 48 px, la même hauteur dans les trois formats.
          assert.deepEqual(m.compte.slice(2),[48,48],'carte Compte ' + id + ' ' + taille);
          assert.equal(m.barre,'15.64px');
          assert.equal(m.marge,'20px');
          // Depuis #509, les panneaux se rangent en colonnes sur toute la largeur : seul le débordement est interdit.
          assert.ok(m.débordement <= 1, JSON.stringify(m));
          if (m.titre) assert.equal(m.titre,'15.64px');
          if (m.sous) assert.equal(m.sous,'14px');
          if (m.valeur) assert.equal(m.valeur,'17px');
          if (m.pied) assert.equal(m.pied,'13px');
          assert.equal(await evaluer(`getComputedStyle(document.querySelector('.ios-liste-col .ios-ligne:not(.choisie)')).backgroundColor`),
            'rgba(0, 0, 0, 0)');
          if (id === 'apps') {
            assert.equal(await evaluer(`!!document.querySelector('.ios-apps-outils .ios-recherche-detail input[type=search]')
              && !document.querySelector('.ios-gestion-apps .ios-index')`), true);
          }
          if (id === 'apparence') {
            // Refonte, étape 3a : en une colonne (panneau de moins de 800 px, seuil du conteneur detail), les aperçus rapetissent pour tenir sans défiler.
            assert.deepEqual(m.apercu.slice(2), m.detail[2] < 800 ? [76,110] : [104,150], JSON.stringify(m));
            assert.equal(m.switch,'rgb(52, 199, 89)');
          }
          if (id === 'accessibilite') {
            assert.ok(await evaluer(`[...document.querySelectorAll('.ios-detail-contenu [data-destination]')].every(n=>n.querySelector('.ios-pict'))`), 'accessibilité ' + taille + ' : chaque ligne a son pictogramme');
            assert.equal(m.switch,sombre?'rgb(72, 72, 74)':'rgb(233, 233, 234)');
          }
          // Depuis la refonte (#498), l’interrupteur des pages privées suit la carte Administrateur de la barre latérale.
          if (id === 'securite') assert.ok(await evaluer(`!!document.querySelector('.compte-bloc [role="switch"]') &&
            document.querySelector('.ios-detail-contenu .compte-deconnexion').classList.contains('rouge')`), 'sécurité ' + taille + ' : pages privées et déconnexion rouge');
          // Refonte, étape 3b puis lot 1 : Général n’ouvre que trois sous-pages (Informations, Mentions légales, Crédits).
          if (id === 'general') assert.deepEqual(await evaluer(`[...document.querySelectorAll('.ios-detail-contenu [data-destination]')]
            .filter(n=>n.querySelector('.ios-chevron')).map(n=>n.dataset.destination)`),['informations','mentions','credits']);
          if (id === 'accueil') assert.ok(await evaluer(`!!document.querySelector('.ios-placement-accueil [aria-checked=true]')`), 'accueil ' + taille + ' : choix coché');
          await capturer(taille + '-' + id);
        }
        console.log(taille, 'sept rubriques contrôlées');
      }
    }
    await rubrique('apps');
    const recherche = await evaluer(`(() => {
      const champ = document.querySelector('.ios-apps-outils .ios-recherche-detail input[type=search]');
      champ.value = 'Aucune app de ce nom';
      champ.dispatchEvent(new Event('input'));
      return document.querySelector('.ios-detail-contenu').textContent.includes('Aucun résultat.');
    })()`);
    assert.ok(recherche);
    await rubrique('general');
    // Refonte, étape 3b puis lot 1 : Langue et région et Réinitialiser sont sur le panneau Général lui-même ;
    // Informations y est une sous-page, qui affiche la fiche du portail.
    for (const libelle of ['Europe/Paris', 'Réinitialiser la disposition publique']) {
      await attendre(`document.querySelector('.ios-detail-contenu').textContent.includes(${JSON.stringify(libelle)})`);
    }
    assert.equal(await evaluer(`document.querySelectorAll('.ios-detail-contenu :is([data-destination="langue"], [data-destination="reinitialisation"])').length`), 0);
    await clic('.ios-detail-contenu [data-destination="informations"]');
    await pause(415);
    await attendre(`document.querySelector('.ios-detail-contenu').textContent.includes('Votre portail')`);
    await rubrique('securite');
    const privees = '.compte-bloc [role="switch"]';
    // Avec une session, les pages privées sont affichées d’emblée : la bascule est vérifiée dans les deux sens.
    const etatPrivees = () => evaluer(`document.querySelector(${JSON.stringify(privees)}).checked`);
    const initial = await etatPrivees();
    await clic(privees);
    assert.equal(await etatPrivees(), !initial, 'pages privées : première bascule');
    await clic(privees);
    assert.equal(await etatPrivees(), initial, 'pages privées : retour à l’état initial');
    // Refonte, étape 3a : la taille du texte se règle directement dans Accessibilité.
    await rubrique('accessibilite');
    await evaluer(`(() => {
      // Curseur unique « A … A », comme sur iPadOS (web/public/accessibilite.js).
      const curseur = document.querySelector('.ios-detail-contenu input[type=range][aria-label="Taille du texte"]');
      curseur.value='140'; curseur.dispatchEvent(new Event('input'));
    })()`);
    await attendre(`getComputedStyle(document.documentElement).getPropertyValue('--echelle-texte') === '1.4'`);
    await rubrique('accessibilite');
    await evaluer(`[...document.querySelectorAll('.ios-detail-contenu label')].find(n=>n.textContent==='Contraste renforcé').querySelector('input').click()`);
    await evaluer(`(() => {
      const t = [...document.querySelectorAll('.ios-detail-contenu label')].find(n=>n.textContent==='Réduire la transparence');
      if (!t.querySelector('input').checked) t.querySelector('input').click();
    })()`);
    await attendre(`document.body.matches('.contraste.transparence-reduite')`);
    await rubrique('accessibilite');
    const agrandi = await mesurer();
    assert.ok(Math.abs(parseFloat(agrandi.titre)-21.9)<.2);
    assert.equal(agrandi.débordement, 0);
    assert.deepEqual(await evaluer(`(() => {
      const style = getComputedStyle(document.querySelector('.ios-titre-barre'));
      return [style.outlineStyle, style.boxShadow];
    })()`), ['none', 'none']);
    // Échoue tant que #537 n’est pas corrigé : le nom du compte est coupé au milieu du mot à 140 %.
    const lisible = await evaluer(`(() => {
      const ligne = document.querySelector('.ios-liste-col .ios-ligne.avec-icone');
      const picto = ligne.querySelector('.ios-pict').getBoundingClientRect();
      const titre = ligne.querySelector('.ios-titre').getBoundingClientRect();
      const nom = document.querySelector('.compte-identite strong');
      return { pictoDroite: picto.right, titreGauche: titre.left, nomHauteur: nom.clientHeight,
        nomLigne: parseFloat(getComputedStyle(nom).lineHeight), nom: nom.textContent };
    })()`);
    assert.ok(lisible.pictoDroite < lisible.titreGauche && lisible.nomHauteur < lisible.nomLigne * 1.1,
      'Le pictogramme et le compte restent lisibles à 140 % : ' + JSON.stringify(lisible));
    assert.equal(await evaluer(`getComputedStyle(document.querySelector('.ios-recherche-cadre')).backdropFilter`),'none');
    await capturer('1032x1376-sombre-accessibilite-140');
    // Une nouvelle origine en mode Système clair doit permettre de forcer le clair,
    // puis de conserver ce choix une fois enregistré, même si le système passe en sombre.
    await theme(false);
    await attendre(`!document.body.classList.contains('sombre')`);
    await rubrique('apparence');
    // Refonte, étape 3a : programme automatique (en retrait, liste à coche) et verre sont sur le panneau Apparence.
    assert.equal(await evaluer(`[...document.querySelectorAll('.ios-detail-contenu .ios-ligne[data-destination^="programme-"]')].find((l) => l.querySelector('.ios-coche'))?.querySelector('.ios-titre')?.textContent`), 'Système');
    assert.ok(await evaluer(`!!document.querySelector('.ios-detail-contenu input[aria-label="Intensité du verre"]')`));
    assert.equal(await evaluer(`document.querySelectorAll('.ios-choix-apparence input:checked').length`), 0);
    await clic('.ios-choix-apparence input[value="clair"]');
    await attendre(`!document.querySelector('[aria-label="Automatique"]').checked`);
    await capturer('1032x1376-clair-apparence-manuelle');
    const avantFermeture = await evaluer(`fetch('/admin/api/disposition').then(r=>r.json()).then(d=>d.reglages.apparence)`);
    assert.equal(avantFermeture, 'automatique');
    await clic('#reglages .capsule-fenetre');
    await clic('#reglages [data-commande="fermer"]');
    await attendre(`!document.querySelector('#reglages[open]')`);
    assert.equal(await evaluer(`fetch('/admin/api/disposition').then(r=>r.json()).then(d=>d.reglages.apparence)`),'clair');
    await theme(true);
    await envoyer('Page.reload');
    await pause(500);
    await ouvrir();
    assert.equal(await evaluer(`document.body.classList.contains('sombre')`),false);
    await pause(2500);
    assert.ok(await evaluer(`!!document.querySelector('#reglages[open]')`));
    await rubrique('securite');
    await clic('.ios-detail-contenu .compte-deconnexion');
    await attendre(`!!document.querySelector('.fenetre-visiteur[open]') && !document.querySelector('#reglages[open]')`);
    assert.deepEqual(erreurs, []);
    console.log('Captures locales', dossier);
  });
} catch (e) {
  // Échec explicite : la recette reste rouge (par exemple tant que #537 n’est pas corrigé).
  console.error(e);
  process.exitCode = 1;
} finally {
  await app.supervision.arreter();
}
