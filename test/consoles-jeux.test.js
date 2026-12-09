// Jeux, trophées et succès des consoles sur des réponses d’API fictives (#877, #844).
import assert from 'node:assert/strict';
import test from 'node:test';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerCacheFiches, elementsConsole, nomComparable, rarete } from '../server/prive/sources/consoles-jeux.js';

const PSN = { PSN_CLIENT_ID: 'client-fictif', PSN_CLIENT_SECRET: 'secret-fictif', PSN_REFRESH_TOKEN: 'renouvellement-fictif' };
const XBOX = { XBOX_CLIENT_ID: 'application-fictive', XBOX_REFRESH_TOKEN: 'renouvellement-fictif' };
const ID = '9876543210123456';
const IMG_PS = (n) => 'https://psnobj.prod.dl.playstation.net/' + n + '.png';
const IMG_XB = (n) => 'https://store-images.s-microsoft.com/image/' + n;
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const jour = (j) => '2026-11-' + String(j).padStart(2, '0') + 'T20:00:00Z';
const valeurs = (carte) => Object.fromEntries(carte.valeurs.map(({ libelle, valeur }) => [libelle, valeur]));

// 70 jeux à trophées sur deux pages ; la troisième ne doit jamais être demandée.
const titreTrophees = (i) => ({ npCommunicationId: 'NPWR' + String(10000 + i) + '_00', trophyTitleName: 'Jeu fictif ' + i,
  trophyTitlePlatform: i % 2 ? 'PS4' : 'PS5', progress: i % 101, trophyTitleIconUrl: IMG_PS('icone-' + i),
  lastUpdatedDateTime: new Date(Date.parse('2026-11-30T00:00:00Z') - i * 86_400_000).toISOString(),
  earnedTrophies: { bronze: i, silver: 2, gold: 1, platinum: i === 0 ? 1 : 0 }, definedTrophies: { bronze: 80, silver: 10, gold: 4, platinum: 1 } });

function sony(journal) {
  return async (url) => {
    journal.push(url.pathname + url.search);
    const json = (corps) => Response.json(corps);
    if (url.pathname.endsWith('/token')) return json({ access_token: 'acces-fictif', expires_in: 3600 });
    if (url.pathname.endsWith('/profiles')) return json({ accountId: ID, onlineId: 'JoueurFictif' });
    if (url.pathname.endsWith('/trophySummary')) return json({ trophyLevel: 309, progress: 64, earnedTrophies: { platinum: 2, gold: 18, silver: 53, bronze: 232 } });
    if (url.pathname.endsWith('/basicPresences')) return json({ basicPresence: { onlineStatus: 'offline' } });
    if (url.pathname.endsWith('/titles')) {
      return json({ titles: [{ name: 'Jeu fictif 1™', titleId: 'PPSA00001_00', playDuration: 'PT20H30M', lastPlayedDateTime: '2026-12-01T21:00:00Z', imageUrl: IMG_PS('jaquette-1') },
        { name: 'Jeu sans trophée', titleId: 'PPSA00002_00', playDuration: 'PT1H', lastPlayedDateTime: '2026-11-30T12:00:00Z', imageUrl: IMG_PS('jaquette-2') }] });
    }
    if (url.pathname.includes('/titles/trophyTitles')) return json({ titles: [] });
    if (url.pathname.endsWith('/trophyTitles')) {
      const debut = Number(url.searchParams.get('offset'));
      assert.equal(url.searchParams.get('limit'), '50');
      return json({ totalItemCount: 500, trophyTitles: Array.from({ length: 50 }, (_, i) => titreTrophees(debut + i)).filter((t) => Number(t.npCommunicationId.slice(4, 9)) < 10070) });
    }
    if (url.pathname.includes('/npCommunicationIds/')) {
      const utilisateur = url.pathname.includes('/users/');
      return json({ trophies: Array.from({ length: 4 }, (_, i) => utilisateur
        ? { trophyId: i, earned: i < 2, earnedDateTime: i < 2 ? jour(20 + i) : undefined, trophyEarnedRate: String(40 - i * 10) + '.25' }
        : { trophyId: i, trophyName: 'Trophée ' + i, trophyDetail: 'Détail ' + i, trophyType: ['platinum', 'gold', 'silver', 'bronze'][i],
          trophyHidden: i === 3, trophyIconUrl: IMG_PS('trophee-' + i) }) });
    }
    throw new Error('Route imprévue ' + url.pathname);
  };
}

test('PlayStation : liste des jeux paginée et bornée, reliée aux trophées, sans identifiant ni adresse', async () => {
  const journal = [];
  const source = creerSourcesPrivees({ env: PSN, appelerHttp: sony(journal) });
  const v = valeurs(await source.lire('service', 'playstation'));
  assert.deepEqual(journal.filter((c) => /\/trophyTitles\?/.test(c) && !c.includes('npTitleIds')).map((c) => new URL(c, 'https://x').searchParams.get('offset')), ['0', '50']);
  const jeux = v['Jeux récents'];
  assert.equal(jeux.length, 48);
  // Jeu joué relié à sa liste de trophées par son nom (marque ™ ignorée) : jaquette, temps et progression réunis.
  const [premier] = jeux;
  assert.deepEqual([premier.titre, premier.minutes, premier.progression, premier.cle, premier.plateforme], ['Jeu fictif 1™', 1230, 1, 'NPWR10001_00', 'PS4']);
  assert.deepEqual(premier.obtenus, { platine: 0, or: 1, argent: 2, bronze: 1 });
  assert.deepEqual(premier.definis, { platine: 1, or: 4, argent: 10, bronze: 80 });
  assert.match(premier.imageId, /^[a-f0-9]{24}$/);
  assert.ok(jeux.some((j) => j.titre === 'Jeu sans trophée' && j.progression === undefined && !j.cle));
  assert.equal(jeux.filter((j) => j.titre === 'Jeu fictif 1').length, 0, 'le jeu relié n’apparaît pas deux fois');
  assert.ok(jeux.every((j, i) => i === 0 || (jeux[i - 1].date ?? '') >= (j.date ?? '')), 'du plus récent au plus ancien');
  // Derniers trophées : métal, jeu et rareté, au plus douze.
  const faits = v['Réalisations récentes'];
  assert.ok(faits.length > 0 && faits.length <= 12);
  assert.deepEqual(Object.keys(faits[0]).sort(), ['date', 'imageId', 'jeu', 'metal', 'rarete', 'titre']);
  assert.equal(faits[0].rarete, 30.3);
  assert.doesNotMatch(JSON.stringify(v), new RegExp(ID + '|https?:|acces-fictif|secret-fictif'));
});

test('PlayStation : fiche d’un jeu à la demande, trophée caché masqué, jeu inconnu refusé sans requête', async () => {
  const journal = [];
  const source = creerSourcesPrivees({ env: PSN, appelerHttp: sony(journal) });
  await source.lire('service', 'playstation');
  const avant = journal.length;
  for (const cle of ['NPWR99999_00', '../../users', 'NPWR10001_00/../x', '', undefined]) assert.equal(await source.lireJeuConsole('playstation', cle), null);
  assert.equal(journal.length, avant, 'aucune requête pour un jeu hors de la liste');
  const fiche = await source.lireJeuConsole('playstation', 'NPWR10001_00');
  assert.equal(journal.length, avant + 2);
  assert.deepEqual(fiche.elements.map((e) => [e.titre, e.obtenu, e.metal]),
    [['Trophée 1', true, 'or'], ['Trophée 0', true, 'platine'], ['Trophée 2', false, 'argent'], ['Trophée caché', false, 'bronze']]);
  assert.equal(fiche.elements[3].description, null);
  assert.equal(fiche.elements[3].imageId, null);
  assert.match(fiche.elements[0].imageId, /^[a-f0-9]{24}$/);
  assert.doesNotMatch(JSON.stringify(fiche), new RegExp(ID + '|https?:'));
  await source.lireJeuConsole('playstation', 'NPWR10001_00');
  assert.equal(journal.length, avant + 2, 'fiche gardée en cache');
  assert.equal(await source.lireJeuConsole('appletv', 'NPWR10001_00'), null);
});

function xbox(journal) {
  return async (url, options) => {
    journal.push(url.hostname + url.pathname + url.search);
    const json = (corps) => Response.json(corps);
    switch (url.hostname) {
      case 'login.microsoftonline.com': return json({ access_token: 'acces-fictif' });
      case 'user.auth.xboxlive.com': return json({ Token: 'utilisateur-fictif' });
      case 'xsts.auth.xboxlive.com': return json({ Token: 'xsts-fictif', DisplayClaims: { xui: [{ uhs: '12345' }] } });
      case 'profile.xboxlive.com': return json({ profileUsers: [{ id: ID, settings: [{ id: 'Gamertag', value: 'JoueurFictif' }, { id: 'Gamerscore', value: '50880' }] }] });
      case 'userpresence.xboxlive.com': return json({ state: 'Offline' });
      case 'peoplehub.xboxlive.com': return json({ friendCount: 3, followerCount: 1, followingCount: 0, hasGamePass: true });
      case 'titlehub.xboxlive.com': {
        assert.equal(options.headers['x-xbl-contract-version'], '2');
        const suite = url.searchParams.get('continuationToken');
        assert.equal(url.searchParams.get('maxItems'), '48');
        const debut = suite ? 48 : 0;
        return json({ continuationToken: suite ? 'page-3-ignoree' : 'page-2', titles: Array.from({ length: suite ? 10 : 48 }, (_, i) => ({
          titleId: String(1000 + debut + i), name: 'Jeu Xbox ' + (debut + i), type: 'Game', devices: ['XboxSeries', 'PC'],
          displayImage: IMG_XB('jeu-' + (debut + i)), images: [{ type: 'BoxArt', url: 'https://images-eds-ssl.xboxlive.com/boxart-' + i }],
          titleHistory: { lastTimePlayed: new Date(Date.parse('2026-12-01T00:00:00Z') - (debut + i) * 3_600_000).toISOString() },
          achievement: { currentGamerscore: 440, totalGamerscore: 1000, currentAchievements: 12, totalAchievements: 50, progressPercentage: 44 } })) });
      }
      case 'achievements.xboxlive.com':
        if (url.searchParams.get('unlockedOnly')) {
          assert.equal(url.searchParams.get('maxItems'), '12');
          return json({ achievements: [{ name: 'Premier rallye', progressState: 'Achieved', progression: { timeUnlocked: jour(28) },
            titleAssociations: [{ name: 'Jeu Xbox 0', id: 1000 }], rarity: { currentPercentage: 12.34 },
            rewards: [{ type: 'Gamerscore', value: '10' }], mediaAssets: [{ type: 'Icon', url: IMG_XB('succes') }] }] });
        }
        assert.equal(url.searchParams.get('titleId'), '1000');
        return json({ achievements: [
          { name: 'Verrouillé', progressState: 'NotStarted', lockedDescription: 'À découvrir', rarity: { currentPercentage: 50 }, rewards: [{ type: 'Gamerscore', value: '20' }] },
          { name: 'Secret', isSecret: true, progressState: 'NotStarted', description: 'Ne pas révéler', mediaAssets: [{ type: 'Icon', url: IMG_XB('secret') }] },
          { name: 'Premier rallye', description: 'Gagner une course', progressState: 'Achieved', progression: { timeUnlocked: jour(28) },
            rewards: [{ type: 'Gamerscore', value: '10' }], mediaAssets: [{ type: 'Icon', url: IMG_XB('succes') }] }] });
      case 'store-images.s-microsoft.com': return new Response(PNG, { headers: { 'Content-Type': 'image/png' } });
      default: throw new Error('Route imprévue ' + url.hostname);
    }
  };
}

test('Xbox : historique paginé et borné, fiche complète conservée jusqu’au navigateur (#844)', async () => {
  const journal = [];
  const source = creerSourcesPrivees({ env: XBOX, appelerHttp: xbox(journal) });
  const v = valeurs(await source.lire('service', 'xbox'));
  assert.equal(journal.filter((c) => c.startsWith('titlehub')).length, 2, 'deux pages au plus');
  const jeux = v['Jeux récents'];
  assert.equal(jeux.length, 48);
  assert.deepEqual([jeux[0].titre, jeux[0].score, jeux[0].total, jeux[0].succes, jeux[0].succesTotal, jeux[0].progression, jeux[0].plateforme, jeux[0].cle],
    ['Jeu Xbox 0', 440, 1000, 12, 50, 44, 'Xbox Series', '1000']);
  assert.ok(jeux[0].date);
  assert.equal((await source.imageAvatar(jeux[0].imageId)).type, 'image/png', 'vignette lue sur le CDN du Store, réduite');
  const [succes] = v['Réalisations récentes'];
  assert.deepEqual([succes.titre, succes.score, succes.jeu, succes.rarete], ['Premier rallye', 10, 'Jeu Xbox 0', 12.3]);
  assert.doesNotMatch(JSON.stringify(v), new RegExp(ID + '|https?:|xsts-fictif|acces-fictif'));
});

test('Xbox : succès d’un jeu à la demande, secret masqué, jeu inconnu refusé sans requête', async () => {
  const journal = [];
  const source = creerSourcesPrivees({ env: XBOX, appelerHttp: xbox(journal) });
  await source.lire('service', 'xbox');
  const avant = journal.length;
  for (const cle of ['999', 'xuid(1)', '1000&maxItems=9999', '12345678901']) assert.equal(await source.lireJeuConsole('xbox', cle), null);
  assert.equal(journal.length, avant);
  const fiche = await source.lireJeuConsole('xbox', '1000');
  assert.equal(journal.length, avant + 1);
  assert.deepEqual(fiche.elements.map((e) => [e.titre, e.obtenu, e.score ?? null]), [['Premier rallye', true, 10], ['Verrouillé', false, 20], ['Succès secret', false, null]]);
  assert.equal(fiche.elements[1].description, 'À découvrir');
  assert.equal(fiche.elements[2].description, null);
  assert.equal(fiche.elements[2].imageId, null);
  assert.doesNotMatch(JSON.stringify(fiche), /Ne pas révéler|https?:/);
});

test('projection : champs inconnus écartés, bornes et formats respectés', () => {
  const texte = (t) => typeof t === 'string' && !t.includes('://') ? t : null;
  const jeux = elementsConsole('Jeux récents', Array.from({ length: 80 }, (_, i) => ({ titre: 'Jeu ' + i, cle: i ? 'NPWR12345_00' : '../x',
    plateforme: i ? 'PS5' : 'Atari', progression: 140, url: 'https://exemple.test', obtenus: { platine: 1, or: 2, argent: 3, bronze: -1 } })), texte);
  assert.equal(jeux.length, 48);
  assert.deepEqual(jeux[0], { titre: 'Jeu 0' });
  assert.deepEqual(jeux[1], { titre: 'Jeu 1', cle: 'NPWR12345_00', plateforme: 'PS5' });
  assert.equal(elementsConsole('Réalisations récentes', Array.from({ length: 30 }, () => ({ titre: 'T', metal: 'diamant', rarete: '101' })), texte).length, 12);
  assert.deepEqual(elementsConsole('Réalisations récentes', [{ titre: 'T', metal: 'or', rarete: '4.56', jeu: 'https://x' }], texte), [{ titre: 'T', metal: 'or', rarete: 4.6 }]);
  assert.deepEqual(elementsConsole('Autre', [{ titre: 'T' }], texte), []);
  assert.equal(nomComparable('Jeu Fictif™ : Édition'), nomComparable('jeu fictif edition'));
  assert.deepEqual([rarete('12.5'), rarete(7), rarete('abc'), rarete(-1)], [12.5, 7, null, null]);
});

test('cache des fiches : borné, expiré après dix minutes, échec retenté après une minute', async () => {
  let maintenant = 0, appels = 0;
  const obtenir = creerCacheFiches(() => maintenant, { max: 2 });
  const charger = () => { appels++; return { n: appels }; };
  await obtenir('a', charger); await obtenir('a', charger);
  assert.equal(appels, 1);
  await obtenir('b', charger); await obtenir('c', charger); await obtenir('a', charger);
  assert.equal(appels, 4, 'au plus deux fiches gardées');
  maintenant += 10 * 60_000;
  await obtenir('a', charger);
  assert.equal(appels, 5);
  await assert.rejects(obtenir('panne', () => { appels++; throw new Error('indisponible'); }));
  await assert.rejects(obtenir('panne', charger));
  assert.equal(appels, 6, 'pas de nouvel essai immédiat');
  maintenant += 60_000;
  assert.deepEqual(await obtenir('panne', charger), { n: 7 });
});
