import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerPlayStationPsnawp } from '../server/prive/sources/playstation-psnawp.js';
import { modelePlayStation } from '../modules/playstation/portail/playstation-modele.js';

const NPSSO = 'A'.repeat(64);
const python = process.env.PYTHON_TESTS || 'python3';
const lecteur = fileURLToPath(new URL('../modules/playstation/lecteur.py', import.meta.url));
const pythonDisponible = spawnSync(python, ['-c', 'pass']).status === 0;
const psnSimule = `
import os, runpy, sys
from types import ModuleType, SimpleNamespace

fausses_exceptions = ModuleType("psnawp_api.core.psnawp_exceptions")
for nom in ("Authentication", "Unauthorized", "Forbidden", "Server"):
    classe = "PSNAWP" + nom + "Error"
    setattr(fausses_exceptions, classe, type(classe, (Exception,), {}))
sys.modules[fausses_exceptions.__name__] = fausses_exceptions

def echouer(classe, message):
    raise getattr(fausses_exceptions, "PSNAWP" + classe + "Error")(message)

def fabriquer(_code):
    cas = sys.argv[2]
    if cas == "expire":
        echouer("Authentication", "Your npsso code has expired or is incorrect. Please generate a new code!")
    if cas == "panne-auth":
        echouer("Authentication", "Something went wrong while authenticating")
    def presence():
        echouer("Server" if cas == "panne-presence" else "Unauthorized", os.environ["PSN_NPSSO"])
    utilisateur = SimpleNamespace(online_id="Profil fictif", profile=lambda: {},
        get_presence=presence)
    def trophees():
        if cas == "panne-lecture":
            echouer("Server", os.environ["PSN_NPSSO"])
        return SimpleNamespace(trophy_level=1, progress=0,
            earned_trophies=SimpleNamespace(platinum=0, gold=0, silver=0, bronze=0))
    return SimpleNamespace(user=lambda **_kwargs: utilisateur, me=lambda: SimpleNamespace(trophy_summary=trophees))

faux_psn = ModuleType("psnawp_api")
faux_psn.PSNAWP = fabriquer
sys.modules[faux_psn.__name__] = faux_psn
runpy.run_path(sys.argv[1], run_name="__main__")
`;

test('PSNAWP invite à renouveler seulement un accès révoqué ou expiré', { skip: !pythonDisponible && 'Python absent' }, async () => {
  for (const cas of ['expire', 'revoque', 'panne-auth', 'panne-lecture', 'panne-presence']) {
    const { status, stdout, stderr } = spawnSync(python, ['-B', '-I', '-c', psnSimule, lecteur, cas], {
      input: 'lire\n', encoding: 'utf8', env: { PSN_NPSSO: NPSSO, TMPDIR: '/private/tmp' }, timeout: 5000,
    });
    assert.equal(status, 0, cas);
    assert.equal(stderr, '', cas);
    assert.doesNotMatch(stdout, /A{64}/, cas);
    const reponse = JSON.parse(stdout);
    const sources = creerSourcesPrivees({ env: { PSN_NPSSO: NPSSO }, journal: () => {}, executerPlayStation: async () => reponse });
    const lire = () => sources.lire('service', 'playstation');
    if (cas === 'panne-auth' || cas === 'panne-lecture') {
      await assert.rejects(lire, { message: 'Source privée indisponible', statut: 503 }, cas);
      continue;
    }
    const modele = modelePlayStation(await lire());
    if (cas === 'panne-presence') {
      assert.equal(modele.statut, 'Présence indisponible');
      assert.equal(modele.pseudo, 'Profil fictif');
      assert.equal(modele.renouveler, false);
      continue;
    }
    assert.match(modele.alerte ?? '', /Renouvelez l’accès.*Réglages/, cas);
    assert.equal(modele.renouveler, true, cas);
    assert.equal(modele.pseudo, null, cas);
  }
});

const releve = { online_id: 'Profil simulé', avatars: [{ size: 'm', url: 'https://static-resource.np.community.playstation.net/avatar.png' },
  { size: 'l', url: 'https://static-resource.np.community.playstation.net/avatar.png' }], trophy_level: 120, progress: 0,
earned_trophies: { platinum: 0, gold: 3, silver: 4, bronze: 5 }, availability: 'online',
presence_account_status: 'online', presence_availability: 'availableToPlay', presence_platform: 'PS5',
presence_platform_status: 'online', presence_access: 'accessible',
last_online: '2026-11-27T10:00:00Z', game_title: 'Jeu simulé' };

test('PSNAWP NPSSO seul projette profil, trophées, présence et avatar opaque sans publier le jeton', async () => {
  let npssoRecu;
  const inscrire = (service, url) => { assert.equal(service, 'playstation'); assert.equal(url, releve.avatars[0].url); return 'a'.repeat(24); };
  const lire = creerPlayStationPsnawp({ PSN_NPSSO: NPSSO }, async (code) => { npssoRecu = code; return releve; }, inscrire);
  const lignes = Object.fromEntries(await lire());
  assert.equal(npssoRecu, NPSSO);
  assert.deepEqual([lignes.Pseudo, lignes.Niveau, lignes.Progression, lignes.Platine, lignes.Or, lignes.Argent,
    lignes.Bronze, lignes.Total, lignes.Statut, lignes['En cours'], lignes.Avatar],
  ['Profil simulé', 120, 0, 0, 3, 4, 5, 12, 'En jeu', 'Jeu simulé', 'a'.repeat(24)]);
  assert.doesNotMatch(JSON.stringify(lignes), /A{64}|https:|NPSSO/);
});

test('PSNAWP présente un compte en ligne lorsque sa plateforme est hors ligne', async () => {
  const lire = creerPlayStationPsnawp({ PSN_NPSSO: NPSSO }, async () => ({
    online_id: 'Profil simulé',
    availability: 'online',
    presence_account_status: 'online',
    presence_availability: 'unavailable',
    presence_platform: 'PS5',
    presence_platform_status: 'offline',
    presence_access: 'accessible',
  }));
  const lignes = Object.fromEntries(await lire());
  assert.equal(lignes.Statut, 'En ligne');
  assert.equal(lignes['Présence compte'], 'En ligne');
  assert.equal(lignes['Statut console'], 'Hors ligne');
});

test('PSNAWP distingue hors ligne, invisibilité, valeur inconnue et présence vide', async () => {
  for (const [presence_account_status, presence_platform_status, expected] of [
    ['offline', 'online', 'Hors ligne'],
    [null, 'offline', 'Console hors ligne'],
    [null, 'online', 'Console en ligne'],
    [null, null, 'Présence du compte inconnue'],
  ]) {
    const lire = creerPlayStationPsnawp({ PSN_NPSSO: NPSSO }, async () => ({
      ...releve, presence_account_status, presence_platform_status,
    }));
    const lignes = Object.fromEntries(await lire());
    assert.equal(lignes.Statut, expected);
    assert.equal(lignes['En cours'], presence_account_status === null && presence_platform_status === 'online' ? 'Jeu simulé' : undefined);
  }
});

test('PSNAWP distingue compte inconnu et console hors ligne', async () => {
  const lire = creerPlayStationPsnawp({ PSN_NPSSO: NPSSO }, async () => ({
    ...releve,
    availability: 'offline',
    presence_account_status: null,
    presence_availability: 'unavailable',
    presence_platform: 'PS5',
    presence_platform_status: 'offline',
    presence_access: 'accessible',
  }));
  const lignes = Object.fromEntries(await lire());
  assert.equal(lignes.Statut, 'Console hors ligne');
  assert.equal(lignes['Présence compte'], 'Inconnue');
  assert.equal(lignes.Disponibilité, 'Indisponible');
  assert.equal(lignes.Plateforme, 'PS5');
  assert.equal(lignes['Statut console'], 'Hors ligne');
  assert.equal(lignes['Accès présence'], 'Accessible');
  assert.equal(lignes['En cours'], undefined);
});

test('PSNAWP signale le refus sans masquer le profil', async () => {
  const lire = creerPlayStationPsnawp({ PSN_NPSSO: NPSSO }, async () => ({
    ...releve, presence_access: 'refused', presence_account_status: null, presence_platform_status: null,
  }));
  const lignes = Object.fromEntries(await lire());
  assert.equal(lignes.Statut, 'Présence inaccessible');
  assert.equal(lignes['Accès présence'], 'Refusé');
  assert.equal(lignes.Niveau, 120);
});

test('les identifiants OAuth du propriétaire conservent la priorité sur la voie PSNAWP', async () => {
  let appelsPsnawp = 0;
  const source = creerSourcesPrivees({ env: { PSN_NPSSO: NPSSO, PSN_CLIENT_ID: 'client-proprietaire',
    PSN_CLIENT_SECRET: 'secret-fictif', PSN_REFRESH_TOKEN: 'renouvellement-fictif' }, executerPlayStation: async () => { appelsPsnawp++; throw Error('ne doit pas être appelé'); },
    appelerHttp: async (url) => {
      if (url.pathname.endsWith('/authorize')) return new Response(null, { status: 302,
        headers: { Location: 'com.scee.psxandroid.scecompcall://redirect/?code=code-simule' } });
      if (url.pathname.endsWith('/token')) return Response.json({ access_token: 'acces-fictif', expires_in: 3600 });
      if (url.pathname.endsWith('/trophySummary')) return Response.json({ trophyLevel: 17, progress: 9, earnedTrophies: {} });
      if (url.pathname.endsWith('/profiles')) return Response.json({ accountId: '123', onlineId: 'Compte propre' });
      if (url.pathname.endsWith('/basicPresences')) return Response.json({ basicPresence: { availability: 'offline' } });
      if (url.pathname.endsWith('/titles')) return Response.json({ titles: [] });
      if (url.pathname.endsWith('/trophyTitles')) return Response.json({ trophyTitles: [] });
      throw Error('requête non simulée');
    } });
  const carte = await source.lire('service', 'playstation');
  assert.equal(carte.pseudo, 'Compte propre');
  assert.equal(appelsPsnawp, 0);
});

test('la source privée active PSNAWP avec le NPSSO seul', async () => {
  const source = creerSourcesPrivees({ env: { PSN_NPSSO: NPSSO }, executerPlayStation: async (jeton) => {
    assert.equal(jeton, NPSSO);
    return releve;
  } });
  const carte = await source.lire('service', 'playstation');
  const lignes = Object.fromEntries(carte.valeurs.map(({ libelle, valeur }) => [libelle, valeur]));
  assert.equal(carte.pseudo, 'Profil simulé');
  assert.deepEqual([lignes.Niveau, lignes.Progression, lignes.Statut, lignes.Platine], [120, 0, 'En jeu', 0]);
  assert.match(carte.imageId, /^[a-f0-9]{24}$/);
  const modele = modelePlayStation(carte);
  assert.deepEqual(modele.vues, ['accueil', 'trophees']);
  assert.match(modele.alerteJeux, /historique.*accès OAuth/);
});

test('des identifiants OAuth incomplets ou invalides laissent le NPSSO valide activer PSNAWP', async () => {
  for (const oauth of [{ PSN_CLIENT_ID: 'client-fictif' }, {
    PSN_CLIENT_ID: 'client invalide', PSN_CLIENT_SECRET: 'secret-fictif',
  }]) {
    let appelsNatifs = 0;
    const source = creerSourcesPrivees({ env: { ...oauth, PSN_NPSSO: NPSSO },
      executerPlayStation: async () => releve, appelerHttp: async () => { appelsNatifs++; } });
    const carte = await source.lire('service', 'playstation');
    assert.equal(carte.demo, false);
    assert.equal(carte.pseudo, 'Profil simulé');
    assert.equal(appelsNatifs, 0);
  }
});
