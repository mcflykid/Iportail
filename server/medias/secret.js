import { readFile } from 'node:fs/promises';

export async function lireSecret(valeur, fichier) {
  const direct = typeof valeur === 'string' && valeur.trim();
  if (direct) return valeur;
  try {
    const secret = (await readFile(fichier, 'utf8')).trim();
    if (secret) return secret;
  } catch { /* Masquer le chemin et l'erreur système. */ }
  throw new Error('Secret de service indisponible');
}
