// Porte unique du socle côté navigateur (docs/etude/architecture-modules.md, § 5.3 ; fiche #883).
// Une app (modules/<id>/portail/) n’importe que ce fichier et ses propres fichiers : test/contrat-modules.test.js le vérifie.
// Ce fichier ne fait que réexporter les fonctions existantes, sans nouvelle couche. Les adresses /app/ sont celles que
// le navigateur charge déjà : un même fichier n’est jamais instancié deux fois, et les tests Node peuvent le doubler.
export * from '/app/dom.js';
export * from '/app/feuilles.js';
export * from '/app/connexion.js';
export * from '/app/fenetres.js';
export * from '/app/barre-app.js';
export * from '/app/region.js';
export * from '/app/rafraichissement.js';
export * from '/app/releve.js';
export * from '/app/icones-apps.js';
export * from '/app/images.js';
export * from '/app/durees.js';
export * from '/app/seuils.js';
export * from '/app/contexte-app.js';
export * from '/app/visualisation.js';
export * from '/app/widgets-variantes.js';
export * from '/app/modules-apps.js';
export * from '/app/notifications-apps.js';
export * from '/app/lecteur-camera.js';
export * from '/app/vues-machine.js';
export { creerPeriodesActivite } from '/app/periodes-activite.js';
export * from '/app/app-console.js';
export * from '/app/verrou-prive.js';
// Deux fichiers exportent « etat » : celui des gabarits garde son nom, celui de la session devient etatSession.
export { etat } from '/app/visualisation.js';
export { etat as etatSession } from '/app/connexion.js';
export { formatMesure, valeurEquipement } from '/app/mesures-widget.js';
export { boutonTelecommande, etatTelecommande, messageFreebox, ouvrirTelecommande } from '/app/telecommande.js';
export { vivant } from '/app/widgets-sources.js';
export { montrerBulleDisque, masquerBulleDisque } from '/app/infobulles-disques.js';
export { monterAppareilMultimedia } from '/app/widgets-appareils.js';
export { consommationParHeure, messageCourbeAbsente } from '/app/enedis-heures-modele.js';
export { actionsModule } from '/app/extensions-modules.js';
export { groupe, interrupteur, rangee, segmente } from '/app/composants-ios.js';
