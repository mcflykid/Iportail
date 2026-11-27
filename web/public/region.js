// Langue et région : format de l'heure (24 h ou 12 h), premier jour de la semaine et unités de température.
// Les réglages viennent de la disposition (reglages.region) ; sans réglage, le comportement français d'origine est conservé
// (heure sur 24 h, semaine commençant le lundi, degrés Celsius).
const DEFAUT = { heures: '24', semaine: 'lundi', unites: 'metrique' };
const PREMIER_JOUR = { lundi: 1, samedi: 6, dimanche: 0 };   // numéro du jour (0 = dimanche), comme Date.getDay()
let region = { ...DEFAUT };

// Appelé à chaque affichage de la disposition : les valeurs inconnues retombent sur le défaut.
export function definirRegion(reglages) {
  const r = reglages?.region ?? {};
  region = {
    heures: r.heures === '12' ? '12' : '24',
    semaine: Object.hasOwn(PREMIER_JOUR, r.semaine) ? r.semaine : DEFAUT.semaine,
    unites: r.unites === 'imperial' ? 'imperial' : 'metrique',
  };
}

// Heure d'une date dans un fuseau. Sur 12 h : « 5:07 PM » ; sur 24 h : « 17:07 » (ou « 17:07:09 » avec les secondes).
export function formaterHeure(date, { fuseau = 'Europe/Paris', secondes = false, region: choix = region } = {}) {
  const options = { hour: choix.heures === '12' ? 'numeric' : '2-digit', minute: '2-digit', timeZone: fuseau,
    ...(secondes ? { second: '2-digit' } : {}), hourCycle: choix.heures === '12' ? 'h12' : 'h23' };
  return new Intl.DateTimeFormat(choix.heures === '12' ? 'en-US' : 'fr-FR', options).format(date);
}

// Heure et minutes séparées (pour l'horloge numérique à gros chiffres) : sur 12 h, l'heure n'a pas de zéro devant.
export function partiesHeure(date, fuseau = 'Europe/Paris', choix = region) {
  const f = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: choix.heures === '12' ? 'h12' : 'h23', timeZone: fuseau });
  const o = {};
  for (const p of f.formatToParts(date)) if (p.type !== 'literal') o[p.type] = p.value;
  const heure = choix.heures === '12' ? String(Number(o.hour)) : o.hour.padStart(2, '0');
  return { heure, minute: o.minute.padStart(2, '0') };
}

// Numéro (0 = dimanche) du premier jour de la semaine, et rang d'un jour dans la semaine affichée (0 = premier jour).
export const premierJour = (choix = region) => PREMIER_JOUR[choix.semaine];
export const rangDansSemaine = (numeroJour, choix = region) => (numeroJour - premierJour(choix) + 7) % 7;
// Fait tourner une liste de sept éléments ordonnée du lundi au dimanche pour qu'elle commence au premier jour choisi.
export function ordreSemaine(liste, choix = region) {
  const rangDuLundi = rangDansSemaine(1, choix);
  return liste.map((_, i) => liste[(i - rangDuLundi + 7) % 7]);
}

// Température donnée en degrés Celsius, affichée dans l'unité choisie (entier ou nombre déjà arrondi).
export function temperature(celsius, choix = region) {
  if (!Number.isFinite(celsius)) return celsius;
  return choix.unites === 'imperial' ? Math.round(celsius * 9 / 5 + 32) : celsius;
}
export const symboleTemperature = (choix = region) => choix.unites === 'imperial' ? '°F' : '°C';

// Exemple de format, comme au bas de « Langue et région » sur iPadOS : heure, date, nombre, température.
export function exemple(choix = region, date = new Date()) {
  const jour = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }).format(date);
  return {
    heure: formaterHeure(date, { region: choix }),
    date: jour.replace(/^./, (c) => c.toLocaleUpperCase('fr-FR')),
    nombre: new Intl.NumberFormat('fr-FR').format(1234567.89),
    temperature: `${temperature(21, choix)} ${symboleTemperature(choix)}`,
    semaine: { lundi: 'lundi', samedi: 'samedi', dimanche: 'dimanche' }[choix.semaine],
  };
}
