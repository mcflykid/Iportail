// Recette locale. PLAYWRIGHT_MODULE pointe vers une installation Playwright.
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { exigerNavigateur } from '../../../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Réglages de l’Atelier', { playwright: true });

const { chromium, webkit } = PLAYWRIGHT;
const navigateur = await (process.env.MOTEUR === 'webkit' ? webkit : chromium).launch();
const dossierDonnees = await mkdtemp(join(tmpdir(), 'atelier3d-reglages-'));
if (process.env.ATELIER3D_DISPOSITION_TEST) {
  await copyFile(process.env.ATELIER3D_DISPOSITION_TEST, join(dossierDonnees, 'disposition.json'));
}
const app = creerApplication({ dossierDonnees, modulesActifs: ['atelier3d'], role: 'tout', env: { DEV: '1' }, journal() {} });
const session = app.auth.creerSession();
const cookie = app.auth.nomCookie + '=' + session.jeton;
const csrf = app.auth.session({ headers: { cookie } }).csrf;
const maintenant = '2026-11-30T12:05:00Z';
const ancien = '2026-11-29T12:04:00Z';
const recent = '2026-11-30T12:04:00Z';
const mesure = (valeur, horodatage) => ({ valeur, horodatage, source: 'cloud_http', fraicheur: 'fraiche' });
const minute = Date.parse(recent) / 1000;
const cadres = liste => liste.evaluateAll(noeuds => noeuds.map(n => n.getBoundingClientRect()).map(({ x, y, right }) => ({ x, y, right })));
const id = 'a'.repeat(32);
const dossierExemple = 'e'.repeat(32);
const autreCloud = '2'.repeat(32);
const fichierDepose = '5'.repeat(32);
const contenuCloud = Buffer.from(['G28', 'G90', ''].join(String.fromCharCode(10)));
const miniature = 'f'.repeat(32);
const prochaineMiniature = '7'.repeat(32);
const ficheCube = '3'.repeat(32), ficheArretee = '4'.repeat(32);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');
const fichierActif = '<Cube>' + 'NomTrèsLong'.repeat(9) + '.gcode';
const base = '/admin/api/prive/atelier3d/';
let depotCloud = false;
let attenteDepot;
// Le téléchargement natif peut ouvrir un onglet avant que l’interception Playwright soit active.
const [servirPortail] = app.admin.listeners('request');
app.admin.off('request', servirPortail);
app.admin.on('request', async (req, res) => {
  if (req.method === 'POST' && req.url === base + 'fichiers-cloud/envoi') {
    try {
      assert.ok(app.auth.session(req));
      assert.equal(req.headers['x-csrf'], csrf);
      assert.equal(req.headers['content-type'], 'application/octet-stream');
      assert.equal(req.headers['x-atelier-fichier'], 'Bobine%20fictive.gcode');
      const blocs = [];
      for await (const bloc of req) blocs.push(bloc);
      assert.deepEqual(Buffer.concat(blocs), contenuCloud);
      if (attenteDepot) await attenteDepot;
      depotCloud = true;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ etat: 'indexe', reservation_liberee: true, reference: fichierDepose }));
    } catch (erreur) {
      console.error(erreur);
      res.writeHead(400);
      return res.end();
    }
  }
  if (req.method !== 'GET' || req.url !== base + 'fichiers-cloud/telechargement?ref=' + id) {
    return servirPortail(req, res);
  }
  if (!app.auth.session(req)) {
    res.writeHead(401);
    return res.end();
  }
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': 'attachment; filename="Plateau.gcode"',
    'Content-Length': contenuCloud.length,
  });
  res.end(contenuCloud);
});
const captures = process.env.CEZ_ARTIFACTS_DIR && join(process.env.CEZ_ARTIFACTS_DIR, 'shots');
try {
  if (captures) await mkdir(captures, { recursive: true });
  await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const html = await fetch(origine).then(r => r.text());
  const versionWeb = html.match(/\/app\/main\.js(\?v=[^"]+)/)[1];
  for (const [width, height] of [[402, 874], [820, 1180], [1920, 1080]]) {
    for (const theme of ['light', 'dark']) {
      const contexte = await navigateur.newContext({
        viewport: { width, height }, hasTouch: width < 1000, colorScheme: theme, timezoneId: 'Europe/Paris',
      });
      try {
        await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine }]);
        const page = await contexte.newPage();
        let fluxMqtt, commandesActives = false, journalCommandes = [], bloquerJournal = false;
        let preparerCommande, phaseCommande, sechageAce, relaisAce, operationFilament, filamentCharge, detailActif;
        let bobineManuelle = false;
        await page.clock.setFixedTime(new Date(maintenant));
        const ecritures = [], erreurs = [], pagesLues = [], periodesLues = [];
        const ficheFabricant = { id: 'fab-' + 'a'.repeat(32), nom: 'PLA Basic', conseil: '45–50 °C pendant 6–8 h' };
        const idBobine = '1'.repeat(32);
        let bobineLocale;
        let compte = false, selection = null, certificats = null, tentatives = 0, lecteurEnPanne = false;
        depotCloud = false;
        let dossierDepot = 'racine', nomDepot = 'Bobine fictive.gcode', gestionCloud, gestionGroupee;
        const dossierUsb = '8'.repeat(32), fichierUsb = '9'.repeat(32);
        let usbSupprime = false;
        attenteDepot = null;
        let attentePrevol;
        const fileAttente = [];
        const originaux = [];
        const carnet = { revision: 'c'.repeat(32), aujourdhui: '2026-12-01', cumuls: { heures: 125.25, kg: .85 }, a_faire: 1,
          buse: null, plateau: null, rappels: [{ id: 'vis-z', nom: 'Entretenir la vis de l’axe Z', unite: 'jours',
            intervalle: 90, actif: true, etat: 'a_faire', ecoule: 92, historique: [] }] };
        const originalRef = 'b'.repeat(64), nomOriginal = 'Cube <original>.gcode';
        let attenteFile, attenteModificationFile, retraitFileEnPanne = false;
        const entreeFile = new Map([[id, { reference: '6'.repeat(32), nom: '<Plateau>.gcode' }],
          [autreCloud, { reference: '7'.repeat(32), nom: 'Deuxième page.gcode' }]]);
        let dateAlerte = recent, episodesThermiques = [];
        page.on('pageerror', err => erreurs.push(err.message));
        await page.route('**/recette', route => route.fulfill({ contentType: 'text/html', body:
          '<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width, initial-scale=1">' +
          ['jetons', 'verre-reflets', 'style', 'apps-apparence'].map(f => '<link rel="stylesheet" href="/app/' + f + '.css' + versionWeb + '">').join('') + '<body' + (theme === 'dark' ? ' class="sombre"' : '') +
          '><main id="pages" tabindex="-1"><button id="ouvrir">Ouvrir Atelier 3D</button></main>' }));
        await page.route(origine + base + '**', async route => {
          const requete = route.request();
          const url = new URL(requete.url());
          const action = url.pathname.slice(base.length);
          if (action === 'apercu-impression') {
            assert.equal(url.searchParams.size, 1);
            if ([miniature, ficheCube].includes(url.searchParams.get('ref'))) return route.fulfill({ contentType: 'image/png', body: png });
            return route.fulfill({ status: 404, json: {} });
          }
          if (action === 'diagnostic') {
            return route.fulfill({ json: { constats: ['mqtt_muet'], age_cloud_s: 12, flux_mqtt: 'muet', ecart_horloge_s: null,
              capture: null } });
          }
          if (action === 'micrologiciel') {
            assert.equal(requete.method(), 'GET');
            return route.fulfill({ json: { etat: 'disponible', version_actuelle: '1.2.0.0', version_disponible: '1.2.3.4',
              obligatoire: false, wiki_indisponible: false, notes: [
                { role: 'disponible', version: '1.2.3.4', source: 'cloud', publie: '2026-01-15',
                  lignes: ['Optimisation fictive de la reprise.', '<img src=x onerror=window.__xss=1> ' + 'Ligne très longue '.repeat(12)] },
                { role: 'actuelle', version: '1.2.0.0', source: 'wiki', publie: null, lignes: ['Ancienne note fictive.'] }] } });
          }
          if (action === 'filaments') {
            const ref = url.searchParams.get('ref');
            if (ref === ficheFabricant.id) return route.fulfill({ json: ficheFabricant });
            if (ref === idBobine && bobineLocale) return route.fulfill({ json: bobineLocale });
            return route.fulfill({ json: { fiches: bobineLocale ? [bobineLocale, ficheFabricant] : [ficheFabricant] } });
          }
          if (action === 'filaments/modifier') {
            assert.equal(requete.headers()['x-csrf'], csrf);
            const valeur = requete.postDataJSON();
            if (valeur.action === 'supprimer') {
              assert.equal(valeur.id, idBobine);
              bobineLocale = null;
            } else {
              assert.equal(valeur.action, 'enregistrer');
              assert.equal(valeur.sku, 'FICTIF-1');
              bobineLocale = { ...bobineLocale, ...valeur, id: idBobine, locale: true };
            }
            return route.fulfill({ json: { id: idBobine } });
          }
          if (action === 'fichiers-cloud/envoi') {
            return route.continue();
          }
          if (action === 'fichiers-cloud/apercu') {
            assert.equal(requete.method(), 'GET');
            assert.equal(url.searchParams.size, 1);
            if (url.searchParams.get('ref') === id) return route.fulfill({ contentType: 'image/png', body: png });
            return route.fulfill({ status: 404 });
          }
          if (action === 'fichiers-imprimante') {
            const source = url.searchParams.get('source'), dossier = url.searchParams.get('dossier');
            assert.equal(url.searchParams.size, 2);
            assert.ok(['interne', 'usb'].includes(source));
            if (source === 'interne') return route.fulfill({ json: { etat: 'disponible', navigation: [], entrees: [] } });
            if (dossier === 'racine') return route.fulfill({ json: { etat: 'disponible', navigation: [],
              entrees: [{ reference: dossierUsb, nom: 'Projets USB', dossier: true }] } });
            assert.equal(dossier, dossierUsb);
            return route.fulfill({ json: { etat: 'disponible', navigation: [{ reference: dossierUsb, nom: 'Projets USB' }],
              entrees: usbSupprime ? [] : [{ reference: fichierUsb, nom: 'Cube USB.gcode', dossier: false, octets: 8 }] } });
          }
          if (action === 'fichiers-imprimante/apercu') {
            assert.deepEqual(Object.fromEntries(url.searchParams), { source: 'usb', ref: fichierUsb });
            return route.fulfill({ contentType: 'image/png', body: png });
          }
          if (action === 'fichiers-cloud') {
            const page = url.searchParams.get('page'), dossier = url.searchParams.get('dossier');
            assert.ok(['racine', dossierExemple].includes(dossier));
            const racine = dossier === 'racine';
            return route.fulfill({ json: { etat: 'disponible', suite: racine && page === '1',
              dossiers: [{ reference: dossierExemple, parent: 'racine', nom: 'Projets' }],
              quota: { utilise: 0, total: 10_000_000 },
              fichiers: [
                ...(depotCloud && dossier === dossierDepot && page === '1' ? [{ reference: fichierDepose, nom: nomDepot,
                  octets: contenuCloud.length, gcode_associe: true, ajoute_le: recent }] : []),
                ...(racine ? [{ reference: page === '1' ? id : autreCloud, nom: page === '1' ? '<Plateau>.gcode' : 'Deuxième page.gcode',
                  octets: 8, gcode_associe: true, apercu: true, telechargeable: page === '1', ajoute_le: recent }] : []),
              ],
            } });
          }
          if (action === 'file-attente') {
            // Le résumé lit aussi la file (aperçu) de l’imprimante sélectionnée, quelle qu’elle soit.
            const cible = url.searchParams.get('imprimante');
            assert.equal(url.searchParams.size, 1);
            assert.ok([id, 'b'.repeat(32)].includes(cible));
            if (cible !== id) return route.fulfill({ json: { imprimante: cible, entrees: [] } });
            const entrees = [...fileAttente];
            if (attenteFile) await attenteFile;
            return route.fulfill({ json: { imprimante: id, entrees } });
          }
          if (action === 'commandes/journal') return route.fulfill({ json: { actives: commandesActives, journal: journalCommandes } });
          if (['entretien', 'entretien/modifier'].includes(action)) {
            assert.deepEqual([...url.searchParams], [['imprimante', id]]);
            if (action === 'entretien') return route.fulfill({ json: carnet });
            assert.equal(requete.method(), 'POST');
            assert.equal(requete.headers()['x-csrf'], csrf);
            const demande = requete.postDataJSON();
            assert.equal(demande.revision, carnet.revision);
            if (demande.action === 'intervention' && demande.id === 'buse-nettoyage') {
              assert.deepEqual(demande, { action: 'intervention', revision: carnet.revision, id: 'buse-nettoyage',
                note: 'Notée sans cumul Cloud.', heures: 123, buse_remplacee: false });
              carnet.rappels[1].historique.push({ instant: minute, jour: '2026-12-01', heures: 123, kg: .85, note: demande.note });
            } else if (demande.action === 'intervention') {
              assert.deepEqual(demande, { action: 'intervention', revision: carnet.revision, id: 'vis-z',
                note: 'Graissage consigné pour la recette.', heures: null, buse_remplacee: false });
              carnet.rappels[0].historique.push({ instant: minute, jour: '2026-11-30', heures: 125.25, kg: .85, note: demande.note });
              Object.assign(carnet.rappels[0], { etat: 'a_jour', ecoule: 0 });
              carnet.a_faire = 0;
            } else if (demande.action === 'rappel' && demande.id === 'vis-z') {
              assert.deepEqual(demande, { action: 'rappel', revision: carnet.revision, id: 'vis-z',
                nom: 'Entretenir la vis de l’axe Z', intervalle: 75, unite: 'jours', actif: true });
              carnet.rappels[0].intervalle = demande.intervalle;
            } else if (demande.action === 'rappel') {
              assert.deepEqual(demande, { action: 'rappel', revision: carnet.revision, id: null, nom: 'Inspection fictive',
                intervalle: 15, unite: 'jours', actif: true });
              carnet.rappels.push({ id: '9'.repeat(32), nom: demande.nom, intervalle: demande.intervalle,
                unite: demande.unite, actif: demande.actif, etat: 'inconnu', ecoule: null, historique: [] });
            } else if (demande.action === 'retirer') {
              assert.equal(demande.id, '9'.repeat(32));
              carnet.rappels.pop();
            } else if (demande.action === 'buse') {
              assert.deepEqual(demande, { action: 'buse', revision: carnet.revision, materiau: 'acier_trempe',
                diametre: .4, pose: 'origine' });
              carnet.buse = { materiau: demande.materiau, diametre: demande.diametre, pose: demande.pose, heures_usage: 125.25 };
            } else {
              assert.deepEqual(demande, { action: 'plateau', revision: carnet.revision, type: 'pei_lisse', pose: '2026-12-01' });
              carnet.plateau = { type: demande.type, pose: demande.pose, heures_usage: null };
            }
            carnet.revision = (parseInt(carnet.revision[0], 16) - 1).toString(16).repeat(32);
            return route.fulfill({ json: carnet });
          }
          if (action === 'historique/detail') {
            assert.equal(url.searchParams.size, 1);
            const ref = url.searchParams.get('ref');
            assert.ok([ficheCube, ficheArretee].includes(ref));
            const fiche = ref === ficheCube
              ? { nom: '<Cube de calibration>', etat: 'terminee', depart: recent, fin: maintenant, minutes: 1,
                  origine_duree: 'intervalle', grammes: 0, estimation_minutes: 2, apercu: true, complet: true, reimprimable: true }
              : { nom: 'Pièce d’essai.gcode', etat: 'arretee', minutes: 1,
                  origine_duree: 'rapport', code_erreur: 10107, apercu: false, complet: true };
            return route.fulfill({ json: { etat: 'disponible', fiche } });
          }
          if (action.startsWith('historique/originaux')) {
            const ref = url.searchParams.get('ref');
            assert.ok([ficheCube, ficheArretee].includes(ref));
            if (action === 'historique/originaux') {
              const entrees = ref === ficheCube ? originaux : [
                { reference: originalRef, nom: 'Original arrêté.gcode', octets: 3 },
              ];
              return route.fulfill({ json: { originaux: entrees,
                octets_utilises: originaux.length * 3, quota_octets: 512 * 1024 * 1024, place_disponible: true } });
            }
            assert.equal(ref, ficheCube);
            assert.equal(requete.method(), 'POST');
            assert.ok(requete.headers()['x-csrf']);
            if (action === 'historique/originaux/depot') {
              assert.equal(requete.headers()['x-atelier-fichier'], encodeURIComponent(nomOriginal));
              // L’interception WebKit peut omettre le corps d’un File.
              if (process.env.MOTEUR !== 'webkit' || requete.postData() !== null) assert.equal(requete.postData(), 'G28');
              originaux.push({ reference: originalRef, nom: nomOriginal, octets: 3 });
              return route.fulfill({ json: { etat: 'archive' } });
            }
            assert.equal(action, 'historique/originaux/retirer');
            assert.equal(url.searchParams.get('original'), originalRef);
            assert.deepEqual(requete.postDataJSON(), {});
            originaux.pop();
            return route.fulfill({ json: { etat: 'retire' } });
          }
          if (action === 'tendances') {
            assert.equal(url.searchParams.get('imprimante'), id);
            const jours = Number(url.searchParams.get('jours'));
            assert.ok([7, 30].includes(jours));
            periodesLues.push(jours);
            return route.fulfill({ json: { etat: 'disponible', historique_complet: jours === 7, archive_disponible: true,
              jours: Array.from({ length: jours }, (_, i) => ({
                jour: new Date(Date.UTC(2026, 10, 30 - i)).toISOString().slice(0, 10),
                impressions: i === 0 ? 2 : (jours === 7 ? 0 : null), minutes: i === 0 ? 0 : null, durees_connues: i === 0 ? 1 : 0,
                temperatures: i === 0 ? [[20, 200], [19, 60]] : null,
              })),
            } });
          }
          if (action === 'historique') {
            assert.equal(url.searchParams.get('imprimante'), id);
            assert.equal(url.searchParams.size, 2);
            const numero = Number(url.searchParams.get('page'));
            pagesLues.push(numero);
            const indices = numero === 3 ? Array.from({ length: 20 }, (_, i) => i + 1) : numero === 4 ? [21] : [];
            const impressions = numero === 1 ? [
              { nom: '<Cube de calibration>', etat: 'terminee', depart: recent, minutes: 0, reference: ficheCube },
              { nom: 'Pièce d’essai.gcode', etat: 'arretee', minutes: 1, reference: ficheArretee },
            ] : indices.map(i => ({ nom: 'Éléphant arrêté ' + i, etat: 'arretee', depart: recent, minutes: i }));
            return route.fulfill({ json: { etat: 'disponible', suite: numero < 4, impressions } });
          }
          if (requete.method() === 'GET' && action === 'certificats') {
            return route.fulfill({ json: { installee_le: certificats, en_cours: false,
              ...(!certificats && { etat: 'a_reinstaller', cause: 'droits_dossier' }) } });
          }
          if (requete.method() === 'GET' && lecteurEnPanne) return route.fulfill({ status: 503 });
          if (requete.method() === 'GET') return route.fulfill({ json: {
            mqtt: fluxMqtt ? 'mqtt_connecte' : certificats ? 'mqtt_connexion' : 'mqtt_certificats_absents',
            connexion: { certificats: certificats ? 'charges' : 'absents', compte: compte ? 'session_obtenue' : 'absent',
              flux: fluxMqtt, dernier_rapport_mqtt: fluxMqtt === 'actif' ? recent : null },
            etat: 'disponible', profil: 'profil_disponible', compte_associe: compte, version: '0.2.23',
            commandes_actives: commandesActives, filament_ace: operationFilament,
            ...(detailActif && { apercu_impression: detailActif === 1 ? miniature : prochaineMiniature,
              chronologie_impression: (detailActif === 1 ? ['prechauffage', 'en_cours'] : ['en_pause'])
                .map(phase => mesure(phase, recent)) }),
            derniere_actualisation: recent, derniere_lecture: maintenant, relecture_s: 30,
            imprimantes: [{ id, nom: 'Kobra S1 · 1' }, { id: 'b'.repeat(32), nom: 'Kobra S1 · 2' }],
            parc: { etat: 'disponible', total: 2, imprimantes: [
              { id, nom: 'Kobra S1 · 1', etat: 'en_ligne', activite: 'impression', horodatage: recent },
              { id: 'b'.repeat(32), nom: 'Kobra S1 · 2', etat: 'hors_ligne', incident: true, horodatage: recent },
            ], evenements: [{ id: 'b'.repeat(32), type: 'hors_ligne', horodatage: recent }] },
            imprimante: selection, machine: {
              ...(fluxMqtt && { statut: { ...mesure(phaseCommande ?? { repos: 'au_repos', muet: 'en_cours', actif: 'nivellement' }[fluxMqtt], recent),
                source: fluxMqtt === 'actif' ? 'cloud_mqtt' : 'cloud_http' } }),
              buse_c: mesure(20, recent), plateau_c: mesure(19, ancien),
              ...(detailActif && { fichier_actif: mesure(detailActif === 1 ? fichierActif : 'Seconde tâche.gcode', recent),
                temps_ecoule_min: mesure(detailActif === 1 ? 12 : 0, recent),
                fin_estimee: mesure('2026-11-30T12:15:00Z', recent) }),
              ...(selection && { progression_pct: mesure(42, recent),
                temps_restant_min: mesure(0, recent),
                couche_actuelle: { ...mesure(42, recent), source: 'cloud_mqtt' },
                couches_total: mesure(100, recent), consigne_plateau_c: mesure(0, recent),
                erreur_machine: { ...mesure({ code: 10107, tache: true }, dateAlerte), source: 'cloud_mqtt' } }),
              ...(selection && {
                ventilateur_piece_pct: { ...mesure(0, recent), source: 'cloud_mqtt' },
                ventilateur_caisson_pct: { ...mesure(3, recent), source: 'cloud_mqtt' },
                vitesse_pct: { ...mesure(100, recent), source: 'projet_cloud' },
                mode_vitesse: mesure(2, recent),
                mode_vitesse_libelle: { ...mesure('Silencieux', recent), source: 'cloud_mqtt' },
              }),
              impressions_total: mesure(0, recent), impressions_minutes: mesure(125, recent), filament_kg: mesure(.85, recent) },
            alertes_thermiques: episodesThermiques,
            temperatures_recentes: selection ? [[minute - 180, 180, null, 200, null],
              [minute - 120, 190, 41, null, 0], [minute, 195, 40, 200, 0]] : [],
            ace: { boitiers: [{ numero: 1, modele: 'ACE 2 Pro', mesures: {
              temperature_c: mesure(21, recent), humidite_pct: mesure(0, ancien),
              ...(sechageAce && { sechage: mesure(sechageAce, recent) }),
              ...(relaisAce !== undefined && { relais: mesure(relaisAce, recent) }),
              ...(filamentCharge !== undefined && { emplacement_charge: mesure(filamentCharge, recent) }),
            }, emplacements: selection ? [
              { numero: 1, mesures: {
                occupation: mesure('occupe', recent),
                matiere: filamentCharge === undefined ? { ...mesure('PLA', ancien), fraicheur: 'ancienne' } : mesure('PLA', recent),
                couleurs: mesure(['#0C2D62'], recent),
                identification: mesure({ etat: 'exact', id: ficheFabricant.id, nom: ficheFabricant.nom, sku: 'AHPLBK-105' }, recent),
                quantite_pct: { ...mesure(0, recent), source: 'cloud_mqtt' },
              } },
              { numero: 2, mesures: bobineManuelle ? {
                occupation: mesure('occupe', recent), identification: mesure({ etat: 'manuel' }, recent),
                matiere: mesure('PETG', recent), couleurs: mesure(['#000000'], recent),
              } : { occupation: mesure('vide', recent) } },
            ] : [] }, ...(selection && !sechageAce ? [{ numero: 3, modele: 'ACE 2 Pro',
              mesures: { sechage: mesure('en_cours', recent) },
              emplacements: [{ numero: 1, mesures: {
                matiere: mesure('PETG', recent), quantite_non_qualifiee: mesure(true, recent),
              } }],
            }] : [])] },
          } });
          if (requete.headers()['x-csrf'] !== csrf) {
            erreurs.push('Jeton CSRF manquant ou différent');
            return route.fulfill({ status: 403, json: { ok: false } });
          }
          const corps = requete.postData() ? requete.postDataJSON() : null;
          ecritures.push([action, corps]);
          if (action === 'file-attente/modifier') {
            assert.equal(corps.imprimante, id);
            if (corps.action === 'ajouter') {
              const entree = entreeFile.get(corps.reference);
              assert.ok(entree);
              fileAttente.push(entree);
            } else {
              const place = fileAttente.findIndex(entree => entree.reference === corps.reference);
              assert.ok(place >= 0);
              if (corps.action === 'retirer') fileAttente.splice(place, 1);
              else if (corps.action === 'monter') [fileAttente[place - 1], fileAttente[place]] = [fileAttente[place], fileAttente[place - 1]];
              else if (corps.action === 'descendre') [fileAttente[place + 1], fileAttente[place]] = [fileAttente[place], fileAttente[place + 1]];
              else assert.fail('Action inattendue');
            }
            const entrees = [...fileAttente];
            if (attenteModificationFile) await attenteModificationFile();
            return route.fulfill({ json: { imprimante: id, entrees } });
          }
          if (action === 'fichiers-imprimante/supprimer/preparer') {
            assert.deepEqual(corps, { source: 'usb', reference: fichierUsb });
            return route.fulfill({ json: { jeton: 'd'.repeat(32), fichier: 'Cube USB.gcode' } });
          }
          if (action === 'fichiers-imprimante/supprimer/confirmer') {
            assert.deepEqual(corps, { jeton: 'd'.repeat(32), saisie: 'SUPPRIMER' });
            usbSupprime = true;
            return route.fulfill({ json: { etat: 'acceptee' } });
          }
          if (action === 'fichiers-cloud/gestion/preparer') {
            gestionCloud = corps.action;
            gestionGroupee = Array.isArray(corps.references);
            if (gestionGroupee) {
              assert.deepEqual(corps, { action: 'supprimer', references: [fichierDepose, id] });
              return route.fulfill({ json: { jeton: 'd'.repeat(32), fichiers: [nomDepot, '<Plateau>.gcode'], action: gestionCloud } });
            }
            assert.equal(corps.reference, fichierDepose);
            if (gestionCloud === 'renommer') assert.equal(corps.nom, 'Bobine renommée');
            if (gestionCloud === 'deplacer') assert.equal(corps.destination, dossierExemple);
            return route.fulfill({ json: { jeton: 'd'.repeat(32), fichier: nomDepot, action: gestionCloud,
              ...(gestionCloud === 'renommer' && { nouveau_nom: 'Bobine renommée.gcode' }),
              ...(gestionCloud === 'deplacer' && { destination: 'Racine › Projets' }),
            } });
          }
          if (action === 'fichiers-cloud/gestion/confirmer') {
            assert.deepEqual(corps, { jeton: 'd'.repeat(32), ...(gestionCloud === 'supprimer' && { saisie: 'SUPPRIMER' }) });
            if (gestionGroupee) return route.fulfill({ json: { etat: 'lot', resultats: ['acceptee', 'incertaine'] } });
            if (gestionCloud === 'renommer') nomDepot = 'Bobine renommée.gcode';
            if (gestionCloud === 'deplacer') dossierDepot = dossierExemple;
            if (gestionCloud === 'supprimer') depotCloud = false;
            return route.fulfill({ json: { etat: 'acceptee' } });
          }
          if (/^commandes\/(pause|reprise|arreter|secher|arreter-sechage)\/preparer$/.test(action)) {
            assert.equal(corps, null);
            preparerCommande = action.split('/')[1];
            return route.fulfill({ json: { jeton: 'd'.repeat(32), imprimante: id,
              ...(['secher', 'arreter-sechage'].includes(preparerCommande) && { modele: 'ACE 2 Pro' }),
              ...(preparerCommande === 'secher' && { temperature: 45, duree: 60 }),
            } });
          }
          if (/^commandes\/(activer-relais|desactiver-relais)\/preparer$/.test(action)) {
            preparerCommande = action.split('/')[1];
            assert.equal(corps, null);
            return route.fulfill({ json: { jeton: 'd'.repeat(32), imprimante: id, modele: 'ACE 2 Pro' } });
          }
          if (/^commandes\/(charger|decharger)\/preparer$/.test(action)) {
            preparerCommande = action.split('/')[1];
            assert.deepEqual(corps, preparerCommande === 'charger' ? { emplacement: 1 } : null);
            return route.fulfill({ json: { jeton: 'd'.repeat(32), imprimante: id, modele: 'ACE 2 Pro',
              emplacement: 1, matiere: 'PLA', couleurs: ['#0C2D62'],
            } });
          }
          if (action === 'commandes/modifier-bobine/preparer') {
            preparerCommande = 'modifier-bobine';
            assert.deepEqual(corps, { emplacement: 2, profil: 'pla-blanc' });
            return route.fulfill({ json: { jeton: 'd'.repeat(32), imprimante: id, modele: 'ACE 2 Pro',
              emplacement: 2, matiere: 'PLA', couleurs: ['#FFFFFF'] } });
          }
          if (action === 'commandes/lancer/preparer') {
            assert.ok([id, fichierDepose].includes(corps?.reference));
            if (attentePrevol) await attentePrevol;
            preparerCommande = 'lancer';
            return route.fulfill({ json: { jeton: 'd'.repeat(32), imprimante: id,
              fichier: corps.reference === fichierDepose ? 'Bobine fictive.gcode' : '<Plateau>.gcode',
              bobines: ['ACE 1 · emplacement 1 · PLA'],
              alertes: corps.reference === fichierDepose ? [{ code: 'filament_insuffisant', ace: 1, emplacement: 1,
                restant_g: 100, besoin_g: 125.5, relais: [] }] : [] } });
          }
          if (action === 'commandes/lancer-usb/preparer' || action === 'commandes/reimprimer/preparer') {
            preparerCommande = action.split('/')[1];
            const usb = preparerCommande === 'lancer-usb';
            assert.deepEqual(corps, { reference: usb ? fichierUsb : ficheCube });
            return route.fulfill({ json: { jeton: 'd'.repeat(32), imprimante: id,
              fichier: usb ? 'Cube USB.gcode' : 'Cube historique.gcode', bobines: ['ACE 1 · emplacement 1 · PLA'] } });
          }
          if (action === 'commandes/lancer-file-attente/preparer') {
            assert.deepEqual(corps, { reference: fileAttente[0]?.reference });
            preparerCommande = 'lancer-file-attente';
            return route.fulfill({ json: { jeton: 'd'.repeat(32), imprimante: id,
              fichier: fileAttente[0].nom, bobines: ['ACE 1 · emplacement 1 · PLA'] } });
          }
          if (action === 'commandes/confirmer') {
            const saisie = { arreter: 'ARRÊTER', lancer: 'PLATEAU DÉGAGÉ', 'lancer-usb': 'PLATEAU DÉGAGÉ',
              reimprimer: 'PLATEAU DÉGAGÉ', 'lancer-file-attente': 'PLATEAU DÉGAGÉ', secher: 'SÉCHER',
              'activer-relais': 'ACTIVER', 'desactiver-relais': 'DÉSACTIVER',
              'modifier-bobine': 'CONFIGURER',
              'arreter-sechage': 'ARRÊTER LE SÉCHAGE', charger: 'CHARGER', decharger: 'DÉCHARGER' }[preparerCommande];
            assert.deepEqual(corps, { jeton: 'd'.repeat(32), ...(saisie ? { saisie } : {}) });
            if (bloquerJournal) return route.fulfill({ status: 503, json: { erreur: 'journal_indisponible' } });
            if (preparerCommande === 'lancer-file-attente') {
              if (retraitFileEnPanne) fileAttente[0] = { ...fileAttente[0], a_verifier: true };
              else fileAttente.shift();
            }
            phaseCommande = { pause: 'en_pause', reprise: 'en_cours', arreter: 'arretee',
              lancer: 'telechargement' }[preparerCommande] ?? phaseCommande;
            if (preparerCommande === 'secher') sechageAce = 'en_cours';
            if (preparerCommande === 'arreter-sechage') sechageAce = 'inactif';
            if (['charger', 'decharger'].includes(preparerCommande)) {
              operationFilament = { action: preparerCommande, emplacement: 1, phase: 'attente' };
            }
            journalCommandes.unshift({ action: preparerCommande, date: Date.parse(maintenant), resultat: 'acceptee' });
            return route.fulfill({ json: { resultat: preparerCommande === 'lancer-file-attente' && retraitFileEnPanne
              ? 'acceptee_retrait_incomplet' : 'acceptee' } });
          }
          if (action === 'certificats') {
            await new Promise(ok => setTimeout(ok, 200));
            if (++tentatives === 1) return route.fulfill({ status: 503, json: { erreur: 'Panne fictive' } });
            certificats = maintenant;
            return route.fulfill({ json: { installee_le: certificats } });
          }
          if (action === 'compte') compte = true;
          if (action === 'dissociation') {
            assert.deepEqual(corps, { saisie: 'DISSOCIER' });
            compte = false;
            selection = null;
          }
          if (action === 'imprimante') selection = corps.id;
          return route.fulfill({ json: { ok: true } });
        });
        await page.goto(origine + '/recette');
        await page.evaluate(async ({ csrf, versionWeb }) => {
          const { setCsrf } = await import('/app/connexion.js' + versionWeb);
          const { ouvrirApp } = await import('/app/modules/atelier3d/atelier3d.js' + versionWeb);
          setCsrf(csrf);
          const source = document.querySelector('#ouvrir');
          source.addEventListener('click', () => ouvrirApp({ source, autorise: () => true }));
        }, { csrf, versionWeb });
        const activer = cible => width < 1000 ? cible.tap() : cible.click();
        await activer(page.locator('#ouvrir'));
        const suivi = page.locator('#atelier3d-suivi');
        await suivi.getByRole('heading', { name: 'ACE 2 Pro · Boîtier 1', exact: true }).waitFor();
        for (const [carte, libelles] of [[/^Kobra S1/, /^(Buse|Plateau)$/], ['ACE et filaments', /^(Température|Humidité)$/]]) {
          const dates = suivi.getByRole('region', { name: carte, exact: true }).locator('dt').filter({ hasText: libelles })
            .locator('..').locator('time');
          assert.deepEqual(await dates.allTextContents(), ['13:04:00', '29/11/2026 13:04:00']);
          assert.deepEqual(await dates.evaluateAll(noeuds => noeuds.map(n => n.getAttribute('datetime'))), [recent, ancien]);
        }
        const declencher = cible => width < 1000 ? cible.tap() : cible.press('Enter');
        const recuperer = page.getByRole('button', { name: 'Récupérer les certificats', exact: true });
        await recuperer.waitFor();
        await page.getByRole('status').filter({ hasText: 'Droits du dossier trop ouverts. Matériel MQTT historique non repris.' }).waitFor();
        assert.equal(await recuperer.evaluate(n => n.getBoundingClientRect().height >= 44), true);
        await declencher(recuperer);
        await page.getByRole('status').filter({ hasText: 'Récupération des certificats en cours' }).waitFor();
        const reessayerSuivi = page.getByRole('button', { name: 'Réessayer', exact: true });
        await reessayerSuivi.waitFor();
        if (width >= 1000) assert.equal(await reessayerSuivi.evaluate(n => n === document.activeElement), true);
        if (theme === 'dark') {
          await declencher(reessayerSuivi);
          await reessayerSuivi.waitFor({ state: 'hidden' });
          const statutSuivi = page.locator('.atelier3d-statut').filter({ hasText: 'Connexion MQTT en cours.' });
          await statutSuivi.waitFor({ state: 'attached' }); // message technique masqué dans Maintenant, lu dans Réglages › Avancé
          if (width >= 1000) assert.equal(await page.getByRole('button', { name: 'Maintenant', exact: true }).evaluate(n => n === document.activeElement), true);
        }
        const bouton = page.getByRole('button', { name: 'Réglages', exact: true });
        await activer(bouton);
        const reglages = page.getByRole('region', { name: 'Réglages', exact: true });
        await reglages.getByText(/^Connexion : (?!vérification)/).waitFor();
        assert.equal(await page.evaluate(() => document.activeElement.id), 'atelier3d-titre-reglages');
        // En surface : l’imprimante, la ligne de connexion et le compte ; la technique est repliée dans « Avancé ».
        const hauts = await cadres(reglages.locator('.atelier3d-reglages-grille').first().locator(':scope > *'));
        assert.equal(hauts.length, 3);
        if (width >= 1000) assert.equal(hauts[0].y, hauts[1].y);
        const avance = reglages.locator('details.atelier3d-avance');
        assert.equal(await avance.evaluate(n => n.open), false);
        await activer(reglages.getByRole('button', { name: 'Voir le détail', exact: true }));
        assert.deepEqual(await avance.evaluate(n => [n.open, n.querySelector('summary') === document.activeElement]), [true, true]);
        await reglages.getByText('Iportail 0.2.23').waitFor();
        const blocConnexion = reglages.getByRole('heading', { name: 'Connexion et suivi' }).locator('..');
        await blocConnexion.getByText('Broker MQTT', { exact: true }).waitFor();
        await blocConnexion.getByText('État inconnu', { exact: true }).waitFor();
        assert.equal(await reglages.getByText('Dernière actualisation', { exact: true }).locator('..').locator('time').first().getAttribute('datetime'), recent);
        const rects = await cadres(avance.locator('.atelier3d-reglages-grille > *'));
        assert.equal(rects.length, 6);
        assert.equal(new Set(rects.map(r => r.x)).size, width < 1000 ? 1 : 2);
        if (width >= 1000) assert.deepEqual([rects[0].y, rects[2].y], [rects[1].y, rects[3].y]);
        assert.ok(rects.every(r => r.x >= 0 && r.right <= width));
        const carteMqtt = reglages.getByRole('heading', { name: 'Certificats MQTT', exact: true }).locator('..');
        const reessayer = carteMqtt.getByRole('button', { name: 'Réessayer', exact: true });
        if (theme === 'light') await declencher(reessayer);
        const remplacer = carteMqtt.getByRole('button', { name: 'Remplacer', exact: true });
        await remplacer.waitFor();
        if (width >= 1000 && theme === 'light') {
          assert.equal(await remplacer.evaluate(n => n === document.activeElement), true);
          assert.equal(await remplacer.evaluate(n => getComputedStyle(n).outlineWidth), '3px');
        }
        assert.equal(await carteMqtt.getByRole('status').locator('time').getAttribute('datetime'), maintenant);
        await declencher(remplacer);
        await carteMqtt.getByRole('status').filter({ hasText: 'Récupération des certificats en cours' }).waitFor();
        await remplacer.waitFor();
        const choix = reglages.getByLabel('Imprimante suivie');
        await choix.selectOption(id);
        await reglages.getByText('Imprimante sélectionnée.').waitFor();
        await choix.locator('option:checked').filter({ hasText: 'Kobra S1 · 1' }).waitFor({ state: 'attached' });
        await activer(reglages.locator('summary').filter({ hasText: /^Compte Anycubic$/ }));
        await reglages.getByLabel('Adresse e-mail').fill('scene@example.invalid');
        await reglages.getByLabel('Mot de passe Anycubic').fill('mot-de-passe-fictif');
        await activer(reglages.getByRole('button', { name: 'Associer le compte' }));
        await reglages.getByRole('button', { name: 'Reconnecter le compte' }).waitFor();
        assert.equal(await reglages.getByLabel('Mot de passe Anycubic').inputValue(), '');
        await activer(reglages.getByRole('button', { name: 'Reconnecter le compte' }));
        await reglages.getByText('Compte reconnecté.').waitFor();
        assert.deepEqual(ecritures.map(([action]) => action), ['certificats', 'certificats', 'certificats', 'imprimante', 'compte', 'reconnexion']);
        assert.deepEqual(ecritures[3][1], { id });
        assert.deepEqual(ecritures[5][1], {});
        const boutonDissocier = reglages.getByRole('button', { name: 'Dissocier le compte' });
        const confirmationCompte = page.getByRole('dialog', { name: 'Dissocier le compte Anycubic' });
        await activer(boutonDissocier);
        await confirmationCompte.waitFor();
        const annulerCompte = confirmationCompte.getByRole('button', { name: 'Annuler' });
        assert.equal(await annulerCompte.evaluate(n => n === document.activeElement), true);
        assert.equal(await confirmationCompte.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        const confirmerCompte = confirmationCompte.getByRole('button', { name: 'Dissocier', exact: true });
        assert.equal(await confirmerCompte.isDisabled(), true);
        await page.keyboard.press('Escape');
        await confirmationCompte.waitFor({ state: 'hidden' });
        if (width >= 1000) assert.equal(await boutonDissocier.evaluate(n => n === document.activeElement), true);
        assert.equal(ecritures.length, 6);
        await activer(boutonDissocier);
        await confirmationCompte.getByLabel('Saisissez DISSOCIER').fill('DISSOCIER');
        assert.equal(await confirmerCompte.isEnabled(), true);
        await activer(confirmerCompte);
        await reglages.getByText('Compte dissocié.', { exact: true }).waitFor();
        await boutonDissocier.waitFor({ state: 'hidden' });
        assert.deepEqual(ecritures.at(-1), ['dissociation', { saisie: 'DISSOCIER' }]);
        await reglages.getByLabel('Adresse e-mail').fill('scene@example.invalid');
        await reglages.getByLabel('Mot de passe Anycubic').fill('mot-de-passe-fictif');
        await activer(reglages.getByRole('button', { name: 'Associer le compte' }));
        await reglages.getByRole('button', { name: 'Reconnecter le compte' }).waitFor();
        await choix.selectOption(id);
        await choix.locator('option:checked').filter({ hasText: 'Kobra S1 · 1' }).waitFor({ state: 'attached' });

        await activer(reglages.getByRole('button', { name: 'Ouvrir le diagnostic' }));
        const diagnostic = page.getByRole('dialog', { name: 'Diagnostic', exact: true });
        await diagnostic.getByText('Le flux MQTT est silencieux alors qu’une impression est en cours.').waitFor();
        await diagnostic.getByRole('button', { name: /Capturer la forme des rapports/ }).waitFor();
        await activer(diagnostic.getByRole('button', { name: 'Terminé' }));
        await diagnostic.waitFor({ state: 'hidden' });

        await activer(reglages.getByRole('button', { name: 'Notes du micrologiciel' }));
        const micrologiciel = page.getByRole('dialog', { name: 'Notes du micrologiciel', exact: true });
        await micrologiciel.getByText('Optimisation fictive de la reprise.', { exact: true }).waitFor();
        await micrologiciel.getByText('Source : wiki public Anycubic', { exact: true }).waitFor();
        await micrologiciel.getByText(/^<img src=x onerror=/).waitFor();
        assert.equal(await micrologiciel.locator('img').count(), 0);
        assert.equal(await page.evaluate(() => window.__xss), undefined);
        assert.equal(await micrologiciel.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        assert.equal(await micrologiciel.getByRole('button', { name: 'Terminé' }).evaluate(n => n === document.activeElement), true);
        await page.keyboard.press('Escape');
        await micrologiciel.waitFor({ state: 'hidden' });
        const ouvrirCarnet = page.getByRole('button', { name: 'Entretien', exact: true });
        await activer(ouvrirCarnet);
        const entretien = page.getByRole('region', { name: 'Entretien', exact: true });
        await entretien.getByText('1 intervention à faire', { exact: true }).waitFor();
        await entretien.getByText('125,25 h', { exact: true }).waitFor();
        const rappel = entretien.getByText('Entretenir la vis de l’axe Z', { exact: true });
        await activer(rappel);
        await activer(entretien.getByRole('button', { name: 'Noter une intervention' }));
        await entretien.getByLabel('Note (facultative)', { exact: true }).fill('Graissage consigné pour la recette.');
        await activer(entretien.getByRole('button', { name: 'Enregistrer', exact: true }));
        await entretien.getByText('Intervention enregistrée.', { exact: true }).waitFor();
        await activer(rappel);
        await activer(entretien.getByText('Historique des interventions', { exact: true }));
        await entretien.getByText('Graissage consigné pour la recette.', { exact: true }).waitFor();
        await activer(entretien.getByRole('button', { name: 'Modifier', exact: true }));
        assert.equal(await entretien.getByLabel('Intervalle', { exact: true }).inputValue(), '90');
        await entretien.getByLabel('Intervalle', { exact: true }).fill('75');
        await activer(entretien.getByRole('button', { name: 'Enregistrer', exact: true }));
        await entretien.getByText('Tous les 75 j', { exact: true }).waitFor();
        await activer(entretien.getByRole('button', { name: 'Ajouter un rappel' }));
        await entretien.getByLabel('Nom du rappel').fill('Inspection fictive');
        await entretien.getByLabel('Intervalle', { exact: true }).fill('15');
        await activer(entretien.getByRole('button', { name: 'Enregistrer', exact: true }));
        const inspection = entretien.getByText('Inspection fictive', { exact: true });
        await inspection.waitFor();
        await activer(inspection);
        await activer(entretien.getByRole('button', { name: 'Retirer', exact: true }));
        const garderRappel = entretien.getByRole('button', { name: 'Annuler', exact: true });
        assert.equal(await garderRappel.evaluate(n => n === document.activeElement), true);
        await activer(garderRappel);
        await inspection.waitFor();
        await activer(entretien.getByRole('button', { name: 'Retirer', exact: true }));
        await activer(entretien.getByRole('button', { name: 'Retirer le rappel', exact: true }));
        await entretien.getByText('Rappel retiré.', { exact: true }).waitFor();
        await inspection.waitFor({ state: 'hidden' });
        if (captures) await page.screenshot({path: join(captures, `entretien-${process.env.MOTEUR}-${width}-${theme}.png`) });
        await activer(entretien.getByRole('button', { name: 'Pièces', exact: true }));
        await activer(entretien.getByRole('button', { name: 'Renseigner la buse' }));
        await entretien.getByRole('heading', { name: 'Buse montée', exact: true }).waitFor();
        await entretien.getByLabel('Matériau', { exact: true }).selectOption('acier_trempe');
        await activer(entretien.getByLabel('Pièce d’origine', { exact: true }));
        await activer(entretien.getByRole('button', { name: 'Enregistrer', exact: true }));
        await entretien.getByText('Acier trempé · 0,4 mm', { exact: true }).waitFor();
        await activer(entretien.getByRole('button', { name: 'Renseigner le plateau' }));
        await entretien.getByLabel('Surface', { exact: true }).selectOption('pei_lisse');
        const posePlateau = entretien.getByLabel('Date de pose', { exact: true });
        assert.equal(await posePlateau.getAttribute('max'), '2026-12-01');
        await posePlateau.fill('2026-12-01');
        await activer(entretien.getByRole('button', { name: 'Enregistrer', exact: true }));
        await entretien.getByText('PEI lisse', { exact: true }).waitFor();
        carnet.cumuls.heures = null;
        carnet.rappels.push({ id: 'buse-nettoyage', nom: 'Nettoyer la buse', unite: 'heures',
          intervalle: 50, actif: true, etat: 'inconnu', ecoule: null, historique: [] });
        await activer(page.getByRole('button', { name: 'Maintenant', exact: true })); // revenir relit le carnet
        await activer(ouvrirCarnet);
        const rappelBuse = entretien.getByText('Nettoyer la buse', { exact: true });
        await activer(rappelBuse);
        await activer(entretien.getByRole('button', { name: 'Noter une intervention' }));
        await entretien.getByLabel('Compteur à l’intervention, en heures (facultatif)', { exact: true }).fill('123');
        await entretien.getByLabel('Note (facultative)', { exact: true }).fill('Notée sans cumul Cloud.');
        await activer(entretien.getByRole('button', { name: 'Enregistrer', exact: true }));
        await entretien.getByText('Intervention enregistrée.', { exact: true }).waitFor();
        await activer(entretien.getByRole('button', { name: 'Guide', exact: true }));
        await activer(entretien.getByText('Tiges de l’axe X', { exact: true }));
        await entretien.getByText(/Gardez cet axe sans graisse/).waitFor();
        assert.match(await entretien.getByRole('link', { name: 'Documentation Anycubic Kobra S1' }).getAttribute('href'),
          /^https:\/\/wiki\.anycubic\.com\//);
        assert.equal(await entretien.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        if (captures) await page.screenshot({
          path: join(captures, `atelier-${width}-${theme}.png`),
        });
        await page.keyboard.press('Escape');   // #807 : Échap ferme l’app comme les autres, le focus revient à #ouvrir ; rouverte, elle montre « Maintenant ».
        await page.locator('dialog.atelier3d-fenetre[open]').waitFor({ state: 'detached' });
        assert.equal(await page.locator('#ouvrir').evaluate(n => n === document.activeElement), true); await activer(page.locator('#ouvrir'));
        const mesures = page.locator('#atelier3d-historique-mesures'), stats = mesures.getByRole('region', { name: 'Statistiques de la Kobra' });
        assert.equal(await suivi.getByRole('progressbar', { name: 'Progression de l’impression' }).getAttribute('value'), '42');
        for (const [libelle, valeur] of [
          ['Temps restant estimé', '0 min'], ['Couche actuelle', '42'], ['Nombre de couches', '100'],
        ]) {
          const ligne = suivi.getByText(libelle, { exact: true }).locator('..');
          await ligne.getByText(valeur, { exact: true }).waitFor();
          assert.equal(await ligne.locator('time').getAttribute('datetime'), recent);
          assert.equal(await ligne.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        }
        await suivi.getByText('Couche actuelle', { exact: true }).locator('..')
          .getByText(/MQTT/).waitFor();
        if (captures) await page.screenshot({ path: join(captures, `suivi-${width}-${theme}.png`) });
        assert.equal(await suivi.locator('meter[aria-label="Filament restant, emplacement 1"]').getAttribute('value'), '0');
        const boitier = numero => suivi.getByRole('heading', { name: 'ACE 2 Pro · Boîtier ' + numero }).locator('..');
        await boitier(1).getByText('#0C2D62', { exact: true }).waitFor();
        await boitier(1).getByText('Vide', { exact: true }).waitFor();
        assert.match(await boitier(1).getByText('PLA', { exact: true }).locator('..').innerText(), /Ancien relevé/);
        assert.match(await boitier(1).getByRole('listitem').getByText('0 %', { exact: true }).locator('..').innerText(), /MQTT/);
        assert.equal(await boitier(1).locator('.atelier3d-nuancier > span').evaluate(n => getComputedStyle(n).backgroundColor), 'rgb(12, 45, 98)');
        await boitier(3).getByText('En cours', { exact: true }).waitFor();
        await boitier(3).getByText('Non qualifié', { exact: true }).waitFor();
        assert.ok(await suivi.locator('.atelier3d-emplacements > li')
          .evaluateAll(lignes => lignes.every(n => n.scrollWidth <= n.clientWidth)));
        // Statistiques, chronologie et courbes : Historique › Mesures ; « Maintenant » garde l’impression en cours.
        await activer(page.getByRole('button', { name: 'Historique', exact: true })); await activer(page.getByRole('button', { name: 'Mesures', exact: true }));
        for (const texte of ['0', '2 h 5 min', '850 g']) await stats.getByText(texte, { exact: true }).waitFor();
        const cartesThermiques = mesures.getByRole('region', { name: 'Courbes de température' });
        await cartesThermiques.getByRole('img', { name: /^Buse, dernier relevé/ }).waitFor();
        const traceBuse = cartesThermiques.locator('figure').first().locator('[data-serie="mesure"]');
        assert.equal((await traceBuse.getAttribute('d')).match(/M/g).length, 2);
        assert.equal(await cartesThermiques.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        await activer(page.getByRole('button', { name: 'Impressions', exact: true })); await activer(page.getByRole('button', { name: 'Maintenant', exact: true }));
        const alerte = page.getByRole('region', { name: 'Erreur machine' });
        await alerte.getByText('Problème de filament signalé. Code 10107').waitFor();
        await alerte.getByText('Signalée pendant l’impression suivie.').waitFor();
        assert.equal(await alerte.getByRole('link').getAttribute('href'),
          'https://wiki.anycubic.com/en/error-codes/10107-code/s1');
        const masquer = alerte.getByRole('button', { name: 'Masquer cet épisode' });
        if (width < 1000) await masquer.tap();
        else await masquer.press('Enter');
        await alerte.waitFor({ state: 'hidden' });
        const actualiserSuivi = page.getByRole('button', { name: 'Actualiser', exact: true });
        assert.equal(await actualiserSuivi.evaluate(n => n === document.activeElement), true);
        await Promise.all([
          page.waitForResponse(reponse => reponse.url().endsWith(base + 'etat')), activer(actualiserSuivi),
        ]);
        await alerte.waitFor({ state: 'hidden' });
        dateAlerte = maintenant;
        await Promise.all([
          page.waitForResponse(reponse => reponse.url().endsWith(base + 'etat')), activer(actualiserSuivi),
        ]);
        await alerte.waitFor();
        assert.equal(await alerte.locator('time').getAttribute('datetime'), maintenant);
        await suivi.getByText('Consigne du plateau', { exact: true }).locator('..')
          .getByText('0 °C', { exact: true }).waitFor();
        await activer(suivi.getByRole('button', { name: /^Commandes/ })); const feuilleCommandes = page.getByRole('dialog', { name: 'Commandes de l’imprimante' });
        const ventilation = feuilleCommandes.getByRole('region', { name: 'Ventilation et vitesse' });
        for (const [libelle, valeur, source] of [
          ['Ventilateur de pièce', '0 %', /MQTT/],
          ['Ventilateur de caisson', '3 %', /MQTT/],
          ['Vitesse d’impression', '100 %', /Réglage du fichier/],
          ['Mode de vitesse', 'Silencieux', /MQTT/],
        ]) {
          const ligne = ventilation.getByText(libelle, { exact: true }).locator('..');
          await ligne.getByText(valeur, { exact: true }).waitFor();
          await ligne.getByText(source).waitFor();
          assert.equal(await ligne.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        }
        await activer(feuilleCommandes.getByRole('button', { name: 'Terminé', exact: true }));
        for (const [etat, texte] of [['repos', /Imprimante au repos/], ['muet', /Flux MQTT muet/], ['actif', /Relevés MQTT reçus/]]) {
          fluxMqtt = etat;
          await activer(page.getByRole('button', { name: 'Actualiser', exact: true }));
          await suivi.locator('.atelier3d-statut').filter({ hasText: texte }).waitFor({ state: 'attached' });
        }
        const etatImpression = suivi.getByRole('region', { name: 'Impression suivie' })
          .getByText('État', { exact: true }).locator('..');
        await etatImpression.getByText('Nivellement', { exact: true }).waitFor();
        await etatImpression.getByText(/MQTT/).waitFor();
        assert.equal(await etatImpression.locator('time').getAttribute('datetime'), recent);
        assert.equal(await etatImpression.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        const boutonPause = page.getByRole('button', { name: 'Mettre en pause', exact: true });
        assert.equal(await boutonPause.isVisible(), false);
        const boutonCloud = page.getByRole('button', { name: 'Fichiers', exact: true });
        const vueCloud = page.getByRole('region', { name: 'Fichiers Cloud' });
        await activer(boutonCloud);
        await vueCloud.getByText('<Plateau>.gcode', { exact: true }).waitFor();
        await vueCloud.getByRole('link', { name: 'Télécharger <Plateau>.gcode' }).waitFor();
        assert.equal(await vueCloud.getByRole('button', { name: 'Envoyer un fichier', exact: true }).isVisible(), false);
        assert.equal(await vueCloud.getByRole('button', { name: 'Gérer <Plateau>.gcode' }).isVisible(), false);
        await activer(page.getByRole('button', { name: 'Maintenant', exact: true }));
        await activer(page.getByRole('button', { name: 'Historique', exact: true }));
        await activer(page.getByRole('button', { name: /Ouvrir la fiche de Pièce d’essai/ }));
        const ficheLectureSeule = page.getByRole('dialog', { name: 'Pièce d’essai.gcode' });
        await activer(ficheLectureSeule.getByText('Originaux archivés', { exact: true }));
        await ficheLectureSeule.getByRole('link', { name: 'Télécharger Original arrêté.gcode' }).waitFor();
        assert.equal(await ficheLectureSeule.getByRole('button', { name: 'Archiver le fichier' }).isVisible(), false);
        assert.equal(await ficheLectureSeule.getByRole('button', { name: 'Retirer Original arrêté.gcode' }).count(), 0);
        await activer(ficheLectureSeule.getByRole('button', { name: 'Fermer' }));
        await activer(page.getByRole('button', { name: 'Maintenant', exact: true }));   // Échap fermerait l’app (#807)
        fluxMqtt = 'muet';
        commandesActives = true;
        await activer(page.getByRole('button', { name: 'Actualiser', exact: true }));
        await boutonPause.waitFor({ timeout: 5000 });
        await activer(boutonPause);
        const confirmation = page.getByRole('dialog', { name: 'Mettre l’impression en pause ?' });
        const annuler = confirmation.getByRole('button', { name: 'Annuler' });
        await annuler.waitFor();
        assert.equal(await annuler.evaluate(n => n === document.activeElement), true);
        await page.keyboard.press('Escape');
        await confirmation.waitFor({ state: 'hidden' });
        assert.equal(await boutonPause.evaluate(n => n === document.activeElement), true);
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, 0);
        bloquerJournal = true;
        await activer(boutonPause);
        await activer(confirmation.getByRole('button', { name: 'Confirmer la pause' }));
        await page.getByText('Commande non envoyée.', { exact: true }).waitFor();
        assert.deepEqual(journalCommandes, []);
        bloquerJournal = false;
        await activer(boutonPause);
        await activer(confirmation.getByRole('button', { name: 'Confirmer la pause' }));
        await page.getByText('Demande de pause reçue par Anycubic.', { exact: true }).waitFor();
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, 2);
        await activer(page.getByRole('button', { name: 'Reprendre', exact: true }));
        await activer(page.getByRole('dialog', { name: 'Reprendre l’impression ?' })
          .getByRole('button', { name: 'Confirmer la reprise' }));
        await page.getByText('Demande de reprise reçue par Anycubic.', { exact: true }).waitFor();
        await activer(page.getByRole('button', { name: 'Arrêter', exact: true }));
        const arret = page.getByRole('dialog', { name: 'Arrêter l’impression ?' });
        await arret.getByText('Kobra S1 · 1', { exact: true }).waitFor();
        const confirmerArret = arret.getByRole('button', { name: 'Confirmer l’arrêt' });
        const saisieArret = arret.getByLabel(/Saisissez ARRÊTER/);
        const avantArret = ecritures.filter(([a]) => a === 'commandes/confirmer').length;
        assert.equal(await arret.getByRole('button', { name: 'Annuler' }).evaluate(n => n === document.activeElement), true);
        assert.equal(await confirmerArret.isDisabled(), true);
        await saisieArret.fill('ARRETER');
        assert.equal(await confirmerArret.isDisabled(), true);
        await saisieArret.press('Enter');
        assert.equal(await arret.isVisible(), true);
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, avantArret);
        await saisieArret.fill('ARRÊTER');
        assert.equal(await confirmerArret.isEnabled(), true);
        await saisieArret.press('Enter');
        await page.getByText('Demande de fin d’impression reçue par Anycubic.', { exact: true }).waitFor();
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, avantArret + 1);
        await boutonPause.waitFor({ state: 'hidden' });
        // Le journal des commandes est rangé dans Réglages › Avancé.
        await activer(page.getByRole('button', { name: 'Réglages', exact: true }));
        const avanceJournal = page.getByRole('region', { name: 'Réglages', exact: true }).locator('details.atelier3d-avance');
        if (!await avanceJournal.evaluate(n => n.open)) await activer(avanceJournal.locator(':scope > summary'));
        await activer(page.getByText('Journal des commandes', { exact: true }));
        for (const ligne of ['Pause', 'Reprise', 'Arrêt']) await page.getByText(ligne + ' · Reçue par Anycubic', { exact: true }).waitFor();
        await activer(page.getByRole('button', { name: 'Maintenant', exact: true }));
        phaseCommande = 'au_repos';
        await activer(page.locator('.atelier3d-entete').getByRole('button', { name: 'Actualiser', exact: true }));
        await suivi.getByText('Au repos', { exact: true }).waitFor();
        const ace = page.getByRole('region', { name: 'ACE et filaments' });
        const demarrerAce = ace.getByRole('button', { name: 'Démarrer le séchage', exact: true });
        assert.equal(await demarrerAce.count(), 0);
        sechageAce = 'inactif';
        await activer(page.locator('.atelier3d-entete').getByRole('button', { name: 'Actualiser', exact: true }));
        await activer(demarrerAce);
        const fondSechage = page.getByRole('dialog', { name: 'Démarrer le séchage ?' });
        await fondSechage.getByText('Kobra S1 · 1 · ACE 2 Pro · Boîtier 1 · 45 °C pendant 1 h', { exact: true }).waitFor();
        const annulerSechage = fondSechage.getByRole('button', { name: 'Annuler', exact: true });
        const champSechage = fondSechage.getByLabel(/Saisissez « SÉCHER »/);
        const validerSechage = fondSechage.getByRole('button', { name: 'Démarrer le séchage', exact: true });
        assert.equal(await annulerSechage.evaluate(n => n === document.activeElement), true);
        assert.equal(await validerSechage.isDisabled(), true);
        const cadreSechage = await fondSechage.boundingBox();
        assert.ok(Math.abs(cadreSechage.x + cadreSechage.width / 2 - width / 2) <= 2);
        assert.ok(Math.abs(cadreSechage.y + cadreSechage.height / 2 - height / 2) <= 2);
        if (captures) await page.screenshot({path: join(captures, 'sechage-' + (process.env.MOTEUR ?? 'chromium') +
          '-' + width + '-' + theme + '.png')});
        const avantSechage = ecritures.filter(([a]) => a === 'commandes/confirmer').length;
        await champSechage.fill('SECHER');
        await champSechage.press('Enter');
        assert.equal(await fondSechage.isVisible(), true);
        await activer(annulerSechage);
        await fondSechage.waitFor({ state: 'hidden' });
        assert.equal(await demarrerAce.evaluate(n => n === document.activeElement), true);
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, avantSechage);
        await activer(demarrerAce);
        await champSechage.fill('SÉCHER');
        await champSechage.press('Enter');
        await ace.getByText('Demande de séchage reçue par Anycubic.', { exact: true }).waitFor();
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, avantSechage + 1);
        await activer(ace.getByRole('button', { name: 'Arrêter le séchage', exact: true }));
        const fondArretSechage = page.getByRole('dialog', { name: 'Arrêter le séchage ?' });
        const champArretSechage = fondArretSechage.getByLabel(/Saisissez « ARRÊTER LE SÉCHAGE »/);
        await champArretSechage.fill('ARRÊTER LE SÉCHAGE');
        await activer(fondArretSechage.getByRole('button', { name: 'Arrêter le séchage', exact: true }));
        await ace.getByText('Demande de fin du séchage reçue par Anycubic.', { exact: true }).waitFor();
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, avantSechage + 2);
        const activerRelais = ace.getByRole('button', { name: 'Activer le remplacement automatique', exact: true });
        const desactiverRelais = ace.getByRole('button', { name: 'Désactiver le remplacement automatique', exact: true });
        assert.equal(await activerRelais.isVisible(), false);
        assert.equal(await desactiverRelais.isVisible(), false);
        relaisAce = false;
        const actualiserRelais = page.locator('.atelier3d-entete').getByRole('button', { name: 'Actualiser', exact: true });
        await activer(actualiserRelais);
        const releveRelais = ace.getByText('Remplacement automatique', { exact: true }).locator('..');
        await releveRelais.getByText('Désactivé', { exact: true }).waitFor();
        await activer(activerRelais);
        const feuilleRelais = page.getByRole('dialog', { name: 'Activer le remplacement automatique ?' });
        const validerRelais = feuilleRelais.getByRole('button', { name: 'Activer le remplacement automatique', exact: true });
        const champRelais = feuilleRelais.getByRole('textbox', { name: /Saisissez « ACTIVER »/ });
        await champRelais.waitFor();
        assert.equal(await validerRelais.isDisabled(), true);
        const annulerRelais = feuilleRelais.getByRole('button', { name: 'Annuler', exact: true });
        assert.equal(await annulerRelais.evaluate(n => n === document.activeElement), true);
        const confirmationsRelais = ecritures.filter(([a]) => a === 'commandes/confirmer').length;
        await activer(annulerRelais);
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, confirmationsRelais);
        await activer(activerRelais);
        await champRelais.fill('ACTIVER');
        assert.equal(await feuilleRelais.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        if (captures) await page.screenshot({ path: join(captures, `relais-ace-${process.env.MOTEUR}-${width}-${theme}.png`) });
        await champRelais.press('Enter');
        await ace.getByText('Demande de mise en service du remplacement automatique reçue par Anycubic.', { exact: true }).waitFor();
        await releveRelais.getByText('Désactivé', { exact: true }).waitFor();
        await actualiserRelais.and(page.locator(':not([aria-disabled="true"])')).waitFor();
        relaisAce = true;
        await activer(actualiserRelais);
        await releveRelais.getByText('Activé', { exact: true }).waitFor();
        await activer(desactiverRelais);
        const feuilleArretRelais = page.getByRole('dialog', { name: 'Désactiver le remplacement automatique ?' });
        await feuilleArretRelais.getByRole('textbox', { name: /Saisissez « DÉSACTIVER »/ }).fill('DÉSACTIVER');
        await activer(feuilleArretRelais.getByRole('button', { name: 'Désactiver le remplacement automatique', exact: true }));
        await ace.getByText('Demande de désactivation du remplacement automatique reçue par Anycubic.', { exact: true }).waitFor();
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, confirmationsRelais + 2);
        await actualiserRelais.and(page.locator(':not([aria-disabled="true"])')).waitFor();
        filamentCharge = 0;
        const actualiserAtelier = page.locator('.atelier3d-entete').getByRole('button', { name: 'Actualiser', exact: true });
        await activer(actualiserAtelier);
        const bobine = ace.getByLabel('Bobine à charger');
        await bobine.waitFor();
        const chargerFilament = ace.getByRole('button', { name: 'Charger le filament', exact: true });
        assert.equal(await chargerFilament.isDisabled(), true);
        await bobine.selectOption('1');
        await activer(chargerFilament);
        const feuilleChargement = page.getByRole('dialog', { name: 'Charger le filament ?' });
        await feuilleChargement.getByText('Kobra S1 · 1 · ACE 2 Pro · Boîtier 1 · Emplacement 1 · PLA · #0C2D62', { exact: true }).waitFor();
        const saisieChargement = feuilleChargement.getByLabel(/chauffe automatiquement.*Saisissez « CHARGER »/);
        const annulerChargement = feuilleChargement.getByRole('button', { name: 'Annuler', exact: true });
        assert.equal(await annulerChargement.evaluate(n => n === document.activeElement), true);
        if (captures) await page.screenshot({path: join(captures, 'chargement-' + (process.env.MOTEUR ?? 'chromium') +
          '-' + width + '-' + theme + '.png')});
        const avantFilament = ecritures.filter(([a]) => a === 'commandes/confirmer').length;
        await activer(annulerChargement);
        assert.equal(await chargerFilament.evaluate(n => n === document.activeElement), true);
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, avantFilament);
        await activer(chargerFilament);
        await saisieChargement.fill('CHARGER');
        await saisieChargement.press('Enter');
        await ace.getByText('Emplacement 1 · En attente d’un rapport de la machine.', { exact: true }).waitFor();
        await chargerFilament.waitFor({ state: 'hidden' });
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, avantFilament + 1);

        operationFilament.phase = 'termine';
        filamentCharge = 1;
        await activer(actualiserAtelier);
        await ace.getByText('Emplacement 1 · Fin du mouvement confirmée par la machine.', { exact: true }).waitFor();
        await activer(ace.getByRole('button', { name: 'Décharger le filament', exact: true }));
        const feuilleRetrait = page.getByRole('dialog', { name: 'Décharger le filament ?' });
        await feuilleRetrait.getByText('Kobra S1 · 1 · ACE 2 Pro · Boîtier 1 · Emplacement 1 · PLA · #0C2D62', { exact: true }).waitFor();
        const validerRetrait = feuilleRetrait.getByRole('button', { name: 'Décharger le filament', exact: true });
        assert.equal(await validerRetrait.isDisabled(), true);
        await feuilleRetrait.getByLabel(/Saisissez « DÉCHARGER »/).fill('DÉCHARGER');
        await activer(validerRetrait);
        await ace.getByText('Emplacement 1 · En attente d’un rapport de la machine.', { exact: true }).waitFor();
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, avantFilament + 2);
        operationFilament.phase = 'non_confirme';
        await activer(actualiserAtelier);
        await ace.getByText(/Vérifiez le trajet du filament/).waitFor();
        await chargerFilament.waitFor({ state: 'hidden' });
        operationFilament.phase = 'repos_retabli';
        filamentCharge = 0;
        await activer(actualiserAtelier);
        await ace.getByText(/La machine signale un trajet au repos/).waitFor();
        await bobine.waitFor();
        assert.equal(await ace.getByText(/Fin du mouvement confirmée/).count(), 0);

        const ouvrirConfiguration = ace.getByText('Configurer un emplacement', { exact: true });
        assert.equal(await ouvrirConfiguration.isVisible(), false);
        bobineManuelle = true;
        await actualiserAtelier.and(page.locator(':not([aria-disabled="true"])')).waitFor();
        await activer(actualiserAtelier);
        await activer(ouvrirConfiguration);
        const emplacementConfiguration = ace.getByLabel('Emplacement sans RFID');
        assert.deepEqual(await emplacementConfiguration.locator('option').allTextContents(),
          ['Choisir un emplacement', 'Emplacement 2 · PETG']);
        await emplacementConfiguration.selectOption('2');
        const ouvrirConfirmation = ace.getByRole('button', { name: 'Configurer la bobine', exact: true });
        assert.equal(await ouvrirConfirmation.isDisabled(), true);
        await ace.getByLabel('Profil de la bobine').selectOption('pla-blanc');
        await activer(ouvrirConfirmation);
        const confirmationConfiguration = page.getByRole('dialog', { name: 'Configurer cette bobine ?' });
        await confirmationConfiguration.getByText('Kobra S1 · 1 · ACE 2 Pro · Boîtier 1 · Emplacement 2 · PLA blanc', { exact: true }).waitFor();
        const configurer = confirmationConfiguration.getByRole('button', { name: 'Configurer la bobine', exact: true });
        assert.equal(await configurer.isDisabled(), true);
        const avantConfiguration = ecritures.filter(([a]) => a === 'commandes/confirmer').length;
        const annulerConfiguration = confirmationConfiguration.getByRole('button', { name: 'Annuler', exact: true });
        assert.equal(await annulerConfiguration.evaluate(n => n === document.activeElement), true);
        await activer(annulerConfiguration);
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, avantConfiguration);
        await activer(ouvrirConfirmation);
        await confirmationConfiguration.getByRole('textbox', { name: /Saisissez « CONFIGURER »/ }).fill('CONFIGURER');
        assert.equal(await confirmationConfiguration.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        if (captures) await page.screenshot({ path: join(captures, `emplacement-ace-${process.env.MOTEUR}-${width}-${theme}.png`) });
        await activer(configurer);
        await ace.getByText('Demande de configuration de la bobine reçue par Anycubic.', { exact: true }).waitFor();
        assert.deepEqual(await emplacementConfiguration.locator('option').allTextContents(),
          ['Choisir un emplacement', 'Emplacement 2 · PETG']);

        await activer(boutonCloud);
        await vueCloud.getByText('<Plateau>.gcode', { exact: true }).waitFor();
        await vueCloud.getByText('0 o utilisés sur 10 Mo', { exact: true }).waitFor();
        assert.equal(await vueCloud.getByRole('heading').evaluate(n => n === document.activeElement), true);
        // « Envoyer un fichier » s’ouvre dans une feuille (#438) ; le reste de l’écran est inerte tant qu’elle est ouverte.
        const ouvrirEnvoi = vueCloud.getByRole('button', { name: 'Envoyer un fichier', exact: true });
        const feuilleEnvoi = page.getByRole('dialog', { name: 'Envoyer un fichier' });
        const fermerEnvoi = async () => {
          await activer(feuilleEnvoi.getByRole('button', { name: 'Fermer', exact: true }));
          await feuilleEnvoi.waitFor({ state: 'hidden' });
          assert.equal(await ouvrirEnvoi.evaluate(n => n === document.activeElement), true);
        };
        await activer(ouvrirEnvoi);
        const formulaireEnvoi = feuilleEnvoi.getByRole('form', { name: 'Envoyer un fichier Cloud' });
        const champEnvoi = formulaireEnvoi.getByLabel('Fichier G-code', { exact: true });
        // Choix du fichier en français : le champ natif garde son nom et le clavier, le bouton visible montre le focus.
        await formulaireEnvoi.getByText('Choisir un fichier…', { exact: true }).waitFor();
        await formulaireEnvoi.getByText('Aucun fichier', { exact: true }).waitFor();
        assert.equal(await champEnvoi.getAttribute('accept'), '.gcode');
        await champEnvoi.focus();
        // Safari (WebKit) ne parcourt les boutons et champs fichier qu’avec Alt+Tab, comme réglé par défaut sur Mac.
        const tab = process.env.MOTEUR === 'webkit' ? 'Alt+Tab' : 'Tab';
        await page.keyboard.press(tab);
        await page.keyboard.press('Shift+' + tab);
        assert.equal(await champEnvoi.evaluate(n => n === document.activeElement), true);
        assert.notEqual(await formulaireEnvoi.locator('.atelier3d-choisir-fichier').evaluate(n => getComputedStyle(n).outlineStyle), 'none');
        await champEnvoi.setInputFiles({ name: 'Bobine fictive.gcode', mimeType: 'application/octet-stream', buffer: contenuCloud });
        const nomChoisi = formulaireEnvoi.locator('.atelier3d-nom-fichier');
        await nomChoisi.getByText('Bobine fictive.gcode', { exact: true }).waitFor();
        // Le nom choisi est annoncé comme description du champ : jamais masqué aux lecteurs d’écran.
        assert.equal(await champEnvoi.evaluate(n => {
          const d = document.getElementById(n.getAttribute('aria-describedby'));
          return d && !d.closest('[aria-hidden="true"]') ? d.textContent : null;
        }), 'Bobine fictive.gcode');
        if (process.env.MOTEUR !== 'webkit') {
          // Description calculée par le moteur d’accessibilité de Chromium, telle que la lit un lecteur d’écran.
          const cdp = await page.context().newCDPSession(page);
          const { result } = await cdp.send('Runtime.evaluate', { expression: "document.querySelector('.atelier3d-feuille-envoi input[type=file]')" });
          const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { objectId: result.objectId, fetchRelatives: false });
          assert.equal(nodes[0].description?.value, 'Bobine fictive.gcode');
          assert.equal(nodes[0].name?.value, 'Fichier G-code');
          await cdp.detach();
        }
        assert.equal(await formulaireEnvoi.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        if (captures) await page.screenshot({ path: join(captures, `envoi-cloud-${process.env.MOTEUR}-${width}-${theme}.png`) });
        const ordresAvantEnvoi = ecritures.length;
        // Un envoi en cours continue feuille fermée et reste affiché quand on la rouvre (#438).
        const depotEnCours = Promise.withResolvers();
        attenteDepot = depotEnCours.promise;
        try {
          await activer(formulaireEnvoi.getByRole('button', { name: 'Envoyer au Cloud' }));
          await feuilleEnvoi.getByText('Envoi et indexation de Bobine fictive.gcode…', { exact: true }).waitFor();
          await fermerEnvoi();
          await activer(ouvrirEnvoi);
          await feuilleEnvoi.getByText('Envoi et indexation de Bobine fictive.gcode…', { exact: true }).waitFor();
          assert.equal(await feuilleEnvoi.getByRole('progressbar', { name: 'Envoi vers le Cloud' }).isVisible(), true);
        } finally { depotEnCours.resolve(); attenteDepot = null; }
        await feuilleEnvoi.getByText('Fichier ajouté au Cloud.', { exact: true }).waitFor();
        await vueCloud.getByText('Bobine fictive.gcode', { exact: true }).first().waitFor();
        assert.equal(await nomChoisi.textContent(), 'Aucun fichier');
        assert.equal(ecritures.length, ordresAvantEnvoi);
        await fermerEnvoi();
        const apercuCloud = vueCloud.getByRole('button', { name: 'Aperçu de <Plateau>.gcode' });
        const ecrituresAvantConsultation = ecritures.length;
        await activer(apercuCloud);
        const feuilleApercu = page.getByRole('dialog', { name: 'Aperçu du fichier Cloud' });
        const pngFichier = feuilleApercu.getByRole('img', { name: 'Aperçu de <Plateau>.gcode' });
        await pngFichier.waitFor();
        assert.equal(await pngFichier.evaluate(n => n.naturalWidth), 1);
        assert.equal(await feuilleApercu.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        if (captures) await page.screenshot({ path: join(captures, `apercu-fichier-cloud-${process.env.MOTEUR}-${width}-${theme}.png`) });
        await page.keyboard.press('Escape');
        await feuilleApercu.waitFor({ state: 'hidden' });
        assert.equal(await apercuCloud.evaluate(n => n === document.activeElement), true);
        const lienTelechargerCloud = vueCloud.getByRole('link', { name: 'Télécharger <Plateau>.gcode' });
        const [copieLocale] = await Promise.all([page.waitForEvent('download'), activer(lienTelechargerCloud)]);
        assert.equal(copieLocale.suggestedFilename(), 'Plateau.gcode');
        assert.deepEqual(await readFile(await copieLocale.path()), contenuCloud);
        assert.equal(ecritures.length, ecrituresAvantConsultation);
        const preparer = vueCloud.getByRole('button', { name: 'Préparer l’impression de <Plateau>.gcode' });
        const confirmationsAvant = ecritures.filter(([a]) => a === 'commandes/confirmer').length;
        await activer(preparer);
        const lancement = page.getByRole('dialog', { name: 'Lancer l’impression ?' });
        await lancement.getByText('Kobra S1 · 1', { exact: true }).waitFor();
        await lancement.getByText('<Plateau>.gcode', { exact: true }).waitFor();
        await lancement.getByText('ACE 1 · emplacement 1 · PLA', { exact: true }).waitFor();
        const lancer = lancement.getByRole('button', { name: 'Lancer l’impression', exact: true });
        assert.equal(await lancer.isDisabled(), true);
        await activer(lancement.getByRole('button', { name: 'Annuler' }));
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, confirmationsAvant);

        await activer(ouvrirEnvoi);
        const preparerApresEnvoi = formulaireEnvoi.getByRole('button', { name: 'Envoyer et préparer l’impression' });
        assert.equal(await preparerApresEnvoi.isVisible(), true);
        const annulerPreparation = feuilleEnvoi.getByRole('button', { name: 'Annuler la préparation', exact: true });
        const preparerDepose = ecritures.filter(([a]) => a === 'commandes/lancer/preparer').length;
        const choisirGcode = () => champEnvoi.setInputFiles({
          name: 'Bobine fictive.gcode', mimeType: 'application/octet-stream', buffer: contenuCloud,
        });
        // #202 : annuler la préparation n’est pas un arrêt machine. Aucun ordre ne part vers l’imprimante,
        // le dépôt déjà commencé se termine dans Racine et sa réponse tardive n’ouvre pas le lancement.
        const ecrituresAvantAnnulation = ecritures.length;
        await choisirGcode();
        const depot = Promise.withResolvers();
        attenteDepot = depot.promise;
        const reponseDepotAnnule = page.waitForResponse(r => r.url().endsWith('/fichiers-cloud/envoi'));
        try {
          await activer(preparerApresEnvoi);
          await activer(annulerPreparation);
        } finally { depot.resolve(); attenteDepot = null; }
        await reponseDepotAnnule;
        await vueCloud.getByText('Fichier ajouté au Cloud. Préparation annulée.', { exact: true }).waitFor();
        assert.equal(await nomChoisi.textContent(), 'Aucun fichier');
        assert.equal(ecritures.filter(([a]) => a === 'commandes/lancer/preparer').length, preparerDepose);
        assert.deepEqual(ecritures.slice(ecrituresAvantAnnulation), []);
        assert.equal(await lancement.isVisible(), false);

        await choisirGcode();
        const prevol = Promise.withResolvers();
        attentePrevol = prevol.promise;
        const requetePrevol = page.waitForRequest(r => r.url().endsWith('/commandes/lancer/preparer'));
        const reponsePrevol = page.waitForResponse(r => r.url().endsWith('/commandes/lancer/preparer'));
        try {
          await activer(preparerApresEnvoi);
          const requete = await requetePrevol;
          assert.deepEqual(requete.postDataJSON(), { reference: fichierDepose });
          await activer(annulerPreparation);
        } finally { prevol.resolve(); attentePrevol = null; }
        await reponsePrevol;
        await vueCloud.getByText('Fichier ajouté au Cloud. Préparation annulée.', { exact: true }).waitFor();
        assert.equal(await nomChoisi.textContent(), 'Aucun fichier');
        assert.equal(await lancement.isVisible(), false);
        // Seul le contrôle préalable, en lecture, a été demandé : ni confirmation, ni pause, ni arrêt.
        assert.deepEqual(ecritures.slice(ecrituresAvantAnnulation).map(([a]) => a), ['commandes/lancer/preparer']);

        await choisirGcode();
        await activer(preparerApresEnvoi);
        await lancement.getByText('Bobine fictive.gcode', { exact: true }).waitFor();
        // L'avis de manque de filament est consultatif : visible, sans bloquer la confirmation.
        await lancement.getByText(/Reste estimé insuffisant : ACE 1, emplacement 1/).waitFor();
        await activer(lancement.getByText('Le plateau est dégagé et les bobines indiquées sont prêtes.'));
        assert.equal(await lancer.isDisabled(), true);
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, confirmationsAvant);
        const confirmerSaisie = lancement.getByRole('textbox', { name: /Saisissez PLATEAU DÉGAGÉ/ });
        await confirmerSaisie.fill('PLATEAU DÉGAGÉ');
        if (captures) await page.screenshot({ path: join(captures, `transfert-lancement-${process.env.MOTEUR}-${width}-${theme}.png`) });
        await confirmerSaisie.press('Enter');
        await vueCloud.getByText('Demande de lancement reçue par Anycubic.', { exact: true }).waitFor();
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, confirmationsAvant + 1);
        await fermerEnvoi();
        const selectionnerCloud = vueCloud.getByRole('button', { name: 'Sélectionner', exact: true });
        await activer(selectionnerCloud);
        const caseBobine = vueCloud.getByRole('checkbox', { name: 'Bobine fictive.gcode', exact: true });
        const casePlateau = vueCloud.getByRole('checkbox', { name: '<Plateau>.gcode', exact: true });
        const gererSelection = vueCloud.getByRole('button', { name: 'Gérer la sélection', exact: true });
        assert.equal(await gererSelection.isDisabled(), true);
        assert.ok(await caseBobine.locator('..').evaluate(n => n.getBoundingClientRect().height >= 44));
        assert.ok((await caseBobine.boundingBox()).width < 32);
        await caseBobine.press('Space');
        await casePlateau.check();
        await vueCloud.getByText('2 sur 4 sélectionnés', { exact: true }).waitFor();
        await activer(gererSelection);
        const lotCloud = page.getByRole('dialog', { name: /les fichiers/i });
        await lotCloud.getByText('2 fichiers sélectionnés', { exact: true }).waitFor();
        await lotCloud.getByText('<Plateau>.gcode', { exact: true }).waitFor();
        assert.equal(await lotCloud.locator('option[value="renommer"]').count(), 0);
        await lotCloud.getByLabel('Action', { exact: true }).selectOption('supprimer');
        await activer(lotCloud.getByRole('button', { name: 'Continuer', exact: true }));
        const supprimerLot = lotCloud.getByRole('button', { name: 'Supprimer', exact: true });
        await supprimerLot.waitFor();
        const annulerLot = lotCloud.getByRole('button', { name: 'Annuler', exact: true });
        assert.equal(await annulerLot.evaluate(n => n === document.activeElement), true);
        assert.equal(await supprimerLot.isDisabled(), true);
        const avantLot = ecritures.filter(([a]) => a === 'fichiers-cloud/gestion/confirmer').length;
        await page.keyboard.press('Escape');
        assert.equal(await gererSelection.evaluate(n => n === document.activeElement), true);
        assert.equal(ecritures.filter(([a]) => a === 'fichiers-cloud/gestion/confirmer').length, avantLot);
        await activer(gererSelection);
        await lotCloud.getByLabel('Action', { exact: true }).selectOption('supprimer');
        await activer(lotCloud.getByRole('button', { name: 'Continuer', exact: true }));
        const saisieLot = lotCloud.getByLabel(/Saisissez SUPPRIMER/);
        await saisieLot.fill('SUPPRIMER');
        assert.equal(await lotCloud.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        if (captures) await page.screenshot({ path: join(captures, `gestion-groupee-${process.env.MOTEUR}-${width}-${theme}.png`) });
        await saisieLot.press('Enter');
        await vueCloud.getByText('Bobine fictive.gcode · Demande reçue', { exact: true }).waitFor();
        await vueCloud.getByText('<Plateau>.gcode · Résultat incertain', { exact: true }).waitFor();
        assert.equal(ecritures.filter(([a]) => a === 'fichiers-cloud/gestion/confirmer').length, avantLot + 1);
        assert.equal(await caseBobine.isVisible(), false);
        assert.equal(await vueCloud.getByRole('heading', { name: 'Fichiers Cloud' }).evaluate(n => n === document.activeElement), true);
        await activer(vueCloud.getByRole('button', { name: 'Gérer Bobine fictive.gcode', exact: true }));
        const boiteGestion = page.getByRole('dialog', { name: /le fichier/i });
        await boiteGestion.getByLabel('Action', { exact: true }).selectOption('renommer');
        await boiteGestion.getByLabel('Nouveau nom', { exact: true }).fill('Bobine renommée');
        await activer(boiteGestion.getByRole('button', { name: 'Continuer', exact: true }));
        await boiteGestion.getByText('Bobine renommée.gcode', { exact: true }).waitFor();
        await activer(boiteGestion.getByRole('button', { name: 'Renommer', exact: true }));
        await vueCloud.getByText('Bobine renommée.gcode', { exact: true }).waitFor();

        const gererDepose = vueCloud.getByRole('button', { name: 'Gérer Bobine renommée.gcode', exact: true });
        await activer(gererDepose);
        await boiteGestion.getByLabel('Action', { exact: true }).selectOption('deplacer');
        await boiteGestion.getByLabel('Dossier de destination', { exact: true }).selectOption(dossierExemple);
        await activer(boiteGestion.getByRole('button', { name: 'Continuer', exact: true }));
        await boiteGestion.getByText('Racine › Projets', { exact: true }).waitFor();
        await activer(boiteGestion.getByRole('button', { name: 'Déplacer', exact: true }));
        await vueCloud.getByText('<Plateau>.gcode', { exact: true }).waitFor();
        await gererDepose.waitFor({ state: 'hidden' });
        await vueCloud.getByLabel('Dossier', { exact: true }).selectOption(dossierExemple);
        await activer(vueCloud.getByRole('button', { name: 'Ouvrir le dossier', exact: true }));
        await activer(gererDepose);
        await boiteGestion.getByLabel('Action', { exact: true }).selectOption('supprimer');
        await activer(boiteGestion.getByRole('button', { name: 'Continuer', exact: true }));
        const supprimer = boiteGestion.getByRole('button', { name: 'Supprimer', exact: true });
        await supprimer.waitFor();
        assert.equal(await supprimer.isDisabled(), true);
        const annulerGestion = boiteGestion.getByRole('button', { name: 'Annuler', exact: true });
        assert.equal(await annulerGestion.evaluate(n => n === document.activeElement), true);
        const modificationsAvant = ecritures.filter(([a]) => a === 'fichiers-cloud/gestion/confirmer').length;
        await activer(annulerGestion);
        assert.equal(ecritures.filter(([a]) => a === 'fichiers-cloud/gestion/confirmer').length, modificationsAvant);
        await gererDepose.waitFor();
        await activer(gererDepose);
        await boiteGestion.getByLabel('Action', { exact: true }).selectOption('supprimer');
        await activer(boiteGestion.getByRole('button', { name: 'Continuer', exact: true }));
        const saisieGestion = boiteGestion.getByLabel(/Saisissez SUPPRIMER/);
        await saisieGestion.fill('SUPPRIMER');
        assert.ok((await saisieGestion.boundingBox()).height >= 44);
        assert.equal(await boiteGestion.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        if (captures) await page.screenshot({ path: join(captures, `gestion-fichier-${process.env.MOTEUR}-${width}-${theme}.png`) });
        await activer(supprimer);
        await vueCloud.getByText('Ce dossier ne contient aucun fichier sur cette page.', { exact: true }).waitFor();
        await vueCloud.getByLabel('Dossier', { exact: true }).selectOption('racine');
        await activer(vueCloud.getByRole('button', { name: 'Ouvrir le dossier', exact: true }));
        await vueCloud.getByText('<Plateau>.gcode', { exact: true }).waitFor();
        const suiteCloud = vueCloud.getByRole('button', { name: 'Suivante', exact: true });
        await activer(suiteCloud);
        await vueCloud.getByText('Deuxième page.gcode', { exact: true }).waitFor();
        await activer(vueCloud.getByRole('button', { name: 'Aperçu de Deuxième page.gcode' }));
        await feuilleApercu.getByText('Aperçu indisponible pour ce fichier.').waitFor();
        await activer(feuilleApercu.getByRole('button', { name: 'Fermer' }));
        assert.equal(await vueCloud.getByRole('link', { name: 'Télécharger Deuxième page.gcode' }).count(), 0);
        await vueCloud.getByLabel('Dossier', { exact: true }).selectOption(dossierExemple);
        await activer(vueCloud.getByRole('button', { name: 'Ouvrir le dossier', exact: true }));
        await vueCloud.getByText('Ce dossier ne contient aucun fichier sur cette page.', { exact: true }).waitFor();
        const vueStockage = page.locator('#atelier3d-fichiers');
        const source = vueStockage.getByLabel('Source des fichiers', { exact: true });
        await source.selectOption('interne');
        await vueStockage.getByRole('heading', { name: 'Fichiers internes', exact: true }).waitFor();
        await vueStockage.getByText('Ce dossier ne contient aucun fichier.', { exact: true }).waitFor();
        await source.selectOption('usb');
        const ouvrirDossierUsb = vueStockage.getByRole('button', { name: 'Ouvrir le dossier Projets USB', exact: true });
        await activer(ouvrirDossierUsb);
        const filDossiers = vueStockage.getByRole('navigation', { name: 'Dossiers de l’imprimante' });
        await filDossiers.getByText('Projets USB', { exact: true }).waitFor();
        assert.equal(await filDossiers.getByText('Projets USB', { exact: true }).getAttribute('aria-current'), 'location');
        await activer(vueStockage.getByRole('button', { name: 'Aperçu de Cube USB.gcode', exact: true }));
        const apercuUsb = page.getByRole('dialog', { name: 'Aperçu du fichier', exact: true });
        await apercuUsb.getByRole('img', { name: 'Aperçu de Cube USB.gcode' }).waitFor();
        await activer(apercuUsb.getByRole('button', { name: 'Fermer' }));
        const supprimerUsb = vueStockage.getByRole('button', { name: 'Supprimer Cube USB.gcode', exact: true });
        assert.equal(await supprimerUsb.isVisible(), false);
        await activer(page.getByRole('button', { name: 'Maintenant', exact: true }));   // Échap fermerait l’app (#807)
        phaseCommande = 'au_repos';
        await activer(actualiserAtelier);
        await suivi.getByText('Au repos', { exact: true }).waitFor();
        await activer(boutonCloud);
        await activer(ouvrirDossierUsb);
        const preparerUsb = vueStockage.getByRole('button', { name: 'Préparer l’impression de Cube USB.gcode', exact: true });
        await activer(preparerUsb);
        await lancement.getByRole('listitem').getByText('Clé USB', { exact: true }).waitFor();
        await activer(lancement.getByText('Le plateau est dégagé et les bobines indiquées sont prêtes.'));
        assert.equal(await lancer.isDisabled(), true);
        await activer(lancement.getByRole('button', { name: 'Annuler' }));
        assert.equal(await preparerUsb.evaluate(n => n === document.activeElement), true);
        await activer(supprimerUsb);
        await activer(boiteGestion.getByRole('button', { name: 'Continuer', exact: true }));
        const saisieUsb = boiteGestion.getByLabel(/Saisissez SUPPRIMER/);
        await saisieUsb.waitFor();
        assert.equal(await supprimer.isDisabled(), true);
        if (captures) await page.screenshot({ path: join(captures, `stockage-usb-${process.env.MOTEUR}-${width}-${theme}.png`) });
        await saisieUsb.fill('SUPPRIMER');
        await saisieUsb.press('Enter');
        await vueStockage.getByText('Suppression confirmée par l’imprimante.', { exact: true }).waitFor();
        await vueStockage.getByText('Ce dossier ne contient aucun fichier.', { exact: true }).waitFor();
        await activer(filDossiers.getByRole('button', { name: 'Clé USB', exact: true }));
        await ouvrirDossierUsb.waitFor();
        await source.selectOption('cloud');
        const panneauFile = vueStockage.locator('details.atelier3d-file-attente');
        const resumeFile = panneauFile.locator('summary');
        const ajouterPlateau = vueStockage.getByRole('button', { name: 'Ajouter <Plateau>.gcode à la file d’attente' });
        await ajouterPlateau.waitFor();
        const lectureFile = Promise.withResolvers();
        attenteFile = lectureFile.promise;
        try {
          await activer(resumeFile);
          await panneauFile.getByText('Lecture de la file…').waitFor();
          assert.equal(await ajouterPlateau.isDisabled(), true);
        } finally { lectureFile.resolve(); attenteFile = null; }
        await panneauFile.getByText('La file d’attente est vide.').waitFor();
        assert.equal(await ajouterPlateau.isEnabled(), true);
        const avantFile = ecritures.filter(([a]) => a === 'commandes/confirmer').length;
        const modifierPendant = async (bouton, pendant, fermerAvant = false) => {
          const modification = Promise.withResolvers(), reponse = Promise.withResolvers();
          attenteModificationFile = () => { modification.resolve(); return reponse.promise; };
          try {
            if (fermerAvant) {
              const resume = await resumeFile.elementHandle();
              try {
                await bouton.evaluate((cible, resume) => { resume.click(); cible.click(); }, resume);
              } finally { await resume.dispose(); }
            } else await declencher(bouton);
            await modification.promise;
            await pendant();
          } finally { reponse.resolve(); attenteModificationFile = null; }
        };
        await modifierPendant(ajouterPlateau, async () => {
          assert.equal(await ajouterPlateau.isDisabled(), true);
        }, true);
        await panneauFile.getByText('<Plateau>.gcode', { exact: true }).waitFor();
        await activer(vueStockage.getByRole('button', { name: 'Suivante', exact: true }));
        const ajouterPageDeux = vueStockage.getByRole('button', { name: 'Ajouter Deuxième page.gcode à la file d’attente' });
        const ajoutPageDisponible = ajouterPageDeux.and(vueStockage.locator('button[aria-disabled="false"]'));
        await modifierPendant(ajouterPageDeux, async () => { await activer(resumeFile); });
        await ajoutPageDisponible.waitFor();
        assert.equal(await panneauFile.getAttribute('open'), null);
        await activer(resumeFile);
        const monter = panneauFile.getByRole('button', { name: 'Monter Deuxième page.gcode', exact: true });
        await monter.waitFor();
        await declencher(monter);
        const premierFichier = panneauFile.getByRole('listitem').first().locator('strong');
        await premierFichier.filter({ hasText: 'Deuxième page.gcode' }).waitFor();
        const descendre = panneauFile.getByRole('button', { name: 'Descendre Deuxième page.gcode' });
        if (width >= 1000) assert.equal(await descendre.evaluate(n => n === document.activeElement), true);
        await modifierPendant(descendre, async () => {
          await activer(resumeFile);
          fileAttente.reverse();
        });
        await ajoutPageDisponible.waitFor();
        await activer(resumeFile);
        await premierFichier.filter({ hasText: 'Deuxième page.gcode' }).waitFor({ timeout: 5000 });
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, avantFile);
        await activer(panneauFile.getByRole('button', { name: 'Préparer la prochaine impression', exact: true }));
        await lancement.getByText('File d’attente Cloud', { exact: true }).waitFor();
        await activer(lancement.getByText('Le plateau est dégagé et les bobines indiquées sont prêtes.'));
        assert.equal(await lancer.isDisabled(), true);
        await confirmerSaisie.fill('PLATEAU DÉGAGÉ');
        if (captures) await page.screenshot({ path: join(captures, `file-attente-${process.env.MOTEUR}-${width}-${theme}.png`) });
        await confirmerSaisie.press('Enter');
        await premierFichier.filter({ hasText: '<Plateau>.gcode' }).waitFor();
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, avantFile + 1);
        await activer(panneauFile.getByRole('button', { name: 'Retirer <Plateau>.gcode', exact: true }));
        await panneauFile.getByText('La file d’attente est vide.').waitFor();
        assert.equal(await panneauFile.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        for (const rouvrirPendantLecture of [false, true]) {
          await activer(resumeFile);
          fileAttente.splice(0, fileAttente.length, entreeFile.get(id));
          const lecturePerimee = Promise.withResolvers();
          attenteFile = lecturePerimee.promise;
          try {
            await activer(resumeFile);
            await panneauFile.getByText('Lecture de la file…').waitFor();
            await activer(resumeFile);
            fileAttente.splice(0, fileAttente.length, entreeFile.get(autreCloud));
            if (rouvrirPendantLecture) await activer(resumeFile);
          } finally { lecturePerimee.resolve(); attenteFile = null; }
          if (!rouvrirPendantLecture) {
            await ajoutPageDisponible.waitFor();
            await activer(resumeFile);
          }
          await premierFichier.filter({ hasText: 'Deuxième page.gcode' }).waitFor({ timeout: 5000 });
        }
        retraitFileEnPanne = true;
        const prochaine = panneauFile.getByRole('button', { name: 'Préparer la prochaine impression', exact: true });
        await activer(prochaine);
        await lancement.getByText('File d’attente Cloud', { exact: true }).waitFor();
        await activer(lancement.getByText('Le plateau est dégagé et les bobines indiquées sont prêtes.'));
        await confirmerSaisie.fill('PLATEAU DÉGAGÉ');
        await confirmerSaisie.press('Enter');
        await vueStockage.getByText('Demande reçue par Anycubic. Le retrait de la file a échoué.', { exact: true }).waitFor();
        await panneauFile.getByText('Envoi à vérifier', { exact: true }).waitFor();
        assert.equal(await prochaine.isDisabled(), true);
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, avantFile + 2);
        await activer(page.getByRole('button', { name: 'Maintenant', exact: true }));   // Échap fermerait l’app (#807)
        assert.equal(await page.getByRole('button', { name: 'Maintenant', exact: true }).getAttribute('aria-pressed'), 'true');
        phaseCommande = 'telechargement';
        await activer(actualiserAtelier);
        await suivi.getByText('Téléchargement du fichier', { exact: true }).waitFor();
        detailActif = 1;
        phaseCommande = 'en_cours';
        await activer(actualiserAtelier);
        const impressionActive = suivi.getByRole('region', { name: 'Impression suivie' });
        await impressionActive.getByText(fichierActif, { exact: true }).waitFor();
        await impressionActive.getByText('12 min', { exact: true }).waitFor();
        assert.equal(await impressionActive.getByText('Fin estimée', { exact: true }).locator('..')
          .locator('time').first().getAttribute('datetime'), '2026-11-30T12:15:00Z');
        const chronologie = page.locator('#atelier3d-historique-mesures').getByRole('region', { name: 'Chronologie', includeHidden: true });
        assert.deepEqual(await chronologie.getByRole('listitem', { includeHidden: true }).locator('span').allTextContents(),
          ['Préchauffage', 'Impression en cours']);
        const image = impressionActive.getByRole('img', { name: 'Aperçu du fichier d’impression' });
        await image.scrollIntoViewIfNeeded();
        await page.waitForFunction(() => document.querySelector('.atelier3d-apercu-impression')?.naturalWidth === 1);
        assert.equal(await impressionActive.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        if (captures) await page.screenshot({path: join(captures, 'impression-active-' + (process.env.MOTEUR ?? 'chromium') +
          '-' + width + '-' + theme + '.png')});
        detailActif = 2;
        phaseCommande = 'en_pause';
        await activer(actualiserAtelier);
        await impressionActive.getByText('Seconde tâche.gcode', { exact: true }).waitFor();
        assert.equal(await impressionActive.getByText(fichierActif, { exact: true }).count(), 0);
        assert.equal(await impressionActive.getByText('Fin estimée', { exact: true }).count(), 0);
        assert.deepEqual(await chronologie.getByRole('listitem', { includeHidden: true }).locator('span').allTextContents(), ['En pause']);
        await suivi.getByText('RFID · PLA Basic · AHPLBK-105', { exact: true }).waitFor();
        const surveillance = page.getByRole('region', { name: 'Chauffe à surveiller' });
        const episodeBuse = { id: 'a'.repeat(32), zone: 'buse', type: 'baisse', mesure: 186, consigne: 200,
          horodatage: recent, source: 'cloud_mqtt', duree_s: 60, suspendue: false };
        const episodePlateau = { id: 'b'.repeat(32), zone: 'plateau', type: 'lente', mesure: 48, consigne: 60,
          horodatage: recent, source: 'cloud_http', duree_s: 600, suspendue: true };
        episodesThermiques = [episodeBuse, episodePlateau];
        await activer(actualiserAtelier);
        await surveillance.getByText('Buse · Température en baisse').waitFor();
        await surveillance.getByText('Suivi interrompu. Dernier état connu.').waitFor();
        await surveillance.getByText(/186 °C mesurés.*200 °C/).waitFor();
        assert.equal(await surveillance.getByRole('listitem').count(), 2);
        assert.equal(await surveillance.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        if (captures) {
          await surveillance.scrollIntoViewIfNeeded();
          await page.screenshot({ path: join(captures, `alertes-${process.env.MOTEUR}-${width}-${theme}.png`) });
        }
        await activer(surveillance.getByRole('button', { name: 'Masquer cet épisode · Buse' }));
        assert.equal(await actualiserAtelier.evaluate(n => n === document.activeElement), true);
        await activer(actualiserAtelier);
        await page.waitForFunction(() => document.querySelector('.atelier3d-grille')?.getAttribute('aria-busy') === 'false');
        assert.equal(await surveillance.getByText('Buse · Température en baisse').count(), 0);
        await surveillance.getByText('Plateau · Chauffe lente').waitFor();
        episodesThermiques = [{ ...episodeBuse, id: 'c'.repeat(32) }];
        await activer(actualiserAtelier);
        await surveillance.getByText('Buse · Température en baisse').waitFor();
        assert.equal(await surveillance.getByRole('listitem').count(), 1);
        episodesThermiques = [];
        await activer(actualiserAtelier);
        await surveillance.waitFor({ state: 'hidden' });
        const boutonFiche = suivi.getByRole('button', { name: 'Voir la fiche PLA Basic' });
        await activer(boutonFiche);
        const catalogueFilaments = page.getByRole('dialog', { name: 'Catalogue de filaments' });
        await catalogueFilaments.getByText('Conseil de séchage · 45–50 °C pendant 6–8 h').waitFor();
        await activer(catalogueFilaments.getByRole('button', { name: 'Ajouter une fiche locale' }));
        const nomLocal = catalogueFilaments.getByLabel('Nom', { exact: true });
        assert.equal(await nomLocal.evaluate(n => n === document.activeElement), true);
        await nomLocal.fill('Bobine de test');
        await catalogueFilaments.getByLabel('Matière', { exact: true }).fill('PLA');
        await catalogueFilaments.getByLabel('Référence fabricant (facultative)').fill('FICTIF-1');
        await catalogueFilaments.getByLabel('Température en °C').fill('45');
        await catalogueFilaments.getByLabel('Durée en heures').fill('3');
        await catalogueFilaments.getByLabel('Photo (facultative)').setInputFiles({ name: 'bobine.png', mimeType: 'image/png', buffer: png });
        assert.equal(await catalogueFilaments.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        const fermerFilaments = catalogueFilaments.getByRole('button', { name: 'Fermer', exact: true });
        assert.equal(await fermerFilaments.evaluate(n => n.scrollWidth <= n.clientWidth && getComputedStyle(n).whiteSpace === 'nowrap'), true);
        if (captures) await page.screenshot({ path: join(captures, `filaments-formulaire-${process.env.MOTEUR}-${width}-${theme}.png`) });
        await activer(catalogueFilaments.getByRole('button', { name: 'Enregistrer la fiche' }));
        await catalogueFilaments.getByText('Fiche enregistrée.').waitFor();
        await catalogueFilaments.getByRole('img', { name: 'Photo de Bobine de test' }).waitFor();
        await page.waitForFunction(() => document.querySelector('.atelier3d-photo-filament')?.naturalWidth === 1);
        await activer(catalogueFilaments.getByRole('button', { name: 'Modifier la fiche' }));
        await catalogueFilaments.getByLabel('Durée en heures').fill('4');
        await activer(catalogueFilaments.getByRole('button', { name: 'Enregistrer la fiche' }));
        await catalogueFilaments.getByText('Conseil de séchage · 45 °C pendant 4 h').waitFor();
        await activer(catalogueFilaments.getByRole('button', { name: 'Supprimer la fiche' }));
        await activer(catalogueFilaments.getByRole('button', { name: 'Confirmer la suppression' }));
        await catalogueFilaments.getByText('Fiche supprimée.').waitFor();
        await page.keyboard.press('Escape');
        await catalogueFilaments.waitFor({ state: 'hidden' });
        await activer(page.getByRole('button', { name: 'Historique', exact: true })); await activer(page.getByRole('button', { name: 'Mesures', exact: true }));
        const tendances = mesures.getByRole('button', { name: 'Voir les tendances' }); await activer(tendances);
        const feuilleTendances = page.getByRole('dialog', { name: 'Tendances' });
        const tendanceImpressions = feuilleTendances.getByRole('table', { name: 'Impressions' });
        const tendanceTemperatures = feuilleTendances.getByRole('table', { name: 'Températures mesurées' });
        await tendanceImpressions.waitFor();
        assert.equal(await tendanceImpressions.getByRole('row').count(), 8);
        await tendanceImpressions.getByRole('cell', { name: '0', exact: true }).first().waitFor();
        assert.deepEqual(periodesLues, [7]);
        await tendanceImpressions.getByRole('cell', { name: '0 min (1 sur 2)' }).waitFor();
        await tendanceImpressions.getByRole('cell', { name: '—', exact: true }).first().waitFor();
        await tendanceTemperatures.getByRole('cell', { name: '20–200 °C' }).waitFor();
        const titreTendances = feuilleTendances.getByRole('heading', { name: 'Tendances' });
        assert.equal(await titreTendances.evaluate(n => n.getBoundingClientRect().height <= parseFloat(getComputedStyle(n).fontSize) * 1.5), true);
        if (captures) await page.screenshot({ path: join(captures, `tendances-7j-${process.env.MOTEUR}-${width}-${theme}.png`) });
        await feuilleTendances.getByLabel('Période').selectOption('30');
        await feuilleTendances.getByText('Historique partiel.', { exact: false }).waitFor();
        assert.equal(await tendanceTemperatures.getByRole('row').count(), 31);
        assert.deepEqual(periodesLues, [7, 30]);
        assert.equal(await feuilleTendances.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        if (captures) await page.screenshot({ path: join(captures, `tendances-${process.env.MOTEUR}-${width}-${theme}.png`) });
        await feuilleTendances.getByLabel('Période').selectOption('7');
        assert.equal(await tendanceImpressions.getByRole('row').count(), 8);
        assert.deepEqual(periodesLues, [7, 30]);
        await page.keyboard.press('Escape');
        await feuilleTendances.waitFor({ state: 'hidden' });
        assert.equal(await tendances.evaluate(n => n === document.activeElement), true);
        phaseCommande = 'au_repos'; await activer(page.getByRole('button', { name: 'Impressions', exact: true })); await activer(page.getByRole('button', { name: 'Maintenant', exact: true }));
        await activer(actualiserAtelier);
        await suivi.getByText('Au repos', { exact: true }).waitFor();
        const ouvrirHistorique = page.getByRole('button', { name: 'Historique', exact: true });
        await activer(ouvrirHistorique);
        const historique = page.getByRole('region', { name: 'Historique des impressions' });
        await historique.getByText('<Cube de calibration>', { exact: true }).waitFor();
        assert.equal(await historique.getByRole('heading').evaluate(n => n === document.activeElement), true);
        await historique.getByRole('listitem').getByText('Terminée', { exact: true }).waitFor();
        await historique.getByText(/0 min/).waitFor();
        const ouvrirCube = historique.getByRole('button', { name: /Ouvrir la fiche de <Cube de calibration>/ });
        await activer(ouvrirCube);
        const detailCube = page.getByRole('dialog', { name: '<Cube de calibration>' });
        await detailCube.getByText('0 g', { exact: true }).waitFor();
        await detailCube.getByText('Durée entre début et fin', { exact: true }).waitFor();
        await detailCube.getByText('Durée estimée', { exact: true }).waitFor();
        const miniatureCube = detailCube.getByRole('img', { name: 'Aperçu du fichier d’impression' });
        await miniatureCube.scrollIntoViewIfNeeded();
        await page.waitForFunction(() => {
          const image = document.querySelector('.atelier3d-fiche-historique img');
          return image?.complete && image.naturalWidth === 1;
        });
        await miniatureCube.evaluate(image => image.decode());
        assert.equal(await detailCube.getByRole('button', { name: 'Fermer' }).evaluate(n => n === document.activeElement), true);
        const preparerReimpression = detailCube.getByRole('button', { name: 'Préparer la réimpression' });
        await activer(preparerReimpression);
        const reimprimer = page.getByRole('dialog', { name: 'Réimprimer ?', exact: true });
        await reimprimer.getByText('Cube historique.gcode', { exact: true }).waitFor();
        await reimprimer.getByText('Historique Cloud', { exact: true }).waitFor();
        await activer(reimprimer.getByText('Le plateau est dégagé et les bobines indiquées sont prêtes.'));
        assert.equal(await reimprimer.getByRole('button', { name: 'Réimprimer', exact: true }).isDisabled(), true);
        const saisiReimpression = reimprimer.getByRole('textbox', { name: /Saisissez PLATEAU DÉGAGÉ/ });
        await saisiReimpression.fill('PLATEAU DÉGAGÉ');
        if (captures) await page.screenshot({path: join(captures, `reimpression-${process.env.MOTEUR}-${width}-${theme}.png`) });
        await saisiReimpression.press('Enter');
        await detailCube.getByText('Demande de réimpression reçue par Anycubic.', { exact: true }).waitFor();
        const ouvrirOriginaux = detailCube.getByText('Originaux archivés', { exact: true });
        await activer(ouvrirOriginaux);
        await detailCube.getByText(/Aucun original archivé/).waitFor();
        await detailCube.getByLabel('Fichier original', { exact: true })
          .setInputFiles({ name: nomOriginal, mimeType: 'application/octet-stream', buffer: Buffer.from('G28') });
        await activer(detailCube.getByRole('button', { name: 'Archiver le fichier' }));
        await detailCube.getByText('Fichier archivé.', { exact: true }).waitFor();
        const lienOriginal = detailCube.getByRole('link', { name: 'Télécharger ' + nomOriginal });
        assert.ok((await lienOriginal.getAttribute('href')).endsWith('?ref=' + ficheCube + '&original=' + originalRef));
        assert.equal(await lienOriginal.getAttribute('download'), '');
        const retirerOriginal = detailCube.getByRole('button', { name: 'Retirer ' + nomOriginal });
        await activer(retirerOriginal);
        const garderOriginal = detailCube.getByRole('button', { name: 'Annuler', exact: true });
        assert.equal(await garderOriginal.evaluate(n => n === document.activeElement), true);
        assert.equal(await detailCube.getByRole('button', { name: 'Archiver le fichier' }).isVisible(), false);
        assert.equal(await detailCube.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        if (captures) await page.screenshot({path: join(captures, `originaux-${process.env.MOTEUR}-${width}-${theme}.png`) });
        await activer(garderOriginal);
        assert.equal(await retirerOriginal.evaluate(n => n === document.activeElement), true);
        assert.equal(originaux.length, 1);
        await activer(retirerOriginal);
        await activer(detailCube.getByRole('button', { name: 'Retirer de l’archive' }));
        await detailCube.getByText('Original retiré.', { exact: true }).waitFor();
        assert.equal(originaux.length, 0);
        assert.equal(await ouvrirOriginaux.evaluate(n => n === document.activeElement), true);
        assert.equal(await ouvrirOriginaux.evaluate(n => n.getBoundingClientRect().height >= 44), true);
        if (captures) await page.screenshot({path: join(captures, 'fiche-' + (process.env.MOTEUR ?? 'chromium') +
          '-' + width + '-' + theme + '.png')});
        await page.keyboard.press('Escape');
        await detailCube.waitFor({ state: 'hidden' });
        assert.equal(await ouvrirCube.evaluate(n => n === document.activeElement), true);
        await activer(historique.getByRole('button', { name: /Ouvrir la fiche de Pièce d’essai/ }));
        const detailArret = page.getByRole('dialog', { name: 'Pièce d’essai.gcode' });
        await detailArret.getByText('10107 · Problème de filament', { exact: true }).waitFor();
        assert.equal(await detailArret.getByText('0 g', { exact: true }).count(), 0);
        await activer(detailArret.getByRole('button', { name: 'Fermer' }));

        const termeHistorique = historique.getByLabel('Nom du fichier', { exact: true });
        const plageHistorique = historique.getByLabel('Plage de recherche', { exact: true });
        const rechercherHistorique = historique.getByRole('button', { name: 'Rechercher', exact: true });
        assert.equal(await plageHistorique.evaluate(n => n.getBoundingClientRect().height >= 44), true);
        await termeHistorique.fill('ELEPHANT');
        await plageHistorique.selectOption('20');
        await historique.getByLabel('État', { exact: true }).selectOption('arretee');
        let avantRecherche = pagesLues.length;
        await activer(rechercherHistorique);
        await historique.getByText(/Aucune impression ne correspond.*20 dernières fiches/).waitFor();
        assert.deepEqual(pagesLues.slice(avantRecherche), [1]);
        await plageHistorique.selectOption('100');
        avantRecherche = pagesLues.length;
        await activer(rechercherHistorique);
        await historique.getByText('21 résultats · Page 1 sur 2.', { exact: true }).waitFor();
        assert.deepEqual(pagesLues.slice(avantRecherche), [1, 2, 3, 4]);
        assert.equal(await historique.getByRole('listitem').count(), 20);
        assert.equal(await historique.getByText('<Cube de calibration>', { exact: true }).count(), 0);
        await historique.getByText('Éléphant arrêté 1', { exact: true }).waitFor();
        const apresRecherche = pagesLues.length;
        await activer(historique.getByRole('button', { name: 'Suivante' }));
        await historique.getByText('Éléphant arrêté 21', { exact: true }).waitFor();
        assert.equal(await historique.getByRole('listitem').count(), 1);
        assert.equal(pagesLues.length, apresRecherche);
        await activer(historique.getByRole('button', { name: 'Précédente' }));
        await historique.getByText('21 résultats · Page 1 sur 2.', { exact: true }).waitFor();
        assert.equal(await historique.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        if (captures) await page.screenshot({ path: join(captures, `historique-${width}-${theme}.png`) });
        await activer(historique.getByRole('button', { name: 'Effacer les filtres', exact: true }));
        await historique.getByText('<Cube de calibration>', { exact: true }).waitFor();
        assert.equal(await termeHistorique.evaluate(n => n === document.activeElement), true);
        await activer(historique.getByRole('button', { name: 'Suivante' }));
        await historique.getByText('Aucune impression sur cette page.').waitFor();
        await activer(historique.getByRole('button', { name: 'Précédente' }));
        await historique.getByText('<Cube de calibration>', { exact: true }).waitFor();
        await activer(page.getByRole('button', { name: 'Maintenant', exact: true }));   // Échap fermerait l’app (#807)
        assert.equal(await page.getByRole('button', { name: 'Maintenant', exact: true }).getAttribute('aria-pressed'), 'true');
        lecteurEnPanne = true;
        await activer(page.getByRole('button', { name: 'Actualiser', exact: true }));
        await boitier(1).getByText('PLA', { exact: true }).locator('..')
          .getByText(/Dernier relevé avant interruption/).waitFor();
        lecteurEnPanne = false;
        selection = null;
        await activer(page.getByRole('button', { name: 'Actualiser', exact: true }));
        await activer(ouvrirHistorique);
        await historique.getByText('Sélectionnez une Kobra dans les Réglages pour consulter son historique.').waitFor();
        assert.equal(await historique.getByRole('form', { name: 'Recherche dans l’historique' }).count(), 0);
        await activer(page.getByRole('button', { name: 'Maintenant', exact: true }));   // Échap fermerait l’app (#807)
        const boutonParc = page.getByRole('button', { name: 'Parc', exact: true });
        await activer(boutonParc);
        const parc = page.getByRole('region', { name: 'Parc d’imprimantes' });
        const titreParc = parc.getByRole('heading', { name: 'Parc d’imprimantes' });
        assert.equal(await titreParc.evaluate(n => n === document.activeElement), true);
        const premiereKobra = parc.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Kobra S1 · 1' }) });
        const autreKobra = parc.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Kobra S1 · 2' }) });
        await premiereKobra.getByText('En ligne', { exact: true }).waitFor();
        await premiereKobra.getByText('Impression en cours', { exact: true }).waitFor();
        await autreKobra.getByText('Hors ligne', { exact: true }).waitFor();
        assert.equal(await autreKobra.getByText('Impression en cours', { exact: true }).count(), 0);
        await parc.getByRole('region', { name: 'Connexions récentes' }).getByText(/Hors ligne depuis au moins 3 min/).waitFor();
        assert.equal(await parc.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        if (captures) await page.screenshot({ path: join(captures, `parc-${process.env.MOTEUR}-${width}-${theme}.png`) });
        const nbEcrituresAvant = ecritures.length;
        await activer(page.getByRole('button', { name: 'Maintenant', exact: true }));   // Échap fermerait l’app (#807)
        assert.equal(await page.getByRole('button', { name: 'Maintenant', exact: true }).getAttribute('aria-pressed'), 'true');
        assert.equal(ecritures.length, nbEcrituresAvant);
        await activer(boutonParc);
        lecteurEnPanne = true;
        await activer(parc.getByRole('button', { name: 'Actualiser', exact: true }));
        await parc.getByText('Le catalogue Cloud est indisponible.', { exact: true }).waitFor();
        assert.equal(await autreKobra.getByRole('button').isDisabled(), true);
        lecteurEnPanne = false;
        await activer(parc.getByRole('button', { name: 'Actualiser', exact: true }));
        await autreKobra.getByText('Hors ligne', { exact: true }).waitFor();
        await activer(autreKobra.getByRole('button'));
        await parc.waitFor({ state: 'hidden' });
        await suivi.getByRole('heading', { name: 'Kobra S1 · 2', exact: true }).waitFor();
        assert.deepEqual(ecritures.slice(nbEcrituresAvant), [['imprimante', { id: 'b'.repeat(32) }]]);
        assert.deepEqual(erreurs, []);
        console.log(`${width} × ${height} ${theme} · OK`);
      } finally {
        await contexte.close();
      }
    }
  }
} finally {
  await navigateur.close();
  await app.arreterModules();
  await new Promise(ok => app.admin.close(ok));
  await rm(dossierDonnees, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
