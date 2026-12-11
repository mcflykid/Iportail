import { segmentsDocument as segments } from '../../../server/socle.js';
import { basename } from 'node:path';
export { nomDocumentValide as nomValide, segmentsDocument as segments, CORBEILLE_DOCUMENTS as CORBEILLE } from '../../../server/socle.js';

// Apparence des dossiers (façon app Fichiers d'iPadOS 26) : listes fermées, jamais de valeur libre venue du navigateur.
const COULEURS_DOSSIER = Object.freeze(['bleu', 'rouge', 'orange', 'jaune', 'vert', 'violet', 'rose', 'gris']);
const ICONES_DOSSIER = Object.freeze(['aucune', 'etoile', 'coeur', 'musique', 'film', 'photo', 'document', 'maison', 'jeu', 'telechargement', 'outil']);
const MAX_FAVORIS = 30, MAX_STYLES = 300, MAX_ETIQUETTES = 2000;
const erreur = (statut, message) => Object.assign(new Error(message), { statut });
const joinRel = (dossier, nom) => (dossier ? dossier + '/' : '') + nom;
const parentRel = (rel) => rel.split('/').slice(0, -1).join('/');

export function creerFichiers({ documents, reglages: etat, surChemin = () => {} }) {
  if (!documents) return null;
  let cache;
  async function chargerReglages() {
    if (!etat?.chiffre && cache) return cache;
    const propres = { favoris: [], styles: {}, etiquettes: {} };
    if (!etat) return propres;
    try {
      const brut = await etat.lire();
      for (const f of brut?.favoris ?? []) { try { segments(f); propres.favoris.push(f); } catch { /* entrée ignorée */ } }
      for (const [c, v] of Object.entries(brut?.styles ?? {})) {
        try { segments(c); if (COULEURS_DOSSIER.includes(v?.couleur) && ICONES_DOSSIER.includes(v?.icone)) propres.styles[c] = { couleur: v.couleur, icone: v.icone }; } catch { /* entrée ignorée */ }
      }
      for (const [c, v] of Object.entries(brut?.etiquettes ?? {})) {
        if (Object.keys(propres.etiquettes).length >= MAX_ETIQUETTES) break;
        try { segments(c); if (COULEURS_DOSSIER.includes(v)) propres.etiquettes[c] = v; } catch { /* entrée ignorée */ }
      }
    } catch { /* premier démarrage ou fichier illisible : on repart de zéro */ }
    if (!etat.chiffre) cache = propres;
    return propres;
  }
  const sauverReglages = (propres, avant) => etat?.ecrire(propres, avant);
  const lireReglages = async () => structuredClone(await chargerReglages());
  async function ecrireReglages({ favoris, style, etiquette }) {
    const avant = etat?.revision();
    const g = await chargerReglages();
    if (favoris !== undefined) {
      if (!Array.isArray(favoris) || favoris.length > MAX_FAVORIS) throw erreur(400, 'Favoris invalides.');
      const propres = [];
      for (const f of favoris) {
        if (typeof f !== 'string' || !segments(f).length) throw erreur(400, 'Favori invalide.');
        if ((await documents.infosPartage(f)).type !== 'dossier') throw erreur(400, 'Un favori doit être un dossier.');
        if (!propres.includes(f)) propres.push(f);
      }
      g.favoris = propres;
    }
    if (style !== undefined) {
      if (!style || typeof style !== 'object' || !segments(style.chemin).length) throw erreur(400, 'Dossier invalide.');
      if (!COULEURS_DOSSIER.includes(style.couleur) || !ICONES_DOSSIER.includes(style.icone)) throw erreur(400, 'Style invalide.');
      if ((await documents.infosPartage(style.chemin)).type !== 'dossier') throw erreur(400, 'Ce n’est pas un dossier.');
      if (style.couleur === 'bleu' && style.icone === 'aucune') delete g.styles[style.chemin];       // style par défaut : rien à retenir
      else if (Object.keys(g.styles).length >= MAX_STYLES && !g.styles[style.chemin]) throw erreur(400, 'Trop de dossiers personnalisés.');
      else g.styles[style.chemin] = { couleur: style.couleur, icone: style.icone };
    }
    // Étiquette : une couleur de la liste fermée (ou null pour l'ôter) sur un élément existant ; stockée ici, jamais dans les fichiers.
    if (etiquette !== undefined) {
      if (!etiquette || typeof etiquette !== 'object' || !segments(etiquette.chemin).length) throw erreur(400, 'Élément invalide.');
      if (etiquette.couleur !== null && !COULEURS_DOSSIER.includes(etiquette.couleur)) throw erreur(400, 'Étiquette invalide.');
      await documents.infosPartage(etiquette.chemin);
      if (etiquette.couleur === null) delete g.etiquettes[etiquette.chemin];
      else if (Object.keys(g.etiquettes).length >= MAX_ETIQUETTES && !g.etiquettes[etiquette.chemin]) throw erreur(400, 'Trop d’éléments étiquetés.');
      else g.etiquettes[etiquette.chemin] = etiquette.couleur;
    }
    await sauverReglages(g, avant);
  }
  // Un dossier renommé, déplacé ou mis à la corbeille emporte (ou perd) son style et ses favoris.
  async function reecrireCles(ancien, nouveau) {
    const avant = etat?.revision();
    const g = await chargerReglages();
    const change = (c) => (c === ancien || c.startsWith(ancien + '/') ? (nouveau === null ? null : nouveau + c.slice(ancien.length)) : c);
    g.favoris = g.favoris.map(change).filter((c) => c !== null);
    g.styles = Object.fromEntries(Object.entries(g.styles).flatMap(([c, v]) => { const n = change(c); return n === null ? [] : [[n, v]]; }));
    g.etiquettes = Object.fromEntries(Object.entries(g.etiquettes).flatMap(([c, v]) => { const n = change(c); return n === null ? [] : [[n, v]]; }));
    await Promise.resolve(sauverReglages(g, avant)).catch(() => {});
    try { await surChemin(ancien, nouveau); } catch { /* le suivi des partages ne doit jamais faire échouer l'action */ }
  }
  const { renommer, deplacer, supprimer } = documents;
  const renommerSuivi = async (rel, nom) => { await renommer(rel, nom); await reecrireCles(rel, joinRel(parentRel(rel), nom)); };
  const deplacerSuivi = async (rel, vers) => { await deplacer(rel, vers); await reecrireCles(rel, joinRel(vers, basename(rel))); };
  const supprimerSuivi = async (rel) => { await supprimer(rel); await reecrireCles(rel, null); };
  return { ...documents, renommer: renommerSuivi, deplacer: deplacerSuivi, supprimer: supprimerSuivi, lireReglages, ecrireReglages };
}
