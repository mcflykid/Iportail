// Routes réservées à chaque app livrée avec l'image, recopiées de leurs manifestes.
// Le cœur les connaît même quand le dossier de l'app a été retiré de la construction : une route que le socle sert
// encore pour cette app reste alors en 404 au lieu de perdre son propriétaire (relecture du lot 6).
// test/routes-reservees.test.js vérifie que cette liste suit exactement les manifestes de modules/.
export const ROUTES_RESERVEES = Object.freeze({
  actualites: ['/admin/api/prive/actualites/'],
  airvpn: ['/admin/api/prive/airvpn/'],
  assistant: ['/admin/api/prive/assistant/'],
  atelier3d: ['/admin/api/prive/atelier3d/'],
  fichiers: ['/admin/api/prive/fichiers', '/api/partage', '/partage'],
  freebox: ['/admin/api/prive/freebox/interface', '/admin/api/prive/freebox/switch', '/admin/api/prive/freebox/wifi'],
  maison: ['/admin/api/prive/maison/activite'],
  musique: ['/admin/api/prive/musique/', '/api/musique/'],
  notifications: ['/admin/api/prive/notifications/historique', '/admin/api/prive/notifications/pauses'],
  playstation: ['/admin/api/prive/playstation/jeu/'],
  synology: ['/admin/api/prive/synology/dsm'],
  xbox: ['/admin/api/prive/xbox/jeu/'],
});

export const manifestesReserves = () => Object.entries(ROUTES_RESERVEES).map(([id, routes]) => [id, { routes }]);
