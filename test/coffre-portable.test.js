import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerCoffre } from '../server/prive/coffre.js';
import { CLE_MATERIEL_ATELIER3D } from '../server/prive/coffre-materiel-atelier3d.js';
import { materielMqttFictif, secretProfilFictif } from './exemples/coffre-portable/materiel-mqtt.mjs';
import { reprendreAccesServeur } from '../server/prive/reprendre-acces.js';
import { totpCode } from '../server/auth.js';
import { creerEnvironnementPrive } from '../server/prive/acces.js';
import { creerNotifieur, destinationsSupervision } from '../server/notifications.js';
import { lireSecret } from '../server/medias/secret.js';
import { configurerSecret } from '../server/prive/sources/http.js';
import { creerLecteurInfrastructure } from '../server/prive/sources/infrastructure.js';

const phrase = 'Phrase fictive pour la recette';
const jeton = 'jeton-fictif-archive';
const portable = () => import('../server/prive/coffre-portable.js');

test('restaure les accès du tunnel Cloudflare sur un volume neuf', async t => {
  const { creerPortabiliteCoffre, VARIABLES_COFFRE } = await portable();
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-cloudflared-fictif-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const compte = '1'.repeat(32);
  const tunnel = '22222222-2222-2222-2222-222222222222';
  const fichier = join(dossier, 'jeton-cloudflared');
  await writeFile(fichier, jeton, { mode: 0o600 });
  const env = { CLOUDFLARED_ACCOUNT_ID: compte, CLOUDFLARED_TUNNEL_ID: tunnel, CLOUDFLARED_TOKEN_FILE: fichier };
  const ouvrir = nom => creerCoffre({ dossier: join(dossier, nom), env: {}, variablesAutorisees: VARIABLES_COFFRE });
  const source = ouvrir('source');
  reprendreAccesServeur(source, env);
  const jetonActif = jeton + '-rotation';
  await writeFile(fichier, jetonActif);
  const { archive } = await creerPortabiliteCoffre(source, env).exporter(phrase);
  assert.ok(!archive.includes(jetonActif) && !archive.includes(compte) && !archive.includes(tunnel));

  const cible = ouvrir('cible');
  const restauration = creerPortabiliteCoffre(cible, {});
  const plan = await restauration.apercu(archive, phrase);
  assert.deepEqual(plan.conflits, []);
  assert.deepEqual(plan.ajouts, ['CLOUDFLARED_ACCOUNT_ID', 'CLOUDFLARED_TOKEN', 'CLOUDFLARED_TUNNEL_ID']);
  assert.equal(plan.originesAApprouver, undefined);
  await restauration.importer(archive, phrase, plan.empreinte);

  const envRestaure = creerEnvironnementPrive({ CLOUDFLARED_URL: 'https://ailleurs.example.test' }, ouvrir('cible'));
  const chemin = `/client/v4/accounts/${compte}/cfd_tunnel/${tunnel}`;
  const lecteur = creerLecteurInfrastructure('cloudflared', envRestaure, async (adresse, { headers, redirect }) => {
    const url = new URL(adresse);
    assert.equal(url.origin, 'https://api.cloudflare.com');
    assert.equal(redirect, 'error');
    assert.equal(headers.Authorization, 'Bearer ' + jetonActif);
    if (url.pathname === chemin) return Response.json({ success: true, result: { status: 'healthy' } });
    assert.equal(url.pathname, chemin + '/connections');
    return Response.json({ success: true, result: [{ conns: [{ origin_ip: '192.0.2.12' }] }] });
  });
  assert.deepEqual(await lecteur(), [['Statut', 'Healthy'], ['IP publique', '192.0.2.12'], ['Connexions', 1]]);
});

test('exporte le jeton du répertoire de secrets Cloudflare en conservant le montage prioritaire', async t => {
  const { creerPortabiliteCoffre, VARIABLES_COFFRE } = await portable();
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-secret-cloudflared-fictif-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const secret = join(dossier, 'cloudflared-token');
  const env = { SECRETS_PRIVE_DIR: dossier };
  const ouvrir = nom => creerCoffre({ dossier: join(dossier, nom), env: {}, variablesAutorisees: VARIABLES_COFFRE });
  const source = ouvrir('source');
  source.ecrire('CLOUDFLARED_TOKEN', 'ancien-jeton-restaure');
  await writeFile(secret, jeton, { mode: 0o600 });
  const config = configurerSecret(creerEnvironnementPrive(env, source), 'CLOUDFLARED_TOKEN', 'cloudflared-token');
  assert.equal(await lireSecret(config.valeur, config.fichier), jeton);
  const { archive } = await creerPortabiliteCoffre(source, env).exporter(phrase);
  const cible = ouvrir('cible');
  const restauration = creerPortabiliteCoffre(cible, {});
  const plan = await restauration.apercu(archive, phrase);
  await restauration.importer(archive, phrase, plan.empreinte);
  assert.equal(cible.lire('CLOUDFLARED_TOKEN'), jeton);
});

test('exporte la configuration du tunnel Cloudflare hors ligne avant le premier démarrage', async t => {
  const { creerPortabiliteCoffre, VARIABLES_COFFRE } = await portable();
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-cloudflared-hors-ligne-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const ouvrir = nom => creerCoffre({ dossier: join(dossier, nom), env: {}, variablesAutorisees: VARIABLES_COFFRE });
  const env = {
    CLOUDFLARED_ACCOUNT_ID: '1'.repeat(32),
    CLOUDFLARED_TUNNEL_ID: '22222222-2222-2222-2222-222222222222',
    CLOUDFLARED_TOKEN: jeton,
    CLOUDFLARE_URL: 'https://sonde.example.test',
  };
  const { archive } = await creerPortabiliteCoffre(ouvrir('source'), env).exporter(phrase);
  const restauration = creerPortabiliteCoffre(ouvrir('cible'), {});
  const plan = await restauration.apercu(archive, phrase);
  assert.deepEqual(plan.ajouts, ['CLOUDFLARED_ACCOUNT_ID', 'CLOUDFLARED_TOKEN', 'CLOUDFLARED_TUNNEL_ID']);
});

test('reprend une clé qBittorrent et un salon Discord puis les restaure avec une origine approuvée', async t => {
  const { creerPortabiliteCoffre, VARIABLES_COFFRE } = await portable();
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-acces-env-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, 'secret-fictif');
  await writeFile(fichier, jeton + '\n', { mode: 0o600 });
  const adresse = 'https://qbittorrent.example.test';
  const webhook = 'https://discord.com/api/webhooks/12345678901234567/' + 'f'.repeat(24);
  const nomDiscord = 'SUPERVISION_WEBHOOK_NEXUS_NOM';
  const env = {
    QBITTORRENT_URL: adresse,
    QBITTORRENT_API_KEY_FILE: fichier,
    [nomDiscord]: 'Alertes fictives',
    DISCORD_WEBHOOK: webhook,
    ROLE: 'unique',
  };
  const creer = (nom) => creerCoffre({ dossier: join(dossier, nom), env: {}, variablesAutorisees: VARIABLES_COFFRE });
  const source = creer('source');
  assert.equal(reprendreAccesServeur(source, env), 2);
  assert.equal(reprendreAccesServeur(source, env), 0);
  const { archive } = await creerPortabiliteCoffre(source, env).exporter(phrase);
  assert.ok(!archive.includes(jeton) && !archive.includes('Alertes fictives'));
  const cible = creer('cible');
  const notifieur = creerNotifieur({ env: creerEnvironnementPrive({}, cible), appeler: async adresse => {
    assert.equal(adresse, webhook);
    return new Response(null, { status: 204 });
  } });
  assert.equal(notifieur.disponible, false);
  const refuse = await creerPortabiliteCoffre(cible, {}).apercu(archive, phrase);
  assert.ok(refuse.conflits.includes('QBITTORRENT_URL'));
  const restauration = creerPortabiliteCoffre(cible, { QBITTORRENT_URL_ORIGINES: adresse });
  const { ajouts, conflits, empreinte } = await restauration.apercu(archive, phrase);
  assert.deepEqual(conflits, []);
  assert.deepEqual(ajouts, ['DISCORD_WEBHOOK', 'QBITTORRENT_API_KEY', 'QBITTORRENT_URL', nomDiscord]);
  await restauration.importer(archive, phrase, empreinte);
  const relu = creer('cible');
  assert.equal(relu.lire('QBITTORRENT_API_KEY'), jeton);
  assert.equal(relu.lire(nomDiscord), 'Alertes fictives');
  assert.equal(notifieur.disponible, true);
  assert.equal(await notifieur.envoyer('Alerte fictive'), true);
  assert.equal(relu.lire('ROLE'), undefined);
});

test('les secrets montés suivent leur rotation et le coffre exporte leur valeur active', async t => {
  const { creerPortabiliteCoffre, VARIABLES_COFFRE } = await portable();
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-rotation-fictive-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const cle = join(dossier, 'cle-rotation');
  const webhook = join(dossier, 'webhook-rotation');
  const ancien = 'https://discord.com/api/webhooks/12345678901234567/' + 'a'.repeat(24);
  const nouveau = 'https://discord.com/api/webhooks/12345678901234567/' + 'b'.repeat(24);
  const origine = 'https://qbittorrent.example.test';
  const autre = 'https://ailleurs.example.test';
  const env = {
    QBITTORRENT_URL: origine,
    QBITTORRENT_URL_ORIGINES: origine + ',' + autre,
    QBITTORRENT_API_KEY_FILE: cle,
    DISCORD_WEBHOOK_FILE: webhook,
    SUPERVISION_WEBHOOK_NEXUS_FILE: webhook,
  };
  await writeFile(cle, jeton, { mode: 0o600 });
  await writeFile(webhook, ancien, { mode: 0o600 });
  const coffre = creerCoffre({ dossier: join(dossier, 'source'), env, variablesAutorisees: VARIABLES_COFFRE });
  assert.equal(reprendreAccesServeur(coffre, env), 1);
  const effectif = creerEnvironnementPrive(env, coffre);
  const secret = configurerSecret(effectif, 'QBITTORRENT_API_KEY', 'qbittorrent-key');
  const adressesAlertes = [];
  const notifier = creerNotifieur({ env: effectif, appeler: async adresse => {
    adressesAlertes.push(adresse);
    return new Response(null, { status: 204 });
  } });
  const destinations = destinationsSupervision(env, coffre);
  assert.ok(await lireSecret(secret.valeur, secret.fichier) === jeton);
  await notifier.envoyer('Alerte fictive');
  const nouvelleCle = jeton + '-rotation';
  await writeFile(cle, nouvelleCle);
  await writeFile(webhook, nouveau);
  assert.ok(await lireSecret(secret.valeur, secret.fichier) === nouvelleCle);
  assert.ok(await notifier.envoyer('Autre alerte fictive'));
  assert.ok(adressesAlertes.length === 2 && adressesAlertes[0] === ancien && adressesAlertes[1] === nouveau);
  assert.ok(await lireSecret(destinations.nexus.valeur, destinations.nexus.fichier) === nouveau);

  const outil = creerPortabiliteCoffre(coffre, env);
  const { archive } = await outil.exporter(phrase);
  assert.ok(!archive.includes(nouvelleCle) && !archive.includes(nouveau));
  const cible = creerCoffre({ dossier: join(dossier, 'cible'), env: {}, variablesAutorisees: VARIABLES_COFFRE });
  const importer = creerPortabiliteCoffre(cible, { QBITTORRENT_URL_ORIGINES: origine });
  const plan = await importer.apercu(archive, phrase);
  await importer.importer(archive, phrase, plan.empreinte);
  assert.ok(cible.lire('QBITTORRENT_API_KEY') === nouvelleCle);
  assert.ok(cible.lire('DISCORD_WEBHOOK') === nouveau);
  assert.ok(destinationsSupervision({}, cible).nexus.valeur === nouveau);
  const avecMontages = creerCoffre({ dossier: join(dossier, 'cible-montee'), env: {}, variablesAutorisees: VARIABLES_COFFRE });
  avecMontages.ecrire('QBITTORRENT_API_KEY', jeton);
  const importerAvecMontages = creerPortabiliteCoffre(avecMontages, env);
  const planMonte = await importerAvecMontages.apercu(archive, phrase);
  assert.deepEqual(planMonte.conflits, []);
  assert.ok(planMonte.ajouts.includes('QBITTORRENT_API_KEY') && planMonte.ajouts.includes('DISCORD_WEBHOOK'));
  await importerAvecMontages.importer(archive, phrase, planMonte.empreinte);
  assert.ok(avecMontages.lire('QBITTORRENT_API_KEY') === nouvelleCle && avecMontages.lire('DISCORD_WEBHOOK') === nouveau);
  const salonMonte = destinationsSupervision(env, avecMontages);
  await writeFile(webhook, ancien);
  assert.ok(await lireSecret(salonMonte.nexus.valeur, salonMonte.nexus.fichier) === ancien);
  const salonMonteApres = destinationsSupervision(env, cible);
  assert.ok(await lireSecret(salonMonteApres.nexus.valeur, salonMonteApres.nexus.fichier) === ancien);
  assert.ok(destinationsSupervision({}, avecMontages).nexus.valeur === nouveau);
  const { archive: copieRepliee } = await creerPortabiliteCoffre(avecMontages, { QBITTORRENT_URL_ORIGINES: origine }).exporter(phrase);
  assert.ok((await importer.apercu(copieRepliee, phrase)).identiques.includes('SUPERVISION_WEBHOOK_NEXUS'));
  await writeFile(webhook, nouveau);

  const direct = creerEnvironnementPrive({ QBITTORRENT_API_KEY: jeton, DISCORD_WEBHOOK: ancien }, avecMontages);
  const directTourne = creerEnvironnementPrive({ QBITTORRENT_API_KEY: nouvelleCle, DISCORD_WEBHOOK: nouveau }, avecMontages);
  assert.ok(direct.QBITTORRENT_API_KEY === jeton && direct.DISCORD_WEBHOOK === ancien);
  assert.ok(directTourne.QBITTORRENT_API_KEY === nouvelleCle && directTourne.DISCORD_WEBHOOK === nouveau);

  coffre.ecrire('SUPERVISION_WEBHOOK_NEXUS', ancien);
  assert.ok(destinations.nexus.valeur === ancien && !destinations.nexus.fichier);
  const { archive: explicite } = await outil.exporter(phrase);
  const planExplicite = await importer.apercu(explicite, phrase);
  assert.ok(planExplicite.conflits.includes('SUPERVISION_WEBHOOK_NEXUS'));
  await rm(cle);
  await assert.rejects(outil.exporter(phrase), /secret fourni par le serveur est indisponible/);
  await writeFile(cle, nouvelleCle, { mode: 0o600 });
  coffre.ecrire('QBITTORRENT_URL', autre);
  assert.equal(effectif.QBITTORRENT_URL, undefined);
  await assert.rejects(outil.exporter(phrase), /autre origine/);
});

test('l’ancien alias de salon Synology participe à l’aperçu et reste actif après import', async t => {
  const { creerPortabiliteCoffre, VARIABLES_COFFRE } = await portable();
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-alias-discord-fictif-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, 'salon');
  const adresse = 'https://discord.com/api/webhooks/12345678901234567/' + 'f'.repeat(24);
  const nom = 'SUPERVISION_WEBHOOK_SYNOLOGY_LOGS';
  const env = { SUPERVISION_WEBHOOK_JOURNAUX_SYNOLOGY_FILE: fichier };
  const ouvrir = cote => creerCoffre({ dossier: join(dossier, cote), env: {}, variablesAutorisees: VARIABLES_COFFRE });
  await writeFile(fichier, adresse, { mode: 0o600 });
  const { archive } = await creerPortabiliteCoffre(ouvrir('source'), env).exporter(phrase);
  const cible = ouvrir('cible');
  const outil = creerPortabiliteCoffre(cible, env);
  await writeFile(fichier, adresse + 'x');
  assert.deepEqual((await outil.apercu(archive, phrase)).conflits, [nom]);
  await writeFile(fichier, adresse);
  const plan = await outil.apercu(archive, phrase);
  assert.deepEqual(plan.ajouts, [nom]);
  await outil.importer(archive, phrase, plan.empreinte);
  assert.ok(destinationsSupervision(env, cible)['synology-logs'].fichier === fichier);
  assert.ok(destinationsSupervision({}, cible)['synology-logs'].valeur === adresse);

  const source = ouvrir('source');
  source.ecrire(nom, '-');
  const retire = await creerPortabiliteCoffre(source, env).exporter(phrase);
  const cibleRetiree = ouvrir('cible-retiree');
  const importerRetrait = creerPortabiliteCoffre(cibleRetiree, {});
  const planRetrait = await importerRetrait.apercu(retire.archive, phrase);
  await importerRetrait.importer(retire.archive, phrase, planRetrait.empreinte);
  assert.equal(destinationsSupervision(env, cibleRetiree)['synology-logs'], undefined);
});

test('transfère un accès vers un coffre neuf avec une clé locale distincte', async (t) => {
  const { creerPortabiliteCoffre } = await portable();
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-coffre-portable-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const source = creerCoffre({ dossier: join(dossier, 'source'), env: {} });
  source.ecrire('RADARR_API_KEY', jeton);
  const cible = creerCoffre({ dossier: join(dossier, 'cible'), env: {} });
  const outil = creerPortabiliteCoffre(cible, {});
  const { archive } = await creerPortabiliteCoffre(source, {}).exporter(phrase);
  assert.ok(!archive.includes(jeton) && !archive.includes(phrase));
  const inventaire = await outil.apercu(archive, phrase);
  assert.deepEqual(inventaire.ajouts, ['RADARR_API_KEY']);
  assert.equal(cible.lire('RADARR_API_KEY'), undefined);
  await outil.importer(archive, phrase, inventaire.empreinte);
  assert.equal(cible.lire('RADARR_API_KEY'), jeton);
  const coffreCible = join(dossier, 'cible', 'coffre.json');
  const avant = await readFile(coffreCible, 'utf8');
  assert.ok(!avant.includes(jeton));
  assert.notDeepEqual(await readFile(join(dossier, 'cible', 'coffre.cle')), await readFile(join(dossier, 'source', 'coffre.cle')));
  const second = await outil.apercu(archive, phrase);
  assert.deepEqual(second.identiques, ['RADARR_API_KEY']);
  await outil.importer(archive, phrase, second.empreinte);
  assert.equal(await readFile(coffreCible, 'utf8'), avant);
});

test('refuse une phrase fausse, une altération ou une collision sans rien écrire', async () => {
  const { creerPortabiliteCoffre } = await portable();
  const outilSource = creerPortabiliteCoffre({
    noms: () => ['RADARR_API_KEY'], lire: () => jeton, nomValide: () => true,
  }, {});
  const outil = creerPortabiliteCoffre({
    lire: () => 'autre-valeur-fictive', nomValide: () => true, ecrireLot: () => assert.fail('écriture imprévue'),
  }, {});
  const { archive } = await outilSource.exporter(phrase);
  await assert.rejects(outil.apercu(archive, 'Autre phrase fictive longue'), /Phrase incorrecte ou fichier altéré/);
  const objet = JSON.parse(archive);
  objet.tag = (objet.tag[0] === 'A' ? 'B' : 'A') + objet.tag.slice(1);
  await assert.rejects(outil.apercu(JSON.stringify(objet), phrase), /Phrase incorrecte ou fichier altéré/);
  const aperçu = await outil.apercu(archive, phrase);
  assert.deepEqual(aperçu.conflits, ['RADARR_API_KEY']);
  await assert.rejects(outil.importer(archive, phrase, aperçu.empreinte), /conflit/);
});

test('les routes privées restaurent un accès et le matériel MQTT avec un module désactivé', async (t) => {
  const { creerApplication } = await import('./serveur-fixture.mjs');
  const { creerPortabiliteCoffre } = await portable();
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-coffre-http-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const env = {
    EXIGER_2FA: '1',
    MODULES_DESACTIVES: 'atelier3d',
    RADARR_URL_ORIGINES: 'https://radarr.invalid',
    IPORTAIL_LOG_FORMAT: 'json',
  };
  const journaux = [];
  const source = creerCoffre({ dossier: join(dossier, 'source'), env: {} });
  source.ecrireLot([['RADARR_URL', 'https://radarr.invalid'], ['RADARR_API_KEY', jeton]]);
  source.materielAtelier3d.ecrire(materielMqttFictif);
  const { archive } = await creerPortabiliteCoffre(source, env).exporter(phrase);
  const cible = join(dossier, 'cible');
  const app = creerApplication({ dossierDonnees: cible, env, role: 'prive', journal: m => journaux.push(m) });
  await new Promise((ok, non) => app.admin.once('error', non).listen(0, '127.0.0.1', ok));
  t.after(() => new Promise(ok => { app.admin.close(ok); app.admin.closeAllConnections(); }));
  const base = 'http://127.0.0.1:' + app.admin.address().port;
  const post = (chemin, corps, headers = {}) => fetch(base + '/admin/api/' + chemin, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json', ...headers }, body: JSON.stringify(corps),
  });
  const motDePasse = 'Mot de passe fictif administratif';
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1];
  const installer = await post('installer', { code, utilisateur: 'test-portable', motDePasse, confirmationMotDePasse: motDePasse });
  assert.equal(installer.status, 200);
  const { totp } = await installer.json();
  const pas = Math.floor(Date.now() / 30_000);
  assert.equal((await post('installer/confirmer', { code, codeTotp: totpCode(totp.secret, pas) })).status, 200);
  const c = await post('connexion', { utilisateur: 'test-portable', motDePasse, code2fa: totpCode(totp.secret, pas + 1) });
  assert.equal(c.status, 200);
  const cookie = c.headers.get('set-cookie').split(';')[0];
  const session = { cookie, 'x-csrf': (await c.json()).csrf };
  const requete = { archive, phrase, motDePasse };
  const prefixe = 'prive/coffre/';
  const valeursPrivees = [jeton, phrase, motDePasse, secretProfilFictif, materielMqttFictif.mqtt.cle.base64];
  assert.equal((await post(prefixe + 'apercu', requete)).status, 401);
  assert.equal((await post(prefixe + 'apercu', requete, { cookie })).status, 403);
  assert.equal((await post(prefixe + 'apercu', requete, { ...session, origin: 'https://ailleurs.invalid' })).status, 403);
  const verifier = async (reponse, codeAttendu) => {
    assert.equal(reponse.status, codeAttendu);
    assert.equal(reponse.headers.get('cache-control'), 'no-store');
    const contenu = await reponse.text();
    assert.ok(valeursPrivees.every(valeur => !contenu.includes(valeur)));
    return JSON.parse(contenu);
  };
  const { empreinte, ajouts } = await verifier(await post(prefixe + 'apercu', requete, session), 200);
  assert.deepEqual(ajouts, [CLE_MATERIEL_ATELIER3D, 'RADARR_API_KEY', 'RADARR_URL']);
  await verifier(await post(prefixe + 'importer', { ...requete, empreinte }, session), 200);
  await verifier(await post(prefixe + 'importer', { ...requete, empreinte }, session), 409);
  const diagnostics = journaux.filter(ligne => ligne.startsWith('{')).map(ligne => JSON.parse(ligne));
  assert.deepEqual(diagnostics.filter(({ phase }) => phase === 'coffre').map(({ id, niveau }) => [id, niveau]), [
    ['coffre_verification', 'INFO'], ['coffre_verification_terminee', 'INFO'],
    ['coffre_application', 'INFO'], ['coffre_import_applique', 'INFO'], ['coffre_operation_refusee', 'AVERTISSEMENT'],
  ]);
  assert.ok(valeursPrivees.every(valeur => !JSON.stringify(diagnostics).includes(valeur)));
  for (const valeur of [cookie, session['x-csrf'], code, totp.secret, 'radarr.invalid']) {
    assert.ok(!JSON.stringify(diagnostics).includes(valeur));
  }
  const exporte = await verifier(await post(prefixe + 'exporter', { phrase, motDePasse }, session), 200);
  const coffreVierge = creerCoffre({ dossier: join(dossier, 'apercu-http'), env: {} });
  const planExport = await creerPortabiliteCoffre(coffreVierge, env).apercu(exporte.archive, phrase);
  assert.deepEqual(planExport.ajouts, [CLE_MATERIEL_ATELIER3D, 'RADARR_API_KEY', 'RADARR_URL']);
  assert.deepEqual(planExport.conflits, []);
  assert.equal(exporte.nombre, 3);
  assert.equal(JSON.parse(exporte.archive).version, 2);
  const restaure = creerCoffre({ dossier: cible, env: {} });
  assert.equal(restaure.lire('RADARR_API_KEY'), jeton);
  assert.deepEqual(restaure.materielAtelier3d.lire(), materielMqttFictif);
  const acces = await (await fetch(base + '/admin/api/prive/acces', { headers: { cookie } })).json();
  assert.equal(acces.services.radarr.find(champ => champ.id === 'cle').etat, 'coffre');
  assert.ok(journaux.every(ligne => valeursPrivees.every(valeur => !ligne.includes(valeur))));
});

test('la CLI restaure sur un volume neuf avec une archive 0600 et ne publie aucune valeur', async (t) => {
  const { spawnSync } = await import('node:child_process');
  const { lstat } = await import('node:fs/promises');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-coffre-cli-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const source = join(dossier, 'source');
  const cible = join(dossier, 'cible');
  const archive = join(dossier, 'coffre.ipcoffre');
  const coffre = creerCoffre({ dossier: source, env: {} });
  coffre.ecrire('RADARR_API_KEY', jeton);
  coffre.materielAtelier3d.ecrire(materielMqttFictif);
  const valeursPrivees = [jeton, phrase, secretProfilFictif, materielMqttFictif.mqtt.cle.base64];
  const cli = (DATA_DIR, ...args) => {
    const r = spawnSync(process.execPath, ['outils/coffre-portable.mjs', ...args], {
      env: { DATA_DIR }, input: phrase + '\n', encoding: 'utf8', timeout: 5000,
    });
    assert.ok(valeursPrivees.every(valeur => !(r.stdout + r.stderr).includes(valeur)));
    return r;
  };
  assert.equal(cli(source, 'exporter', archive).status, 0);
  assert.equal((await lstat(archive)).mode & 0o777, 0o600);
  const contenu = await readFile(archive, 'utf8');
  assert.equal(JSON.parse(contenu).version, 2);
  assert.ok(valeursPrivees.every(valeur => !contenu.includes(valeur)));
  assert.equal(cli(source, 'exporter', archive).status, 1);
  const vue = cli(cible, 'apercu', archive);
  assert.equal(vue.status, 0);
  assert.equal(cli(cible, 'importer', archive, JSON.parse(vue.stdout).empreinte).status, 0);
  const restaure = creerCoffre({ dossier: cible, env: {} });
  assert.equal(restaure.lire('RADARR_API_KEY'), jeton);
  assert.deepEqual(restaure.materielAtelier3d.lire(), materielMqttFictif);
});

test('un jeton ne peut pas être transféré vers l’origine d’un autre service', async () => {
  const { creerPortabiliteCoffre } = await portable();
  const coffre = {
    noms: () => ['RADARR_API_KEY'],
    lire: nom => nom === 'RADARR_API_KEY' ? jeton : undefined,
    nomValide: () => true,
  };
  const exporter = creerPortabiliteCoffre(coffre, { RADARR_URL: 'https://radarr-origine.invalid' });
  const { archive } = await exporter.exporter(phrase);
  const cible = creerPortabiliteCoffre({ ...coffre, lire: () => undefined }, { RADARR_URL: 'https://radarr-cible.invalid' });
  const plan = await cible.apercu(archive, phrase);
  assert.deepEqual(plan.conflits, ['RADARR_URL']);
  await assert.rejects(cible.importer(archive, phrase, plan.empreinte), /conflit/);
});

test('les variables d’infrastructure restent hors de l’archive portable', async () => {
  const { creerPortabiliteCoffre } = await portable();
  const coffre = {
    noms: () => ['GO2RTC_URL', 'RADARR_API_KEY'],
    lire: () => jeton,
    nomValide: () => true,
  };
  assert.equal((await creerPortabiliteCoffre(coffre, {}).exporter(phrase)).nombre, 1);
});

test('un aperçu authentifié propose des origines seules et exige une confirmation avant le lot chiffré', async t => {
  const { creerPortabiliteCoffre, VARIABLES_COFFRE } = await portable();
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-origines-portables-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const creer = nom => creerCoffre({ dossier: join(dossier, nom), env: {}, variablesAutorisees: VARIABLES_COFFRE });
  const adresse = 'https://plex.example.test:8443/chemin-fictif';
  const flux = 'rtsps://fixture:identifiant-fictif@camera.example.test:8554/flux-fictif';
  const source = creer('source');
  source.ecrireLot([['PLEX_URL', adresse], ['CAMERA_CHAMBRE_RTSP', flux]]);
  const { archive } = await creerPortabiliteCoffre(source, {}).exporter(phrase);
  const cible = creer('cible');
  const outil = creerPortabiliteCoffre(cible, {});
  const session = 'session-fixture';
  const plan = await outil.apercu(archive, phrase, session);
  assert.deepEqual(plan.conflits, []);
  assert.deepEqual(plan.originesAApprouver, [
    { variable: 'CAMERA_CHAMBRE_RTSP', origine: 'rtsps://camera.example.test:8554' },
    { variable: 'PLEX_URL', origine: 'https://plex.example.test:8443' },
  ]);
  assert.doesNotMatch(JSON.stringify(plan), /identifiant-fictif|flux-fictif|chemin-fictif/);
  assert.deepEqual(cible.noms(), []);
  await assert.rejects(outil.importer(archive, phrase, plan.empreinte, session), /approbation/i);
  await assert.rejects(outil.importer(archive, phrase, plan.empreinte, 'autre-session', () => true, true), /aperçu/i);
  await assert.rejects(outil.importer(archive, phrase, plan.empreinte, session, () => false, true), /session/i);
  assert.deepEqual(creer('cible').noms(), []);
  await outil.importer(archive, phrase, plan.empreinte, session, () => true, true);
  const relu = creer('cible');
  assert.equal(creerEnvironnementPrive({}, relu).PLEX_URL, adresse);
  assert.equal(relu.lire('CAMERA_CHAMBRE_RTSP'), flux);
  assert.deepEqual(relu.noms().sort(), ['CAMERA_CHAMBRE_RTSP', 'PLEX_URL']);
  const nouveauPlan = await creerPortabiliteCoffre(relu, {}).apercu(archive, phrase, session);
  assert.deepEqual(nouveauPlan.identiques, ['CAMERA_CHAMBRE_RTSP', 'PLEX_URL']);
  relu.ecrire('RADARR_URL', adresse);
  assert.equal(creerEnvironnementPrive({}, relu).RADARR_URL, undefined);
  const { creerGo2rtcPortail } = await import('../server/prive/sources/go2rtc-embarque.js');
  const env = { GO2RTC_EMBARQUE: '1' };
  const options = { env, coffre: relu, cameras: ['chambre'] };
  assert.deepEqual(creerGo2rtcPortail(options)?.cameras, ['chambre']);
  env.CAMERA_CHAMBRE_RTSP_ORIGINES = 'rtsps://autre-camera.example.test:8554';
  assert.equal(creerGo2rtcPortail(options), null);
});

test('une origine explicite différente ou une adresse existante différente reste un conflit', async t => {
  const { creerPortabiliteCoffre, VARIABLES_COFFRE } = await portable();
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-origines-conflits-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const creer = nom => creerCoffre({ dossier: join(dossier, nom), env: {}, variablesAutorisees: VARIABLES_COFFRE });
  const source = creer('source');
  source.ecrire('PLEX_URL', 'https://plex.example.test/video');
  const { archive } = await creerPortabiliteCoffre(source, {}).exporter(phrase);
  const cible = creer('cible');
  for (const env of [{ PLEX_URL_ORIGINES: 'https://autre.example.test' }, {}]) {
    if (!env.PLEX_URL_ORIGINES) cible.ecrire('PLEX_URL', 'https://autre.example.test/video');
    const outil = creerPortabiliteCoffre(cible, env);
    const plan = await outil.apercu(archive, phrase, 'session-fixture');
    assert.deepEqual(plan.conflits, ['PLEX_URL']);
    assert.equal(plan.originesAApprouver, undefined);
    await assert.rejects(outil.importer(archive, phrase, plan.empreinte, 'session-fixture', () => true, true), /conflit/i);
  }
});

test('la préparation hors ligne fusionne les accès reconnus sans exporter le compte ni les paramètres hôte', async t => {
  const { creerPortabiliteCoffre, VARIABLES_COFFRE } = await portable();
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-coffre-et-env-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const creer = nom => creerCoffre({ dossier: join(dossier, nom), env: {}, variablesAutorisees: VARIABLES_COFFRE });
  const adresse = 'https://radarr.example.test/sous-chemin';
  const source = creer('source');
  source.ecrire('RADARR_API_KEY', jeton);
  const { archive } = await creerPortabiliteCoffre(source, { RADARR_URL: adresse }).exporter(phrase);
  const cible = creer('cible');
  const outil = creerPortabiliteCoffre(cible, {});
  const env = { RADARR_URL: adresse, RADARR_API_KEY: jeton, ROLE: 'unique', DATA_DIR: '/hote', COFFRE_CLE: 'cle-fictive' };
  const nouveau = await outil.completerDepuisEnv(archive, phrase, env);
  assert.ok(!nouveau.archive.includes(jeton));
  const plan = await outil.apercu(nouveau.archive, phrase, 'session-fictive');
  assert.deepEqual(plan.ajouts, ['RADARR_API_KEY', 'RADARR_URL']);
  assert.deepEqual(plan.originesAApprouver, [{ variable: 'RADARR_URL', origine: 'https://radarr.example.test' }]);
  assert.deepEqual(cible.noms(), []);
  await assert.rejects(outil.completerDepuisEnv(archive, phrase, { ...env, RADARR_API_KEY: 'autre-cle-fictive' }), /RADARR_API_KEY/);
  await assert.rejects(outil.completerDepuisEnv(archive, phrase, { ...env, RADARR_URL: 'https://autre.example.test' }), /RADARR_URL/);
});

test('un échec de publication ne conserve aucune adresse ni autorisation importée', async t => {
  const { creerPortabiliteCoffre, VARIABLES_COFFRE } = await portable();
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-origines-sans-ecriture-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const creer = nom => creerCoffre({ dossier: join(dossier, nom), env: {}, variablesAutorisees: VARIABLES_COFFRE });
  const source = creer('source');
  source.ecrire('PLEX_URL', 'https://plex.example.test');
  const { archive } = await creerPortabiliteCoffre(source, {}).exporter(phrase);
  const cible = creer('cible');
  const outil = creerPortabiliteCoffre(cible, {});
  const plan = await outil.apercu(archive, phrase, 'session-fictive');
  await mkdir(join(dossier, 'cible', 'coffre.json'));
  await assert.rejects(outil.importer(archive, phrase, plan.empreinte, 'session-fictive', () => true, true));
  assert.deepEqual(cible.noms(), []);
  assert.equal(cible.origineImportee('PLEX_URL'), undefined);
});

test('un neuvième flux est signalé avant toute écriture et supprimer une adresse libère son origine', async t => {
  const { creerPortabiliteCoffre, VARIABLES_COFFRE } = await portable();
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-origines-limite-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const creer = nom => creerCoffre({ dossier: join(dossier, nom), env: {}, variablesAutorisees: VARIABLES_COFFRE });
  const session = 'session-fixture';
  const cible = creer('cible');
  const premier = creer('premier');
  premier.ecrireLot(Array.from({ length: 8 }, (_, i) => ['CAMERA_C' + i + '_RTSP', 'rtsp://camera.invalid/flux' + i]));
  const outil = creerPortabiliteCoffre(cible, {});
  const { archive } = await creerPortabiliteCoffre(premier, {}).exporter(phrase);
  const plan = await outil.apercu(archive, phrase, session);
  assert.deepEqual(plan.conflits, []);
  await outil.importer(archive, phrase, plan.empreinte, session, () => true, true);
  const second = creer('second');
  second.ecrire('CAMERA_C8_RTSP', 'rtsps://autre.invalid/flux');
  const { archive: suivante } = await creerPortabiliteCoffre(second, {}).exporter(phrase);
  const refus = await outil.apercu(suivante, phrase, session);
  assert.deepEqual(refus.conflits, ['CAMERA_C8_RTSP']);
  await assert.rejects(outil.importer(suivante, phrase, refus.empreinte, session, () => true, true), /conflit/i);
  cible.ecrire('CAMERA_C8_RTSP', 'rtsps://autre.invalid/flux');
  const reactivation = await outil.apercu(suivante, phrase, session);
  assert.deepEqual(reactivation.conflits, ['CAMERA_C8_RTSP']);
  assert.equal(reactivation.originesAApprouver, undefined);
  assert.equal(cible.origineImportee('CAMERA_C8_RTSP'), undefined);
  cible.ecrire('CAMERA_C0_RTSP', '');
  assert.equal(creer('cible').origineImportee('CAMERA_C0_RTSP'), undefined);
  const disponible = await outil.apercu(suivante, phrase, session);
  assert.deepEqual(disponible.conflits, []);
  await outil.importer(suivante, phrase, disponible.empreinte, session, () => true, true);
  const autre = creer('autre');
  autre.ecrire('CAMERA_C0_RTSP', 'rtsps://nouvelle.invalid/flux');
  const { archive: remplacee } = await creerPortabiliteCoffre(autre, {}).exporter(phrase);
  cible.ecrire('CAMERA_C8_RTSP', '');
  assert.deepEqual((await outil.apercu(remplacee, phrase, session)).originesAApprouver,
    [{ variable: 'CAMERA_C0_RTSP', origine: 'rtsps://nouvelle.invalid' }]);
});

test('un export et un environnement vides ne configurent aucune intégration', async t => {
  const { creerPortabiliteCoffre } = await portable();
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-coffre-vide-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const coffre = creerCoffre({ dossier, env: {} });
  const outil = creerPortabiliteCoffre(coffre, {});
  const initial = await outil.exporter(phrase);
  const prepare = await outil.completerDepuisEnv(initial.archive, phrase, { ROLE: 'unique' });
  assert.equal(prepare.nombre, 0);
  const plan = await outil.apercu(prepare.archive, phrase, 'session-fictive');
  assert.deepEqual(plan.ajouts, []);
  assert.equal(plan.originesAApprouver, undefined);
  await outil.importer(prepare.archive, phrase, plan.empreinte, 'session-fictive');
  assert.deepEqual(coffre.noms(), []);
});
