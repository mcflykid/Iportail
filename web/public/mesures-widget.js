export const mesurePresente = (valeur) => typeof valeur === 'number' ? Number.isFinite(valeur)
  : typeof valeur === 'string' && !/^(?:[-–—])?$/.test(valeur.trim());

export const nombreMetrique = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1, useGrouping: 'always' });
const unitesOctets = ['o', 'Ko', 'Mo', 'Go', 'To', 'Po'];
function formatOctets(o, suffixe = '') {
  let rang = 0; while (o >= 1000 && rang < unitesOctets.length - 1) { o /= 1000; rang++; }
  return `${nombreMetrique.format(o)} ${unitesOctets[rang]}${suffixe}`;
}

export function formatMesure(valeur, unite) {
  if (valeur == null) return '–';
  if (typeof valeur !== 'number') return valeur;
  if (unite === 'kB/s') return valeur < 1000 ? nombreMetrique.format(valeur) + ' Ko/s' : formatOctets(valeur * 1000, '/s');
  if (unite === 'o' || unite === 'o/s') return formatOctets(valeur, unite === 'o/s' ? '/s' : '');
  if (unite === 'TiB') valeur /= 1024 ** 4;
  if (unite === 'jours' && valeur === 1) unite = 'jour';
  return nombreMetrique.format(valeur) + (unite ? ` ${unite}` : '');
}

const dates = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'Europe/Paris' });   // court : « 22 nov. » tient dans une tuile
const datesCompletes = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short', year: 'numeric' });
const jour = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const heure = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', timeStyle: 'medium', hourCycle: 'h23' });
const nombres = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
export function valeurEquipement(v, unite) {
  if (v == null || v === '—') return '—';
  if (unite === 'heure' || unite === 'date-heure') {
    const d = new Date(v);
    if (!Number.isFinite(+d)) return '—';
    return unite === 'heure' && jour.format(d) === jour.format(new Date()) ? heure.format(d)
      : `${datesCompletes.format(d)} · ${heure.format(d)}`;
  }
  if (unite === 'date' || (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v))) {
    const d = new Date(v);
    return Number.isFinite(+d) ? dates.format(d) : '—';
  }
  if (!Number.isFinite(v)) return String(v);
  if (unite === 's') {
    const jours = Math.floor(v / 86400), heures = Math.floor(v % 86400 / 3600);
    return jours ? `${jours} j ${heures} h` : heures ? `${heures} h ${Math.floor(v % 3600 / 60)} min`
      : v >= 60 ? `${Math.floor(v / 60)} min` : `${v} s`;
  }
  if (unite === 'o/s' && v >= 1_000_000) return nombres.format(v / 1_000_000) + ' Mo/s';
  // Même écriture que le reste du portail (« Ko/s ») ; sous 1 Ko/s on reste en o/s (« 70 o/s » et non « 0,07 ko/s »).
  if (unite === 'o/s') return v >= 1000 ? nombres.format(v / 1000) + ' Ko/s' : nombres.format(v) + ' o/s';
  if (unite === 'o') {
    const unites = ['o', 'Ko', 'Mo', 'Go', 'To', 'Po'];
    let rang = 0;
    while (v >= 1000 && rang < unites.length - 1) { v /= 1000; rang += 1; }
    return nombres.format(v) + ' ' + unites[rang];
  }
  return nombres.format(v) + (unite ? ' ' + unite : '');
}
