// Contrôles d’invariants sur un volume neuf. Aucun accès aux données du portail.
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repertoire = process.argv[2];
if (!repertoire || process.platform !== 'linux') {
  console.error('Utilisation sous Linux, depuis la racine du portail : node outils/recette/fichiers-linux.mjs /tmp');
  process.exit(2);
}
const { creerFichiers, nomValide, segments } = await import(pathToFileURL(resolve('server/prive/fichiers.js')));
const racine = await mkdtemp(join(resolve(repertoire), 'portail-volume-test-'));
const resultats = [];
async function verifier(controle, tester) {
  try { resultats.push({ controle, resultat: (await tester()) ? 'OK' : 'ÉCHEC' }); }
  catch { resultats.push({ controle, resultat: 'ÉCHEC' }); }
}
try {
  await mkdir(join(racine, 'Documents'));
  await writeFile(join(racine, 'Documents', 'note.txt'), 'Volume de recette');
  const fichiers = creerFichiers({ racine });
  await verifier('Racine et parent lisibles dans le volume', async () => (await fichiers.lister('Documents')).elements[0]?.nom === 'note.txt');
  await verifier('Lecture sur descripteur', async () => {
    const lecture = await fichiers.lire('Documents/note.txt');
    return Buffer.concat(await Array.fromAsync(lecture.flux)).toString() === 'Volume de recette';
  });
  await verifier('Noms spéciaux rejetés par le validateur', () => !nomValide('.corbeille') && !nomValide('nom\n'));
  await verifier('Chemin relatif simple reconnu', () => segments('Documents/note.txt').length === 2);
  await verifier('Archives confinées au dossier sélectionné', async () => {
    const archive = await fichiers.archiveSous('Documents', '');
    const octets = Buffer.concat(await Array.fromAsync(archive.flux));
    return archive.nombre === 1 && octets.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  });
} finally {
  await rm(racine, { recursive: true, force: true });
}
console.table(resultats);
if (resultats.some((x) => x.resultat !== 'OK')) process.exitCode = 1;
