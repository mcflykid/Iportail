import assert from 'node:assert/strict';
import { maintenant, ancien, recent, mesure, minute, id, dossierExemple, autreCloud, fichierDepose,
  contenuCloud, miniature, prochaineMiniature, ficheCube, ficheArretee, png, fichierActif, base } from './exemples-reglages.mjs';

export async function installerSimulation({ page, origine, versionWeb, theme, csrf, transfert }) {
  const simulation = {};
  simulation.commandesActives = false;
  simulation.journalCommandes = [];
  simulation.bloquerJournal = false;
  let preparerCommande;
  simulation.bobineManuelle = false;
  await page.clock.setFixedTime(new Date(maintenant));
  simulation.ecritures = [];
  simulation.erreurs = [];
  simulation.pagesLues = [];
  simulation.periodesLues = [];
  const ficheFabricant = { id: 'fab-' + 'a'.repeat(32), nom: 'PLA Basic', conseil: '45–50 °C pendant 6–8 h' };
  const idBobine = '1'.repeat(32);
  let bobineLocale;
  let compte = false;
  simulation.selection = null;
  let certificats = null;
  let tentatives = 0;
  simulation.lecteurEnPanne = false;
  transfert.depotCloud = false;
  let dossierDepot = 'racine';
  let nomDepot = 'Bobine fictive.gcode';
  let gestionCloud;
  let gestionGroupee;
  const dossierUsb = '8'.repeat(32);
  const fichierUsb = '9'.repeat(32);
  let usbSupprime = false;
  transfert.attenteDepot = null;
  simulation.fileAttente = [];
  simulation.originaux = [];
  simulation.carnet = { revision: 'c'.repeat(32), aujourdhui: '2026-12-01', cumuls: { heures: 125.25, kg: .85 }, a_faire: 1,
    buse: null, plateau: null, rappels: [{ id: 'vis-z', nom: 'Entretenir la vis de l’axe Z', unite: 'jours',
      intervalle: 90, actif: true, etat: 'a_faire', ecoule: 92, historique: [] }] };
  simulation.originalRef = 'b'.repeat(64);
  simulation.nomOriginal = 'Cube <original>.gcode';
  simulation.retraitFileEnPanne = false;
  simulation.entreeFile = new Map([[id, { reference: '6'.repeat(32), nom: '<Plateau>.gcode' }],
    [autreCloud, { reference: '7'.repeat(32), nom: 'Deuxième page.gcode' }]]);
  simulation.dateAlerte = recent;
  simulation.episodesThermiques = [];
  page.on('pageerror', err => simulation.erreurs.push(err.message));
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
          ...(transfert.depotCloud && dossier === dossierDepot && page === '1' ? [{ reference: fichierDepose, nom: nomDepot,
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
      const entrees = [...simulation.fileAttente];
      if (simulation.attenteFile) await simulation.attenteFile;
      return route.fulfill({ json: { imprimante: id, entrees } });
    }
    if (action === 'commandes/journal') return route.fulfill({ json: { actives: simulation.commandesActives, journal: simulation.journalCommandes } });
    if (['entretien', 'entretien/modifier'].includes(action)) {
      assert.deepEqual([...url.searchParams], [['imprimante', id]]);
      if (action === 'entretien') return route.fulfill({ json: simulation.carnet });
      assert.equal(requete.method(), 'POST');
      assert.equal(requete.headers()['x-csrf'], csrf);
      const demande = requete.postDataJSON();
      assert.equal(demande.revision, simulation.carnet.revision);
      if (demande.action === 'intervention' && demande.id === 'buse-nettoyage') {
        assert.deepEqual(demande, { action: 'intervention', revision: simulation.carnet.revision, id: 'buse-nettoyage',
          note: 'Notée sans cumul Cloud.', heures: 123, buse_remplacee: false });
        simulation.carnet.rappels[1].historique.push({ instant: minute, jour: '2026-12-01', heures: 123, kg: .85, note: demande.note });
      } else if (demande.action === 'intervention') {
        assert.deepEqual(demande, { action: 'intervention', revision: simulation.carnet.revision, id: 'vis-z',
          note: 'Graissage consigné pour la recette.', heures: null, buse_remplacee: false });
        simulation.carnet.rappels[0].historique.push({ instant: minute, jour: '2026-11-30', heures: 125.25, kg: .85, note: demande.note });
        Object.assign(simulation.carnet.rappels[0], { etat: 'a_jour', ecoule: 0 });
        simulation.carnet.a_faire = 0;
      } else if (demande.action === 'rappel' && demande.id === 'vis-z') {
        assert.deepEqual(demande, { action: 'rappel', revision: simulation.carnet.revision, id: 'vis-z',
          nom: 'Entretenir la vis de l’axe Z', intervalle: 75, unite: 'jours', actif: true });
        simulation.carnet.rappels[0].intervalle = demande.intervalle;
      } else if (demande.action === 'rappel') {
        assert.deepEqual(demande, { action: 'rappel', revision: simulation.carnet.revision, id: null, nom: 'Inspection fictive',
          intervalle: 15, unite: 'jours', actif: true });
        simulation.carnet.rappels.push({ id: '9'.repeat(32), nom: demande.nom, intervalle: demande.intervalle,
          unite: demande.unite, actif: demande.actif, etat: 'inconnu', ecoule: null, historique: [] });
      } else if (demande.action === 'retirer') {
        assert.equal(demande.id, '9'.repeat(32));
        simulation.carnet.rappels.pop();
      } else if (demande.action === 'buse') {
        assert.deepEqual(demande, { action: 'buse', revision: simulation.carnet.revision, materiau: 'acier_trempe',
          diametre: .4, pose: 'origine' });
        simulation.carnet.buse = { materiau: demande.materiau, diametre: demande.diametre, pose: demande.pose, heures_usage: 125.25 };
      } else {
        assert.deepEqual(demande, { action: 'plateau', revision: simulation.carnet.revision, type: 'pei_lisse', pose: '2026-12-01' });
        simulation.carnet.plateau = { type: demande.type, pose: demande.pose, heures_usage: null };
      }
      simulation.carnet.revision = (parseInt(simulation.carnet.revision[0], 16) - 1).toString(16).repeat(32);
      return route.fulfill({ json: simulation.carnet });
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
        const entrees = ref === ficheCube ? simulation.originaux : [
          { reference: simulation.originalRef, nom: 'Original arrêté.gcode', octets: 3 },
        ];
        return route.fulfill({ json: { originaux: entrees,
          octets_utilises: simulation.originaux.length * 3, quota_octets: 512 * 1024 * 1024, place_disponible: true } });
      }
      assert.equal(ref, ficheCube);
      assert.equal(requete.method(), 'POST');
      assert.ok(requete.headers()['x-csrf']);
      if (action === 'historique/originaux/depot') {
        assert.equal(requete.headers()['x-atelier-fichier'], encodeURIComponent(simulation.nomOriginal));
        // L’interception WebKit peut omettre le corps d’un File.
        if (process.env.MOTEUR !== 'webkit' || requete.postData() !== null) assert.equal(requete.postData(), 'G28');
        simulation.originaux.push({ reference: simulation.originalRef, nom: simulation.nomOriginal, octets: 3 });
        return route.fulfill({ json: { etat: 'archive' } });
      }
      assert.equal(action, 'historique/originaux/retirer');
      assert.equal(url.searchParams.get('original'), simulation.originalRef);
      assert.deepEqual(requete.postDataJSON(), {});
      simulation.originaux.pop();
      return route.fulfill({ json: { etat: 'retire' } });
    }
    if (action === 'tendances') {
      assert.equal(url.searchParams.get('imprimante'), id);
      const jours = Number(url.searchParams.get('jours'));
      assert.ok([7, 30].includes(jours));
      simulation.periodesLues.push(jours);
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
      simulation.pagesLues.push(numero);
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
    if (requete.method() === 'GET' && simulation.lecteurEnPanne) return route.fulfill({ status: 503 });
    if (requete.method() === 'GET') return route.fulfill({ json: {
      mqtt: simulation.fluxMqtt ? 'mqtt_connecte' : certificats ? 'mqtt_connexion' : 'mqtt_certificats_absents',
      connexion: { certificats: certificats ? 'charges' : 'absents', compte: compte ? 'session_obtenue' : 'absent',
        flux: simulation.fluxMqtt, dernier_rapport_mqtt: simulation.fluxMqtt === 'actif' ? recent : null },
      etat: 'disponible', profil: 'profil_disponible', compte_associe: compte, version: '0.2.23',
      commandes_actives: simulation.commandesActives, filament_ace: simulation.operationFilament,
      ...(simulation.detailActif && { apercu_impression: simulation.detailActif === 1 ? miniature : prochaineMiniature,
        chronologie_impression: (simulation.detailActif === 1 ? ['prechauffage', 'en_cours'] : ['en_pause'])
          .map(phase => mesure(phase, recent)) }),
      derniere_actualisation: recent, derniere_lecture: maintenant, relecture_s: 30,
      imprimantes: [{ id, nom: 'Kobra S1 · 1' }, { id: 'b'.repeat(32), nom: 'Kobra S1 · 2' }],
      parc: { etat: 'disponible', total: 2, imprimantes: [
        { id, nom: 'Kobra S1 · 1', etat: 'en_ligne', activite: 'impression', horodatage: recent },
        { id: 'b'.repeat(32), nom: 'Kobra S1 · 2', etat: 'hors_ligne', incident: true, horodatage: recent },
      ], evenements: [{ id: 'b'.repeat(32), type: 'hors_ligne', horodatage: recent }] },
      imprimante: simulation.selection, machine: {
        ...(simulation.fluxMqtt && { statut: { ...mesure(simulation.phaseCommande ?? { repos: 'au_repos', muet: 'en_cours', actif: 'nivellement' }[simulation.fluxMqtt], recent),
          source: simulation.fluxMqtt === 'actif' ? 'cloud_mqtt' : 'cloud_http' } }),
        buse_c: mesure(20, recent), plateau_c: mesure(19, ancien),
        ...(simulation.detailActif && { fichier_actif: mesure(simulation.detailActif === 1 ? fichierActif : 'Seconde tâche.gcode', recent),
          temps_ecoule_min: mesure(simulation.detailActif === 1 ? 12 : 0, recent),
          fin_estimee: mesure('2026-11-30T12:15:00Z', recent) }),
        ...(simulation.selection && { progression_pct: mesure(42, recent),
          temps_restant_min: mesure(0, recent),
          couche_actuelle: { ...mesure(42, recent), source: 'cloud_mqtt' },
          couches_total: mesure(100, recent), consigne_plateau_c: mesure(0, recent),
          erreur_machine: { ...mesure({ code: 10107, tache: true }, simulation.dateAlerte), source: 'cloud_mqtt' } }),
        ...(simulation.selection && {
          ventilateur_piece_pct: { ...mesure(0, recent), source: 'cloud_mqtt' },
          ventilateur_caisson_pct: { ...mesure(3, recent), source: 'cloud_mqtt' },
          vitesse_pct: { ...mesure(100, recent), source: 'projet_cloud' },
          mode_vitesse: mesure(2, recent),
          mode_vitesse_libelle: { ...mesure('Silencieux', recent), source: 'cloud_mqtt' },
        }),
        impressions_total: mesure(0, recent), impressions_minutes: mesure(125, recent), filament_kg: mesure(.85, recent) },
      alertes_thermiques: simulation.episodesThermiques,
      temperatures_recentes: simulation.selection ? [[minute - 180, 180, null, 200, null],
        [minute - 120, 190, 41, null, 0], [minute, 195, 40, 200, 0]] : [],
      ace: { boitiers: [{ numero: 1, modele: 'ACE 2 Pro', mesures: {
        temperature_c: mesure(21, recent), humidite_pct: mesure(0, ancien),
        ...(simulation.sechageAce && { sechage: mesure(simulation.sechageAce, recent) }),
        ...(simulation.relaisAce !== undefined && { relais: mesure(simulation.relaisAce, recent) }),
        ...(simulation.filamentCharge !== undefined && { emplacement_charge: mesure(simulation.filamentCharge, recent) }),
      }, emplacements: simulation.selection ? [
        { numero: 1, mesures: {
          occupation: mesure('occupe', recent),
          matiere: simulation.filamentCharge === undefined ? { ...mesure('PLA', ancien), fraicheur: 'ancienne' } : mesure('PLA', recent),
          couleurs: mesure(['#0C2D62'], recent),
          identification: mesure({ etat: 'exact', id: ficheFabricant.id, nom: ficheFabricant.nom, sku: 'AHPLBK-105' }, recent),
          quantite_pct: { ...mesure(0, recent), source: 'cloud_mqtt' },
        } },
        { numero: 2, mesures: simulation.bobineManuelle ? {
          occupation: mesure('occupe', recent), identification: mesure({ etat: 'manuel' }, recent),
          matiere: mesure('PETG', recent), couleurs: mesure(['#000000'], recent),
        } : { occupation: mesure('vide', recent) } },
      ] : [] }, ...(simulation.selection && !simulation.sechageAce ? [{ numero: 3, modele: 'ACE 2 Pro',
        mesures: { sechage: mesure('en_cours', recent) },
        emplacements: [{ numero: 1, mesures: {
          matiere: mesure('PETG', recent), quantite_non_qualifiee: mesure(true, recent),
        } }],
      }] : [])] },
    } });
    if (requete.headers()['x-csrf'] !== csrf) {
      simulation.erreurs.push('Jeton CSRF manquant ou différent');
      return route.fulfill({ status: 403, json: { ok: false } });
    }
    const corps = requete.postData() ? requete.postDataJSON() : null;
    simulation.ecritures.push([action, corps]);
    if (action === 'file-attente/modifier') {
      assert.equal(corps.imprimante, id);
      if (corps.action === 'ajouter') {
        const entree = simulation.entreeFile.get(corps.reference);
        assert.ok(entree);
        simulation.fileAttente.push(entree);
      } else {
        const place = simulation.fileAttente.findIndex(entree => entree.reference === corps.reference);
        assert.ok(place >= 0);
        if (corps.action === 'retirer') simulation.fileAttente.splice(place, 1);
        else if (corps.action === 'monter') [simulation.fileAttente[place - 1], simulation.fileAttente[place]] = [simulation.fileAttente[place], simulation.fileAttente[place - 1]];
        else if (corps.action === 'descendre') [simulation.fileAttente[place + 1], simulation.fileAttente[place]] = [simulation.fileAttente[place], simulation.fileAttente[place + 1]];
        else assert.fail('Action inattendue');
      }
      const entrees = [...simulation.fileAttente];
      if (simulation.attenteModificationFile) await simulation.attenteModificationFile();
      return route.fulfill({ json: { imprimante: id, entrees } });
    }
    if (action === 'fichiers-imprimante/supprimer/preparer') {
      assert.deepEqual(corps, { source: 'usb', reference: fichierUsb });
      return route.fulfill({ json: { jeton: 'd'.repeat(32), fichier: 'Cube USB.gcode' } });
    }
    if (action === 'fichiers-imprimante/supprimer/confirmer') {
      assert.deepEqual(corps, { jeton: 'd'.repeat(32) });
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
      assert.deepEqual(corps, { jeton: 'd'.repeat(32) });
      if (gestionGroupee) return route.fulfill({ json: { etat: 'lot', resultats: ['acceptee', 'incertaine'] } });
      if (gestionCloud === 'renommer') nomDepot = 'Bobine renommée.gcode';
      if (gestionCloud === 'deplacer') dossierDepot = dossierExemple;
      if (gestionCloud === 'supprimer') transfert.depotCloud = false;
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
      if (simulation.attentePrevol) await simulation.attentePrevol;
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
      assert.deepEqual(corps, { reference: simulation.fileAttente[0]?.reference });
      preparerCommande = 'lancer-file-attente';
      return route.fulfill({ json: { jeton: 'd'.repeat(32), imprimante: id,
        fichier: simulation.fileAttente[0].nom, bobines: ['ACE 1 · emplacement 1 · PLA'] } });
    }
    if (action === 'commandes/confirmer') {
      // #895 : seul le lancement garde un mot ; les autres commandes envoient le ticket seul.
      const saisie = { lancer: 'PLATEAU DÉGAGÉ', 'lancer-usb': 'PLATEAU DÉGAGÉ',
        reimprimer: 'PLATEAU DÉGAGÉ', 'lancer-file-attente': 'PLATEAU DÉGAGÉ' }[preparerCommande];
      assert.deepEqual(corps, { jeton: 'd'.repeat(32), ...(saisie ? { saisie } : {}) });
      if (simulation.bloquerJournal) return route.fulfill({ status: 503, json: { erreur: 'journal_indisponible' } });
      if (preparerCommande === 'lancer-file-attente') {
        if (simulation.retraitFileEnPanne) simulation.fileAttente[0] = { ...simulation.fileAttente[0], a_verifier: true };
        else simulation.fileAttente.shift();
      }
      simulation.phaseCommande = { pause: 'en_pause', reprise: 'en_cours', arreter: 'arretee',
        lancer: 'telechargement' }[preparerCommande] ?? simulation.phaseCommande;
      if (preparerCommande === 'secher') simulation.sechageAce = 'en_cours';
      if (preparerCommande === 'arreter-sechage') simulation.sechageAce = 'inactif';
      if (['charger', 'decharger'].includes(preparerCommande)) {
        simulation.operationFilament = { action: preparerCommande, emplacement: 1, phase: 'attente' };
      }
      simulation.journalCommandes.unshift({ action: preparerCommande, date: Date.parse(maintenant), resultat: 'acceptee' });
      return route.fulfill({ json: { resultat: preparerCommande === 'lancer-file-attente' && simulation.retraitFileEnPanne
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
      simulation.selection = null;
    }
    if (action === 'imprimante') simulation.selection = corps.id;
    return route.fulfill({ json: { ok: true } });
  });
  return simulation;
}
