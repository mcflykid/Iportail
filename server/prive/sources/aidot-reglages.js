import { adresseAiDotLocale } from './aidot.js';
import { identifiantMaison } from './energie-maison.js';
import { lireConfigurationGroupes } from './lumieres.js';

const CLE = 'AIDOT_CONFIGURATION_TOKEN';
const ID = /^[a-zA-Z0-9_-]{1,80}$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const erreur = (statut) => Object.assign(new Error('Configuration des lumières refusée.'), { statut });
const libelle = (v) => typeof v === 'string' && v.trim() && v.length <= 60 && !/[\u0000-\u001f\u007f]/.test(v);
const pieceValidee = (v) => libelle(v) && v.trim().length <= 60;
const groupeAiDot = (g) => Array.isArray(g?.membres) && g.membres.some((id) => typeof id === 'string' && id.startsWith('aidot:'));

export function configurationAiDot(coffre) {
  try { return JSON.parse(coffre?.lire(CLE) ?? '{}'); } catch { return {}; }
}

export function creerReglagesAiDot(coffre, env) {
  async function initialiser() {
    const enregistree = configurationAiDot(coffre);
    let adresses = enregistree.adresses;
    if (!adresses) {
      try { adresses = JSON.parse(env.AIDOT_ADRESSES ?? '{}'); } catch { adresses = {}; }
    }
    adresses = Object.fromEntries(Object.entries(adresses ?? {}).filter(([id, ip]) => ID.test(id) && adresseAiDotLocale(ip)));
    const groupes = enregistree.groupes ?? await lireConfigurationGroupes(env);
    const pieces = Object.fromEntries(Object.entries(enregistree.pieces ?? {})
      .filter(([id, piece]) => ID.test(id) && pieceValidee(piece)).map(([id, piece]) => [id, piece.trim()]));
    return { adresses, groupes: Array.isArray(groupes) ? groupes : [], pieces };
  }
  return {
    async lister(appareils) {
      const { adresses, groupes, pieces } = await initialiser();
      return {
        appareils: appareils.map((a) => ({ id: identifiantMaison('aidot:' + a.id), nom: a.nom, produit: a.produit,
          adresseRenseignee: Object.hasOwn(adresses, a.id), pieceFournisseur: pieceValidee(a.piece) ? a.piece.trim() : '',
          piece: pieces[a.id] ?? (pieceValidee(a.piece) ? a.piece.trim() : ''), piecePersonnalisee: Object.hasOwn(pieces, a.id) })),
        groupes: groupes.filter(groupeAiDot)
          .map(({ slug, nom, piece, membres }) => ({ slug, nom, piece, membres: membres.map(identifiantMaison) })),
      };
    },
    async enregistrer(entree, appareils) {
      const version = coffre.version();
      const configuration = await initialiser();
      if (coffre.version() !== version) throw erreur(409);
      const ids = new Set(appareils.map((a) => a.id));
      const aliases = new Map(appareils.map((a) => [identifiantMaison('aidot:' + a.id), a.id]));
      const identifier = (id) => aliases.get(id) ?? (ids.has(id) ? id : undefined);
      if (!entree || typeof entree !== 'object') throw erreur(400);
      if (entree.action === 'adresse') {
        const { adresse } = entree;
        const id = identifier(entree.id);
        if (!id || !adresseAiDotLocale(adresse)) throw erreur(400);
        configuration.adresses[id] = adresse;
      } else if (entree.action === 'piece') {
        const id = identifier(entree.id), piece = entree.piece;
        if (!id || !pieceValidee(piece)) throw erreur(400);
        configuration.pieces[id] = piece.trim();
      } else if (entree.action === 'supprimer-piece') {
        const id = identifier(entree.id);
        if (!id || !Object.hasOwn(configuration.pieces, id)) throw erreur(400);
        delete configuration.pieces[id];
      } else if (entree.action === 'groupe') {
        const { slug, nom, piece } = entree;
        const membres = Array.isArray(entree.membres) && entree.membres.length <= 12 ? entree.membres.map(identifier) : null;
        if (!SLUG.test(slug ?? '') || !libelle(nom) || !libelle(piece) ||
            !Array.isArray(membres) || membres.length < 2 || membres.length > 12 || new Set(membres).size !== membres.length ||
            membres.some((id) => typeof id !== 'string' || !ids.has(id))) throw erreur(400);
        const groupe = { slug, nom: nom.trim(), piece: piece.trim(), membres: membres.map((id) => 'aidot:' + id) };
        const index = configuration.groupes.findIndex((g) => g?.slug === slug);
        if (index >= 0) configuration.groupes[index] = groupe; else configuration.groupes.push(groupe);
      } else if (entree.action === 'supprimer-groupe') {
        const { slug } = entree;
        if (typeof slug !== 'string' || !SLUG.test(slug)) throw erreur(400);
        const index = configuration.groupes.findIndex((g) => g?.slug === slug && groupeAiDot(g));
        if (index < 0) throw erreur(400);
        configuration.groupes.splice(index, 1);
      } else throw erreur(400);
      const valeur = JSON.stringify(configuration);
      if (valeur.length > 2048) throw erreur(400);
      coffre.ecrire(CLE, valeur);
    },
  };
}
