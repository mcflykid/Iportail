const JOUR = 86_400_000;
const ETATS = ['reussie', 'echec', 'en-cours', 'inconnu'];
const dateValide = (date, maintenant) => Number.isSafeInteger(date) && date > 0 && date <= maintenant;
const lireSucces = (db) => db.prepare("SELECT id, date FROM suivi_sauvegardes WHERE source='synology' ORDER BY id").all();
const enRetard = (date, seuilJours, maintenant) => maintenant - date >= seuilJours * JOUR;

export function preparerSuiviSauvegardesSynology(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS suivi_sauvegardes_synology (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    disponibilite TEXT NOT NULL CHECK (disponibilite IN ('non-configuree', 'disponible', 'indisponible')),
    observe INTEGER NOT NULL, taches TEXT NOT NULL CHECK (json_valid(taches))
  ) STRICT`);
}

function lireReleve(db) {
  // La route privée peut être consultée avant le premier relevé suivant une mise à jour.
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='suivi_sauvegardes_synology'").get()) return null;
  return db.prepare('SELECT disponibilite, observe, taches FROM suivi_sauvegardes_synology WHERE singleton=1').get();
}

export function lireSauvegardeSynology(db, seuilJours, maintenant) {
  const releve = lireReleve(db);
  const succes = lireSucces(db);
  const historiques = new Map(succes.map(({ id, date }) => [id, date]));
  const informations = releve ? JSON.parse(releve.taches)
    : succes.map(({ id }) => ({ id, tentative: null, etat: 'inconnu' }));
  return {
    disponibilite: releve?.disponibilite ?? 'inconnue',
    observe: releve?.observe ?? null,
    seuilJours,
    taches: informations.map((tache) => {
      const dernierSucces = historiques.get(tache.id) ?? null;
      const fraicheur = dernierSucces === null ? 'sans-historique'
        : enRetard(dernierSucces, seuilJours, maintenant) ? 'en-retard' : 'a-jour';
      return { ...tache, dernierSucces, fraicheur };
    }),
  };
}

export function releverSauvegardeSynology(db, valeurs, seuilJours, maintenant, notifier, noterSucces) {
  const sauvegarder = db.prepare('INSERT OR REPLACE INTO suivi_sauvegardes_synology VALUES (1, ?, ?, ?)');
  if (!Array.isArray(valeurs)) {
    const avant = lireReleve(db);
    const taches = avant ? JSON.parse(avant.taches) : lireSucces(db);
    // Le relevé peut perdre l’accès à la tâche. Son succès reste connu, son exécution ne l’est plus.
    const inconnues = taches.map(({ id, tentative }) => ({ id, tentative: tentative ?? null, etat: 'inconnu' }));
    sauvegarder.run(valeurs === undefined ? 'non-configuree' : 'indisponible', maintenant, JSON.stringify(inconnues));
    return;
  }

  const anciens = new Map(lireSucces(db).map(({ id, date }) => [id, date]));
  const enregistrer = db.prepare("INSERT OR REPLACE INTO suivi_sauvegardes VALUES ('synology', ?, ?, ?)");
  const retirer = db.prepare("DELETE FROM suivi_sauvegardes WHERE source='synology' AND id=?");
  const taches = [];
  let nouveauSucces = false, succesRecentConfirme = false;
  for (const { id, date, tentative, etat } of valeurs) {
    const avant = anciens.get(id);
    const dateSucces = dateValide(date, maintenant) ? date : null;
    const essai = dateValide(tentative, maintenant) ? tentative : null;
    const succes = dateSucces !== null && (avant === undefined || dateSucces > avant) ? dateSucces : avant;
    if (avant !== undefined && succes > avant) nouveauSucces = true;
    if (succes !== undefined) enregistrer.run(id, succes, maintenant);
    anciens.delete(id);
    const etatValide = ETATS.includes(etat) && (etat !== 'reussie' || (dateSucces !== null && dateSucces >= (essai ?? 0)));
    if (etatValide && etat === 'reussie' && (avant === undefined || dateSucces > avant) &&
      !enRetard(dateSucces, seuilJours, maintenant)) succesRecentConfirme = true;
    taches.push({ id, tentative: essai, etat: etatValide ? etat : 'inconnu' });
  }
  for (const id of anciens.keys()) retirer.run(id);
  sauvegarder.run('disponible', maintenant, JSON.stringify(taches));
  if (nouveauSucces) noterSucces();

  const { taches: courantes } = lireSauvegardeSynology(db, seuilJours, maintenant);
  const echec = courantes.some((tache) => tache.etat === 'echec');
  const retard = courantes.some((tache) => tache.fraicheur === 'en-retard');
  const incident = Boolean(db.prepare("SELECT 1 FROM suivi_sauvegardes_alertes WHERE source='synology'").get());
  if (!incident && (echec || retard)) {
    db.prepare("INSERT INTO suivi_sauvegardes_alertes VALUES ('synology')").run();
    notifier('sauvegarde-synology', echec ? 'echec-sauvegarde' : 'incident');
  } else if (incident && !echec && !retard) {
    db.prepare("DELETE FROM suivi_sauvegardes_alertes WHERE source='synology'").run();
    // Un relevé vide ou indéterminé réarme la prochaine alerte sans annoncer une réussite.
    if (succesRecentConfirme) notifier('sauvegarde-synology', 'retabli');
  }
}
