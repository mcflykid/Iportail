import { ouvrirSource } from '/app/app-source.js';

export function ouvrirApp(options = {}) {
  return ouvrirSource({ ...options, id: 'reseau', titre: 'Réseau', route: '/admin/api/prive/reseau' });
}
