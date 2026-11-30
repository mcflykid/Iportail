// Les identifiants stables servent à la bibliothèque, aux widgets et au routage des modules.
export const APPS_SOURCES = {
  meteo: { label: 'Météo', publique: true, chemins: ['M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10', 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1'] },
  horloge: { label: 'Horloge', publique: true, chemins: ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20', 'M12 6v6l4 2'] },
  serveur: { label: 'Serveur', chemins: ['M4 3h16v18H4z', 'M8 7h8M8 11h8M8 17h.1'] },
  reseau: { label: 'Réseau', chemins: ['M9 2h6v6H9zM2 16h6v6H2zM16 16h6v6h-6zM12 8v4M5 16v-4h14v4'] },
  playstation: { label: 'PlayStation', chemins: ['M7 7h10l5 10-3 2-4-4H9l-4 4-3-2z', 'M6 11h4M8 9v4M16 10h.1M18 12h.1'] },
  xbox: { label: 'Xbox', chemins: ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20', 'M5 5l14 14M19 5 5 19'] },
  appletv: { label: 'Apple TV', chemins: ['M3 4h18v14H3zM8 22h8M12 18v4', 'm10 8 5 3-5 3z'] },
  atelier3d: { label: 'Atelier 3D', entree: '/admin/api/prive/atelier3d/atelier3d.js',
    chemins: ['M4 3h16v18H4zM8 17h8M9 8h6v3l-3 3-3-3z', 'M12 3v5'] },
};
