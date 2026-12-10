import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerAuth, totpCode } from '../server/auth.js';
import { creerJournalDemarrage } from '../server/journal-technique.js';

// #646 : le code temporaire du premier compte figure aussi dans le journal du conteneur, tant qu'aucun compte n'existe.

const DUREE = 15 * 60 * 1000;
const lireCode = (dossier) => readFile(join(dossier, 'code-installation'), 'utf8').then(t => t.trim());
const pasActuel = () => Math.floor(Date.now() / 30_000);

function journalCapture(env = {}) {
  const lignes = [];
  const diagnostic = creerJournalDemarrage({ ROLE: 'unique', IPORTAIL_LOG_FORMAT: 'json', ...env }, ligne => lignes.push(ligne), { version: '0.0.1' });
  return { diagnostic, lignes, evenements: () => lignes.map(l => JSON.parse(l)) };
}

async function avecDossier(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-code-journal-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  return dossier;
}

// Avance l'horloge de Date.now() pendant le test, puis la rétablit.
function horlogeDecalee(t) {
  const origine = Date.now;
  let decalage = 0;
  Date.now = () => origine() + decalage;
  t.after(() => { Date.now = origine; });
  return (ms) => { decalage += ms; };
}

test('l’événement installation_code écrit le code et son expiration, et rien d’autre ne contourne l’expurgation', () => {
  const { diagnostic, lignes, evenements } = journalCapture();
  const expire = Date.UTC(2026, 11, 7, 10, 45);
  diagnostic.codeInstallation('ABCD-EF23', expire);
  const [e] = evenements();
  assert.equal(e.id, 'installation_code');
  assert.equal(e.niveau, 'INFO');
  assert.match(e.message, /^Code d’installation : ABCD-EF23, valable jusqu’à \d{2}:\d{2} ; ouvrez \/admin\/\.$/);
  assert.equal(e.details.expire, new Date(expire).toISOString());

  // Formats refusés : minuscules, lettres ambiguës, longueur, secret quelconque, expiration absente.
  for (const valeur of ['abcd-ef23', 'ABCD-EF01', 'ABCDE-FGHJK', 'sentinelle-secret-fictif', 'ABCD-EF23 x', null]) {
    diagnostic.codeInstallation(valeur, expire);
  }
  diagnostic.codeInstallation('WXYZ-2345', Number.NaN);
  assert.equal(lignes.length, 1);

  // L'événement n'est accessible que par sa méthode dédiée, et l'expurgation des messages libres reste entière.
  diagnostic.evenement('installation_code');
  diagnostic.message('[admin] code=ABCD-EF23 et ABCD-EF23');
  assert.equal(lignes.length, 2);
  const message = evenements()[1];
  assert.equal(message.id, 'journal_admin');
  assert.ok(!message.message.includes('ABCD-EF23'), message.message);

  // Chaque nouveau code est écrit, sans anti-répétition, et le format texte le montre aussi.
  diagnostic.codeInstallation('WXYZ-2345', expire);
  assert.equal(lignes.length, 3);
  const texte = journalCapture({ IPORTAIL_LOG_FORMAT: 'texte' });
  texte.diagnostic.codeInstallation('WXYZ-2345', expire);
  assert.match(texte.lignes[0], /Code d’installation : WXYZ-2345/);
});

test('volume vide : un seul code annoncé, renouvelé après expiration, puis plus jamais après la création du compte', async t => {
  const dossier = await avecDossier(t);
  const avancer = horlogeDecalee(t);
  const annonces = [];
  const ouvrir = () => creerAuth({ dossierDonnees: dossier, journal() {}, codeDansFichier: true,
    annoncerCode: (code, expire) => annonces.push({ code, expire }) });
  const auth = ouvrir();

  // Un seul code actif : celui du journal et celui du fichier protégé sont identiques.
  const premier = await lireCode(dossier);
  assert.deepEqual(annonces.map(a => a.code), [premier]);
  assert.ok(Math.abs(annonces[0].expire - (Date.now() + DUREE)) < 5_000);

  // Après expiration, la tentative suivante crée un nouveau code, annoncé une fois ; l'ancien est refusé.
  avancer(DUREE + 1_000);
  assert.equal((await auth.installer(premier, 'fixture-mot-de-passe', 'fixture-compte')).ok, false);
  const second = await lireCode(dossier);
  assert.notEqual(second, premier);
  assert.deepEqual(annonces.map(a => a.code), [premier, second]);

  // Le mot de passe est enregistré : un compte existe, même inachevé. Un code renouvelé reste dans le seul fichier.
  const installation = await auth.installer(second, 'fixture-mot-de-passe', 'fixture-compte');
  assert.equal(installation.ok, true);
  avancer(DUREE + 1_000);
  assert.equal((await auth.confirmerInstallation(second, totpCode(installation.totp.secret, pasActuel()))).ok, false);
  const troisieme = await lireCode(dossier);
  assert.notEqual(troisieme, second);
  assert.equal(annonces.length, 2);

  // Recréation du conteneur au milieu de l'installation : le fichier protégé seul porte le code.
  const reprise = ouvrir();
  const quatrieme = await lireCode(dossier);
  assert.equal(annonces.length, 2);

  // Confirmation : le code est invalidé et son fichier retiré.
  const fin = await reprise.confirmerInstallation(quatrieme, totpCode(installation.totp.secret, pasActuel()));
  assert.equal(fin.ok, true);
  assert.equal(reprise.configure(), true);
  await assert.rejects(lireCode(dossier), { code: 'ENOENT' });
  assert.equal((await reprise.installer(quatrieme, 'fixture-autre-mot', 'fixture-autre')).ok, false);

  // Recréation ou volume restauré avec un compte : aucun code, ni dans le journal ni dans un fichier.
  const recree = ouvrir();
  assert.equal(recree.configure(), true);
  assert.equal(annonces.length, 2);
  await assert.rejects(lireCode(dossier), { code: 'ENOENT' });

  // La double authentification reste exigée : le mot de passe seul ne suffit pas.
  assert.equal(await recree.verifier('fixture-mot-de-passe', undefined, 'fixture-compte'), false);
  assert.equal(await recree.verifier('fixture-mot-de-passe', '000000', 'fixture-compte'), false);
  avancer(31_000);
  assert.equal(await recree.verifier('fixture-mot-de-passe', totpCode(installation.totp.secret, pasActuel()), 'fixture-compte'), true);
});

test('saisie tolérante du code : minuscules, espaces et tiret facultatifs, sans affaiblir le refus', async t => {
  const dossier = await avecDossier(t);
  const auth = creerAuth({ dossierDonnees: dossier, journal() {}, codeDansFichier: true });
  const code = await lireCode(dossier);
  const brut = code.replace('-', '');
  // Refus : code voisin, tronqué, allongé, vide, non textuel, ou noyé dans une longue saisie. Le message ne distingue
  // jamais un code faux d'un code expiré.
  const voisin = brut.slice(0, 7) + (brut[7] === 'A' ? 'B' : 'A');
  for (const faux of [voisin, brut.slice(0, 7), brut + 'A', '', null, 42, { code }, `${' '.repeat(40)}${brut}`]) {
    const r = await auth.installer(faux, 'fixture-mot-de-passe', 'fixture-compte');
    assert.equal(r.ok, false, String(faux));
    assert.match(r.erreur, /^Code d’installation incorrect ou expiré\./);
  }
  // Acceptée : même code en minuscules, sans tiret, avec espaces.
  const saisie = ` ${brut.slice(0, 4).toLowerCase()} ${brut.slice(4)} `;
  const r = await auth.installer(saisie, 'fixture-mot-de-passe', 'fixture-compte');
  assert.equal(r.ok, true);
  assert.equal((await auth.confirmerInstallation(brut.toLowerCase(), totpCode(r.totp.secret, pasActuel()))).ok, true);
  assert.equal(auth.configure(), true);
  // Après l'installation, plus aucun code n'est accepté, quelle que soit sa forme.
  assert.equal((await auth.installer(brut, 'fixture-mot-de-passe', 'fixture-compte')).ok, false);
});
