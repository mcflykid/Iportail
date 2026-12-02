// Verrouillage progressif après échecs de connexion. Chaque récidive allonge le verrou jusqu’à un plafond ; le temps
// seul le lève, et une source calme pendant 24 h repart du premier palier. Aucun verrou définitif : un tiers ne peut
// pas bloquer durablement le propriétaire (voir docs/superpowers/specs/2026-12-02-verrouillage-echecs-design.md).
const MINUTE = 60_000, HEURE = 60 * MINUTE;

// Par adresse (ou appareil de confiance) : 15 min, 30 min, 1 h… jusqu’à 24 h.
export const PALIERS_ADRESSE = Object.freeze([15, 30, 60, 120, 240, 480, 960, 1440].map((m) => m * MINUTE));
// Pour le compte (échecs répartis) : court, car il peut gêner le propriétaire hors appareil de confiance.
export const PALIERS_COMPTE = Object.freeze([5, 10, 20, 40, 60].map((m) => m * MINUTE));

export function creerVerrouProgressif({ seuil, fenetreMs, paliersMs, oubliMs = 24 * HEURE, horloge = Date.now, maximum = 5000 }) {
  const etats = new Map();
  const lire = (cle, maintenant) => {
    const e = etats.get(cle);
    // Calme depuis plus de 24 h (et plus de verrou en cours) : la source repart de zéro.
    if (e && maintenant - e.dernier > oubliMs && e.jusqua <= maintenant) { etats.delete(cle); return undefined; }
    return e;
  };
  const nettoyer = (maintenant) => {
    if (etats.size <= maximum) return;
    for (const [cle, e] of etats) if (e.jusqua <= maintenant && maintenant - e.dernier > fenetreMs) etats.delete(cle);
  };
  return {
    verifier(cle) {
      const maintenant = horloge();
      const e = lire(cle, maintenant);
      return e && e.jusqua > maintenant ? { ok: false, reessayerMs: e.jusqua - maintenant } : { ok: true };
    },
    // Compte un échec (ou réserve un essai) ; renvoie { verrouille, dureeMs } quand ce dernier déclenche un verrou.
    echec(cle) {
      const maintenant = horloge();
      const e = lire(cle, maintenant) ?? { echecs: [], palier: 0, jusqua: 0, dernier: maintenant };
      e.dernier = maintenant;
      e.echecs = [...e.echecs.filter((date) => maintenant - date < fenetreMs), maintenant];
      etats.set(cle, e);
      nettoyer(maintenant);
      if (e.echecs.length < seuil) return { verrouille: false };
      const dureeMs = paliersMs[Math.min(e.palier, paliersMs.length - 1)];
      e.palier += 1;
      e.jusqua = maintenant + dureeMs;
      e.echecs = [];
      return { verrouille: true, dureeMs };
    },
    // Une réussite efface l’historique de la source (son propre appareil ou sa propre adresse).
    reussite(cle) { etats.delete(cle); },
    jusqua(cle) {
      const maintenant = horloge();
      const e = lire(cle, maintenant);
      return e && e.jusqua > maintenant ? e.jusqua : null;
    },
  };
}
