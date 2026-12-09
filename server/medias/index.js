import { noterReleve } from '../releve.js';
import { CADENCES } from '../../web/public/cadences-sources.js';
import { diagnosticPanneWidget } from '../journal-technique.js';
import { createHash, randomBytes } from 'node:crypto';
import { creerKavita } from './kavita.js';
import { creerPlex } from './plex.js';

const DEMO = {
  recents: [
    { titre: 'Série d’exemple', sousTitre: 'Saison 3', imageId: null },
    { titre: 'Documentaire d’exemple', sousTitre: '2026', imageId: null },
    { titre: 'Film d’exemple', sousTitre: '2026', imageId: null },
  ],
  livres: [
    { titre: 'Roman d’exemple', sousTitre: 'Autrice fictive', imageId: null },
    { titre: 'Bande dessinée d’exemple', sousTitre: 'Auteur fictif', imageId: null },
    { titre: 'Livre d’exemple', sousTitre: 'Auteur fictif', imageId: null },
  ],
};

const DUREE_LISTE = CADENCES.medias;
// Contrat des sources de widgets (#496, étendu ici par #529) : la dernière liste reste servie pendant le renouvellement
// et après une panne passagère, jusqu'à cet âge ; au-delà, 503 plutôt qu'une liste périmée.
const AGE_MAX_LISTE = DUREE_LISTE + 10 * 60_000;
const DUREE_IMAGE = 300_000;
const LIMITE_IMAGES = 64;
const LIMITE_OCTETS = 16 * 1024 * 1024;
const ACCES_MEDIAS = ['PLEX_URL', 'PLEX_TOKEN', 'PLEX_TOKEN_FILE', 'KAVITA_URL', 'KAVITA_KEY', 'KAVITA_KEY_FILE'];

export function creerLecteurMediasPrives(env, journal) {
  let configuration, medias;
  return () => {
    const valeurs = ACCES_MEDIAS.map(nom => env[nom]);
    // Un import ou une modification d'accès invalide aussi les références et les affiches de l'ancien service.
    if (!configuration || valeurs.some((valeur, i) => valeur !== configuration[i])) {
      configuration = valeurs;
      const acces = Object.fromEntries(ACCES_MEDIAS.map((nom, i) => [nom, valeurs[i]]));
      medias = creerMedias({ env: acces, journal, espaceImages: randomBytes(16).toString('hex') + ':' });
    }
    return medias;
  };
}

function textePublic(valeur, secret) {
  if (typeof valeur !== 'string' && !Number.isFinite(valeur)) return '';
  return String(valeur).replaceAll(secret, '').trim().slice(0, 160);
}

function erreurService() {
  return Object.assign(new Error('Service média indisponible'), { statut: 503 });
}

export function creerMedias({ env = process.env, journal = console.log, espaceImages = '' } = {}) {
  const services = new Map([
    ['recents', { adaptateur: creerPlex(env), references: new Map() }],
    ['livres', { adaptateur: creerKavita(env), references: new Map() }],
  ]);
  const images = new Map();
  const imagesEnCours = new Map();
  let octetsEnCache = 0;

  function journaliser(message) {
    try {
      journal(message);
    } catch {
      // Un journal indisponible ne doit pas changer la réponse du portail.
    }
  }

  function retirerImage(id) {
    octetsEnCache -= images.get(id).image.octets.length;
    images.delete(id);
  }

  function memoriserImage(id, image, sorte) {
    if (images.has(id)) retirerImage(id);
    images.set(id, { image, sorte, expiration: Date.now() + DUREE_IMAGE });
    octetsEnCache += image.octets.length;
    while (images.size > LIMITE_IMAGES || octetsEnCache > LIMITE_OCTETS) {
      retirerImage(images.keys().next().value);
    }
  }

  async function actualiserListe(service) {
    const { adaptateur } = service;
    try {
      const { elements, secret } = await adaptateur.lister();
      const references = new Map();
      const cartes = elements.map(({ titre, sousTitre, chemin }) => {
        let imageId = null;
        if (chemin) {
          imageId = createHash('sha256').update(`${espaceImages}${adaptateur.nom}:${chemin}`).digest('hex').slice(0, 24);
          references.set(imageId, chemin);
        }
        return { titre: textePublic(titre, secret), sousTitre: textePublic(sousTitre, secret), imageId };
      });
      service.references = references;
      service.cache = { resultat: { demo: false, elements: cartes }, mesure: Date.now(), expiration: Date.now() + DUREE_LISTE };
    } catch (cause) {
      // La liste précédente est gardée : `lister` décide selon son âge si elle peut encore être servie.
      service.cache = { ...service.cache, expiration: Date.now() + DUREE_LISTE };
      if (Date.now() >= (service.prochainJournal ?? 0)) {
        service.prochainJournal = Date.now() + CADENCES.meteo;
        journaliser(`[AVERTISSEMENT] [medias] ${adaptateur.nom} · ${diagnosticPanneWidget(cause)}`);
      }
    }
  }

  async function chargerImage(id, sorte, { adaptateur, references }) {
    try {
      const image = await adaptateur.image(references.get(id));
      if (image) memoriserImage(id, image, sorte);
      return image;
    } catch {
      journaliser(`Image ${adaptateur.nom} indisponible`);
      return null;
    } finally {
      imagesEnCours.delete(id);
    }
  }

  const api = {
    async lister(sorte) {
      const service = services.get(sorte);
      if (!service) throw Object.assign(new Error('sorte inconnue'), { statut: 404 });
      if (!service.adaptateur) return { demo: true, elements: DEMO[sorte] };

      const servable = () => service.cache?.resultat && Date.now() - service.cache.mesure < AGE_MAX_LISTE;
      if (!service.cache || service.cache.expiration <= Date.now()) {
        service.enCours ??= actualiserListe(service).finally(() => { service.enCours = null; });
        // Liste encore récente : réponse immédiate, le renouvellement continue en arrière-plan.
        if (!servable()) await service.enCours;
      }
      if (!servable()) throw erreurService();
      noterReleve({ mesure: service.cache.mesure, cycle: DUREE_LISTE });
      return service.cache.resultat;
    },
    // Renouvellement en cours (tests et diagnostic) : attendre sans relancer de requête.
    attendre(sorte) { return services.get(sorte)?.enCours ?? Promise.resolve(); },
    // `sortes` borne les listes qui peuvent désigner une affiche (celles posées en public pour un visiteur).
    async image(imageId, sortes = [...services.keys()]) {
      if (typeof imageId !== 'string' || !/^[a-f0-9]{24}$/.test(imageId)) return null;
      const cache = images.get(imageId);
      if (cache?.expiration > Date.now() && sortes.includes(cache.sorte)) return cache.image;
      if (cache && cache.expiration <= Date.now()) retirerImage(imageId);
      const trouver = () => sortes.find((sorte) => services.get(sorte)?.references.has(imageId));
      let sorte = trouver();
      if (!sorte) {
        // Identifiant inconnu (le portail vient de redémarrer pendant qu'une page était ouverte) : on relit les listes, qui refont la correspondance, puis on réessaie une fois.
        await Promise.allSettled(sortes.map((s) => api.lister(s)));
        sorte = trouver();
        if (!sorte) return null;
      }
      if (!imagesEnCours.has(imageId)) imagesEnCours.set(imageId, chargerImage(imageId, sorte, services.get(sorte)));
      return imagesEnCours.get(imageId);
    },
  };
  return api;
}
