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
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { chromium: CHROMIUM } = await exigerNavigateur('Informations', { chromium: true });

const executable = CHROMIUM;
const dossier = await mkdtemp(join(tmpdir(), 'nexus-117-rendu-'));
const origine = 'http://localhost:8081';
const publique = 'http://localhost:8080';
const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url)));
const creditsAttendus = JSON.parse(await readFile(new URL('../data/disposition.defaut.json', import.meta.url))).creditsReglages.length;
disposition.reglages.apparence = 'automatique';
disposition.reglages.apparenceAuto = { mode: 'systeme' };
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(disposition));

const documentEssai = {
  title: 'Politique de confidentialité', date: '24 novembre 2026',
  blocks: [['h2', ['Utilisation des données']], ['p', ['Texte de démonstration et ',
    { text: 'lien de référence', href: 'https://example.test/' }, '.']],
    ...Array.from({ length: 24 }, () => ['p', ['Ce paragraphe de démonstration permet de vérifier le défilement du document et la lisibilité du texte dans la colonne.']])],
};
await writeFile(join(dossier, 'mentions-legales.json'), JSON.stringify({ confidentialite: documentEssai }));

let code;
const app = creerApplication({
  dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0' },
  journal(message) { code ??= /Code d'installation .* : ([A-Z0-9-]+)$/.exec(message)?.[1]; },
});
const motDePasse = randomBytes(24).toString('hex'), utilisateur = 'recette-117';
assert.ok((await app.auth.installer(code, motDePasse, utilisateur)).ok);
const erreurs = [];
try {
  await avecChromium(executable, join(dossier, 'profil'), async (envoyer, ecouter) => {
    function erreurInterception(e) {
      // Chromium peut annuler une requête en vol au changement de page.
      if (e.message !== 'Invalid InterceptionId.') erreurs.push(e.message);
    }
    ecouter('Fetch.requestPaused', ({ requestId, request }) => {
      const url = new URL(request.url);
      if (url.origin !== origine && url.origin !== publique) {
        void envoyer('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(erreurInterception);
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
            body: Buffer.concat(blocs).toString('base64') }).catch(erreurInterception);
        },
      });
      (url.origin === origine ? app.admin : app.publique).listeners('request')[0](req, res).catch((e) => erreurs.push(e.message));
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
    const cliquer = (selecteur) => evaluer(`document.querySelector(${JSON.stringify(selecteur)}).click()`);
    const destination = (id, portee = '') => cliquer(`${portee} [data-destination="${id}"]`);
    const retour = () => cliquer('.informations-retour');
    const focus = (selecteur) => evaluer(`document.activeElement.matches(${JSON.stringify(selecteur)})`);
    async function touche(key, code, windowsVirtualKeyCode) {
      await envoyer('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode,
        ...(key === 'Enter' && { text: '\r' }) });
      await envoyer('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
    }
    async function capturer(nom) {
      await pause(140);
      const { data } = await envoyer('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(dossier, nom + '.png'), Buffer.from(data, 'base64'));
    }
    async function verifierPanneau(prefixe) {
      await attendre('!!document.querySelector(".informations-rubriques")');
      assert.ok(await focus('.informations-titre-barre'));
      const indices = await evaluer(`[...document.querySelectorAll('.informations-rubriques button')].map(n => n.dataset.destination)`);
      assert.deepEqual(indices, ['confidentialite', 'conditions', 'cookies', 'credits']);
      await capturer(prefixe + '-liste');

      await evaluer('document.querySelector(".informations-rubriques button").focus()');
      await touche('Enter', 'Enter', 13);
      await attendre('document.activeElement.matches(".informations-grand-titre")');
      const tailles = await evaluer(`(() => {
        const n = document.querySelector('.informations-document');
        const defilement = document.querySelector('.informations-defilement');
        const barre = document.querySelector('.informations-barre');
        const t = barre.querySelector('.informations-titre-barre').getBoundingClientRect();
        const b = barre.getBoundingClientRect();
        return {
          taille: parseFloat(getComputedStyle(n).fontSize), largeur: n.offsetWidth,
          horizontal: defilement.scrollWidth > defilement.clientWidth,
          vertical: defilement.scrollHeight > defilement.clientHeight,
          centre: Math.abs(t.x + t.width / 2 - b.x - b.width / 2),
        };
      })()`);
      assert.equal(tailles.taille, 17);
      assert.ok(tailles.largeur <= 680 && tailles.centre < 1);
      assert.equal(tailles.horizontal, false);
      assert.equal(tailles.vertical, true);
      await capturer(prefixe + '-document');
      await evaluer('document.querySelector(".informations-retour").focus()');
      await touche('Enter', 'Enter', 13);
      assert.ok(await focus('[data-destination="confidentialite"]'));

      for (const [id, titre] of [['conditions', 'Conditions d’utilisation'], ['cookies', 'Cookies']]) {
        await destination(id, '.informations-rubriques');
        assert.equal(await evaluer('document.querySelector(".informations-titre-barre").textContent'), titre);
        await retour();
        assert.ok(await focus(`[data-destination="${id}"]`));
      }
      await destination('credits', '.informations-rubriques');
      assert.equal(await evaluer('document.querySelectorAll(".informations-credit").length'), creditsAttendus);
      await capturer(prefixe + '-credits');
      await destination('licence', '.informations-credit');
      assert.match(await evaluer('document.querySelector(".informations-document pre").textContent'), /Bitstream Vera Fonts Copyright/);
      await capturer(prefixe + '-licence');
      await retour();
      assert.ok(await focus('[data-destination="licence"]'));
      await retour();
      assert.ok(await focus('.informations-rubriques [data-destination="credits"]'));
    }

    const dock = '#dock [data-systeme="reglages"]';
    await envoyer('Page.navigate', { url: origine });
    await attendre(`!!document.querySelector(${JSON.stringify(dock)})`);
    const login = await evaluer(`fetch('/admin/api/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(${JSON.stringify({ utilisateur, motDePasse })}) }).then(r => r.status)`);
    assert.equal(login, 200);

    for (const [width, height] of [[1920, 1080], [1080, 1920]]) {
      await envoyer('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      for (const sombre of [false, true]) {
        await envoyer('Emulation.setEmulatedMedia', { features: [
          { name: 'prefers-color-scheme', value: sombre ? 'dark' : 'light' },
          { name: 'prefers-reduced-motion', value: 'reduce' },
        ] });
        for (const contexte of ['admin', 'visiteur']) {
          await envoyer('Page.navigate', { url: contexte === 'admin' ? origine : publique });
          await attendre(`!!document.querySelector(${JSON.stringify(dock)}) && document.body.classList.contains('sombre') === ${sombre}`);
          await cliquer(dock);
          const racine = contexte === 'admin' ? '#reglages' : '.fenetre-visiteur';
          await attendre(`!!document.querySelector('${racine}[open]')`);
          // Dans Réglages admin les mentions sont directement sous Général ; la fenêtre visiteur garde l’étape Informations.
          const parcours = contexte === 'admin' ? ['general', 'mentions'] : ['general', 'informations', 'mentions'];
          for (const id of parcours) await destination(id, racine);
          const nom = `${width}x${height}-${sombre ? 'sombre' : 'clair'}-${contexte}`;
          await verifierPanneau(nom);
          await retour();
          assert.ok(await focus('[data-destination="mentions"]'));
          await destination('credits', racine);
          await attendre('!!document.querySelector(".informations-credit")');
          await retour();
          assert.ok(await focus('[data-destination="credits"]'));
          console.log(nom);
        }
      }
    }

    // Revenir au Général visiteur, puis rouvrir Mentions légales pour le contrôle d’accessibilité.
    await cliquer('.fenetre-visiteur .visiteur-retour');
    await destination('informations', '.fenetre-visiteur');
    await destination('mentions', '.fenetre-visiteur');
    await attendre('!!document.querySelector(".informations-rubriques")');
    await destination('confidentialite', '.informations-rubriques');
    await envoyer('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    assert.deepEqual(await evaluer(`(() => {
      document.body.classList.add('contraste', 'transparence-reduite', 'texte-accessibilite');
      document.body.style.setProperty('--echelle-texte', '1.4');
      const n = document.querySelector('.informations-defilement');
      const panneau = n.closest('.informations-panneau');
      return [n.scrollWidth === n.clientWidth, Math.round(parseFloat(getComputedStyle(panneau).fontSize)),
        getComputedStyle(panneau).getPropertyValue('--informations-encre').trim()];
    })()`), [true, 24, '#fff']);
    await capturer('390x844-sombre-visiteur-accessibilite');
    assert.deepEqual(erreurs, []);
  }, 12000);
} finally {
  console.log('Captures :', dossier);
}
