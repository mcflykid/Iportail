import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { projectionPublique, valider } from '../server/disposition.js';
import { formatsAppareil } from '../web/public/services-modele.js';
import { creerPlayStationNative } from '../server/prive/sources/playstation-native.js';

const defaut = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));
function avecWidget(type, config, w = 4, h = 2, options) {
  const d = structuredClone(defaut);
  d.widgets.essai = { type, label: 'Essai', config };
  d.pages.push({ id: 'essai', prive: true, elements: [{ type: 'widget', id: 'essai', col: 0, lig: 0, w, h }] });
  return valider(d, options);
}

test('Xbox accepte le grand format côté client et serveur ; PlayStation n’a que le format moyen', () => {
  assert.deepEqual(formatsAppareil('playstation'), [[4, 2]]);
  assert.equal(avecWidget('prive-appareil', { appareil: 'playstation' }, 4, 4).ok, false);
  assert.equal(avecWidget('prive-appareil', { appareil: 'playstation' }, 4, 2).ok, true);
  assert.deepEqual(formatsAppareil('xbox').slice(0, 3), [[2, 2], [4, 2], [4, 4]]);
  assert.equal(avecWidget('prive-appareil', { appareil: 'xbox' }, 4, 4).ok, true);
  assert.deepEqual(formatsAppareil('appletv'), [[2, 2], [4, 2]]);
  assert.equal(avecWidget('prive-appareil', { appareil: 'imprimante' }, 4, 4).ok, false);
  assert.equal(avecWidget('prive-appareil', { appareil: 'freebox' }, 4, 4).ok, true);
});

test('les formats retirés se réduisent sur place à la lecture des dispositions', () => {
  for (const [type, config, hauteur, taille] of [
    ['prive-appareil', { appareil: 'appletv' }, 4, [4, 2]],
    ['sorties', {}, 6, [4, 4]],
    ['prive-conteneur', { conteneur: 'sonarr', service: 'sonarr' }, 4, [4, 2]],
    ['prive-catalogue', { service: 'sonarr' }, 4, [4, 2]],
    ['prive-camera', {}, 4, [4, 2]],
    ...['cross-seed', 'deunhealth', 'flaresolverr', 'imagemaid', 'iportail', 'profilarr', 'profilarr-parser', 'proxy-portail', 'proxy-serveur'].map((conteneur) =>
      ['prive-conteneur', { conteneur }, 2, [2, 2]]),
  ]) {
    assert.equal(avecWidget(type, config, 4, hauteur).ok, false);
    const resultat = avecWidget(type, config, 4, hauteur, { lectureHistorique: true });
    assert.ok(resultat.ok, JSON.stringify(resultat.erreurs));
    const { col, lig, w, h } = resultat.disposition.pages.at(-1).elements[0];
    assert.deepEqual([col, lig, w, h], [0, 0, ...taille]);
    assert.ok(valider(resultat.disposition).ok);
  }
});

test('horloge : variantes et fuseaux stricts, et conservation des anciennes horloges', () => {
  const ancienne = avecWidget('horloge', { fuseau: 'UTC', style: 'numerique' });   // ancien style conservé tel quel
  assert.deepEqual(ancienne.disposition.widgets.essai.config, { fuseau: 'UTC', style: 'numerique' });
  const ville = { variante: 'ville', fuseau: 'Asia/Tokyo' };
  assert.deepEqual(avecWidget('horloge', ville, 2, 2).disposition.widgets.essai.config, { style: 'ville', fuseau: ville.fuseau });
  assert.equal(avecWidget('horloge', ville).ok, false);   // pas de format moyen pour « Heure d'une ville » ni pour l'horloge numérique
  for (const config of [{ ...ville, fuseau: 'UTC' }, { ...ville, fuseau: '+01:00' }, { ...ville, variante: 'inconnue' }, { ...ville, fuseau: null }]) {
    assert.equal(avecWidget('horloge', config).ok, false);
  }
  const villes = { variante: 'mondiale', fuseaux: ['Europe/Paris', 'Asia/Tokyo', 'America/New_York', 'Europe/London'] };
  assert.deepEqual(avecWidget('horloge', villes, 4, 4).disposition.widgets.essai.config, villes);
  assert.equal(avecWidget('horloge', villes, 2, 2).ok, false);
  assert.equal(avecWidget('horloge', { ...villes, fuseaux: villes.fuseaux.slice(0, 2) }).ok, false);
  assert.equal(avecWidget('horloge', { ...villes, fuseaux: villes.fuseaux.map(() => 'Europe/Paris') }).ok, false);
});

test('météo et disques enregistrent leur variante tout en gardant les anciennes configurations', () => {
  const meteo = { ville: 'Paris', lat: 48.8566, lon: 2.3522 };
  assert.deepEqual(avecWidget('meteo', meteo).disposition.widgets.essai.config, meteo);
  assert.equal(avecWidget('meteo', { ...meteo, variante: 'jours' }, 4, 4).disposition.widgets.essai.config.variante, 'jours');
  assert.equal(avecWidget('meteo', { ...meteo, variante: 'jours' }).ok, false);
  assert.equal(avecWidget('meteo', { ...meteo, variante: 'inconnue' }).ok, false);
  assert.deepEqual(avecWidget('disques', { source: 'synology' }).disposition.widgets.essai.config, { source: 'synology' });
  assert.deepEqual(avecWidget('disques', { variante: 'synology' }).disposition.widgets.essai.config, { variante: 'synology', source: 'synology' });
  assert.equal(avecWidget('disques', { variante: 'inconnue' }).ok, false);
});

test('PlayStation réutilise le profil et la présence pour le pseudo et la pochette', async () => {
  const routes = [];
  let horsLigne = false;
  let temps = 0;
  const fetchNatif = async (url) => {
    routes.push(url.pathname);
    if (horsLigne && url.pathname.endsWith('/trophySummary')) return new Response(null, { status: 503 });
    const r = {
      '/api/authz/v3/oauth/token': { access_token: 'jeton-test', expires_in: 3600 },
      '/api/trophy/v1/users/me/trophySummary': { trophyLevel: 42 },
      '/api/userProfile/v1/internal/users/me/profiles': { accountId: '1234', onlineId: 'Joueur-test', avatars: [{ size: 'm', url: 'avatar' }] },
      '/api/userProfile/v1/internal/users/1234/basicPresences': { basicPresence: { primaryPlatformInfo: { onlineStatus: horsLigne ? 'offline' : 'online' },
        gameTitleInfoList: [{ titleName: 'Course', conceptIconUrl: 'pochette' }] } },
      '/userProfile/v1/users/Joueur-test/profile2': { profile: { plus: 0 } },
      '/api/gamelist/v2/users/1234/titles': { titles: [] },
      '/api/trophy/v1/users/1234/trophyTitles': { trophyTitles: [] },
    };
    return Response.json(r[url.pathname]);
  };
  const lecteur = creerPlayStationNative({ PSN_CLIENT_ID: 'client-test', PSN_CLIENT_SECRET: 'secret-test', PSN_REFRESH_TOKEN: 'renouvellement-test' },
    null, fetchNatif, () => temps, (_, url) => ({ avatar: 'a'.repeat(24), pochette: 'b'.repeat(24) }[url] ?? null));
  const valeurs = Object.fromEntries(await lecteur());
  assert.equal(valeurs.Pseudo, 'Joueur-test');
  assert.equal(valeurs.Avatar, 'a'.repeat(24));
  assert.equal(valeurs.Pochette, 'b'.repeat(24));
  assert.equal(routes.length, 7);
  horsLigne = true;
  temps += 900_000;
  const absence = Object.fromEntries(await lecteur());
  assert.equal(absence.Statut, 'Console hors ligne');
  assert.equal(absence.Pseudo, 'Joueur-test');
  assert.equal(absence.Niveau, 42);
  assert.ok(absence['Profil relevé']);
  assert.equal(absence['En cours'], undefined);
  assert.equal(absence.Pochette, undefined);
});

test('les formats supplémentaires des consoles restent propres à chaque marque', () => {
  for (const [appareil, w, h, ok] of [
    ['playstation', 4, 2, true], ['xbox', 4, 6, true],
    // PlayStation : format moyen seulement (décision du 25 novembre 2026).
    ['playstation', 2, 2, false], ['playstation', 4, 4, false], ['playstation', 6, 4, false],
    ['freebox', 6, 4, false], ['playstation', 4, 6, false], ['xbox', 6, 4, false],
  ]) {
    assert.equal(formatsAppareil(appareil).some(([x, y]) => x === w && y === h), ok);
    assert.equal(avecWidget('prive-appareil', { appareil }, w, h).ok, ok);
  }
});

test('la copie Freebox du jour reste absente sans placement public et sa copie vitrine est opaque quand elle est posée', () => {
  const d = structuredClone(defaut);
  d.widgets['freebox-essai'] = { type: 'prive-appareil', label: 'Freebox privée', config: { appareil: 'freebox' } };
  d.reglages.aujourdhui = ['freebox-essai'];
  d.pages = [
    { id: 'publique', elements: [] },
    { id: 'privee', prive: true, elements: [{ type: 'widget', id: 'freebox-essai', col: 0, lig: 0, w: 4, h: 4 }] },
  ];
  assert.equal(valider(d).ok, true);
  assert.doesNotMatch(JSON.stringify(projectionPublique(d)), /freebox-essai|Freebox privée/);
  d.pages[0].elements.push(...d.pages[1].elements.splice(0));
  assert.equal(valider(d).ok, true);
  const publique = projectionPublique(d);
  const [idVitrine, widgetVitrine] = Object.entries(publique.widgets).find(([, widget]) => widget.type === 'vitrine');
  assert.match(idVitrine, /^vitrine-[a-f0-9]{24}$/);
  assert.equal(widgetVitrine.label, 'Appareil');
  assert.match(widgetVitrine.config.id, /^[a-f0-9]{24}$/);
  assert.ok(publique.pages[0].elements.some((e) => e.id === idVitrine));
  assert.doesNotMatch(JSON.stringify(publique), /freebox-essai/);
  d.piles = { 'pile-freebox': { widgets: ['freebox-essai'] } };
  d.pages[0].elements = [{ type: 'pile', id: 'pile-freebox' }];
  const pilePublique = projectionPublique(d);
  assert.ok(pilePublique.piles['pile-freebox']);
  assert.equal(pilePublique.widgets[pilePublique.piles['pile-freebox'].widgets[0]].type, 'vitrine');
  assert.ok(pilePublique.pages[0].elements.some((e) => e.type === 'pile' && e.id === 'pile-freebox'));
  assert.doesNotMatch(JSON.stringify(pilePublique), /freebox-essai/);
});

test('les variantes détaillées gardent leur serveur et leurs formats et utilisent une copie vitrine en public', () => {
  const familles = {
    synology: { 'synology-resume': [2, 2], 'synology-volumes': [4, 2], 'synology-disques': [4, 4], 'synology-sante': [4, 2] },
    freebox: { 'freebox-debits': [4, 2], 'freebox-thermique': [4, 2], 'freebox-stockage': [2, 2], 'freebox-appareils': [2, 2] },
  };
  for (const [machine, variantes] of Object.entries(familles)) {
    for (const [variante, [w, h]] of Object.entries(variantes)) {
      const config = { appareil: machine, variante };
      const resultat = avecWidget('prive-appareil', config, w, h);
      assert.equal(resultat.ok, true, variante);
      assert.deepEqual(resultat.disposition.widgets.essai.config, config);
      assert.equal(avecWidget('prive-appareil', { appareil: machine === 'freebox' ? 'synology' : 'freebox', variante }, w, h).ok, false);
      assert.equal(avecWidget('prive-appareil', config, 2, 4).ok, false);
      const d = resultat.disposition;
      d.pages.at(-1).prive = false;
      assert.equal(valider(d).ok, true);
      assert.equal(Object.values(projectionPublique(d).widgets).some((widget) => widget.type === 'vitrine'), true);
      assert.equal(Object.keys(projectionPublique(d).widgets).includes('essai'), false);
    }
  }
});

test('une horloge simple hérite de la région sans fuseau explicite et accepte un choix régional', () => {
  const sansFuseau = avecWidget('horloge', { style: 'numerique' });
  assert.deepEqual(sansFuseau.disposition.widgets.essai.config, { style: 'numerique' });
  for (const config of [{ style: 'numerique', fuseau: 'Asia/Tokyo' }, { variante: 'numerique', fuseau: 'UTC' },
    { variante: 'analogique' }]) {
    const resultat = avecWidget('horloge', config, 2, 2);
    assert.equal(resultat.ok, true);
    const { variante, ...options } = config;
    assert.deepEqual(resultat.disposition.widgets.essai.config, { ...options, style: variante ?? options.style });
  }
  assert.equal(avecWidget('horloge', { variante: 'analogique', fuseau: 'Fictif/Invalide' }, 2, 2).ok, false);
});
