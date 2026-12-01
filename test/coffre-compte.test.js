import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerAuth, totpCode } from '../server/auth.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';

const utilisateur = 'compte-fictif';
const motDePasse = 'Mot de passe fictif du compte';
const phrase = 'Phrase fictive pour transférer le compte';
const pas = () => Math.floor(Date.now() / 30_000);

async function installer(dossier, coffre) {
  const journaux = [];
  const auth = creerAuth({ dossierDonnees: dossier, coffre, journal: m => journaux.push(m) });
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux[0])?.[1];
  const { totp } = await auth.installer(code, motDePasse, utilisateur);
  const resultat = await auth.confirmerInstallation(code, totpCode(totp.secret, pas()));
  assert.ok(resultat.ok);
  return { auth, secret: totp.secret, secours: resultat.secours, journaux };
}

test('migre le compte ancien et transfère son accès sans les sessions', async (t) => {
  const { migrerCompteAdmin, CLE_COMPTE_ADMIN } = await import('../server/prive/compte-coffre.js');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-compte-coffre-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const ancien = join(dossier, 'auth.json');
  const { auth, secret, secours } = await installer(dossier);
  const session = auth.creerSession();
  const ouvrir = () => creerCoffre({ dossier, env: {}, lectureStricte: true });
  assert.equal(migrerCompteAdmin(dossier, ouvrir), true);
  assert.equal(migrerCompteAdmin(dossier, ouvrir), false);
  await assert.rejects(readFile(ancien), { code: 'ENOENT' });
  const source = ouvrir();
  assert.ok(!String(await readFile(join(dossier, 'coffre.json'))).includes(secret));
  const reprise = creerAuth({ dossierDonnees: dossier, coffre: source, journal() {} });
  assert.equal(await reprise.verifier(motDePasse, totpCode(secret, pas() + 1), utilisateur), true);
  assert.equal(await reprise.verifier(motDePasse, secours[0], utilisateur), true);
  const { archive } = await creerPortabiliteCoffre(source, {}).exporter(phrase, { inclureCompte: true });
  assert.ok([motDePasse, secret, secours[0], session.jeton].every(valeur => !archive.includes(valeur)));
  const destination = join(dossier, 'vierge');
  const coffre = creerCoffre({ dossier: destination, env: {} });
  const outil = creerPortabiliteCoffre(coffre, {});
  const plan = await outil.apercu(archive, phrase);
  assert.deepEqual(plan.ajouts, [CLE_COMPTE_ADMIN]);
  await outil.importer(archive, phrase, plan.empreinte);
  const restaure = creerAuth({ dossierDonnees: destination, coffre, journal() {} });
  assert.equal(await restaure.verifier(motDePasse, secours[0], utilisateur), false);
  assert.equal(await restaure.verifier(motDePasse, secours[1], utilisateur), true);
  assert.equal(restaure.nombreSessions(), 0);
});

test('la restauration depuis une session garde le compte de l’installation cible', async (t) => {
  const { CLE_COMPTE_ADMIN } = await import('../server/prive/compte-coffre.js');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-compte-session-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const source = creerCoffre({ dossier: join(dossier, 'source'), env: {} });
  await installer(join(dossier, 'source'), source);
  source.ecrire('RADARR_API_KEY', 'jeton-fictif-pour-test');
  const { archive } = await creerPortabiliteCoffre(source, {}).exporter(phrase, { inclureCompte: true });
  const cible = creerCoffre({ dossier: join(dossier, 'cible'), env: {} });
  await installer(join(dossier, 'cible'), cible);
  const compte = cible.lire(CLE_COMPTE_ADMIN);
  const outil = creerPortabiliteCoffre(cible, {});
  const contexteSession = 'identifiant-fictif-session';
  const plan = await outil.apercu(archive, phrase, contexteSession);
  assert.deepEqual(plan.conserves, [CLE_COMPTE_ADMIN]);
  assert.deepEqual(plan.ajouts, ['RADARR_API_KEY']);
  await outil.importer(archive, phrase, plan.empreinte, contexteSession);
  assert.equal(cible.lire(CLE_COMPTE_ADMIN), compte);
  const horsLigne = await outil.apercu(archive, phrase);
  assert.deepEqual(horsLigne.conflits, [CLE_COMPTE_ADMIN]);
  await assert.rejects(outil.importer(archive, phrase, horsLigne.empreinte), /conflit/);
});

test('une installation de production refuse un compte sans double authentification', async (t) => {
  const { CLE_COMPTE_ADMIN } = await import('../server/prive/compte-coffre.js');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-compte-politique-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const source = creerCoffre({ dossier: join(dossier, 'source'), env: {} });
  const journaux = [];
  const auth = creerAuth({ dossierDonnees: join(dossier, 'source'), coffre: source, exiger2fa: false,
    journal: m => journaux.push(m) });
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux[0])?.[1];
  assert.ok((await auth.installer(code, motDePasse, utilisateur)).ok);
  const { archive } = await creerPortabiliteCoffre(source, {}).exporter(phrase, { inclureCompte: true });
  const coffre = creerCoffre({ dossier: join(dossier, 'cible'), env: {} });
  const outil = creerPortabiliteCoffre(coffre, { NODE_ENV: 'production', EXIGER_2FA: '0' });
  const plan = await outil.apercu(archive, phrase);
  assert.deepEqual(plan.conflits, [CLE_COMPTE_ADMIN]);
  await assert.rejects(outil.importer(archive, phrase, plan.empreinte), /conflit/);
  assert.equal(coffre.lire(CLE_COMPTE_ADMIN), undefined);
});
