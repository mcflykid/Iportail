import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { inventorierHomeAssistant } from '../outils/home-assistant/inventaire.mjs';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerScenes } from '../server/prive/sources/scenes.js';

test('l’inventaire HA ne projette ni état, ni identifiant d’entité, ni attribut sensible', async (t) => {
  const s = createServer((req, res) => {
    assert.equal(req.url, '/api/states');
    assert.equal(req.method, 'GET');
    assert.equal(req.headers.authorization, 'Bearer jeton-fictif');
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify([{
      entity_id: 'light.exemple', state: 'on',
      attributes: { friendly_name: 'Lampe démo', area_name: 'Salon', device_name: 'Lampe', integration: 'hue',
        latitude: 12, longitude: 15, url: 'http://192.0.2.3', token: 'jeton-fictif' },
    }]));
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => { s.close(); s.closeAllConnections(); });
  const inventaire = await inventorierHomeAssistant({ HOME_ASSISTANT_URL: 'http://127.0.0.1:' + s.address().port, HOME_ASSISTANT_TOKEN: 'jeton-fictif' });
  assert.deepEqual(inventaire, [{ domaine: 'light', nom: 'Lampe démo', piece: 'Salon', appareil: 'Lampe', integration: 'hue' }]);
});

test('les sources privées restent utilisables quand les accès HA sont désactivés', async () => {
  const env = { HOME_ASSISTANT_DESACTIVE: '1', HOME_ASSISTANT_DB: '/fictif', HOME_ASSISTANT_ENTITY_REGISTRY: '/fictif',
    HOMEASSISTANT_URL: 'https://fictif.invalid', HOMEASSISTANT_TOKEN: 'jeton-fictif' };
  const sources = creerSourcesPrivees({ env, appelerHttp: async () => assert.fail('aucune requête attendue'), journal() {} });
  assert.equal((await sources.lire('lumieres')).demo, true);
  assert.equal((await sources.lire('service', 'appletv')).demo, true);
  assert.deepEqual((await sources.lire('historique-lumieres')).lampes, []);
});

test('une scène locale masque les ordres et n’agit que sur une lampe connue', async () => {
  const id = 'aidot:lampe-exemple';
  const ordres = [];
  const scenes = creerScenes(JSON.stringify([
    { id: 'nuit', nom: 'Bonne nuit', ordres: [{ id, action: 'eteindre' }] },
    { id: 'inconnue', nom: 'Scène indisponible', ordres: [{ id: 'aidot:autre', action: 'allumer' }] },
  ]), () => ({ aidot: {
    async lampes() { return [{ id, etat: 'on' }]; },
    async commander(...ordre) { ordres.push(ordre); },
  } }));
  assert.deepEqual((await scenes.lister())[0], { id: 'nuit', nom: 'Bonne nuit' });
  await assert.rejects(scenes.lancer('inconnue'), { statut: 503 });
  await scenes.lancer('nuit');
  assert.deepEqual(ordres, [[id, 'eteindre', undefined]]);
});

test('le mode registres utilise un modèle fixe de consultation et projette les métadonnées', async (t) => {
  let appel;
  const serveur = createServer(async (req, res) => {
    const contenu = [];
    for await (const fragment of req) contenu.push(fragment);
    appel = { methode: req.method, chemin: req.url, contenu: JSON.parse(Buffer.concat(contenu).toString()) };
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(JSON.stringify([
      { domaine: 'light', nom: 'Lampe de démonstration', piece: 'Salon', appareil: 'Lampe', integration: 'hue',
        entity_id: 'light.exemple', emplacement: [15, 39] },
      { domaine: 'device_tracker', nom: 'http://192.0.2.5', piece: null, integration: 'freebox' },
    ]));
  });
  await new Promise((r) => serveur.listen(0, '127.0.0.1', r));
  t.after(() => { serveur.close(); serveur.closeAllConnections(); });
  const inventaire = await inventorierHomeAssistant({ HOME_ASSISTANT_URL: 'http://127.0.0.1:' + serveur.address().port,
    HOME_ASSISTANT_TOKEN: 'jeton-fictif' }, { registres: true });
  assert.equal(appel.methode, 'POST');
  assert.equal(appel.chemin, '/api/template');
  assert.deepEqual(Object.keys(appel.contenu), ['template']);
  assert.match(appel.contenu.template, /area_name.*config_entry_attr/s);
  assert.doesNotMatch(appel.contenu.template, /jeton-fictif|light\.exemple/);
  assert.deepEqual(inventaire, [
    { domaine: 'device_tracker', nom: null, piece: null, appareil: null, integration: 'freebox' },
    { domaine: 'light', nom: 'Lampe de démonstration', piece: 'Salon', appareil: 'Lampe', integration: 'hue' },
  ]);
});

test('Maison retrouve et rappelle les scènes du pont Hue sans configuration Home Assistant', async () => {
  const { creerHue } = await import('../server/prive/sources/hue.js');
  const rid = '01234567-89ab-cdef-0123-456789abcdef';
  const commandes = [];
  let present = true;
  const pont = async (url, options) => {
    assert.equal(url.hostname, 'pont.example');
    if (url.pathname.endsWith('/resource/scene')) {
      return Response.json({ data: present ? [{ type: 'scene', id: rid, metadata: { name: 'Soirée' } }] : [] });
    }
    assert.equal(url.pathname, '/clip/v2/resource/scene/' + rid);
    commandes.push([options.method, JSON.parse(options.body)]);
    return Response.json({ data: [{ rid, rtype: 'scene' }], errors: [] });
  };
  const hue = creerHue({ HUE_URL: 'https://pont.example', HUE_APP_KEY: 'exemple' }, pont);
  const scenes = creerScenes(undefined, () => ({ hue }));
  const [scene] = await scenes.lister();
  assert.deepEqual(scene, { id: 'hue:' + rid, nom: 'Soirée' });
  assert.equal(commandes.length, 0);
  assert.deepEqual(await scenes.lancer(scene.id), { ok: true });
  present = false;
  await assert.rejects(scenes.lancer(scene.id), { statut: 404 });
  assert.deepEqual(commandes, [['PUT', { recall: { action: 'active' } }]]);
});

test('un portail mis à niveau démarre et sert Maison sans l’ancienne passerelle', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createServer } = await import('node:http');
  const { creerApplication } = await import('./serveur-fixture.mjs');
  const { creerSondesServices } = await import('../server/prive/sources/supervision-services.js');
  const dossier = await mkdtemp(join(tmpdir(), 'portail-sans-passerelle-'));
  let consultations = 0;
  const anciennePasserelle = createServer((_req, res) => { consultations++; res.writeHead(503).end(); });
  await new Promise(resolve => anciennePasserelle.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { anciennePasserelle.close(resolve); anciennePasserelle.closeAllConnections(); }));
  const adresseAncienne = 'http://127.0.0.1:' + anciennePasserelle.address().port;
  const env = {
    DEV: '1', HOMEASSISTANT_URL: adresseAncienne, HOME_ASSISTANT_URL: adresseAncienne, HOMEASSISTANT_TOKEN: 'exemple',
    HOME_ASSISTANT_DB: join(dossier, 'ancienne-base'), HOME_ASSISTANT_ENTITY_REGISTRY: join(dossier, 'ancien-registre'),
    SUPERVISION_SERVICES: JSON.stringify(['homeassistant', { service: 'homeassistant', url: adresseAncienne }]),
  };
  const destinations = [];
  const appelerHttp = async url => {
    destinations.push(new URL(url).hostname);
    throw new Error('Source de recette hors ligne');
  };
  const app = creerApplication({ modulesActifs: ['maison'], dossierDonnees: dossier, role: 'unique', env, appelerHttp, journal() {} });
  await new Promise(resolve => app.admin.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    app.admin.closeAllConnections();
    await new Promise(resolve => app.admin.close(resolve));
    await rm(dossier, { recursive: true, force: true });
  });
  const headers = { cookie: app.auth.nomCookie + '=' + app.auth.creerSession().jeton };
  const base = 'http://127.0.0.1:' + app.admin.address().port;
  assert.equal((await fetch(base + '/')).status, 200);
  for (const source of ['scenes', 'lumieres', 'maison/activite', 'maison/energie', 'lumieres/historique']) {
    assert.equal((await fetch(base + '/admin/api/prive/' + source, { headers })).status, 200, source);
  }
  assert.equal((await fetch(base + '/admin/api/prive/service/homeassistant', { headers })).status, 404);
  assert.deepEqual(creerSondesServices({ env, appeler: appelerHttp })(), []);
  assert.deepEqual(destinations.filter(hote => hote !== 'feeds.meteoalarm.org'), []);
  assert.equal(consultations, 0, 'aucune requête ne doit atteindre les anciens accès, même après une mise à niveau');
});
