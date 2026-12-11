import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { creerPlayStationNative } from '../server/prive/sources/playstation-native.js';
import { creerAutorisationXbox, creerXboxNatif } from '../server/prive/sources/xbox-native.js';
import { creerAppleTvNative } from '../server/prive/sources/appletv-native.js';

const coffre = () => {
  const valeurs = new Map();
  return { lire: (cle) => valeurs.get(cle), ecrire: (cle, v) => valeurs.set(cle, v) };
};

test('Xbox augmente durablement le délai de cinq secondes après chaque slow_down', async () => {
  const c = coffre();
  const instants = [];
  let temps = 0;
  const autoriser = creerAutorisationXbox({ XBOX_CLIENT_ID: 'application-test' }, c, async (url) => {
    if (url.pathname.endsWith('/devicecode')) return Response.json({ device_code: 'code-interne', user_code: 'ABCD-1234', interval: 5 });
    instants.push(temps);
    const erreur = ['slow_down', 'slow_down', 'authorization_pending'][instants.length - 1];
    return erreur ? Response.json({ error: erreur }, { status: 400 }) : Response.json({ refresh_token: 'rafraichissement-test' });
  }, () => temps);

  assert.equal((await autoriser()).etat, 'attente');
  for (const [instant, total] of [[4999, 0], [5000, 1], [14999, 1], [15000, 2], [29999, 2], [30000, 3], [44999, 3]]) {
    temps = instant;
    assert.equal((await autoriser()).etat, 'attente');
    assert.equal(instants.length, total, `À ${temps} ms`);
  }
  temps = 45000;
  assert.deepEqual(await autoriser(), { etat: 'accorde' });
  assert.deepEqual(instants, [5000, 15000, 30000, 45000]);
  assert.equal(c.lire('XBOX_REFRESH_TOKEN'), 'rafraichissement-test');
});

test('PSN lit le code de retour sans suivre la redirection et garde les jetons au coffre', async () => {
  const c = coffre();
  let disponibilite = 'online';
  let temps = 0;
  const lire = creerPlayStationNative({ PSN_CLIENT_ID: 'client-fictif', PSN_CLIENT_SECRET: 'cle-fictive', PSN_NPSSO: 'A'.repeat(64) }, c, async (url, options) => {
    assert.equal(options.redirect, 'manual');
    if (url.pathname.endsWith('/authorize')) {
      assert.equal(options.headers.Cookie, 'npsso=' + 'A'.repeat(64));
      return new Response(null, { status: 302, headers: { Location: 'com.scee.psxandroid.scecompcall://redirect/?code=code-test' } });
    }
    if (url.pathname.endsWith('/token')) {
      assert.equal(options.body.get('code'), 'code-test');
      return Response.json({ access_token: 'prive-test', refresh_token: 'rafraichissement-test', expires_in: 3600 });
    }
    assert.equal(options.headers.Authorization, 'Bearer prive-test');
    if (url.pathname.endsWith('/trophySummary')) return Response.json({ trophyLevel: 120, earnedTrophies: { platinum: 2 } });
    if (url.pathname.endsWith('/profiles')) return Response.json({ accountId: '123' });
    if (url.pathname.endsWith('/basicPresences')) return Response.json({ basicPresence: { availability: disponibilite, gameTitleInfoList: [{ titleName: 'Aventure simulée' }] } });
    if (url.pathname.endsWith('/titles')) return Response.json({ titles: [] });
    if (url.pathname.endsWith('/trophyTitles')) return Response.json({ trophyTitles: [] });
    assert.fail(url.pathname);
  }, () => temps);
  const valeurs = await lire();
  const profil = Object.fromEntries(valeurs);
  assert.deepEqual([profil.Niveau, profil.Statut, profil.Platine, profil['En cours']], [120, 'En jeu', 2, 'Aventure simulée']);
  disponibilite = 'offline';
  temps += 60_000;
  const horsLigne = await lire();
  assert.equal(Object.fromEntries(horsLigne).Statut, 'Hors ligne');
  assert.equal(Object.fromEntries(horsLigne)['En cours'], undefined);
  assert.equal(c.lire('PSN_REFRESH_TOKEN'), 'rafraichissement-test');
  assert.doesNotMatch(JSON.stringify(valeurs), /prive-test|rafraichissement-test/);
});

test('Xbox limite la cadence appareil puis échange les jetons XBL et XSTS côté serveur', async () => {
  const c = coffre();
  let temps = 0, demandes = 0;
  const env = { XBOX_CLIENT_ID: 'application-test' };
  const autoriser = creerAutorisationXbox(env, c, async (u, o) => {
    if (u.pathname.endsWith('/devicecode')) return Response.json({ device_code: 'code-interne', user_code: 'ABCD-1234', interval: 5 });
    assert.equal(o.body.get('device_code'), 'code-interne');
    demandes++;
    return demandes === 1 ? Response.json({ error: 'authorization_pending' }, { status: 400 })
      : Response.json({ refresh_token: 'rafraichissement-test' });
  }, () => temps);
  assert.equal((await autoriser()).code, 'ABCD-1234');
  await autoriser();
  assert.equal(demandes, 0);
  temps = 5001;
  assert.equal((await autoriser()).etat, 'attente');
  temps = 10002;
  assert.deepEqual(await autoriser(), { etat: 'accorde' });
  let presence = { state: 'Online' };
  const lire = creerXboxNatif({ ...env, XBOX_REFRESH_TOKEN: c.lire('XBOX_REFRESH_TOKEN') }, c, async (u, o) => {
    switch (u.hostname) {
      case 'login.microsoftonline.com': return Response.json({ access_token: 'ms-prive' });
      case 'user.auth.xboxlive.com':
        assert.equal(JSON.parse(o.body).Properties.RpsTicket, 'd=ms-prive');
        return Response.json({ Token: 'xbl-prive' });
      case 'xsts.auth.xboxlive.com':
        assert.deepEqual(JSON.parse(o.body).Properties.UserTokens, ['xbl-prive']);
        return Response.json({ Token: 'xsts-prive', DisplayClaims: { xui: [{ uhs: '123' }] } });
      case 'profile.xboxlive.com':
        assert.equal(o.headers.Authorization, 'XBL3.0 x=123;xsts-prive');
        return Response.json({ profileUsers: [{ id: '42', settings: [{ id: 'Gamerscore', value: '201' }] }] });
      case 'userpresence.xboxlive.com': return Response.json(presence);
      case 'peoplehub.xboxlive.com': return Response.json({ people: [{ isFollowingCaller: true, isFollowedByCaller: true }, { isFollowedByCaller: true }] });
      case 'social.xboxlive.com': return Response.json({ targetFollowingCount: 3, targetFollowerCount: 4 });
      default: assert.fail(u.hostname);
    }
  }, () => temps);
  assert.deepEqual((await lire()).slice(0, 5), [['Gamerscore', 201], ['Statut', 'En ligne'], ['Amis', 1], ['Abonnés', 4], ['Abonnem.', 3]]);
  const devices = [{ titles: [{ placement: 'Full', state: 'Active', name: 'Course simulée' }] }];
  presence = { state: 'Online', devices };
  temps += 60_000;
  assert.ok((await lire()).some(([nom, valeur]) => nom === 'En cours' && valeur === 'Course simulée'));
  presence = { state: 'Offline', devices };
  temps += 60_000;
  assert.ok(!(await lire()).some(([nom]) => nom === 'En cours'));
});

test('Apple TV se limite au port AirPlay et reconnaît une absence de réponse', async () => {
  for (const event of ['connect', 'error']) {
    const lire = creerAppleTvNative({ APPLETV_HOTE: 'tele.local' }, (options) => {
      assert.deepEqual(options, { host: 'tele.local', port: 7000 });
      const socket = new EventEmitter();
      socket.destroy = () => {};
      queueMicrotask(() => socket.emit(event));
      return socket;
    });
    assert.equal((await lire())[0][1], event === 'connect' ? 'Joignable' : 'Injoignable');
  }
});
