import { ouvrirSource } from '/app/app-source.js';

export function ouvrirApp(options = {}) {
  return ouvrirSource({ ...options, id: 'serveur', titre: 'Serveur', route: '/admin/api/prive/serveur/nexus' });
}
