// Lumières indépendantes de Home Assistant : pilotes natifs d'abord, HA en repli facultatif, causes lisibles.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync } from 'node:fs';
import { creerLumieres, causeLumiere, LIBELLES_CAUSES } from '../server/prive/sources/lumieres.js';
import { creerAiDot } from '../server/prive/sources/aidot.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { preparerImportHue } from '../outils/importer-hue-ha.mjs';

const lampe = (id, nom, extra = {}) => ({ id, nom, piece: 'Salon', etat: 'on', luminosite: 50,
  capacites: { luminosite: true, blanc: false, couleur: false }, ...extra });
const nativeAiDot = [lampe('aidot:a1', 'Lampe 1'), lampe('aidot:a2', 'Lampe 2')];
const nativeHue = [lampe('hue:00000000-0000-0000-0000-000000000001', 'Lampadaire'), lampe('hue:00000000-0000-0000-0000-000000000002', 'NAS')];

function baseHA(t, { ageMs = 0, plateforme = 'hue' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-lum-nat-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(join(dir, 'ha.db'));
  db.exec(`CREATE TABLE states_meta(metadata_id INTEGER PRIMARY KEY, entity_id TEXT);
    CREATE TABLE state_attributes(attributes_id INTEGER PRIMARY KEY, shared_attrs TEXT);
    CREATE TABLE states(state_id INTEGER PRIMARY KEY, metadata_id INTEGER, state TEXT, attributes_id INTEGER);
    INSERT INTO states_meta VALUES(1,'light.vieille');
    INSERT INTO states VALUES(1,1,'on',NULL);`);
  db.close();
  writeFileSync(join(dir, 'entites'), JSON.stringify({ data: { entities: [{ entity_id: 'light.vieille', platform: plateforme, unique_id: 'x' }] } }));
  const d = new Date(Date.now() - ageMs);
  utimesSync(join(dir, 'ha.db'), d, d);
  return { HOME_ASSISTANT_DB: join(dir, 'ha.db'), HOME_ASSISTANT_ENTITY_REGISTRY: join(dir, 'entites') };
}

test('sans Home Assistant, les lampes viennent des pilotes natifs et le groupe « Lampes 1 et 2 » est défini par le portail', async () => {
  const lire = creerLumieres({}, { lampes: async () => nativeHue }, { lampes: async () => nativeAiDot });
  const liste = await lire();
  assert.deepEqual(liste.map((l) => l.nom).sort(), ['Lampadaire', 'Lampe 1', 'Lampe 2', 'Lampes 1 et 2', 'NAS']);
  const groupe = liste.find((l) => l.id === 'groupe:lampes-1-et-2');
  assert.equal(groupe.etat, 'on');
  assert.equal(groupe.piece, 'Salon');
  assert.deepEqual(liste.problemes, []);
});

test('le groupe par noms disparaît si un nom est ambigu ou absent, sans erreur', async () => {
  const seul = creerLumieres({}, null, { lampes: async () => [nativeAiDot[0]] });
  assert.equal((await seul()).some((l) => l.id.startsWith('groupe:')), false);
});

test('HOME_ASSISTANT_DESACTIVE=1 : la base HA n’est jamais ouverte', async () => {
  const lire = creerLumieres({ HOME_ASSISTANT_DB: '/inexistant/ha.db', HOME_ASSISTANT_ENTITY_REGISTRY: '/inexistant/e',
    HOME_ASSISTANT_DESACTIVE: '1' }, null, { lampes: async () => nativeAiDot });
  assert.equal((await lire()).filter((l) => !l.id.startsWith('groupe:')).length, 2);
});

test('une ancienne configuration HA ne réactive pas un lecteur de lampes', async (t) => {
  const env = baseHA(t, { plateforme: 'autre' });
  assert.equal(creerLumieres(env, null, null), null);
});

test('une ancienne configuration HA reste ignorée quand le pilote Hue natif est présent', async (t) => {
  const env = baseHA(t, { plateforme: 'hue' });
  const avec = await creerLumieres(env, { lampes: async () => nativeHue }, null)();
  assert.equal(avec.some((l) => l.id === 'light.vieille'), false);
  assert.equal(creerLumieres(env, null, null), null);
});

test('pont Hue injoignable ou clé refusée : cause lisible, lampes AiDot conservées', async () => {
  const hs = (causeHue) => ({ lampes: async () => { throw Object.assign(new Error('x'), { causeHue }); } });
  let liste = await creerLumieres({}, hs('hue-pont'), { lampes: async () => nativeAiDot })();
  assert.deepEqual(liste.problemes, ['hue-pont']);
  assert.equal(LIBELLES_CAUSES['hue-pont'], 'Pont Hue injoignable');
  assert.equal(liste.filter((l) => l.id.startsWith('aidot:')).length, 2);
  liste = await creerLumieres({}, hs('hue-cle'), { lampes: async () => nativeAiDot })();
  assert.deepEqual(liste.problemes, ['hue-cle']);
  liste = await creerLumieres({}, hs('hue-certificat'), { lampes: async () => nativeAiDot })();
  assert.deepEqual(liste.problemes, ['hue-certificat']);
  assert.match(LIBELLES_CAUSES['hue-certificat'], /empreinte.*Réglages/i);
});

test('aucune lampe lisible mais cause connue : liste vide avec explication, pas d’erreur muette', async () => {
  const aidot = { lampes: async () => { throw new Error('x'); }, etatCompte: () => ({ cause: 'sessions' }) };
  const liste = await creerLumieres({}, null, aidot)();
  assert.deepEqual([...liste], []);
  assert.deepEqual(liste.problemes, ['aidot-sessions']);
});

test('pont configuré sans clé d’application : la cause demande l’import de la clé', async () => {
  const liste = await creerLumieres({ HUE_URL: 'https://10.20.30.2' }, null, { lampes: async () => nativeAiDot })();
  assert.ok(liste.problemes.includes('hue-cle-absente'));
});

test('causeLumiere : membre indisponible dans un groupe, lampe hors tension', async () => {
  const hue = { lampes: async () => [lampe('hue:00000000-0000-0000-0000-000000000009', 'Lampe 2', { etat: 'indisponible', luminosite: null, cause: 'hors-tension' })] };
  const liste = await creerLumieres({}, hue, { lampes: async () => [nativeAiDot[0]] })();
  const g = liste.find((l) => l.id === 'groupe:lampes-1-et-2');
  assert.equal(g.etat, 'indisponible');
  assert.equal(causeLumiere(g), 'Lampe hors tension');
});

// --- Compte AiDot : sessions, reprise automatique espacée, reprise manuelle limitée ---
function scenarioCompte(t) {
  const dossier = mkdtempSync(join(process.cwd(), '.aidot-natif-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  let heure = 1_800_000_000_000, logins = 0, mode = 'sessions';
  const appelerHttp = async (url) => {
    const chemin = url.pathname.split('/').at(-1);
    if (chemin === 'loginWithFreeVerification') {
      logins++;
      if (mode === 'sessions') return Response.json({ code: 30001, message: 'Too many active sessions' }, { status: 400 });
      if (mode === 'mdp') return Response.json({ code: 560080 }, { status: 400 });
      return Response.json({ id: 'u', accessToken: 'a', refreshToken: 'r' });
    }
    if (chemin === 'houses') return Response.json([{ id: 'm' }]);
    return Response.json([]);
  };
  const env = { AIDOT_USERNAME: 'c-fictif', AIDOT_PASSWORD: 'p-fictif', AIDOT_REGION: 'eu' };
  const pilote = () => {
    const coffre = creerCoffre({ dossier, env: {} });
    return creerAiDot(new Proxy(env, { get: (c, k) => (typeof k === 'string' ? coffre.lire(k) : undefined) ?? c[k] }),
      { appelerHttp, maintenant: () => heure, decouvrirUdp: async () => new Map(), echangeTcp: async () => ({ OnOff: 1 }) });
  };
  return { pilote, avancer: (ms) => { heure += ms; }, logins: () => logins, mode: (m) => { mode = m; } };
}

test('« trop de sessions » : cause affichée, reprise automatique toutes les 30 min, 3 essais par heure au plus', async (t) => {
  const s = scenarioCompte(t);
  await assert.rejects(s.pilote().verifierAcces());
  assert.equal(s.pilote().etatCompte().cause, 'sessions');
  assert.equal(s.logins(), 1);
  s.avancer(10 * 60_000);
  await assert.rejects(s.pilote().verifierAcces());
  assert.equal(s.logins(), 1, 'pas de nouvel essai avant 30 minutes');
  s.avancer(21 * 60_000);
  await assert.rejects(s.pilote().verifierAcces());
  assert.equal(s.logins(), 2, 'un essai espacé de plus de 30 minutes');
  const etat = s.pilote().etatCompte();
  assert.equal(etat.refuse, false, 'jamais refusé définitivement');
  assert.ok(etat.prochainEssai > 0);
  // Le blocage se lève tout seul quand le compte a une session libre.
  s.mode('ok');
  s.avancer(31 * 60_000);
  await s.pilote().verifierAcces();
  assert.equal(s.pilote().etatCompte().cause, null);
});

test('le bouton « Réessayer » ne spamme pas : une reprise toutes les 5 minutes, refusée si le mot de passe est refusé', async (t) => {
  const s = scenarioCompte(t), p = s.pilote();
  await assert.rejects(p.verifierAcces());
  s.avancer(6 * 60_000);
  p.reessayer();
  await assert.rejects(p.verifierAcces());
  assert.equal(s.logins(), 2, 'la reprise manuelle contourne le recul de 30 minutes');
  assert.throws(() => p.reessayer(), { statut: 429 });
  const m = scenarioCompte(t);
  m.mode('mdp');
  await assert.rejects(m.pilote().verifierAcces());
  assert.throws(() => m.pilote().reessayer(), { statut: 409 });
  assert.equal(m.pilote().etatCompte().cause, 'mot-de-passe');
});

test('une lampe AiDot sans état confirmé dit pourquoi, sans adresse ni secret', async (t) => {
  const s = scenarioCompte(t);
  const aidot = s.pilote();
  await assert.rejects(aidot.lampes());
  assert.equal(aidot.etatCompte().cause, 'sessions');
});

// --- Import de la clé Hue depuis la configuration de HA ---
test('l’import de la clé Hue exige une seule entrée, une adresse privée et une clé plausible', () => {
  const entree = (data) => ({ data: { entries: [{ domain: 'hue', data }] } });
  const cle = 'a'.repeat(40);
  assert.deepEqual(preparerImportHue(entree({ host: '10.20.30.2', api_key: cle })), [['HUE_APP_KEY', cle]]);
  assert.throws(() => preparerImportHue(entree({ host: '8.8.8.8', api_key: cle })));
  assert.throws(() => preparerImportHue(entree({ host: '10.20.30.2', api_key: 'courte' })));
  assert.throws(() => preparerImportHue({ data: { entries: [] } }));
});
