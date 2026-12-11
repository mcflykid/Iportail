// Configuration facultative des nouveaux widgets. Les types historiques conservent leur validation propre.
export const TYPES_WIDGET = Object.freeze(['prive-services', 'prive-machines', 'horloge', 'meteo', 'lecture', 'sorties', 'disques', 'media-recents', 'media-livres', 'media-classement', 'media-historique', 'prive-conteneurs', 'prive-conteneurs-sante', 'prive-conteneur', 'prive-appareil', 'prive-telechargements', 'prive-lectures', 'prive-lumieres', 'prive-consommation', 'prive-camera', 'prive-catalogue', 'actualites', 'prive-actualites', 'prive-activite', 'musique']);
const reserve = id => TYPES_WIDGET.includes(id) || id === 'vitrine' || id === 'prive-service' || id.startsWith('prive-stats-');
const idValide = v => typeof v === 'string' && !Object.hasOwn(Object.prototype, v) && /^[a-z][a-z0-9-]{0,47}$/.test(v);
function lireFormats(formats) {
  if (!Array.isArray(formats) || !formats.length || formats.length > 16 || formats.some(t =>
    !Array.isArray(t) || t.length !== 2 || !t.every(Number.isInteger) || t[0] < 1 || t[0] > 14 || t[1] < 1 || t[1] > 7)) throw new Error();
  return formats;
}
export function modeleWidget(w) {
  if (w.formats === undefined && w.variantes === undefined) return {};
  if (!idValide(w.id) || !w.nom?.trim() || w.nom.length > 60 || reserve(w.id)) throw new Error();
  if (w.alias !== undefined && (!Array.isArray(w.alias) || w.alias.length > 4
    || w.alias.some(id => !idValide(id) || reserve(id)) || new Set([w.id, ...w.alias]).size !== w.alias.length + 1)) throw new Error();
  const variantes = w.variantes ?? [];
  if (!Array.isArray(variantes) || variantes.length > 16 || new Set(variantes.map(v => v.id)).size !== variantes.length) throw new Error();
  return { nom: w.nom.trim(), formats: lireFormats(w.formats), variantes: variantes.map(v => {
    if (!idValide(v.id) || !v.nom?.trim() || v.nom.length > 60) throw new Error();
    return { id: v.id, nom: v.nom.trim(), formats: lireFormats(v.formats) };
  }) };
}

export function lirePlacementModule(w, label, declaration, ancien, lectureHistorique) {
  if (!label || !idValide(w?.type)) return null;
  const memeProprietaire = w.module === undefined || declaration?.module === w.module;
  const modele = memeProprietaire && declaration?.formats && declaration;
  // La disparition du paquet ne doit pas invalider une disposition enregistrée.
  const connu = idValide(w.module) && (lectureHistorique || (ancien?.module === w.module && ancien.type === w.type));
  if (!modele && !connu) return null;
  const config = w.config ?? {};
  if (typeof config !== 'object' || Array.isArray(config) || !Object.keys(config).every(k => k === 'variante')) return null;
  if (config.variante !== undefined && (!idValide(config.variante) || (modele && !modele.variantes.some(v => v.id === config.variante)))) return null;
  return { type: w.type, label, config: config.variante ? { variante: config.variante } : {}, module: modele?.module ?? w.module };
}
