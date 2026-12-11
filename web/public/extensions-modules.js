import { chargerScriptModule } from './chargement-modules.js';
import { cleRecherche } from './bibliotheque.js';
import { el } from './dom.js';
import { lireCsrf } from './connexion.js';
import { moduleDisponible } from './modules-apps.js';

let extensions = new Map();
export function definirExtensionsModules(objet) {
  extensions = new Map(Object.entries(objet ?? {}).filter(([id]) => /^[a-z][a-z0-9-]*$/.test(id)));
  actualiserActionsModules();
}
export const interfaceModule = id => moduleDisponible(id) ? extensions.get(id) : undefined;
export const interfacesModules = () => [...extensions.keys()].filter(moduleDisponible);

const remplir = new WeakMap();
export function actualiserActionsModules() {
  for (const zone of document.querySelectorAll('[data-actions-module]')) remplir.get(zone)?.();
}

// Le contexte contient seulement les données de la vue. L’hôte ignore quels modules proposent des actions.
export function actionsModule(contexte, donnees, saisie, visible = () => true) {
  const zone = el('span', { 'data-actions-module': contexte, hidden: true });
  function afficher() {
    const boutons = [];
    for (const [id, fiche] of extensions) {
      if (!moduleDisponible(id) || !Object.hasOwn(fiche.actions, contexte)) continue;
      const recherche = contexte === 'recherche';
      if (recherche && (!visible(id) || (fiche.moduleRecherche && (!moduleDisponible(fiche.moduleRecherche) || !visible(fiche.moduleRecherche)))
        || !fiche.amorcesRecherche.some(mot => cleRecherche(mot) === cleRecherche(saisie).split(/\s+/)[0]))) continue;
      boutons.push(el('button', { type: 'button', ...(recherche && { classe: 'recherche-action', role: 'option', 'aria-selected': 'false' }), texte: fiche.actions[contexte], 'aria-haspopup': 'dialog',
        async onclick(e) {
          const bouton = e.currentTarget, session = lireCsrf();
          if (!session || session === 'essai' || (recherche && !visible(id))) return;
          try {
            const m = await chargerScriptModule(id, '/app/modules/' + id + '/' + id + '.js');
            if (!bouton.isConnected || !moduleDisponible(id) || session !== lireCsrf()) return;
            const sujet = await donnees();
            if (bouton.isConnected && moduleDisponible(id) && session === lireCsrf()) await m.ouvrirAction(contexte, sujet, bouton);
          } catch { if (bouton.isConnected) zone.append(el('span', { role: 'alert', texte: 'Action indisponible.' })); }
        } }));
    }
    zone.replaceChildren(...boutons);
    zone.hidden = !boutons.length;
  }
  remplir.set(zone, afficher);
  afficher();
  return zone;
}
