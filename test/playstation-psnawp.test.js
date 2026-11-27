import assert from 'node:assert/strict';
import test from 'node:test';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerPlayStationPsnawp } from '../server/prive/sources/playstation-psnawp.js';

const NPSSO = 'A'.repeat(64);
const releve = { online_id: 'Profil simulé', avatars: [{ size: 'm', url: 'https://static-resource.np.community.playstation.net/avatar.png' },
  { size: 'l', url: 'https://static-resource.np.community.playstation.net/avatar.png' }], trophy_level: 120, progress: 0,
earned_trophies: { platinum: 0, gold: 3, silver: 4, bronze: 5 }, availability: 'online',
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

test('PSNAWP distingue hors ligne, invisibilité, valeur inconnue et présence vide', async () => {
  for (const [availability, expected] of [['offline', 'Hors ligne'], ['invisible', undefined], ['unknown', undefined], [null, undefined]]) {
    const lire = creerPlayStationPsnawp({ PSN_NPSSO: NPSSO }, async () => ({ ...releve, availability }));
    const lignes = Object.fromEntries(await lire());
    assert.equal(lignes.Statut, expected);
    assert.equal(lignes['En cours'], undefined);
  }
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
});
