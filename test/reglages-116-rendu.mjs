// Exécution manuelle : CHROMIUM_BIN=/chemin/chrome-headless-shell node test/reglages-116-rendu.mjs [dossier-captures]
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { avecChromium } from './chromium-94.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { chromium: CHROMIUM } = await exigerNavigateur('Réglages 116', { chromium: true });

const { viaMemoire } = await import('./maison-http-memoire.mjs');
const navigateur = CHROMIUM;
const dossier = await mkdtemp(join(tmpdir(), 'nexus-116-rendu-'));
const captures = process.argv[2];
const origine = 'http://localhost:8081';
const compte = { utilisateur: 'recette-116', motDePasse: randomBytes(24).toString('hex') };
const secretServeur = randomBytes(24).toString('hex');
const secretSaisi = randomBytes(24).toString('hex');
const cheminAcces = '/admin/api/prive/acces';
const postes = [];
const journaux = [];
const erreurs = [];
const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url)));
disposition.reglages.apparence = 'automatique';
disposition.reglages.apparenceAuto = { mode: 'systeme' };
// Préférences retirées de l’interface : elles restent compatibles avec les anciennes dispositions.
disposition.reglages.equipements = { synology: 'NAS hérité' };
disposition.reglages.pastillesAppareils = { freebox: 'freebox', hp: 'hp' };
disposition.widgets['ctr-qbittorrent'].config.app = 'aucune';
disposition.widgets['catalogue-sonarr-essai'] = { type: 'prive-catalogue', label: 'Sonarr du catalogue', config: { service: 'sonarr' } };
disposition.pages.push({ id: 'page-recette-116', prive: true, elements: [
  { type: 'widget', id: 'catalogue-sonarr-essai', col: 0, lig: 0, w: 4, h: 2 },
] });
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(disposition));

let code;
const app = creerApplication({
  dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0', QBITTORRENT_USERNAME: secretServeur,
    // Seules les origines déclarées au serveur sont acceptées pour un service.
    QBITTORRENT_URL_ORIGINES: 'http://essai.invalid:8080' },
  journal(message) {
    code ??= /Code d'installation .* : ([A-Z0-9-]+)$/.exec(message)?.[1];
    journaux.push(message);
  },
  sourcesPrivees: { async lire(nom) {
    if (nom === 'conteneurs') return { demo: true, elements: [
      { nom: 'qbittorrent', etat: 'running' }, { nom: 'cross-seed', etat: 'exited' },
    ] };
    return { etat: 'ok' };
  } },
});

try {
  assert.ok((await app.auth.installer(code, compte.motDePasse, compte.utilisateur)).ok);
  if (captures) await mkdir(captures, { recursive: true });
  await avecChromium(navigateur, join(dossier, 'profil'), async (cdp, sur) => {
    sur('Runtime.exceptionThrown', ({ exceptionDetails }) => erreurs.push(exceptionDetails.text));
    sur('Fetch.requestPaused', async ({ requestId, request }) => {
      const url = new URL(request.url);
      try {
        if (url.origin !== origine) return await cdp('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
        const { method, headers, postData: body } = request;
        const voie = url.pathname.startsWith(cheminAcces);
        if (voie && method === 'POST') {
          postes.push([url.pathname, JSON.parse(body)]);
          await pause(650);
        }
        const rep = await viaMemoire(app.admin, url.pathname + url.search, { method, headers: { ...headers, host: url.host }, body });
        if (voie) {
          assert.ok(!rep.corps.includes(secretServeur), 'Le secret serveur reste dans le serveur');
          assert.ok(!rep.corps.includes(secretSaisi), 'Le secret du coffre ne ressort pas');
        }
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
    async function evaluer(expression) {
      const { result, exceptionDetails } = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    }
    async function attendre(expression) {
      for (let i = 0; i < 100; i++) {
        if (await evaluer(expression)) return;
        await pause(60);
      }
      throw new Error('Délai de la recette : ' + expression + ' ' + erreurs.join(', '));
    }
    const clic = (s) => evaluer(`document.querySelector(${JSON.stringify(s)}).click()`);
    const detail = '#reglages .ios-detail-contenu';
    const feuille = '.ios-feuille-acces[open]';
    const nom = detail + ' label.champ input';
    const cible = (id) => `[data-destination="conteneur-${id}"]`;
    const texte = (s) => evaluer(`document.querySelector(${JSON.stringify(s)})?.textContent`);
    const bouton = (libelle) => evaluer(`[...document.querySelectorAll(${JSON.stringify(detail + ' button')})].find(b => b.querySelector('.ios-titre')?.textContent === ${JSON.stringify(libelle)}).click()`);
    const dimensions = (width, height) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const theme = (sombre) => cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: sombre ? 'dark' : 'light' }] });
    async function capturer(fichier) {
      if (!captures) return;
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(captures, fichier + '.png'), Buffer.from(data, 'base64'));
    }
    const definir = (s, valeur) => evaluer(`document.querySelector(${JSON.stringify(s)}).value = ${JSON.stringify(valeur)}`);
    const changer = (s) => evaluer(`document.querySelector(${JSON.stringify(s)}).dispatchEvent(new Event('change', { bubbles: true }))`);
    const presence = (s) => `!!document.querySelector(${JSON.stringify(s)})`;
    const retour = () => clic('#reglages .ios-retour.sous');
    const dock = '#dock [data-systeme="reglages"]';
    await dimensions(1920, 1080);
    await theme(false);
    await cdp('Page.navigate', { url: origine });
    await attendre(presence(dock));
    const login = await evaluer(`fetch('/admin/api/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(${JSON.stringify(compte)}) }).then(r => r.status)`);
    assert.equal(login, 200);
    await cdp('Page.reload');
    await attendre(presence('body.session-ouverte ' + dock));
    await clic(dock);
    await attendre(presence('#reglages[open] .ios-titre-barre'));
    const general = await texte(detail);
    assert.doesNotMatch(general, /Nom du Synology|Box Internet|Commutateur|Imprimante réseau|Choisissez quelle icône affiche l’état de chaque appareil\./);
    assert.ok(!await evaluer(`document.querySelector(${JSON.stringify(detail)}).querySelector('input[aria-label="Nom du Synology"]')`));
    await clic('#ios-groupes [data-destination="conteneurs"]');
    await clic(cible('ctr-qbittorrent'));
    const etat = `document.querySelector(${JSON.stringify(detail)})?.textContent`;
    // Un accès donné par l’environnement du serveur est repris dans le coffre au démarrage : il s’affiche « Défini », masqué.
    await attendre(`[...document.querySelectorAll('${detail} button')].some(b => /^Utilisateur•+Défini$/.test(b.textContent)) && ${etat}?.includes('En marche')`);
    assert.doesNotMatch(await texte(detail), /Service \(API\)|Site de référence/);
    assert.ok((await texte(detail)).includes('Non défini'));

    for (const [largeur, hauteur] of [[1920, 1080], [1080, 1920]]) {
      await dimensions(largeur, hauteur);
      for (const sombre of [false, true]) {
        await theme(sombre);
        await attendre(`document.body.classList.contains('sombre') === ${sombre}`);
        await pause(400);
        const taille = largeur + 'x' + hauteur + (sombre ? '-sombre' : '-clair');
        assert.equal(await evaluer(`(() => { const n = document.querySelector(${JSON.stringify(detail)}); return n.scrollWidth - n.clientWidth; })()`), 0);
        await capturer(taille + '-fiche');
        await bouton('Utilisateur');
        await attendre(presence(feuille));
        assert.equal(await evaluer(`document.querySelector('${feuille} input').type`), 'password');
        assert.equal(await evaluer(`document.querySelector('${feuille} input').value`), '');
        assert.equal(await evaluer(`getComputedStyle(document.querySelector('${feuille}')).backgroundColor`), sombre ? 'rgb(34, 36, 43)' : 'rgb(240, 241, 246)');
        assert.ok(await evaluer(`(() => {
          const r = document.querySelector('${feuille}').getBoundingClientRect();
          return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
        })()`));
        await capturer(taille + '-feuille');
        await clic(feuille + ' .ios-acces-boutons button');
        await attendre('!' + presence(feuille));
        console.log(taille, 'fiche et feuille contrôlées');
      }
    }
    await bouton('Mot de passe');
    await definir(feuille + ' input', secretSaisi);
    // Modifier ou effacer une clé demande le mot de passe administrateur (compte fictif de la recette).
    const confirmation = feuille + ' input[aria-label="Mot de passe administrateur"]';
    await definir(confirmation, compte.motDePasse);
    await clic(feuille + ' button[type="submit"]');
    assert.equal(await evaluer(`document.querySelector('${feuille} input').value`), '');
    await attendre('!' + presence(feuille));
    await attendre(`[...document.querySelectorAll('${detail} button')].some(b => /^Mot de passe•+Défini$/.test(b.textContent))`);
    assert.ok(!(await evaluer('document.documentElement.outerHTML')).includes(secretSaisi));
    await bouton('Mot de passe');
    assert.equal(await evaluer(`document.querySelector('${feuille} input').value`), '');
    await definir(confirmation, compte.motDePasse);
    await clic(feuille + ' .ios-acces-effacer');
    await attendre('!' + presence(feuille));
    await attendre(`[...document.querySelectorAll('${detail} button')].some(b => b.textContent === 'Mot de passeNon défini')`);

    // Aide de la fenêtre « Adresse du service » (#870) : adresse du conteneur, origine à autoriser, clés à ressaisir.
    for (const [largeur, hauteur] of [[390, 844], [820, 1180], [1440, 900]]) {
      await dimensions(largeur, hauteur);
      for (const sombre of [false, true]) {
        await theme(sombre);
        await attendre(`document.body.classList.contains('sombre') === ${sombre}`);
        await bouton('Adresse du service');
        await attendre(presence(feuille));
        const aide = await texte(feuille + ' .ios-acces-aide');
        assert.match(aide, /http:\/\/nom-du-conteneur:port/);
        assert.match(aide, /QBITTORRENT_URL_ORIGINES dans iportail\.env, puis relancez Iportail/);
        assert.match(aide, /ancienne clé ne doit pas lui être envoyée sans votre accord/);
        assert.equal(await evaluer(`document.querySelector('${feuille} .ios-acces-aide a').rel`), 'noopener noreferrer');
        assert.equal(await evaluer(`(() => { const f = document.querySelector('${feuille}'); return f.scrollWidth - f.clientWidth; })()`), 0, 'aucun débordement horizontal');
        assert.equal(await evaluer(`document.activeElement === document.querySelector('${feuille} input')`), true, 'le focus est sur la saisie');
        await capturer(`adresse-service-${largeur}-${sombre ? 'sombre' : 'clair'}`);
        await clic(feuille + ' button[type="button"]');
        await attendre('!' + presence(feuille));
      }
    }
    await dimensions(1920, 1080);
    await theme(false);
    await bouton('Adresse du service');
    // Quand l’adresse change, le portail fait ressaisir les secrets qui partiraient vers elle.
    const ressaisir = async () => {
      await definir(feuille + ' .ios-acces-cles input', secretSaisi);
      await definir(confirmation, compte.motDePasse);
    };
    await definir(feuille + ' input', 'ftp://essai.invalid');
    await ressaisir();
    await clic(feuille + ' button[type="submit"]');
    await attendre(`document.querySelector('${feuille} [role=alert]')?.textContent === 'Adresse invalide (http ou https, sans identifiant)'`);
    await definir(feuille + ' input', 'http://essai.invalid:8080');
    await ressaisir();
    await clic(feuille + ' button[type="submit"]');
    await attendre('!' + presence(feuille));
    // L’adresse enregistrée reste masquée tant qu’on ne demande pas à voir les informations.
    await attendre(`[...document.querySelectorAll('${detail} button')].some(b => /^Adresse du service.*Défini$/.test(b.textContent))`);
    assert.ok(!(await texte(detail)).includes('essai.invalid'));
    assert.deepEqual(postes.map(([chemin]) => chemin), Array(4).fill(cheminAcces + '/qbittorrent'));
    assert.ok(postes[0][1].champs.motdepasse === secretSaisi && Object.keys(postes[0][1].champs).length === 1);
    assert.ok(postes[0][1].motDePasse === compte.motDePasse && postes[1][1].motDePasse === compte.motDePasse);
    assert.deepEqual(postes[1][1].supprimer, ['motdepasse']);
    assert.deepEqual(Object.keys(postes[3][1].champs).sort(), ['url', 'utilisateur']);
    assert.equal(postes[3][1].champs.url, 'http://essai.invalid:8080');
    const html = await evaluer('document.documentElement.outerHTML');
    assert.ok(!html.includes(secretSaisi) && !html.includes(secretServeur));
    assert.ok(!journaux.some((s) => s.includes(secretSaisi) || s.includes(secretServeur)));

    await definir(nom, 'Téléchargements essai');
    await changer(nom);
    await attendre(`document.querySelector('#reglages .ios-titre-barre')?.textContent === 'Téléchargements essai'`);
    const enregistree = await evaluer("fetch('/admin/api/disposition').then(r => r.json())");
    assert.deepEqual(enregistree.widgets['ctr-qbittorrent'], {
      ...disposition.widgets['ctr-qbittorrent'], label: 'Téléchargements essai',
    });
    assert.deepEqual(enregistree.reglages.equipements, { synology: 'NAS hérité' });
    assert.deepEqual(enregistree.reglages.pastillesAppareils, { freebox: 'freebox', hp: 'hp' });
    assert.ok(enregistree.pages.some((page) => page.elements.some(({ id }) => id === 'catalogue-sonarr-essai')));

    await retour();
    await attendre(presence('#ios-groupes [data-destination="appareils"]'));
    // Le service sans conteneur et les appareils ne sont pas des conteneurs : ils ont leur rubrique.
    assert.ok(!await evaluer(presence(cible('catalogue-sonarr-essai'))) && !await evaluer(presence(cible('app-imprimante'))));
    await clic('#ios-groupes [data-destination="appareils"]');
    await clic(cible('catalogue-sonarr-essai'));
    await attendre(`${etat}?.includes('Clé d’API')`);
    await bouton('Retirer le widget');
    await clic('.ios-feuille-actions[open] button[value="retirer"]');
    await attendre(`!${presence(cible('catalogue-sonarr-essai'))} && ${presence(cible('app-imprimante'))}`);
    await clic(cible('app-imprimante'));
    await attendre(`${etat}?.includes('Connexion au service')`);
    // L’imprimante ne propose plus de choix de source : seule son adresse se règle ici.
    assert.ok(!(await texte(detail)).includes('Source'));
    await definir(nom, 'Imprimante essai');
    await changer(nom);
    await attendre(`document.querySelector('#reglages .ios-titre-barre')?.textContent === 'Imprimante essai'`);
    await retour();
    await attendre(presence(cible('app-synology')));
    await clic(cible('app-synology'));
    await attendre(`${etat}?.includes('Mot de passe')`);
    await retour();
    await attendre(presence('#ios-groupes [data-destination="conteneurs"]'));
    await clic('#ios-groupes [data-destination="conteneurs"]');
    await clic(cible('ctr-cross-seed'));
    await attendre(`${etat}?.includes('Arrêté') && !${etat}?.includes('Chargement des accès')`);
    assert.ok(!(await texte(detail)).includes('Connexion au service'));
    await bouton('Retirer le widget');
    await clic('.ios-feuille-actions[open] button[value="retirer"]');
    await attendre(`!${presence(cible('ctr-cross-seed'))} && ${presence(cible('ctr-qbittorrent'))}`);
    const apres = await evaluer("fetch('/admin/api/disposition').then(r => r.json())");
    assert.equal(apres.widgets['catalogue-sonarr-essai'], undefined);
    assert.ok(!apres.pages.some((page) => page.elements.some(({ id }) => id === 'catalogue-sonarr-essai')));
    assert.deepEqual(apres.widgets['app-imprimante'], { ...disposition.widgets['app-imprimante'], label: 'Imprimante essai' });
    assert.deepEqual(erreurs, []);
    console.log('Écriture, effacement, refus, renommage, catalogue, appareils et retrait contrôlés.');
  });
} finally {
  await app.supervision.arreter();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
