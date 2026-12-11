// Porte unique du socle côté serveur pour les fonctions sans pouvoir (docs/etude/architecture-modules.md, § 5.3 ; fiche #883).
// Une app (modules/<id>/) importe ce fichier et reçoit le reste par creerModule(outils) : stockage, coffre, transport,
// sous-processus… selon les permissions de son manifeste. Ce fichier ne fait que réexporter les fonctions existantes.
// Il n’exporte rien qui lise le disque, ouvre une connexion ou lance un programme : ce serait contourner les permissions.
export { CSP, creerLimiteur, enTetesSecurite, lireJson, repondreErreur, repondreJson, surFermetureReponse } from './securite.js';
export { noterReleve } from './releve.js';
export { reunirSignaux } from './sources/annulation.js';
export { cacheSource, nombre, textePublic } from './sources/commun.js';
export { origineAutorisee, origineService } from './prive/sources/destinations.js';
export { creerRouteJeuConsole } from './prive/consoles-route.js';
export { fluxZip, LIMITE_ARCHIVE_ZIP, LIMITE_ENTREES_ZIP, LIMITE_FICHIER_ZIP } from './prive/zip.js';
export { CADENCES } from '../web/public/cadences-sources.js';
export { isIP, isIPv4, isIPv6 } from 'node:net';
export { segments as segmentsDocument, nomValide as nomDocumentValide, CORBEILLE as CORBEILLE_DOCUMENTS } from './stockage/noms-documents.js';
export { lireJsonTransport } from './medias/http.js';
export { lireCorps } from './prive/sources/http.js';
