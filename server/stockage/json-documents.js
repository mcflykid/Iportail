import { constants } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export async function synchroniserDossier(dossier) {
  const fh = await open(dossier, constants.O_RDONLY | constants.O_DIRECTORY);
  try { await fh.sync(); } finally { await fh.close(); }
}

export async function ecrireJsonDurable(chemin, valeur) {
  const temporaire = join(dirname(chemin), '.envoi-' + randomUUID());
  const fh = await open(temporaire, 'wx', 0o600);
  try {
    try { await fh.writeFile(JSON.stringify(valeur)); await fh.sync(); }
    finally { await fh.close(); }
    await rename(temporaire, chemin);
    try { await synchroniserDossier(dirname(chemin)); }
    catch (e) { e.renomme = true; throw e; }
  } finally { await unlink(temporaire).catch(() => {}); }
}
