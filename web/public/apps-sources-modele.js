// Les identifiants stables servent à la bibliothèque, aux widgets et au routage des modules.
export const APPS_SOURCES = {
  airvpn: { label: 'AirVPN', sessionReelle: true,
    chemins: ['M12 2l8 4v5c0 5-3 8-8 11-5-3-8-6-8-11V6z', 'm9 12 2 2 4-4'] },
  // Note de musique dessinée pour Iportail : aucun logo de Plex ni d’un autre lecteur. App publique : sans connexion,
  // elle n’affiche que sa vitrine tant que l’administrateur n’a pas autorisé l’écoute publique (#704).
  musique: { label: 'Musique', publique: true,
    chemins: ['M9 18V5l12-2v13', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M18 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'] },
  notifications: { label: 'Notifications', sessionReelle: true,
    chemins: ['M12 4a6 6 0 0 0-6 6v4l-2 3h16l-2-3v-4a6 6 0 0 0-6-6z', 'M10 20a2 2 0 0 0 4 0'] },
  meteo: { label: 'Météo', publique: true, chemins: ['M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10', 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1'] },
  horloge: { label: 'Horloge', publique: true, chemins: ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20', 'M12 6v6l4 2'] },
  serveur: { label: 'Serveur', chemins: ['M4 3h16v18H4z', 'M8 7h8M8 11h8M8 17h.1'] },
  playstation: { label: 'PlayStation', chemins: ['M7 7h10l5 10-3 2-4-4H9l-4 4-3-2z', 'M6 11h4M8 9v4M16 10h.1M18 12h.1'] },
  xbox: { label: 'Xbox', chemins: ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20', 'M5 5l14 14M19 5 5 19'] },
  appletv: { label: 'Apple TV', chemins: ['M3 4h18v14H3zM8 22h8M12 18v4', 'm10 8 5 3-5 3z'] },
  guide: { label: 'Guide iPortail', chemins: ['M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z', 'M9 8h6M9 12h6'] },
  // Devanture à auvent et tuile d’app en vitrine : dessin Iportail, aucun logo de boutique existante.
  appstore: { label: 'App Store', chemins: ['M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7', 'M4 4h16l1 5a2.4 2.4 0 0 1-4.5 0 2.4 2.4 0 0 1-4.5 0 2.4 2.4 0 0 1-4.5 0A2.4 2.4 0 0 1 3 9z', 'M10 14h4v4h-4z'] },
  atelier3d: { label: 'Atelier 3D',
    chemins: ['M4 3h16v18H4zM8 17h8M9 8h6v3l-3 3-3-3z', 'M12 3v5'] },
};
