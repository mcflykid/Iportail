import { cheminsDonnees } from '../../chemins-donnees.js';
import { dureeDuJour, minuteCivile } from '../../../web/public/enedis-heures-modele.js';
import { CADENCES } from '../../../web/public/cadences-sources.js';
// Consommation électrique du compteur Linky, lue chez MyElectricalData (passerelle gratuite vers l'API Enedis Data-Connect),
// comme le fait Home Assistant. Demande du propriétaire, 26 novembre 2026.
// - Adresse fixe (pas de SSRF) ; le point de livraison (PDL) et le jeton viennent du coffre ou de l'environnement
//   (ENEDIS_PDL, MYELECTRICALDATA_TOKEN) et ne sont jamais renvoyés au navigateur.
// - Enedis ne publie que les données de la veille : on lit au plus toutes les 6 heures (2 appels), bien sous le quota
//   de la passerelle (50 appels par jour), et on garde le dernier relevé sur disque pour survivre à un redémarrage.
// - Variantes « /cache/ » de la passerelle : elle garde une copie chiffrée et rend la lecture plus rapide.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { lireJsonNatif } from './natif-http.js';

const BASE = 'https://www.myelectricaldata.fr';
// Nouvelle version de la passerelle (v2, identifiants client_id / client_secret, OAuth2 « client credentials ») :
// spécification publique https://www.v2.myelectricaldata.fr/api/openapi.json (lue le 26 novembre 2026).
const BASE_V2 = 'https://www.v2.myelectricaldata.fr';
const HEURE = 3_600_000;
const RAFRAICHIR = 6 * HEURE;
const REESSAI = HEURE / 2;           // après un échec, on attend avant de redemander
const DELAI = 8000;                  // la passerelle interroge parfois Enedis en direct : quelques secondes
const LIMITE = 2 * 1024 * 1024;
const JOURS = 366;
const HISTORIQUE = 1100;
const PARIS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const HEURE_RELEVE_ENEDIS = 12;
// Courbe de charge, alignée sur le client officiel MyElectricalData (dépôt MyElectricalData/myelectricaldata_new,
// apps/api/src/services/sync.py, lu le 7 décembre 2026) : semaines de 7 jours au plus, de la plus récente à la plus
// ancienne, toujours avec le cache de la passerelle, arrêt au premier refus. Ici, un an de profondeur et quelques
// semaines par passage seulement, pour ménager le quota horaire des courbes de la passerelle.
const SEMAINE = 7;
const PROFONDEUR_COURBE = 365;
const SEMAINES_PAR_PASSAGE = 8;
// Courbe non souscrite avant une date (ADAM-ERR0191) ou absente : on ne redemande ces semaines qu'une fois par semaine.
const REESSAI_SANS_SERVICE = 7 * 24 * HEURE;
// Format des mesures demandé à la passerelle : sans cet en-tête, elle sert l'ancien format « v5 », déclaré obsolète
// (en-tête Deprecation) depuis le 4 octobre 2026. Le contrat reste lu en v5 : sa forme 2026 est un autre document.
const FORMAT_MESURES = { 'X-MED-Format': '2026' };
function partiesParis(instant) {
  return Object.fromEntries(PARIS.formatToParts(instant).filter((p) => p.type !== 'literal').map(({ type, value }) => [type, Number(value)]));
}
function instantParis(annee, mois, jour, heure) {
  const cible = Date.UTC(annee, mois - 1, jour, heure);
  let instant = cible;
  // Corrige l'écart entre l'heure locale demandée et sa représentation UTC, quelle que soit la DST.
  for (let n = 0; n < 3; n++) {
    const p = partiesParis(instant);
    instant += cible - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  }
  return instant;
}
function releveDuJour(maintenant, decalage = 0) {
  const local = partiesParis(maintenant);
  const date = new Date(Date.UTC(local.year, local.month - 1, local.day) + decalage * CADENCES.collecteEnedis);
  return instantParis(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), HEURE_RELEVE_ENEDIS);
}
export function prochainReleveEnedis(maintenant = Date.now()) {
  const midi = releveDuJour(maintenant);
  return midi > maintenant ? midi : releveDuJour(maintenant, 1);
}
function dernierReleveEnedis(maintenant) {
  const midi = releveDuJour(maintenant);
  return midi <= maintenant ? midi : releveDuJour(maintenant, -1);
}
export function creerPlanificateurEnedis({ actualiser, initialiser = actualiser, configuree = () => true,
  horloge = Date.now, programmer = setTimeout, annuler = clearTimeout } = {}) {
  let actif = false, minuterie = null, travail = null;
  // Lance une lecture (si Enedis est configuré) puis programme le créneau suivant, même après un échec.
  function lancer(lecture) {
    travail = Promise.resolve().then(() => configuree() ? lecture() : null)
      .catch(() => {})
      .finally(() => { travail = null; programmerSuite(); });
    return travail;
  }
  function programmerSuite() {
    if (!actif) return;
    minuterie = programmer(() => {
      minuterie = null;
      lancer(actualiser);
    }, Math.max(0, prochainReleveEnedis(horloge()) - horloge()));
    minuterie?.unref?.();
  }
  return {
    demarrer() {
      if (actif) return travail ?? Promise.resolve();
      actif = true;
      return lancer(initialiser);
    },
    arreter() {
      actif = false;
      if (minuterie !== null) annuler(minuterie);
      minuterie = null;
      return travail ?? Promise.resolve();
    },
  };
}
// État de la dernière collecte de la courbe : le journal et l'interface distinguent une courbe de charge non activée
// chez Enedis (consentement à compléter) d'un refus d'accès, d'un quota atteint et d'une vraie panne.
const TEXTES_COURBE = Object.freeze({
  vide: 'courbe détaillée vide',
  'non-souscrite': 'courbe détaillée non activée : consentement « courbe de charge » absent chez Enedis (à compléter sur MyElectricalData)',
  refusee: 'courbe détaillée refusée',
  quota: 'courbe détaillée reportée : quota de la passerelle atteint',
  indisponible: 'courbe détaillée indisponible',
});
function etatCourbe(e) {
  const statut = e?.statutHttp;
  if (e?.raison === 'quota' || statut === 429) return 'quota';
  if (e?.raison === 'non-souscrite' || e?.raison === 'vide') return e.raison;
  if (e?.raison === 'consentement' || [401, 403, 404].includes(statut)) return 'refusee';
  return 'indisponible';
}
// Barèmes documentés par énergie-info : 33,70 €/MWh de février à juillet 2025, 29,98 ensuite,
// 30,85 de février à juillet 2026, puis 30,62 depuis août 2026. Janvier 2025 et les mois antérieurs ne sont pas ventilés.
const acciseMwh = (mois) => mois < '2025-02' ? null : mois < '2025-08' ? 33.70 : mois < '2026-02' ? 29.98 : mois < '2026-08' ? 30.85 : 30.62;
const tvaAbonnement = (mois) => mois < '2025-08' ? 0.055 : 0.20;
const tvaEnergie = 0.20;
const jourParis = new Intl.DateTimeFormat('fr-CA', { dateStyle: 'short', timeZone: 'Europe/Paris' });
const jourDe = (t) => jourParis.format(t);
const decaler = (jour, n) => new Date(Date.parse(jour + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const decalerAnnees = (jour, n) => {
  const [annee, mois, jourDuMois] = jour.split('-').map(Number);
  return new Date(Date.UTC(annee + n, mois - 1, jourDuMois)).toISOString().slice(0, 10);
};

// Prix saisis dans Réglages (non secrets) : « 0,2142 » ou « 0.2142 » euros. Heures creuses : « 22:00-06:00;12:30-14:30 ».
export const prixValide = (v) => typeof v === 'string' && /^\d{1,3}([.,]\d{1,5})?$/.test(v.trim());
const prix = (v) => (prixValide(String(v ?? '')) ? Number(String(v).trim().replace(',', '.')) : null);
export function plagesCreuses(texte) {
  const plages = [];
  for (const m of String(texte ?? '').matchAll(/(\d{1,2})\s*[Hh:]\s*(\d{2})\s*-\s*(\d{1,2})\s*[Hh:]\s*(\d{2})/g)) {
    const [a, b, c, d] = m.slice(1).map(Number);
    if (a < 24 && b < 60 && c <= 24 && d < 60) plages.push([a * 60 + b, c * 60 + d]);
  }
  return plages.slice(0, 6);
}
export const heuresCreusesValides = (v) => typeof v === 'string' && v.length <= 80 && plagesCreuses(v).length > 0;
const dansPlage = (minute, [debut, fin]) => (debut <= fin ? minute >= debut && minute < fin : minute >= debut || minute < fin);
// Cherche une clé dans la réponse « contrats » d'Enedis, quelle que soit sa profondeur.
function chercherValeur(objet, cle, profondeur = 0) {
  if (!objet || typeof objet !== 'object' || profondeur > 8) return undefined;
  if (Object.hasOwn(objet, cle) && ['string', 'number'].includes(typeof objet[cle])) return objet[cle];
  for (const v of Object.values(objet)) { const r = chercherValeur(v, cle, profondeur + 1); if (r !== undefined) return r; }
  return undefined;
}
function puissanceSouscrite(v) {
  if (typeof v === 'string') {
    const k = /([\d.,]+)\s*kva/i.exec(v);
    if (k) return `${String(Number(k[1].replace(',', '.'))).replace('.', ',')} kVA`;
    const n = Number(v);
    if (Number.isFinite(n)) v = n;
    else return v.trim().slice(0, 20);
  }
  return Number.isFinite(v) && v > 0 ? `${String(Number((v >= 100 ? v / 1000 : v).toFixed(2))).replace('.', ',')} kVA` : null;
}

// Répartition heures creuses / pleines par jour, d'après la courbe par demi-heure (puissance moyenne en W → Wh = W / 2).
// Chaque point est daté de la FIN de sa demi-heure.
export function repartirCourbe(courbeBrute, plages) {
  const jours = {};
  if (!plages.length) return jours;
  for (const p of lecturesCourbe(courbeBrute)) {
    const intervalleMinutes = p.intervalleMinutes ?? 30, valeur = p.valeur;
    if (intervalleMinutes > 1440) continue;
    const [h, m] = p.heure.split(':').map(Number);
    const debut = (p.finEcoulee ?? h * 60 + m) - intervalleMinutes;
    const parJour = new Map();
    for (let n = 0; n < intervalleMinutes; n++) {
      const absolu = p.finEcoulee == null ? debut + n : minuteCivile(debut + n, p.duree);
      const dateMesure = absolu < 0 ? decaler(p.jour, -1) : p.jour;
      const minute = (absolu + 1440) % 1440, d = parJour.get(dateMesure) ?? { hc: 0, hp: 0 };
      d[plages.some((p) => dansPlage(minute, p)) ? 'hc' : 'hp'] += valeur / 60;
      parJour.set(dateMesure, d);
    }
    for (const [dateMesure, r] of parJour) {
      const d = jours[dateMesure] ??= { hc: 0, hp: 0 };
      d.hc += r.hc; d.hp += r.hp;
    }
  }
  for (const d of Object.values(jours)) { d.hc = Math.round(d.hc); d.hp = Math.round(d.hp); }
  return jours;
}

// Le solde sans mesure est estimé selon la part d'heures creuses des jours complets.
// L'abonnement est compté au prorata des jours.
export function calculerCout(jours, repartition, tarif) {
  if (!tarif) return null;
  const { hc, hp, abonnement } = tarif;
  const dernier = jours.at(-1);
  if (!dernier) return null;
  const joursDansMois = (jour) => new Date(Date.UTC(Number(jour.slice(0, 4)), Number(jour.slice(5, 7)), 0)).getUTCDate();
  const couvreJour = (j, r) => r && r.hc + r.hp > 0 && r.hc + r.hp >= j.wh;
  const connus = jours.filter((j) => couvreJour(j, repartition[j.date])).map((j) => repartition[j.date]);
  const partHc = connus.length ? connus.reduce((s, r) => s + r.hc, 0) / connus.reduce((s, r) => s + r.hc + r.hp, 0) : null;
  const coutJour = (j) => {
    const r = repartition[j.date];
    const abonnementTtc = (abonnement ?? 0) / joursDansMois(j.date);
    const mesureHc = r?.hc ?? 0;
    const totalMesure = mesureHc + (r?.hp ?? 0);
    const estimee = totalMesure < j.wh;
    const whHc = estimee
      ? mesureHc + (j.wh - totalMesure) * (partHc ?? 0)
      : totalMesure > 0 ? mesureHc * j.wh / totalMesure : 0;
    const hcWh = Math.round(whHc);
    return { energieTtc: (whHc * hc + (j.wh - whHc) * hp) / 1000, abonnementTtc, estimee,
      hcWh, hpWh: j.wh - hcWh };
  };
  const duMois = jours.filter((j) => j.date.startsWith(dernier.date.slice(0, 7))).map(coutJour);
  const arrondi = (v) => Math.round(v * 100) / 100;
  const hier = coutJour(dernier), r = repartition[dernier.date];
  const groupes = new Map();
  for (const jour of jours) {
    const mois = jour.date.slice(0, 7);
    const bilan = groupes.get(mois) ?? { mois, wh: 0, hcWh: 0, hpWh: 0, energieTtc: 0, abonnementTtc: 0, estimee: false, joursConnus: 0 };
    const cout = coutJour(jour);
    bilan.wh += jour.wh;
    bilan.hcWh += cout.hcWh;
    bilan.hpWh += cout.hpWh;
    bilan.energieTtc += cout.energieTtc;
    bilan.abonnementTtc += cout.abonnementTtc;
    bilan.joursConnus++;
    bilan.estimee ||= cout.estimee;
    groupes.set(mois, bilan);
  }
  const ventilateurTaxes = (m) => {
    const rate = acciseMwh(m.mois);
    if (rate === null) return null;
    const tauxAbonnement = tvaAbonnement(m.mois);
    const accise = m.wh * rate / 1_000_000;
    const energieHt = Math.max(0, m.energieTtc / (1 + tvaEnergie) - accise);
    const abonnementHt = m.abonnementTtc / (1 + tauxAbonnement);
    const tva = (energieHt + accise) * tvaEnergie + abonnementHt * tauxAbonnement;
    const [annee, numeroMois] = m.mois.split('-').map(Number);
    const joursMois = new Date(Date.UTC(annee, numeroMois, 0)).getUTCDate();
    return { energieHt: arrondi(energieHt), accise: arrondi(accise), abonnementHt: arrondi(abonnementHt),
      tva: arrondi(tva), totalTtc: arrondi(energieHt + accise + abonnementHt + tva), estimee: true,
      joursConnus: m.joursConnus, joursMois, partiel: m.joursConnus < joursMois,
      tauxAcciseMwh: rate, tauxTvaAbonnement: tauxAbonnement, ctaIsolable: false };
  };
  const historique = [...groupes.values()].sort((a, b) => a.mois.localeCompare(b.mois)).map((m) => ({
    ...m, energieTtc: arrondi(m.energieTtc), abonnementTtc: arrondi(m.abonnementTtc),
    joursConnus: m.joursConnus, totalTtc: arrondi(m.energieTtc + m.abonnementTtc), taxes: ventilateurTaxes(m),
  }));
  return {
    hier: { euros: arrondi(hier.energieTtc + hier.abonnementTtc), estimee: hier.estimee, ...(r ? { whCreuses: Math.round(r.hc), whPleines: Math.round(r.hp) } : {}) },
    mois: { euros: arrondi(duMois.reduce((s, c) => s + c.energieTtc + c.abonnementTtc, 0)), estimee: duMois.some((c) => c.estimee),
      joursConnus: duMois.length, joursCalendaires: joursDansMois(dernier.date), partiel: duMois.length < joursDansMois(dernier.date) },
    historique,
    taxesMois: historique.find((m) => m.mois === dernier.date.slice(0, 7))?.taxes ?? null,
    partCreuses: partHc === null ? null : Math.round(partHc * 100),
  };
}

export const pdlValide = (v) => typeof v === 'string' && /^\d{14}$/.test(v.trim());
// Formats volontairement larges (26/11/2026) : la forme exacte des clés MyElectricalData n'est pas documentée et une vraie clé
// du propriétaire était refusée. On exige seulement des caractères visibles, sans espace, et une longueur raisonnable.
const VISIBLE = /^[\x21-\x7E]+$/;
export const jetonValide = (v) => typeof v === 'string' && VISIBLE.test(v.trim()) && v.trim().length >= 16 && v.trim().length <= 300;
export const clientIdValide = (v) => typeof v === 'string' && VISIBLE.test(v.trim()) && v.trim().length >= 6 && v.trim().length <= 200;
export const clientSecretValide = (v) => typeof v === 'string' && VISIBLE.test(v.trim()) && v.trim().length >= 12 && v.trim().length <= 400;

// Réponse Enedis brute : { meter_reading: { reading_type: { unit }, interval_reading: [{ value, date }] } }.
function minutesIntervalle(v) {
  if (Number.isFinite(Number(v)) && Number(v) > 0) return Number(v) >= 60 ? Number(v) / 60 : Number(v);
  const iso = /^PT(?:(\d+)H)?(?:(\d+)M)?$/.exec(String(v ?? '').toUpperCase());
  return iso ? (Number(iso[1] || 0) * 60 + Number(iso[2] || 0)) || null : null;
}
function jourReleveValide(date) {
  const jour = date.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(jour)) return false;
  const minuit = new Date(jour + 'T00:00:00Z');
  // Date peut reporter un jour impossible au mois suivant.
  return Number.isFinite(minuit.getTime()) && minuit.toISOString().slice(0, 10) === jour;
}

// Mesure au format 2026 de la passerelle (Data Connect 2026) : { grandeur: [{ unite, points: [{ v, d, p }] }] }.
function mesure2026(json) {
  const grandeurs = json?.grandeur ?? json?.data?.grandeur;
  // Sans grandeur porteuse de points, la réponse n'est pas au format 2026 : on garde la lecture v5.
  const grandeur = Array.isArray(grandeurs) ? grandeurs.find((g) => Array.isArray(g?.points)) : null;
  if (!grandeur) return null;
  return { reading_type: { unit: grandeur.unite }, interval_reading: grandeur.points
    .slice(0, 20_000).map((p) => ({ value: p?.v, date: p?.d, ...(p?.p ? { interval_length: p.p } : {}) })) };
}

export function lectures(json) {
  const m = mesure2026(json) ?? json?.usage_point?.[0]?.meter_reading ?? json?.data?.usage_point?.[0]?.meter_reading
    ?? json?.meter_reading ?? json?.data?.meter_reading ?? json;
  const uniteBrute = String(m?.reading_type?.unit ?? '').toUpperCase();
  const unite = uniteBrute === 'KVA' ? 'VA' : uniteBrute;
  const facteur = ['KWH', 'KW', 'KVA'].includes(uniteBrute) ? 1000 : 1;
  const liste = Array.isArray(m?.interval_reading) ? m.interval_reading.slice(0, 20_000) : [];
  const valeurs = liste.filter((p) => typeof p?.value === 'number' || (typeof p?.value === 'string' && p.value.trim() !== ''))
    .map(({ value, date, interval_length }) => ({ date: String(date ?? ''), valeur: Number(value) * facteur,
      unite, intervalleMinutes: minutesIntervalle(interval_length ?? m?.reading_type?.interval_length) }))
    .filter((x) => Number.isFinite(x.valeur) && x.valeur >= 0 && x.valeur < 1e9 && jourReleveValide(x.date));
  if (valeurs.every((x) => x.intervalleMinutes || x.date.length === 10)) return valeurs;
  // Sans pas annoncé, un trou entre deux lectures ne doit pas allonger la mesure précédente.
  let precedent, pas = Infinity;
  for (const { date } of valeurs) {
    const iso = date.replace(' ', 'T');
    const instant = Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(iso) ? iso : iso + 'Z');
    const ecart = (instant - precedent) / 60_000;
    if (Number.isInteger(ecart) && ecart > 0 && ecart <= 60) pas = Math.min(pas, ecart);
    precedent = instant;
  }
  return Number.isFinite(pas) ? valeurs.map((p) => p.intervalleMinutes ? p : { ...p, intervalleMinutes: pas }) : valeurs;
}

// Fin du pas en heure de Paris. À la bascule, garder l’heure affichée par le compteur
// et la borne qui termine réellement le créneau (01:30–02:00 au printemps, par exemple).
const horodatageParis = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function* lecturesCourbe(brute) {
  const heuresVues = new Set();
  for (const p of lectures(brute)) {
    const zone = /(?:Z|[+-]\d\d:?\d\d)$/i.test(p.date);
    const instant = zone ? Date.parse(p.date.replace(' ', 'T')) : null;
    if (zone && !Number.isFinite(instant)) continue;
    const civil = zone ? horodatageParis.format(instant) : p.date;
    const jour = civil.slice(0, 10), heure = civil.slice(11, 16);
    if (!/^[ T]$/.test(civil[10]) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(heure)) continue;
    const cle = jour + ' ' + heure;
    const duree = dureeDuJour(jour);
    if (duree === 23 && heure > '02:00' && heure < '03:00') continue;
    const ambigue = duree === 25 && (heure.startsWith('02:') || (!zone && heure === '03:00'));
    // À Paris, les deux passages de 02 h en octobre correspondent à 00 h puis 01 h UTC.
    const seconde = ambigue && (zone ? new Date(instant).getUTCHours() === 1 : heuresVues.has(cle));
    if (ambigue) heuresVues.add(cle);
    const [h, m] = heure.split(':').map(Number);
    const minute = h * 60 + m;
    // Minuit reste la borne finale du jour précédent. Une mesure de printemps à 03:15
    // peut commencer avant le saut et doit alors être ventilée sur 1 h et 3 h.
    const finEcoulee = duree === 24 || minute === 0 ? null
      : minute + (minute >= 180 || seconde ? (duree - 24) * 60 : 0);
    yield { ...p, jour, heure, cle, duree, seconde, ambigueSansZone: ambigue && !zone, finEcoulee };
  }
}

// Un numéro d’occurrence distingue les deux passages d’octobre à travers les relectures du cache.
export function fusionnerCourbesEnedis(historique, recente) {
  const acquis = new Map();
  for (const source of [historique, recente]) {
    const groupes = new Map();
    for (const p of lecturesCourbe(source)) {
      if (!groupes.has(p.cle)) groupes.set(p.cle, []);
      groupes.get(p.cle)[Number(p.seconde)] = p;
    }
    for (const [cle, passages] of groupes) {
      const anciens = acquis.get(cle) ?? [];
      // Une seule occurrence sans fuseau ne permet pas de corriger une paire déjà connue.
      if (anciens[1] && passages[0]?.ambigueSansZone && !passages[1]) continue;
      passages.forEach((p, i) => { anciens[i] = p; });
      acquis.set(cle, anciens);
    }
  }
  const points = [...acquis.keys()].sort().flatMap((cle) => acquis.get(cle)).slice(-20_000);
  return { meter_reading: { reading_type: { unit: 'W' }, interval_reading: points.map((p) => ({
    date: p.date, value: String(p.valeur), ...(p.intervalleMinutes ? { interval_length: 'PT' + p.intervalleMinutes + 'M' } : {}),
  })) } };
}

// Ce que voit le navigateur : des jours et des points, sans PDL ni jeton.
export function presenterEnedis({ quotidien, courbe, courbeEtat = null, maj, alerte = null, repartition = {}, tarif = null, contrat = null, puissanceMax = null }, demo = false) {
  const jours = lectures(quotidien).map(({ date, valeur }) => ({ date: date.slice(0, 10), wh: Math.round(valeur) }))
    .sort((a, b) => a.date.localeCompare(b.date)).slice(-HISTORIQUE);
  const parJour = new Map();
  for (const { jour: date, heure, finEcoulee, valeur, intervalleMinutes } of lecturesCourbe(courbe)) {
    const jour = heure === '00:00' ? decaler(date, -1) : date;
    if (!parJour.has(jour)) parJour.set(jour, []);
    parJour.get(jour).push({ heure, w: Math.round(valeur), ...(intervalleMinutes ? { intervalleMinutes } : {}),
      ...(finEcoulee !== null ? { finEcoulee } : {}) });
  }
  const dernierJour = [...parJour.keys()].sort().at(-1);
  // Les 7 derniers jours de courbe (carte de chaleur heure × jour, décision du propriétaire du 1er décembre 2026) : la courbe
  // est déjà conservée dans le relevé du volume ; ici, 7 jours au plus, 144 points au plus par jour. Le pas est partagé quand il est uniforme.
  const pasCommun = (points) => {
    const pas = new Set(points.map((p) => p.intervalleMinutes));
    return pas.size === 1 ? points[0].intervalleMinutes ?? null : null;
  };
  const semaine = [...parJour.keys()].sort().slice(-7).map((date) => {
    const points = parJour.get(date).slice(0, 144), intervalleMinutes = pasCommun(points);
    return { date, intervalleMinutes, points: intervalleMinutes ? points.map(({ intervalleMinutes: _, ...p }) => p) : points };
  });
  const repartitionPublique = Object.fromEntries(Object.entries(repartition)
    .filter(([date, valeurs]) => /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(valeurs?.hc) && Number.isFinite(valeurs?.hp))
    .sort(([a], [b]) => a.localeCompare(b)).slice(-HISTORIQUE)
    .map(([date, valeurs]) => [date, { hcWh: Math.round(valeurs.hc), hpWh: Math.round(valeurs.hp) }]));
  return { demo, maj, alerte, jours, contrat, repartition: repartitionPublique, semaine,
    courbeEtat: Object.hasOwn(TEXTES_COURBE, courbeEtat) ? courbeEtat : null,
    ...(Number.isFinite(tarif?.hc) && Number.isFinite(tarif?.hp) ? { tarifs: {
      hc: tarif.hc, hp: tarif.hp, abonnement: Number.isFinite(tarif.abonnement) ? tarif.abonnement : null,
    } } : {}),
    puissanceMax: puissanceMax && (Number.isFinite(puissanceMax.va) || Number.isFinite(puissanceMax.w)) ? puissanceMax : null,
    courbe: dernierJour ? { date: dernierJour, points: parJour.get(dernierJour),
      intervalleMinutes: pasCommun(parJour.get(dernierJour)) } : null,
    cout: calculerCout(jours, repartition, tarif) };
}

// Démonstration : une année plausible (plus en hiver), stable d'un affichage à l'autre.
export function demoEnedis(maintenant = Date.now()) {
  const hier = decaler(jourDe(maintenant), -1);
  const quotidien = { meter_reading: { reading_type: { unit: 'Wh' }, interval_reading: Array.from({ length: JOURS }, (_, i) => {
    const date = decaler(hier, i - JOURS + 1);
    const mois = Number(date.slice(5, 7));
    const hiver = Math.cos(((mois - 1) / 12) * 2 * Math.PI);
    const semaine = new Date(date + 'T12:00:00Z').getUTCDay() % 6 === 0 ? 1.15 : 1;
    return { date, value: String(Math.round((9000 + 5000 * hiver) * semaine + ((i * 7919) % 2300))) };
  }) } };
  // Sept jours de démonstration (carte de chaleur) ; le dernier est « hier ».
  const courbe = { meter_reading: { reading_type: { unit: 'W' }, interval_reading: Array.from({ length: 7 * 48 }, (_, n) => {
    const k = Math.floor(n / 48), i = n % 48, jour = decaler(hier, k - 6);
    const h = (i + 1) / 2;
    const base = 220 + (h > 6.5 && h < 9 ? 1400 : 0) + (h > 18.5 && h < 22.5 ? 1900 : 0) + (h > 12 && h < 13.5 ? 900 : 0);
    const heure = String(Math.floor(h) % 24).padStart(2, '0') + ':' + (i % 2 ? '00' : '30');
    return { date: (i === 47 ? decaler(jour, 1) : jour) + ' ' + heure + ':00', value: String(base + ((i * 131 + k * 97) % 180)) };
  }) } };
  const tarif = { hc: 0.2, hp: 0.25, abonnement: 15 };
  return presenterEnedis({ quotidien, courbe, maj: new Date(maintenant).toISOString(), tarif,
    repartition: repartirCourbe(courbe, plagesCreuses('22:00-06:00')), contrat: { puissance: '6 kVA', creuses: '22:00-06:00' } }, true);
}

// Cherche un PDL (14 chiffres) dans la liste renvoyée par GET /api/pdl, en préférant un point actif.
function tousPdl(liste) {
  const trouves = new Set();
  (function parcourir(x, profondeur = 0) {
    if (!x || typeof x !== 'object' || profondeur > 6) return;
    if (typeof x.usage_point_id === 'string' && /^\d{14}$/.test(x.usage_point_id)) trouves.add(x.usage_point_id);
    for (const v of Object.values(x)) parcourir(v, profondeur + 1);
  })(liste);
  return trouves;
}

function premierPdl(liste) {
  const trouves = [];
  (function parcourir(x, profondeur = 0) {
    if (!x || typeof x !== 'object' || profondeur > 6) return;
    if (typeof x.usage_point_id === 'string' && /^\d{14}$/.test(x.usage_point_id)) trouves.push(x);
    for (const v of Object.values(x)) parcourir(v, profondeur + 1);
  })(liste);
  return (trouves.find((x) => x.is_active !== false && x.active !== false) ?? trouves[0])?.usage_point_id ?? null;
}

// Client de la passerelle v2 : jeton d'accès demandé avec client_id / client_secret, gardé jusqu'à son expiration,
// redemandé une fois si la passerelle répond 401. Les réponses sont enveloppées : { success, data, error }.
function clientV2(clientIdSaisi, secret, appeler, horloge) {
  let acces = null, expire = 0;
  // Formes essayées : telle quelle, puis avec « cli_ » si elle n'y est pas ; la première acceptée est gardée.
  const formes = /^cli_/i.test(clientIdSaisi) ? [clientIdSaisi] : [clientIdSaisi, 'cli_' + clientIdSaisi];
  let clientId = formes[0];
  async function jeton(forcer = false) {
    if (!forcer && acces && horloge() < expire) return acces;
    for (const [i, forme] of formes.entries()) {
      clientId = forme;
      try { return await jetonPour(); }
      catch (e) { if (i === formes.length - 1 || e?.etape !== 'connexion') throw e; }
    }
  }
  async function jetonPour() {
    const corps = new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: secret }).toString();
    // Étape « connexion » distinguée de la lecture des données (26/11/2026) : un 401 ici veut dire Client ID ou Client Secret
    // refusé par MyElectricalData, pas un problème de consentement Enedis. La raison donnée est gardée pour le journal.
    let r;
    try {
      r = await lireJsonNatif(new URL('/api/accounts/token', BASE_V2), { method: 'POST', body: corps,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' } },
        { appeler, delai: DELAI, limite: 64 * 1024, statutsAvecCorps: [400, 401, 403, 422] });
    } catch (e) { throw Object.assign(e, { etape: 'connexion' }); }
    if (typeof r?.access_token !== 'string' || !r.access_token || r.access_token.length > 8192) {
      const detail = String(r?.detail ?? r?.error_description ?? r?.error ?? r?.message ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 160);
      throw Object.assign(new Error('Jeton refusé'), { statutHttp: 401, etape: 'connexion', detail });
    }
    acces = r.access_token;
    const duree = Number(r.expires_in);
    expire = horloge() + (Number.isFinite(duree) && duree > 120 ? Math.min(duree, 86_400) - 60 : 1800) * 1000;
    return acces;
  }
  return async function lire(chemin) {
    // La courbe facultative remonte le statut HTTP sans interpréter le corps d’un refus.
    const courbeDetaillee = chemin.startsWith('/enedis/consumption/detail/');
    const mesure = /^\/enedis\/(?:consumption|production|power)\//.test(chemin);
    const appel = async (j) => {
      const r = await lireJsonNatif(new URL('/api' + chemin, BASE_V2),
        { headers: { Authorization: 'Bearer ' + j, Accept: 'application/json', ...(mesure ? FORMAT_MESURES : {}) } },
        { appeler, delai: DELAI, limite: LIMITE, statutsAvecCorps: courbeDetaillee ? [] : [400, 403, 404, 422] });
      // Refus FastAPI ({ detail }) sur un statut 4xx accepté ci-dessus.
      if (r && r.success !== true && r.detail !== undefined) throw refusPasserelle({ message: r.detail }, courbeDetaillee);
      return r;
    };
    let r;
    try { r = await appel(await jeton()); }
    catch (e) { if (e?.statutHttp !== 401) throw e; r = await appel(await jeton(true)); }
    if (r && r.success === false) throw refusPasserelle(r.error, courbeDetaillee);
    return r && Object.hasOwn(r, 'data') ? r.data : r;
  };
}

// Refus portés par une réponse de la passerelle v2 ({ success: false, error: { code, message, retry_at } }, schéma
// ErrorDetail de https://www.v2.myelectricaldata.fr/api/openapi.json). Les codes viennent du client officiel :
// - RATE_LIMIT_EXCEEDED (quota du compte) et ENEDIS_RATE_LIMITED (quota Enedis partagé, avec heure de reprise) : quota ;
// - ADAM-ERR0191 dans le message : collecte de la courbe de charge non souscrite chez Enedis pour cette période ;
// - ENEDIS_ACCESS_DENIED : Enedis refuse l'accès au compteur (consentement absent ou expiré) ;
// - NO_DATA : aucune mesure sur la période (avant la mise en service, par exemple).
// Le message de la passerelle reste dans le journal seulement, sans chiffres longs (PDL) ni adresse.
export function raisonRefusPasserelle(erreur) {
  const code = typeof erreur?.code === 'string' ? erreur.code : '';
  const texte = code + ' ' + (typeof erreur?.message === 'string' ? erreur.message : JSON.stringify(erreur?.message ?? erreur ?? ''));
  if (/^(?:RATE_LIMIT_EXCEEDED|ENEDIS_RATE_LIMITED)$/.test(code)) return 'quota';
  if (/ADAM-ERR0191/.test(texte)) return 'non-souscrite';
  if (code === 'ENEDIS_ACCESS_DENIED' || /consentement|consent/i.test(texte)) return 'consentement';
  if (code === 'NO_DATA') return 'vide';
  return 'refus';
}
function refusPasserelle(erreur, courbeDetaillee) {
  const raison = raisonRefusPasserelle(erreur);
  const reprise = Date.parse(typeof erreur?.retry_at === 'string' ? erreur.retry_at : '');
  const detail = (String(erreur?.code ?? '') + ' ' + (typeof erreur?.message === 'string' ? erreur.message : JSON.stringify(erreur?.message ?? '')))
    .replace(/\d{6,}/g, '…').replace(/https?:\/\/\S+/g, '…').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 160);
  // Pour le relevé quotidien, le statut garde le sens attendu par la collecte : 403 = accès à renouveler.
  const statutHttp = courbeDetaillee ? undefined : raison === 'consentement' ? 403 : raison === 'quota' ? 429 : 400;
  return Object.assign(new Error('Requête refusée par la passerelle'), { statutHttp, refusApplicatif: true, raison, detail,
    ...(Number.isFinite(reprise) ? { reprise } : {}) });
}

export function creerEnedis(env, { appeler = fetch, horloge = Date.now, dossier, journal = () => {},
  diagnosticCourbe = null, rafraichirSurLecture = true } = {}) {
  let pdl = String(env.ENEDIS_PDL ?? '').trim();
  const jeton = String(env.MYELECTRICALDATA_TOKEN ?? '').trim();
  // Le propriétaire colle l'identifiant tel que le site l'affiche ; la passerelle attend la forme « cli_… » (26/11/2026) :
  // le préfixe est ajouté ici s'il manque, sans toucher à la valeur enregistrée.
  // Correction du même jour : les identifiants régénérés sont des chiffres sans « cli_ » ; on essaie donc d'abord la valeur
  // telle quelle, puis, si la passerelle la refuse, la forme « cli_… » (voir clientV2).
  const clientId = String(env.MYELECTRICALDATA_CLIENT_ID ?? '').trim(), secret = String(env.MYELECTRICALDATA_CLIENT_SECRET ?? '').trim();
  const v2 = clientIdValide(clientId) && clientSecretValide(secret);
  if (!v2 && (!pdlValide(pdl) || !jetonValide(jeton))) return null;
  if (!pdlValide(pdl)) pdl = '';
  const lireV2 = v2 ? clientV2(clientId, secret, appeler, horloge) : null;
  // Chemins des deux versions de la passerelle (v1 : jeton unique ; v2 : client_id / client_secret).
  const chemins = {
    quotidien: (debut, fin) => v2 ? `/enedis/consumption/daily/${pdl}?start=${debut}&end=${fin}&use_cache=true` : `/daily_consumption/${pdl}/start/${debut}/end/${fin}/cache/`,
    // Toujours avec le cache : la passerelle y sert les jours complets et redemande à Enedis les jours manquants ou
    // incomplets ; « use_cache=false » compte dans un quota sans cache bien plus petit (50 appels par jour).
    courbe: (debut, fin) => v2 ? `/enedis/consumption/detail/${pdl}?start=${debut}&end=${fin}&use_cache=true` : `/consumption_load_curve/${pdl}/start/${debut}/end/${fin}/cache/`,
    contrat: () => v2 ? `/enedis/contract/${pdl}?use_cache=true` : `/contracts/${pdl}/cache/`,
    puissance: (debut, fin) => v2 ? `/enedis/power/${pdl}?start=${debut}&end=${fin}&use_cache=true` : null,
  };
  const fichier = dossier ? cheminsDonnees(dossier).enedis : null;
  const tarifSaisi = () => {
    const hc = prix(env.ENEDIS_PRIX_HC), hp = prix(env.ENEDIS_PRIX_HP);
    return hc !== null && hp !== null ? { hc, hp, abonnement: prix(env.ENEDIS_ABONNEMENT) } : null;
  };
  let memoire = null, echec = -Infinity, enCours = null, charge = false, chargement = null, initialisee = false;

  async function lireDisque() {
    if (charge || !fichier) return;
    chargement ??= (async () => {
      try {
        const d = JSON.parse(await readFile(fichier, 'utf8'));
        if ((!pdl || d?.pdl === pdl) && pdlValide(d?.pdl ?? '') && Number.isSafeInteger(d.t)) { memoire = d; pdl ||= d.pdl; }   // un autre compteur : on repart de zéro
      } catch { /* pas encore de relevé */ }
      finally { charge = true; chargement = null; }
    })();
    await chargement;
  }
  async function ecrireDisque(d) {
    if (!fichier) return;
    try {
      await mkdir(dossier, { recursive: true, mode: 0o700 });
      await writeFile(fichier + '.tmp', JSON.stringify(d), { mode: 0o600 });
      await rename(fichier + '.tmp', fichier);
    } catch { /* disque indisponible : le relevé reste en mémoire */ }
  }
  const lire = (chemin) => (v2 ? lireV2(chemin) : lireJsonNatif(new URL(chemin, BASE), { headers: { Authorization: jeton, Accept: 'application/json' } },
    { appeler, delai: DELAI, limite: LIMITE }));

  let derniereRaison = null;   // 'connexion' (clés refusées), 'consentement' (Enedis refuse le compteur) ou 'indisponible'
  function journaliserCourbe(etat, statutHttp) {
    if (diagnosticCourbe) {
      try { diagnosticCourbe(etat, statutHttp); } catch { /* Le diagnostic ne change pas la collecte. */ }
      return;
    }
    journal(`[enedis] ${TEXTES_COURBE[etat]}${statutHttp ? ` (HTTP ${statutHttp})` : ''}`);
  }
  // Courbe récente (7 derniers jours), puis quelques semaines d'historique en remontant vers le passé.
  async function collecterCourbe(aujourdhui) {
    let courbe = memoire?.courbe ?? null, etat = null, statut = null;
    let sansService = memoire?.courbeSansService ?? null;
    if (sansService && !(horloge() - sansService.t < REESSAI_SANS_SERVICE)) sansService = null;
    try {
      const recente = await lire(chemins.courbe(decaler(aujourdhui, -SEMAINE), aujourdhui));
      courbe = fusionnerCourbesEnedis(courbe, recente);
      if (!lectures(recente).length) etat = 'vide';
    } catch (e) {
      statut = Number.isInteger(e?.statutHttp) && e.statutHttp >= 400 && e.statutHttp <= 599 ? e.statutHttp : null;
      // Une panne de la courbe ne retire ni les journées ni la courbe déjà acquise.
      etat = etatCourbe(e);
    }
    if (v2 && !etat) {
      const limite = decaler(aujourdhui, -PROFONDEUR_COURBE);
      let fin = lectures(courbe)[0]?.date.slice(0, 10) ?? limite;
      // Mémoire pleine (20 000 points, environ 140 jours au pas de 10 minutes) : on n'insiste pas.
      const pleine = () => (courbe?.meter_reading?.interval_reading.length ?? 0) >= 20_000 - 7 * 144;
      for (let n = 0; n < SEMAINES_PAR_PASSAGE && fin > limite && !pleine() && !(sansService && fin <= sansService.avant); n++) {
        const debut = decaler(fin, -SEMAINE) > limite ? decaler(fin, -SEMAINE) : limite;
        try {
          const semaine = await lire(chemins.courbe(debut, fin));
          // Rien avant cette semaine : compteur plus récent ou courbe activée depuis peu.
          if (!lectures(semaine).length) { sansService = { avant: fin, t: horloge() }; break; }
          courbe = fusionnerCourbesEnedis(courbe, semaine);
        } catch (e) {
          if (['non-souscrite', 'vide'].includes(etatCourbe(e))) sansService = { avant: fin, t: horloge() };
          break;   // quota ou panne : le passage suivant reprendra ici
        }
        fin = debut;
      }
    }
    if (etat) journaliserCourbe(etat, statut);
    return { courbe, courbeEtat: etat, courbeSansService: sansService };
  }
  async function recharger() {
    const aujourdhui = jourDe(horloge());
    try {
      // v2 sans PDL saisi : le premier point de livraison du compte (consentement donné sur le site de la passerelle).
      if (!pdl && v2) {
        pdl = premierPdl(await lire('/pdl')) ?? '';
        if (!pdl) throw Object.assign(new Error('Aucun point de livraison'), { statutHttp: 404 });
      }
      // L’API v2 accepte trois ans pour le quotidien et deux ans pour la courbe. Cette dernière sert aussi au tableau mensuel.
      const quotidien = await lire(chemins.quotidien(v2 ? decalerAnnees(aujourdhui, -3) : decaler(aujourdhui, -JOURS), aujourdhui));
      const { courbe, courbeEtat, courbeSansService } = await collecterCourbe(aujourdhui);
      let mesuresPuissance = null;
      if (v2) {
        try { mesuresPuissance = await lire(chemins.puissance(decaler(aujourdhui, -365), aujourdhui)); }
        catch { mesuresPuissance = memoire?.mesuresPuissance ?? null; }
      }
      // Contrat (puissance souscrite, heures creuses) : relu une fois par jour au plus.
      let contrat = memoire?.contrat ?? null;
      if (!contrat || horloge() - (memoire?.tContrat ?? 0) >= 24 * HEURE) {
        try {
          const c = await lire(chemins.contrat());
          const heures = chercherValeur(c, 'offpeak_hours');
          contrat = { puissance: puissanceSouscrite(chercherValeur(c, 'subscribed_power')),
            creuses: typeof heures === 'string' ? heures.slice(0, 120) : null };
        } catch { /* contrat facultatif */ }
      }
      memoire = { pdl, t: horloge(), tContrat: contrat === memoire?.contrat ? memoire?.tContrat ?? 0 : horloge(),
        quotidien, courbe, courbeEtat, courbeSansService, mesuresPuissance, contrat, alerte: null, repartition: memoire?.repartition ?? {} };
      echec = -Infinity;
      await ecrireDisque(memoire);
    } catch (e) {
      echec = horloge();
      // 403 : consentement Enedis expiré ou jeton refusé (à renouveler sur le site de la passerelle).
      // 404 sur la passerelle : « Pas de consentement détecté sur le point de livraison » (constaté le 26 novembre 2026).
      const alerte = [401, 403, 404].includes(e?.statutHttp) ? 'consentement' : 'indisponible';
      // Refus Enedis avec la v2 : on regarde si le compte MyElectricalData connaît ce compteur (sans jamais écrire le numéro).
      if (v2 && e?.etape !== 'connexion' && [403, 404].includes(e?.statutHttp)) {
        try {
          const connus = tousPdl(await lire('/pdl'));
          journal(`[enedis] compte MyElectricalData : ${connus.size} compteur(s) déclaré(s) ; ${pdl ? (connus.has(pdl) ? 'le PDL saisi en fait partie (consentement Enedis à donner ou renouveler)' : 'le PDL saisi N’EN FAIT PAS partie (à ajouter sur le site MyElectricalData)') : 'aucun PDL saisi'}`);
        } catch { /* la liste elle-même est refusée : rien de plus à dire */ }
      }
      derniereRaison = e?.etape === 'connexion' ? 'connexion' : alerte;
      journal(e?.etape === 'connexion'
        ? `[enedis] connexion à MyElectricalData refusée : Client ID ou Client Secret non acceptés${e?.statutHttp ? ' (HTTP ' + e.statutHttp + ')' : ''}`
        : `[enedis] lecture impossible (${alerte}${e?.statutHttp ? ', HTTP ' + e.statutHttp : ''})`);
      if (!memoire) throw Object.assign(new Error('Enedis indisponible'), { statut: 503, raison: derniereRaison });
      memoire = { ...memoire, alerte };
    }
  }

  // Une seule collecte à la fois : les lectures simultanées attendent la même promesse.
  const rechargerUneFois = () => (enCours ??= recharger().finally(() => { enCours = null; }));

  const reprisePossible = (t) => !Number.isFinite(echec) || (rafraichirSurLecture
    ? t - echec >= REESSAI : dernierReleveEnedis(echec) < dernierReleveEnedis(t));

  async function lireEnedis() {
    await lireDisque();
    const t = horloge();
    const perime = !memoire || t - memoire.t >= RAFRAICHIR;
    const premierTest = !initialisee;
    initialisee = true;
    if ((!memoire || premierTest || (rafraichirSurLecture && perime)) && reprisePossible(t)) {
      rechargerUneFois();
      if (!memoire) await enCours;
      else await Promise.race([enCours, new Promise((r) => setTimeout(r, 50))]).catch(() => {});
    }
    if (!memoire) throw Object.assign(new Error('Enedis indisponible'), { statut: 503, raison: derniereRaison });
    // Heures creuses : celles saisies dans Réglages, sinon celles du contrat Enedis.
    const creuses = heuresCreusesValides(String(env.ENEDIS_HEURES_CREUSES ?? '')) ? env.ENEDIS_HEURES_CREUSES : memoire.contrat?.creuses;
    const plages = plagesCreuses(creuses);
    // Répartition gardée jour par jour (400 jours) : le coût du mois devient exact au fil des relevés.
    const repartition = { ...(memoire.repartition ?? {}), ...repartirCourbe(memoire.courbe, plages) };
    const garder = Object.keys(repartition).sort().slice(-400);
    memoire.repartition = Object.fromEntries(garder.map((k) => [k, repartition[k]]));
    const creusesTexte = plages.map(([a, b]) => [a, b].map((m) => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')).join('-')).join(' · ');
    const mesuresPuissance = lectures(memoire.mesuresPuissance);
    const maximum = mesuresPuissance.reduce((max, mesure) => {
      const cle = mesure.unite === 'VA' ? 'va' : mesure.unite === 'W' ? 'w' : null;
      return cle && (!max || mesure.valeur > max[cle]) ? { date: mesure.date.slice(0, 10), [cle]: Math.round(mesure.valeur) } : max;
    }, null);
    return presenterEnedis({ quotidien: memoire.quotidien, courbe: memoire.courbe, courbeEtat: memoire.courbeEtat,
      maj: new Date(memoire.t).toISOString(), alerte: memoire.alerte,
      repartition: memoire.repartition, puissanceMax: maximum, tarif: plages.length || tarifSaisi() ? tarifSaisi() : null,
      contrat: memoire.contrat ? { puissance: memoire.contrat.puissance, creuses: creusesTexte || null } : null });
  }
  lireEnedis.initialiser = async () => {
    await lireDisque();
    // Au redémarrage, rattrape le créneau déjà commencé si le disque n'a pas encore son relevé.
    // Un cache écrit dans le créneau courant reste intact et n'engendre pas de nouvel appel.
    if (memoire && memoire.t >= dernierReleveEnedis(horloge())) { initialisee = true; return lireEnedis(); }
    return lireEnedis.actualiser();
  };
  // Le passage quotidien est partagé avec le démarrage et les lectures en cours.
  lireEnedis.actualiser = async () => {
    await lireDisque();
    initialisee = true;
    const t = horloge();
    if (rafraichirSurLecture ||
      (reprisePossible(t) && (!memoire || releveDuJour(memoire.t) < releveDuJour(t)))) {
      await rechargerUneFois();
    }
    return lireEnedis();
  };
  return lireEnedis;
}
