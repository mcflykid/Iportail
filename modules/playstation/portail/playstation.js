import { ouvrirSource } from '/app/app-source.js';

export function ouvrirApp(options = {}) {
  return ouvrirSource({ ...options, id: 'playstation', titre: 'PlayStation', route: '/admin/api/prive/service/playstation' });
}
