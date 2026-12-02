// Journal des connexions inaltérable : chaîne HMAC, ancrage glissant, rétention de 7 jours, budget et repères d’appareil.
// Données fictives uniquement (adresses de documentation).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerJournalConnexions } from '../server/prive/journal-connexions.js';

const JOUR = 86_400_000;
const contexte = (n = 1, ip = '203.0.113.7') => ({ ip, appareil: 'iPad', navigateur: 'Safari ' + n, systeme: 'iPadOS 18',
  origine: 'tunnel', pays: 'FR', ville: 'Lyon', region: '', });
function magasin() {
  let valeur;
  return { lire: () => valeur, ecrire: texte => { valeur = texte; } };
}
function preparer(t, options = {}) {
  const dossier = mkdtempSync(join(tmpdir(), 'journal-chaine-'));
  const fichier = join(dossier, 'journal.sqlite');
  const etat = { date: Date.UTC(2026, 10, 20, 12), ancre: options.ancre ?? magasin() };
  const ouvrir = () => creerJournalConnexions(fichier, { horloge: () => etat.date, ancre: etat.ancre, ...options });
  etat.journal = ouvrir();
  etat.rouvrir = () => { etat.journal.fermer(); etat.journal = ouvrir(); return etat.journal; };
  etat.sql = requete => { const db = new DatabaseSync(fichier); try { db.exec(requete); } finally { db.close(); } };
  etat.lignes = () => { const db = new DatabaseSync(fichier, { readOnly: true });
    try { return db.prepare('SELECT * FROM connexions ORDER BY id').all(); } finally { db.close(); } };
  etat.fichier = fichier;
  t.after(() => { etat.journal.fermer(); rmSync(dossier, { recursive: true, force: true }); });
  return etat;
}
// Trois événements dans trois tranches de 5 s distinctes, écrits en base.
function remplir(etat, nombre = 3) {
  for (let i = 0; i < nombre; i++) { etat.journal.noter('refus', contexte(i)); etat.date += 6000; }
  etat.journal.lire();
}
const alterations = journal => journal.lire({ type: 'alteration' }).lignes;

test('Chaîne intacte, puis ligne modifiée détectée et signalée une seule fois', t => {
  const etat = preparer(t);
  remplir(etat);
  assert.equal(etat.journal.verifier().etat, 'intact');
  assert.equal(etat.journal.lire().integrite.etat, 'intact');
  etat.journal.fermer();
  etat.sql("UPDATE connexions SET ip = '198.51.100.9' WHERE id = 2");
  const journal = etat.rouvrir();
  const verification = journal.verifier();
  assert.equal(verification.etat, 'altere');
  assert.deepEqual(verification.ruptures, [{ id: 2, nature: 'modifiee' }]);
  assert.equal(journal.lire().integrite.etat, 'altere');
  assert.equal(alterations(journal).length, 1);
  assert.match(alterations(journal)[0].entree, /modifiée/);
  etat.rouvrir();
  etat.journal.verifier();
  assert.equal(alterations(etat.journal).length, 1, 'la même rupture n’est signalée qu’une fois');
});

test('Une ligne supprimée au milieu est détectée', t => {
  const etat = preparer(t);
  remplir(etat, 4);
  etat.journal.fermer();
  etat.sql('DELETE FROM connexions WHERE id = 2');
  assert.deepEqual(etat.rouvrir().verifier().ruptures, [{ id: 3, nature: 'manquante' }]);
});

test('Des lignes réordonnées sont détectées', t => {
  const etat = preparer(t);
  remplir(etat, 3);
  etat.journal.fermer();
  etat.sql('UPDATE connexions SET id = -1 WHERE id = 1; UPDATE connexions SET id = 1 WHERE id = 2; UPDATE connexions SET id = 2 WHERE id = -1');
  const verification = etat.rouvrir().verifier();
  assert.equal(verification.etat, 'altere');
  assert.ok(verification.ruptures.length >= 1);
});

test('Les lignes les plus récentes supprimées sont détectées, même si de nouvelles lignes reprennent leurs numéros', t => {
  const etat = preparer(t);
  remplir(etat, 4);
  etat.journal.fermer();
  etat.sql('DELETE FROM connexions WHERE id >= 3');
  const journal = etat.rouvrir();
  // Le constat est consigné dès l’ouverture : la chaîne reprend ensuite, mais l’alerte reste.
  const verification = journal.verifier();
  assert.equal(verification.etat, 'altere');
  assert.match(verification.derniereAlteration.entree, /récentes supprimées \(jusqu’à la n° 4\)/);
  journal.noter('connexion', contexte(9));
  etat.date += 6000;
  assert.equal(journal.lire().integrite.etat, 'altere', 'l’alerte reste visible après la reprise de la chaîne');
  assert.equal(alterations(journal).length, 1);
});

test('Une suppression à chaud de la fin du journal est relevée avant la prochaine écriture', t => {
  const etat = preparer(t);
  remplir(etat, 3);
  etat.sql('DELETE FROM connexions WHERE id = 3');
  etat.journal.noter('connexion', contexte(8));
  etat.date += 6000;
  etat.journal.lire();
  assert.equal(alterations(etat.journal).length, 1);
});

test('Un ancrage disparu est signalé', t => {
  const etat = preparer(t);
  remplir(etat);
  etat.journal.fermer();
  etat.ancre = magasin();
  const journal = etat.rouvrir();
  const verification = journal.verifier();
  assert.equal(verification.etat, 'altere');
  assert.deepEqual(verification.ruptures, [{ id: 3, nature: 'ancrage' }]);
  journal.noter('connexion', contexte(5));
  etat.date += 6000;
  assert.deepEqual(journal.verifier().ruptures, [{ id: 3, nature: 'ancrage' }], 'les nouvelles lignes restent vérifiables');
});

test('Purge à 7 jours exactement, avec ancrage glissant', t => {
  const etat = preparer(t);
  const debut = etat.date;
  etat.journal.noter('connexion', contexte(1));
  etat.date += 180_000;
  etat.journal.noter('connexion', contexte(2));
  etat.date = debut + 7 * JOUR - 1;
  assert.equal(etat.journal.lire().lignes.length, 2, 'rien n’est retiré avant 7 jours');
  etat.date = debut + 7 * JOUR + 1;
  const vue = etat.journal.lire();
  assert.deepEqual(vue.lignes.map(l => l.navigateur), ['Safari 2']);
  assert.equal(vue.duree, 7);
  // L’affichage est exact à la milliseconde ; le fichier suit à la purge suivante (au plus une minute).
  etat.date += 60_000;
  etat.journal.lire();
  assert.equal(etat.lignes().length, 1);
  assert.equal(etat.journal.verifier().etat, 'intact');
  etat.rouvrir();
  assert.equal(etat.journal.verifier().etat, 'intact', 'la base glissante survit au redémarrage');
  etat.date += JOUR;
  etat.journal.lire();
  assert.equal(etat.lignes().length, 0);
  etat.journal.noter('refus', contexte(3));
  etat.date += 6000;
  assert.equal(etat.journal.verifier().etat, 'intact', 'la chaîne reprend après une purge complète');
});

test('La purge ne retire jamais une ligne récente, même si l’horloge a reculé', t => {
  const etat = preparer(t);
  const maintenant = etat.date;
  etat.journal.noter('connexion', contexte(1));
  etat.journal.lire();
  etat.date = maintenant - 8 * JOUR;
  etat.journal.noter('refus', contexte(2));
  etat.date = maintenant;
  const vue = etat.journal.lire();
  assert.deepEqual(vue.lignes.map(l => l.navigateur), ['Safari 1']);
  assert.equal(etat.lignes().length, 2);
  assert.equal(etat.journal.verifier().etat, 'intact');
});

test('Une purge interrompue avant la mise à jour de l’ancrage ne passe pas pour une altération', t => {
  const echecs = { restants: 0 };
  const fond = magasin();
  const ancre = { lire: fond.lire, ecrire(texte) {
    if (echecs.restants > 0 && JSON.parse(texte).base !== JSON.parse(fond.lire() ?? '{}').base) { echecs.restants--; throw new Error('coffre indisponible'); }
    fond.ecrire(texte);
  } };
  const etat = preparer(t, { ancre });
  etat.journal.noter('connexion', contexte(1));
  etat.date += 60_000;
  etat.journal.noter('connexion', contexte(2));
  etat.date += 7 * JOUR;
  echecs.restants = 1;
  etat.journal.lire();
  etat.rouvrir();
  assert.equal(etat.journal.verifier().etat, 'intact');
});

test('Un ancrage en retard est accepté quand les lignes suivantes prolongent la chaîne', t => {
  const fond = magasin();
  let bloque = false;
  const ancre = { lire: fond.lire, ecrire(texte) { if (bloque) throw new Error('coffre indisponible'); fond.ecrire(texte); } };
  const etat = preparer(t, { ancre });
  remplir(etat, 2);
  bloque = true;
  remplir(etat, 2);
  bloque = false;
  etat.rouvrir();
  assert.equal(etat.journal.verifier().etat, 'intact');
});

test('Migration : une ancienne base garde toutes ses lignes de moins de 7 jours, sans plafond de 5 000', t => {
  const dossier = mkdtempSync(join(tmpdir(), 'journal-migration-chaine-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, 'journal.sqlite');
  const maintenant = Date.UTC(2026, 10, 30, 12);
  const db = new DatabaseSync(fichier);
  db.exec(`CREATE TABLE connexions (id INTEGER PRIMARY KEY, date INTEGER NOT NULL, evenement TEXT NOT NULL, ip TEXT NOT NULL,
    appareil TEXT NOT NULL, navigateur TEXT NOT NULL, systeme TEXT NOT NULL, origine TEXT NOT NULL, pays TEXT NOT NULL,
    ville TEXT NOT NULL, region TEXT NOT NULL, compte TEXT NOT NULL, entree TEXT NOT NULL, nombre INTEGER NOT NULL,
    methode TEXT NOT NULL DEFAULT '') STRICT`);
  const ajouter = db.prepare("INSERT INTO connexions (date, evenement, ip, appareil, navigateur, systeme, origine, pays, ville, region, compte, entree, nombre) VALUES (?, 'visite', '192.0.2.4', 'Mac', 'Safari 18', 'macOS', 'direct', '', '', '', '', 'Accueil', 1)");
  db.exec('BEGIN');
  for (let i = 0; i < 12_000; i++) ajouter.run(maintenant - 10 * JOUR + i * 72_000);
  db.exec('COMMIT');
  const recentes = db.prepare('SELECT count(*) AS n FROM connexions WHERE date >= ?').get(maintenant - 7 * JOUR).n;
  db.close();
  assert.ok(recentes > 5000);
  const journal = creerJournalConnexions(fichier, { horloge: () => maintenant, ancre: magasin() });
  try {
    assert.equal(journal.lire({ type: 'visite' }).totaux.visite, recentes);
    assert.equal(journal.verifier().etat, 'intact');
    assert.equal(journal.lire({ type: 'alteration' }).lignes.length, 0, 'le scellement initial n’est pas une altération');
  } finally { journal.fermer(); }
});

test('Une rafale de visites anonymes ne chasse jamais une connexion et reste bornée par le budget horaire', t => {
  const etat = preparer(t);
  etat.journal.noter('connexion', contexte(0, '198.51.100.20'), 'Administrateur', '', 'double');
  etat.date += 6000;
  for (let i = 0; i < 7000; i++) { etat.journal.noter('visite', contexte(1000 + i, '192.0.2.' + (i % 250))); etat.date += 500; }
  const vue = etat.journal.lire();
  assert.equal(vue.totaux.visite, 7000, 'chaque visite reste comptée');
  assert.equal(vue.totaux.connexion, 1);
  assert.ok(etat.lignes().length <= 700, 'au plus 600 lignes détaillées par heure, puis une ligne par tranche de 5 min');
  assert.equal(etat.journal.lire({ type: 'connexion' }).lignes[0].ip, '198.51.100.20');
});

test('Budget épuisé : une connexion garde son contexte', t => {
  const etat = preparer(t);
  for (let i = 0; i < 700; i++) { etat.journal.noter('visite', contexte(i)); etat.date += 1000; }
  etat.journal.noter('connexion', contexte(1, '198.51.100.30'), 'Administrateur', '', 'double', 'abcdef0123456789');
  etat.date += 6000;
  const [connexion] = etat.journal.lire({ type: 'connexion' }).lignes;
  assert.equal(connexion.ip, '198.51.100.30');
  assert.equal(connexion.methode, 'double');
});

test('Le plafond de sécurité ne supprime rien : il regroupe par heure et signale la saturation', t => {
  const etat = preparer(t, { maximum: 40 });
  etat.journal.noter('connexion', contexte(0, '198.51.100.50'), 'Administrateur', '', 'double');
  etat.date += 6000;
  for (let i = 0; i < 200; i++) { etat.journal.noter('refus', contexte(i)); etat.date += 6000; }
  const vue = etat.journal.lire();
  assert.equal(vue.totaux.refus, 200, 'chaque échec reste compté');
  assert.equal(vue.totaux.connexion, 1);
  assert.equal(etat.journal.lire({ type: 'connexion' }).lignes[0].ip, '198.51.100.50');
  assert.ok(etat.lignes().length <= 45, 'au-delà du plafond, une ligne par type et par heure');
  assert.match(vue.integrite.saturation?.entree ?? '', /regroupés par heure/);
  assert.equal(etat.journal.lire({ type: 'saturation' }).lignes.length, 1, 'signalée une fois par heure');
  assert.equal(etat.journal.verifier().etat, 'intact');
});

test('Saturation : 50 000 visites et 50 000 échecs en 7 jours n’évincent aucune connexion réussie', t => {
  const etat = preparer(t);
  const debut = etat.date;
  const connexions = [];
  for (let i = 0; i < 100_000; i++) {
    if (i % 10_000 === 0) {
      const ip = '198.51.100.' + (connexions.length + 1);
      etat.journal.noter('connexion', contexte(i, ip), 'Administrateur', '', 'double');
      connexions.push(ip);
    }
    etat.journal.noter(i % 2 ? 'refus' : 'visite', contexte(i, '203.0.113.' + (i % 200)), '', '', i % 2 ? 'double' : '');
    etat.date += 5_900;           // 100 000 événements sur un peu moins de 7 jours
  }
  assert.ok(etat.date - debut < 7 * JOUR);
  const vue = etat.journal.lire({ type: 'connexion' });
  assert.deepEqual(vue.lignes.map(l => l.ip).sort(), [...connexions].sort(), 'toutes les connexions des 7 jours restent');
  const totaux = etat.journal.lire().totaux;
  assert.equal(totaux.visite, 50_000);
  assert.equal(totaux.refus, 50_000);
  assert.ok(etat.lignes().length < 120_000);
  assert.equal(etat.journal.verifier().etat, 'intact');
});

test('La lecture ne remonte pas au-delà de 7 jours et ne divulgue ni empreinte ni repère', t => {
  const etat = preparer(t);
  etat.journal.noter('connexion', contexte(1), 'Administrateur', '', 'double', 'abcdef0123456789');
  etat.date += 6000;
  const vue = etat.journal.lire({ jours: 30 });
  assert.equal(vue.duree, 7);
  assert.deepEqual(Object.keys(vue.lignes[0]).filter(c => ['precedente', 'empreinte', 'repere'].includes(c)), []);
});

test('Les nouveautés dépendent du repère de chaque appareil', t => {
  const etat = preparer(t);
  const proprietaire = etat.journal.empreinteAppareil('a'.repeat(64));
  const intrus = etat.journal.empreinteAppareil('b'.repeat(64));
  assert.match(proprietaire, /^[0-9a-f]{16}$/);
  assert.notEqual(proprietaire, intrus);
  etat.journal.noter('connexion', contexte(1), 'Administrateur', '', 'double', proprietaire);
  etat.date += 6000;
  etat.journal.noter('visite', contexte(2));
  etat.journal.noter('refus', contexte(3, '198.51.100.40'), '', '', 'double');
  etat.date += 6000;
  etat.journal.noter('connexion', contexte(4, '198.51.100.41'), 'Administrateur', '', 'double', intrus);
  etat.date += 6000;
  let vue = etat.journal.nouveautes(proprietaire);
  assert.equal(vue.appareilConnu, false);
  assert.deepEqual(vue.lignes.map(l => l.evenement), ['connexion', 'refus'], 'les visites et l’appareil courant sont exclus');
  assert.deepEqual(vue.totaux, { connexion: 1, refus: 1 });
  etat.journal.marquerVu(proprietaire, vue.dernierId);
  vue = etat.journal.nouveautes(proprietaire);
  assert.equal(vue.appareilConnu, true);
  assert.deepEqual(vue.lignes, []);
  etat.journal.marquerVu(intrus, 10_000);
  etat.journal.noter('connexion', contexte(5, '198.51.100.41'), 'Administrateur', '', 'double', intrus);
  etat.date += 6000;
  vue = etat.journal.nouveautes(proprietaire);
  assert.deepEqual(vue.lignes.map(l => l.ip), ['198.51.100.41'], 'le « vu » de l’intrus ne masque rien au propriétaire');
  assert.equal(etat.journal.nouveautes(intrus).lignes.length, 0);
  assert.equal(etat.journal.empreinteAppareil('a'.repeat(64)), proprietaire, 'repère stable');
});

test('Une altération est présentée dans les nouveautés même sans autre événement', t => {
  const etat = preparer(t);
  const proprietaire = etat.journal.empreinteAppareil('c'.repeat(64));
  remplir(etat, 2);
  etat.journal.marquerVu(proprietaire, etat.journal.nouveautes(proprietaire).dernierId);
  etat.journal.fermer();
  etat.sql("UPDATE connexions SET ville = 'Brest' WHERE id = 1");
  const vue = etat.rouvrir().nouveautes(proprietaire);
  assert.equal(vue.integrite.etat, 'altere');
  assert.deepEqual(vue.lignes.map(l => l.evenement), ['alteration']);
});

test('L’ancrage du journal vit dans le coffre, hors des valeurs listées, exportées ou modifiables', async () => {
  const { creerCoffre } = await import('../server/prive/coffre.js');
  const { creerPortabiliteCoffre } = await import('../server/prive/coffre-portable.js');
  const dossier = mkdtempSync(join(tmpdir(), 'journal-coffre-'));
  try {
    const coffre = creerCoffre({ dossier, env: {} });
    const nom = 'JOURNAL_CONNEXIONS_CHAINE';
    const fichier = join(dossier, 'journal.sqlite');
    const journal = creerJournalConnexions(fichier, { ancre: coffre.journalConnexions });
    journal.noter('connexion', contexte(1));
    journal.lire();
    journal.fermer();
    assert.match(coffre.journalConnexions.lire(), /"cle":"[0-9a-f]{64}"/);
    assert.equal(coffre.lire(nom), undefined);
    assert.equal(coffre.existe(nom), false);
    assert.equal(coffre.noms().includes(nom), false);
    assert.equal(coffre.nomValide(nom), false);
    assert.throws(() => coffre.ecrire(nom, '{}'));
    assert.equal(coffre.lire('AIDOT_CONTEXTE_INTERNE').lire(nom), undefined, 'les autres accès internes ne le voient pas');
    assert.throws(() => coffre.lire('AIDOT_CONTEXTE_INTERNE').ecrire(nom, '{}'), /invalide/, 'ni ne l’écrivent');
    const { archive } = await creerPortabiliteCoffre(coffre, {}, { dossier }).exporter('phrase de passe fictive assez longue');
    assert.ok(archive);
    // Le coffre relu depuis le disque retrouve l’ancrage : la chaîne reste vérifiable après redémarrage.
    const relu = creerCoffre({ dossier, env: {} });
    const rouvert = creerJournalConnexions(fichier, { ancre: relu.journalConnexions });
    try { assert.equal(rouvert.verifier().etat, 'intact'); } finally { rouvert.fermer(); }
  } finally { rmSync(dossier, { recursive: true, force: true }); }
});

test('Un import portable sur une cible avec journal ne casse pas la chaîne HMAC', async () => {
  const { creerCoffre } = await import('../server/prive/coffre.js');
  const { creerPortabiliteCoffre } = await import('../server/prive/coffre-portable.js');
  const phrase = 'phrase de passe fictive pour le journal';
  const source = mkdtempSync(join(tmpdir(), 'journal-source-'));
  const cible = mkdtempSync(join(tmpdir(), 'journal-cible-'));
  try {
    const coffreSource = creerCoffre({ dossier: source, env: {} });
    coffreSource.ecrire('RADARR_API_KEY', 'jeton-fictif-import');
    const { archive } = await creerPortabiliteCoffre(coffreSource, {}, { dossier: source }).exporter(phrase);

    const coffreCible = creerCoffre({ dossier: cible, env: {} });
    const journalCible = creerJournalConnexions(join(cible, 'journal.sqlite'), { ancre: coffreCible.journalConnexions });
    journalCible.noter('connexion', contexte(1));
    journalCible.noter('deconnexion', contexte(2));
    journalCible.lire();
    journalCible.fermer();
    const ancreAvant = coffreCible.journalConnexions.lire();
    assert.match(ancreAvant, /"cle":"[0-9a-f]{64}"/);

    const portable = creerPortabiliteCoffre(creerCoffre({ dossier: cible, env: {}, lectureStricte: true }), {}, { dossier: cible });
    const plan = await portable.apercu(archive, phrase);
    assert.equal(plan.ajouts.includes('RADARR_API_KEY'), true);
    assert.equal(plan.ajouts.includes('JOURNAL_CONNEXIONS_CHAINE'), false);
    assert.deepEqual(plan.conflits, []);
    await portable.importer(archive, phrase, plan.empreinte);

    const coffreApres = creerCoffre({ dossier: cible, env: {}, lectureStricte: true });
    assert.equal(coffreApres.lire('RADARR_API_KEY'), 'jeton-fictif-import');
    assert.equal(coffreApres.journalConnexions.lire(), ancreAvant, 'l’ancrage du journal reste intact');
    const journalApres = creerJournalConnexions(join(cible, 'journal.sqlite'), { ancre: coffreApres.journalConnexions });
    try { assert.equal(journalApres.verifier().etat, 'intact'); } finally { journalApres.fermer(); }
  } finally {
    rmSync(source, { recursive: true, force: true });
    rmSync(cible, { recursive: true, force: true });
  }
});

test('Une écriture refusée (base verrouillée par un lecteur) ne perd aucune ligne : elle est retentée au lot suivant', t => {
  const etat = preparer(t);
  remplir(etat, 1);
  for (let i = 0; i < 700; i++) etat.journal.noter('visite', contexte(1000 + i));
  // Un lecteur (comme l’outil de vérification) garde un verrou partagé : le COMMIT du serveur échoue.
  const lecteur = new DatabaseSync(etat.fichier);
  lecteur.exec('BEGIN');
  lecteur.prepare('SELECT count(*) AS n FROM connexions').get();
  try {
    etat.journal.noter('connexion', contexte(7, '198.51.100.70'), 'Administrateur', '', 'double');
    assert.throws(() => etat.journal.lire());
  } finally { lecteur.exec('COMMIT'); lecteur.close(); }
  etat.date += 6000;
  assert.equal(etat.journal.lire({ type: 'connexion' }).lignes[0]?.ip, '198.51.100.70', 'la connexion est écrite au lot suivant');
  assert.equal(etat.journal.lire().totaux.visite, 700, 'aucune visite perdue, regroupements compris');
  assert.equal(etat.journal.verifier().etat, 'intact');
});

test('La purge ne relance pas une vérification complète à chaque lot', t => {
  const etat = preparer(t);
  for (let i = 0; i < 20; i++) { etat.journal.noter('refus', contexte(i)); etat.date += 6000; }
  etat.journal.lire();
  etat.date += 7 * JOUR - 60_000;
  const ecritures = [];
  const ecrire = etat.ancre.ecrire;
  etat.ancre.ecrire = texte => { ecritures.push(texte); ecrire(texte); };
  for (let i = 0; i < 10; i++) { etat.journal.noter('refus', contexte(100 + i)); etat.date += 6000; etat.journal.lire(); }
  assert.ok(ecritures.length <= 10 + 2 * 2, `ancrage réécrit ${ecritures.length} fois pour 10 lots`);
  assert.equal(etat.journal.verifier().etat, 'intact');
});

test('Un appareil est nouveau s’il n’a pas été vu depuis 30 jours', t => {
  const etat = preparer(t);
  const repere = etat.journal.empreinteAppareil('d'.repeat(64));
  assert.equal(etat.journal.memoriserAppareil(repere), true);
  etat.date += 29 * JOUR;
  assert.equal(etat.journal.memoriserAppareil(repere), false);
  etat.date += 31 * JOUR;
  assert.equal(etat.journal.memoriserAppareil(repere), true, 'oublié après 30 jours sans visite');
  assert.equal(etat.journal.memoriserAppareil(''), true, 'sans repère : toujours nouveau');
});

test('Une rafale de tentatives d’effacement n’épuise pas le budget des échecs de connexion', t => {
  const etat = preparer(t);
  for (let i = 0; i < 500; i++) etat.journal.noter('effacement', contexte(i, '203.0.113.' + (i % 200)));
  for (let i = 0; i < 50; i++) etat.journal.noter('refus', contexte(1000 + i, '198.51.100.' + (i + 1)), '', '', 'double');
  etat.date += 6000;
  const refus = etat.journal.lire({ type: 'refus', limite: 50 });
  assert.equal(refus.lignes.length, 50, 'chaque refus garde son détail');
  assert.equal(etat.journal.lire().totaux.effacement, 500, 'chaque tentative reste comptée');
  assert.ok(etat.journal.lire({ type: 'effacement', limite: 50 }).lignes.length <= 50);
});
