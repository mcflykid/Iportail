import { DatabaseSync } from 'node:sqlite';
import { PAS } from './stockage.js';
import { demoServeur } from '../prive/sources/serveurs.js';

const MESURES = [
  { id: 'nexus', nom: 'Serveur', champs: [['cpu', 'CPU'], ['memoire', 'RAM']], unite: '%' },
  { id: 'synology', nom: 'Synology', champs: [['nas_volume', 'Disque']], unite: '%' },
];
const JOUR = 24 * 60 * 60 * 1000;
const nombreBorne = (v, min, max) => Number.isFinite(v) && v >= min && v <= max ? v : null;
const pct = (v) => nombreBorne(v, 0, 100);
const temp = (v) => nombreBorne(v, -40, 150);
const borneReleve = (date) => Math.floor(date / PAS) * PAS;

function mesuresHistoriques(lignes) {
  const points = new Map();
  for (const { date, valeurs } of lignes) {
    try {
      const mesures = JSON.parse(valeurs);
      if (mesures && typeof mesures === 'object' && !Array.isArray(mesures)) points.set(borneReleve(date), mesures);
    } catch { /* Une mesure abîmée laisse un trou dans la courbe. */ }
  }
  return points;
}

function presenterMachine({ id, nom }, carte, precedent, maintenant) {
  const mesures = new Map((carte?.mesures ?? []).map((m) => [m.libelle, m]));
  const lire = (libelle) => mesures.get(libelle)?.valeur;
  const nexus = id === 'nexus';
  const disques = (carte?.volumes ?? []).flatMap(({ total, utilise }) => total > 0 && Number.isFinite(utilise)
    && pct(100 * utilise / total) !== null ? [100 * utilise / total] : []);
  const section = carte?.sections?.find(({ titre }) => titre === 'Espace disque')?.mesures?.[0]?.valeur;
  const cpu = pct(lire('Processeur')) ?? (nexus ? pct(precedent.cpu) : null);
  const memoire = pct(lire('RAM')) ?? (nexus ? pct(precedent.memoire) : null);
  const disque = nexus ? pct(precedent.volume) ?? pct(section)
    : disques.length ? Math.max(...disques) : pct(section) ?? pct(precedent.nas_volume);
  const thermometre = mesures.get(nexus ? 'Temp. CPU' : 'Temp. NAS') ?? mesures.get('Temp.');
  const temperature = temp(thermometre?.valeur) ?? temp(nexus ? precedent.temperature : precedent.t_synology);
  const demarrage = nombreBorne(lire('Démarrage'), 0, maintenant);
  const duree = demarrage === null ? null : Math.floor((maintenant - demarrage) / 1000);
  const etats = [thermometre?.etat, mesures.get('RAID')?.etat, ...(carte?.volumes ?? []).map(({ etat }) => etat)];
  const disponible = [cpu, memoire, disque, temperature, duree].some(Number.isFinite);
  const etat = etats.includes('erreur') || (!nexus && precedent.nas_indisponible === 1 && !carte) ? 'erreur'
    : etats.includes('attention') || disque >= 90 || memoire >= 90 || temperature >= 55 ? 'attention'
      : disponible ? 'ok' : 'inconnu';
  return { id, nom, etat, cpu, memoire, disque, temperature, duree };
}

export function presenterMachines(cartes, lignes, maintenant, { historique = false, demo = false } = {}) {
  const releves = mesuresHistoriques(lignes), fin = borneReleve(maintenant);
  const precedent = [...releves].filter(([date]) => date <= fin && date >= fin - 2 * PAS).at(-1)?.[1] ?? {};
  const machines = MESURES.map((machine, i) => presenterMachine(machine, cartes[i], precedent, maintenant));
  if (!historique) return { demo, machines };
  const courbes = Object.fromEntries(MESURES.map(({ id, champs, unite }) => [id, {
    series: champs.map(([, nom]) => ({ nom, unite })),
    points: Array.from({ length: JOUR / PAS }, (_, i) => {
      const date = fin - JOUR + (i + 1) * PAS;
      return { date, valeurs: champs.map(([champ]) => pct(releves.get(date)?.[champ])) };
    }),
  }]));
  return { demo, machines, courbes };
}

export function creerLecteurMachines({ fichier, privees, actif, horloge = Date.now }) {
  return async ({ historique, demonstration }) => {
    const maintenant = horloge();
    const cartes = await Promise.all(MESURES.map(({ id }) => privees.lire('serveur', id)
      .then((carte) => carte?.demo === false ? carte : null).catch(() => null)));
    let lignes = [];
    if (actif) {
      let base;
      try {
        base = new DatabaseSync(fichier, { readOnly: true });
        lignes = base.prepare('SELECT date, valeurs FROM mesures WHERE date BETWEEN ? AND ? ORDER BY date')
          .all(maintenant - (historique ? JOUR : 3 * PAS), maintenant);
      } catch { /* Une base vide ou indisponible ne masque pas les mesures courantes. */ }
      finally { base?.close(); }
    }
    if (demonstration && cartes.every((carte) => !carte) && !lignes.length) return demoMachines(maintenant, historique);
    return presenterMachines(cartes, lignes, maintenant, { historique });
  };
}

export function demoMachines(maintenant = Date.now(), historique = true) {
  const fin = borneReleve(maintenant);
  const lignes = Array.from({ length: 288 }, (_, i) => ({ date: fin - (287 - i) * PAS,
    valeurs: JSON.stringify({ cpu: 28 + 12 * Math.sin(i / 6), memoire: 41 + 5 * Math.cos(i / 12), nas_volume: 52 + i / 240 }) }));
  const exemples = MESURES.map(({ id }, i) => {
    const carte = demoServeur(id);
    carte.mesures.find((m) => m.libelle === 'Démarrage').valeur = maintenant - (2 + i * 3) * JOUR;
    if (id === 'synology') {
      carte.mesures.find((m) => m.libelle === 'Processeur').valeur = 18;
      carte.mesures.find((m) => m.libelle === 'RAM').valeur = 34;
    }
    return carte;
  });
  return presenterMachines(exemples, lignes, maintenant, { historique, demo: true });
}
