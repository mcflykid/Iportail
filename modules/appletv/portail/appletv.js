import { ouvrirSource } from '/app/app-source.js';

export function ouvrirApp(options = {}) {
  return ouvrirSource({ ...options, id: 'appletv', titre: 'Apple TV', route: '/admin/api/prive/service/appletv' });
}
