// Jeux, trophées et succès des consoles sur des réponses d’API fictives (#877, #844).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerCacheFiches, elementsConsole, nomComparable, rarete } from '../server/prive/sources/consoles-jeux.js';
import { creerPlayStationNative } from '../server/prive/sources/playstation-native.js';
import { modelePlayStation } from '../modules/playstation/portail/playstation-modele.js';
import { lireProfil } from '../modules/xbox/portail/xbox-modele.js';
import { pageAccueil } from '../web/public/app-console-vues.js';
import { CADENCES } from '../web/public/cadences-sources.js';
import { installerDom } from './dom-minimal.mjs';

// Le modèle et les vues sont ceux de l’app. Seule l’ouverture de la fenêtre est remplacée.
const facade = new URL('../web/public/', import.meta.url);
const socle = 'data:text/javascript,' + encodeURIComponent(`
  export { el } from '${new URL('dom.js', facade)}';
  export { anneau, nombres, quand } from '${new URL('app-console-vues.js', facade)}';
  export { carte } from '${new URL('vues-machine.js', facade)}';
  export const ouvrirConsole = ({ lire }) => lire;
`);
const resolution = registerHooks({ resolve: (nom, contexte, suivant) =>
  suivant(nom === '/app/socle.js' ? socle : nom, contexte) });
const { ouvrirApp } = await import('../modules/playstation/portail/playstation.js');
resolution.deregister();
const lirePlayStation = ouvrirApp();

function accueilPlayStation(carte, t) {
  installerDom();
  t.after(() => { delete globalThis.document; });
  const vue = lirePlayStation(carte);
  const accueil = pageAccueil(vue, { nom: 'PlayStation', etat: () => vue.alerte, renouveler: () => null });
  return { vue, accueil };
}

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
      return json({ titles: [{ name: 'Jeu fictif 1™', titleId: 'CUSA00001_00', playDuration: 'PT20H30M', lastPlayedDateTime: '2026-12-01T21:00:00Z', imageUrl: IMG_PS('jaquette-1') },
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

test('PlayStation : un rapprochement par nom respecte la réponse par identifiant et la plateforme', async () => {
  const platine = { ...titreTrophees(1), progress: 100, earnedTrophies: titreTrophees(0).earnedTrophies };
  const appeler = sony([]);
  for (const [titleId, identifiantPresent, platform] of [
    ['PPSA00001_00', true],
    ['CUSA00001_00', true],
    ['PPSA00001_00', false],
    ['AAAA00001_00', false, 'PS5'],
  ]) {
    const source = creerSourcesPrivees({ env: PSN, appelerHttp: async (url) => {
      if (url.pathname.endsWith('/titles')) return Response.json({ titles: [
        { name: platine.trophyTitleName, titleId, platform, lastPlayedDateTime: jour(30), playDuration: 'PT1H' },
      ] });
      if (url.searchParams.has('npTitleIds')) {
        return Response.json({ titles: identifiantPresent ? [{ npTitleId: titleId, trophyTitles: [] }] : [] });
      }
      if (url.pathname.endsWith('/trophyTitles')) return Response.json({ trophyTitles: [platine] });
      return appeler(url);
    } });
    const jeux = modelePlayStation(await source.lire('service', 'playstation')).jeux;
    const joue = jeux.find((jeu) => jeu.minutes === 60);
    assert.deepEqual([joue.progression, joue.obtenus, joue.cle], [null, undefined, undefined]);
    assert.ok(jeux.some((jeu) => jeu.plateforme === 'PS4' && jeu.obtenus?.platine === 1 && jeu.cle === platine.npCommunicationId));
  }
});

test('PlayStation : un refus de l’historique reste visible avec un catalogue de trophées', async (t) => {
  const appeler = sony([]);
  const source = creerSourcesPrivees({ env: PSN, journal: () => {}, appelerHttp: async (url) => {
    if (url.pathname.endsWith('/titles')) return new Response(null, { status: 403 });
    return appeler(url);
  } });
  const carte = await source.lire('service', 'playstation');
  const { vue, accueil } = accueilPlayStation(carte, t);
  assert.equal(valeurs(carte)['Accès jeux'], 'Refusé');
  assert.match(accueil.textContent, /refusé l’accès à l’historique/);
  assert.ok(accueil.tous('h2').some((titre) => titre.textContent === 'Catalogue de trophées'));
  assert.doesNotMatch(accueil.textContent, /Joués récemment|Dernier jeu/);
  const tuiles = accueil.tous('button').filter((noeud) => noeud.className === 'cs-tuile');
  assert.ok(tuiles.length && tuiles.every((tuile) => tuile.textContent.includes('Trophées') && !tuile.tous('time').length));
  assert.equal(vue.jeux[0].detail.find(([libelle]) => libelle === 'Trophées mis à jour')?.[1].getAttribute('datetime'),
    titreTrophees(0).lastUpdatedDateTime);
  assert.ok(vue.jeux.every((jeu) => jeu.duCatalogue));
});

test('PlayStation : les champs de trophées invalides par identifiant laissent les valeurs du catalogue', async () => {
  const titre = { ...titreTrophees(0), progress: 100 };
  const appeler = sony([]);
  for (const [progress, earnedTrophies, definedTrophies, attendu] of [
    [null, null, null, [100, 1, 80]],
    [101, { platinum: -1 }, [], [100, 1, 80]],
    [0, null, { ...titre.definedTrophies, bronze: 0 }, [0, 1, 0]],
  ]) {
    const source = creerSourcesPrivees({ env: PSN, appelerHttp: async (url) => {
      if (url.pathname.endsWith('/titles')) return Response.json({ titles: [
        { name: 'Circuit nocturne', titleId: 'PPSA00001_00', playDuration: 'PT1H' },
      ] });
      if (url.searchParams.has('npTitleIds')) return Response.json({ titles: [
        { npTitleId: 'PPSA00001_00', trophyTitles: [{ npCommunicationId: titre.npCommunicationId, progress, earnedTrophies, definedTrophies }] },
      ] });
      if (url.pathname.endsWith('/trophyTitles')) return Response.json({ trophyTitles: [titre] });
      return appeler(url);
    } });
    const [jeu] = modelePlayStation(await source.lire('service', 'playstation')).jeux;
    assert.deepEqual([jeu.progression, jeu.obtenus?.platine, jeu.definis?.bronze], attendu);
  }
});

test('PlayStation : l’historique vide ne masque pas la date de présence gardée après un 503', async (t) => {
  const premierReleve = Date.parse(jour(20));
  let maintenant = premierReleve;
  const appeler = sony([]);
  const lire = creerPlayStationNative(PSN, null, async (url) => {
    if (url.pathname.endsWith('/basicPresences')) {
      return maintenant === premierReleve ? Response.json({ basicPresence: { onlineStatus: 'online' } })
        : new Response(null, { status: 503 });
    }
    if (url.pathname.endsWith('/titles')) return Response.json({ titles: [] });
    if (url.pathname.endsWith('/trophyTitles')) return Response.json({ trophyTitles: [] });
    return appeler(url);
  }, () => maintenant);
  await lire();
  maintenant += CADENCES.presenceConsole;
  const paires = await lire();
  const date = new Date(premierReleve).toISOString();
  assert.equal(new Map(paires).get('Présence relevée'), date);
  const { vue, accueil } = accueilPlayStation({ valeurs: paires.map(([libelle, valeur]) => ({ libelle, valeur })) }, t);
  assert.match(accueil.textContent, /Données en cache du/);
  assert.match(accueil.textContent, /aucun jeu récent/);
  assert.equal(accueil.tous('br').length, 1);
  assert.equal(accueil.tous('time')[0]?.getAttribute('datetime'), date);
  assert.equal(vue.avance.find(([libelle]) => libelle === 'Présence relevée')?.[1].getAttribute('datetime'), date);
  assert.ok(vue.notes.some((note) => /aucun jeu récent/.test(note)));
});

test('PlayStation : liste vide, refusée ou invalide avec un profil et des trophées lisibles (#896)', async (t) => {
  for (const [etat, reponse, message, trace] of [
    ['Vide', () => Response.json({ titles: [] }), /aucun jeu/i, []],
    ['Refusé', () => Response.json({ detail: ID + ' acces-fictif' }, { status: 403 }), /refusé/i, ['PlayStation : accès à la liste des jeux refusé']],
    ['Inaccessible', () => Response.json({ detail: ID + ' acces-fictif' }), /pas pu être lue/i, ['PlayStation : lecture de la liste des jeux impossible']],
  ]) {
    await t.test(etat, async () => {
      const journal = [], appels = [];
      const appeler = sony(appels);
      const source = creerSourcesPrivees({ env: PSN, journal: (ligne) => journal.push(ligne), appelerHttp: async (url, options) => {
        if (url.pathname.endsWith('/titles')) { appels.push('jeux'); return reponse(); }
        if (url.pathname.endsWith('/trophyTitles')) return Response.json({ trophyTitles: [] });
        return appeler(url, options);
      } });
      const carte = await source.lire('service', 'playstation');
      const modele = modelePlayStation(carte);
      assert.equal(carte.etat, 'ok');
      assert.deepEqual([modele.niveau, modele.trophees.platine], [309, 2]);
      assert.deepEqual(modele.vues, ['accueil', 'trophees']);
      assert.equal(valeurs(carte)['Accès jeux'], etat);
      assert.match(modele.alerteJeux, message);
      await source.lire('service', 'playstation');
      assert.equal(appels.filter((appel) => appel === 'jeux').length, 1);
      assert.deepEqual(journal, trace);
    });
  }
});

test('PlayStation : la progression par identifiant conserve les jaquettes et le détail du catalogue (#877)', async () => {
  const appeler = sony([]);
  const source = creerSourcesPrivees({ env: PSN, appelerHttp: async (url, options) => {
    if (url.pathname.endsWith('/titles')) return Response.json({ titles: [
      { name: 'Circuit nocturne', titleId: 'PPSA00001_00', lastPlayedDateTime: jour(30) },
      { name: 'Jeu fictif 1™', titleId: 'CUSA00002_00', lastPlayedDateTime: jour(29) },
    ] });
    if (url.searchParams.has('npTitleIds')) return Response.json({ titles: [
      { npTitleId: 'PPSA00001_00', trophyTitles: [{ npCommunicationId: 'NPWR10000_00', progress: 42 }] },
    ] });
    if (url.pathname.endsWith('/icone-0.png')) return new Response(PNG, { headers: { 'Content-Type': 'image/png' } });
    return appeler(url, options);
  } });
  const modele = modelePlayStation(await source.lire('service', 'playstation'));
  assert.deepEqual(modele.vues, ['accueil', 'jeux', 'trophees']);
  assert.equal(modele.jeux.length, 48);
  const [premier, second] = modele.jeux;
  assert.deepEqual([premier.titre, premier.progression, premier.obtenus?.platine, premier.plateforme], ['Circuit nocturne', 42, 1, 'PS5']);
  assert.equal((await source.imageAvatar(premier.imageId))?.type, 'image/png');
  assert.deepEqual([second.titre, second.progression, second.cle], ['Jeu fictif 1™', 1, 'NPWR10001_00']);
  assert.equal(modele.jeux.some((jeu) => jeu.titre === 'Jeu fictif 0' || jeu.titre === 'Jeu fictif 1'), false);
  assert.ok(modele.tropheesRecents.length);
  assert.ok((await source.lireJeuConsole('playstation', premier.cle)).elements.length);
});

test('PlayStation : le catalogue des trophées remplit les onglets quand l’historique est refusé (#877)', async () => {
  const appeler = sony([]);
  const journal = [];
  const source = creerSourcesPrivees({ env: PSN, journal: (ligne) => journal.push(ligne), appelerHttp: async (url, options) =>
    url.pathname.endsWith('/titles') ? new Response(null, { status: 403 }) : appeler(url, options) });
  const modele = modelePlayStation(await source.lire('service', 'playstation'));
  assert.deepEqual(modele.vues, ['accueil', 'jeux', 'trophees']);
  assert.equal(modele.jeux.length, 48);
  assert.ok(modele.jeux.every((jeu) => jeu.imageId && jeu.progression !== null));
  assert.ok(modele.tropheesRecents.length);
  assert.deepEqual(journal, ['PlayStation : accès à la liste des jeux refusé']);
});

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
  assert.equal(premier.duCatalogue, undefined);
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
  const carte = await source.lire('service', 'xbox');
  const v = valeurs(carte);
  assert.equal(journal.filter((c) => c.startsWith('titlehub')).length, 2, 'deux pages au plus');
  const jeux = v['Jeux récents'];
  assert.equal(jeux.length, 48);
  assert.deepEqual([jeux[0].titre, jeux[0].score, jeux[0].total, jeux[0].succes, jeux[0].succesTotal, jeux[0].progression, jeux[0].plateforme, jeux[0].cle],
    ['Jeu Xbox 0', 440, 1000, 12, 50, 44, 'Xbox Series', '1000']);
  assert.ok(jeux[0].date);
  assert.equal((await source.imageAvatar(jeux[0].imageId)).type, 'image/png', 'vignette lue sur le CDN du Store, réduite');
  const [succes] = v['Réalisations récentes'];
  assert.deepEqual([succes.titre, succes.score, succes.jeu, succes.rarete], ['Premier rallye', 10, 'Jeu Xbox 0', 12.3]);
  const profil = lireProfil(carte);
  assert.equal(profil.jeux.length, 48);
  assert.ok(profil.jeux.every((jeu) => /^[a-f0-9]{24}$/.test(jeu.imageId)));
  assert.equal(profil.succes[0].imageId, succes.imageId);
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
