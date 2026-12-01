import { CADENCES } from '../../web/public/cadences-sources.js';
import { createHash } from 'node:crypto';
import { creerKavita } from './kavita.js';
import { creerPlex } from './plex.js';

const DEMO = {
  recents: [
    { titre: 'Frenchie Shore', sousTitre: 'Saison 3', imageId: null },
    { titre: 'Percy Jackson et les Olympiens', sousTitre: 'Saison 3', imageId: null },
    { titre: 'Film d’exemple', sousTitre: '2026', imageId: null },
  ],
  livres: [
    { titre: 'La chronique des Bridgerton', sousTitre: 'Julia Quinn', imageId: null },
    { titre: 'Twilight', sousTitre: 'Stephenie Meyer', imageId: null },
    { titre: 'Livre d’exemple', sousTitre: 'Auteur', imageId: null },
  ],
};

const DUREE_LISTE = CADENCES.medias;
const DUREE_IMAGE = 300_000;
const LIMITE_IMAGES = 64;
const LIMITE_OCTETS = 16 * 1024 * 1024;

function textePublic(valeur, secret) {
  if (typeof valeur !== 'string' && !Number.isFinite(valeur)) return '';
  return String(valeur).replaceAll(secret, '').trim().slice(0, 160);
}

function erreurService() {
  return Object.assign(new Error('Service média indisponible'), { statut: 503 });
}

export function creerMedias({ env = process.env, journal = console.log } = {}) {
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

  function memoriserImage(id, image) {
    images.set(id, { image, expiration: Date.now() + DUREE_IMAGE });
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
          imageId = createHash('sha256').update(`${adaptateur.nom}:${chemin}`).digest('hex').slice(0, 24);
          references.set(imageId, chemin);
        }
        return { titre: textePublic(titre, secret), sousTitre: textePublic(sousTitre, secret), imageId };
      });
      service.references = references;
      service.cache = { resultat: { demo: false, elements: cartes }, expiration: Date.now() + DUREE_LISTE };
    } catch {
      service.cache = { expiration: Date.now() + DUREE_LISTE };
      if (Date.now() >= (service.prochainJournal ?? 0)) {
        service.prochainJournal = Date.now() + CADENCES.meteo;
        journaliser(`Liste ${adaptateur.nom} indisponible`);
      }
    }
  }

  async function chargerImage(id, adaptateur, chemin) {
    try {
      const image = await adaptateur.image(chemin);
      if (image) memoriserImage(id, image);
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

      if (!service.cache || service.cache.expiration <= Date.now()) {
        service.enCours ??= actualiserListe(service).finally(() => { service.enCours = null; });
        await service.enCours;
      }
      if (!service.cache.resultat) throw erreurService();
      return service.cache.resultat;
    },
    async image(imageId) {
      if (typeof imageId !== 'string' || !/^[a-f0-9]{24}$/.test(imageId)) return null;
      const cache = images.get(imageId);
      if (cache?.expiration > Date.now()) return cache.image;
      if (cache) retirerImage(imageId);
      if (imagesEnCours.has(imageId)) return imagesEnCours.get(imageId);

      const chercher = () => {
        for (const { adaptateur, references } of services.values()) {
          const chemin = references.get(imageId);
          if (!chemin) continue;
          const requete = chargerImage(imageId, adaptateur, chemin);
          imagesEnCours.set(imageId, requete);
          return requete;
        }
        return null;
      };
      const trouvee = chercher();
      if (trouvee) return trouvee;
      // Identifiant inconnu (le portail vient de redémarrer pendant qu'une page était ouverte) : on relit les listes, qui refont la correspondance, puis on réessaie une fois.
      await Promise.allSettled([...services.keys()].map((sorte) => api.lister(sorte)));
      return chercher();
    },
  };
  return api;
}
