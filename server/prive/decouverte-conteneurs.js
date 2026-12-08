// Découverte des conteneurs : propose d'ajouter à l'accueil un conteneur qui tourne sans widget.
// Lecture seule côté Docker : la liste vient du cache déjà alimenté par le proxy de lecture (aucun appel de plus).
// Rien n'est ajouté ici : l'administrateur accepte dans l'interface, qui pose le widget par l'édition de l'accueil.
// Un refus est mémorisé par NOM de conteneur (stable), jamais par identifiant éphémère, dans un petit fichier privé.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { SERVICES_PRIVES } from '../disposition.js';

const NOM = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;
const HOME_ASSISTANT = /^home-?assistant\d*$/i;
const REFUS_MAX = 200;
const PROPOSITIONS_MAX = 50;
const LIMITE_FICHIER = 16 * 1024;

const serviceDuConteneur = (nom) => nom === 'cloudflare' ? 'cloudflared' : SERVICES_PRIVES.includes(nom) ? nom : '';
const nomValide = (nom) => typeof nom === 'string' && NOM.test(nom);

export function creerDecouverteConteneurs({ fichier, lireNoms, lireSuivis, lireEtiquetes = () => [] }) {
  function lireRefus() {
    try {
      const contenu = readFileSync(fichier);
      if (contenu.length > LIMITE_FICHIER) return [];
      const refuses = JSON.parse(contenu.toString('utf8'))?.refuses;
      return Array.isArray(refuses) ? [...new Set(refuses.filter(nomValide))].slice(0, REFUS_MAX) : [];
    } catch { return []; }
  }
  function ecrireRefus(refuses) {
    mkdirSync(dirname(fichier), { recursive: true, mode: 0o700 });
    const temporaire = fichier + '.tmp';
    writeFileSync(temporaire, JSON.stringify({ version: 1, refuses }), { mode: 0o600 });
    renameSync(temporaire, fichier);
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
