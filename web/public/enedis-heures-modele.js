// Calcul pur de la variante « Heure par heure » (#881) : regroupe la courbe de charge Enedis en 24 heures de kWh.
// Maison et le widget partagent les mêmes heures civiles, mesures et tarifs.

const MINUTES_JOUR = 1440;
const positionMinutes = (heure) => {
  const m = /^(\d\d):(\d\d)$/.exec(heure ?? '');
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
};

// Dernier dimanche d'un mois (UTC) : les deux changements d'heure européens tombent ce jour-là.
const dernierDimanche = (annee, mois) => {
  const dernier = new Date(Date.UTC(annee, mois + 1, 0));
  return dernier.getUTCDate() - dernier.getUTCDay();
};

// Durée du jour civil en heures (23, 24 ou 25), pour un fuseau européen qui change d'heure le dernier dimanche de mars et d'octobre.
export function dureeDuJour(date) {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date ?? '');
  if (!m) return 24;
  const [annee, mois, jour] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mois === 3 && jour === dernierDimanche(annee, 2)) return 23;
  if (mois === 10 && jour === dernierDimanche(annee, 9)) return 25;
  return 24;
}

// Minute du cadran pour une minute écoulée depuis minuit à Paris, y compris les deux passages de 2 h.
export function minuteCivile(minute, duree) {
  if (duree === 23 && minute >= 120) return minute + 60;
  if (duree === 25 && minute >= 180) return minute - 60;
  return minute;
}

// Pas de la courbe : celui annoncé, sinon le plus petit écart entre deux relevés, sinon la demi-heure.
export function pasDeLaCourbe(points, annonce) {
  if (Number.isFinite(annonce) && annonce > 0) return annonce;
  const liste = Array.isArray(points) ? points : [];
  const durees = liste.map((p) => p?.intervalleMinutes).filter((n) => Number.isInteger(n) && n > 0 && n <= 60);
  if (durees.length) return Math.min(...durees);
  const fins = liste.map((p) => positionMinutes(p?.heure)).filter((m) => m !== null).map((m) => m || MINUTES_JOUR);
  const positions = [...new Set(fins)].sort((a, b) => a - b);
  const ecarts = positions.slice(1).map((p, i) => p - positions[i]);
  return ecarts.length ? Math.min(...ecarts) : 30;
}

// « 22H00-6H00;12H30-14H30 » → [[1320, 360], [750, 870]] (minutes depuis minuit ; une plage peut passer minuit).
export function plagesCreuses(texte) {
  const plages = [];
  for (const m of String(texte ?? '').matchAll(/(\d{1,2})\s*[Hh:]\s*(\d{2})\s*-\s*(\d{1,2})\s*[Hh:]\s*(\d{2})/g)) {
    const [a, b, c, d] = m.slice(1).map(Number);
    if (a < 24 && b < 60 && (c < 24 || (c === 24 && d === 0)) && d < 60) plages.push([a * 60 + b, c * 60 + d]);
  }
  return plages.slice(0, 6);
}
const dansPlage = (minute, [debut, fin]) => (debut <= fin ? minute >= debut && minute < fin : minute >= debut || minute < fin);

export function minutesCreusesParHeure(texte) {
  const plages = plagesCreuses(texte);
  if (!plages.length) return null;
  return Array.from({ length: 24 }, (_, h) => {
    let creuses = 0;
    for (let n = 0; n < 60; n++) if (plages.some((p) => dansPlage(h * 60 + n, p))) creuses++;
    return creuses;
  });
}

// La teinte dépend de la majorité des minutes ; une heure mixte garde son libellé précis.
export function heuresCreuses(texte) {
  return minutesCreusesParHeure(texte)?.map((minutes) => minutes >= 30) ?? null;
}

const pasValide = (pas) => Number.isInteger(pas) && pas >= 1 && pas <= 60 && 60 % pas === 0;
const prixValide = (prix) => Number.isFinite(prix) && prix >= 0;

// Consommation de chaque heure : somme des (puissance moyenne × durée du pas) des relevés de l'heure.
// Un relevé est daté de la FIN de son pas (la courbe Enedis se termine à « 00:00 », qui clôt la dernière heure du jour).
// Valeurs non finies, négatives ou mal datées : ignorées ; un même horaire répété est compté une fois, sauf l'heure
// doublée du changement d'heure d'automne (avec `date`). Au printemps l'heure 2 n'existe pas. Pas inexploitable : null.
export function consommationParHeure(points, intervalleMinutes, { date, creuses, tarifs, tarifSimple } = {}) {
  const pas = pasDeLaCourbe(points, intervalleMinutes);
  if (!pasValide(pas)) return null;
  const duree = dureeDuJour(date), plages = plagesCreuses(creuses);
  const passages = new Uint8Array(MINUTES_JOUR);
  const cumul = Array.from({ length: 24 }, () => ({ wattsMinutes: 0, minutes: 0, releves: 0, prixPondere: 0 }));
  for (const p of Array.isArray(points) ? points : []) {
    const fin = positionMinutes(p?.heure);
    const intervalle = p?.intervalleMinutes ?? pas;
    if (fin === null || !pasValide(intervalle) || !Number.isFinite(p.w) || p.w < 0) continue;
    const ecoulee = p.finEcoulee;
    if (ecoulee != null && (!Number.isInteger(ecoulee) || ecoulee < 1 || ecoulee > duree * 60)) continue;
    const borne = ecoulee ?? (fin || MINUTES_JOUR);
    let precedente = -1;
    for (let m = Math.max(0, borne - intervalle); m < borne; m++) {
      const minute = ecoulee == null ? m : minuteCivile(m, duree);
      const heure = Math.floor(minute / 60);
      const maximum = heure === 2 ? duree - 23 : 1;
      if (passages[minute] >= maximum) continue;
      passages[minute]++;
      const h = cumul[heure];
      h.wattsMinutes += p.w;
      h.minutes++;
      if (heure !== precedente) h.releves++;
      precedente = heure;
      const prix = plages.length ? tarifs?.[plages.some((plage) => dansPlage(minute, plage)) ? 'hc' : 'hp'] : null;
      const applicable = prixValide(prix) ? prix : tarifSimple;
      if (!prixValide(applicable)) h.prixPondere = null;
      else if (h.prixPondere !== null) h.prixPondere += p.w * applicable;
    }
  }
  const heures = cumul.map(({ wattsMinutes, minutes, releves, prixPondere }, heure) => {
    const minutesAttendues = 60 * (heure === 2 ? duree - 23 : 1);
    return { heure, wh: minutes ? wattsMinutes / 60 : null, releves, attendus: minutesAttendues / pas,
      complete: minutes > 0 && minutes === minutesAttendues, cout: minutes && prixPondere !== null ? prixPondere / 60_000 : null };
  });
  const mesurees = heures.filter((h) => h.wh !== null);
  const pointe = heures.filter((h) => h.complete).reduce((a, h) => (!a || h.wh > a.wh ? h : a), null);
  return {
    pas, duree, heures,
    totalWh: mesurees.reduce((s, h) => s + h.wh, 0),
    heuresManquantes: heures.filter((h) => h.attendus > 0 && !h.complete).length,
    jourComplet: mesurees.length > 0 && heures.every((h) => h.attendus === 0 || h.complete),
    pointe: pointe ? { heure: pointe.heure, wh: pointe.wh } : null,
  };
}

// Comparaison avec la veille sur les seules heures complètes des deux jours : un jour incomplet reste comparable à armes égales.
export function comparerAvecVeille(jour, veille) {
  if (!jour || !veille) return null;
  let aujourdhui = 0, hier = 0, heuresCommunes = 0;
  jour.heures.forEach((h, i) => {
    const v = veille.heures[i];
    if (h.complete && v.complete && (i !== 2 || jour.duree === veille.duree)) { aujourdhui += h.wh; hier += v.wh; heuresCommunes++; }
  });
  if (!heuresCommunes || !(hier > 0)) return null;
  return { heuresCommunes, ecartPourcent: Math.round(((aujourdhui - hier) / hier) * 100) };
}

// Veille du jour de la courbe, prise dans `semaine` (les 7 derniers jours) ; null si la donnée manque.
export function veilleDeLaCourbe(donnees) {
  const date = donnees?.courbe?.date;
  if (!/^\d{4}-\d\d-\d\d$/.test(date ?? '') || !Array.isArray(donnees?.semaine)) return null;
  const veille = new Date(Date.parse(date + 'T12:00:00Z') - 86_400_000).toISOString().slice(0, 10);
  const entree = donnees.semaine.find((j) => j?.date === veille);
  return entree ? consommationParHeure(entree.points, entree.intervalleMinutes, { date: veille }) : null;
}

// Sans courbe, le message dit pourquoi : collecte non activée chez Enedis, accès refusé, quota ou panne passagère.
export function messageCourbeAbsente(etat) {
  return ({
    'non-souscrite': 'Courbe horaire non activée : autorisez la collecte de la courbe de charge sur MyElectricalData.',
    refusee: 'Courbe horaire refusée par Enedis : renouvelez l’accès sur MyElectricalData.',
    quota: 'Courbe horaire reportée : quota de la passerelle atteint, nouvel essai au prochain relevé.',
    indisponible: 'Courbe horaire momentanément indisponible.',
    vide: 'Courbe horaire sans mesure sur les derniers jours.',
  })[etat] ?? 'Courbe horaire indisponible (autorisez la collecte sur MyElectricalData).';
}
