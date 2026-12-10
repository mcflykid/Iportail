// Résumé en tête de l’écran Maison : fonctions pures, testées sans navigateur.
// Convention des données : `undefined` = pas encore lu, `null` = lecture en échec.
const paris = { timeZone: 'Europe/Paris' };
const jourParis = new Intl.DateTimeFormat('fr-CA', { ...paris, year: 'numeric', month: '2-digit', day: '2-digit' });
const dateCourte = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const kwh = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const JOUR = 86_400_000;

const pluriel = (n, mot, motPluriel = mot + 's') => `${n} ${n > 1 ? motPluriel : mot}`;
const puce = (id, titre, etat, alerte = false, masquee = false) => ({ id, titre, etat, alerte, masquee });
const veille = (date) => new Date(Date.parse(date + 'T12:00:00Z') - JOUR).toISOString().slice(0, 10);

function resumeLumieres(lampes) {
  if (lampes === undefined) return puce('lumieres', 'Lumières', 'Chargement…');
  if (!Array.isArray(lampes)) return puce('lumieres', 'Lumières', 'Indisponibles', true);
  if (!lampes.length) return puce('lumieres', 'Lumières', 'Aucune lumière');
  const allumees = lampes.filter((l) => l?.etat === 'on').length;
  if (allumees) return puce('lumieres', 'Lumières', pluriel(allumees, 'allumée'));
  // Une lampe injoignable empêche d’affirmer que tout est éteint.
  return puce('lumieres', 'Lumières', lampes.some((l) => l?.etat === 'indisponible') ? 'Aucune allumée connue' : 'Toutes éteintes');
}

function resumeInjoignables(lampes) {
  const noms = Array.isArray(lampes) ? lampes.filter((l) => l?.etat === 'indisponible').map((l) => l.nom || 'Lumière') : [];
  return puce('injoignables', pluriel(noms.length, 'injoignable'), noms.join(', '), true, !noms.length);
}

function resumeEnergie(enedis, aujourdhui) {
  const rendu = (etat, alerte) => puce('energie', 'Électricité', etat, alerte);
  if (enedis === undefined) return rendu('Chargement…');
  if (!enedis || enedis.alerte) return rendu('Relevé indisponible', true);
  const dernier = (Array.isArray(enedis.jours) ? enedis.jours : [])
    .filter(({ date, wh } = {}) => /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(wh) && wh >= 0).at(-1);
  if (!dernier) return rendu('Aucun relevé');
  const quand = dernier.date === aujourdhui ? 'Aujourd’hui' : dernier.date === veille(aujourdhui) ? 'Hier'
    : dateCourte.format(Date.parse(dernier.date + 'T12:00:00Z'));
  return rendu(`${enedis.demo ? 'Démo · ' : ''}${quand} · ${kwh.format(dernier.wh / 1000)} kWh`);
}

function resumeActivite(evenements, aujourdhui) {
  const rendu = (etat, alerte) => puce('activite', 'Activité', etat, alerte);
  if (evenements === undefined) return rendu('Chargement…');
  if (!Array.isArray(evenements)) return rendu('Indisponible', true);
  const nombre = evenements.filter((e) => {
    const date = Date.parse(e?.quand);
    return Number.isFinite(date) && jourParis.format(date) === aujourdhui;
  }).length;
  return rendu(nombre ? `${nombre} aujourd’hui` : 'Rien aujourd’hui');
}

export function resumeAccueil({ lampes, enedis, evenements, maintenant = Date.now() } = {}) {
  const aujourdhui = jourParis.format(maintenant);
  return [resumeLumieres(lampes), resumeInjoignables(lampes), resumeEnergie(enedis, aujourdhui), resumeActivite(evenements, aujourdhui)];
}
