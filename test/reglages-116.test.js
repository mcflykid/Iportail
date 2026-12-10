import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const reglages = await readFile(new URL('../web/admin/fenetre-reglages.js', import.meta.url), 'utf8');
// Depuis la refonte du 8/12/2026, la liste et les fiches Conteneurs vivent dans leur propre module.
const conteneurs = await readFile(new URL('../web/admin/reglages-conteneurs.js', import.meta.url), 'utf8');

test('les fiches Conteneurs ne proposent plus de choisir le service ou le site', () => {
  for (const source of [reglages, conteneurs]) assert.doesNotMatch(source, /Service \(API\)|Site de référence|choixConteneur|conteneur-choix-/);
  assert.match(conteneurs, /champLigne\('Nom affiché'/);
  assert.match(conteneurs, /titre: 'Retirer le widget'/);
  assert.match(conteneurs, /Le conteneur continue de tourner/);
});

test('la feuille masque les secrets, ne les préremplit pas et vide la saisie avant d’attendre la réponse', () => {
  assert.match(reglages, /type: champ\.secret \? 'password'/);
  assert.match(reglages, /if \(!champ\.secret\) saisie\.value = champ\.valeur/);
  // Depuis le 26/11/2026, les clés à ressaisir (changement de serveur) sont vidées elles aussi avant la requête.
  assert.match(reglages, /saisie\.value = '';\s+for \(const \{ saisie: s \} of cles\) s\.value = '';\s+if \(mdpAdmin\) \{ corps = \{ \.\.\.corps, motDePasse: mdpAdmin\.value \}; mdpAdmin\.value = ''; \}\s+const rep = await api\('prive\/acces\/' \+ service/);
  // Tout est masqué par défaut ; « Afficher les informations » montre aussi les clés du coffre (26/11/2026).
  assert.match(reglages, /champ\.etat !== 'absent' \? \(reveler \? cles\[champ\.id\]/);
});

test('la feuille utilise le contrat des accès pour enregistrer et effacer un champ à la fois', () => {
  assert.match(reglages, /api\('prive\/acces'\)/);
  assert.match(reglages, /api\('prive\/acces\/' \+ service, \{ method: 'POST', corps \}\)/);
  assert.match(reglages, /const champs = \{ \[champ\.id\]: saisie\.value \};[\s\S]{0,600}void envoyer\(\{ champs \}\)/);
  assert.match(reglages, /envoyer\(\{ supprimer: \[champ\.id\] \}\)/);
});

test('voir les clés : session suffit ; modifier une clé : mot de passe redemandé (26/11/2026)', async () => {
  const serveur = await import('node:fs').then((fs) => fs.readFileSync(new URL('../server/admin/routes-acces.js', import.meta.url), 'utf8'));
  // #869 : la confirmation passe par auth.confirmer (fenêtre de 15 minutes de la session réelle, testée dans
  // confirmation-15-minutes.test.js) ; sans fenêtre, le mot de passe est vérifié.
  assert.match(serveur, /touches\.some\(\(id\) => secrets\.has\(id\)\)\)[\s\S]{0,120}auth\.confirmer\(sessionReelle\?\.jeton, c\?\.motDePasse/);
  assert.match(reglages, /api\('prive\/acces\/' \+ service \+ '\/reveler', \{ method: 'POST', corps: \{\} \}\)/);
  assert.match(reglages, /if \(reveler\) masquer\(\)/);
});

test('le coffre dans Réglages passe par les routes privées et propose une archive chiffrée', async () => {
  // Le coffre a son module depuis la refonte du 8/12/2026 (reglages-securite.js).
  const coffre = await readFile(new URL('../web/admin/reglages-securite.js', import.meta.url), 'utf8');
  assert.match(coffre, /api\('prive\/coffre\/' \+ action, \{ method: 'POST', corps \}\)/);
  assert.match(coffre, /new Blob\(\[r.donnees.archive\]/);
  assert.match(coffre, /importer.disabled = enCours \|\| !selection/);
});
