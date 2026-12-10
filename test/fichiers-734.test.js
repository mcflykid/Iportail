// Fichiers (#734) : conflits à l'envoi, recherche dans les sous-dossiers et étiquettes. Arborescence fictive, liens compris.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, symlink, rm, realpath, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { creerFichiers } from '../modules/fichiers/serveur/fichiers.js';

async function prepare(t, options = {}) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'iportail-fichiers-734-')));
  const racine = join(base, 'partage'), dehors = join(base, 'dehors'), donnees = join(base, 'donnees');
  await Promise.all([mkdir(join(racine, 'Albums', 'Ete', 'Plage'), { recursive: true }), mkdir(dehors), mkdir(donnees)]);
  await writeFile(join(racine, 'Albums', 'Ete', 'Plage', 'carte-plage.txt'), 'A');
  await writeFile(join(racine, 'Albums', 'carte-albums.txt'), 'B');
  await writeFile(join(racine, 'Albums', 'Ete', 'Éléphant.txt'), 'C');
  await writeFile(join(dehors, 'carte-secrete.txt'), 'interdit');
  await mkdir(join(dehors, 'sous-dossier-carte'));
  await symlink(dehors, join(racine, 'Albums', 'evasion'));
  await symlink(join(dehors, 'carte-secrete.txt'), join(racine, 'Albums', 'carte-lien.txt'));
  t.after(() => rm(base, { recursive: true, force: true }));
  return { base, racine, dehors, donnees, f: creerFichiers({ racine, dossierDonnees: donnees, limiteEnvoi: 10_000, ...options }) };
}
const refus = (p, statut) => assert.rejects(p, (e) => e.statut === statut);
const flux = (...morceaux) => Readable.from(morceaux.map((m) => Buffer.from(m)));

test('conflit : par défaut le serveur refuse, sans toucher au fichier existant', async (t) => {
  const { f, racine } = await prepare(t);
  await f.televerser('Albums', 'a.txt', flux('un'));
  await refus(f.televerser('Albums', 'a.txt', flux('deux')), 409);
  await refus(f.televerser('Albums', 'a.txt', flux('deux'), { conflit: 'refuser' }), 409);
  await refus(f.televerser('Albums', 'a.txt', flux('deux'), { conflit: 'ecraser' }), 400);
  assert.equal(await readFile(join(racine, 'Albums', 'a.txt'), 'utf8'), 'un');
  assert.ok(!(await readdir(join(racine, 'Albums'))).some((n) => n.startsWith('.envoi-')), 'aucun fichier temporaire');
});

test('conflit : remplacer ne change que le fichier visé', async (t) => {
  const { f, racine, dehors } = await prepare(t);
  await f.televerser('Albums', 'a.txt', flux('un'));
  await f.televerser('Albums', 'b.txt', flux('autre'));
  const r = await f.televerser('Albums', 'a.txt', flux('deux'), { conflit: 'remplacer' });
  assert.deepEqual(r, { taille: 4, nom: 'a.txt', remplace: true });
  assert.equal(await readFile(join(racine, 'Albums', 'a.txt'), 'utf8'), 'deux');
  assert.equal(await readFile(join(racine, 'Albums', 'b.txt'), 'utf8'), 'autre');
  // Remplacer un nom absent revient à créer.
  assert.equal((await f.televerser('Albums', 'neuf.txt', flux('x'), { conflit: 'remplacer' })).remplace, false);
  // Un dossier et un lien ne se remplacent pas ; la cible du lien reste intacte.
  await refus(f.televerser('Albums', 'Ete', flux('x'), { conflit: 'remplacer' }), 409);
  await refus(f.televerser('Albums', 'carte-lien.txt', flux('x'), { conflit: 'remplacer' }), 409);
  assert.equal(await readFile(join(dehors, 'carte-secrete.txt'), 'utf8'), 'interdit');
});

test('conflit : garder les deux donne un nom libre et n’écrase rien', async (t) => {
  const { f, racine } = await prepare(t);
  await f.televerser('Albums', 'photo.jpg', flux('original'));
  const un = await f.televerser('Albums', 'photo.jpg', flux('copie1'), { conflit: 'garder' });
  const deux = await f.televerser('Albums', 'photo.jpg', flux('copie2'), { conflit: 'garder' });
  assert.equal(un.nom, 'photo (1).jpg');
  assert.equal(deux.nom, 'photo (2).jpg');
  assert.equal(await readFile(join(racine, 'Albums', 'photo.jpg'), 'utf8'), 'original');
  assert.equal(await readFile(join(racine, 'Albums', 'photo (1).jpg'), 'utf8'), 'copie1');
  assert.equal(await readFile(join(racine, 'Albums', 'photo (2).jpg'), 'utf8'), 'copie2');
  // Nom libre : « garder » garde le nom d'origine.
  assert.equal((await f.televerser('Albums', 'libre.jpg', flux('x'), { conflit: 'garder' })).nom, 'libre.jpg');
  // Nom très long : le nom numéroté reste valide.
  const long = 'x'.repeat(200);
  await f.televerser('Albums', long, flux('a'));
  const variante = (await f.televerser('Albums', long, flux('b'), { conflit: 'garder' })).nom;
  assert.ok(variante.length <= 200 && variante.endsWith(' (1)') && variante !== long);
  assert.ok(!(await readdir(join(racine, 'Albums'))).some((n) => n.startsWith('.envoi-')));
});

test('conflit : course simulée, le fichier apparu pendant l’envoi n’est jamais écrasé', async (t) => {
  const { f, racine } = await prepare(t);
  // Le nom est libre à la vérification ; un autre programme le crée pendant la réception du corps.
  const course = (contenu) => Readable.from((async function* () {
    yield Buffer.from(contenu);
    await writeFile(join(racine, 'Albums', 'course.txt'), 'concurrent');
  })());
  await refus(f.televerser('Albums', 'course.txt', course('moi')), 409);
  assert.equal(await readFile(join(racine, 'Albums', 'course.txt'), 'utf8'), 'concurrent');
  await rm(join(racine, 'Albums', 'course.txt'));
  const garde = await f.televerser('Albums', 'course.txt', course('moi'), { conflit: 'garder' });
  assert.equal(garde.nom, 'course (1).txt');
  assert.equal(await readFile(join(racine, 'Albums', 'course.txt'), 'utf8'), 'concurrent');
  assert.equal(await readFile(join(racine, 'Albums', 'course (1).txt'), 'utf8'), 'moi');
  assert.ok(!(await readdir(join(racine, 'Albums'))).some((n) => n.startsWith('.envoi-')));
});

test('recherche : trouve dans les sous-dossiers, sans accent ni casse, sans suivre les liens hors du volume', async (t) => {
  const { f } = await prepare(t);
  const { resultats, tronque } = await f.chercher('', 'CARTE');
  assert.equal(tronque, null);
  assert.deepEqual(resultats.map((r) => r.chemin).sort(), ['Albums/Ete/Plage/carte-plage.txt', 'Albums/carte-albums.txt']);
  assert.deepEqual((await f.chercher('', 'elephant')).resultats.map((r) => r.chemin), ['Albums/Ete/Éléphant.txt']);
  assert.deepEqual((await f.chercher('Albums/Ete', 'carte')).resultats.map((r) => r.chemin), ['Albums/Ete/Plage/carte-plage.txt']);
  // Ni le lien de dossier, ni le lien de fichier, ni leur contenu.
  assert.ok(!(await f.chercher('', 'secrete')).resultats.length);
  assert.ok(!(await f.chercher('', 'sous-dossier')).resultats.length);
  assert.ok(!(await f.chercher('', 'evasion')).resultats.length);
});

test('recherche : refuse « .. », les liens de départ, les requêtes invalides et la corbeille', async (t) => {
  const { f } = await prepare(t);
  await refus(f.chercher('..', 'carte'), 400);
  await refus(f.chercher('Albums/../..', 'carte'), 400);
  await refus(f.chercher('/etc', 'carte'), 400);
  await refus(f.chercher('Albums/evasion', 'carte'), 404);
  for (const q of ['', '   ', undefined, 'a\u0000b', 'x'.repeat(101)]) await refus(f.chercher('', q), 400);
  await f.supprimer('Albums/carte-albums.txt');
  assert.ok(!(await f.chercher('', 'carte-albums')).resultats.length, 'la corbeille n’est pas parcourue');
});

test('recherche : bornes en résultats, profondeur, dossiers, entrées, durée et annulation', async (t) => {
  const { f, racine } = await prepare(t);
  for (let i = 0; i < 10; i++) await writeFile(join(racine, `lot-${i}.txt`), 'x');
  const limite = await f.chercher('', 'lot-', { limites: { resultats: 4 } });
  assert.equal(limite.resultats.length, 4);
  assert.equal(limite.tronque, 'resultats');
  const plat = await f.chercher('', 'carte', { limites: { profondeur: 1 } });
  assert.deepEqual(plat.resultats.map((r) => r.chemin), ['Albums/carte-albums.txt']);
  assert.equal((await f.chercher('', 'carte', { limites: { dossiers: 1 } })).tronque, 'dossiers');
  assert.equal((await f.chercher('', 'carte', { limites: { entrees: 2 } })).tronque, 'entrees');
  assert.equal((await f.chercher('', 'carte', { limites: { dureeMs: -1 } })).tronque, 'duree');
  const annule = new AbortController();
  annule.abort();
  const stoppee = await f.chercher('', 'carte', { signal: annule.signal });
  assert.deepEqual(stoppee, { resultats: [], tronque: 'annule' });
});

test('étiquettes : couleur de liste fermée, stockée dans les données du module et suivie au renommage', async (t) => {
  const { f, racine, donnees } = await prepare(t);
  await f.ecrireReglages({ etiquette: { chemin: 'Albums/carte-albums.txt', couleur: 'rouge' } });
  await f.ecrireReglages({ etiquette: { chemin: 'Albums', couleur: 'vert' } });
  assert.deepEqual((await f.lireReglages()).etiquettes, { 'Albums/carte-albums.txt': 'rouge', Albums: 'vert' });
  // Rien n'est écrit dans le dossier de l'utilisateur.
  assert.deepEqual((await readdir(join(racine, 'Albums'))).filter((n) => /etiquette|\.json/i.test(n)), []);
  assert.ok((await readdir(donnees)).length > 0);
  // Rechargement par une nouvelle instance.
  assert.equal((await creerFichiers({ racine, dossierDonnees: donnees }).lireReglages()).etiquettes.Albums, 'vert');
  await f.renommer('Albums', 'Photos');
  assert.deepEqual((await f.lireReglages()).etiquettes, { 'Photos/carte-albums.txt': 'rouge', Photos: 'vert' });
  await f.ecrireReglages({ etiquette: { chemin: 'Photos', couleur: null } });
  assert.deepEqual((await f.lireReglages()).etiquettes, { 'Photos/carte-albums.txt': 'rouge' });
  await f.supprimer('Photos/carte-albums.txt');
  assert.deepEqual((await f.lireReglages()).etiquettes, {});
  // Refus : couleur libre, chemin hors du volume, lien, élément absent, forme invalide.
  await refus(f.ecrireReglages({ etiquette: { chemin: 'Photos', couleur: 'url(x)' } }), 400);
  await refus(f.ecrireReglages({ etiquette: { chemin: '../dehors', couleur: 'rouge' } }), 400);
  await refus(f.ecrireReglages({ etiquette: { chemin: 'Photos/evasion', couleur: 'rouge' } }), 404);
  await refus(f.ecrireReglages({ etiquette: { chemin: 'Photos/absent', couleur: 'rouge' } }), 404);
  await refus(f.ecrireReglages({ etiquette: 'rouge' }), 400);
});

test('routes : envoi avec conflit, recherche et étiquette exigent session, origine et CSRF', async (t) => {
  const [{ creerApplication }, { fileURLToPath }] = await Promise.all([import('./serveur-fixture.mjs'), import('node:url')]);
  const essais = new URL('../data/runtime/', import.meta.url);
  await mkdir(essais, { recursive: true });
  const base = await mkdtemp(fileURLToPath(new URL('fichiers-734-', essais)));
  t.after(() => rm(base, { recursive: true, force: true }));
  const racine = base + '/fictif';
  await mkdir(racine + '/Dossier', { recursive: true });
  await writeFile(racine + '/Dossier/rapport.txt', 'ancien');
  const app = creerApplication({ modulesActifs: ['fichiers'], dossierDonnees: base + '/etat', env: { DEV: '1', AUTH_DESACTIVEE: '1', FICHIERS_RACINE: racine, DATA_DIR: base + '/etat' }, journal() {} });
  t.after(async () => { await app.supervision?.arreter(); });
  const requete = (chemin, { methode = 'GET', corps, csrf, origine = 'http://127.0.0.1', serveur = app.admin } = {}) => new Promise((resolve, reject) => {
    const tampon = corps === undefined ? [] : [Buffer.from(typeof corps === 'string' ? corps : JSON.stringify(corps))];
    const req = Object.assign(Readable.from(tampon), {
      method: methode, url: '/admin/api/' + chemin,
      headers: { host: '127.0.0.1', ...(methode === 'POST' ? { 'content-type': typeof corps === 'string' ? 'application/octet-stream' : 'application/json', 'x-csrf': csrf ?? '', origin: origine,
        ...(typeof corps === 'string' ? { 'content-length': String(tampon[0].length) } : {}) } : {}) },
      socket: { remoteAddress: '127.0.0.1' },
    });
    let statut;
    const res = { setHeader() {}, writeHead(code) { statut = code; }, on() {}, once() {}, end(texte) { resolve({ statut, donnees: texte ? JSON.parse(texte) : null }); } };
    Promise.resolve(serveur.listeners('request')[0](req, res)).catch(reject);
  });
  const { donnees: session } = await requete('etat');
  const envoi = (query, corps, options = {}) => requete('prive/fichiers/envoi?' + new URLSearchParams(query), { methode: 'POST', corps, csrf: session.csrf, ...options });
  const q = { dossier: 'Dossier', nom: 'rapport.txt' };
  // Sans jeton CSRF ou avec une autre origine : refus, rien n'est écrit.
  assert.equal((await requete('prive/fichiers/envoi?' + new URLSearchParams({ ...q, conflit: 'remplacer' }), { methode: 'POST', corps: 'pirate' })).statut, 403);
  assert.equal((await envoi({ ...q, conflit: 'remplacer' }, 'pirate', { origine: 'http://evil.invalid' })).statut, 403);
  assert.equal(await readFile(racine + '/Dossier/rapport.txt', 'utf8'), 'ancien');
  // Sans choix : 409. Avec « garder » : deux fichiers. Avec « remplacer » : le fichier visé change.
  assert.equal((await envoi(q, 'nouveau')).statut, 409);
  const garde = await envoi({ ...q, conflit: 'garder' }, 'nouveau');
  assert.equal(garde.statut, 200);
  assert.equal(garde.donnees.nom, 'rapport (1).txt');
  assert.equal(await readFile(racine + '/Dossier/rapport.txt', 'utf8'), 'ancien');
  assert.equal((await envoi({ ...q, conflit: 'remplacer' }, 'remplace')).statut, 200);
  assert.equal(await readFile(racine + '/Dossier/rapport.txt', 'utf8'), 'remplace');
  assert.equal((await envoi({ ...q, conflit: 'nimporte' }, 'x')).statut, 400);
  // Recherche : lecture seule avec session, absente du rôle public.
  const trouve = await requete('prive/fichiers/recherche?' + new URLSearchParams({ chemin: '', q: 'rapport' }));
  assert.equal(trouve.statut, 200);
  assert.deepEqual(trouve.donnees.resultats.map((r) => r.chemin).sort(), ['Dossier/rapport (1).txt', 'Dossier/rapport.txt']);
  assert.equal((await requete('prive/fichiers/recherche?q=rapport', { serveur: app.publique })).statut, 404);
  assert.equal((await requete('prive/fichiers/recherche?' + new URLSearchParams({ chemin: '..', q: 'x' }))).statut, 400);
  // Récents : la route HTTP doit exister (le bouton « Récents » recevait 404), en lecture seule et hors du rôle public.
  const recents = await requete('prive/fichiers/recents');
  assert.equal(recents.statut, 200);
  assert.ok(recents.donnees.resultats.some((r) => r.chemin === 'Dossier/rapport.txt'));
  assert.equal((await requete('prive/fichiers/recents', { serveur: app.publique })).statut, 404);
  assert.equal((await requete('prive/fichiers/recents', { methode: 'POST', corps: {}, csrf: session.csrf })).statut, 405);
  // Étiquette : écriture par POST dédié avec CSRF et origine.
  const corps = { etiquette: { chemin: 'Dossier', couleur: 'orange' } };
  assert.equal((await requete('prive/fichiers/reglages', { methode: 'POST', corps })).statut, 403);
  assert.equal((await requete('prive/fichiers/reglages', { methode: 'POST', corps, csrf: session.csrf, origine: 'http://evil.invalid' })).statut, 403);
  assert.equal((await requete('prive/fichiers/reglages', { methode: 'POST', corps, csrf: session.csrf })).statut, 200);
  assert.equal((await requete('prive/fichiers/reglages')).donnees.etiquettes.Dossier, 'orange');
  assert.equal((await requete('prive/fichiers/recherche?q=x', { methode: 'POST', corps: {}, csrf: session.csrf })).statut, 405);
});

test('récents : les fichiers du volume du plus récent au plus ancien, sans dossiers ni liens', async (t) => {
  const { f, racine } = await prepare(t);
  await utimes(join(racine, 'Albums', 'carte-albums.txt'), new Date('2020-01-01'), new Date('2020-01-01'));
  const { resultats } = await f.chercher('', '', { recents: true });
  assert.deepEqual(resultats.map((r) => r.type), ['fichier', 'fichier', 'fichier']);
  assert.equal(resultats.at(-1).chemin, 'Albums/carte-albums.txt');
});
