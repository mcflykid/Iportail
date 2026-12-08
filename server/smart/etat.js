// Dernier relevé SMART connu du portail (#753). Le superviseur (root) envoie les sorties brutes de smartctl par le canal
// IPC du processus ; le portail, sans privilège, les valide et les analyse ici. Rien n'est écrit sur disque.
import { NOM_DISQUE, analyserSortie, resumerDisques } from './analyse.js';
import { LIMITES_SMART } from './collecteur.js';

const MOTIFS_COLLECTE = ['delai', 'taille', 'lancement'];

export function creerEtatSmart({ active = false } = {}) {
  let releve = null, disques = new Map();
  return {
    recevoir(message) {
      const m = message !== null && typeof message === 'object' ? message : null;
      if (m?.type !== 'smart' || !Number.isSafeInteger(m.releve) || m.releve < 0 || !Array.isArray(m.disques)
        || m.disques.length > LIMITES_SMART.disques) return false;
      const lus = new Map();
      for (const x of m.disques) {
        if (x === null || typeof x !== 'object' || typeof x.nom !== 'string' || !NOM_DISQUE.test(x.nom) || lus.has(x.nom)) continue;
        const d = { ...analyserSortie(typeof x.sortie === 'string' ? x.sortie : null, x.nom), releve: m.releve };
        if (x.sortie === null && MOTIFS_COLLECTE.includes(x.motif)) d.motif = x.motif;
        // Disque en veille (non réveillé) : son dernier relevé connu reste affiché, signalé comme tel.
        const avant = disques.get(x.nom);
        lus.set(x.nom, d.etat === 'veille' && avant && avant.etat !== 'veille' ? { ...avant, veille: true } : d);
      }
      releve = m.releve;
      disques = lus;
      return true;
    },
    // disponible : false quand l'option SMART n'est pas activée ; la fonction est alors absente de l'interface.
    lire() {
      if (!active) return { disponible: false };
      const liste = [...disques.values()];
      return { disponible: true, releve, disques: liste, resume: resumerDisques(liste) };
    },
  };
}

// Le superviseur signale le canal par IPORTAIL_SMART_CANAL=1. Le canal ne retient pas le processus (unref).
export function etatSmartProcessus(env = process.env, processus = process) {
  const actif = env.IPORTAIL_SMART_CANAL === '1' && typeof processus.send === 'function';
  const etat = creerEtatSmart({ active: actif });
  if (actif) {
    processus.on('message', (m) => { etat.recevoir(m); });
    processus.channel?.unref?.();
  }
  return etat;
}
