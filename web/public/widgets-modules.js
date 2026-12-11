// Widgets fournis par un module : leur code reste dans le module et n’est chargé que s’ils sont affichés. Module
// désactivé ou retiré : pas de widget. Le socle dessine le cadre tout de suite, le module le remplit ensuite.
import { chargerScriptModule } from './chargement-modules.js';
import { auNettoyage, creerGroupeMinuteurs, el } from './dom.js';
import { chargerFeuille } from './feuilles.js';
import { moduleDisponible, widgetDuModule } from './modules-apps.js';
import { construireAvecSourcesReelles, suiviSourcesCourant } from './rafraichissement.js';
import { cadreWidget } from './visualisation.js';

// feuille : portail/<id>.css du module, attendue avant le premier rendu pour ne jamais montrer un widget sans son style.
export const widgetDeModule = (module, chemin, classe, feuille) => (w, it) => {
  if (!moduleDisponible(module) || (w?.module && w.module !== module)) return null;
  const noeud = cadreWidget(classe);
  // Les minuteurs et abonnements posés après le chargement s’arrêtent avec la page, comme ceux des autres widgets.
  const groupe = creerGroupeMinuteurs();
  // L’aperçu de la galerie suit les sources lues à la construction : le suivi est repris quand le module arrive.
  const suivi = suiviSourcesCourant();
  let arrete = false;
  auNettoyage(() => { arrete = true; groupe.arreter(); });
  Promise.all([chargerScriptModule(module, chemin), feuille ? chargerFeuille(feuille) : null])
    .then(([m]) => { if (!arrete && moduleDisponible(module)) groupe.construire(() => construireAvecSourcesReelles(() => m.monter(noeud, w, it), suivi)); })
    .catch(() => { if (!arrete && moduleDisponible(module)) noeud.append(el('p', { classe: 'media-message', role: 'status', texte: 'Indisponible pour le moment' })); });
  return noeud;
};

// Widget déclaré dans le manifeste d’une app (« widgets ») : portail/widgets/<id>.js, sous son identifiant de placement.
export function widgetDeclare(type) {
  const declaration = widgetDuModule(type);
  return declaration && widgetDeModule(declaration.module, declaration.script, '', declaration.feuille);
}
