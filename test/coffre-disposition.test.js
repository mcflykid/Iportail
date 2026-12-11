import assert from 'node:assert/strict';
import fs from 'node:fs';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { Duplex } from 'node:stream';
import test from 'node:test';
import { cheminsDonnees, DOSSIER_V1, emplacementVersionne } from '../server/chemins-donnees.js';
import { creerStockage, projectionPublique } from '../server/disposition.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';
import { lireEtatCatalogue } from '../server/prive/catalogue-apps.js';
import { ecrireCatalogueCoffre } from '../server/prive/catalogue-coffre.js';
import { creerApplication } from '../server/index.js';
import { creerMeteo } from '../modules/meteo/sources.mjs';
import { sauvegarderVolume, restaurerVolume } from '../server/stockage/sauvegarde-volume.js';
import { migrerVolume } from '../server/stockage/migration-volume.js';
import { creerPositionMeteo } from '../server/stockage/position-meteo.js';
import { PROFIL_TOUT } from '../web/public/accueil-modele.js';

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
  document.apps['lan-factice'] = { label: 'LAN fictif', href: 'http://10.20.30.67/', icone: '/assets/icons/portail.png' };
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
  assert.doesNotMatch(partagee, /serveur-factice-disposition|page-privee-factice|lan-factice|10\.20\.30\.67|48\.123987|-1\.456789/);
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

test('la migration de grille se sauvegarde par la route authentifiée et conserve la révision historique', { timeout: 5000 }, async t => {
  const { dossier, chemins, ouvrir } = volume(t);
  const widget = (id, col, lig, w = 1, h = 1) => ({ id, type: 'widget', col, lig, w, h });
  const document = { version: 3, rev: 8, reglages: { grilleMoyenne: true }, apps: {}, dock: [],
    widgets: Object.fromEntries(['coin', 'prive'].map(id => [id, { type: 'lecture', label: 'Lecture fictive', config: {} }])),
    pages: [{ id: 'accueil', elements: [widget('coin', 11, 5)] },
      { id: 'privee', prive: true, elements: [widget('prive', 2, 7, 10, 9)] }],
  };
  const ancienne = JSON.stringify(document);
  writeFileSync(chemins.disposition, ancienne, { mode: 0o600 });
  const app = creerApplication({ dossierDonnees: dossier, env: {}, journal() {} });
  t.after(() => app.supervision.arreter());
  const { jeton } = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + jeton;
  const { csrf } = app.auth.session({ headers: { cookie } });
  const suivante = structuredClone(app.stockage.lire());
  assert.deepEqual(suivante.pages[0].elements, [widget('coin', 11, 5)]);
  assert.deepEqual(suivante.pages[1].elements, [widget('prive', 2, 0, 10, 7)]);
  suivante.pages[0].elements[0] = widget('coin', 13, 6);
  assert.equal(Buffer.from(ouvrir().lire(nom), 'base64').toString(), ancienne);

  // Le routeur de production traite les requêtes sur un flux en mémoire, sans ouvrir de port.
  async function ecrire(serveur, entetes = {}) {
    const octets = [];
    const transport = new Duplex({ read() {}, write(chunk, _encodage, suivant) { octets.push(chunk); suivant(); } });
    Object.defineProperty(transport, 'remoteAddress', { value: '127.0.0.1' });
    const fin = once(transport, 'finish');
    serveur.emit('connection', transport);
    const corps = JSON.stringify(suivante);
    const lignes = ['PUT /admin/api/disposition HTTP/1.1', 'Host: localhost', 'Connection: close',
      'Content-Type: application/json', 'Content-Length: ' + Buffer.byteLength(corps),
      ...Object.entries(entetes).map(([nom, valeur]) => nom + ': ' + valeur)];
    transport.push(Buffer.from(lignes.join('\r\n') + '\r\n\r\n' + corps));
    await fin;
    transport.destroy();
    return Number(Buffer.concat(octets).toString('utf8').split(' ')[1]);
  }

  const entetes = { Cookie: cookie, 'X-CSRF': csrf, Origin: 'http://localhost' };
  assert.equal(await ecrire(app.admin, { Origin: entetes.Origin }), 401);
  assert.equal(await ecrire(app.admin, { ...entetes, Origin: 'https://exemple.test' }), 403);
  assert.equal(await ecrire(app.admin, { Cookie: cookie, Origin: entetes.Origin }), 403);
  assert.equal(await ecrire(app.publique, entetes), 405);
  assert.equal(app.stockage.lire().rev, 8);
  assert.equal(await ecrire(app.admin, entetes), 200);
  assert.equal(await ecrire(app.admin, entetes), 409);

  const coffre = ouvrir();
  const revision = 'disposition-000008.json';
  assert.equal(coffre.historiqueDisposition.dechiffrer(revision, readFileSync(join(chemins.sauvegardes, revision + '.enc'))).toString(), ancienne);
  const options = { dossierDonnees: dossier, fichierDefaut: defaut, journal() {} };
  const relue = creerStockage({ ...options, coffre }).lire();
  assert.equal(relue.rev, 9);
  assert.deepEqual(relue.pages, suivante.pages);
  const publique = creerStockage({ ...options, lectureSeule: true }).lire();
  assert.deepEqual(publique.pages, [suivante.pages[0]]);
  assert.equal(publique.widgets.prive, undefined);
});

test('le coffre préserve le placement HP désactivé sur un volume neuf et après réactivation', async t => {
  const source = volume(t);
  const coffre = source.ouvrir();
  const configuration = { version: 1, rev: 1, installes: ['hp'], desactives: ['hp'], migrations: ['hp-optionnel'] };
  ecrireCatalogueCoffre(coffre, source.dossier, configuration);
  const document = JSON.parse(readFileSync(defaut));
  const placement = { type: 'widget', id: 'hp-factice', col: 2, lig: 3, w: 4, h: 2 };
  document.widgets[placement.id] = { type: 'prive-appareil', label: 'Imprimante fictive', config: { appareil: 'hp' } };
  document.pages.push({ id: 'imprimante-factice', prive: true, elements: [placement] });
  writeFileSync(source.chemins.disposition, JSON.stringify(document), { mode: 0o600 });
  creerStockage({ dossierDonnees: source.dossier, fichierDefaut: defaut, coffre });
  const { archive } = await creerPortabiliteCoffre(source.ouvrir(), {}).exporter(phrase);

  const cible = volume(t);
  const options = { dossierDonnees: cible.dossier, fichierDefaut: defaut, coffre: cible.ouvrir() };
  const portable = creerPortabiliteCoffre(options.coffre, {});
  const plan = await portable.apercu(archive, phrase);
  await portable.importer(archive, phrase, plan.empreinte);
  const verifierPlacement = (desactives) => {
    const coffreRestaure = cible.ouvrir();
    const catalogue = lireEtatCatalogue(cible.dossier, () => {}, { coffre: coffreRestaure });
    assert.deepEqual(catalogue.installes, ['hp']);
    assert.deepEqual(catalogue.desactives, desactives);
    const disposition = creerStockage({ ...options, coffre: coffreRestaure }).lire();
    assert.deepEqual(disposition.pages.find(page => page.id === 'imprimante-factice')?.elements, [placement]);
    assert.equal(disposition.widgets[placement.id].config.appareil, 'imprimante');
    assert.equal(projectionPublique(disposition).widgets[placement.id], undefined);
  };
  verifierPlacement(['hp']);
  ecrireCatalogueCoffre(cible.ouvrir(), cible.dossier, { ...configuration, rev: 2, desactives: [] });
  verifierPlacement([]);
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

test('une disposition reçue hors ligne reste en place si la clé manque avant la première publication', async t => {
  const source = volume(t);
  const coffre = source.ouvrir();
  coffre.ecrire(nom, readFileSync(defaut).toString('base64'));
  const attendue = readFileSync(source.chemins.coffre);
  assert.equal(existsSync(source.chemins.disposition), false);
  const options = { dossierDonnees: source.dossier, role: 'prive', journal() {} };
  assert.throws(() => creerApplication({ ...options, env: { COFFRE_CLE: 'a'.repeat(64) } }), /Coffre illisible/);
  assert.deepEqual(readFileSync(source.chemins.coffre), attendue);
  const app = creerApplication({ ...options, env: {} });
  try { assert.ok(app.stockage.lire().pages.length); }
  finally { await app.arreterModules(); await app.supervision.arreter(); }
});

test('la copie publique conserve les pages devenues vides et la référence de profil', t => {
  const source = volume(t);
  const document = { version: 3, reglages: { grilleMoyenne: true }, apps: {}, dossiers: {}, widgets: {}, pages: [], dock: [],
    profils: [{ ...PROFIL_TOUT, pages: [] }, { id: 'public-factice', nom: 'Profil fictif',
      icone: PROFIL_TOUT.icone, public: true, pages: ['page-2'] }] };
  for (const n of [1, 2]) {
    document.apps['app-' + n] = { label: 'App fictive', href: 'http://10.23.45.' + n + '/', icone: '/assets/icons/portail.png' };
    document.dossiers['dossier-' + n] = { label: 'Dossier fictif', enfants: ['app-' + n] };
    document.pages.push({ id: 'page-' + n, elements: [{ id: 'dossier-' + n, type: 'dossier', col: 0, lig: 0, w: 1, h: 1 }] });
  }
  writeFileSync(source.chemins.disposition, JSON.stringify(document), { mode: 0o600 });
  const options = { dossierDonnees: source.dossier, fichierDefaut: defaut };
  const publicAvant = projectionPublique(creerStockage({ ...options, lectureSeule: true }).lire());
  assert.equal(publicAvant.pages.length, 2);
  creerStockage({ ...options, coffre: source.ouvrir() });
  assert.deepEqual(projectionPublique(creerStockage({ ...options, lectureSeule: true }).lire()), publicAvant);
});

test('l’aperçu refuse une disposition historique différente avant toute écriture', async t => {
  const source = volume(t);
  const coffre = source.ouvrir();
  coffre.ecrire(nom, readFileSync(defaut).toString('base64'));
  const { archive } = await creerPortabiliteCoffre(coffre, {}).exporter(phrase);
  const cible = volume(t);
  const ancienne = JSON.parse(readFileSync(defaut));
  ancienne.rev = 123;
  const contenu = JSON.stringify(ancienne);
  writeFileSync(cible.chemins.disposition, contenu, { mode: 0o600 });
  const destination = cible.ouvrir();
  const portable = creerPortabiliteCoffre(destination, {});
  const plan = await portable.apercu(archive, phrase);
  assert.deepEqual(plan.conflits, [nom]);
  await assert.rejects(portable.importer(archive, phrase, plan.empreinte), /conflit/);
  assert.equal(destination.lire(nom), undefined);
  assert.equal(readFileSync(cible.chemins.disposition, 'utf8'), contenu);
});

test('le rangement v1 protège aussi la disposition et les révisions d’origine à la racine', async t => {
  const source = volume(t);
  const document = JSON.parse(readFileSync(defaut));
  document.reglages.equipements = { synology: alias };
  const contenu = JSON.stringify(document);
  const historique = join(source.chemins.sauvegardes, 'disposition-000042.json');
  mkdirSync(source.chemins.sauvegardes, { mode: 0o700 });
  writeFileSync(source.chemins.disposition, contenu, { mode: 0o600 });
  writeFileSync(historique, contenu, { mode: 0o600 });
  const secours = volume(t);
  const depot = join(secours.dossier, 'archives');
  mkdirSync(depot, { mode: 0o700 });
  const cle = join(secours.dossier, 'cle-archive');
  writeFileSync(cle, Buffer.alloc(32, 7), { mode: 0o600 });
  const options = { archive: join(depot, 'secours.ipbk'), cle, image: 'sha256:' + 'e'.repeat(64) };
  await assert.rejects(migrerVolume({ ...options, volume: source.dossier, archive: join(depot, 'abandon.ipbk'),
    avantPublication() { throw new Error('Interruption fictive'); },
  }), /Interruption fictive/);
  const [generationAbandonnee] = readdirSync(join(source.dossier, DOSSIER_V1));
  const abandonnee = join(source.dossier, DOSSIER_V1, generationAbandonnee);
  const abandonneeDisposition = join(abandonnee, emplacementVersionne('disposition.json'));
  const abandonneeRevision = join(abandonnee, emplacementVersionne('sauvegardes'), 'disposition-000042.json');
  assert.equal(readFileSync(abandonneeDisposition, 'utf8'), contenu);
  assert.equal(readFileSync(abandonneeRevision, 'utf8'), contenu);
  await migrerVolume({ ...options, volume: source.dossier });
  assert.equal(existsSync(source.chemins.disposition), true);
  assert.equal(existsSync(historique), true);
  const coffre = source.ouvrir();
  const stockage = creerStockage({ dossierDonnees: source.dossier, fichierDefaut: defaut, coffre });
  assert.equal(stockage.lire().reglages.equipements.synology, alias);
  assert.equal(existsSync(source.chemins.disposition), false);
  assert.equal(existsSync(historique), false);
  assert.equal(existsSync(abandonneeDisposition), false);
  assert.equal(existsSync(abandonneeRevision), false);
  const { sauvegardes } = cheminsDonnees(source.dossier);
  for (const nomCopie of ['disposition-origine.json', 'disposition-origine-000042.json',
    `disposition-v1-${generationAbandonnee}.json`, `disposition-v1-${generationAbandonnee}-000042.json`]) {
    const enveloppe = readFileSync(join(sauvegardes, nomCopie + '.enc'));
    assert.doesNotMatch(enveloppe.toString(), new RegExp(alias));
    assert.equal(coffre.historiqueDisposition.dechiffrer(nomCopie, enveloppe).toString(), contenu);
  }
  const restaure = join(secours.dossier, 'restaure');
  await restaurerVolume({ ...options, volume: restaure });
  assert.equal(readFileSync(cheminsDonnees(restaure).disposition, 'utf8'), contenu);
});

test('la création interrompue de la clé météo laisse le chemin définitif absent et permet une relance', t => {
  const source = volume(t);
  const fichierCle = source.chemins.meteoPublicCle;
  const capsule = creerPositionMeteo({ dossier: source.dossier, fichierCle });
  const position = { ville: 'Ville fictive', lat: 48.123987, lon: -1.456789 };
  const interrompre = t.mock.method(fs, 'renameSync', () => { throw new Error('Interruption fictive de la clé'); });
  syncBuiltinESMExports();
  try {
    assert.throws(() => capsule.sceller(position), /Interruption fictive de la clé/);
    assert.equal(existsSync(fichierCle), false);
  } finally {
    interrompre.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(capsule.lire(capsule.sceller(position)), position);
  assert.equal(statSync(fichierCle).size, 32);
  assert.equal(statSync(fichierCle).mode & 0o777, 0o600);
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

test('la reprise et l’archive tiennent avec 200 entrées et la disposition', async t => {
  const source = volume(t);
  const document = JSON.parse(readFileSync(defaut));
  document.rev = 7;
  writeFileSync(source.chemins.disposition, JSON.stringify(document), { mode: 0o600 });
  const coffre = source.ouvrir();
  coffre.ecrireLot(Array.from({ length: 200 }, (_, i) => [`RESEAU_NOM_TEST${i}_KEY`, 'valeur-fictive-' + i]));
  assert.equal(coffre.noms().length, 200);
  const stockage = creerStockage({ dossierDonnees: source.dossier, fichierDefaut: defaut, coffre });
  assert.equal(stockage.lire().rev, 7);
  assert.ok(coffre.lire(nom));

  const { archive } = await creerPortabiliteCoffre(coffre, {}, { dossier: source.dossier }).exporter(phrase);
  const cible = volume(t);
  const plan = await creerPortabiliteCoffre(cible.ouvrir(), {}, { dossier: cible.dossier }).apercu(archive, phrase);
  assert.deepEqual(plan.conflits, []);
  assert.ok(plan.ajouts.includes(nom));
  assert.equal(plan.ajouts.filter((nomAjout) => /^RESEAU_NOM_TEST\d+_KEY$/.test(nomAjout)).length, 200);
});
