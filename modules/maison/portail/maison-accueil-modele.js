// Résumés de l’onglet Accueil de Maison : fonctions pures, testées sans navigateur.
// Convention des données : `undefined` = pas encore lu, `null` = lecture en échec.
import { periodeCompteur } from './maison-bilan-electricite.js';

const paris = { timeZone: 'Europe/Paris' };
const jourParis = new Intl.DateTimeFormat('fr-CA', { ...paris, year: 'numeric', month: '2-digit', day: '2-digit' });
const heureParis = new Intl.DateTimeFormat('fr-FR', { ...paris, hour: '2-digit', minute: '2-digit' });
const dateCourte = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const jourSemaine = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', timeZone: 'UTC' });
const kwh = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const JOUR = 86_400_000;

const pluriel = (n, mot, motPluriel = mot + 's') => `${n} ${n > 1 ? motPluriel : mot}`;
const chargement = (vue, titre = vue) => ({ vue, titre, etat: 'Chargement…', alerte: false, detail: '' });
const echec = (vue, etat, titre = vue) => ({ vue, titre, etat, alerte: true, detail: '' });
const capsule = (vue, etat, alerte = false, detail = '') => ({ vue, titre: vue, etat, alerte, detail });
const veille = (date) => new Date(Date.parse(date + 'T12:00:00Z') - JOUR).toISOString().slice(0, 10);

function compterLampes(lampes) {
  let allumees = 0, injoignables = 0;
  for (const l of lampes) {
    if (l?.etat === 'on') allumees++;
    else if (l?.etat === 'indisponible') injoignables++;
  }
  return { allumees, injoignables, total: lampes.length };
}

function resumeLumieres(lampes) {
  if (lampes === undefined) return chargement('Lumières');
  if (!Array.isArray(lampes)) return echec('Lumières', 'Indisponibles');
  if (!lampes.length) return capsule('Lumières', 'Aucune lumière');
  const { allumees, injoignables, total } = compterLampes(lampes);
  const detail = injoignables ? pluriel(injoignables, 'injoignable') : '';
  if (!allumees && detail) return capsule('Lumières', detail, true);
  const etat = allumees ? `${pluriel(allumees, 'allumée')} sur ${total}` : 'Toutes éteintes';
  return capsule('Lumières', etat, injoignables > 0, detail);
}

function resumeEnergie(enedis, aujourdhui) {
  if (enedis === undefined) return chargement('Énergie');
  if (!enedis || enedis.alerte) return echec('Énergie', 'Relevé indisponible');
  const releves = (Array.isArray(enedis.jours) ? enedis.jours : [])
    .filter(({ date, wh } = {}) => /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(wh) && wh >= 0);
  const dernier = releves.at(-1);
  if (!dernier) return capsule('Énergie', 'Aucun relevé');
  const quand = dernier.date === aujourdhui ? 'Aujourd’hui' : dernier.date === veille(aujourdhui) ? 'Hier'
    : dateCourte.format(Date.parse(dernier.date + 'T12:00:00Z'));
  return capsule('Énergie', `${enedis.demo ? 'Démo · ' : ''}${quand} · ${kwh.format(dernier.wh / 1000)} kWh`);
}

function resumeCameras(cameras) {
  if (cameras === undefined) return chargement('Caméras');
  if (!Array.isArray(cameras)) return echec('Caméras', 'Indisponibles');
  return capsule('Caméras', cameras.length ? pluriel(cameras.length, 'caméra') : 'Aucune caméra');
}

function resumeActivite(evenements, aujourdhui) {
  if (evenements === undefined) return chargement('Activité');
  if (!Array.isArray(evenements)) return echec('Activité', 'Indisponible');
  const nombre = evenements.filter((e) => {
    const date = Date.parse(e?.quand);
    return Number.isFinite(date) && jourParis.format(date) === aujourdhui;
  }).length;
  return capsule('Activité', nombre ? `${nombre} aujourd’hui` : 'Rien aujourd’hui');
}

function resumeAppareils(appareils) {
  if (appareils === undefined) return chargement('Appareils');
  if (!Array.isArray(appareils)) return echec('Appareils', 'Indisponibles');
  if (!appareils.length) return capsule('Appareils', 'Aucun appareil');
  const allumes = appareils.filter((a) => a?.etat === 'allumee').length;
  const inconnus = appareils.filter((a) => a?.etat !== 'allumee' && a?.etat !== 'veille').length;
  if (allumes) return capsule('Appareils', `${pluriel(allumes, 'allumé')} sur ${appareils.length}`, inconnus > 0,
    inconnus ? pluriel(inconnus, 'état inconnu', 'états inconnus') : '');
  return inconnus ? capsule('Appareils', 'État inconnu', true) : capsule('Appareils', 'En veille');
}

// Cinq capsules, dans l’ordre des onglets.
export function resumeAccueil({ lampes, enedis, cameras, evenements, appareils, maintenant = Date.now() } = {}) {
  const aujourdhui = jourParis.format(maintenant);
  return [resumeLumieres(lampes), resumeEnergie(enedis, aujourdhui), resumeCameras(cameras),
    resumeActivite(evenements, aujourdhui), resumeAppareils(appareils)];
}

// Pièces déjà groupées par `grouperLumieresParPiece` : état écrit et alerte pour chaque pièce.
export function piecesAccueil(groupes = []) {
  return groupes.map(({ nom, lampes = [] }) => {
    const { allumees, injoignables, total } = compterLampes(lampes);
    let etat;
    if (allumees) etat = `${pluriel(allumees, 'allumée')} sur ${total}`;
    else if (injoignables === total) etat = 'Injoignable';
    else etat = injoignables ? `Éteinte · ${pluriel(injoignables, 'injoignable')}` : 'Éteinte';
    return { nom, etat, alerte: injoignables > 0, allumees, total };
  });
}

// Trois derniers événements à date valide, du plus récent au plus ancien, avec l’heure de Paris.
export function derniersEvenements(evenements, nombre = 3) {
  if (!Array.isArray(evenements)) return [];
  return evenements.map((e) => ({ ...e, date: Date.parse(e?.quand) }))
    .filter((e) => Number.isFinite(e.date) && typeof e.texte === 'string')
    .sort((a, b) => b.date - a.date).slice(0, nombre)
    .map((e) => ({ categorie: e.categorie, texte: e.texte, qualite: e.qualite, heure: heureParis.format(e.date) }));
}

// Sept derniers jours relevés (jusqu’à hier si aujourd’hui manque), relevés absents conservés à `null`.
export function serieAccueil(enedis, maintenant = Date.now()) {
  if (!enedis || enedis.alerte || !Array.isArray(enedis.jours) || !enedis.jours.length) return [];
  return periodeCompteur(enedis.jours, jourParis.format(maintenant), 'semaine')
    .map(({ date, wh }) => ({ date, wh, jour: jourSemaine.format(Date.parse(date + 'T12:00:00Z')) }));
}
