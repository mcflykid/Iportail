import { viderSourcesPrivees } from '../web/public/rafraichissement.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerPlayStationNative } from '../server/prive/sources/playstation-native.js';
import { creerXboxNatif } from '../server/prive/sources/xbox-native.js';
import { creerGroupeMinuteurs } from '../web/public/dom.js';
import './porte-socle-node.mjs';
const { monter } = await import('../modules/playstation/portail/widgets/playstation.js');

const PSN = { PSN_CLIENT_ID: 'client-fictif', PSN_CLIENT_SECRET: 'secret-fictif', PSN_REFRESH_TOKEN: 'renouvellement-fictif' };
const XBOX = { XBOX_CLIENT_ID: 'application-fictive', XBOX_REFRESH_TOKEN: 'renouvellement-fictif' };
const ID = '9876543210123456';
const IMAGE_PS = 'https://psnobj.prod.dl.playstation.net/image.png';
const IMAGE_XBOX = 'https://images-eds-ssl.xboxlive.com/image.png';
const HORS_LIGNE = '2026-06-15T17:47:00.000Z';

function sony(url) {
  if (url.pathname.endsWith('/token')) return { access_token: 'acces-fictif', expires_in: 3600 };
  if (url.pathname.endsWith('/profiles')) return { accountId: ID, onlineId: 'PortailDemo', plus: 1,
    avatars: [{ size: 'm', url: IMAGE_PS }], aboutMe: 'Biographie privée' };
  if (url.pathname.endsWith('/trophySummary')) return { trophyLevel: 309, progress: 64,
    earnedTrophies: { platinum: 2, gold: 184, silver: 537, bronze: 2320 } };
  if (url.pathname.endsWith('/basicPresences')) return { basicPresence: { onlineStatus: 'offline', availability: 'unavailable', lastOnlineDate: HORS_LIGNE,
    primaryPlatformInfo: { platform: 'PS5', onlineStatus: 'offline' },
    gameTitleInfoList: [{ titleName: 'Ancienne présence' }] } };
  if (url.pathname.endsWith('/titles')) return { titles: [{ name: 'Circuit nocturne', playDuration: 'PT200H30M',
    lastPlayedDateTime: HORS_LIGNE, imageUrl: IMAGE_PS }, { name: 'Titre ' + ID }] };
  if (url.pathname.endsWith('/trophyTitles')) return { trophyTitles: [{ trophyTitleName: 'Circuit nocturne', progress: 25,
    npCommunicationId: 'NPWR12345_00', trophyTitlePlatform: 'PS5' }] };
  if (url.pathname.includes('/npCommunicationIds/')) return { trophies: url.pathname.includes('/users/')
    ? [{ trophyId: 1, earned: true, earnedDateTime: HORS_LIGNE }] : [{ trophyId: 1, trophyName: 'Premier podium' }] };
  throw new Error('Route imprévue');
}

function xbox(url) {
  switch (url.hostname) {
    case 'login.microsoftonline.com': return { access_token: 'acces-fictif' };
    case 'user.auth.xboxlive.com': return { Token: 'utilisateur-fictif' };
    case 'xsts.auth.xboxlive.com': return { Token: 'xsts-fictif', DisplayClaims: { xui: [{ uhs: '12345' }] } };
    case 'profile.xboxlive.com': return { profileUsers: [{ id: ID, settings: [
      { id: 'Gamertag', value: 'PortailDemo' }, { id: 'Gamerscore', value: '50880' },
      { id: 'AccountTier', value: 'Gold' }, { id: 'GameDisplayPicRaw', value: IMAGE_XBOX },
    ] }] };
    case 'userpresence.xboxlive.com': return { state: 'Offline', lastSeen: { timestamp: '2026-11-21T22:21:00.000Z' } };
    case 'peoplehub.xboxlive.com': return { friendCount: 3, followerCount: 1, followingCount: 0, hasGamePass: true };
    case 'titlehub.xboxlive.com': return { titles: [{ name: 'Rallye du soir', displayImage: IMAGE_XBOX,
      achievement: { currentGamerscore: 30 } }] };
    case 'achievements.xboxlive.com': return { achievements: [
      { name: 'Premier rallye', progressState: 'Achieved', progression: { timeUnlocked: HORS_LIGNE },
        rewards: [{ type: 'Gamerscore', value: '10' }] },
      { name: 'Succès verrouillé', progressState: 'NotStarted' },
    ] };
    default: throw new Error('Route imprévue');
  }
}

test('le widget PlayStation conserve le statut projeté par les deux lecteurs', async (t) => {
  class Noeud extends EventTarget {
    constructor(tag) { super(); this.tag = tag; }
    attributs = {};
    dataset = {};
    enfants = [];
    classList = { add() {}, remove() {} };
    setAttribute(nom, valeur) { this.attributs[nom] = valeur; }
    append(...enfants) { this.enfants.push(...enfants); }
    replaceChildren(...enfants) { this.enfants = enfants; }
    lister() { return [this, ...this.enfants.flatMap((enfant) => enfant.lister())]; }
  }
  globalThis.document = {
    createElement: (tag) => new Noeud(tag),
    createElementNS: (_, tag) => new Noeud(tag),
  };
  t.after(() => { delete globalThis.document; });
  const minuteurs = creerGroupeMinuteurs();
  t.after(minuteurs.arreter);

  const cas = [
    ['online', 'offline', 'En ligne', 'actif'],
    ['offline', 'online', 'Hors ligne', 'hors-ligne', 'Jeu de la plateforme'],
    [undefined, 'online', 'Console en ligne', 'actif'],
    [undefined, 'offline', 'Console hors ligne', 'hors-ligne'],
    [undefined, undefined, 'Présence du compte inconnue', 'inconnu'],
  ];
  for (const lecteur of ['OAuth natif', 'PSNAWP']) {
    for (const [compte, plateforme, statut, etat, jeu] of cas) {
      await t.test(lecteur + ' · ' + statut, async () => {
        const source = creerSourcesPrivees(lecteur === 'OAuth natif' ? {
          env: PSN,
          appelerHttp: async (url) => Response.json(url.pathname.endsWith('/basicPresences') ? {
            basicPresence: { onlineStatus: compte, availability: 'unavailable',
              primaryPlatformInfo: { onlineStatus: plateforme },
              gameTitleInfoList: jeu ? [{ titleName: jeu }] : [] },
          } : sony(url)),
        } : {
          env: { PSN_NPSSO: 'A'.repeat(64) },
          executerPlayStation: async () => ({
            online_id: 'Profil fictif', availability: compte ?? plateforme ?? 'unavailable',
            presence_account_status: compte, presence_platform_status: plateforme,
            presence_availability: 'unavailable', presence_access: 'accessible', game_title: jeu,
          }),
        });
        const carte = await source.lire('service', 'playstation');
        assert.equal(carte.demo, false);
        minuteurs.arreter();
        viderSourcesPrivees();
        const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(carte));
        const widget = new Noeud('article');
        minuteurs.construire(() => monter(widget, { label: 'PlayStation' }, { w: 4, h: 2 }));
        await new Promise((ok) => setTimeout(ok, 10));
        fetch.mock.restore();
        const noeuds = widget.lister();
        const pastille = noeuds.find((noeud) => noeud.className === 'appareil-etat');
        const identite = noeuds.find((noeud) => noeud.className === 'console-identite');
        assert.equal(identite.enfants.find((noeud) => noeud.tag === 'small')?.textContent, statut);
        assert.equal(pastille.attributs['aria-label'], statut);
        assert.equal(pastille.dataset.etat, etat);
        assert.equal(noeuds.some((noeud) => noeud.className === 'appareil-titre'), false);
      });
    }
  }
});

test('PlayStation demande toutes les plateformes et donne la priorité au statut du compte', async () => {
  let requetePresence;
  const lire = creerPlayStationNative(PSN, null, async (url) => {
    if (url.pathname.endsWith('/basicPresences')) {
      requetePresence = url.searchParams;
      return Response.json({ basicPresence: {
        onlineStatus: 'online', availability: 'unavailable',
        primaryPlatformInfo: { onlineStatus: 'offline', platform: 'PS5' },
        gameTitleInfoList: [{ titleName: 'Jeu fictif' }],
      } });
    }
    return Response.json(sony(url));
  });
  const lignes = Object.fromEntries(await lire());
  assert.equal(lignes.Statut, 'En jeu');
  assert.equal(lignes['Présence compte'], 'En ligne');
  assert.equal(lignes.Disponibilité, 'Indisponible');
  assert.equal(lignes.Plateforme, 'PS5');
  assert.equal(lignes['Statut console'], 'Hors ligne');
  assert.equal(lignes['Accès présence'], 'Accessible');
  assert.equal(lignes['En cours'], 'Jeu fictif');
  assert.equal(requetePresence.get('type'), 'primary');
  assert.equal(requetePresence.get('platforms'), 'PS4,PS5,MOBILE_APP,PSPC');
  assert.equal(requetePresence.get('withOwnGameTitleInfo'), 'true');
});

test('PlayStation ne déduit pas En ligne d’une plateforme quand le compte est Hors ligne', async () => {
  const lire = creerPlayStationNative(PSN, null, async (url) => {
    if (url.pathname.endsWith('/basicPresences')) return Response.json({ basicPresence: {
      onlineStatus: 'offline', availability: 'availableToPlay',
      primaryPlatformInfo: { onlineStatus: 'online' },
      gameTitleInfoList: [{ titleName: 'Jeu fictif' }],
    } });
    return Response.json(sony(url));
  });
  const lignes = Object.fromEntries(await lire());
  assert.equal(lignes.Statut, 'Hors ligne');
  assert.equal(lignes['Présence compte'], 'Hors ligne');
  assert.equal(lignes['En cours'], undefined);
});

test('PlayStation signale séparément une console hors ligne si le compte est inconnu', async () => {
  const lire = creerPlayStationNative(PSN, null, async (url) => {
    if (url.pathname.endsWith('/basicPresences')) return Response.json({ basicPresence: {
      availability: 'unavailable', primaryPlatformInfo: { onlineStatus: 'offline', platform: 'PS5' },
    } });
    return Response.json(sony(url));
  });
  const lignes = Object.fromEntries(await lire());
  assert.equal(lignes.Statut, 'Console hors ligne');
  assert.equal(lignes['Présence compte'], 'Inconnue');
  assert.equal(lignes.Disponibilité, 'Indisponible');
  assert.equal(lignes.Plateforme, 'PS5');
  assert.equal(lignes['Statut console'], 'Hors ligne');
  assert.equal(lignes['Accès présence'], 'Accessible');
  assert.equal(lignes['En cours'], undefined);
});

test('PlayStation n’appelle pas Masquée une présence refusée par l’API', async () => {
  const lire = creerPlayStationNative(PSN, null, async (url) => {
    if (url.pathname.endsWith('/basicPresences')) return new Response(null, { status: 403 });
    return Response.json(sony(url));
  });
  const lignes = Object.fromEntries(await lire());
  assert.equal(lignes.Statut, 'Présence inaccessible');
  assert.equal(lignes['Présence compte'], 'Inconnue');
  assert.equal(lignes['Accès présence'], 'Refusé');
});

test('PlayStation oublie la présence mise en cache après un refus', async () => {
  let maintenant = Date.parse('2026-11-24T20:00:00Z');
  let reponsePresence = 200;
  const lire = creerPlayStationNative(PSN, null, async (url) => {
    if (!url.pathname.endsWith('/basicPresences')) return Response.json(sony(url));
    if (reponsePresence !== 200) return new Response(null, { status: reponsePresence });
    return Response.json({ basicPresence: {
      onlineStatus: 'online', availability: 'availableToPlay', lastOnlineDate: HORS_LIGNE,
      primaryPlatformInfo: { onlineStatus: 'online', platform: 'PS5' },
      gameTitleInfoList: [{ titleName: 'Jeu fictif' }],
    } });
  }, () => maintenant);

  const initial = Object.fromEntries(await lire());
  assert.equal(initial.Statut, 'En jeu');
  assert.equal(initial['En cours'], 'Jeu fictif');

  for (const [code, statut, acces] of [
    [403, 'Présence inaccessible', 'Refusé'],
    [503, 'Présence indisponible', 'Inaccessible'],
  ]) {
    maintenant += 60_000;
    reponsePresence = code;
    const lignes = Object.fromEntries(await lire());
    assert.equal(lignes.Statut, statut);
    assert.equal(lignes['Accès présence'], acces);
    assert.equal(lignes['Présence compte'], 'Inconnue');
    assert.equal(lignes.Disponibilité, 'Inconnue');
    assert.equal(lignes.Plateforme, 'Inconnue');
    assert.equal(lignes['Statut console'], 'Inconnu');
    assert.equal(lignes['Dern. conn'], undefined);
    assert.equal(lignes['Présence relevée'], undefined);
    assert.equal(lignes['En cours'], undefined);
    assert.equal(lignes.Niveau, 309);
  }

  maintenant += 60_000;
  reponsePresence = 200;
  assert.equal(Object.fromEntries(await lire()).Statut, 'En jeu');
});

for (const [nom, env, simuler, creer] of [
  ['playstation', PSN, sony, creerPlayStationNative], ['xbox', XBOX, xbox, creerXboxNatif],
]) {
  test(nom + ' projette le profil hors ligne et les listes, avec des images opaques', async () => {
    const source = creerSourcesPrivees({ env, appelerHttp: async (url, options) => {
      assert.equal(options.redirect, 'manual');
      assert.ok(options.signal);
      return Response.json(simuler(url));
    } });
    const carte = await source.lire('service', nom);
    const lignes = Object.fromEntries(carte.valeurs.map(({ libelle, valeur }) => [libelle, valeur]));
    assert.equal(carte.pseudo, 'PortailDemo');
    assert.equal(lignes.Statut, 'Hors ligne');
    assert.ok(lignes['Dern. conn']);
    assert.equal(lignes['En cours'], undefined);
    if (nom === 'playstation') {
      assert.deepEqual([lignes.Niveau, lignes.Progression, lignes.Platine, lignes.Or, lignes.Argent, lignes.Bronze, lignes.Total],
        [309, 64, 2, 184, 537, 2320, 3043]);
      assert.deepEqual(carte.valeurs.find((v) => v.libelle === 'Jeux récents').valeur.map(({ minutes, progression }) => [minutes, progression]), [[12030, 25]]);
    } else {
      assert.deepEqual([lignes.Gamerscore, lignes.Amis, lignes.Abonnés, lignes['Abonnem.']], [50880, 3, 1, 0]);
    }
    assert.match(carte.imageId, /^[a-f0-9]{24}$/);
    assert.match(carte.valeurs.find((v) => v.libelle === 'Jeux récents').valeur[0].imageId, /^[a-f0-9]{24}$/);
    assert.equal(carte.valeurs.find((v) => v.libelle === 'Réalisations récentes').valeur.length, 1);
    assert.doesNotMatch(JSON.stringify(carte), /9876543210123456|https?:|fictif|Biographie|accountId|onlineId|xuid/i);
  });

  test(nom + ' met en cache séparément, conserve le dernier relevé en cas de 401, 429 ou 503', async () => {
    let maintenant = Date.parse('2026-11-24T20:00:00Z');
    let statut = 0, profil = 0, presence = 0;
    const lire = creer(env, null, async (url) => {
      const estProfil = url.pathname.endsWith('/profiles') || url.hostname === 'profile.xboxlive.com';
      const estPresence = url.pathname.endsWith('/basicPresences') || url.hostname === 'userpresence.xboxlive.com';
      if (estProfil) profil++;
      if (estPresence) presence++;
      if (statut && (estProfil || estPresence)) return new Response(null, { status: statut });
      return Response.json(simuler(url));
    }, () => maintenant);
    await Promise.all([lire(), lire()]);
    assert.deepEqual([profil, presence], [1, 1]);
    maintenant += 60_000;
    await lire();
    assert.deepEqual([profil, presence], [1, 2]);
    for (const erreur of [401, 429, 503]) {
      statut = erreur;
      maintenant += 15 * 60_000;
      const donnees = Object.fromEntries(await lire());
      assert.equal(donnees.Pseudo, 'PortailDemo');
      assert.equal(donnees.Statut, nom === 'playstation' ? 'Présence périmée' : 'Hors ligne');
      assert.equal(donnees['Présence relevée'], '2026-11-24T20:01:00.000Z');
      assert.equal(donnees['Profil relevé'], '2026-11-24T20:00:00.000Z');
    }
    statut = 0;
    maintenant += 15 * 60_000;
    const retour = Object.fromEntries(await lire());
    assert.equal(retour['Présence relevée'], undefined);
    assert.equal(retour['Profil relevé'], undefined);
  });
}

test('PlayStation conserve la présence avec un résumé partiel et associe le pourcentage par identifiant de jeu', async () => {
  const source = creerSourcesPrivees({ env: PSN, appelerHttp: async (url) => {
    if (url.hostname === 'us-prof.np.community.playstation.net') {
      assert.equal(url.searchParams.get('fields'), 'plus');
      return Response.json({ profile: { plus: 0 } });
    }
    if (url.pathname.endsWith('/profiles')) return Response.json({ accountId: ID, onlineId: 'Joueur-Test' });
    if (url.pathname.endsWith('/trophySummary')) return Response.json({ trophyLevel: 309, progress: 133, earnedTrophies: { bronze: 0 } });
    if (url.pathname.endsWith('/titles')) return Response.json({ titles: [{ titleId: 'PPSA12345_00', name: 'Circuit', playDuration: 'sans durée' }] });
    if (url.searchParams.has('npTitleIds')) {
      assert.equal(url.searchParams.get('npTitleIds'), 'PPSA12345_00');
      return Response.json({ titles: [{ npTitleId: 'PPSA12345_00', trophyTitles: [{ trophyTitleName: 'Autre traduction', progress: 0 }] }] });
    }
    if (url.pathname.endsWith('/trophyTitles')) return new Response(null, { status: 403 });
    return Response.json(sony(url));
  } });
  const carte = await source.lire('service', 'playstation');
  const v = Object.fromEntries(carte.valeurs.map(({ libelle, valeur }) => [libelle, valeur]));
  assert.deepEqual([v.Statut, v.Niveau, v.Bronze, v['PS Plus']], ['Hors ligne', 309, 0, 'Inactif']);
  assert.deepEqual(v['Jeux récents'], [{ titre: 'Circuit', progression: 0 }]);
  for (const cle of ['Or', 'Total', 'Progression', 'Réalisations récentes']) assert.equal(v[cle], undefined);
});

test('Xbox récupère la pochette du titre actif et laisse les compteurs manquants de côté', async () => {
  const source = creerSourcesPrivees({ env: XBOX, appelerHttp: async (url, options) => {
    if (url.hostname === 'userpresence.xboxlive.com') return Response.json({ state: 'Online',
      devices: [{ titles: [{ id: '2718', state: 'Active', placement: 'Full', name: 'Course en cours' }] }] });
    if (url.hostname === 'titlehub.xboxlive.com' && url.pathname.includes('titleid(2718)')) {
      assert.equal(url.pathname, '/users/xuid(' + ID + ')/titles/titleid(2718)/decoration/image');
      assert.equal(options.headers['x-xbl-contract-version'], '2');
      return Response.json({ titles: [{ displayImage: 'https://store-images.s-microsoft.com/pochette.png' }] });
    }
    if (url.hostname === 'store-images.s-microsoft.com') {
      assert.equal(options.headers.Authorization, undefined);
      return new Response(Buffer.from('89504e470d0a1a0a', 'hex'), { headers: { 'Content-Type': 'image/png' } });
    }
    if (url.hostname === 'peoplehub.xboxlive.com' && url.pathname.endsWith('/decoration/detail')) {
      return Response.json({ people: [], pagingInfo: { continuationToken: 'page-suivante' } });
    }
    if (['peoplehub.xboxlive.com', 'social.xboxlive.com', 'achievements.xboxlive.com'].includes(url.hostname)) {
      return new Response(null, { status: 429 });
    }
    return Response.json(xbox(url));
  } });
  const carte = await source.lire('service', 'xbox');
  const v = Object.fromEntries(carte.valeurs.map(({ libelle, valeur }) => [libelle, valeur]));
  assert.deepEqual([v.Statut, v['En cours'], v.Gamerscore], ['En jeu', 'Course en cours', 50880]);
  assert.equal(v.Amis, undefined);
  assert.equal(v['Réalisations récentes'], undefined);
  assert.match(carte.pochetteId, /^[a-f0-9]{24}$/);
  assert.equal((await source.imageAvatar(carte.pochetteId)).type, 'image/png');
});
