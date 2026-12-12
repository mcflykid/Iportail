// Recette locale. PLAYWRIGHT_MODULE désigne une installation existante, hors du portail.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { Duplex } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { creerMoteur } from '../outils/actualites-volume.mjs';
import { creerCoffre } from '../server/prive/coffre.js';
import { exigerNavigateur, argumentsChromium } from '../outils/navigateur.mjs';
import { lireEntetes } from './entetes-http.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Réglages des Actualités', { playwright: true });

const { webkit, chromium, expect } = PLAYWRIGHT;
const avecChromium = process.env.NAVIGATEUR_ACTUALITES === 'chromium';
const dossier = await mkdtemp(join(tmpdir(), 'nexus-112-donnees-'));
const images = await mkdtemp(join(tmpdir(), 'nexus-112-captures-'));
const flux = 'https://journal.example/rss';
const urlAPI = '/admin/api/prive/actualites/';
const utilisateur = 'recette-actualites';
const motDePasse = randomBytes(24).toString('hex');
let navigateur, application, code, sansPort = false;

function dechunk(octets) {
  const morceaux = [];
  let debut = 0;
  while (debut < octets.length) {
    const fin = octets.indexOf('\r\n', debut);
    const taille = Number.parseInt(octets.toString('ascii', debut, fin), 16);
    if (!taille) break;
    debut = fin + 2;
    morceaux.push(octets.subarray(debut, debut + taille));
    debut += taille + 2;
  }
  return Buffer.concat(morceaux);
}

async function repondreSansPort(route) {
  // Même serveur HTTP et mêmes cookies, avec le transport local remplacé par un flux mémoire.
  const requete = route.request();
  const entetes = await requete.allHeaders();
  const url = new URL(requete.url());
  const corps = requete.postDataBuffer() ?? Buffer.alloc(0);
  const reponse = [];
  const socket = new Duplex({ read() {}, write(bloc, _, fin) { reponse.push(bloc); fin(); } });
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
  const fin = once(socket, 'finish');
  application.admin.emit('connection', socket);
  delete entetes['transfer-encoding'];
  const champs = Object.entries({ ...entetes, host: url.host, connection: 'close', 'content-length': corps.length });
  socket.push(Buffer.from([
    requete.method() + ' ' + url.pathname + url.search + ' HTTP/1.1',
    ...champs.map(([n, v]) => n + ': ' + v), '', '',
  ].join('\r\n')));
  if (corps.length) socket.push(corps);
  await fin;
  socket.destroy();
  const brut = Buffer.concat(reponse);
  const separation = brut.indexOf('\r\n\r\n');
  const [ligne, ...lignes] = brut.toString('latin1', 0, separation).split('\r\n');
  // Plusieurs Set-Cookie (session et appareil de confiance) : aucun n’est perdu.
  const headers = lireEntetes(lignes);
  const donnees = brut.subarray(separation + 4);
  const body = headers['transfer-encoding'] === 'chunked' ? dechunk(donnees) : donnees;
  delete headers['transfer-encoding'];
  delete headers.connection;
  await route.fulfill({ status: Number(ligne.split(' ')[1]), headers, body });
}
try {
  const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  disposition.reglages.apparence = 'automatique';
  disposition.reglages.apparenceAuto = { mode: 'systeme' };
  disposition.reglages.accessibilite = { tailleTexte: 140 };
  disposition.pages = [{ id: 'essai-actualites', prive: false, elements: [
    { type: 'systeme', id: 'actualites', col: 0, lig: 0, w: 1, h: 1 },
  ] }];
  await writeFile(join(dossier, 'disposition.json'), JSON.stringify(disposition));
  const miniature = await readFile(new URL('../assets/fond/accueil.jpg', import.meta.url));
  const collecter = async (url) => {
    if (url === flux) throw new Error('Collecte indisponible simulée.');
    const articles = ['Balades sur le littoral', 'Les oiseaux de la rade', 'Lumière sur les îles',
      'Une promenade à vélo', 'Deux parcs à découvrir'].map((titre, i) =>
      `<item><title>${titre}</title><link>https://journal.example/littoral-${i}</link>
      ${i === 0 ? '<enclosure type="image/jpeg" url="https://illustrations.example/ile.jpg"/>' : ''}
      <description><![CDATA[<p>Le littoral se découvre au fil des saisons.</p><p>Une seconde promenade longe la rade.</p>]]></description>
      <pubDate>${new Date(Date.now() - i * 3600000).toUTCString()}</pubDate></item>`).join('');
    return { url, texte: '<rss version="2.0"><channel>' + articles + '</channel></rss>' };
  };
  const moteur = creerMoteur({ dossier, telecharger: collecter });
  moteur.abonner([{ url: flux, titre: 'Journal de recette', categorie: 'Sciences' }]);
  const journalLittoral = 'Littoral';
  const littoral = moteur.abonner([{ url: 'https://journal.example/littoral.rss', titre: journalLittoral, categorie: 'Nature' }])
    .find((s) => s.titre === journalLittoral);
  const relire = () => creerMoteur({ dossier, coffre: creerCoffre({ dossier, env: {} }), telecharger: collecter });
  application = creerApplication({
    dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0' },
    journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; },
    actualites: {
      telecharger: collecter,
      resoudre: async () => [{ address: '8.8.8.8', family: 4 }],
      telechargerImage: async () => ({ type: 'image/jpeg', octets: miniature }),
      decouvrir: async (url) => {
        if (!url.includes('/nouveau')) throw Object.assign(new Error('Aucun flux trouvé.'), { statut: 422 });
        return { url, titre: 'Nouveau journal', articles: [{ titre: '<b>Un article de recette</b>' }] };
      },
    },
  });
  assert.ok((await application.auth.installer(code, motDePasse, utilisateur)).ok);
  application.admin.listen(0, '127.0.0.1');
  try { await once(application.admin, 'listening'); }
  catch (erreur) {
    if (erreur.code !== 'EPERM') throw erreur;
    sansPort = true;
    Object.defineProperty(application.admin, 'listening', { value: true, configurable: true });
    application.admin.emit('listening');
    console.log('Écoute locale refusée. Recette avec le serveur HTTP en mémoire.');
  }
  const origine = 'http://127.0.0.1:' + (application.admin.address()?.port ?? 8081);
  const scenarios = [
    [1920, 1080, 'light'], [1920, 1080, 'dark'], [1080, 1920, 'light'], [1080, 1920, 'dark'],
    [820, 1180, 'light'], [820, 1180, 'dark'],
    [390, 844, 'light'], [390, 844, 'dark'],
  ];
  for (const [largeur, hauteur, theme] of scenarios) {
    const taille = largeur + 'x' + hauteur + '-' + theme;
    navigateur = await (avecChromium
      ? chromium.launch({ executablePath: process.env.CHROMIUM_BIN, args: argumentsChromium() })
      : webkit.launch());
    const contexte = await navigateur.newContext({
      viewport: { width: largeur, height: hauteur }, colorScheme: theme, reducedMotion: 'reduce', hasTouch: largeur <= 820,
    });
    try {
      const page = await contexte.newPage();
      // La feuille « Depuis votre dernière visite » (journal, #532) peut s’ouvrir après la connexion, par-dessus le portail :
      // la recette la referme dès qu’elle gêne une action (elle n’est pas l’objet de cette recette).
      await page.addLocatorHandler(page.locator('dialog.nouveautes-feuille[open]'),
        (feuille) => feuille.getByRole('button', { name: 'J’ai vu' }).click());
      const erreurs = [];
      page.on('pageerror', (erreur) => erreurs.push(erreur.message));
      if (sansPort) await page.route(origine + '/**', repondreSansPort);
      await page.goto(origine);
      const app = page.locator('.actualites-fenetre[open]');
      const lancer = () => page.locator('#pages .element[data-systeme="actualites"]').click();
      const rubriques = () => largeur < hauteur ? app.getByRole('button', { name: '‹ Rubriques' }).click() : Promise.resolve();
      const accueillir = () => app.getByRole('navigation').getByRole('button', { name: 'Aujourd’hui' }).click();
      const carteLittoral = page.locator('.actualites-article').filter({ hasText: 'Balades sur le littoral' });
      const article = app.locator(carteLittoral);
      await lancer();
      await expect(article).toBeVisible();
      await expect(app.getByRole('heading', { name: 'Aujourd’hui' })).toBeVisible();
      assert.equal(await app.evaluate((e) => getComputedStyle(e).colorScheme), theme);
      assert.equal(await app.evaluate((e) => getComputedStyle(e).outlineStyle), 'none');
      assert.equal(await app.getByRole('navigation').isVisible(), largeur > hauteur);
      assert.doesNotMatch(await app.textContent(), /Suivi|Non lus|Favori|OPML|Ajouter|Marquer|Réglages/);
      assert.doesNotMatch(await app.textContent(), /Vues enregistrées|Enregistrer cette vue/);
      assert.equal(await app.locator('.actualites-suivi, [data-action], [data-lu]').count(), 0);
      for (const cible of [app.locator('.actualites-contenu'), app.locator('.actualites-grille')]) {
        assert.ok(await cible.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
      }
      await expect.poll(() => article.locator('img').evaluate((e) => e.naturalWidth)).toBeGreaterThan(0);
      await page.screenshot({ animations: 'disabled', path: join(images, taille + '-visiteur.png') });
      await rubriques();
      await app.getByRole('navigation').getByRole('button', { name: 'Nature' }).click();
      await expect(app.getByRole('heading', { name: 'Nature', exact: true })).toBeVisible();
      const ouvrirRecherche = async () => {
        await rubriques();
        await app.getByRole('button', { name: 'Rechercher', exact: true }).click();
      };
      await ouvrirRecherche();
      const recherche = app.getByRole('searchbox', { name: 'Rechercher dans les articles' });
      await recherche.fill('DECOUVRE AU FIL');
      await expect(app.locator('.actualites-contenu [role=status]').first()).toHaveText('5 résultats');
      await expect(recherche).toBeFocused();
      const effacer = app.getByRole('button', { name: 'Effacer la recherche' });
      assert.ok(await effacer.evaluate((e) => e.offsetWidth >= 44 && e.offsetHeight >= 44));
      await recherche.fill('Sans résultat');
      await recherche.press('Enter');
      await expect(app.getByText('Aucun résultat dans cette sélection.')).toBeVisible();
      await ouvrirRecherche();
      await page.screenshot({ animations: 'disabled', path: join(images, taille + '-recherche.png') });
      if (largeur < 600) await effacer.tap();
      else await page.keyboard.press('Escape');
      await expect(recherche).toBeFocused();
      await expect(recherche).toHaveValue('');
      await recherche.press('Enter');
      await expect(article).toBeVisible();
      const lecteur = app.locator('.actualites-lecteur');
      if (largeur >= 600) {
        await article.focus();
        await page.keyboard.press('Enter');
        const titreArticle = lecteur.getByRole('heading', { name: 'Balades sur le littoral' });
        await expect(titreArticle).toBeFocused();
        assert.equal(await titreArticle.evaluate((e) => getComputedStyle(e).outlineStyle), 'none');
        await expect(lecteur.getByText('Le littoral se découvre au fil des saisons.')).toBeVisible();
        assert.doesNotMatch(await lecteur.textContent(), /Favori|Marquer/);
        assert.ok(await lecteur.evaluate((e) => e.clientWidth <= 680 && e.scrollWidth <= e.clientWidth + 1));
        assert.equal(await lecteur.locator('p').first().evaluate((e) => Math.round(parseFloat(getComputedStyle(e).fontSize) * 10) / 10), 25.2);
        await page.screenshot({ animations: 'disabled', path: join(images, taille + '-lecteur.png') });
        await lecteur.getByRole('button', { name: 'Retour aux articles' }).click();
        await expect(article).toBeFocused();
        await rubriques();
        await app.getByRole('navigation').getByRole('button', { name: 'Littoral' }).click();
        await expect(app.getByRole('heading', { name: 'Littoral', exact: true })).toBeVisible();
      }
      await page.keyboard.press('Escape');
      await expect(app).toHaveCount(0);

      const identification = await page.evaluate(async (data) => (await fetch('/admin/api/connexion', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      })).status, { utilisateur, motDePasse });
      assert.equal(identification, 200);
      await page.goto(origine);
      const body = page.locator('body');
      await expect(body).toHaveClass(/session-ouverte/);
      assert.equal(await body.evaluate((e) => e.classList.contains('sombre')), theme === 'dark');
      await lancer();
      await expect(article).toBeVisible();
      const navigation = app.getByRole('navigation', { name: 'Navigation des actualités' });
      if (largeur < 600) {
        const actions = app.getByRole('button', { name: 'Actions pour Balades sur le littoral' });
        const autres = app.getByRole('button', { name: 'Actions pour Les oiseaux de la rade' });
        const oiseau = app.locator('.actualites-article').filter({ hasText: 'Les oiseaux de la rade' });
        const ecritures = [];
        const compter = (requete) => {
          if (requete.method() === 'POST' && new URL(requete.url()).pathname.startsWith(urlAPI + 'article/')) {
            ecritures.push(requete);
          }
        };
        page.on('request', compter);
        const geste = async (cible, clientX, clientY, fin = 'pointerup') => {
          const base = { pointerType: 'touch', isPrimary: true, pointerId: 1, bubbles: true };
          await cible.dispatchEvent('pointerdown', { ...base, clientX: 120, clientY: 10 });
          await cible.dispatchEvent(fin, { ...base, clientX, clientY });
        };
        await geste(article, 110, 110);
        await geste(article, 25, 10, 'pointercancel');
        await expect(actions).toHaveAttribute('aria-expanded', 'false');
        await geste(article, 25, 10);
        await expect(actions).toHaveAttribute('aria-expanded', 'true');
        await article.dispatchEvent('click', { detail: 1, bubbles: true, cancelable: true });
        await expect(lecteur).toBeHidden();
        await geste(oiseau, 25, 10);
        await expect(actions).toHaveAttribute('aria-expanded', 'false');
        await expect(autres).toHaveAttribute('aria-expanded', 'true');
        assert.equal(ecritures.length, 0);

        await actions.press('Enter');
        const ligne = app.locator('.actualites-ligne').filter({ has: carteLittoral });
        const favori = ligne.getByRole('button', { name: /^(?:☆|★) Favori$/ });
        await expect(actions).toHaveAttribute('aria-expanded', 'true');
        await expect(favori).toBeVisible();
        await expect(favori).toHaveAttribute('aria-pressed', 'false');
        await favori.focus({ timeout: 5000 });
        await page.keyboard.press('Escape');
        await expect(actions).toBeFocused();
        await expect(favori).toBeHidden();
        await actions.press('Enter');
        await expect(favori).toBeVisible();
        await favori.press('Enter');
        await expect(actions).toBeFocused();
        await expect(actions).toHaveAttribute('aria-expanded', 'false');
        assert.equal(ecritures.length, 1);

        await rubriques();
        await navigation.getByRole('button', { name: 'Favoris', exact: true }).click();
        await expect(article).toBeVisible();
        await actions.press('Enter');
        await expect(favori).toHaveAttribute('aria-pressed', 'true');
        await favori.press('Enter');
        await expect(article).toHaveCount(0);
        await expect(app.getByRole('heading', { name: 'Favoris' })).toBeFocused();
        await rubriques();
        await navigation.getByRole('button', { name: 'Non lus', exact: true }).click();
        await expect(article).toBeVisible();
        await actions.press('Enter');
        await ligne.getByRole('button', { name: 'Marquer comme lu', exact: true }).press('Enter');
        await expect(article).toHaveCount(0);
        await expect(app.getByRole('heading', { name: 'Non lus' })).toBeFocused();
        await rubriques();
        await accueillir();
        await expect(article).toHaveAttribute('data-lu', 'true');
        await actions.press('Enter');
        await ligne.getByRole('button', { name: 'Marquer comme non lu', exact: true }).press('Enter');
        await expect(article).toHaveAttribute('data-lu', 'false');
        assert.equal(ecritures.length, 4);
        page.off('request', compter);
      }
      const nature = navigation.getByRole('button', { name: 'Nature', exact: true });
      if (largeur <= 820) {
        const declencheur = app.getByRole('button', { name: '‹ Rubriques', exact: true });
        const titreListe = app.getByRole('heading', { name: 'Nature', exact: true });
        const requeteNature = (url) => url.pathname === urlAPI + 'articles' && url.searchParams.get('categorie') === 'Nature';
        await page.route(requeteNature, (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });

        await declencheur.press('Enter');
        await expect(navigation.getByRole('button', { name: 'Aujourd’hui', pressed: true })).toBeFocused();
        await nature.press('Enter');
        await expect(app.getByRole('status')).toHaveText('Articles indisponibles.');
        await app.getByRole('button', { name: 'Réessayer', exact: true }).press('Enter');
        await expect(titreListe).toBeFocused();
        await expect(article).toBeVisible();

        const zoneDefilement = app.locator('.actualites-contenu');
        await article.evaluate((carte) => {
          const zone = carte.closest('.actualites-contenu');
          zone.scrollTop = 120;
          // La mise au point de la carte peut déplacer la liste avant le clic.
          carte.addEventListener('click', () => {
            zone.dataset.positionActivation = String(zone.scrollTop);
          }, { capture: true, once: true });
        });
        await article.press('Enter');
        await expect(lecteur.getByRole('heading', { name: 'Balades sur le littoral' })).toBeFocused();
        const positionActivation = await zoneDefilement.getAttribute('data-position-activation');
        assert.notEqual(positionActivation, null);
        await lecteur.getByRole('button', { name: 'Retour aux articles', exact: true }).press('Enter');
        await expect(titreListe).toBeVisible();
        await expect(article).toBeFocused();
        await expect.poll(() => zoneDefilement.evaluate((zone) => zone.scrollTop)).toBe(Number(positionActivation));
        // Ouvrir l’article l’a marqué comme lu (#744) : la carte porte la pastille, puis le menu « ⋯ » le remet en non lu.
        await expect(article).toHaveAttribute('data-lu', 'true');
        await expect(article.locator('.actualites-deja-lu')).toBeVisible();
        await app.getByRole('button', { name: 'Actions pour Balades sur le littoral' }).click();
        await app.getByRole('button', { name: 'Marquer comme non lu', exact: true }).click();
        await expect(article).toHaveAttribute('data-lu', 'false');
        await expect(article.locator('.actualites-deja-lu')).toHaveCount(0);
        await declencheur.press('Enter');
        await expect(nature).toHaveAttribute('aria-pressed', 'true');
        await expect(nature).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(navigation).toBeHidden();
        await expect(declencheur).toBeFocused();
      } else {
        await rubriques();
        await nature.click();
      }
      await rubriques();
      await app.getByRole('navigation').getByRole('button', { name: 'Littoral' }).click();
      await rubriques();
      await app.getByRole('navigation').getByRole('button', { name: 'Non lus' }).click();
      await ouvrirRecherche();
      await recherche.fill('OISEAUX');
      await recherche.press('Enter');
      await expect(app.locator('.actualites-article').filter({ hasText: 'Les oiseaux de la rade' })).toBeVisible();
      await expect(article).toHaveCount(0);
      await app.locator('.actualites-plus').click();
      const enregistrerVue = app.getByRole('button', { name: 'Enregistrer cette vue' });
      if (largeur < 600) await enregistrerVue.tap();
      else { await enregistrerVue.focus(); await page.keyboard.press('Enter'); }
      const enregistrer = app.getByRole('dialog', { name: 'Enregistrer la vue' });
      const nomVue = enregistrer.getByRole('textbox', { name: 'Nom de la vue' });
      await expect(nomVue).toBeFocused();
      await nomVue.fill('Veille littoral');
      assert.ok(await enregistrer.evaluate((e) => {
        const r = e.getBoundingClientRect();
        return e.scrollWidth <= e.clientWidth + 1
          && Math.abs(r.left + r.width / 2 - innerWidth / 2) <= 2
          && Math.abs(r.top + r.height / 2 - innerHeight / 2) <= 2;
      }), 'la boîte de dialogue est centrée et son contenu tient dans sa largeur');
      await page.screenshot({ animations: 'disabled', path: join(images, taille + '-vue.png') });
      if (largeur < 600) await enregistrer.getByRole('button', { name: 'Enregistrer' }).tap();
      else await page.keyboard.press('Enter');
      await expect(app.getByRole('heading', { name: 'Veille littoral', exact: true })).toBeVisible();
      await page.reload();
      await lancer();
      await rubriques();
      const groupeVues = app.getByRole('group', { name: 'Vues enregistrées' });
      await groupeVues.getByRole('button', { name: 'Veille littoral' }).click();
      await expect(app.locator('.actualites-recherche input')).toHaveValue('OISEAUX');
      await app.locator('.actualites-plus').click();
      await expect(app.locator('.actualites-article').filter({ hasText: 'Les oiseaux de la rade' })).toBeVisible();
      await expect(article).toHaveCount(0);
      await app.getByRole('button', { name: 'Renommer la vue' }).click();
      const renommer = app.getByRole('dialog', { name: 'Renommer la vue' });
      await renommer.getByRole('textbox', { name: 'Nom de la vue' }).fill('Oiseaux du littoral');
      await renommer.getByRole('button', { name: 'Enregistrer' }).click();
      await expect(app.getByRole('heading', { name: 'Oiseaux du littoral', exact: true })).toBeVisible();
      const supprimerVue = app.getByRole('button', { name: 'Supprimer la vue' });
      const confirmation = app.getByRole('dialog', { name: 'Supprimer « Oiseaux du littoral » ?' });
      await supprimerVue.click();
      await expect(confirmation.getByRole('button', { name: 'Annuler' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(supprimerVue).toBeFocused();
      await supprimerVue.click();
      await confirmation.getByRole('button', { name: 'Supprimer', exact: true }).click();
      await expect(enregistrerVue).toBeFocused();
      await expect(groupeVues).toHaveCount(0);
      await rubriques();
      await expect(recherche).toHaveValue('OISEAUX');
      await effacer.click();
      await expect(recherche).toHaveValue('');
      await recherche.press('Enter');
      await expect(article).toBeVisible();
      await rubriques();
      await app.getByRole('navigation').getByRole('button', { name: 'Suivi' }).click();
      const suivi = app.locator('.actualites-reglages');
      const importer = suivi.getByRole('button', { name: 'Importer des abonnements (OPML)' });
      const urlImportee = 'https://migration.example/rss';
      const fichierOpml = Buffer.from(`<opml><body><outline text="Culture &amp; société">
        <outline text="Déjà présent" xmlUrl="${flux}"/>
        <outline text="Journal de migration" xmlUrl="${urlImportee}"/>
        <outline text="Copie" xmlUrl="${urlImportee}#copie"/>
        </outline></body></opml>`);
      async function previsualiserOpml() {
        await importer.click();
        await expect(suivi.getByRole('heading', { name: 'Importer un fichier OPML' })).toBeFocused();
        const fichier = suivi.getByLabel('Fichier OPML', { exact: true });
        await fichier.setInputFiles({ name: 'abonnements.opml', mimeType: 'application/xml', buffer: fichierOpml });
        await suivi.getByRole('button', { name: 'Afficher l’aperçu' }).click();
        await expect(suivi.getByRole('heading', { name: 'Aperçu des chaînes' })).toBeFocused();
        await expect(suivi.getByText('Culture & société · Déjà suivie')).toBeVisible();
        await expect(suivi.getByText('1 doublon dans le fichier.')).toBeVisible();
        await expect(suivi.getByText('Journal de migration')).toBeVisible();
        assert.ok(await fichier.evaluate((e) => e.offsetHeight >= 44 && e.scrollWidth <= e.clientWidth + 1));
        assert.ok(await suivi.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
      }
      await previsualiserOpml();
      assert.equal(relire().reglages().sources.some((s) => s.url === urlImportee), false);
      await suivi.getByRole('button', { name: 'Annuler', exact: true }).click();
      await expect(importer).toBeFocused();
      assert.equal(relire().reglages().sources.some((s) => s.url === urlImportee), false);
      await previsualiserOpml();
      await page.screenshot({ animations: 'disabled', path: join(images, taille + '-opml.png') });
      const confirmerOpml = suivi.getByRole('button', { name: 'Importer 1 chaîne' });
      if (largeur < 600) await confirmerOpml.tap();
      else { await confirmerOpml.focus(); await page.keyboard.press('Enter'); }
      await expect(suivi.getByText('1 chaîne ajoutée dans Suivi.', { exact: true })).toBeVisible();
      await expect(suivi.getByRole('button', { name: /Journal de migration.*Masqué/ })).toBeVisible();
      const importee = relire().reglages().sources.find((s) => s.url === urlImportee);
      assert.ok(importee && !importee.visible && importee.categorie === 'Culture & société');
      const retire = await page.evaluate(async (id) => {
        const { csrf } = await fetch('/admin/api/etat').then(r => r.json());
        const reponse = await fetch('/admin/api/prive/actualites/sources/' + id + '/supprimer', {
          method: 'POST', headers: { 'X-CSRF': csrf, 'Content-Type': 'application/json' }, body: '{}',
        });
        return reponse.status;
      }, importee.id);
      assert.equal(retire, 200);
      if (largeur < 600) {
        await suivi.getByRole('button', { name: /Journal de recette/ }).tap();
        const categorieMobile = suivi.getByRole('button', { name: /^Catégorie/ });
        await categorieMobile.tap();
        const natureMobile = suivi.getByRole('radio', { name: 'Nature' });
        await natureMobile.tap();
        await expect(natureMobile).toHaveAttribute('aria-checked', 'true');
        const choisirMobile = suivi.getByRole('button', { name: 'Choisir', exact: true });
        assert.ok(await choisirMobile.evaluate((e) => e.offsetHeight >= 44 && e.scrollWidth <= e.clientWidth + 1));
        await suivi.getByRole('button', { name: 'Retour à Journal de recette' }).tap();
        await expect(categorieMobile).toHaveText(/Sciences/);
        assert.deepEqual(erreurs, []);
        console.log(taille + ' recherche, vues, import OPML et catégorie tactiles OK');
        continue;
      }
      await rubriques();
      await accueillir();
      await expect(article).toBeVisible();
      const idArticle = await article.getAttribute('data-article');
      await article.click();
      // Ouvrir un article le marque comme lu (#744) : le serveur l’enregistre, puis le lecteur propose « Marquer non lu ».
      await expect(lecteur.getByRole('button', { name: 'Marquer non lu', exact: true })).toBeVisible();
      await expect.poll(() => relire().lire(idArticle).lu).toBe(true);
      await lecteur.getByRole('button', { name: 'Marquer non lu', exact: true }).focus();
      await page.keyboard.press('Enter');
      await expect(lecteur.getByRole('button', { name: 'Marquer lu', exact: true })).toBeFocused();
      await expect.poll(() => relire().lire(idArticle).lu).toBe(false);
      await page.keyboard.press('Enter');
      await expect(lecteur.getByRole('button', { name: 'Marquer non lu', exact: true })).toBeFocused();
      const favori = lecteur.getByRole('button', { name: /Favori/ });
      await favori.click();
      await expect(favori).toHaveAttribute('aria-pressed', 'true');
      await favori.click();
      await expect(favori).toHaveAttribute('aria-pressed', 'false');
      await lecteur.getByRole('button', { name: 'Marquer non lu' }).click();
      await expect(lecteur.getByRole('button', { name: 'Marquer lu' })).toBeVisible();
      // Pendant la lecture, « Retour » est la seule sortie en étroit : les rubriques se rouvrent depuis la liste.
      await lecteur.getByRole('button', { name: 'Retour aux articles' }).click();
      await expect(article).toBeVisible();
      await rubriques();
      await app.getByRole('navigation').getByRole('button', { name: 'Suivi' }).click();
      const gestionApp = app.locator('.actualites-reglages');
      await expect(gestionApp.getByRole('button', { name: 'Ajouter une chaîne' })).toBeVisible();
      await page.screenshot({ animations: 'disabled', path: join(images, taille + '-suivi.png') });
      const statut = gestionApp.getByRole('status');
      const journal = gestionApp.getByRole('button', { name: /Journal de recette/ });
      const sujet = gestionApp.getByRole('button', { name: 'Sciences', exact: true });
      await sujet.click();
      const affichageSujet = gestionApp.getByRole('switch', { name: 'Afficher dans Actualités' });
      await affichageSujet.click();
      await expect(statut).toHaveText('Enregistré.');
      assert.equal(relire().reglages().categories.find((c) => c.nom === 'Sciences').visible, false);
      await affichageSujet.click();
      await expect(statut).toHaveText('Enregistré.');
      await gestionApp.getByRole('button', { name: 'Retour à Suivi' }).click();
      await journal.focus();
      await page.keyboard.press('Enter');
      await expect(gestionApp.getByRole('heading', { name: 'Journal de recette' })).toBeFocused();
      const visible = gestionApp.getByRole('switch', { name: 'Afficher dans Actualités' });
      const suspendu = gestionApp.getByRole('switch', { name: 'Suspendre la collecte' });
      await expect(gestionApp.getByText('Adresse du flux')).toBeVisible();
      await expect(gestionApp.getByText('Dernière collecte')).toBeVisible();
      await visible.click();
      await expect(statut).toHaveText('Enregistré.');
      await suspendu.click();
      await expect(statut).toHaveText('Enregistré.');
      assert.equal(relire().reglages().sources.find((s) => s.titre === 'Journal de recette').suspendu, true);
      await suspendu.click();
      await expect(statut).toHaveText('Enregistré.');
      await visible.click();
      await expect(statut).toHaveText('Enregistré.');
      const categorie = gestionApp.getByRole('button', { name: /^Catégorie/ });
      await categorie.click();
      // #563 : les catégories forment un radiogroup nommé ; « Nouvelle catégorie… » reste un bouton hors du groupe ; pas d’aria-pressed.
      const categories = gestionApp.getByRole('radiogroup', { name: 'Catégories' });
      await expect(categories.locator('[role="radio"][aria-checked="true"]')).toHaveCount(1);
      assert.equal(await categories.getByRole('button', { name: 'Nouvelle catégorie…' }).count(), 0, 'action hors du radiogroup');
      assert.equal(await gestionApp.locator('[role="radio"][aria-pressed]').count(), 0, 'pas d’aria-pressed sur un radio');
      const radioNature = categories.getByRole('radio', { name: 'Nature' });
      const radioSciences = categories.getByRole('radio', { name: 'Sciences' });
      if (avecChromium) await page.keyboard.press('Tab');
      else await radioSciences.focus();
      await expect(radioSciences).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(radioSciences).toHaveAttribute('aria-checked', 'false');
      await page.keyboard.press('Home');
      await expect(categories.getByRole('radio', { name: 'Sans catégorie' })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      const optionSuivante = categories.getByRole('radio').nth(1);
      await expect(optionSuivante).toBeFocused();
      await expect(optionSuivante).toHaveAttribute('aria-checked', 'true');
      assert.equal(await categories.getByRole('radio').evaluateAll((radios) => radios.filter((r) => r.tabIndex === 0).length), 1);
      assert.equal(await optionSuivante.evaluate((r) => r.tabIndex), 0);
      if (avecChromium) {
        await page.keyboard.press('Tab');
        await expect(gestionApp.getByRole('button', { name: 'Nouvelle catégorie…' })).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(optionSuivante).toBeFocused();
      }
      assert.equal(relire().reglages().sources.find((s) => s.titre === 'Journal de recette').categorie, 'Sciences');
      await gestionApp.getByRole('button', { name: 'Retour à Journal de recette' }).click();
      await expect(categorie).toBeFocused();
      await expect(categorie).toContainText('Sciences');
      await categorie.click();
      await radioNature.click();
      await expect(radioNature).toHaveAttribute('aria-checked', 'true');
      await gestionApp.getByRole('button', { name: 'Choisir', exact: true }).press('Enter');
      await expect(categorie).toBeFocused();
      assert.equal(relire().reglages().sources.find((s) => s.titre === 'Journal de recette').categorie, 'Nature');
      await categorie.click();
      await gestionApp.getByRole('button', { name: 'Nouvelle catégorie…' }).click();
      await gestionApp.getByRole('textbox', { name: 'Nom' }).fill('Sciences');
      await gestionApp.getByRole('button', { name: 'Choisir' }).click();
      await expect(categorie).toBeFocused();
      const supprimer = gestionApp.getByRole('button', { name: 'Ne plus suivre' });
      await supprimer.click();
      const feuille = gestionApp.getByRole('dialog', { name: 'Supprimer « Journal de recette » ?' });
      await expect(feuille.getByRole('button', { name: 'Annuler' })).toBeFocused();
      assert.ok(await feuille.evaluate((e) => e.matches(':modal') && e.getBoundingClientRect().bottom <= innerHeight));
      await page.screenshot({ animations: 'disabled', path: join(images, taille + '-suppression.png') });
      await page.keyboard.press('Escape');
      await expect(feuille).toHaveCount(0);
      await expect(supprimer).toBeFocused();
      await gestionApp.getByRole('button', { name: 'Retour à Suivi' }).click();
      await expect(journal).toBeFocused();
      await expect(gestionApp.getByRole('link', { name: /OPML/ })).toBeVisible();
      const exporte = await page.evaluate(async (url) => (await fetch(url)).text(), urlAPI + 'abonnements.opml');
      assert.match(exporte, /Journal de recette/);
      await app.locator('.actualites-suivi').getByRole('button', { name: 'Modifier', exact: true }).click();
      const index = relire().reglages().sources.findIndex((s) => s.id === littoral.id);
      const deplacer = gestionApp.getByRole('button', { name: index === 0 ? 'Descendre « Littoral »' : 'Monter « Littoral »' });
      await deplacer.click();
      await expect(gestionApp.getByRole('status')).toHaveText('Enregistré.');
      assert.equal(relire().reglages().sources.findIndex((s) => s.id === littoral.id), 1 - index);
      await app.getByRole('button', { name: 'Terminer', exact: true }).click();
      await gestionApp.getByRole('button', { name: 'Ajouter une chaîne' }).click();
      const adresse = gestionApp.getByRole('textbox', { name: 'Adresse du flux ou du site' });
      await expect(adresse).toBeFocused();
      await adresse.fill('https://journal.example/absent');
      await gestionApp.getByRole('button', { name: 'Vérifier' }).click();
      await expect(gestionApp.getByRole('alert')).toContainText('Aucun flux trouvé.');
      await adresse.fill('https://journal.example/nouveau');
      await adresse.press('Enter');
      const nom = gestionApp.getByRole('textbox', { name: 'Nom' });
      await expect(nom).toBeFocused();
      await expect(gestionApp.getByText('<b>Un article de recette</b>')).toBeVisible();
      await page.screenshot({ animations: 'disabled', path: join(images, taille + '-apercu.png') });
      await nom.fill('Flux ajouté pour la recette');
      await categorie.click();
      const radioSansCategorie = categories.getByRole('radio', { name: 'Sans catégorie' });
      if (avecChromium) await page.keyboard.press('Tab');
      else await radioSansCategorie.focus();
      await expect(radioSansCategorie).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(optionSuivante).toBeFocused();
      await page.keyboard.press('ArrowDown');
      const nomCategorieAjoutee = relire().reglages().categories.at(-1).nom;
      const derniereOption = categories.getByRole('radio', { name: nomCategorieAjoutee });
      await expect(derniereOption).toBeFocused();
      await expect(derniereOption).toHaveAttribute('aria-checked', 'true');
      await gestionApp.getByRole('button', { name: 'Choisir', exact: true }).press('Space');
      await expect(categorie).toBeFocused();
      await expect(categorie).toContainText(nomCategorieAjoutee);
      await gestionApp.getByRole('button', { name: 'Ajouter', exact: true }).click();
      const ajoute = gestionApp.getByRole('button', { name: /Flux ajouté pour la recette/ });
      await expect(ajoute).toBeVisible();
      assert.equal(relire().reglages().sources.find((s) => s.titre === 'Flux ajouté pour la recette')?.categorie, nomCategorieAjoutee);
      await ajoute.click();
      await gestionApp.getByRole('button', { name: 'Ne plus suivre' }).click();
      await gestionApp.getByRole('dialog').getByRole('button', { name: 'Ne plus suivre' }).click();
      await expect(ajoute).toHaveCount(0);
      assert.equal(relire().reglages().sources.length, 2);
      await rubriques();
      await accueillir();
      await expect(app.getByRole('heading', { name: 'Aujourd’hui' })).toBeVisible();
      assert.deepEqual(erreurs, []);
      console.log(taille + ' OK');
    } finally { await navigateur.close(); }
  }
  console.log('Captures : ' + images);
} finally {
  await navigateur?.close();
  if (sansPort) {
    delete application.admin.listening;
    application.admin.emit('close');
  } else if (application?.admin.listening) {
    const fin = once(application.admin, 'close');
    application.admin.closeAllConnections();
    application.admin.close();
    await fin;
  }
  await application?.supervision.arreter();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
