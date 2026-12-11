import { api, el, moduleDisponible } from '/app/socle.js';
import { comprendre, executer } from './demandes.js';

// Seule la saisie dans la recherche arrive ici. Le texte du modèle n’a aucun chemin vers ces commandes.
export async function montrerCommande(saisie, zone, fermer, valide) {
  const active = () => valide() && moduleDisponible('maison');
  const appeler = (chemin, options) => active() ? api(chemin, options) : Promise.resolve({ ok: false });
  const [lumieres, scenes] = await Promise.all([appeler('prive/lumieres'), appeler('prive/scenes')]);
  if (!active()) return;
  const lampes = (lumieres.donnees?.elements ?? []).filter(l => l.id && !l.groupe);
  const demande = lumieres.ok && !lumieres.donnees.demo ? comprendre(saisie, {
    lampes, scenes: scenes.ok && !scenes.donnees?.demo ? scenes.donnees?.elements : [],
  }) : null;
  const statut = el('p', { role: 'status', texte: demande?.message ?? demande?.libelle ?? 'Aucune commande disponible pour cette demande.' });
  zone.replaceChildren(statut, fermer);
  if (!demande?.type) return;
  const appliquer = el('button', { type: 'button', texte: demande.confirmer ? 'Confirmer l’extinction de toutes ces lampes' : 'Confirmer la commande',
    async onclick() {
      if (!active() || appliquer.disabled) return;
      appliquer.disabled = true;
      const r = await executer(demande, appeler);
      if (!active()) return;
      statut.textContent = r.message;
      appliquer.remove();
      if (r.annuler) {
        const annuler = el('button', { type: 'button', texte: 'Annuler le changement d’allumage', async onclick() {
          if (!active() || annuler.disabled) return;
          annuler.disabled = true;
          statut.textContent = await r.annuler();
          fermer.focus();
        } });
        fermer.before(annuler);
      }
      fermer.focus();
    } });
  fermer.before(appliquer);
}
