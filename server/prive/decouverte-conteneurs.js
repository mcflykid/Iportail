// Découverte des conteneurs : propose d'ajouter à l'accueil un conteneur qui tourne sans widget.
// Lecture seule côté Docker : la liste vient du cache déjà alimenté par le proxy de lecture (aucun appel de plus).
// Rien n'est ajouté ici : l'administrateur accepte dans l'interface, qui pose le widget par l'édition de l'accueil.
// Un refus est mémorisé par NOM de conteneur (stable), jamais par identifiant éphémère. La liste vit dans le coffre,
// donc dans l'export et l'import par phrase de passe, avec les mêmes bornes et la même validation.
import { cheminsDonnees } from '../chemins-donnees.js';
import { synchroniserDossier } from '../stockage/reprise-coffre.js';
import { SERVICES_PRIVES } from '../disposition.js';
import { repondreJson, repondreErreur, lireJson } from '../securite.js';

export const CLE_DECOUVERTE = 'DECOUVERTE_CONTENEURS_REFUS';
const NOM = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;
const HOME_ASSISTANT = /^home-?assistant\d*$/i;
const REFUS_MAX = 200;
const PROPOSITIONS_MAX = 50;
const LIMITE_REFUS = 24 * 1024;
export const LIMITE_REFUS_ENCODEE = Math.ceil(LIMITE_REFUS / 3) * 4;

const serviceDuConteneur = (nom) => nom === 'cloudflare' ? 'cloudflared' : SERVICES_PRIVES.includes(nom) ? nom : '';
const nomValide = (nom) => typeof nom === 'string' && NOM.test(nom);

// Contenu strict : { version: 1, refuses: [noms valides, sans doublon, 200 au plus] }, rien d'autre.
function analyserRefus(valeur) {
  if (typeof valeur !== 'string' || valeur.length > LIMITE_REFUS_ENCODEE) return null;
  const octets = Buffer.from(valeur, 'base64');
  if (octets.length > LIMITE_REFUS || octets.toString('base64') !== valeur) return null;
  try {
    const { version, refuses, ...autres } = JSON.parse(octets.toString('utf8'));
    return version === 1 && !Object.keys(autres).length && Array.isArray(refuses) && refuses.length <= REFUS_MAX
      && refuses.every(nomValide) && new Set(refuses).size === refuses.length ? refuses : null;
  } catch { return null; }
}
export const refusEncodesValides = (valeur) => analyserRefus(valeur) !== null;

export function creerDecouverteConteneurs({ coffre, dossier, lireNoms, lireSuivis, lireEtiquetes = () => [] }) {
  const lireRefus = () => analyserRefus(coffre.lire(CLE_DECOUVERTE)) ?? [];
  function ecrireRefus(refuses) {
    coffre.ecrire(CLE_DECOUVERTE, Buffer.from(JSON.stringify({ version: 1, refuses })).toString('base64'));
    synchroniserDossier(cheminsDonnees(dossier).coffre);
  }

  // Conteneurs en marche, sans widget, non refusés ; ceux déjà proposés par étiquette restent dans leur propre groupe.
  async function proposer() {
    const noms = await lireNoms();
    if (!noms) return { disponible: false, propositions: [], refuses: 0 };
    const etiquetes = await Promise.resolve().then(lireEtiquetes).catch(() => []);
    const exclus = new Set([...lireRefus(), ...lireSuivis(), ...etiquetes.map(({ id }) => id)]);
    const propositions = noms.filter(({ nom, etat }) => etat === 'running' && nomValide(nom) && !HOME_ASSISTANT.test(nom) && !exclus.has(nom))
      .map(({ nom }) => ({ nom, service: serviceDuConteneur(nom) }))
      .sort((a, b) => a.nom.localeCompare(b.nom, 'fr')).slice(0, PROPOSITIONS_MAX);
    return { disponible: true, propositions, refuses: lireRefus().length };
  }

  return {
    proposer,
    // Accepter ne sert qu'à vérifier que la proposition existe toujours : le widget est posé par l'interface, avec session et jeton.
    async accepter(nom) {
      const { propositions } = await proposer();
      return propositions.find((p) => p.nom === nom) ?? null;
    },
    refuser(nom) {
      if (!nomValide(nom)) return false;
      const refuses = lireRefus();
      if (!refuses.includes(nom)) ecrireRefus([...refuses, nom].slice(-REFUS_MAX));
      return true;
    },
    reinitialiser() { ecrireRefus([]); },
  };
}

// Route privée /admin/api/prive/decouverte-conteneurs[/accepter|refuser|reinitialiser].
// La session, l'origine exacte et le jeton CSRF sont vérifiés en amont par le routeur privé.
export async function repondreDecouverte(decouverte, req, res, action, parametres) {
  const cache = { 'Cache-Control': 'no-store' };
  if (req.method !== (action ? 'POST' : 'GET')) { res.setHeader('Allow', action ? 'POST' : 'GET'); return repondreErreur(res, 405); }
  if (parametres.size) return repondreErreur(res, 400);
  try {
    if (!action) return repondreJson(res, 200, await decouverte.proposer(), cache);
    const corps = await lireJson(req, 512);
    if (action === 'reinitialiser') {
      decouverte.reinitialiser();
      return repondreJson(res, 200, { ok: true }, cache);
    }
    if (!corps || typeof corps !== 'object' || Object.keys(corps).some((cle) => cle !== 'nom') || typeof corps.nom !== 'string') return repondreErreur(res, 400);
    if (action === 'refuser') return decouverte.refuser(corps.nom) ? repondreJson(res, 200, { ok: true }, cache) : repondreErreur(res, 400);
    const proposition = await decouverte.accepter(corps.nom);
    return proposition ? repondreJson(res, 200, { proposition }, cache) : repondreErreur(res, 404);
  } catch (e) { return repondreErreur(res, e?.statut === 400 || e?.statut === 413 ? e.statut : 503); }
}
