import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { creerEnergieMaison } from '../server/prive/sources/energie-maison.js';
import { setImmediate as attendreTour } from 'node:timers/promises';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { creerMoteur } from '../modules/actualites/serveur/index.js';
import { creerModule as creerAtelier } from '../modules/atelier3d/module.mjs';
import { creerInstallationAtelier } from '../server/prive/installation-modules.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { persistanceActualites } from '../server/prive/persistance-actualites.js';
import * as quotas from '../server/prive/quota-module.js';
import { viaMemoire } from './maison-http-memoire.mjs';
import { creerApplication } from './serveur-fixture.mjs';

async function preparer(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'quota-producteurs-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const generation = '00000000-0000-0000-0000-000000000001';
  const base = join(dossier, 'v1', generation, 'modules');
  await mkdir(base, { recursive: true, mode: 0o700 });
  await mkdir(join(dirname(base), 'secrets'), { mode: 0o700 });
  await writeFile(join(dossier, 'stockage.json'), JSON.stringify({ version: 1, generation }));
  const messages = [];
  let maintenant = 0;
  const suivi = quotas.creerSuiviQuotas(dossier, {
    env: { MODULE_ACTUALITES_PLAFOND_OCTETS: '1048576', MODULE_ALPHA_PLAFOND_OCTETS: '10', MODULE_ATELIER3D_PLAFOND_OCTETS: '10' },
    journal: message => messages.push(message),
    producteursControles: ['alpha'],
    horloge: () => maintenant,
  });
  return { dossier, base, suivi, messages, avancer: () => { maintenant += 60_000; } };
}

test('le relevé partagé détecte les écritures directes, conserve la mesure entre deux passages et isole l’app voisine', async t => {
  const { base, suivi, messages, avancer } = await preparer(t);
  const a = suivi.pour('alpha'), b = suivi.pour('beta');
  const fichier = join(base, 'alpha', 'direct');
  await mkdir(dirname(fichier));
  await writeFile(fichier, '123');
  assert.equal(await a.actualiser(), null);
  await writeFile(fichier, '12345678901');
  assert.equal(await a.actualiser(), null);
  avancer();
  assert.equal(await a.actualiser(), 'plafond');
  assert.equal(await b.actualiser(), null);
  assert.throws(() => a.verifierEcriture(fichier), { code: 'QUOTA_MODULE' });
  assert.equal(await readFile(fichier, 'utf8'), '12345678901');
  assert.deepEqual(messages, ['[modules] Écritures suspendues pour alpha : plafond de stockage atteint.']);
  await writeFile(fichier, '12');
  avancer();
  assert.equal(await a.actualiser(), null);
  assert.doesNotThrow(() => a.verifierEcriture(fichier));
});

test('la minuterie renouvelle seule le relevé pour une app active et s’arrête avec le suivi', async t => {
  const { base, suivi, avancer } = await preparer(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => suivi.arreter());
  const a = suivi.pour('alpha');
  const fichier = join(base, 'alpha', 'direct');
  await mkdir(dirname(fichier));
  const premier = new Promise(ok => a.suivre(ok));
  suivi.demarrer(() => ['alpha']);
  assert.equal(await premier, null);
  await attendreTour();
  await writeFile(fichier, '1234567890');
  avancer();
  const second = new Promise(ok => a.suivre(ok));
  t.mock.timers.tick(60_000);
  assert.equal(await second, 'plafond');
  await attendreTour();
  suivi.arreter();
  await rm(fichier);
  avancer();
  t.mock.timers.tick(60_000);
  await attendreTour();
  assert.equal(a.etat(), 'plafond');
});

test('la mesure directe refuse un lien interne et la garde refuse un chemin voisin ou substitué', async t => {
  const { base, suivi, avancer } = await preparer(t);
  const a = suivi.pour('alpha');
  const exterieur = join(base, 'beta'), intermediaire = join(base, 'alpha', 'sous');
  await mkdir(intermediaire, { recursive: true });
  await mkdir(exterieur);
  await writeFile(join(exterieur, 'note'), 'intacte');
  await a.actualiser();
  assert.throws(() => a.verifierEcriture(join(exterieur, 'note')), { code: 'OUTIL_REFUSE' });
  assert.throws(() => suivi.pour('../beta'), { code: 'OUTIL_REFUSE' });
  await rm(intermediaire, { recursive: true });
  await symlink(exterieur, intermediaire);
  assert.throws(() => a.verifierEcriture(join(intermediaire, 'note')), { code: 'OUTIL_REFUSE' });
  avancer();
  assert.equal(await a.actualiser(), 'indisponible');
  assert.equal(await suivi.pour('beta').actualiser(), null);
  assert.equal(await readFile(join(exterieur, 'note'), 'utf8'), 'intacte');
});

test('SQLite garde la base lisible au redémarrage au-dessus du plafond et reprend les écritures après libération', async t => {
  const { dossier, base, suivi, avancer } = await preparer(t);
  const config = { url: 'https://journal.example/flux', titre: 'Journal fictif', categorie: '' };
  const coffre = creerCoffre({ dossier, env: {} });
  creerMoteur({ persistance: persistanceActualites(dossier, coffre) }).abonner([config]);
  const surcharge = join(base, 'actualites', 'releve-fictif');
  await writeFile(surcharge, Buffer.alloc(1048576));
  const quota = suivi.pour('actualites');
  assert.equal(await quota.actualiser(), 'plafond');
  const fichiers = await readdir(dirname(cheminsDonnees(dossier).actualitesBase));
  const moteur = creerMoteur({ persistance: persistanceActualites(relative(process.cwd(), dossier), coffre, quota) });
  assert.equal(moteur.reglages().sources[0].titre, config.titre);
  assert.throws(() => persistanceActualites(dossier, undefined, quota).avecBase(db =>
    db.prepare('DELETE FROM flux').run()), { code: 'QUOTA_MODULE', statut: 507 });
  assert.throws(() => moteur.abonner([{ ...config, url: 'https://journal.example/autre' }]),
    { code: 'QUOTA_MODULE', statut: 507 });
  assert.deepEqual(await readdir(dirname(cheminsDonnees(dossier).actualitesBase)), fichiers);
  await rm(surcharge);
  avancer();
  await quota.actualiser();
  assert.equal(moteur.abonner([{ ...config, url: 'https://journal.example/autre' }]).length, 2);
});

test('les routes privées refusent la modification SQLite avec 507 et publient le blocage de la seule app touchée', async t => {
  const { dossier, base } = await preparer(t);
  creerMoteur({ persistance: persistanceActualites(dossier) }).abonner([
    { url: 'https://journal.example/flux', titre: 'Journal fictif', categorie: '' },
  ]);
  await writeFile(join(base, 'actualites', 'releve-fictif'), Buffer.alloc(1048576));
  const app = creerApplication({ dossierDonnees: dossier, modulesActifs: ['actualites'], journal() {},
    env: { MODULE_ACTUALITES_PLAFOND_OCTETS: '1048576' }, role: 'prive' });
  t.after(() => app.fermer());
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const csrf = app.auth.session({ headers: { cookie } }).csrf;
  const catalogue = '/admin/api/prive/catalogue-apps';
  const actualites = '/admin/api/prive/actualites/';
  assert.equal((await viaMemoire(app.admin, catalogue)).statut, 401);
  const lire = await viaMemoire(app.admin, actualites + 'reglages', { headers: { cookie } });
  assert.equal(lire.statut, 200);
  assert.equal(JSON.parse(lire.corps).sources[0].titre, 'Journal fictif');
  const reponse = await viaMemoire(app.admin, actualites + 'tout-lire', {
    method: 'POST', headers: { cookie, 'x-csrf': csrf, origin: 'http://127.0.0.1:18081', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(reponse.statut, 507);
  const { apps } = JSON.parse((await viaMemoire(app.admin, catalogue, { headers: { cookie } })).corps);
  assert.equal(apps.find(e => e.id === 'actualites').statut, 'active');
  assert.deepEqual(apps.filter(e => e.ecrituresSuspendues).map(e => [e.id, e.ecrituresSuspendues]), [['actualites', 'plafond']]);
});

test('au démarrage, le diagnostic MQTT est disponible même si le quota bloque le lecteur', async t => {
  const { dossier, base, suivi } = await preparer(t);
  const coffre = creerCoffre({ dossier, env: {} });
  const installation = creerInstallationAtelier(dossier, {}, coffre);
  const volume = join(base, 'atelier3d');
  const vendor = join(volume, 'private', 'vendor');
  await mkdir(vendor, { recursive: true, mode: 0o700 });
  await chmod(volume, 0o775);
  const profil = join(vendor, 'client.json');
  const contenu = JSON.stringify({ app_secret: 'profil-fictif' });
  await writeFile(profil, contenu, { mode: 0o600 });
  const quotaAtelier = suivi.pour('atelier3d');
  const module = creerAtelier({
    quotaAtelier, coffreAtelier3d: coffre.materielAtelier3d, journal() {},
    installationLocale: { ...installation, ouvrir: async () => () => {} },
  });
  t.after(() => module.arreter());
  assert.equal(await quotaAtelier.actualiser(), 'plafond');
  await module.demarrer();
  assert.equal(module.diagnosticMigrationMqtt(), 'droits_dossier');
  assert.equal(await readFile(profil, 'utf8'), contenu);
  assert.equal(coffre.materielAtelier3d.relire(), null);
});

test('le lecteur écrit sur un volume vérifié, s’arrête si le volume devient indisponible et reprend après réparation', async t => {
  const { dossier, base, suivi, avancer } = await preparer(t);
  const volume = join(base, 'atelier3d'), quota = suivi.pour('atelier3d');
  await mkdir(volume);
  await writeFile(join(volume, 'note'), 'intacte');
  const coffre = creerCoffre({ dossier, env: {} });
  const enfants = [];
  const module = creerAtelier({
    quotaAtelier: quota, coffreAtelier3d: coffre.materielAtelier3d,
    installationLocale: creerInstallationAtelier(dossier, {}, coffre), journal() {},
    sousProcessus(_python, args, options) {
      const enfant = spawn(process.execPath, ['-e', `
        require('node:fs').writeFileSync(require('node:path').join(process.env.ATELIER3D_DONNEES, 'releve'), '12345');
        require('node:fs').writeFileSync(process.argv[1], '');
        setInterval(() => {}, 1000);
      `, args.at(-1)], options);
      enfants.push({ enfant, fin: once(enfant, 'close') });
      return enfant;
    },
  });
  const chemin = '/admin/api/prive/atelier3d/etat';
  const url = new URL(chemin, 'http://exemple.invalid');
  const serveur = createServer((req, res) => void module.servir(req, res, url, { chemin }));
  const lire = () => viaMemoire(serveur, chemin);
  try {
    await module.demarrer();
    await lire();
    assert.equal(await readFile(join(volume, 'releve'), 'utf8'), '12345');
    const lien = join(volume, 'lien');
    await symlink('note', lien);
    avancer();
    assert.equal(await quota.actualiser(), 'indisponible');
    assert.equal(enfants[0].enfant.killed, true);
    await enfants[0].fin;
    assert.equal((await lire()).statut, 503);
    assert.equal((await lire()).statut, 503);
    assert.equal(enfants.length, 1);
    assert.equal(await readFile(join(volume, 'note'), 'utf8'), 'intacte');
    await rm(lien);
    await rm(join(volume, 'releve'));
    avancer();
    assert.equal(await quota.actualiser(), null);
    await lire();
    assert.equal(enfants.length, 2);
    assert.equal(await readFile(join(volume, 'releve'), 'utf8'), '12345');
  } finally { await module.arreter(); }
});

function serveurAtelier(module) {
  return createServer((req, res) => {
    const url = new URL(req.url, 'http://exemple.invalid');
    void module.servir(req, res, url, { chemin: url.pathname });
  });
}

async function preparerDissociation(t) {
  const { dossier, suivi } = await preparer(t);
  const compte = cheminsDonnees(dossier).atelierCompte;
  await mkdir(dirname(compte), { recursive: true, mode: 0o700 });
  await writeFile(compte, 'compte-fictif', { mode: 0o600 });
  const marqueur = join(dirname(compte), 'compte-dissociation');
  const coffre = creerCoffre({ dossier, env: {} });
  const installation = creerInstallationAtelier(dossier, {}, coffre);
  const quotaAtelier = suivi.pour('atelier3d');
  assert.equal(await quotaAtelier.actualiser(), 'plafond');
  const module = creerAtelier({
    quotaAtelier, coffreAtelier3d: coffre.materielAtelier3d, journal() {},
    installationLocale: { ...installation, ouvrir: async () => () => {} },
  });
  t.after(() => module.arreter());
  return { module, compte, marqueur };
}

test('la dissociation confirmée purge le compte Atelier au plafond', async t => {
  const { module, compte, marqueur } = await preparerDissociation(t);
  await module.demarrer();
  const reponse = await viaMemoire(serveurAtelier(module), '/admin/api/prive/atelier3d/dissociation', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ saisie: 'DISSOCIER' }),
  });
  assert.equal(reponse.statut, 200);
  assert.equal(await readFile(marqueur, 'utf8'), 'dissocie');
  await assert.rejects(readFile(compte), { code: 'ENOENT' });
});

test('la dissociation Atelier interrompue reprend au démarrage malgré le plafond', async t => {
  const { module, compte, marqueur } = await preparerDissociation(t);
  await writeFile(marqueur, 'purge', { mode: 0o600 });
  await module.demarrer();
  await attendreTour();
  assert.equal(await readFile(marqueur, 'utf8'), 'dissocie');
  await assert.rejects(readFile(compte), { code: 'ENOENT' });
});

test('une base Actualités antérieure à l’article complet reste lisible et exportable au plafond', async t => {
  const { dossier, base, suivi, avancer } = await preparer(t);
  const fichier = cheminsDonnees(dossier).actualitesBase;
  const config = { url: 'https://journal.example/flux', titre: 'Journal fictif', categorie: '' };
  creerMoteur({ persistance: persistanceActualites(dossier) }).abonner([config]);
  function colonnes(retirer = false) {
    const db = new DatabaseSync(fichier);
    try {
      if (retirer) db.exec('ALTER TABLE flux DROP COLUMN article_complet; ALTER TABLE flux DROP COLUMN flux_complet; ALTER TABLE flux DROP COLUMN verifie');
      return db.prepare('PRAGMA table_info(flux)').all().map(({ name }) => name);
    } finally { db.close(); }
  }
  const avant = colonnes(true);
  const surcharge = join(base, 'actualites', 'releve-fictif');
  await writeFile(surcharge, Buffer.alloc(1048576));
  const quota = suivi.pour('actualites');
  assert.equal(await quota.actualiser(), 'plafond');
  const moteur = creerMoteur({ persistance: persistanceActualites(dossier, undefined, quota) });
  const [source] = moteur.reglages().sources;
  assert.equal(source.titre, config.titre);
  assert.equal(source.articleComplet, true);
  assert.equal(source.fluxComplet, null);
  const exporte = new Promise((ok, erreur) => {
    const processus = spawn(process.execPath, ['outils/importer-opml.mjs', 'export', join(dossier, 'export.opml')], {
      env: { ...process.env, DATA_DIR: dossier, MODULE_ACTUALITES_PLAFOND_OCTETS: '1048576' },
      stdio: 'ignore',
    });
    processus.once('error', erreur);
    processus.once('close', ok);
  });
  assert.equal(await exporte, 0);
  assert.match(await readFile(join(dossier, 'export.opml'), 'utf8'), /xmlUrl="https:\/\/journal\.example\/flux"/);
  assert.deepEqual(colonnes(), avant);
  await rm(surcharge);
  avancer();
  await quota.actualiser();
  assert.equal(moteur.abonner([{ ...config, url: 'https://journal.example/autre' }]).length, 2);
  assert.ok(colonnes().includes('article_complet'));
});

test('Maison reste mesurée au-dessus du plafond et son collecteur continue de remplacer son historique', { timeout: 5000 }, async t => {
  const { dossier } = await preparer(t);
  const coffre = creerCoffre({ dossier, env: {} });
  let date = Date.UTC(2025, 0, 1, 12);
  const energie = creerEnergieMaison({ dossier, coffre, horloge: () => date,
    lireLampes: async () => [{ id: 'lampe-fictive', nom: 'Lampe fictive', etat: 'on', luminosite: 50 }] });
  await energie.relever();
  const fichier = cheminsDonnees(dossier).maisonAllumage;
  const avant = await readFile(fichier, 'utf8');
  const env = { MODULE_MAISON_PLAFOND_OCTETS: '1' };
  let mesuree;
  const releve = new Promise(ok => { mesuree = ok; });
  const app = creerApplication({ dossierDonnees: dossier, modulesActifs: ['maison'], env, role: 'prive',
    journal: message => { if (message.includes('maison') && message.includes('plafond')) mesuree(); } });
  t.after(() => app.fermer({ ecoutes: [app.admin] }));
  app.admin.listen(0, '127.0.0.1');
  await releve;
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const reponse = await viaMemoire(app.admin, '/admin/api/prive/catalogue-apps', { headers: { cookie } });
  assert.equal(reponse.statut, 200);
  const maison = JSON.parse(reponse.corps).apps.find(e => e.id === 'maison');
  assert.equal(maison.ecrituresSuspendues, undefined);
  assert.equal(maison.problemeStockage, 'plafond');
  date += 60_000;
  await energie.relever();
  assert.notEqual(await readFile(fichier, 'utf8'), avant);
});

test('le lecteur Atelier continue à remonter les alertes quand ses écritures sont suspendues puis reprend celles-ci', { timeout: 15_000 }, async t => {
  const { dossier, base, suivi, avancer } = await preparer(t);
  const volume = join(base, 'atelier3d'), quotaAtelier = suivi.pour('atelier3d');
  const prive = join(volume, 'private');
  await mkdir(prive, { recursive: true, mode: 0o700 });
  const coffre = creerCoffre({ dossier, env: {} });
  const alertes = [];
  let recevoir;
  let lancements = 0;
  const module = creerAtelier({
    quotaAtelier, coffreAtelier3d: coffre.materielAtelier3d,
    installationLocale: creerInstallationAtelier(dossier, {}, coffre), journal() {},
    importerNotificationsAtelier(donnees) { alertes.push(donnees); recevoir?.(); },
    sousProcessus(_python, args, options) {
      lancements++;
      return spawn('python3', ['-B', '-c', `
import json
import sys
import socketserver
from http.server import BaseHTTPRequestHandler
sys.path.insert(0, sys.argv[1])
from atelier.dossiers import donnees, ouvrir_dossier_prive, remplacer_fichier_prive

class Lecteur(BaseHTTPRequestHandler):
    nombre = 0
    def log_message(self, fmt, *args):
        pass
    def do_GET(self):
        if self.path == '/notifications-centre':
            Lecteur.nombre += 1
            try:
                with ouvrir_dossier_prive(donnees('private')) as dossier:
                    remplacer_fichier_prive(dossier, 'archive', str(Lecteur.nombre).encode())
            except OSError:
                pass
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps({'alertes': Lecteur.nombre}).encode())

with socketserver.UnixStreamServer(sys.argv[2], Lecteur) as serveur:
    serveur.serve_forever()
      `, dirname(args[1]), args.at(-1)], options);
    },
  });
  t.after(() => module.arreter());
  const lire = () => viaMemoire(serveurAtelier(module), '/admin/api/prive/atelier3d/historique?page=1&imprimante=' + 'a'.repeat(32));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await module.demarrer();
  assert.equal((await lire()).statut, 200);
  const relever = async () => {
    const appel = new Promise(ok => { recevoir = ok; });
    t.mock.timers.tick(60_000);
    await appel;
  };
  await relever();
  const archive = join(prive, 'archive');
  assert.equal(await readFile(archive, 'utf8'), '1');
  const surcharge = join(volume, 'surcharge');
  await writeFile(surcharge, '123456789');
  avancer();
  assert.equal(await quotaAtelier.actualiser(), 'plafond');
  assert.equal((await lire()).statut, 200);
  await relever();
  assert.deepEqual(alertes, [{ alertes: 1 }, { alertes: 2 }]);
  assert.equal(await readFile(archive, 'utf8'), '1');
  await rm(surcharge);
  avancer();
  assert.equal(await quotaAtelier.actualiser(), null);
  await relever();
  assert.deepEqual(alertes, [{ alertes: 1 }, { alertes: 2 }, { alertes: 3 }]);
  assert.equal(await readFile(archive, 'utf8'), '3');
  assert.equal(lancements, 1);
});
