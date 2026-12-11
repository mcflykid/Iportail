// Calculs purs de l'Horloge (sans DOM) : ils se testent avec des dates fictives, notamment près de minuit et des changements d'heure.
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

// Angles (en degrés, sens horaire depuis midi) des trois aiguilles du cadran pour l'heure murale du fuseau.
// L'aiguille des heures avance avec les minutes et les secondes, celle des minutes avec les secondes.
export function anglesAiguilles(date, fuseau) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const { hour, minute, second } = partiesLocales(date, fuseau);
  return { heures: (hour % 12) * 30 + minute / 2 + second / 120, minutes: minute * 6 + second / 10, secondes: second * 6 };
}

export const estNuit = (date, fuseau) => { const h = partiesLocales(date, fuseau).hour % 24; return h < 6 || h >= 20; };

// Villes choisies, relues du navigateur : texte non fiable, seuls des fuseaux connus sont gardés, 11 au plus.
export const VILLES_MAX = 11;
export function lireVilles(texte, valide, repli) {
  let liste = repli;
  try { const lu = JSON.parse(texte); if (Array.isArray(lu)) liste = lu; } catch { /* absent ou abîmé */ }
  return [...new Set(liste.filter((f) => typeof f === 'string' && valide(f)))].slice(0, VILLES_MAX);
}

// « 05:00 », « 1:02:03 » ; avec les centièmes pour le chronomètre.
export function formaterDuree(ms, centiemes = false) {
  const total = Math.max(0, centiemes ? Math.floor(ms / 10) : Math.ceil(ms / 1000) * 100);
  const secondes = Math.floor(total / 100);
  const deux = (n) => String(n).padStart(2, '0');
  const heures = Math.floor(secondes / 3600);
  return `${heures ? heures + ':' : ''}${deux(Math.floor(secondes / 60) % 60)}:${deux(secondes % 60)}${centiemes ? ',' + deux(total % 100) : ''}`;
}

// Chronomètre et minuteur : calculés à partir d'instants, ils restent justes même si l'onglet a été ralenti.
export function creerChrono(horloge = () => Date.now()) {
  let debut = null, cumul = 0, marque = 0, resultats = [], numero = 0;
  const ecoule = () => cumul + (debut === null ? 0 : horloge() - debut);
  return {
    ecoule, tours: () => resultats.map((tour) => tour.duree), releves: () => resultats, enMarche: () => debut !== null,
    basculer() { if (debut === null) debut = horloge(); else { cumul = ecoule(); debut = null; } },
    tour() {
      if (debut === null) { cumul = marque = numero = 0; resultats = []; return; }
      const instant = ecoule();
      resultats = [...resultats, { numero: ++numero, duree: instant - marque, cumul: instant }].slice(-99);
      marque = instant;
    },
  };
}

export function creerMinuteur(horloge = () => Date.now()) {
  let total = 300_000, reste = total, fin = null, etat = 'pret';
  const restant = () => Math.max(0, fin === null ? reste : fin - horloge());
  return {
    restant, total: () => total, etat: () => etat, enMarche: () => fin !== null,
    choisir(ms) { total = reste = ms; fin = null; etat = 'pret'; },
    annuler() { reste = total; fin = null; etat = 'pret'; },
    basculer() {
      if (fin === null) {
        if (total <= 0) return;
        fin = horloge() + (reste || total);
        etat = 'marche';
      } else {
        reste = restant();
        fin = null;
        etat = 'pause';
      }
    },
    // Rend true une seule fois, à l'échéance.
    expirer() { if (fin === null || restant()) return false; fin = null; reste = 0; etat = 'fini'; return true; },
  };
}

// Un fuseau est accepté si le navigateur sait l'afficher. La liste de supportedValuesOf ne suffit pas :
// certains moteurs n'y citent que l'ancien nom (Asia/Calcutta pour Asia/Kolkata).
export function fuseauAffichable(fuseau) {
  if (!/^[A-Za-z]+(\/[\w+-]+)+$/.test(fuseau)) return false;
  try { new Intl.DateTimeFormat('en-GB', { timeZone: fuseau }); return true; } catch { return false; }
}
