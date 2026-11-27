// Contrôle les noms et types des fichiers applicatifs après les COPY dans l’image.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const NOM_PRIVE = /^(?:\.env.*|\.ssh|\.aws|secrets?|donnees|appdata|runtime|id_(?:dsa|ecdsa|ed25519|rsa)(?:_sk)?)$|\.(?:pem|key|p12|pfx|ppk|jks|kdbx|sqlite[^/]*|db|db3|mdb|accdb)(?:-wal|-shm|-journal|\.bak)?$/i;

function verifier(dossier) {
  for (const entree of readdirSync(dossier, { withFileTypes: true })) {
    if (NOM_PRIVE.test(entree.name) || (!entree.isDirectory() && !entree.isFile())) {
      throw new Error('Un fichier applicatif porte un nom ou un type interdit.');
    }
    if (entree.isDirectory()) verifier(join(dossier, entree.name));
  }
}

try { verifier(process.argv[2] ?? '/app'); }
catch { console.error('Contenu applicatif de l’image refusé.'); process.exitCode = 1; }
