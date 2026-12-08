// Captures du README sur données fictives : node outils/captures-readme.mjs [dossier de sortie]
// Prérequis : Playwright (PLAYWRIGHT_MODULE) et cwebp.
// Portail local temporaire, disposition de démonstration, réponses inventées. Toute requête hors boucle locale
// est bloquée : aucune capture ne peut montrer un vrai service, un nom, une adresse ou un hôte.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { creerApplication } from '../test/serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from './navigateur.mjs';

const sortie = resolve(process.argv[2] ?? fileURLToPath(new URL('../docs/images/', import.meta.url)));
const { playwright } = await exigerNavigateur('Captures du README', { playwright: true });

const jour = (decalage) => { const d = new Date(); d.setDate(d.getDate() + decalage); return d.toISOString().slice(0, 10); };
const SORTIES = { demo: false, elements: [
  { date: jour(1), heure: '', titre: 'Les Phares de Val-des-Lunes', detail: 'Au cinéma', type: 'film' },
  { date: jour(3), heure: '21 h', titre: 'Brume sur l’Archipel', detail: 'S2 · É1 · Première', type: 'serie' },
  { date: jour(6), heure: '09 h', titre: 'Le Jardin des horloges', detail: 'S1 · É4', type: 'serie' },
  { date: jour(9), heure: '', titre: 'Cartographes du vent', detail: 'En numérique', type: 'film' },
  { date: jour(12), heure: '20 h', titre: 'Station Polaris', detail: 'S3 · É2', type: 'serie' },
] };
const ctr = (nom, cpu, memoire, extra = {}) => ({ nom, etat: 'running', sante: 'sain', cpu, memoire, age: 86_400 * 12,
  redemarrages: 0, rxTotal: 4_200_000, txTotal: 3_100_000, ...extra });
const CONTENEURS = { demo: false, elements: [
  ctr('portail', 1.2, 182_000_000), ctr('agenda', 0.1, 24_000_000), ctr('notes', 0.4, 96_000_000),
  ctr('photos', 2.8, 410_000_000), ctr('sauvegarde', 0, 38_000_000, { etat: 'exited', sante: null }),
  ctr('musique', 0.6, 140_000_000),
] };
// Sur téléphone, le widget Docker occupe toute la largeur : une liste plus longue le remplit sans vide.
const CONTENEURS_TELEPHONE = { demo: false, elements: [...CONTENEURS.elements,
  ctr('recettes', 0.2, 61_000_000), ctr('jardin', 0.3, 52_000_000), ctr('lecteur', 0.9, 120_000_000),
  ctr('archives', 0.1, 33_000_000), ctr('meteo-station', 0.2, 41_000_000), ctr('domotique', 0.5, 88_000_000),
  ctr('traducteur', 0.3, 64_000_000)] };

// Disposition de démonstration : widgets courants et apps natives, sans service tiers.
const DISPOSITION = {
  version: 3, rev: 0,
  reglages: { grilleMoyenne: true, langue: 'fr', region: { fuseau: 'Europe/Paris', locale: 'fr-FR' },
    fond: '/assets/fond/ardoise.webp', fondRepli: '/assets/fond/ardoise.webp' },
  apps: {}, dossiers: {},
  widgets: {
    horloge: { type: 'horloge', label: 'Horloge', config: { fuseau: 'Europe/Paris', style: 'analogique' } },
    meteo: { type: 'meteo', label: 'Météo · Val-des-Lunes', config: { ville: 'Val-des-Lunes', lat: 45, lon: 3 } },
    sorties: { type: 'sorties', label: 'Prochaines sorties', config: {} },
    sante: { type: 'prive-conteneurs-sante', label: 'Santé des conteneurs', config: {} },
    conteneurs: { type: 'prive-conteneurs', label: 'Docker', config: {} },
  },
  pages: [{ id: 'page-1', elements: [
    { type: 'widget', id: 'horloge', col: 0, lig: 0, w: 2, h: 2 },
    { type: 'widget', id: 'meteo', col: 2, lig: 0, w: 2, h: 2 },
    { type: 'widget', id: 'sorties', col: 4, lig: 0, w: 4, h: 2 },
    { type: 'widget', id: 'conteneurs', col: 0, lig: 2, w: 4, h: 4 },
    { type: 'widget', id: 'sante', col: 4, lig: 2, w: 2, h: 2 },
    { type: 'systeme', id: 'calendrier', col: 6, lig: 2, w: 1, h: 1 },
    { type: 'systeme', id: 'actualites', col: 7, lig: 2, w: 1, h: 1 },
  ] }],
  dock: ['reglages'],
};

const dossier = await mkdtemp(join(tmpdir(), 'iportail-captures-'));
const fichierDefaut = join(dossier, 'disposition-demo.json');
await writeFile(fichierDefaut, JSON.stringify(DISPOSITION));
const donnees = join(dossier, 'donnees');
const app = creerApplication({ dossierDonnees: donnees, fichierDefaut, env: { ROLE: 'tout', DOCKER_SOCKET: '/inexistant' }, journal() {} });
let navigateur;
try {
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  navigateur = await playwright.chromium.launch({ args: argumentsChromium() });
  const { jeton } = app.auth.creerSession();

  async function capturer(nom, { largeur, hauteur, theme, chemin = '/', mobile = false, avant, conteneurs = CONTENEURS }) {
    const contexte = await navigateur.newContext({ viewport: { width: largeur, height: hauteur }, deviceScaleFactor: mobile ? 2 : 1.5,
      colorScheme: theme, isMobile: mobile, hasTouch: mobile, locale: 'fr-FR', timezoneId: 'Europe/Paris' });
    await contexte.addCookies([{ name: app.auth.nomCookie, value: jeton, url: origine }]);
    await contexte.route(url => !url.href.startsWith(origine), route => route.abort());
    const json = (donnees) => (route) => route.fulfill({ json: donnees, headers: { 'X-Releve-Age': '40', 'X-Releve-Cycle': '60' } });
    await contexte.route(/\/api\/(widget\/sorties|prive\/widget\/sorties)(\?|$)/, json(SORTIES));
    await contexte.route(/\/admin\/api\/prive\/sorties\?/, json(SORTIES));
    await contexte.route(/\/admin\/api\/prive\/conteneurs(-resume)?(\?|$)/, json(conteneurs));
    const page = await contexte.newPage();
    await page.goto(origine + chemin);
    await page.waitForLoadState('networkidle');
    if (avant) await avant(page);
    await page.waitForTimeout(800);
    const png = join(dossier, nom + '.png'), fichier = join(sortie, nom + '.webp');
    await page.screenshot({ path: png, animations: 'disabled' });
    await contexte.close();
    // WebP léger pour le README (cwebp, paquet libwebp).
    execFileSync('cwebp', ['-quiet', '-q', '80', '-m', '6', png, '-o', fichier]);
    console.log(fichier);
  }

  // Les pages privées et la bibliothèque restent inertes tant qu’elles ne sont pas affichées.
  const ouvrirApp = (libelle, rubrique) => async (page) => {
    await page.locator(`button[aria-label="${libelle}"]:not([inert] *), a[aria-label="${libelle}"]:not([inert] *)`).first().click();
    await page.waitForTimeout(1200);
    if (rubrique) { await page.getByRole('button', { name: rubrique }).first().click(); await page.waitForTimeout(600); }
  };
  await capturer('accueil-bureau-clair', { largeur: 1280, hauteur: 800, theme: 'light' });
  await capturer('accueil-bureau-sombre', { largeur: 1280, hauteur: 800, theme: 'dark' });
  await capturer('accueil-telephone-sombre', { largeur: 390, hauteur: 844, theme: 'dark', mobile: true, conteneurs: CONTENEURS_TELEPHONE });
  await capturer('calendrier-tablette-clair', { largeur: 1180, hauteur: 820, theme: 'light', avant: ouvrirApp('Calendrier') });
  await capturer('reglages-tablette-sombre', { largeur: 1180, hauteur: 820, theme: 'dark', avant: ouvrirApp('Réglages', 'Apparence') });
  await capturer('appstore-telephone-clair', { largeur: 390, hauteur: 844, theme: 'light', mobile: true, avant: ouvrirApp('App Store') });
} finally {
  await navigateur?.close();
  await new Promise(r => app.admin.close(r));
  await app.supervision?.arreter?.();
  await rm(dossier, { recursive: true, force: true });
}
process.exit(0);
