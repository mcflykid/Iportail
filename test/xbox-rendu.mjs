// Recette manuelle des apps Xbox et PlayStation : captures par état, taille et thème (données fictives).
// Utilisation : PLAYWRIGHT_MODULE=… CHROMIUM_BIN=… SORTIE=<dossier> node test/xbox-rendu.mjs [prefixe] [etat,…]
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { ErreurSessionXbox } from '../server/prive/sources/xbox-native.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Xbox', { playwright: true });

const pw = PLAYWRIGHT;
const { chromium, webkit } = pw.chromium ? pw : pw.default;
const sortie = process.env.SORTIE ?? join(tmpdir(), 'xbox-captures');
await mkdir(sortie, { recursive: true });
const prefixe = process.argv[2] ?? 'apres';
const etatsDemandes = process.argv[3]?.split(',');
const dossier = await mkdtemp(join(tmpdir(), 'xbox-donnees-'));
const utilisateur = 'recette-xbox';
const motDePasse = randomBytes(24).toString('hex');
let application, code, etat = 'complet';

const d = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
d.reglages.apparence = 'automatique';
d.reglages.apparenceAuto = { mode: 'systeme' };
d.reglages.aujourdhui = [];
d.widgets = {}; d.piles = {};
d.pages = [{ id: 'public-128', elements: [] }];
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(d));

// Images fictives : un petit SVG embarqué n'est pas possible (types limités) ; l'identifiant d'image reste celui de la démo.
const sources = creerSourcesPrivees({ env: {} });
const lire = sources.lire;
const date = '2026-11-29T21:12:00Z';
const jeux = (imageId) => [
  { titre: 'Circuit nocturne', imageId, score: 440, date: '2026-11-29T20:10:00Z' },
  { titre: 'Rallye du soir', imageId, score: 0, date: '2026-11-27T18:00:00Z' },
  { titre: 'Une très longue aventure nocturne au bord de l’océan', imageId, score: 1210 },
];
const succes = (imageId) => [
  { titre: 'Premier podium', imageId, date, score: 10 },
  { titre: 'La dernière ligne droite et un titre assez long', imageId, date: '2026-11-28T09:00:00Z', score: 25 },
  { titre: 'Roi de la piste', imageId, date: '2026-11-20T09:00:00Z' },
];
const ETATS = {
  'en-jeu': (b) => ({ ...b, demo: false, pseudo: 'PortailDemo', pochetteId: b.imageId, valeurs: [
    ['Gamerscore', 50880], ['Statut', 'En jeu'], ['En cours', 'Circuit nocturne'], ['Amis', 12], ['Abonnés', 18], ['Abonnem.', 9],
    ['Offre Xbox', 'Gold'], ['Game Pass', 'Actif'], ['Jeux récents', jeux(b.imageId)], ['Réalisations récentes', succes(b.imageId)]] }),
  'en-ligne': (b) => ({ ...b, demo: false, pseudo: 'PortailDemo', pochetteId: undefined, valeurs: [
    ['Gamerscore', 50880], ['Statut', 'En ligne'], ['Amis', 12], ['Abonnés', 18], ['Abonnem.', 9], ['Game Pass', 'Inactif'],
    ['Jeux récents', jeux(b.imageId)], ['Réalisations récentes', succes(b.imageId)]] }),
  absent: (b) => ({ ...b, demo: false, pseudo: 'PortailDemo', valeurs: [
    ['Gamerscore', 50880], ['Statut', 'Absent'], ['Amis', 12], ['Jeux récents', jeux(b.imageId)]] }),
  'hors-ligne': (b) => ({ ...b, demo: false, pseudo: 'PortailDemo', valeurs: [
    ['Gamerscore', 50880], ['Statut', 'Hors ligne'], ['Dern. conn', date], ['Amis', 3], ['Abonnés', 1], ['Abonnem.', 0],
    ['Offre Xbox', 'Gold'], ['Game Pass', 'Inactif'], ['Jeux récents', jeux(b.imageId)], ['Réalisations récentes', succes(b.imageId)]] }),
  partiel: (b) => ({ ...b, demo: false, pseudo: 'PortailDemo', valeurs: [
    ['Statut', 'Hors ligne'], ['Gamerscore', 50880], ['Profil relevé', '2026-11-29T18:30:00Z'], ['Présence relevée', '2026-11-29T18:30:00Z']] }),
  'sans-image': (b) => ({ ...b, demo: false, imageId: undefined, pochetteId: undefined, pseudo: 'PortailDemo', valeurs: [
    ['Gamerscore', 50880], ['Statut', 'En jeu'], ['En cours', 'Circuit nocturne'],
    ['Jeux récents', jeux(undefined)], ['Réalisations récentes', succes(undefined)]] }),
  'a-relier': (b) => b,
  expiree: () => { throw new ErreurSessionXbox(); },
  erreur: () => { throw new Error('panne'); },
  'ps-en-jeu': (b) => ({ ...b, demo: false, pseudo: 'PortailDemo', valeurs: [
    ['Niveau', 309], ['Progression', 64], ['Statut', 'En jeu'], ['Présence compte', 'En ligne'], ['Statut console', 'En ligne'], ['Plateforme', 'PS5'],
    ['Platine', 2], ['Or', 184], ['Argent', 537], ['Bronze', 2320], ['Total', 3043], ['PS Plus', 'Actif'], ['En cours', 'Circuit nocturne'],
    ['Jeux récents', jeux(b.imageId).map(({ score, ...j }) => ({ ...j, minutes: 1230, progression: 42 }))],
    ['Réalisations récentes', succes(b.imageId).map(({ score, ...s }) => s)]] }),
  'ps-a-relier': (b) => b,
};
const appli = (nomEtat) => nomEtat.startsWith('ps-') ? 'playstation' : 'xbox';
sources.lire = async (type, nom) => {
  const base = await lire(type, nom);
  if (type !== 'service' || nom !== appli(etat)) return base;
  const r = ETATS[etat](base);
  return Array.isArray(r.valeurs?.[0]) ? { ...r, valeurs: r.valeurs.map(([libelle, valeur]) => ({ libelle, valeur })) } : r;
};
application = creerApplication({
  dossierDonnees: dossier, sourcesPrivees: sources, env: { DEV: '1', EXIGER_2FA: '0' },
  journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; },
});
assert.ok((await application.auth.installer(code, motDePasse, utilisateur)).ok);

// Parcours scriptés (clavier, focus, fiche, liaison) : INTERACTIONS=1.
async function parcours(page, label) {
  const ouvrir = (nomEtat) => { etat = nomEtat; return page.evaluate(async () => {
    document.querySelectorAll('dialog[open]').forEach((x) => x.close());
    const { ouvrirApp } = await import('/app/modules/xbox/xbox.js');
    await ouvrirApp({ autorise: () => true });
  }); };
  const verifier = (condition, message) => { if (!condition) { console.log('ECHEC', label, message); process.exitCode = 1; } else console.log('ok', label, message); };
  await ouvrir('en-jeu'); await page.waitForSelector('.xbox-fenetre .cs-affiche');
  await page.waitForTimeout(400);
  const commandes = () => page.evaluate(() => [...document.querySelectorAll('dialog.xbox-fenetre .vm-corps button, dialog.xbox-fenetre .vm-onglets button')]
    .filter((n) => n.getClientRects().length).filter((n) => { const r = n.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).map((n) => (n.className || n.textContent) + ' ' + n.getBoundingClientRect().width + 'x' + n.getBoundingClientRect().height + '/' + n.offsetHeight));
  const petites = await commandes();
  verifier(petites.length === 0, 'cibles tactiles ≥ 44 px ' + petites.join(','));
  verifier(await page.locator('.xbox-fenetre .vm-barre [aria-label^="Fermer "]').count() === 1, 'croix commune à toutes les barres d’app (#840)');
  // Fiche : Entrée l’ouvre, Échap et « Terminé » la ferment, le focus revient à son bouton.
  for (const [cle, fermer] of [['affiche', 'Escape'], ['a1', 'Terminé'], ['avance', 'Escape']]) {
    await page.locator('.xbox-fenetre [data-cle="' + cle + '"]').focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.xbox-fenetre .vm-fiche[open]');
    if (fermer === 'Escape') await page.keyboard.press('Escape'); else await page.getByRole('button', { name: 'Terminé' }).click();
    await page.waitForSelector('.xbox-fenetre .vm-fiche', { state: 'detached' });
    verifier(await page.evaluate((c) => document.activeElement?.dataset?.cle === c, cle), 'focus rendu à « ' + cle + ' » (' + fermer + ')');
  }
  await page.locator('.xbox-fenetre [role=tab][aria-selected=true]').focus();
  await page.keyboard.press('End');
  verifier(await page.evaluate(() => document.activeElement?.textContent === 'Succès'), 'onglets au clavier');
  // Liaison : sans application configurée, puis avec code Microsoft fictif.
  await ouvrir('a-relier'); await page.waitForSelector('.xbox-fenetre .vm-central .vm-primaire');
  await page.getByRole('button', { name: 'Relier mon compte' }).click();
  await page.waitForSelector('.xbox-note');
  verifier(/n’est pas encore configurée/.test(await page.locator('.xbox-note').textContent()), 'application Xbox absente expliquée');
  let appels = 0;
  await page.route('**/admin/api/prive/boutique/fiche/xbox', (r) => r.fulfill({ json: { acces: [{ id: 'client', renseigne: true }] } }));
  await page.route('**/admin/api/prive/xbox/autoriser', (r) => {
    appels++;
    if (appels < 3) return r.fulfill({ json: { etat: 'attente', code: 'ABCD-1234', verification: 'https://www.microsoft.com/link' } });
    etat = 'en-jeu';
    return r.fulfill({ json: { etat: 'accorde' } });
  });
  await page.getByRole('button', { name: 'Relier mon compte' }).click();
  await page.waitForSelector('.xbox-code-valeur');
  verifier((await page.locator('.xbox-code-valeur').textContent()) === 'ABCD-1234', 'code de liaison affiché');
  verifier((await page.locator('.xbox-code a').getAttribute('href')) === 'https://www.microsoft.com/link', 'lien Microsoft');
  // Régression : « Actualiser » pendant l’attente du code ne doit pas arrêter le suivi.
  await page.evaluate(() => { navigator.clipboard.writeText = async () => {}; });
  await page.getByRole('button', { name: 'Copier le code' }).click();
  verifier(await page.getByRole('button', { name: 'Code copié' }).count() === 1, 'copie du code confirmée');
  // Régression : le suivi de la liaison redessine l’écran sans perdre le focus clavier ni la confirmation de copie.
  await page.locator('.xbox-code a').focus();
  const avantSuivi = appels;
  await page.waitForFunction(() => true);
  const debut = Date.now();
  while (appels === avantSuivi && Date.now() - debut < 9000) await page.waitForTimeout(250);
  verifier(appels > avantSuivi, 'le suivi de la liaison a eu lieu');
  await page.waitForTimeout(300);
  verifier(await page.evaluate(() => document.activeElement?.dataset?.cle === 'lien-microsoft'), 'le focus reste sur « Ouvrir la page Microsoft » après le suivi');
  verifier(await page.getByRole('button', { name: 'Code copié' }).count() === 1, 'la confirmation de copie survit au suivi');
  await page.locator('.xbox-fenetre .vm-central').getByRole('button', { name: 'Actualiser' }).click();
  await page.waitForSelector('.xbox-fenetre .cs-affiche', { timeout: 20000 });
  verifier(await page.locator('.xbox-fenetre .cs-identite h2').textContent() === 'PortailDemo', 'profil affiché après liaison accordée');
  await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((x) => x.close()));
}
await new Promise(ok => application.admin.listen(0, '127.0.0.1', ok));
const origine = 'http://127.0.0.1:' + application.admin.address().port;
const TAILLES = [['iphone', 390, 844, true], ['ipad', 820, 1180, true], ['ipad-paysage', 1180, 820, true], ['bureau', 1440, 900, false]];
const noms = etatsDemandes ?? Object.keys(ETATS);
const moteurs = process.env.MOTEUR === 'webkit' ? [['webkit', webkit]] : [['chromium', chromium]];
try {
  for (const [nomMoteur, moteur] of moteurs) {
    const navigateur = await moteur.launch({ executablePath: nomMoteur === 'chromium' ? process.env.CHROMIUM_BIN || undefined : undefined });
    for (const [taille, width, height, tactile] of TAILLES) for (const colorScheme of ['light', 'dark']) {
      const page = await navigateur.newPage({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce', hasTouch: tactile });
      page.setDefaultTimeout(8000);
      const erreurs = [];
      page.on('pageerror', (e) => { erreurs.push(e.message); console.log('PAGEERROR', e.message); });
      await page.route('**/*', (route) => route.request().url().startsWith(origine + '/') ? route.continue() : route.abort());
      await page.goto(origine);
      const statutConnexion = await page.evaluate(async (data) => (await fetch('/admin/api/connexion', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })).status, { utilisateur, motDePasse });
      assert.equal(statutConnexion, 200);
      await page.evaluate(() => sessionStorage.setItem('nexus-privees', '1'));
      await page.reload();
      await page.waitForTimeout(1500);
      if (process.env.INTERACTIONS) { await parcours(page, nomMoteur + '/' + taille + '/' + colorScheme); await page.close(); continue; }
      for (const nomEtat of noms) {
        etat = nomEtat;
        const app = appli(nomEtat);
        await page.evaluate(async (nom) => {
          const { ouvrirApp } = await import('/app/modules/' + nom + '/' + nom + '.js');
          ouvrirApp({ autorise: () => true });
        }, app);
        await page.waitForTimeout(700);
        const onglets = await page.locator('dialog[open] [role=tab]:visible').count();
        for (let i = 0; i < Math.max(1, onglets); i++) {
          if (onglets) await page.locator('dialog[open] [role=tab]').nth(i).click();
          const surplus = await page.evaluate(() => { const c = document.querySelector('dialog[open] .vm-corps'); return [c.scrollWidth - c.clientWidth, c.scrollHeight - c.clientHeight]; });
          if (surplus[0] > 0 || surplus[1] > 1) console.log('DEFILEMENT', nomEtat, taille, colorScheme, i, surplus.join('/'));
          if (i) await page.screenshot({ path: join(sortie, [prefixe, nomMoteur, nomEtat, i, taille, colorScheme].join('-') + '.png') });
        }
        if (onglets) await page.locator('dialog[open] [role=tab]').first().click();
        const debordement = await page.evaluate(() => {
          const f = document.querySelector('dialog[open]');
          if (!f) return 'fenetre absente';
          return [...f.querySelectorAll('*')].filter((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX === 'visible'
            && n.clientWidth > 0 && !n.matches('.vm-invisible')).slice(0, 3).map((n) => n.className || n.tagName).join(',');
        });
        if (process.env.INSPECTER) console.log(await page.evaluate((sel) => document.elementsFromPoint(...sel).slice(0, 6).map((n) => n.tagName + '.' + n.className + ' ' + getComputedStyle(n).outline + ' | ' + getComputedStyle(n).border + ' bs:' + getComputedStyle(n).boxShadow), JSON.parse(process.env.INSPECTER)));
        const fichier = join(sortie, [prefixe, nomMoteur === 'webkit' ? 'webkit' : null, nomEtat, taille, colorScheme === 'dark' ? 'sombre' : 'clair'].filter(Boolean).join('-') + '.png');
        await page.screenshot({ path: fichier });
        if (debordement) console.log('DEBORDEMENT', nomEtat, taille, colorScheme, debordement);
        await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((x) => x.close()));
        await page.waitForTimeout(150);
      }
      if (erreurs.length) console.log('ERREURS', taille, colorScheme, erreurs);
      await page.close();
    }
    await navigateur.close();
  }
} catch (e) { console.error(e); process.exitCode = 1; } finally {
  await application.arreterModules();
  await new Promise(ok => { application.admin.close(ok); application.admin.closeAllConnections(); });
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
