import test from 'node:test';
import assert from 'node:assert/strict';
import { creerFichiers, nomValide, segments } from '../modules/fichiers/serveur/fichiers.js';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

for (const nom of ['a', '0', 'été.txt', 'e\u0301te\u0301.txt', 'Photo.JPG', 'dossier espace', 'archive.tar.gz', '日本語', 'الصور', 'a'.repeat(200)]) {
  test('nom valide · ' + nom.slice(0, 20), () => assert.equal(nomValide(nom), true));
}
for (const [libelle, valeur] of [['vide', ''], ['absent', undefined], ['nulle', null], ['numérique', 42],
  ['objet', {}], ['tableau', []], ['hors limite', 'a'.repeat(201)], ['espace initial', ' a'], ['espace final', 'a '], ['réservé', '.corbeille']]) {
  test('nom refusé par le contrat · ' + libelle, () => assert.equal(nomValide(valeur), false));
}
for (const [libelle, rel, attendu] of [['racine implicite', undefined, []], ['racine nulle', null, []], ['racine vide', '', []],
  ['simple', 'photo.jpg', ['photo.jpg']], ['imbriqué', 'Album/été/photo.jpg', ['Album', 'été', 'photo.jpg']]]) {
  test('chemin canonique · ' + libelle, () => assert.deepEqual(segments(rel), attendu));
}
test('les aperçus conservent les types autorisés et les contenus actifs se téléchargent', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-fichiers-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const racine = join(dossier, 'partage');
  const donnees = join(dossier, 'donnees');
  await Promise.all([mkdir(racine), mkdir(donnees)]);
  const fichiers = creerFichiers({ racine, dossierDonnees: donnees });
  for (const [fichier, mime, mode] of [['fiction.html', 'application/octet-stream', 'attachment'],
    ['dessin.svg', 'application/octet-stream', 'attachment'], ['notice.txt', 'text/plain', 'inline'],
    ['photo.jpg', 'image/jpeg', 'inline'], ['video.mp4', 'video/mp4', 'inline'],
    ['document.pdf', 'application/pdf', 'inline']]) {
    await writeFile(join(racine, fichier), 'abcd');
    const r = await fichiers.lire(fichier, { plage: 'bytes=0-1' });
    r.flux.destroy();
    assert.match(r.entetes['Content-Type'], new RegExp('^' + mime));
    assert.match(r.entetes['Content-Disposition'], new RegExp('^' + mode));
    assert.equal(r.entetes['X-Content-Type-Options'], 'nosniff');
    assert.equal(r.partiel, true);
    assert.deepEqual([r.debut, r.fin], [0, 1]);
  }
});
