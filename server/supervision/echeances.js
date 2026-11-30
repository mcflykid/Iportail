import { closeSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { jourParis } from '../sources/commun.js';
import { choixNotification, creerCentreNotifications } from './centre-notifications.js';
import { ACCES_SUIVIS, EMPREINTE_DSM } from './echeances-types.js';

const JOUR = 86_400_000;
const INCIDENTS = ['refuse', 'renouvellement', 'empreinte'];
const dateValide = (date) => Number.isSafeInteger(date) && date > 0 && date < 253_402_300_800_000;
const iso = (date) => dateValide(date) ? new Date(date).toISOString() : null;

function palier(date, seuil, maintenant) {
  if (!dateValide(date)) return null;
  const restant = date - maintenant;
  return [0, 3, 10, 30].find((jours) => jours <= seuil && restant <= jours * JOUR) ?? null;
}

function presenter(id, resultat, maintenant) {
  const { nom, seuil, action } = ACCES_SUIVIS[id];
  const { date, incident, reussi } = resultat ?? {};
  const niveau = palier(date, seuil, maintenant);
  const etat = incident || niveau === 0 ? 'expire' : niveau !== null ? 'bientot'
    : dateValide(date) || reussi && id !== 'playstation' ? 'ok' : 'inconnu';
  const indication = incident === 'empreinte' ? EMPREINTE_DSM
    : incident === 'refuse' && !action ? 'Accès refusé.'
    : action && etat !== 'ok' ? action : null;
  return { id, nom, etat, echeance: iso(date), action: indication ?? (reussi ? 'Aucune action.' : 'Vérification indisponible.') };
}

export function creerEcheances({ fichier, sondes, horloge = Date.now, reglages = () => ({}), journal = () => {}, noterDiscord }) {
  let enCours, minuterie;
  function avecBase(action) {
    closeSync(openSync(fichier, 'a', 0o600));
    const db = new DatabaseSync(fichier);
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS echeances_acces (
        id TEXT PRIMARY KEY, date INTEGER, incident TEXT, reussi INTEGER NOT NULL,
        date_palier INTEGER, palier INTEGER, incident_signale TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS echeances_reglages (
        cle TEXT PRIMARY KEY, valeur TEXT NOT NULL
      ) STRICT;`);
      return action(db);
    } finally { db.close(); }
  }

  const lireReglage = (db, cle) => db.prepare('SELECT valeur FROM echeances_reglages WHERE cle=?').get(cle)?.valeur;
  const regler = (db, cle, valeur) => db.prepare(`INSERT INTO echeances_reglages VALUES (?, ?)
    ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur`).run(cle, valeur);
  const idsActifs = () => Object.keys(sondes()).filter((id) => Object.hasOwn(ACCES_SUIVIS, id));

  function lireDans(db) {
    const mesures = db.prepare('SELECT * FROM echeances_acces WHERE id=?');
    const maintenant = horloge();
    return {
      acces: idsActifs().map((id) => presenter(id, mesures.get(id), maintenant)),
    };
  }

  function signaler(db, id, variante, gravite, maintenant) {
    const type = 'echeance-' + id;
    const choix = choixNotification(reglages(), type, {}, { gravite, date: maintenant });
    if (!choix.active) return false;
    const evenement = { type, variante, gravite, date: maintenant, banniere: choix.banniere };
    const entree = (choix.centre || choix.banniere || choix.pastille) && creerCentreNotifications(db).ajouter(evenement);
    const enFile = noterDiscord?.(db, evenement);
    return Boolean(entree || enFile);
  }

  function enregistrer(db, id, { date = null, incident = null, reussi = false, conserverDate = false }, maintenant) {
    const precedent = db.prepare('SELECT * FROM echeances_acces WHERE id=?').get(id);
    if (conserverDate) {
      date = precedent?.date ?? null;
      if (precedent?.incident === 'empreinte') incident = 'empreinte';
    }
    let datePalier = precedent?.date_palier ?? null, dernierPalier = precedent?.palier ?? null;
    let incidentSignale = precedent?.incident_signale ?? null;
    if (reussi && !incident) incidentSignale = null;
    if (incident && incidentSignale !== incident && signaler(db, id, incident === 'empreinte' ? incident : 'incident', 'critique', maintenant)) {
      incidentSignale = incident;
    }
    if (!incident && dateValide(date)) {
      // La durée PSN restante est arrondie par le fournisseur. Garder la même série si elle fluctue d’une minute.
      if (datePalier === null || Math.abs(datePalier - date) > (id === 'playstation' ? 60_000 : 0)) {
        datePalier = date;
        dernierPalier = null;
      }
      const niveau = palier(date, ACCES_SUIVIS[id].seuil, maintenant);
      if (niveau !== null && (dernierPalier === null || niveau < dernierPalier) &&
          signaler(db, id, 'echeance' + niveau, niveau === 0 ? 'critique' : 'avertissement', maintenant)) dernierPalier = niveau;
    }
    db.prepare(`INSERT INTO echeances_acces VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET date=excluded.date, incident=excluded.incident, reussi=excluded.reussi,
        date_palier=excluded.date_palier, palier=excluded.palier, incident_signale=excluded.incident_signale`)
      .run(id, date, incident, Number(reussi), datePalier, dernierPalier, incidentSignale);
  }

  function transaction(db, travailler) {
    db.exec('BEGIN IMMEDIATE');
    try { travailler(); db.exec('COMMIT'); }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  async function verifierSonde(id, sonder) {
    try {
      const resultat = await sonder();
      const date = dateValide(resultat?.date) ? resultat.date : null;
      return { date, incident: INCIDENTS.includes(resultat?.incident) ? resultat.incident : null,
        reussi: date !== null || resultat?.ok === true };
    } catch (e) {
      if (id === 'xbox') return { incident: 'renouvellement' };
      if ([401, 403].includes(e?.statutHttp) || id === 'freebox' && e?.sessionRefusee) return { incident: 'refuse' };
      if (id === 'playstation' && e?.statutHttp === 400) return { incident: 'renouvellement' };
      return { conserverDate: id === 'playstation' || id === 'dsm-certificat' };
    }
  }

  function verifier() {
    enCours ??= (async () => {
      const resultats = await Promise.all(Object.entries(sondes()).filter(([id]) => Object.hasOwn(ACCES_SUIVIS, id))
        .map(async ([id, sonder]) => [id, await verifierSonde(id, sonder)]));
      return avecBase((db) => {
        const maintenant = horloge();
        transaction(db, () => {
          for (const [id, resultat] of resultats) enregistrer(db, id, resultat, maintenant);
          regler(db, 'jour', jourParis(maintenant));
        });
        return lireDans(db);
      });
    })().finally(() => { enCours = null; });
    return enCours;
  }

  function verifierSiDu() {
    if (enCours) return enCours;
    return avecBase((db) => lireReglage(db, 'jour')) === jourParis(horloge()) ? Promise.resolve() : verifier();
  }

  let premier = null;
  function passage() {
    Promise.resolve().then(verifierSiDu).catch(() => journal('[echeances] Vérification indisponible.'));
  }
  return { lire: () => avecBase(lireDans), verifier, verifierSiDu,
    demarrer() {
      if (minuterie) return;
      // Premier passage différé : le démarrage du portail reste silencieux (aucune sonde de caméra ou de service dans les premières secondes).
      premier = setTimeout(passage, 90_000); premier.unref();
      minuterie = setInterval(passage, 5 * 60_000).unref();
    },
    arreter() { clearTimeout(premier); clearInterval(minuterie); minuterie = null; },
  };
}
