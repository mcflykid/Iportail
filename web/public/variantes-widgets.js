// Variantes d'un widget : liste des choix rapides et configuration correspondante (tâche 137).
// Module pur (sans DOM) : l'éditeur, le menu contextuel et les tests partagent les mêmes règles.
// Le serveur revalide tout : ces règles ne font que proposer des choix qu'il acceptera.
import { FUSEAU_DEFAUT, NOMS_SERVEURS, VARIANTES_WIDGETS, VILLES_DEFAUT } from './widgets-variantes.js';
import { FORMATS_WIDGETS } from './formats-widgets.js';
import { formatsAppareil } from './services-modele.js';

// Appareils dont la carte « classique » (type prive-appareil) peut passer à une variante riche (type prive-serveur).
const APPAREILS_AVEC_VARIANTES = Object.freeze(['freebox', 'synology']);

// Le widget a-t-il une liste de variantes à proposer ? Renvoie { actuelle, options: [{ id, nom, tailles }] } ou null.
// `id` vaut '' pour la présentation d'origine (sans variante).
export function variantesDuWidget(widget) {
  if (!widget?.type || !widget.config) return null;
  const { type, config } = widget;
  const dediees = (filtre) => Object.entries(VARIANTES_WIDGETS[type === 'prive-appareil' ? 'prive-serveur' : type] ?? {}).filter(([, v]) => filtre(v))
    .map(([id, v]) => ({ id, nom: v.nom, tailles: v.tailles }));
  if (type === 'horloge') {
    return { actuelle: config.variante ?? '', options: [
      { id: '', nom: config.style === 'numerique' ? 'Numérique (historique)' : 'Cadran selon le thème',
        tailles: [[2, 2]] },   // seul le cadran a un format moyen : l'horloge numérique (style historique ou par défaut) reste petite
      ...dediees(() => true)] };
  }
  if (type === 'meteo') {
    return { actuelle: config.variante ?? '', options: [
      { id: '', nom: 'Selon la taille', tailles: [[2, 2], [4, 2], [4, 4]] }, ...dediees(() => true)] };
  }
  if (type === 'disques') {
    return { actuelle: config.variante ?? '', options: [
      { id: '', nom: 'Carte classique', tailles: FORMATS_WIDGETS.disques }, ...dediees(() => true)] };
  }
  if (type === 'prive-serveur' && Object.hasOwn(NOMS_SERVEURS, config.machine)) {
    return { actuelle: config.variante ?? '', options: [
      { id: '', nom: 'Carte classique', tailles: FORMATS_WIDGETS['prive-serveur'] },
      ...dediees((v) => v.machine === config.machine)] };
  }
  if (type === 'prive-appareil' && APPAREILS_AVEC_VARIANTES.includes(config.appareil)) {
    return { actuelle: '', options: [
      { id: '', nom: 'Carte classique', tailles: formatsAppareil(config.appareil) },
      ...dediees((v) => v.machine === config.appareil)] };
  }
  return null;
}

// Même taille si la variante l'accepte ; sinon la plus proche (même largeur d'abord, hauteur la plus voisine), sinon la première.
export function tailleAdaptee(tailles, courante, colonnesMax = Infinity) {
  const valides = tailles.filter(([w]) => w <= colonnesMax);
  if (!valides.length) return null;
  if (courante && valides.some(([w, h]) => w === courante.w && h === courante.h)) return [courante.w, courante.h];
  if (!courante) return valides[0];
  const proche = (liste) => liste.toSorted((a, b) => Math.abs(a[1] - courante.h) - Math.abs(b[1] - courante.h))[0];
  const memeLargeur = valides.filter(([w]) => w === courante.w);
  return proche(memeLargeur.length ? memeLargeur : valides);
}

const sansVariante = (c) => { const r = { ...c }; delete r.variante; return r; };

// Nouveau { type, config } du widget pour la variante demandée, ou null si la variante n'existe pas pour lui.
// Les clés étrangères à la variante (par exemple « app », l'app ouverte au clic) sont conservées.
export function configPourVariante(widget, id) {
  const liste = variantesDuWidget(widget);
  if (!liste || !liste.options.some((o) => o.id === id)) return null;
  const { type, config } = widget;
  const reste = sansVariante(config);
  if (type === 'horloge') {
    delete reste.fuseau; delete reste.fuseaux; delete reste.style;
    const fuseauAvant = config.fuseau ?? config.fuseaux?.[0];
    if (!id) return { type, config: { ...reste, ...(fuseauAvant ? { fuseau: fuseauAvant } : {}),
      style: config.variante === 'numerique' ? 'numerique' : 'analogique' } };
    if (id === 'mondiale') return { type, config: { ...reste, variante: id, fuseaux: config.fuseaux?.length >= 3 ? [...config.fuseaux] : [...VILLES_DEFAUT] } };
    const fuseau = id === 'ville' && (!fuseauAvant || fuseauAvant === 'UTC') ? FUSEAU_DEFAUT : fuseauAvant;
    return { type, config: { ...reste, variante: id, ...(fuseau ? { fuseau } : {}) } };
  }
  if (type === 'meteo') return { type, config: id ? { ...reste, variante: id } : reste };
  if (type === 'disques') return { type, config: { ...reste, source: id || config.source || 'nexus', ...(id ? { variante: id } : {}) } };
  if (type === 'prive-serveur') return { type, config: id ? { ...reste, variante: id } : reste };
  if (type === 'prive-appareil') {
    if (!id) return { type, config };
    const { appareil, ...autres } = reste;
    return { type: 'prive-serveur', config: { ...autres, machine: appareil, variante: id } };
  }
  return null;
}
