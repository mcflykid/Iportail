// Contributions déclaratives des modules au portail : pages de réglages et types de notifications.
const ID = /^[a-z][a-z0-9-]{0,39}$/;
const MOTS_MAX = 12;
const REGLAGES_MAX = 8;
const NOTIFICATIONS_MAX = 24;
const DETAIL_MAX = 160;
const normalisees = new WeakSet();
const projections = new WeakSet();
const objet = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
  && Reflect.ownKeys(v).every((cle) => typeof cle === 'string' && Object.hasOwn(Object.getOwnPropertyDescriptor(v, cle) ?? {}, 'value'));
const texte = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const clefs = (v, admises) => Reflect.ownKeys(v).every((cle) => typeof cle === 'string' && admises.includes(cle));

function reglageValide(module, contribution) {
  return objet(contribution) && clefs(contribution, ['id', 'titre', 'motsCles', 'portee', 'entree', 'cible'])
    && ID.test(contribution.id ?? '') && texte(contribution.titre, 60)
    && Array.isArray(contribution.motsCles) && contribution.motsCles.length <= MOTS_MAX
    && contribution.motsCles.every((mot) => texte(mot, 40))
    && contribution.portee === module.portee && contribution.entree === module.id
    && (!Object.hasOwn(contribution, 'cible') || contribution.cible === 'reglages');
}

function detailValide(detail) {
  if (detail === null) return true;
  return objet(detail) && clefs(detail, ['type', 'max']) &&
    (detail.type === 'texte' && Number.isInteger(detail.max) && detail.max >= 1 && detail.max <= DETAIL_MAX
      || detail.type === 'nombre' && Number.isSafeInteger(detail.max) && detail.max >= 0 && detail.max <= 1_000_000);
}

function notificationValide(contribution, idModule) {
  return objet(contribution) && clefs(contribution, ['type', 'libelle', 'destination', 'detail'])
    && ID.test(contribution.type ?? '') && texte(contribution.libelle, 60)
    && contribution.destination === idModule && detailValide(contribution.detail);
}

// Normalise un manifeste isolé. Un résultat nul signifie « contribution absente » ; l'app reste valide et sa projection
// ne peut pas échouer à cause d'un champ facultatif invalide.
export function normaliserContributionsModule(module) {
  try {
    if (!objet(module) || !ID.test(module.id ?? '') || !['publique', 'privee'].includes(module.portee)) return null;
    const sourcesReglages = module.reglages ?? [], sourcesNotifications = module.notifications ?? [];
    if (!Array.isArray(sourcesReglages) || sourcesReglages.length > REGLAGES_MAX
      || !Array.isArray(sourcesNotifications) || sourcesNotifications.length > NOTIFICATIONS_MAX) return null;
    const reglages = [], idsReglages = new Set();
    for (const declaration of sourcesReglages) {
      if (!reglageValide(module, declaration) || idsReglages.has(declaration.id)) return null;
      idsReglages.add(declaration.id);
      reglages.push(Object.freeze({ id: declaration.id, titre: declaration.titre.trim(),
        motsCles: Object.freeze(declaration.motsCles.map((mot) => mot.trim())), portee: declaration.portee,
        entree: declaration.entree, ...(declaration.cible && { cible: declaration.cible }) }));
    }
    const notifications = {};
    for (const declaration of sourcesNotifications) {
      if (!notificationValide(declaration, module.id) || Object.hasOwn(notifications, declaration.type)) return null;
      notifications[declaration.type] = Object.freeze({ type: declaration.type, libelle: declaration.libelle.trim(),
        destination: module.id, detail: declaration.detail ? Object.freeze({ ...declaration.detail }) : null });
    }
    const resultat = Object.freeze({ module: module.id, reglages: Object.freeze(reglages), notifications: Object.freeze(notifications) });
    normalisees.add(resultat);
    return resultat;
  } catch { return null; }
}

export const contributionsModuleNormalisees = (valeur, id) => normalisees.has(valeur) && (id === undefined || valeur.module === id);
export const projectionContributionsModulesNormalisee = (valeur) => projections.has(valeur);
export const projectionContributionsVide = () => {
  const resultat = Object.freeze({ reglages: Object.freeze([]), notifications: Object.freeze({}) });
  projections.add(resultat);
  return resultat;
};

// Projette seulement les modules actifs et la portée permise. Les types en collision sont écartés pour tous les propriétaires.
export function creerContributionsModules(manifestes, idsActifs, { role = 'prive', journal = () => {} } = {}) {
  const reglages = [], notifications = {}, types = new Map();
  if (!['public', 'prive'].includes(role) || !manifestes || typeof manifestes.get !== 'function' || !Array.isArray(idsActifs)) {
    return projectionContributionsVide();
  }
  for (const id of new Set(idsActifs)) {
    const module = manifestes.get(id);
    if (!module || role === 'public' && module.portee !== 'publique') continue;
    const contribution = Object.hasOwn(module, 'contributions')
      ? contributionsModuleNormalisees(module.contributions, id) ? module.contributions : null
      : normaliserContributionsModule(module);
    if (!contribution) { try { journal('[modules] Contributions invalides pour le module ' + id + '.'); } catch { /* Le refus ne bloque pas la projection. */ } continue; }
    if (role !== 'public' || module.portee === 'publique') reglages.push(...contribution.reglages.map((entree) => Object.freeze({ module: id, ...entree })));
    if (Object.keys(contribution.notifications).length) notifications[id] = { ...contribution.notifications };
    for (const type of Object.keys(contribution.notifications)) types.set(type, (types.get(type) ?? 0) + 1);
  }
  for (const [id, declarations] of Object.entries(notifications)) {
    for (const type of Object.keys(declarations)) if (types.get(type) > 1) delete declarations[type];
    if (!Object.keys(declarations).length) delete notifications[id];
    else Object.freeze(declarations);
  }
  const resultat = Object.freeze({ reglages: Object.freeze(reglages), notifications: Object.freeze(notifications) });
  projections.add(resultat);
  return resultat;
}

// Ferme le périmètre d'émission d'une app : type déclaré, détail primitif et longueur ou magnitude plafonnée.
export function notifierModule(id, declarations, notifier) {
  if (!ID.test(id) || !objet(declarations) || typeof notifier !== 'function') throw new TypeError('Contributeur de notifications invalide.');
  return (type, detail = null) => {
    if (typeof type !== 'string' || !Object.hasOwn(declarations, type)) return false;
    const declaration = declarations[type];
    if (!objet(declaration) || declaration.destination !== id || declaration.type !== type) return false;
    const schema = declaration.detail;
    if (schema === null) {
      if (detail !== null && detail !== undefined) return false;
    } else if (schema?.type === 'texte') {
      if (typeof detail !== 'string' || detail.length > schema.max || /[\u0000-\u001f\u007f]/.test(detail)) return false;
    } else if (schema?.type === 'nombre') {
      if (!Number.isSafeInteger(detail) || detail < 0 || detail > schema.max) return false;
    } else return false;
    try { return notifier(type, detail ?? null) !== false; } catch { return false; }
  };
}
