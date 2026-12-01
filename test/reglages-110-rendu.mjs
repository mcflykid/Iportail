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

// Recette manuelle : ignorée par `npm test` (il faut un navigateur Chromium).
if (!process.env.CHROMIUM_BIN && !process.env.PLAYWRIGHT_MODULE) process.exit(0);

const executable = await trouverChromium();
assert.ok(executable, 'Indiquez un Chromium local avec CHROMIUM_BIN.');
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
try {
  await avecChromium(executable, join(dossier, 'profil'), async (envoyer, ecouter) => {
    ecouter('Fetch.requestPaused', ({ requestId, request }) => {
      const url = new URL(request.url);
      if (url.origin !== origine) {
        void envoyer('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch((e) => erreurs.push(e.message));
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
            body: Buffer.concat(blocs).toString('base64') }).catch((e) => erreurs.push(e.message));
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
          assert.equal(m.compte[2],64);
          assert.equal(m.barre,'17px');
          assert.equal(m.marge,'20px');
          assert.ok(m.detail[2] <= 880 && m.débordement <= 1, JSON.stringify(m));
          if (m.titre) assert.equal(m.titre,'17px');
          if (m.sous) assert.equal(m.sous,'14px');
          if (m.valeur) assert.equal(m.valeur,'17px');
          if (m.pied) assert.equal(m.pied,'13px');
          assert.equal(await evaluer(`getComputedStyle(document.querySelector('.ios-liste-col .ios-ligne:not(.choisie)')).backgroundColor`),
            'rgba(0, 0, 0, 0)');
          if (id === 'apps') {
            assert.ok(m.lettres[2] > 500 && m.index[2] === 32 && m.index[0] > m.lettres[0] && m.index[1] === m.lettres[1],JSON.stringify(m));
            assert.equal(await evaluer(`!!document.querySelector('.ios-barre input[type=search]')`),true);
          }
          if (id === 'apparence') {
            assert.deepEqual(m.apercu.slice(2),[104,150]);
            assert.equal(m.switch,'rgb(52, 199, 89)');
          }
          if (id === 'accessibilite') {
            assert.ok(await evaluer(`[...document.querySelectorAll('.ios-detail-contenu [data-destination]')].every(n=>n.querySelector('.ios-pict'))`));
            assert.equal(m.switch,sombre?'rgb(72, 72, 74)':'rgb(233, 233, 234)');
          }
          if (id === 'securite') assert.ok(await evaluer(`!!document.querySelector('.ios-detail-contenu [aria-label="Pages privées"]') &&
            document.querySelector('.ios-detail-contenu .compte-deconnexion').classList.contains('rouge')`));
          if (id === 'general') assert.equal(await evaluer(`document.querySelectorAll('.ios-detail-contenu [data-destination] .ios-chevron').length`),3);
          if (id === 'accueil') assert.ok(await evaluer(`!!document.querySelector('button[aria-pressed=true] svg.ios-coche')`));
          await capturer(taille + '-' + id);
        }
        console.log(taille, 'sept rubriques contrôlées');
      }
    }
    await rubrique('apps');
    await clic('.ios-index button:last-of-type');
    assert.ok(await evaluer(`document.activeElement.matches('.ios-lettre')`));
    const recherche = await evaluer(`(() => {
      const champ = document.querySelector('.ios-barre input[type=search]');
      champ.value = 'Aucune app de ce nom';
      champ.dispatchEvent(new Event('input'));
      return document.querySelector('.ios-detail-contenu').textContent.includes('Aucune app ne correspond.');
    })()`);
    assert.ok(recherche);
    await rubrique('general');
    for (const [id, libelle] of [['informations', 'Portail'], ['langue', 'Europe/Paris'],
      ['reinitialisation', 'Réinitialiser la disposition publique']]) {
      await clic(`.ios-detail-contenu [data-destination="${id}"]`);
      await attendre(`document.querySelector('.ios-detail-contenu').textContent.includes(${JSON.stringify(libelle)})`);
      await clic('.ios-retour');
      assert.equal(await evaluer('document.activeElement.dataset.destination'), id);
    }
    await rubrique('securite');
    const privees = '.ios-detail-contenu [aria-label="Pages privées"]';
    assert.ok(await evaluer(`!document.querySelector(${JSON.stringify(privees)}).checked`));
    await clic(privees);
    assert.ok(await evaluer(`document.querySelector(${JSON.stringify(privees)}).checked`));
    await clic(privees);
    // Refonte, étape 3a : la taille du texte se règle directement dans Accessibilité.
    await rubrique('accessibilite');
    await evaluer(`(() => {
      const curseur = document.querySelector('.ios-detail-contenu input[type="range"][aria-label="Taille du texte"]');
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
    assert.ok(Math.abs(parseFloat(agrandi.titre)-23.8)<.1);
    assert.equal(agrandi.débordement, 0);
    assert.deepEqual(await evaluer(`(() => {
      const style = getComputedStyle(document.querySelector('.ios-titre-barre'));
      return [style.outlineStyle, style.boxShadow];
    })()`), ['none', 'none']);
    assert.ok(await evaluer(`(() => {
      const ligne = document.querySelector('.ios-liste-col .ios-ligne.avec-icone');
      const picto = ligne.querySelector('.ios-pict').getBoundingClientRect();
      const titre = ligne.querySelector('.ios-titre').getBoundingClientRect();
      const nom = document.querySelector('.compte-identite strong');
      return picto.right < titre.left && nom.clientHeight < parseFloat(getComputedStyle(nom).lineHeight) * 1.1;
    })()`), 'Le pictogramme et le compte restent lisibles à 140 %.');
    assert.equal(await evaluer(`getComputedStyle(document.querySelector('.ios-recherche-cadre')).backdropFilter`),'none');
    await capturer('1032x1376-sombre-accessibilite-140');
    // Une nouvelle origine en mode Système clair doit permettre de forcer le clair,
    // puis de conserver ce choix une fois enregistré, même si le système passe en sombre.
    await theme(false);
    await attendre(`!document.body.classList.contains('sombre')`);
    await rubrique('apparence');
    // Refonte, étape 3a : programme automatique (en retrait) et verre sont sur le panneau Apparence.
    assert.ok(await evaluer(`!!document.querySelector('.ios-detail-contenu [data-destination="programme-systeme"] .ios-coche')`));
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
} finally {
  await app.supervision.arreter();
}
