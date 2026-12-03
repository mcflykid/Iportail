// Langue et région : format de l'heure (24 h ou 12 h), premier jour de la semaine et unités de température.
// Les réglages viennent de la disposition (reglages.region) ; sans réglage, le comportement français d'origine est conservé
// (heure sur 24 h, semaine commençant le lundi, degrés Celsius).
import { FUSEAU_DEFAUT } from './widgets-variantes.js';

const FUSEAUX_IANA = new Set(Intl.supportedValuesOf('timeZone'));
export const fuseauIanaValide = (valeur) => FUSEAUX_IANA.has(valeur);
export const fuseauValide = (valeur) => valeur === 'UTC' || fuseauIanaValide(valeur);
export const fuseauRegional = (reglages) => {
  const fuseau = reglages?.region?.fuseau;
  return fuseauValide(fuseau) ? fuseau : FUSEAU_DEFAUT;
};
// Le serveur ne connaît pas le fuseau de l’appareil qui affiche le portail.
const fuseauPourAppareil = (reglages) => reglages?.region?.fuseau === 'auto'
  ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  : fuseauRegional(reglages);

export const LOCALES_FORMAT = { 'fr-FR': 'Français (France)', 'en-GB': 'English (UK)', 'en-US': 'English (US)', 'es-ES': 'Español (España)' };
const DEFAUT = { heures: '24', semaine: 'lundi', unites: 'metrique', fuseau: FUSEAU_DEFAUT, locale: 'fr-FR' };
const PREMIER_JOUR = { lundi: 1, samedi: 6, dimanche: 0 };   // numéro du jour (0 = dimanche), comme Date.getDay()
let region = { ...DEFAUT };
const langueRegionale = (locale) => locale === 'auto'
  ? Intl.DateTimeFormat(globalThis.navigator?.language).resolvedOptions().locale
  : Object.hasOwn(LOCALES_FORMAT, locale) ? locale : DEFAUT.locale;

// Les horloges redessinent souvent la même heure avec les mêmes paramètres.
// Réutiliser les formateurs évite leur reconstruction à chaque seconde sans figer les réglages.
const formatsDate = new Map();
export function formatDate(locale, options) {
  const cle = JSON.stringify([locale, options]);
  if (!formatsDate.has(cle)) {
    const format = new Intl.DateTimeFormat(locale, options);
    if (formatsDate.size >= 64) formatsDate.delete(formatsDate.keys().next().value);
    formatsDate.set(cle, format);
  }
  return formatsDate.get(cle);
}

// Appelé à chaque affichage de la disposition : les valeurs inconnues retombent sur le défaut.
export function definirRegion(reglages) {
  const r = reglages?.region ?? {};
  region = {
    heures: r.heures === '12' ? '12' : '24',
    semaine: Object.hasOwn(PREMIER_JOUR, r.semaine) ? r.semaine : DEFAUT.semaine,
    unites: r.unites === 'imperial' ? 'imperial' : 'metrique',
    fuseau: fuseauPourAppareil(reglages),
    locale: langueRegionale(r.locale),
  };
}

export const fuseauReglages = () => region.fuseau;
export const localeReglages = () => region.locale;

// Une date civile du fournisseur garde son jour dans tous les fuseaux.
export function formaterDateRegionale(iso, options, optionsJour = options) {
  const dateCivile = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  return formatDate(region.locale, { ...(dateCivile ? optionsJour : options),
    timeZone: dateCivile ? 'UTC' : region.fuseau }).format(new Date(iso));
}

export function jourCivil(date, fuseau = region.fuseau) {
  return formatDate('sv-SE', { timeZone: fuseau, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

// Heure d'une date dans un fuseau. Sur 12 h : « 5:07 PM » ; sur 24 h : « 17:07 » (ou « 17:07:09 » avec les secondes).
export function formaterHeure(date, { region: choix = region, fuseau = choix.fuseau ?? DEFAUT.fuseau, secondes = false } = {}) {
  const options = { hour: choix.heures === '12' ? 'numeric' : '2-digit', minute: '2-digit', timeZone: fuseau,
    ...(secondes ? { second: '2-digit' } : {}), hourCycle: choix.heures === '12' ? 'h12' : 'h23' };
  const locale = choix.locale ?? DEFAUT.locale;
  return formatDate(choix.heures === '12' && locale === 'fr-FR' ? 'en-US' : locale, options).format(date);
}

// Heure et minutes séparées (pour l'horloge numérique à gros chiffres) : sur 12 h, l'heure n'a pas de zéro devant.
export function partiesHeure(date, fuseau, choix = region) {
  const f = formatDate('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: choix.heures === '12' ? 'h12' : 'h23', timeZone: fuseau ?? choix.fuseau ?? DEFAUT.fuseau });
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
  const locale = choix === region ? choix.locale : langueRegionale(choix.locale);
  const fuseau = choix === region ? choix.fuseau : fuseauPourAppareil({ region: choix });
  const jour = formatDate(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: fuseau }).format(date);
  return {
    heure: formaterHeure(date, { region: { ...choix, locale }, fuseau }),
    date: jour.replace(/^./, (c) => c.toLocaleUpperCase(locale)),
    nombre: new Intl.NumberFormat(locale).format(1234567.89),
    temperature: `${temperature(21, choix)} ${symboleTemperature(choix)}`,
    semaine: { lundi: 'lundi', samedi: 'samedi', dimanche: 'dimanche' }[choix.semaine],
  };
}
