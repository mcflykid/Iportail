// Contrôle les noms, types et contenus des fichiers applicatifs après les COPY dans l’image.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { NOM_ETAT_PRIVE, contientEtatPrive } from './etat-prive.mjs';

const TAILLE_MAX = 16 * 1024 * 1024;
const NOM_PRIVE = /^(?:\.env.*|\.ssh|\.aws|secrets?|donnees|appdata|runtime|id_(?:dsa|ecdsa|ed25519|rsa)(?:_sk)?)$|\.(?:pem|key|p12|pfx|ppk|jks|kdbx|sqlite[^/]*|db|db3|mdb|accdb)(?:-wal|-shm|-journal|\.bak)?$/i;

function verifier(dossier) {
  for (const entree of readdirSync(dossier, { withFileTypes: true })) {
    if (NOM_PRIVE.test(entree.name) || NOM_ETAT_PRIVE.test(entree.name) || (!entree.isDirectory() && !entree.isFile())) {
      throw new Error('Un fichier applicatif porte un nom ou un type interdit.');
    }
    const chemin = join(dossier, entree.name);
    if (entree.isDirectory()) verifier(chemin);
    else if (statSync(chemin).size > TAILLE_MAX || contientEtatPrive(readFileSync(chemin, 'utf8'))) {
      throw new Error('Un fichier applicatif contient un état privé ou dépasse la limite de contrôle.');
    }
  }
}

try { verifier(process.argv[2] ?? '/app'); }
catch { console.error('Contenu applicatif de l’image refusé.'); process.exitCode = 1; }
