// Recette manuelle par le tube DevTools et le gestionnaire HTTP local.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { avecChromium } from './chromium-94.mjs';
import { reseauSimule } from './reseau-126-fixture.mjs';

if (!process.env.CHROMIUM_BIN) process.exit(0);
const { viaMemoire } = await import('./maison-http-memoire.mjs');
const dossier = await mkdtemp(join(tmpdir(), 'reseau-126-rendu-'));
const captures = process.argv[2];
const origine = 'http://localhost:8081';
const compte = { utilisateur: 'recette-reseau', motDePasse: randomBytes(24).toString('hex') };
let code;
const app = creerApplication({
  dossierDonnees: dossier,
  env: { ROLE: 'tout', DEV: '1', EXIGER_2FA: '0' },
  journal(message) { code ??= /Code d'installation .* : ([A-Z0-9-]+)$/.exec(message)?.[1]; },
  sourcesPrivees: {
    reseauConfigure: () => true, lireTopologieNatif: async () => reseauSimule(),
    async lire(nom) { return nom === 'conteneurs' ? { elements: [{ nom: 'plex', etat: 'running' }] } : {}; },
  },
});
const erreurs = [];
try {
  assert.ok((await app.auth.installer(code, compte.motDePasse, compte.utilisateur)).ok);
  if (captures) await mkdir(captures, { recursive: true });
  await avecChromium(process.env.CHROMIUM_BIN, join(dossier, 'profil'), async (cdp, sur) => {
    sur('Runtime.exceptionThrown', ({ exceptionDetails }) => erreurs.push(exceptionDetails.exception?.description ?? exceptionDetails.text));
    sur('Fetch.requestPaused', async ({ requestId, request }) => {
      try {
        const url = new URL(request.url);
        if (url.origin !== origine) return await cdp('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
        const rep = await viaMemoire(app.admin, url.pathname + url.search, {
          method: request.method, headers: { ...request.headers, host: url.host }, body: request.postData,
        });
        const responseHeaders = Object.entries(rep.entetes).filter(([nom]) => !['connection', 'transfer-encoding', 'content-length'].includes(nom))
          .flatMap(([name, valeurs]) => [valeurs].flat().map((value) => ({ name, value: String(value) })));
        await cdp('Fetch.fulfillRequest', { requestId, responseCode: rep.statut, responseHeaders, body: rep.corps.toString('base64') });
      } catch (e) {
        erreurs.push(e.message);
        await cdp('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {});
      }
    });
    await cdp('Runtime.enable');
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    const evaluer = async (expression) => {
      const { result, exceptionDetails } = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    async function attendre(expression) {
      for (let i = 0; i < 120; i++) {
        if (await evaluer(expression)) return;
        await pause(60);
      }
      throw Error('Délai : ' + expression + '\n' + erreurs.join('\n'));
    }
    const sel = (css) => 'document.querySelector(' + JSON.stringify(css) + ')';
    const clic = (css) => evaluer(sel(css) + '.click()');
    const md = '#reglages .ios-detail-contenu';
    const dock = '#dock [data-systeme="reglages"]';
    const onglet = '#ios-groupes [data-destination="reseau"]';
    const privees = '#ios-groupes input[type=checkbox]';
    const appareil = (nom) => `[...document.querySelectorAll('.ios-reseau-appareil')].find(a => a.querySelector('strong')?.textContent === ${JSON.stringify(nom)})`;
    const dimensions = (width, height) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    async function capturer(nom) {
      if (!captures) return;
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(captures, nom + '.png'), Buffer.from(data, 'base64'));
    }
    await dimensions(1920, 1080);
    await cdp('Page.navigate', { url: origine });
    await attendre(sel(dock));
    assert.equal(await evaluer(`fetch('/admin/api/prive/reseau').then(r => r.status)`), 401);
    assert.equal(await evaluer('Boolean(' + sel(onglet) + ')'), false);
    assert.equal(await evaluer(`fetch('/admin/api/connexion', {method:'POST',headers:{'Content-Type':'application/json'}, body:JSON.stringify(${JSON.stringify(compte)})}).then(r=>r.status)`), 200);
    await cdp('Page.reload');
    await attendre(sel('body.session-ouverte ' + dock));
    await clic(dock);
    await attendre(sel(privees));
    if (await evaluer(sel(privees) + '.checked')) await clic(privees);
    await attendre('!' + sel(onglet));
    await clic(privees);
    await attendre(sel(onglet));
    await clic(onglet);
    await attendre(sel('.ios-reseau-resume'));
    assert.match(await evaluer(sel('.ios-reseau-resume') + '.textContent'), /21En ligne3Hors ligne26Nouveaux/);
    assert.match(await evaluer(sel('.ios-reseau-hors summary') + '.textContent'), /\(5\)$/);
    assert.equal(await evaluer(sel('.ios-reseau-hors') + '.open'), false);
    await clic('.ios-reseau-wan button');
    await attendre(sel('.ios-reseau-fiche'));
    assert.equal(await evaluer(sel('.ios-titre-barre') + '.textContent'), 'Freebox Delta');
    await clic('#reglages .ios-retour.sous');

    for (const [largeur, hauteur] of [[1920, 1080], [1080, 1920], [430, 932]]) {
      await dimensions(largeur, hauteur);
      for (const sombre of [false, true]) {
        await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: sombre ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
        await attendre(`document.body.classList.contains('sombre') === ${sombre}`);
        await pause(200);
        const taille = largeur + 'x' + hauteur + (sombre ? '-sombre' : '-clair');
        assert.equal(await evaluer(`(() => {const n = ${sel(md)}; return n.scrollWidth - n.clientWidth;})()`), 0, taille);
        const colonnes = await evaluer(`getComputedStyle(${sel('[data-lien="routeur"] > .ios-reseau-enfants')}).gridTemplateColumns.split(' ').length`);
        assert.equal(colonnes > 1, largeur > hauteur, taille);
        await capturer(taille + '-arbre');
        await evaluer(appareil('Synology DS1813+') + '.click()');
        await attendre(sel('.ios-reseau-fiche'));
        assert.match(await evaluer(sel('.ios-reseau-champs') + '.textContent'), /02:00:00:00:00:0a.*Bond 1.*Port Freebox 1/);
        assert.equal(await evaluer(sel('.ios-reseau-actions a') + '.rel'), 'noopener noreferrer');
        assert.equal(await evaluer(`(() => {const n = ${sel(md)}; return n.scrollWidth - n.clientWidth;})()`), 0);
        await pause(450);
        await capturer(taille + '-fiche');
        await clic('#reglages .ios-retour.sous');
        await attendre(sel('.ios-reseau-resume'));
        await evaluer(sel(md) + '.scrollTo(0,0)');
        console.log(taille, 'arbre et fiche');
      }
    }
    function rechercher(texte) {
      return evaluer(`(() => {const champ = ${sel('.ios-reseau-outils input')}; champ.value = ${JSON.stringify(texte)}; champ.dispatchEvent(new Event('input'));})()`);
    }
    await rechercher('192.168.99.20');
    assert.equal(await evaluer("document.querySelectorAll('.ios-reseau-appareil').length"), 1);
    await rechercher('Apple');
    assert.ok(await evaluer(appareil('iPhone')));
    await rechercher('');
    await evaluer("[...document.querySelectorAll('.ios-reseau-filtres button')].find(b => b.textContent === 'Hors ligne').click()");
    assert.equal(await evaluer("document.querySelectorAll('.ios-reseau-appareil').length"), 3);
    await evaluer("[...document.querySelectorAll('.ios-reseau-filtres button')].find(b => b.textContent === 'Tout').click()");
    await evaluer(appareil('Synology DS1813+') + '.click()');
    await evaluer(sel('.ios-reseau-nom input') + '.value = "NAS du salon"');
    await clic('.ios-reseau-nom button');
    await attendre(sel('.ios-titre-barre') + '.textContent === "NAS du salon"');
    await evaluer("[...document.querySelectorAll('.ios-reseau-actions button')].find(b => b.textContent === 'Marquer comme connu').click()");
    await attendre(sel('.ios-reseau-fiche [role=status]') + '.textContent.includes("connu")');
    await evaluer("[...document.querySelectorAll('.ios-reseau-actions button')].find(b => b.textContent === 'Ignorer cet appareil').click()");
    await attendre(sel('.ios-reseau-fiche [role=status]') + '.textContent.includes("ignoré")');
    await dimensions(1920, 1080);
    await clic(privees);
    await attendre('!' + sel(onglet) + ' && !' + sel('.ios-reseau-fiche'));
    assert.equal(await evaluer("document.body.textContent.includes('02:00:00:00:00:0a')"), false);
    assert.deepEqual(erreurs, []);
  }, 12_000);
} finally {
  await app.supervision.arreter();
  await rm(dossier, { recursive: true, force: true });
}
