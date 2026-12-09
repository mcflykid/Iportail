// Recette des apps PlayStation et Xbox remplies (#877, #844) : accueil, jeux, trophées ou succès et fiche d’un jeu,
// aux formats téléphone, tablette et bureau, en clair et en sombre, sur des données fictives.
// Utilisation : PLAYWRIGHT_MODULE=… CHROMIUM_BIN=… [SORTIE=<dossier>] node test/consoles-rendu.mjs
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
import { creerApplication } from './serveur-fixture.mjs';

const { playwright } = await exigerNavigateur('Consoles', { playwright: true });
const { chromium } = playwright.chromium ? playwright : playwright.default;
const sortie = process.env.SORTIE ?? join(tmpdir(), 'consoles-captures');
await mkdir(sortie, { recursive: true });

// Images fictives : un dégradé PNG par identifiant, servi à la place du relais (aucune image tierce).
function crc(octets) {
  let c = ~0;
  for (const o of octets) { c ^= o; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
function png(largeur, hauteur, teinte) {
  const morceau = (type, donnees) => {
    const t = Buffer.concat([Buffer.from(type), donnees]);
    const l = Buffer.alloc(4); l.writeUInt32BE(donnees.length);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(t));
    return Buffer.concat([l, t, c]);
  };
  const entete = Buffer.alloc(13);
  entete.writeUInt32BE(largeur, 0); entete.writeUInt32BE(hauteur, 4); entete[8] = 8; entete[9] = 2;
  const lignes = [];
  for (let y = 0; y < hauteur; y++) {
    const ligne = [0];
    for (let x = 0; x < largeur; x++) ligne.push((teinte * 37 + x * 2) % 256, (teinte * 91 + y * 2) % 256, (teinte * 53 + 120) % 256);
    lignes.push(...ligne);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), morceau('IHDR', entete), morceau('IDAT', deflateSync(Buffer.from(lignes))), morceau('IEND', Buffer.alloc(0))]);
}
const image = (n) => n.toString(16).padStart(24, '0');
const IMAGES = new Map(Array.from({ length: 80 }, (_, n) => [image(n + 1), png(n >= 60 ? 160 : 96, n >= 60 ? 90 : 96, n + 1)]));

// Données fictives : 40 jeux, 12 trophées ou succès, un jeu sans image (repli par le titre).
const date = (h) => new Date(Date.parse('2026-12-08T21:00:00Z') - h * 3_600_000).toISOString();
const TITRES = ['Circuit nocturne', 'Les Phares de Brume', 'Verger d’automne', 'Orbite basse', 'Une très longue aventure nocturne au bord de l’océan',
  'Forge d’argile', 'Marée haute', 'Sentier vert', 'Rouge vif', 'Acier', 'Soleil de plomb', 'Nuit polaire'];
const titre = (i) => TITRES[i % TITRES.length] + (i >= TITRES.length ? ' ' + (Math.floor(i / TITRES.length) + 1) : '');
const jeuxPs = Array.from({ length: 40 }, (_, i) => ({ titre: titre(i), minutes: 1230 - i * 20, progression: i === 2 ? 100 : (i * 17) % 100, date: date(i * 30),
  cle: 'NPWR' + (10000 + i) + '_00', plateforme: i % 3 ? 'PS5' : 'PS4', ...(i === 4 ? {} : { imageId: image(i + 1) }),
  obtenus: { platine: i === 2 ? 1 : 0, or: 3, argent: 5, bronze: 10 }, definis: { platine: 1, or: 6, argent: 12, bronze: 30 } }));
const jeuxXbox = Array.from({ length: 40 }, (_, i) => ({ titre: titre(i), score: 440 - i * 5, total: 1000, succes: 12, succesTotal: 50, progression: i === 2 ? 100 : 44,
  date: date(i * 30), cle: String(1000 + i), plateforme: 'Xbox Series', ...(i === 4 ? {} : { imageId: image(i + 1) }) }));
const METAUX = ['or', 'argent', 'platine', 'bronze'];
const faits = (xbox) => Array.from({ length: 12 }, (_, i) => ({ titre: ['Premier podium', 'Lumière retrouvée', 'Récolte parfaite', 'Décollage'][i % 4] + (i > 3 ? ' ' + i : ''),
  date: date(i * 7), imageId: image(61 + i), jeu: titre(i % 5), rarete: 3.2 + i, ...(xbox ? { score: 10 + i * 5 } : { metal: METAUX[i % 4] }) }));
const ETATS = {
  playstation: { demo: false, pseudo: 'JoueurFictif', imageId: image(70), pochetteId: image(1), valeurs: [['Niveau', 309], ['Progression', 64], ['Statut', 'En jeu'],
    ['Présence compte', 'En ligne'], ['Statut console', 'En ligne'], ['Plateforme', 'PS5'], ['Accès présence', 'Accessible'], ['Platine', 12], ['Or', 184],
    ['Argent', 537], ['Bronze', 2310], ['Total', 3043], ['PS Plus', 'Actif'], ['En cours', 'Circuit nocturne'], ['Jeux récents', jeuxPs], ['Réalisations récentes', faits(false)]] },
  xbox: { demo: false, pseudo: 'JoueurFictif', imageId: image(70), pochetteId: image(1), valeurs: [['Gamerscore', 50880], ['Statut', 'En jeu'],
    ['En cours', 'Circuit nocturne'], ['Amis', 12], ['Game Pass', 'Actif'], ['Jeux récents', jeuxXbox], ['Réalisations récentes', faits(true)]] },
};
const fiche = (nom) => ({ elements: Array.from({ length: 18 }, (_, i) => ({ titre: i === 17 ? (nom === 'xbox' ? 'Succès secret' : 'Trophée caché') : 'Étape ' + (i + 1),
  obtenu: i < 7, date: i < 7 ? date(i * 5) : null, description: i < 7 ? null : 'À découvrir', rarete: 50 - i * 2,
  imageId: i === 17 ? null : image(61 + (i % 12)), ...(nom === 'xbox' ? { score: 10 + i } : { metal: METAUX[i % 4] }) })) });

const dossier = await mkdtemp(join(tmpdir(), 'consoles-donnees-'));
const d = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
d.widgets = {}; d.piles = {}; d.pages = [{ id: 'public-128', elements: [] }]; d.reglages.aujourdhui = [];
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(d));
const sources = creerSourcesPrivees({ env: {} });
const lireBase = sources.lire;
sources.lire = async (type, nom) => {
  if (type !== 'service' || !ETATS[nom]) return lireBase(type, nom);
  const e = ETATS[nom];
  return { ...e, valeurs: e.valeurs.map(([libelle, valeur]) => ({ libelle, valeur })) };
};
const fichesDemandees = [];
sources.lireJeuConsole = async (nom, cle) => { fichesDemandees.push(nom + ':' + cle); return fiche(nom); };
const utilisateur = 'recette-consoles', motDePasse = randomBytes(24).toString('hex');
let code;
const application = creerApplication({ dossierDonnees: dossier, sourcesPrivees: sources, env: { DEV: '1', EXIGER_2FA: '0' },
  journal(message) { code ??= String(message).match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; } });
assert.ok((await application.auth.installer(code, motDePasse, utilisateur)).ok);
await new Promise((ok) => application.admin.listen(0, '127.0.0.1', ok));
const origine = 'http://127.0.0.1:' + application.admin.address().port;

const echecs = [];
const verifier = (condition, message) => { if (!condition) { echecs.push(message); console.log('ÉCHEC', message); } };
const FORMATS = [['telephone', 390, 844, true], ['tablette', 820, 1180, true], ['tablette-basse', 820, 820, true], ['bureau', 1440, 900, false]];
const navigateur = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || undefined });
try {
  for (const [format, width, height, tactile] of FORMATS) for (const colorScheme of ['light', 'dark']) {
    const theme = colorScheme === 'dark' ? 'sombre' : 'clair';
    const page = await navigateur.newPage({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce', hasTouch: tactile });
    page.setDefaultTimeout(8000);
    const erreurs = [], externes = [];
    page.on('pageerror', (e) => erreurs.push(e.message));
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (!url.startsWith(origine + '/')) { externes.push(url); return route.abort(); }
      const id = /\/admin\/api\/prive\/avatar\/([a-f0-9]{24})$/.exec(url)?.[1];
      if (id && IMAGES.has(id)) return route.fulfill({ status: 200, contentType: 'image/png', body: IMAGES.get(id) });
      return route.continue();
    });
    await page.goto(origine);
    assert.equal(await page.evaluate(async (corps) => (await fetch('/admin/api/connexion', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) })).status, { utilisateur, motDePasse }), 200);
    await page.evaluate(() => sessionStorage.setItem('nexus-privees', '1'));
    await page.reload();
    await page.waitForTimeout(1200);
    for (const app of ['playstation', 'xbox']) {
      const nomApp = `${app} ${format} ${theme}`;
      await page.evaluate(async (nom) => { const { ouvrirApp } = await import('/app/modules/' + nom + '/' + nom + '.js'); ouvrirApp({ autorise: () => true }); }, app);
      await page.waitForSelector('dialog[open] .cs-affiche');
      await page.waitForTimeout(500);
      const onglets = await page.locator('dialog[open] [role=tab]').count();
      verifier(onglets === 3, nomApp + ' : trois onglets');
      for (let i = 0; i < onglets; i++) {
        await page.locator('dialog[open] [role=tab]').nth(i).click();
        await page.waitForTimeout(350);
        const rubrique = ['accueil', 'jeux', app === 'xbox' ? 'succes' : 'trophees'][i];
        const mesure = await page.evaluate(() => {
          const c = document.querySelector('dialog[open] .vm-corps');
          const petits = [...c.querySelectorAll('button')].filter((b) => b.getClientRects().length && !b.closest('.cs-tuiles'))
            .filter((b) => { const r = b.getBoundingClientRect(); return r.height < 44 || r.width < 44; }).map((b) => b.dataset.cle || b.className);
          return { horizontal: c.scrollWidth - c.clientWidth, vertical: c.scrollHeight - c.clientHeight, texte: c.textContent, petits,
            images: c.querySelectorAll('.cs-vignette img').length };
        });
        verifier(mesure.horizontal <= 0, `${nomApp} ${rubrique} : aucun débordement horizontal (${mesure.horizontal})`);
        if (format !== 'telephone' || rubrique === 'accueil') verifier(mesure.vertical <= 1, `${nomApp} ${rubrique} : tient sans défilement (${mesure.vertical} px de trop)`);
        verifier(!/\bnull\b|\bundefined\b|NaN/.test(mesure.texte), `${nomApp} ${rubrique} : aucune valeur brute`);
        verifier(mesure.petits.length === 0, `${nomApp} ${rubrique} : cibles de 44 px (${mesure.petits.join(', ')})`);
        verifier(mesure.images > 0, `${nomApp} ${rubrique} : images affichées`);
        await page.screenshot({ path: join(sortie, `${app}-${rubrique}-${format}-${theme}.png`) });
        if (rubrique === 'jeux') {
          // Repli : un jeu sans image montre son titre sur la jaquette.
          const repli = await page.evaluate(() => [...document.querySelectorAll('dialog[open] .cs-grille .cs-jaquette')].find((j) => !j.querySelector('img'))?.textContent);
          verifier(repli === 'Une très longue aventure nocturne au bord de l’océan', `${nomApp} : repli par le titre (${repli})`);
          if (format !== 'telephone') {
            const pages = await page.locator('dialog[open] .cs-pages button[aria-label^="Page "]').count();
            verifier(pages >= 2, `${nomApp} : jeux paginés (${pages} pages)`);
            await page.locator('dialog[open] [data-cle="page-suiv"]').click();
            verifier(await page.evaluate(() => document.activeElement?.closest('.cs-pages') !== null && document.querySelector('dialog[open] [aria-current=page]')?.textContent === '2'),
              `${nomApp} : page 2 affichée, focus gardé dans la pagination`);
            await page.locator('dialog[open] [data-cle="page-0"]').click();
          }
          // Fiche d’un jeu : chiffres tout de suite, liste lue par la route privée.
          await page.locator('dialog[open] .cs-grille .cs-tuile').first().click();
          await page.waitForSelector('dialog[open] .vm-fiche .cs-liste-fiche h3');
          await page.waitForTimeout(300);
          const f = await page.evaluate(() => {
            const fiche = document.querySelector('.vm-fiche[open]');
            const icone = fiche.querySelector('.cs-liste-fiche .cs-vignette');
            const r = icone.getBoundingClientRect();
            return { texte: fiche.textContent, ratio: r.width / r.height, debord: fiche.scrollWidth - fiche.clientWidth };
          });
          verifier(/7 sur 18 obtenus/.test(f.texte), `${nomApp} : fiche avec la liste complète`);
          verifier(app === 'xbox' ? Math.abs(f.ratio - 16 / 9) < .05 : Math.abs(f.ratio - 1) < .05, `${nomApp} : image ${app === 'xbox' ? '16:9' : 'carrée'} (${f.ratio.toFixed(2)})`);
          verifier(f.debord <= 0, `${nomApp} : fiche sans débordement`);
          verifier(/Dernière partie/.test(f.texte), `${nomApp} : dernière partie dans la fiche`);
          await page.screenshot({ path: join(sortie, `${app}-fiche-${format}-${theme}.png`) });
          await page.getByRole('button', { name: 'Terminé', exact: true }).click();
          await page.waitForSelector('dialog[open] .vm-fiche', { state: 'detached' });
          verifier(await page.evaluate(() => document.activeElement?.classList.contains('cs-tuile')), `${nomApp} : focus rendu à la jaquette`);
        }
      }
      await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((x) => x.close()));
      await page.waitForTimeout(150);
    }
    verifier(erreurs.length === 0, `${format} ${theme} : erreurs de page ${erreurs.join(' | ')}`);
    verifier(externes.length === 0, `${format} ${theme} : aucune requête hors du portail ${externes.join(' ')}`);
    await page.close();
  }
  verifier(fichesDemandees.length > 0 && fichesDemandees.every((f) => /^(playstation:NPWR\d{5}_\d{2}|xbox:\d+)$/.test(f)), 'fiches demandées par identifiant de catalogue');
} finally {
  await navigateur.close();
  await application.arreterModules();
  await new Promise((ok) => { application.admin.close(ok); application.admin.closeAllConnections(); });
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(echecs.length ? `${echecs.length} échec(s)` : 'Recette consoles réussie', '· captures :', sortie);
process.exitCode = echecs.length ? 1 : 0;
