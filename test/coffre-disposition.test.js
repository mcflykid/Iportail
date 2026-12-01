import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { creerStockage, projectionPublique } from '../server/disposition.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';
import { creerApplication } from '../server/index.js';
import { creerMeteo } from '../server/meteo.js';
import { sauvegarderVolume, restaurerVolume } from '../server/stockage/sauvegarde-volume.js';

const defaut = new URL('../data/disposition.defaut.json', import.meta.url);
const alias = 'serveur-factice-disposition';
const phrase = 'Phrase fictive du test de disposition';
const nom = 'PORTAIL_DISPOSITION';

function volume(t) {
  const dossier = mkdtempSync(join(realpathSync(tmpdir()), 'iportail-disposition-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  return { dossier, chemins: cheminsDonnees(dossier), ouvrir: () => creerCoffre({ dossier, env: {}, lectureStricte: true }) };
}

test('la reprise retire le nom privé du disque partagé et de ses copies, sans changer le rendu public ni la restauration', async t => {
  const source = volume(t);
  mkdirSync(source.chemins.sauvegardes, { mode: 0o700 });
  const document = JSON.parse(readFileSync(defaut));
  document.rev = 2;
  document.apps['lan-factice'] = { label: 'LAN fictif', href: 'http://10.23.45.67/', icone: '/assets/icons/portail.png' };
  document.pages.push({ id: 'page-privee-factice', prive: true,
    elements: [{ type: 'app', id: 'lan-factice', col: 0, lig: 0, w: 1, h: 1 }],
  });
  document.widgets.meteo = { type: 'meteo', label: 'Météo fictive', config: { ville: 'Ville fictive', lat: 48.123987, lon: -1.456789 } };
  document.widgets.voyant = { type: 'prive-appareil', label: 'État fictif', config: { appareil: 'synology', variante: 'synology-resume' } };
  document.pages.push({ id: 'vitrine-factice', elements: [
    { type: 'widget', id: 'meteo', col: 0, lig: 0, w: 4, h: 2 },
    { type: 'widget', id: 'voyant', col: 4, lig: 0, w: 4, h: 2 },
  ] });
  document.reglages.equipements = { synology: alias };
  document.reglages.maison = { tarifKwh: 0.21 };
  const ancienne = JSON.stringify(document);
  writeFileSync(source.chemins.disposition, ancienne, { mode: 0o600 });
  writeFileSync(join(source.chemins.sauvegardes, 'disposition-000001.json'), ancienne, { mode: 0o600 });
  const options = { dossierDonnees: source.dossier, fichierDefaut: defaut };
  const publiqueAvant = projectionPublique(creerStockage({ ...options, lectureSeule: true }).lire());
  const coffre = source.ouvrir();
  let stockage = creerStockage({ ...options, coffre });
  assert.equal(stockage.lire().reglages.equipements.synology, alias);
  assert.ok(source.ouvrir().lire(nom));
  const partagee = readFileSync(source.chemins.disposition, 'utf8');
  assert.doesNotMatch(partagee, /serveur-factice-disposition|page-privee-factice|lan-factice|10\.23\.45\.67|48\.123987|-1\.456789/);
  assert.equal(statSync(source.chemins.disposition).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(source.chemins.sauvegardes), ['disposition-000001.json.enc']);
  const historique = join(source.chemins.sauvegardes, 'disposition-000001.json.enc');
  assert.equal(statSync(historique).mode & 0o777, 0o600);
  const chiffre = readFileSync(historique);
  assert.doesNotMatch(chiffre.toString(), new RegExp(alias));
  assert.equal(source.ouvrir().historiqueDisposition.dechiffrer('disposition-000001.json', chiffre).toString(), ancienne);
  assert.throws(() => source.ouvrir().historiqueDisposition.dechiffrer('disposition-000002.json', chiffre), /illisible/);
  const stockagePublic = creerStockage({ ...options, lectureSeule: true });
  assert.deepEqual(projectionPublique(stockagePublic.lire()), publiqueAvant);
  assert.equal(stockagePublic.lire().positionMeteo?.lat, 48.123987);
  assert.ok(Object.values(stockagePublic.lire().widgets).some(w => w.type === 'vitrine'));
  let destinationMeteo;
  const meteo = creerMeteo({ lireDisposition: stockagePublic.lire, journal() {}, appeler(url) {
    destinationMeteo = new URL(url).searchParams;
    return Promise.resolve(new Response('{}', { status: 503 }));
  } });
  await meteo.lire();
  assert.equal(destinationMeteo.get('latitude'), '48.123987');
  assert.equal(destinationMeteo.get('longitude'), '-1.456789');
  stockage = creerStockage({ ...options, coffre: source.ouvrir() });
  const modifiee = structuredClone(stockage.lire());
  modifiee.reglages.maison.tarifKwh = 0.18;
  assert.equal(stockage.ecrire(modifiee).ok, true);

  const cible = volume(t);
  const coffreCible = cible.ouvrir();
  const destination = creerStockage({ dossierDonnees: cible.dossier, fichierDefaut: defaut, coffre: coffreCible });
  const { archive } = await creerPortabiliteCoffre(source.ouvrir(), {}).exporter(phrase);
  const portable = creerPortabiliteCoffre(coffreCible, {});
  const plan = await portable.apercu(archive, phrase);
  assert.deepEqual(plan.ajouts, [nom]);
  await portable.importer(archive, phrase, plan.empreinte);
  assert.equal(destination.lire().reglages.equipements.synology, alias);
  assert.equal(destination.lire().reglages.maison.tarifKwh, 0.18);
  assert.doesNotMatch(readFileSync(cible.chemins.disposition, 'utf8'), new RegExp(alias));
  assert.deepEqual((await portable.apercu(archive, phrase)).identiques, [nom]);
});

test('les anciennes dispositions de plus de 512 Kio gardent leurs octets dans le coffre et dans leurs révisions', async t => {
  const source = volume(t);
  const disposition = readFileSync(defaut);
  const ancienne = Buffer.concat([disposition, Buffer.alloc(2 * 1024 ** 2 - disposition.length, 32)]);
  mkdirSync(source.chemins.sauvegardes, { mode: 0o700 });
  writeFileSync(source.chemins.disposition, ancienne, { mode: 0o600 });
  writeFileSync(join(source.chemins.sauvegardes, 'disposition-000042.json'), ancienne, { mode: 0o600 });
  creerStockage({ dossierDonnees: source.dossier, fichierDefaut: defaut, coffre: source.ouvrir() });
  const cible = volume(t);
  const { archive } = await creerPortabiliteCoffre(source.ouvrir(), {}).exporter(phrase);
  assert.ok(Buffer.byteLength(archive) > 1_398_360);
  const coffre = cible.ouvrir();
  const portable = creerPortabiliteCoffre(coffre, {});
  const plan = await portable.apercu(archive, phrase);
  await portable.importer(archive, phrase, plan.empreinte);
  assert.deepEqual(Buffer.from(coffre.lire(nom), 'base64'), ancienne);

  const secours = volume(t);
  const depot = join(secours.dossier, 'archives');
  const cle = join(secours.dossier, 'cle-archive');
  mkdirSync(depot, { mode: 0o700 });
  writeFileSync(cle, Buffer.alloc(32, 7), { mode: 0o600 });
  const options = { archive: join(depot, 'secours.ipbk'), cle, image: 'sha256:' + 'e'.repeat(64) };
  await sauvegarderVolume({ ...options, volume: source.dossier });
  const restaure = join(secours.dossier, 'restaure');
  await restaurerVolume({ ...options, volume: restaure });
  const relu = creerCoffre({ dossier: restaure, env: {}, lectureStricte: true });
  assert.deepEqual(Buffer.from(relu.lire(nom), 'base64'), ancienne);
  assert.equal(stockagePublicMeteo(restaure), stockagePublicMeteo(source.dossier));
});

function stockagePublicMeteo(dossierDonnees) {
  return creerStockage({ dossierDonnees, fichierDefaut: defaut, lectureSeule: true }).lire().positionMeteo?.lat;
}

test('une mauvaise clé externe ne déplace pas le coffre nécessaire à la disposition', async t => {
  const source = volume(t);
  writeFileSync(source.chemins.disposition, readFileSync(defaut), { mode: 0o600 });
  creerStockage({ dossierDonnees: source.dossier, fichierDefaut: defaut, coffre: source.ouvrir() });
  const attendue = readFileSync(source.chemins.coffre);
  const options = { dossierDonnees: source.dossier, role: 'prive', journal() {} };
  assert.throws(() => creerApplication({ ...options, env: { COFFRE_CLE: 'a'.repeat(64) } }), /Coffre illisible/);
  assert.deepEqual(readFileSync(source.chemins.coffre), attendue);
  const app = creerApplication({ ...options, env: {} });
  try { assert.ok(app.stockage.lire().pages.length); }
  finally { await app.arreterModules(); await app.supervision.arreter(); }
});

test('la source reste intacte si la relecture du coffre échoue, puis la reprise aboutit au redémarrage', t => {
  const source = volume(t);
  const document = JSON.parse(readFileSync(defaut));
  document.reglages.equipements = { synology: alias };
  const ancienne = JSON.stringify(document);
  writeFileSync(source.chemins.disposition, ancienne, { mode: 0o600 });
  const coffre = source.ouvrir();
  const options = { dossierDonnees: source.dossier, fichierDefaut: defaut };
  const journaux = [];
  assert.throws(() => creerStockage({ ...options, journal: message => journaux.push(message),
    coffre: { ...coffre, historiqueDisposition: { ...coffre.historiqueDisposition, relire: () => undefined } },
  }), erreur => /Reprise de la disposition/.test(erreur.message) && !erreur.message.includes(alias));
  assert.equal(readFileSync(source.chemins.disposition, 'utf8'), ancienne);
  assert.doesNotMatch(journaux.join('\n'), new RegExp(alias));
  assert.equal(creerStockage({ ...options, coffre: source.ouvrir() }).lire().reglages.equipements.synology, alias);
  const partagee = readFileSync(source.chemins.disposition, 'utf8');
  assert.doesNotMatch(partagee, new RegExp(alias));
  assert.throws(() => creerStockage({ ...options, coffre: { ...coffre, lire: () => undefined } }), /Reprise de la disposition/);
  assert.equal(readFileSync(source.chemins.disposition, 'utf8'), partagee);
});
