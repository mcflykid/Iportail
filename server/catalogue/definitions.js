// Définitions portables : seulement des chemins GET et des transformations bornées.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const lireDefinition = (nom) => JSON.parse(readFileSync(fileURLToPath(new URL(`./${nom}.json`, import.meta.url)), 'utf8'));

export const definitions = [
  {
    id: 'sonarr', nom: 'Sonarr', categorie: 'Médias', icone: 'sonarr', description: 'État des séries et de la file Sonarr.',
    adresseParDefaut: 'http://sonarr:8989', port: 8989,
    acces: [{ id: 'cle', libelle: 'Clé API', secret: true, aide: 'Dans Sonarr, Réglages > Général.' }],
    connexion: { type: 'entete-cle', champ: 'cle', entete: 'X-Api-Key' },
    requetes: [
      { id: 'file', chemin: '/api/v3/queue?page=1&pageSize=1' },
      { id: 'queue-items', chemin: '/api/v3/queue?page=1&pageSize=10' },
      { id: 'manquants', chemin: '/api/v3/wanted/missing?page=1&pageSize=1' },
      { id: 'series', chemin: '/api/v3/series' },
    ],
    champs: [
      { libelle: 'Recherché', requete: 'manquants', chemin: 'totalRecords', format: 'nombre' },
      { libelle: 'En attente', requete: 'file', chemin: 'totalRecords', format: 'nombre' },
      { libelle: 'Séries', requete: 'series', chemin: 'length', format: 'nombre' },
    ],
    liste: { requete: 'queue-items', chemin: 'records', limite: 10, champs: [
      { libelle: 'Élément', chemin: 'title', format: 'texte' },
      { libelle: 'État', chemin: 'status', format: 'etat' },
    ] },
    tailles: ['petit', 'moyen', 'grand'],
  },
  {
    id: 'radarr', nom: 'Radarr', categorie: 'Médias', icone: 'radarr', description: 'État des films et de la file Radarr.',
    adresseParDefaut: 'http://radarr:7878', port: 7878,
    acces: [{ id: 'cle', libelle: 'Clé API', secret: true, aide: 'Dans Radarr, Réglages > Général.' }],
    connexion: { type: 'entete-cle', champ: 'cle', entete: 'X-Api-Key' },
    requetes: [
      { id: 'file', chemin: '/api/v3/queue/status' },
      { id: 'films', chemin: '/api/v3/movie' },
    ],
    champs: [
      { libelle: 'Recherché', requete: 'films', format: 'nombre', calcul: { type: 'compte-si', chemin: '@', conditions: [
        { chemin: 'hasFile', egal: false }, { chemin: 'monitored', egal: true }, { chemin: 'isAvailable', egal: true },
      ] } },
      { libelle: 'Manquant', requete: 'films', format: 'nombre', calcul: { type: 'compte-si', chemin: '@', conditions: [
        { chemin: 'hasFile', egal: false }, { chemin: 'monitored', egal: true },
      ] } },
      { libelle: 'En attente', requete: 'file', chemin: 'totalCount', format: 'nombre' },
      { libelle: 'Films', requete: 'films', format: 'nombre', calcul: { type: 'compte-si', chemin: '@', conditions: [
        { chemin: 'hasFile', egal: true },
      ] } },
    ], tailles: ['petit', 'moyen', 'grand'],
  },
  lireDefinition('healthchecks'),
  lireDefinition('prowlarr'),
  lireDefinition('seerr'),
  lireDefinition('posterizarr'),
];
