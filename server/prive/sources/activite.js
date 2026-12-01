// Activité des appareils configurés, alimentée par les lecteurs natifs dans supervision.sqlite.
import { cheminsDonnees } from '../../chemins-donnees.js';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { creerLumieres, identiteLampeObservee } from './lumieres.js';
import { creerStockageTableaux, demoActivite, idHistoriqueMaisonValide } from './activite-tableaux.js';

const JOUR = 24 * 60 * 60 * 1000;
const RETENTION = 30 * JOUR;
const MAX_APPAREILS = 80;
const MAX_CHANGEMENTS = 50_000;
const SOURCES_NATIVES = new Set(['imprimante', 'appletv', 'playstation', 'xbox', 'camera']);
const CATEGORIES = {
  lumieres: { titre: 'Lumières', couleur: '#ff9f0a' },
  appareils: { titre: 'Appareils', couleur: '#0a84ff' },
};
const LIBELLES = {
  on: 'Allumé', off: 'Éteint', playing: 'En lecture', paused: 'En pause', idle: 'Au repos',
  home: 'À la maison', not_home: 'Absent', online: 'En ligne',
  offline: 'Hors ligne', unavailable: 'Indisponible', unknown: 'Inconnu', standby: 'En veille',
};
const PARIS = new Intl.DateTimeFormat('fr-CA', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const HEURE_PARIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' });
const DATE_PARIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit' });

const estEtat = (v) => typeof v === 'string' && /^[a-z0-9_ -]{1,64}$/i.test(v);
const horodatage = (v) => Number.isFinite(v) ? Math.floor(v) : null;
const propre = (v, max = 80) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
const idOpaque = (entite) => createHash('sha256').update('activite\0' + entite).digest('hex').slice(0, 24);

function configurer(env) {
  let entree;
  try { entree = JSON.parse(env.ACTIVITE_APPAREILS || '[]'); } catch { throw new Error('Configuration Activité invalide'); }
  if (!Array.isArray(entree)) throw new Error('Configuration Activité invalide');
  // Ignorer les deux anciennes sources retirées lors de la lecture des réglages persistés.
  entree = entree.filter((e) => !['kobra', 'ace'].includes(e?.source));
  if (entree.length > MAX_APPAREILS) throw new Error('Configuration Activité invalide');
  const ids = new Set();
  return entree.map((e) => {
    const categorie = typeof e?.categorie === 'string' && Object.hasOwn(CATEGORIES, e.categorie) ? e.categorie : null;
    const entite = typeof e?.entite === 'string' && /^[a-z_]{2,32}\.[a-z0-9_]{1,80}$/.test(e.entite) ? e.entite : null;
    const nom = propre(e?.nom);
    const actifs = Array.isArray(e?.actifs) ? [...new Set(e.actifs.filter(estEtat).map((x) => x.toLowerCase()))].slice(0, 12) : [];
    const source = e?.source == null ? null : typeof e.source === 'string' &&
      (SOURCES_NATIVES.has(e.source) || /^hue:[a-f0-9-]{16,64}$/.test(e.source)) ? e.source : null;
    if (!categorie || !entite || !nom || !actifs.length || (e?.source != null && source === null)) throw new Error('Configuration Activité invalide');
    const id = idOpaque(entite);
    if (ids.has(id)) throw new Error('Configuration Activité invalide');
    ids.add(id);
    return { id, entite, nom, categorie, actifs, source };
  });
}

function offsetParis(date) {
  const p = Object.fromEntries(PARIS.formatToParts(date).map(({ type, value }) => [type, value]));
  const localLuCommeUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return localLuCommeUtc - Math.floor(date.getTime() / 1000) * 1000;
}

function debutJourParis(t) {
  const d = new Date(t), p = Object.fromEntries(PARIS.formatToParts(d).map(({ type, value }) => [type, value]));
  const minuitUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day));
  let debut = minuitUtc - offsetParis(new Date(minuitUtc));
  debut = minuitUtc - offsetParis(new Date(debut));
  return debut;
}

function decalerJourParis(t, decalage) {
  const p = Object.fromEntries(PARIS.formatToParts(new Date(t)).map(({ type, value }) => [type, value]));
  return debutJourParis(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day) + decalage));
}

function trancheJour(debut) {
  const prochain = new Date(debut + 36 * 60 * 60 * 1000);
  const p = Object.fromEntries(PARIS.formatToParts(prochain).map(({ type, value }) => [type, value]));
  const suivantUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day));
  let suivant = suivantUtc - offsetParis(new Date(suivantUtc));
  suivant = suivantUtc - offsetParis(new Date(suivant));
  return suivant;
}

export function creerTranches(periode, maintenant = Date.now()) {
  if (!['jour', 'semaine'].includes(periode)) throw Object.assign(new Error('Période invalide'), { statut: 400 });
  const aujourdHui = debutJourParis(maintenant);
  const jours = periode === 'jour' ? [aujourdHui] : Array.from({ length: 7 }, (_, i) => decalerJourParis(aujourdHui, -(6 - i)));
  const tranches = [];
  for (const jour of jours) {
    const finJour = Math.min(trancheJour(jour), maintenant);
    if (periode === 'semaine') {
      if (finJour > jour) tranches.push({ debut: jour, fin: finJour, libelle: DATE_PARIS.format(jour) });
      continue;
    }
    // Itérer sur les heures écoulées conserve naturellement les jours de 23 ou 25 heures.
    for (let h = jour; h < finJour; h += 60 * 60 * 1000) {
      const fin = Math.min(h + 60 * 60 * 1000, finJour);
      tranches.push({ debut: h, fin, libelle: HEURE_PARIS.formatToParts(h).find(({ type }) => type === 'hour').value + ' h' });
    }
  }
  const debut = tranches[0]?.debut ?? aujourdHui;
  const fin = tranches.at(-1)?.fin ?? maintenant;
  return { debut, fin, tranches };
}

// Un état sans valeur connue reste inconnu ; la durée active ne démarre qu'à un changement explicite.
export function calculerDurees(changements, tranches, actifs) {
  const debut = tranches[0]?.debut ?? 0, fin = tranches.at(-1)?.fin ?? debut;
  const points = changements.filter((p) => Number.isFinite(p?.date) && p.date <= fin && estEtat(p.etat))
    .map((p) => ({ date: p.date, etat: ['unknown', 'unavailable', 'none'].includes(p.etat.toLowerCase()) ? null : p.etat.toLowerCase() }))
    .sort((a, b) => a.date - b.date);
  let etat = null, index = 0, active = 0, inconnu = 0;
  const parts = tranches.map((t) => ({ debut: t.debut, fin: t.fin, active: 0, inconnu: 0 }));
  while (index < points.length && points[index].date <= debut) etat = points[index++].etat;
  let cursor = debut;
  const ajouter = (a, b, valeur) => {
    if (b <= a) return;
    const activeEtat = valeur !== null && actifs.includes(valeur);
    const duree = activeEtat || valeur === null ? b - a : 0;
    if (activeEtat) active += duree; else if (valeur === null) inconnu += duree;
    for (const part of parts) {
      const d = Math.max(0, Math.min(b, part.fin) - Math.max(a, part.debut));
      if (activeEtat) part.active += d; else if (valeur === null) part.inconnu += d;
    }
  };
  for (; index < points.length; index++) {
    const point = points[index];
    ajouter(cursor, Math.min(point.date, fin), etat);
    cursor = Math.max(cursor, point.date);
    etat = point.etat;
  }
  ajouter(cursor, fin, etat);
  return { active, inconnu, tranches: parts };
}

function preparerStockage(fichier) {
  if (!fichier) return null;
  if (fichier !== ':memory:') closeSync(openSync(fichier, 'a', 0o600));
  const db = new DatabaseSync(fichier);
  db.exec(`CREATE TABLE IF NOT EXISTS activite_changements (
      id INTEGER PRIMARY KEY, appareil TEXT NOT NULL CHECK(length(appareil)=24),
      etat TEXT NOT NULL CHECK(length(etat)<=64), date INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS activite_changements_date ON activite_changements(date);
  `);
  const ins = db.prepare('INSERT INTO activite_changements (appareil, etat, date) VALUES (?, ?, ?)');
  const purge = db.prepare(`DELETE FROM activite_changements WHERE date < ? AND id NOT IN (
    SELECT MAX(id) FROM activite_changements GROUP BY appareil
  )`);
  const limite = db.prepare('DELETE FROM activite_changements WHERE id IN (SELECT id FROM activite_changements ORDER BY date DESC, id DESC LIMIT -1 OFFSET ?)');
  const avant = db.prepare('SELECT etat, date FROM activite_changements WHERE appareil=? AND date >= ? AND date < ? ORDER BY date DESC, id DESC LIMIT 1');
  const lire = db.prepare('SELECT etat, date FROM activite_changements WHERE appareil=? AND date >= ? AND date <= ? ORDER BY date, id');
  const dernier = db.prepare('SELECT etat, date FROM activite_changements WHERE appareil=? ORDER BY date DESC, id DESC LIMIT 1');
  return {
    enregistrer(id, etat, date) {
      purge.run(date - RETENTION);
      const precedent = dernier.get(id);
      if (precedent?.etat === etat) return false;
      if (precedent && date < precedent.date) throw Object.assign(new Error('Changement d’état périmé'), { statut: 400 });
      ins.run(id, etat, date); limite.run(MAX_CHANGEMENTS); return true;
    },
    purger(date) { purge.run(date - RETENTION); },
    historique(id, debut, fin) {
      const seuil = Math.max(debut, fin - RETENTION), precedent = avant.get(id, 0, debut);
      return [...(precedent ? [precedent] : []), ...lire.all(id, Math.max(debut, seuil), fin)].map(({ etat, date }) => ({ etat, date }));
    },
    etat(id) { return dernier.get(id) ?? null; },
    fermer() { db.close(); },
  };
}

function nomEtat(v) { return Object.hasOwn(LIBELLES, v) ? LIBELLES[v] : 'Inconnu'; }

export function creerActivite({ env = process.env, fichierSupervision, fichierAllumage, horloge = Date.now, journal = () => {} } = {}) {
  const appareils = configurer(env);
  const parId = new Map(appareils.map((a) => [a.id, a]));
  const stockage = appareils.length ? preparerStockage(fichierSupervision) : null;
  let ferme = false, dbTableaux, tableaux, historiqueAllumage;
  function ouvrirTableaux() {
    if (ferme || !fichierSupervision) return null;
    if (!tableaux) {
      if (fichierSupervision !== ':memory:') closeSync(openSync(fichierSupervision, 'a', 0o600));
      const db = new DatabaseSync(fichierSupervision);
      try { tableaux = creerStockageTableaux(db); dbTableaux = db; }
      catch (e) { db.close(); throw e; }
    }
    return tableaux;
  }
  function releverTableaux(observations, date = horloge()) {
    ouvrirTableaux()?.enregistrer(observations, date);
  }
  async function releverMaison(observations, date) {
    const natives = (observations.lampes ?? []).filter((lampe) => typeof lampe?.id === 'string');
    const hue = natives.filter((lampe) => lampe.id.startsWith('hue:'));
    const aidot = natives.filter((lampe) => lampe.id.startsWith('aidot:'));
    // Réutilise uniquement les relevés des lampes natives déjà lus.
    const lire = creerLumieres(env, hue.length ? { lampes: () => hue } : null,
      aidot.length ? { lampes: () => aidot } : null);
    if (!lire) return;
    const lampes = await lire();
    if (ferme || !lampes.length) return;
    if (!historiqueAllumage) {
      historiqueAllumage = fichierSupervision && fichierSupervision !== ':memory:'
        ? readFile(fichierAllumage ?? cheminsDonnees(dirname(fichierSupervision)).maisonAllumage, 'utf8')
          .then((fichier) => JSON.parse(fichier)).then((donnees) => donnees.version === 1 ? Object.values(donnees.lampes) : [])
          .catch(() => [])
        : Promise.resolve([]);
    }
    const historique = await historiqueAllumage;
    const releves = lampes.map((lampe) => ({ ...lampe, id: identiteLampeObservee(lampe) }));
    ouvrirTableaux()?.maison.lampes(releves, observations.dateLampes ?? date, historique);
  }
  function tableauxDisponibles() {
    return tableaux ?? (fichierSupervision && fichierSupervision !== ':memory:' && existsSync(fichierSupervision) ? ouvrirTableaux() : null);
  }

  function lireDonnees(periode, id = null) {
    if (ferme) throw Object.assign(new Error('Activité indisponible'), { statut: 503 });
    const maintenant = horodatage(horloge());
    stockage?.purger(maintenant);
    const plage = creerTranches(periode, maintenant);
    const cibles = id ? [parId.get(id)].filter(Boolean) : appareils;
    if (id && !cibles.length) throw Object.assign(new Error('Appareil inconnu'), { statut: 404 });
    const debutCompare = periode === 'jour' ? debutJourParis(plage.debut - 1) : decalerJourParis(plage.debut, -7);
    const bornes = Math.max(0, debutCompare);
    const resultat = cibles.map((a) => {
      const points = stockage?.historique(a.id, bornes, plage.fin) ?? [];
      const avant = points.findLast((p) => p.date < plage.debut);
      const debutSerie = avant ? [{ ...avant, date: plage.debut }] : [];
      const serie = [...debutSerie, ...points.filter((p) => p.date >= plage.debut)];
      const mesure = calculerDurees(serie, plage.tranches, a.actifs);
      return { appareil: a, dernier: points.at(-1), mesure, points };
    });
    return { maintenant, plage, resultat, debutCompare };
  }
  function construire(periode) {
    const donnees = lireDonnees(periode);
    const categories = Object.entries(CATEGORIES).map(([id, c]) => ({ id, nom: c.titre, couleur: c.couleur }));
    const totauxParCategorie = Object.fromEntries(Object.keys(CATEGORIES).map((c) => [c, 0]));
    const tranches = donnees.plage.tranches.map((t) => ({ debut: t.debut, fin: t.fin, libelle: t.libelle,
      lumieres: 0, appareils: 0, atelier: 0 }));
    let total = 0, allumes = 0, totalPrecedent = 0;
    const liste = donnees.resultat.map((r) => {
      total += r.mesure.active;
      totalPrecedent += calculerDurees(r.points, [{ debut: donnees.debutCompare, fin: donnees.plage.debut }], r.appareil.actifs).active;
      if (r.appareil.categorie === 'lumieres') allumes += r.mesure.active;
      totauxParCategorie[r.appareil.categorie] += r.mesure.active;
      r.mesure.tranches.forEach((t, i) => { tranches[i][r.appareil.categorie] += t.active; });
      return { id: r.appareil.id, categorie: r.appareil.categorie, nom: r.appareil.nom,
        etat: nomEtat(r.dernier?.etat), actif: r.appareil.actifs.includes(r.dernier?.etat),
        duree: r.mesure.active, inconnu: r.mesure.inconnu, dernierChangement: r.dernier?.date ?? null };
    }).sort((a, b) => b.duree - a.duree || a.nom.localeCompare(b.nom, 'fr'));
    return { periode, debut: donnees.plage.debut, fin: donnees.plage.fin, total, allumees: allumes,
      comparaison: { debut: donnees.debutCompare, total: totalPrecedent, difference: total - totalPrecedent }, categories, tranches, appareils: liste };
  }
  function lireAppareil(id, periode = 'jour') {
    const donnees = lireDonnees(periode, id);
    const r = donnees.resultat[0], etat = r.dernier?.etat;
    const debutSerie = r.points;
    const mesure = calculerDurees(debutSerie, donnees.plage.tranches, r.appareil.actifs);
    const changements = debutSerie.filter((p) => p.date >= donnees.plage.debut).slice(-50).map((p) => ({ date: p.date, etat: nomEtat(p.etat) }));
    return { id: r.appareil.id, categorie: r.appareil.categorie, nom: r.appareil.nom,
      etat: nomEtat(etat), actif: r.appareil.actifs.includes(etat), dernierChangement: r.dernier?.date ?? null,
      debut: donnees.plage.debut, fin: donnees.plage.fin, total: mesure.active, tranches: mesure.tranches,
      changements };
  }
  return {
    lire(periode = 'jour') { return construire(periode); },
    lireAppareil,
    releverTableaux,
    noterDirectMaison: (nom) => ouvrirTableaux()?.maison.camera(nom, horloge()),
    lireMaison(appareil = null) {
      if (appareil !== null && !idHistoriqueMaisonValide(appareil)) return null;
      const maison = tableauxDisponibles()?.maison, date = horloge();
      return (appareil === null ? maison?.lire(date) : maison?.lireAppareil(date, appareil)) ?? [];
    },
    lireFriseLampes: (fin) => tableauxDisponibles()?.friseLampes(fin) ?? null,
    lireTableaux: () => tableauxDisponibles()?.tableaux() ?? demoActivite(),
    lireJournal: () => tableauxDisponibles()?.journal() ?? [],
    async relever(lireSource, date = horloge()) {
      if (typeof lireSource !== 'function') throw new TypeError('Lecteur natif invalide');
      const t = horodatage(date);
      if (t === null) throw new Error('Date de relevé invalide');
      if (typeof lireSource.lireTableaux === 'function') {
        try {
          const observations = await lireSource.lireTableaux();
          releverTableaux(observations, t);
          await releverMaison(observations, t).catch(() => journal('[activite] relevé Maison indisponible'));
        } catch { try { journal('[activite] tableaux indisponibles'); } catch { /* Journal facultatif. */ } }
      }
      const parSource = new Map();
      for (const appareil of appareils) if (appareil.source) {
        if (!parSource.has(appareil.source)) parSource.set(appareil.source, []);
        parSource.get(appareil.source).push(appareil);
      }
      let changements = 0;
      const observations = await Promise.all([...parSource].map(async ([source, cibles]) => {
        let observation;
        try { observation = await lireSource(source); } catch {
          try { journal('[activite] source native indisponible'); } catch { /* Le journal ne change pas le relevé. */ }
        }
        const etatLu = typeof observation === 'string' ? observation
          : typeof observation?.etat === 'string' ? observation.etat
            : typeof observation?.etats?.[source] === 'string' ? observation.etats[source] : null;
        return { cibles, etat: estEtat(etatLu) ? etatLu.toLowerCase() : null };
      }));
      for (const { cibles, etat } of observations) {
        for (const appareil of cibles) {
          // Sans observation native, aucun état n’est inventé ; après le premier, l’échec coupe l’activité.
          const prochain = etat ?? (stockage?.etat(appareil.id) ? 'unknown' : null);
          if (prochain === null) continue;
          try { if (stockage?.enregistrer(appareil.id, prochain, t)) changements++; }
          catch { try { journal('[activite] relevé natif ignoré'); } catch { /* Le journal ne change pas le relevé. */ } }
        }
      }
      return changements;
    },
    // L'appelant natif fournit le nom de domaine (par ex. light.xxx) côté serveur ; il ne sort jamais de la source.
    enregistrerEtat(entite, etat, date = horloge()) {
      if (typeof entite !== 'string' || !/^[a-z_]{2,32}\.[a-z0-9_]{1,80}$/.test(entite)) throw Object.assign(new Error('Appareil inconnu'), { statut: 400 });
      const id = idOpaque(entite), appareil = parId.get(id), t = horodatage(date);
      if (!appareil || !estEtat(etat) || t === null) throw Object.assign(new Error('Appareil inconnu'), { statut: 400 });
      if (!stockage) throw Object.assign(new Error('Stockage d’activité indisponible'), { statut: 503 });
      stockage?.enregistrer(id, etat.toLowerCase(), t);
    },
    fermer() { if (ferme) return; ferme = true; stockage?.fermer(); dbTableaux?.close(); },
  };
}
