import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { commanderLumiere, creerLumieres } from '../server/prive/sources/lumieres.js';

const nomId = 'aidot:device-fictif';
const natif = { id: nomId, nom: 'Lampe locale', piece: '', etat: 'on', luminosite: 80,
  capacites: { luminosite: true, blanc: false, couleur: false } };

async function donneesHA(t) {
  const dir = await mkdtemp(join(tmpdir(), 'nexus-aidot-secours-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(join(dir, 'ha.db'));
  db.exec(`CREATE TABLE states_meta(metadata_id INTEGER PRIMARY KEY, entity_id TEXT);
    CREATE TABLE state_attributes(attributes_id INTEGER PRIMARY KEY, shared_attrs TEXT);
    CREATE TABLE states(state_id INTEGER PRIMARY KEY, metadata_id INTEGER, state TEXT, attributes_id INTEGER);
    INSERT INTO states_meta VALUES(1,'light.secours'),(2,'light.autre');
    INSERT INTO states VALUES(1,1,'on',NULL),(2,2,'off',NULL);`);
  db.close();
  await writeFile(join(dir,'entites'),JSON.stringify({ data:{ entities:[
    { entity_id:'light.secours', platform:'aidot', unique_id:'device-fictif', area_id:'salon' },
    { entity_id:'light.autre', platform:'aidot', unique_id:'autre-device', area_id:'salon' },
  ] } }));
  await writeFile(join(dir,'pieces'),JSON.stringify({ data:{areas:[{id:'salon',name:'Salon'}]} }));
  return {HOME_ASSISTANT_DB:join(dir,'ha.db'),HOME_ASSISTANT_ENTITY_REGISTRY:join(dir,'entites'),
    HOME_ASSISTANT_AREA_REGISTRY:join(dir,'pieces'),HOMEASSISTANT_URL:'http://ha.test',HOMEASSISTANT_TOKEN:'fictif'};
}

test('les registres HA devenus obsolètes ne modifient pas l’inventaire AiDot natif', async (t) => {
  const env=await donneesHA(t);
  const lire=creerLumieres(env,null,{lampes:async()=>[natif]});
  const etats=await lire();
  assert.equal(etats.find(l=>l.id===nomId).piece,'');
  assert.deepEqual(etats.map(l=>l.id),[nomId]);
});

test('une panne AiDot ne bascule pas sur les anciennes entités Home Assistant', async (t) => {
  const env=await donneesHA(t);
  const appels=[];
  const appeler=async (url, requete)=>{
    appels.push([new URL(url).pathname,JSON.parse(requete.body).entity_id]);
    return Response.json([]);
  };
  const erreurNative=Object.assign(new Error('Transport indisponible'),{statut:503});
  const aidot={ lampes:async()=>[natif], commander:async(id,action)=>{
    assert.equal(id,nomId);assert.equal(action,'eteindre');throw erreurNative;
  } };
  await assert.rejects(commanderLumiere(env,nomId,'basculer',undefined,await creerLumieres(env,null,aidot)(),appeler,null,aidot), (e) => e === erreurNative);
  aidot.lampes=async()=>{throw erreurNative;};
  const apres = await creerLumieres(env,null,aidot)();
  assert.deepEqual([...apres], []);
  assert.deepEqual(apres.problemes, ['aidot-connexion']);
  assert.deepEqual(appels, []);
});

test('un groupe Maison commande ses deux membres AiDot sans dupliquer leurs entités Home Assistant', async (t) => {
  const env = await donneesHA(t);
  const autre = { ...natif, id: 'aidot:autre-device', etat: 'off' };
  env.MAISON_GROUPES = JSON.stringify([{
    slug: 'paire', nom: 'Lampes 1 et 2', piece: 'Salon', membres: [nomId, autre.id],
  }]);
  const commandes = [];
  const aidot = {
    lampes: async () => [natif, autre],
    async commander(id, action) { commandes.push([id, action]); },
  };
  const lampes = await creerLumieres(env, null, aidot)();
  assert.deepEqual(lampes.map(({ id }) => id).sort(), [nomId, autre.id, 'groupe:paire'].sort());
  await commanderLumiere(env, 'groupe:paire', 'basculer', undefined, lampes, () => assert.fail(), null, aidot);
  assert.deepEqual(commandes, [[nomId, 'eteindre'], [autre.id, 'eteindre']]);
});

test('une ancienne configuration HA ne complète pas les capacités du lecteur AiDot', async (t) => {
  const env = await donneesHA(t);
  const aidot = { lampes: async () => [natif], commander: () => assert.fail('Le pilote natif n’annonce pas ce réglage') };
  const lampes = await creerLumieres(env, null, aidot)();
  const lampe = lampes.find(({ id }) => id === nomId);
  assert.deepEqual(lampe.capacites, { luminosite: true, blanc: false, couleur: false });
  await assert.rejects(commanderLumiere(env, nomId, 'couleur', { h: 82, s: 80 }, lampes, () => assert.fail(), null, aidot), { statut: 400 });
  await assert.rejects(commanderLumiere(env, nomId, 'blanc', 4100, lampes, () => assert.fail(), null, aidot), { statut: 400 });
});

test('une lampe native indisponible et son groupe ne reprennent pas le dernier état allumé de HA', async (t) => {
  const env = await donneesHA(t);
  const autre = { ...natif, id: 'aidot:autre-device', etat: 'off' };
  env.MAISON_GROUPES = JSON.stringify([{ slug: 'paire', nom: 'Lampes 1 et 2', piece: 'Salon', membres: [nomId, autre.id] }]);
  const etats = await creerLumieres(env, null, { lampes: async () => [{ ...natif, etat: 'indisponible' }, autre] })();
  assert.deepEqual(etats.map(({ etat }) => etat).sort(), ['indisponible', 'indisponible', 'off']);
  assert.ok(etats.some(({ id }) => id === nomId));
});

test('une lecture entamée avant la commande est écartée, y compris pour le groupe', async () => {
  const autre = { ...natif, id: 'aidot:autre-device', etat: 'off' };
  const env = { MAISON_GROUPES: JSON.stringify([{ slug: 'paire', nom: 'Lampes 1 et 2', piece: 'Salon', membres: [nomId, autre.id] }]) };
  const differee = Promise.withResolvers();
  let attendre = false;
  const aidot = { lampes: async () => attendre ? differee.promise : [natif, autre], commander: async () => {} };
  const lire = creerLumieres(env, null, aidot);
  const connues = await lire();
  attendre = true;
  const ancienne = lire();
  await commanderLumiere(env, 'groupe:paire', 'eteindre', undefined, connues, fetch, null, aidot);
  differee.resolve([natif, autre]);
  const etats = await ancienne;
  assert.equal(etats.find(({ id }) => id === 'groupe:paire').etat, 'indisponible');
  assert.equal(etats.find(({ id }) => id === nomId).etat, 'indisponible');
});

test('un groupe HA historique n’est plus importé ; les groupes portail restent natifs', async (t) => {
  const env = await donneesHA(t);
  const db = new DatabaseSync(env.HOME_ASSISTANT_DB);
  db.exec("INSERT INTO states_meta VALUES (3,'light.lampes_1_et_2'); INSERT INTO states VALUES (3,3,'on',3)");
  db.prepare('INSERT INTO state_attributes VALUES (3, ?)').run(JSON.stringify({ entity_id: ['light.secours', 'light.autre'] }));
  db.close();
  const chemin = env.HOME_ASSISTANT_ENTITY_REGISTRY;
  const registre = JSON.parse(await readFile(chemin, 'utf8'));
  registre.data.entities.push({ entity_id: 'light.lampes_1_et_2', platform: 'group' });
  await writeFile(chemin, JSON.stringify(registre));
  const autre = { ...natif, id: 'aidot:autre-device', etat: 'off' };
  const lire = creerLumieres(env, null, { lampes: async () => [natif, autre] });
  const lampes = await lire();
  assert.equal(lampes.some((l) => l.id === 'light.lampes_1_et_2'), false);
  assert.equal(lampes.some((l) => l.id === 'groupe:paire'), false);
});

test('seule une nouvelle lecture locale traverse immédiatement la fenêtre de grâce', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 5000 });
  let etat = natif.etat, sourceEtat = 'local', observeLe = Date.now();
  const aidot = { lampes: async () => [{ ...natif, etat, observeLe, sourceEtat }], commander: async () => {} };
  const lire = creerLumieres({}, null, aidot);
  await commanderLumiere({}, nomId, 'eteindre', undefined, await lire(), fetch, null, aidot);
  t.mock.timers.setTime(6000);
  observeLe = Date.now();
  sourceEtat = 'cloud';
  assert.equal((await lire())[0].etat, 'indisponible');
  sourceEtat = 'local';
  etat = 'off';
  assert.equal((await lire())[0].etat, 'off');
  t.mock.timers.setTime(13_000);
  sourceEtat = 'cloud';
  assert.equal((await lire())[0].etat, 'off');
});
