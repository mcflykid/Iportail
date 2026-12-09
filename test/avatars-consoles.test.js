import assert from 'node:assert/strict';
import test from 'node:test';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const PSN = { PSN_CLIENT_ID: 'client-de-test', PSN_CLIENT_SECRET: 'secret-fictif', PSN_REFRESH_TOKEN: 'access-fictif' };
const XBOX = { XBOX_CLIENT_ID: 'application-fictive', XBOX_REFRESH_TOKEN: 'secret-fictif' };

function sony(avatars, reponseImage, visites) {
  return async (url, options) => {
    assert.equal(options.redirect, 'manual');
    if (url.hostname === 'static-resource.np.community.playstation.net') {
      visites.push(url.pathname);
      assert.equal(options.headers?.Authorization, undefined);
      return reponseImage();
    }
    if (url.pathname.endsWith('/token')) return Response.json({ access_token: 'session-fictive' });
    if (url.pathname.endsWith('/profiles')) return Response.json({ profile: { accountId: '6543219', avatarUrls: avatars } });
    return Response.json({ trophyLevel: 233 });
  };
}

test('PlayStation choisit le plus grand avatar et la source privée ne renvoie que son identifiant opaque', async () => {
  const visites = [];
  const cdn = 'https://static-resource.np.community.playstation.net';
  const source = creerSourcesPrivees({ env: PSN, appelerHttp: sony([
    { size: 'm', url: cdn + '/m.png' }, { size: 'xl', url: cdn + '/xl.png' },
  ], () => new Response(PNG, { headers: { 'Content-Type': 'image/png' } }), visites) });
  const carte = await source.lire('service', 'playstation');
  assert.match(carte.imageId, /^[a-f0-9]{24}$/);
  assert.ok(carte.valeurs.length <= 8 && carte.valeurs.every((v) => v.libelle.length <= 40));
  assert.doesNotMatch(JSON.stringify(carte), /6543219|https?:|session-fictive|secret-fictif/);
  assert.equal((await source.imageAvatar(carte.imageId)).type, 'image/png');
  await source.imageAvatar(carte.imageId);
  assert.deepEqual(visites, ['/xl.png']);
});

test('avatar absent, hôte étranger, redirection, corps trop gros et format inattendu', async () => {
  const hote = 'https://static-resource.np.community.playstation.net/portrait';
  for (const [url, rep, attendue] of [
    [undefined, null, false],
    ['https://image.invalid/portrait', null, false],
    [hote, () => new Response(null, { status: 302, headers: { Location: 'https://image.invalid/portrait' } }), true],
    [hote, () => new Response(Buffer.alloc(256 * 1024 + 1), { headers: { 'Content-Type': 'image/png' } }), true],
    [hote, () => new Response(PNG, { headers: { 'Content-Type': 'image/svg+xml' } }), true],
  ]) {
    const visites = [];
    const source = creerSourcesPrivees({ env: PSN, appelerHttp: sony(url ? [{ size: 'xl', url }] : [], rep, visites) });
    const carte = await source.lire('service', 'playstation');
    assert.equal(Boolean(carte.imageId), attendue);
    assert.equal(await source.imageAvatar(carte.imageId), null);
    assert.equal(visites.length, attendue ? 1 : 0);
  }
});

test('Xbox présente l’avatar et les deux compteurs, ainsi que des données de démonstration', async () => {
  const valeurs = { targetFriendCount: 12, targetFollowerCount: 20, targetFollowingCount: 4 };
  const source = creerSourcesPrivees({ env: XBOX, appelerHttp: async (url) => {
    switch (url.hostname) {
      case 'login.microsoftonline.com': return Response.json({ access_token: 'session-fictive' });
      case 'user.auth.xboxlive.com': return Response.json({ Token: 'session-fictive' });
      case 'xsts.auth.xboxlive.com': return Response.json({ Token: 'xsts-fictif', DisplayClaims: { xui: [{ uhs: '123' }] } });
      case 'profile.xboxlive.com': return Response.json({ profileUsers: [{ id: '6543219', settings: [
        { id: 'Gamerscore', value: '1500' }, { id: 'GameDisplayPicRaw', value: 'https://images-eds.xboxlive.com/portrait.png' },
      ] }] });
      case 'social.xboxlive.com': return Response.json(valeurs);
      case 'images-eds.xboxlive.com': return new Response(PNG, { headers: { 'Content-Type': 'image/png' } });
      default: return Response.json({});
    }
  } });
  const carte = await source.lire('service', 'xbox');
  assert.deepEqual(carte.valeurs.filter((v) => ['Abonnés', 'Abonnem.'].includes(v.libelle)).map((v) => v.valeur), [20, 4]);
  assert.doesNotMatch(JSON.stringify(carte), /6543219|https?:|xsts-fictif|secret-fictif/);
  assert.equal((await source.imageAvatar(carte.imageId)).type, 'image/png');
  const demo = creerSourcesPrivees({ env: {}, appelerHttp: () => assert.fail('Pas de réseau en démonstration') });
  for (const nom of ['playstation', 'xbox']) {
    const profil = await demo.lire('service', nom);
    assert.equal(profil.demo, true);
    assert.equal((await demo.imageAvatar(profil.imageId)).type, 'image/png');
  }
  assert.ok((await demo.lire('service', 'xbox')).valeurs.some(({ libelle }) => libelle === 'Abonnem.'));
});

test('avatars Xbox : w et h seulement pour store-images (images-eds les refuse)', async () => {
  const { creerAvatars } = await import('../server/prive/sources/avatars.js');
  let appelee;
  const PNG8 = Buffer.from('89504e470d0a1a0a0000', 'hex');
  const avatars = creerAvatars(async (url) => { appelee = new URL(url); return new Response(PNG8, { headers: { 'Content-Type': 'image/png' } }); });
  const id = avatars.inscrire('xbox', 'http://images-eds-ssl.xboxlive.com/image?url=abc&format=png');
  assert.ok(await avatars.image(id));
  assert.equal(appelee.protocol, 'https:');
  assert.equal(appelee.searchParams.get('w'), null);
  assert.equal(appelee.searchParams.get('url'), 'abc');
  const id2 = avatars.inscrire('xbox', 'https://store-images.s-microsoft.com/image/apps.1');
  assert.ok(await avatars.image(id2));
  assert.equal(appelee.searchParams.get('w'), '256');
});

test('#878 : des avatars demandés ensemble attendent leur tour au lieu de répondre 404 au-delà de quatre', async () => {
  const { creerAvatars } = await import('../server/prive/sources/avatars.js');
  const PNG8 = Buffer.from('89504e470d0a1a0a0000', 'hex');
  let enCours = 0, maximum = 0;
  const avatars = creerAvatars(async () => {
    maximum = Math.max(maximum, ++enCours);
    await new Promise((fin) => setTimeout(fin, 10));
    enCours--;
    return new Response(PNG8, { headers: { 'Content-Type': 'image/png' } });
  });
  const ids = Array.from({ length: 8 }, (_, i) => avatars.inscrire('xbox', `https://store-images.s-microsoft.com/image/apps.${i}`));
  const images = await Promise.all(ids.map((id) => avatars.image(id)));
  assert.equal(images.filter(Boolean).length, 8, 'chaque identifiant inscrit donne son image');
  assert.ok(maximum <= 4, 'la limite de téléchargements simultanés reste à quatre');
});

test('#878 : un avatar encore affiché reste disponible quand de nouveaux sont inscrits', async () => {
  const { creerAvatars } = await import('../server/prive/sources/avatars.js');
  const PNG8 = Buffer.from('89504e470d0a1a0a0000', 'hex');
  const avatars = creerAvatars(async () => new Response(PNG8, { headers: { 'Content-Type': 'image/png' } }));
  const adresse = (i) => `https://store-images.s-microsoft.com/image/apps.${i}`;
  const affiche = avatars.inscrire('xbox', adresse(0));
  for (let i = 1; i <= 511; i++) avatars.inscrire('xbox', adresse(i));
  // Le relevé suivant redonne la même image : elle redevient la plus récente et survit aux nouvelles inscriptions.
  assert.equal(avatars.inscrire('xbox', adresse(0)), affiche);
  avatars.inscrire('xbox', adresse(512));
  assert.ok(await avatars.image(affiche));
});

test('relais d’images des consoles : longues listes, file d’attente bornée et mémoire limitée (#877)', async () => {
  const { creerAvatars } = await import('../server/prive/sources/avatars.js');
  const PNG8 = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(1024 * 1024)]);
  let enVol = 0, pic = 0, appels = 0;
  const avatars = creerAvatars(async () => {
    appels++; enVol++; pic = Math.max(pic, enVol);
    await new Promise((ok) => setTimeout(ok, 5));
    enVol--;
    return new Response(PNG8, { headers: { 'Content-Type': 'image/png' } });
  });
  const ids = Array.from({ length: 60 }, (_, i) => avatars.inscrire('playstation', 'https://psnobj.prod.dl.playstation.net/jeu-' + i + '.png'));
  assert.equal(new Set(ids).size, 60, 'soixante jaquettes gardent chacune leur identifiant');
  // Une grille demande toutes ses images à la fois : aucune n’est refusée, quatre téléchargements au plus en parallèle.
  const images = await Promise.all(ids.map((id) => avatars.image(id)));
  assert.ok(images.every((image) => image?.type === 'image/png'));
  assert.ok(pic <= 4, 'parallélisme borné : ' + pic);
  // 60 × 1 Mo dépasse le budget mémoire : les plus anciennes sont relues à la demande, sans changer d’identifiant.
  const avant = appels;
  assert.equal((await avatars.image(ids[0]))?.type, 'image/png');
  assert.equal(appels, avant + 1);
  assert.equal((await avatars.image(ids[59]))?.type, 'image/png');
  assert.equal(appels, avant + 1, 'la plus récente reste en mémoire');
  assert.equal(await avatars.image('f'.repeat(24)), null);
});
