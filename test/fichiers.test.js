import { test } from 'node:test';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, symlink, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { creerFichiers, nomValide, segments, CORBEILLE } from '../modules/fichiers/serveur/fichiers.js';

async function prepare(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'nexus-fichiers-')));
  const racine = join(base, 'shared'), dehors = join(base, 'secret');
  await mkdir(join(racine, 'Films'), { recursive: true }); await mkdir(dehors);
  await writeFile(join(racine, 'note.txt'), 'bonjour'); await writeFile(join(racine, 'page.html'), '<script>1</script>');
  await writeFile(join(dehors, 'mot-de-passe.txt'), 'interdit');
  await symlink(dehors, join(racine, 'evasion')); await symlink(join(dehors, 'mot-de-passe.txt'), join(racine, 'lien.txt'));
  t.after(() => rm(base, { recursive: true, force: true }));
  return { racine, dehors, f: creerFichiers({ racine, limiteEnvoi: 1000 }) };
}
// `lire` ouvre un fichier : un test qui n'en consomme pas le flux doit le refermer.
const lire = async (f, ...a) => { const r = await f.lire(...a); r.flux?.destroy(); return r; };
const refus = (p, statut) => assert.rejects(p, (e) => e.statut === statut);

test('fichiers : racine absente ou relative = module désactivé', () => {
  assert.equal(creerFichiers({ racine: undefined }), null);
  assert.equal(creerFichiers({ racine: 'relatif/dossier' }), null);
});

test('fichiers : la racine doit être distincte des données privées dans les deux sens', async (t) => {
  const { racine, dehors } = await prepare(t);
  const alias = join(dehors, 'alias');
  await symlink(racine, alias);
  for (const [partage, donnees] of [
    [racine, racine], [racine, join(racine, 'Films')],
    [join(racine, 'Films'), racine], [racine, join(alias, 'Films')],
  ]) {
    await refus(creerFichiers({ racine: partage, dossierDonnees: donnees }).lister(''), 503);
  }
  const separes = creerFichiers({ racine, dossierDonnees: dehors });
  assert.ok((await separes.lister('')).elements.some(e => e.nom === 'note.txt'));
});

test('fichiers : noms et chemins invalides refusés (.., absolu, contrôle, corbeille)', () => {
  for (const mauvais of ['..', '.', 'a/b', 'a\\b', '', ' x', 'x\u0000', CORBEILLE, 'x'.repeat(201)]) assert.equal(nomValide(mauvais), false, mauvais);
  for (const mauvais of ['../x', 'a/../b', '/etc', 'a//b', 'a/', '.corbeille/x']) assert.throws(() => segments(mauvais), (e) => e.statut === 400, mauvais);
  assert.deepEqual(segments('a/b c/é'), ['a', 'b c', 'é']);
  assert.deepEqual(segments(''), []);
});

test('fichiers : liste confinée, liens sortants écartés, dossiers d’abord', async (t) => {
  const { f } = await prepare(t);
  const l = await f.lister('');
  assert.deepEqual(l.elements.map((e) => e.nom), ['Films', 'note.txt', 'page.html']);
  assert.equal(l.elements[0].type, 'dossier');
  await refus(f.lister('evasion'), 404);
  await refus(f.lire('lien.txt'), 404);
  await refus(f.lister('../secret'), 400);
  await refus(f.lister('inconnu'), 404);
});

test('fichiers : le HTML est toujours téléchargé, le texte montrable, plage d’octets gérée', async (t) => {
  const { f } = await prepare(t);
  const html = await lire(f, 'page.html');
  assert.equal(html.entetes['Content-Type'], 'application/octet-stream');
  assert.match(html.entetes['Content-Disposition'], /^attachment/);
  const txt = await lire(f, 'note.txt');
  assert.match(txt.entetes['Content-Disposition'], /^inline/);
  assert.equal(txt.entetes['Content-Type'], 'text/plain; charset=utf-8');
  assert.equal((await lire(f, 'note.txt', { telecharger: true })).entetes['Content-Type'], 'application/octet-stream');
  const p = await lire(f, 'note.txt', { plage: 'bytes=0-2' });
  assert.deepEqual([p.partiel, p.debut, p.fin], [true, 0, 2]);
  await refus(f.lire('note.txt', { plage: 'bytes=50-60' }), 416);
  await refus(f.lire('Films'), 400);
});

test('fichiers : créer, renommer, déplacer, sans écraser ni sortir de la racine', async (t) => {
  const { f, racine } = await prepare(t);
  await f.creerDossier('Musique');
  await refus(f.creerDossier('Musique'), 409);
  await refus(f.creerDossier('absent/Sous'), 404);
  await f.renommer('note.txt', 'idee.txt');
  await refus(f.renommer('idee.txt', 'Films'), 409);
  await refus(f.renommer('idee.txt', '../fuite'), 400);
  await refus(f.renommer('', 'x'), 400);
  await f.deplacer('idee.txt', 'Musique');
  assert.equal(await readFile(join(racine, 'Musique', 'idee.txt'), 'utf8'), 'bonjour');
  await refus(f.deplacer('Films', 'Films'), 400);
  await refus(f.deplacer('Musique', 'Musique/idee.txt'), 400);
  await refus(f.deplacer('Musique', 'evasion'), 404);
});

test('fichiers : la suppression met à la corbeille, jamais d’effacement direct', async (t) => {
  const { f, racine } = await prepare(t);
  await f.supprimer('note.txt');
  assert.equal((await readdir(join(racine, CORBEILLE))).some((n) => n.endsWith('-note.txt')), true);
  assert.equal((await f.lister('')).elements.some((e) => e.nom === 'note.txt' || e.nom === CORBEILLE), false);
  await refus(f.supprimer(''), 400);
  await refus(f.supprimer('evasion/mot-de-passe.txt'), 404);
});

test('fichiers : envoi borné, sans écrasement, sans résidu en cas d’échec', async (t) => {
  const { f, racine } = await prepare(t);
  assert.deepEqual(await f.televerser('Films', 'a.bin', Readable.from([Buffer.alloc(300)])), { taille: 300, nom: 'a.bin', remplace: false });
  await refus(f.televerser('Films', 'a.bin', Readable.from([Buffer.alloc(3)])), 409);
  await refus(f.televerser('Films', 'gros.bin', Readable.from([Buffer.alloc(600), Buffer.alloc(600)])), 413);
  await refus(f.televerser('Films', 'gros2.bin', Readable.from([Buffer.alloc(1)]), { taille: 5000 }), 413);
  await refus(f.televerser('Films', '../x', Readable.from([Buffer.alloc(1)])), 400);
  await refus(f.televerser('evasion', 'x.bin', Readable.from([Buffer.alloc(1)])), 404);
  assert.deepEqual((await readdir(join(racine, 'Films'))).sort(), ['a.bin']);
});

test('fichiers : les envois et les copies partagent le quota durable de la racine', async t => {
  const racine = await mkdtemp(join(tmpdir(), 'iportail-quota-fictif-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const options = { racine, quotaOctets: 8, reserveOctets: 0 };
  const fichiers = creerFichiers(options);
  await fichiers.televerser('', 'note.txt', Readable.from([Buffer.alloc(5)]), { taille: 5 });
  const reprise = creerFichiers(options);
  await refus(reprise.televerser('', 'trop.bin', Readable.from([Buffer.alloc(4)])), 507);
  await refus(reprise.copier('note.txt', ''), 507);
  await refus(reprise.ecrireTexte('note.txt', 'x'.repeat(9)), 507);
  assert.deepEqual(await readdir(racine), ['note.txt']);
  assert.equal((await readFile(join(racine, 'note.txt'))).length, 5);
  assert.equal((await reprise.televerser('', 'reste.bin', Readable.from([Buffer.alloc(3)]))).taille, 3);
});

test('fichiers : transfert concurrent refusé et envoi interrompu nettoyé', async t => {
  const racine = await mkdtemp(join(tmpdir(), 'iportail-transfert-fictif-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const fichiers = creerFichiers({ racine, quotaOctets: 100, reserveOctets: 0 });
  const flux = new PassThrough();
  const demarrage = once(flux, 'resume');
  const premier = fichiers.televerser('', 'interrompu.bin', flux);
  const interruption = assert.rejects(premier, /interrompu/);
  try {
    await refus(fichiers.televerser('', 'en-parallele.bin', Readable.from([Buffer.alloc(1)])), 429);
  } finally {
    await demarrage;
    flux.destroy(new Error('envoi interrompu'));
    await interruption;
  }
  assert.deepEqual(await readdir(racine), []);
  assert.equal((await fichiers.televerser('', 'suivant.bin', Readable.from([Buffer.alloc(1)]))).taille, 1);
});

test('fichiers : une racine trop grande à mesurer garde la réserve du volume utilisable', async t => {
  const racine = await mkdtemp(join(tmpdir(), 'iportail-mesure-fictive-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  await Promise.all(['un.txt', 'deux.txt'].map(nom => writeFile(join(racine, nom), 'fiche')));
  const journaux = [];
  const fichiers = creerFichiers({ racine, maxEntreesQuota: 2, reserveOctets: 0, journal: message => journaux.push(message) });
  await fichiers.televerser('', 'trois.txt', Readable.from([Buffer.alloc(1)]));
  await fichiers.televerser('', 'quatre.txt', Readable.from([Buffer.alloc(1)]));
  assert.equal(journaux.filter(message => message.includes('réserve de disque')).length, 1);
  const strict = creerFichiers({ racine, quotaOctets: 100, maxEntreesQuota: 2, reserveOctets: 0 });
  await refus(strict.televerser('', 'refuse.txt', Readable.from([Buffer.alloc(1)])), 503);
});

test('fichiers : un envoi est refusé si la réserve du système de fichiers serait entamée', async t => {
  const racine = await mkdtemp(join(tmpdir(), 'iportail-reserve-fictive-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const fichiers = creerFichiers({ racine, reserveOctets: Number.MAX_SAFE_INTEGER });
  await refus(fichiers.televerser('', 'note.txt', Readable.from([Buffer.alloc(1)]), { taille: 1 }), 507);
  assert.deepEqual(await readdir(racine), []);
});

test('fichiers : favoris et styles de dossiers validés, retenus, et suivis au renommage ou à la corbeille', async (t) => {
  const { racine } = await prepare(t);
  const donnees = await realpath(await mkdtemp(join(tmpdir(), 'nexus-fichiers-donnees-')));
  t.after(() => rm(donnees, { recursive: true, force: true }));
  const f = creerFichiers({ racine, dossierDonnees: donnees });
  await f.ecrireReglages({ favoris: ['Films', 'Films', 'Films'] });
  await f.ecrireReglages({ style: { chemin: 'Films', couleur: 'rouge', icone: 'film' } });
  assert.deepEqual(await f.lireReglages(), { favoris: ['Films'], styles: { Films: { couleur: 'rouge', icone: 'film' } }, etiquettes: {} });
  // Rien de libre : couleur et icône viennent de listes fermées, les chemins doivent être de vrais dossiers.
  await refus(f.ecrireReglages({ style: { chemin: 'Films', couleur: 'url(javascript:1)', icone: 'film' } }), 400);
  await refus(f.ecrireReglages({ style: { chemin: 'Films', couleur: 'rouge', icone: '<img>' } }), 400);
  await refus(f.ecrireReglages({ style: { chemin: 'note.txt', couleur: 'rouge', icone: 'film' } }), 400);
  await refus(f.ecrireReglages({ favoris: ['note.txt'] }), 400);
  await refus(f.ecrireReglages({ favoris: ['../secret'] }), 400);
  await refus(f.ecrireReglages({ favoris: ['evasion'] }), 404);
  // Persistance : une nouvelle instance relit le fichier.
  assert.deepEqual((await creerFichiers({ racine, dossierDonnees: donnees }).lireReglages()).favoris, ['Films']);
  await f.renommer('Films', 'Cinema');
  assert.deepEqual(await f.lireReglages(), { favoris: ['Cinema'], styles: { Cinema: { couleur: 'rouge', icone: 'film' } }, etiquettes: {} });
  await f.supprimer('Cinema');
  assert.deepEqual(await f.lireReglages(), { favoris: [], styles: {}, etiquettes: {} });
  // Le style par défaut n'est pas conservé.
  await f.creerDossier('Neutre');
  await f.ecrireReglages({ style: { chemin: 'Neutre', couleur: 'bleu', icone: 'aucune' } });
  assert.deepEqual((await f.lireReglages()).styles, {});
});

test('fichiers : copier un fichier ou un dossier, sans écraser, sans copier de lien, ni dans lui-même', async (t) => {
  const { f, racine } = await prepare(t);
  await mkdir(join(racine, 'Films', 'Action'), { recursive: true }); await writeFile(join(racine, 'Films', 'Action', 'a.txt'), 'A');
  await symlink(join(racine, '..', 'secret', 'mot-de-passe.txt'), join(racine, 'Films', 'Action', 'lien-sortant.txt'));
  await f.copier('Films', 'Documents').catch(async () => { await f.creerDossier('Documents'); await f.copier('Films', 'Documents'); });
  assert.equal(await readFile(join(racine, 'Documents', 'Films', 'Action', 'a.txt'), 'utf8'), 'A');
  assert.deepEqual(await readdir(join(racine, 'Documents', 'Films', 'Action')), ['a.txt']);                     // le lien n'a pas été copié
  await refus(f.copier('Films', 'Documents'), 409);
  assert.deepEqual(await f.copier('note.txt', ''), { nom: 'note copie.txt' });                                  // même dossier : nouveau nom
  assert.deepEqual(await f.copier('note.txt', ''), { nom: 'note copie 2.txt' });
  assert.equal(await readFile(join(racine, 'note copie.txt'), 'utf8'), 'bonjour');
  await refus(f.copier('Films', 'Films/Action'), 400);
  await refus(f.copier('', 'Documents'), 400);
  await refus(f.copier('note.txt', 'evasion'), 404);
  await refus(f.copier('evasion', 'Documents'), 404);
});

test('fichiers : nouveau fichier et modification de texte avec contrôle de version', async (t) => {
  const { f, racine, dehors } = await prepare(t);
  await f.creerFichier('Films/idees.md');
  await refus(f.creerFichier('Films/idees.md'), 409);
  await refus(f.creerFichier('../x.md'), 400);
  await refus(f.creerFichier('absent/x.md'), 404);
  const avant = (await f.lister('Films')).elements.find((e) => e.nom === 'idees.md');
  const r1 = await f.ecrireTexte('Films/idees.md', 'premier jet', avant.modifie);
  assert.equal(await readFile(join(racine, 'Films', 'idees.md'), 'utf8'), 'premier jet');
  assert.equal(r1.taille, 11);
  await refus(f.ecrireTexte('Films/idees.md', 'écrasé', avant.modifie - 5000), 409);                         // ouvert avant une autre modification
  await refus(f.ecrireTexte('note.txt', 'x'.repeat(512 * 1024 + 1), undefined), 413);
  await refus(f.ecrireTexte('page.html', '<b>', undefined), 400);                                                // pas un type modifiable
  await refus(f.ecrireTexte('Films', 'x', undefined), 400);
  await refus(f.ecrireTexte('lien.txt', 'pirate', undefined), 404);                                              // lien vers l'extérieur
  assert.equal(await readFile(join(dehors, 'mot-de-passe.txt'), 'utf8'), 'interdit');
  assert.deepEqual(await readdir(join(racine, 'Films')), ['idees.md']);                                          // aucun fichier temporaire oublié
});

test('fichiers : les variantes gardent un nom de 200 caractères valide en duplication et restauration', async (t) => {
  const { f, racine } = await prepare(t);
  const nom = 'a'.repeat(196) + '.txt';
  await writeFile(join(racine, 'Films', nom), 'original');
  assert.deepEqual(await f.copier('Films/' + nom, 'Films'), { nom: 'a'.repeat(190) + ' copie.txt' });
  assert.equal(await readFile(join(racine, 'Films', 'a'.repeat(190) + ' copie.txt'), 'utf8'), 'original');
  await f.supprimer('Films/' + nom);
  await writeFile(join(racine, 'Films', nom), 'homonyme');
  const entree = (await f.listerCorbeille()).elements[0].entree;
  assert.deepEqual(await f.restaurer(entree), { chemin: 'Films/' + 'a'.repeat(187) + ' restauré.txt' });
  assert.equal(await readFile(join(racine, 'Films', 'a'.repeat(187) + ' restauré.txt'), 'utf8'), 'original');
  assert.equal(await readFile(join(racine, 'Films', nom), 'utf8'), 'homonyme');

  const multioctet = 'é'.repeat(123) + '.txt';
  await mkdir(join(racine, 'Films', 'multioctet'));
  await writeFile(join(racine, 'Films', 'multioctet', multioctet), 'utf8');
  const copie = (await f.copier('Films/multioctet/' + multioctet, 'Films/multioctet')).nom;
  assert.equal(copie, 'é'.repeat(122) + ' copie.txt');
  await f.supprimer('Films/multioctet/' + multioctet);
  await writeFile(join(racine, 'Films', 'multioctet', multioctet), 'homonyme');
  const corbeille = await f.listerCorbeille();
  const restauree = (await f.restaurer(corbeille.elements.find((e) => e.nom === multioctet).entree)).chemin;
  assert.equal(restauree, 'Films/multioctet/' + 'é'.repeat(120) + ' restauré.txt');
  assert.equal(await readFile(join(racine, restauree), 'utf8'), 'utf8');
});

test('fichiers : la corbeille se lit, se restaure à l’emplacement d’origine et se purge élément par élément', async (t) => {
  const { f, racine } = await prepare(t);
  await writeFile(join(racine, 'Films', 'film.txt'), 'f');
  await f.supprimer('Films/film.txt');
  let c = await f.listerCorbeille();
  assert.equal(c.elements.length, 1);
  assert.deepEqual([c.elements[0].nom, c.elements[0].type, c.elements[0].origine], ['film.txt', 'fichier', 'Films']);
  assert.ok(Number.isFinite(c.elements[0].supprime));
  assert.deepEqual(await f.restaurer(c.elements[0].entree), { chemin: 'Films/film.txt' });
  assert.equal(await readFile(join(racine, 'Films', 'film.txt'), 'utf8'), 'f');
  assert.equal((await f.listerCorbeille()).elements.length, 0);
  // Nom déjà repris : suffixe « restauré ». Dossier d'origine disparu : retour à la racine.
  await f.supprimer('Films/film.txt'); await writeFile(join(racine, 'Films', 'film.txt'), 'nouveau');
  c = await f.listerCorbeille();
  assert.deepEqual(await f.restaurer(c.elements[0].entree), { chemin: 'Films/film restauré.txt' });
  await f.supprimer('Films/film restauré.txt'); await f.supprimer('Films'); await mkdir(join(racine, 'Films'));
  await rm(join(racine, 'Films'), { recursive: true });
  c = await f.listerCorbeille();
  const entree = c.elements.find((e) => e.nom === 'film restauré.txt').entree;
  assert.deepEqual(await f.restaurer(entree), { chemin: 'film restauré.txt' });
  // Entrées invalides ou inventées refusées ; purge d'un seul élément.
  await refus(f.restaurer('../../etc/passwd'), 400);
  await refus(f.restaurer('2026-01-01T00-00-00-000Z-inconnu'), 404);
  await refus(f.purger('index.json'), 400);
  const restant = (await f.listerCorbeille()).elements[0];
  await f.purger(restant.entree);
  assert.equal((await f.listerCorbeille()).elements.some((e) => e.entree === restant.entree), false);
  await refus(f.purger(restant.entree), 404);
});

test('fichiers : tube nommé et fichiers spéciaux jamais montrés, jamais lus (et sans blocage)', async (t) => {
  const { f, racine } = await prepare(t);
  const { spawnSync } = await import('node:child_process');
  if (spawnSync('mkfifo', [join(racine, 'Films', 'tube')]).status !== 0) return t.skip('mkfifo indisponible');
  await writeFile(join(racine, 'Films', 'ok.txt'), 'ok');
  assert.deepEqual((await f.lister('Films')).elements.map((e) => e.nom), ['ok.txt']);               // le tube n'apparaît pas
  await Promise.race([refus(f.lire('Films/tube'), 400), new Promise((_, rej) => setTimeout(() => rej(new Error('lecture bloquée sur un tube')), 3000))]);
  assert.deepEqual((await f.listerSous('Films', '')).elements.map((e) => e.nom), ['ok.txt']);
  const a = await f.archiveSous('Films', '');
  const octets = Buffer.concat(await Array.fromAsync(a.flux));
  assert.doesNotMatch(octets.toString('latin1'), /tube/);
  assert.equal(a.nombre, 1);
});

test('fichiers : noms réservés refusés quelle que soit la casse ou la normalisation', () => {
  for (const mauvais of ['.CORBEILLE', '.Corbeille', '.corbeille', '.ENVOI-1', '.Envoi-abc']) assert.equal(nomValide(mauvais), false, mauvais);
  assert.throws(() => segments('.CORBEILLE/x'), (e) => e.statut === 400);
  assert.equal(nomValide('éte'), true);                       // « été » décomposé reste un nom ordinaire
  assert.equal(nomValide('envoi-public.txt'), true);
});

test('fichiers : une archive est refusée avant l’envoi si elle dépasse ses limites (éléments, profondeur, octets)', async (t) => {
  const { racine, dehors } = await prepare(t);
  const f = creerFichiers({ racine, limitesZip: { visites: 8, profondeur: 2, octets: 100 } });
  await mkdir(join(racine, 'Vrac'));
  for (let i = 0; i < 10; i++) await writeFile(join(racine, 'Vrac', `f${i}.txt`), 'x');
  await refus(f.archiveSous('Vrac', ''), 413);                      // trop d'éléments visités
  await mkdir(join(racine, 'Profond', 'a', 'b', 'c'), { recursive: true }); await writeFile(join(racine, 'Profond', 'a', 'b', 'c', 'x.txt'), 'x');
  await refus(f.archiveSous('Profond', ''), 413);                   // trop imbriqué
  await mkdir(join(racine, 'Gros')); await writeFile(join(racine, 'Gros', 'g.bin'), Buffer.alloc(500));
  await refus(f.archiveSous('Gros', ''), 413);                      // trop d'octets
  assert.ok(dehors);
});

test('fichiers : un nom apparu pendant l’envoi n’est jamais écrasé (409)', async (t) => {
  const { f, racine } = await prepare(t);
  const { writeFileSync } = await import('node:fs');
  async function* flux() { yield Buffer.from('début '); writeFileSync(join(racine, 'Films', 'course.bin'), 'déjà là'); yield Buffer.from('fin'); }
  await refus(f.televerser('Films', 'course.bin', Readable.from(flux())), 409);
  assert.equal(await readFile(join(racine, 'Films', 'course.bin'), 'utf8'), 'déjà là');
  assert.deepEqual((await readdir(join(racine, 'Films'))).sort(), ['course.bin']);              // pas de fichier temporaire oublié
});

test('corbeille : confinée à un vrai dossier de la racine, refusée sans rien écrire si elle est détournée (revue 48)', async (t) => {
  const { f, racine, dehors } = await prepare(t);
  const { symlink: lien, writeFile: ecrire } = await import('node:fs/promises');
  // 1. « .corbeille » remplacée par un lien vers un dossier extérieur : toute opération sur la corbeille est refusée AVANT d'écrire.
  await lien(dehors, join(racine, '.corbeille'));
  await refus(f.supprimer('note.txt'), 503);
  assert.equal(await readFile(join(racine, 'note.txt'), 'utf8'), 'bonjour');                 // le fichier n'a pas bougé
  assert.deepEqual((await readdir(dehors)).sort(), ['mot-de-passe.txt']);                      // rien n'est apparu à l'extérieur
  await refus(f.listerCorbeille(), 503);
  await refus(f.restaurer('2026-01-01T00-00-00-000Z-note.txt'), 503);
  await refus(f.purger('2026-01-01T00-00-00-000Z-mot-de-passe.txt'), 503);
  assert.equal(await readFile(join(dehors, 'mot-de-passe.txt'), 'utf8'), 'interdit');
  await rm(join(racine, '.corbeille'));
  // 2. « .corbeille » est un simple fichier : refusée aussi.
  await ecrire(join(racine, '.corbeille'), 'je ne suis pas un dossier');
  await refus(f.supprimer('note.txt'), 503);
  await rm(join(racine, '.corbeille'));
  // 3. Fonctionnement normal, puis index.json remplacé par un lien vers un fichier extérieur : jamais lu ni écrit à travers le lien.
  await f.supprimer('note.txt');
  assert.equal((await f.listerCorbeille()).elements.length, 1);
  await rm(join(racine, '.corbeille', 'index.json'));
  await lien(join(dehors, 'mot-de-passe.txt'), join(racine, '.corbeille', 'index.json'));
  assert.equal((await f.listerCorbeille()).elements[0].origine, '');                         // l'index lié n'est pas lu
  await f.supprimer('page.html');
  assert.equal(await readFile(join(dehors, 'mot-de-passe.txt'), 'utf8'), 'interdit');         // et rien n'a été écrit dedans
  assert.equal((await f.listerCorbeille()).elements.length, 2);
});
