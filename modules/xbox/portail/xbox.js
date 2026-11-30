import { ouvrirSource } from '/app/app-source.js';

export function ouvrirApp(options = {}) {
  return ouvrirSource({ ...options, id: 'xbox', titre: 'Xbox', route: '/admin/api/prive/service/xbox' });
}
