// Calculs purs de l'Horloge (sans DOM) : ils se testent avec des dates fictives, notamment près de minuit et des changements d'heure.
export function fuseauxHorloge(fuseauActuel, mondiaux = []) {
  return [...new Set([fuseauActuel, ...mondiaux].filter((f) => typeof f === 'string' && f.trim()))];
}

const formats = new Map();
function partiesLocales(date, fuseau) {
  if (!formats.has(fuseau)) {
    formats.set(fuseau, new Intl.DateTimeFormat('en-GB', {
      timeZone: fuseau, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    }));
  }
  const p = {};
  for (const x of formats.get(fuseau).formatToParts(date)) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return p;
}

// Heure murale du fuseau exprimée comme si elle était UTC (ms) : sert de base aux écarts, changement d'heure compris.
function murale(date, fuseau) {
  const p = partiesLocales(date, fuseau);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
}

// Écart (en minutes) entre l'heure murale du fuseau et celle de la référence, à l'instant donné.
export function decalageMinutes(date, fuseau, reference) {
  return Math.round((murale(date, fuseau) - murale(date, reference)) / 60000);
}

// Écart de jour civil : -1 (hier), 0 (aujourd'hui), 1 (demain) par rapport à la référence.
export function ecartJours(date, fuseau, reference) {
  const jour = (f) => { const p = partiesLocales(date, f); return Date.UTC(p.year, p.month - 1, p.day); };
  return Math.round((jour(fuseau) - jour(reference)) / 86400000);
}

// « Même heure », « +8 h », « −5 h 30 » : signe typographique, minutes seulement si nécessaires.
export function libelleDecalage(minutes) {
  if (!minutes) return 'Même heure';
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${minutes < 0 ? '−' : '+'}${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}`;
}

const estJour = (heure) => heure >= 6 && heure < 20;

// Instants réels où la référence affiche exactement cette heure murale (ms « comme UTC »).
// Aucun instant : l'heure est sautée (passage à l'heure d'été). Deux instants : l'heure est répétée (retour à l'heure d'hiver).
// Seuls le jour civil et le fuseau interviennent, jamais l'instant d'ouverture de l'écran.
function instantsDepuisMurale(mur, reference) {
  const decalageA = murale(new Date(mur - 86400000), reference) - (mur - 86400000);
  const decalageB = murale(new Date(mur + 86400000), reference) - (mur + 86400000);
  const candidats = [...new Set([mur - decalageA, mur - decalageB])].sort((a, b) => a - b);
  return candidats.filter((t) => murale(new Date(t), reference) === mur);
}

// Frise de 24 cases alignées sur les heures murales de la référence : pour chaque case, la ville est-elle de jour ?
// - `inexistante` : l'heure de la référence n'existe pas ce jour-là (heure sautée) ; `heure` vaut null et la case n'est ni jour ni nuit.
// - `repetee` : l'heure de la référence a lieu deux fois ; la case décrit la première occurrence.
// `actuelle` marque l'heure en cours de la référence ; `heure` donne l'heure de la ville dans la case.
export function frise(date, fuseau, reference) {
  const p = partiesLocales(date, reference);
  const debut = Date.UTC(p.year, p.month - 1, p.day);
  const courante = p.hour % 24;
  return Array.from({ length: 24 }, (_, i) => {
    const instants = instantsDepuisMurale(debut + i * 3600000, reference);
    const actuelle = i === courante;
    if (!instants.length) return { heure: null, jour: false, inexistante: true, repetee: false, actuelle };
    const heure = partiesLocales(new Date(instants[0]), fuseau).hour % 24;
    return { heure, jour: estJour(heure), inexistante: false, repetee: instants.length > 1, actuelle };
  });
}

// Angles (en degrés, sens horaire depuis midi) des trois aiguilles du cadran pour l'heure murale du fuseau.
// L'aiguille des heures avance avec les minutes et les secondes, celle des minutes avec les secondes.
export function anglesAiguilles(date, fuseau) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const { hour, minute, second } = partiesLocales(date, fuseau);
  return { heures: (hour % 12) * 30 + minute / 2 + second / 120, minutes: minute * 6 + second / 10, secondes: second * 6 };
}
