// Widgets fournis par un module : leur code reste dans le module et n’est chargé que s’ils sont affichés. Module
// désactivé ou retiré : pas de widget. La carte est rendue tout de suite, le module la remplit ensuite.
import { auNettoyage, creerGroupeMinuteurs, el } from './dom.js';
import { moduleDisponible } from './modules-apps.js';

export const widgetDeModule = (module, chemin, classe) => (w, it) => {
  if (!moduleDisponible(module)) return null;
  const noeud = el('article', { classe: 'carte verre-reflet ' + classe });
  // Les minuteurs et abonnements posés après le chargement s’arrêtent avec la page, comme ceux des autres widgets.
  const groupe = creerGroupeMinuteurs();
  let arrete = false;
  auNettoyage(() => { arrete = true; groupe.arreter(); });
  import(chemin)
    .then((m) => { if (!arrete) groupe.construire(() => m.monter(noeud, w, it)); })
    .catch(() => noeud.append(el('p', { classe: 'media-message', role: 'status', texte: 'Indisponible pour le moment' })));
  return noeud;
};
