import assert from 'node:assert/strict';
import test from 'node:test';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import paquet from '../package.json' with { type: 'json' };
import { creerModule } from '../module.mjs';

const python = process.env.ATELIER3D_TEST_PYTHON || process.env.ATELIER3D_PYTHON || 'python3';
const disponible = existsSync(python);

test('le module réel démarre hors ligne, reprend appdata, sert la connexion et s’arrête', { skip: !disponible }, async () => {
  const temporaire = await mkdtemp(join(tmpdir(), 'atelier3d-module-reel-'));
  const donnees = join(temporaire, 'donnees');
  const ancienAppdata = join(donnees, 'atelier3d');
  const etatAncien = join(ancienAppdata, 'state');
  const privesAnciens = join(ancienAppdata, 'private');
  const motDePasseLocalTest = randomBytes(24).toString('hex');
  const preparateur = spawnSync(python, ['-c', [
    'import os, sys',
    'sys.path.insert(0, sys.argv[1])',
    'from outils.preparer_appdata import preparer',
    'print(preparer(sys.argv[2], os.environ.pop("ATELIER3D_BOOTSTRAP_TEST_PASSWORD")))',
  ].join('; '), fileURLToPath(new URL('../', import.meta.url)), ancienAppdata], {
    encoding: 'utf8',
    env: { ...process.env, ATELIER3D_BOOTSTRAP_TEST_PASSWORD: motDePasseLocalTest },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.equal(preparateur.status, 0, `La préparation de l’appdata vierge échoue : ${preparateur.stderr}`);
  assert.equal(preparateur.stdout.trim(), 'cree');
  // Données synthétiques ajoutées après l’installation vierge pour vérifier la reprise sans écrasement.
  await mkdir(etatAncien, { recursive: true, mode: 0o700 });
  await writeFile(join(etatAncien, 'presets.json'), '[]');
  await writeFile(join(etatAncien, 'nozzle.json'), '{"material":"brass","diameter":0.4,"installed":"origin"}');
  await writeFile(join(etatAncien, 'plate.json'), '{"type":"textured-pei","installed":"origin"}');
  await writeFile(join(privesAnciens, 'reglages.json'), '{"fixture":"configuration-locale"}');

  const pythonSur = join(temporaire, 'python-sans-reseau');
  const trace = join(temporaire, 'python-erreur-test.txt');
  const gardeReseau = `#!${python}\nimport os, runpy, socket, sys, traceback\nsys.stderr = open(${JSON.stringify(trace)}, 'a', buffering=1)\noriginal = socket.socket.connect\noriginal_ex = socket.socket.connect_ex\ndef connexion_locale_uniquement(sock, adresse):\n    if sock.family != socket.AF_UNIX:\n        raise OSError('Réseau désactivé par le test isolé')\n    return original(sock, adresse)\ndef connexion_ex_locale_uniquement(sock, adresse):\n    if sock.family != socket.AF_UNIX:\n        raise OSError('Réseau désactivé par le test isolé')\n    return original_ex(sock, adresse)\nsocket.socket.connect = connexion_locale_uniquement\nsocket.socket.connect_ex = connexion_ex_locale_uniquement\nscript, *arguments = sys.argv[2:]\nsys.path.insert(0, os.path.dirname(script))\nsys.argv = [script, *arguments]\ntry:\n    runpy.run_path(script, run_name='__main__')\nexcept BaseException:\n    with open(${JSON.stringify(trace)}, 'a') as sortie:\n        sortie.write(traceback.format_exc())\n    raise\n`;
  await writeFile(pythonSur, gardeReseau, { mode: 0o700 });
  await chmod(pythonSur, 0o700);

  const journaux = [];
  const atelier = creerModule({
    env: { ATELIER3D_MODE: 'actif', ATELIER3D_PYTHON: pythonSur, ATELIER3D_UTILISATEUR: 'fixture-admin', TZ: 'Europe/Paris' },
    dossierDonnees: donnees,
    journal: (message) => journaux.push(message),
  });
  assert.ok(atelier, 'le mode actif crée bien le module');
  assert.equal(atelier.demo, false);
  assert.equal(atelier.accepte('/admin/atelier3d/'), true);
  assert.equal(atelier.accepte('/login'), true);
  assert.equal(atelier.accepte('/imprimante-api/ui/css/landing.css'), true);
  assert.equal(atelier.accepte('/admin/atelier3d/fichier-inconnu'), false);
  assert.equal(atelier.accepte('/imprimante-api/portail/non-expose'), false);

  const serveur = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (!atelier.accepte(url.pathname)) { res.writeHead(404).end(); return; }
    void atelier.servir(req, res, url);
  });
  let ferme = false;
  try {
    const repertoiresAvantDemarrage = new Set((await readdir(tmpdir())).filter((nom) => nom.startsWith('nx3d-')));
    serveur.listen(0, '127.0.0.1');
    await once(serveur, 'listening');
    const origine = `http://127.0.0.1:${serveur.address().port}`;

    // Une seule requête locale démarre le véritable serveur Python et son socket Unix privé.
    let releve;
    try { releve = await atelier.lireReleve(); }
    catch (erreur) {
      const detail = existsSync(trace) ? await readFile(trace, 'utf8') : erreur.message;
      assert.fail(`Le serveur Python réel ne démarre pas dans le dossier isolé : ${detail}`);
    }
    assert.ok(['unavailable', 'unknown', 'unmonitored'].includes(releve.availability), 'sans compte, la lecture reste dans un état non opérationnel explicite');
    assert.equal(releve.printer, null);
    await assert.rejects(atelier.lireReleve('machine-inconnue'), { diagnostic: 'imprimante_introuvable' });
    assert.equal((await readFile(join(etatAncien, 'presets.json'), 'utf8')), '[]');
    assert.equal((await readFile(join(etatAncien, 'nozzle.json'), 'utf8')), '{"material":"brass","diameter":0.4,"installed":"origin"}');
    assert.equal((await readFile(join(etatAncien, 'plate.json'), 'utf8')), '{"type":"textured-pei","installed":"origin"}');
    assert.equal((await readFile(join(privesAnciens, 'reglages.json'), 'utf8')), '{"fixture":"configuration-locale"}');

    const entree = await fetch(origine + '/admin/atelier3d/', { redirect: 'manual' });
    assert.equal(entree.status, 303, `le chemin portail est transposé vers la page protégée du moteur; journaux=${JSON.stringify(journaux)} python=${existsSync(trace) ? await readFile(trace, 'utf8') : ''}`);
    assert.equal(entree.headers.get('location'), '/login', 'la redirection reste sous le portail');
    const login = await fetch(origine + '/login');
    assert.equal(login.status, 200, 'l’écran de connexion s’affiche au premier lancement sans compte');
    const html = await login.text();
    assert.match(html, /name="username"/);
    assert.match(html, /name="password"/);
    assert.doesNotMatch(html, /https?:\/\/(?!atelier\.invalid)/, 'la page de connexion ne requiert aucune ressource externe');

    const css = html.match(/href="([^\"]+\/css\/landing\.css[^\"]*)"/);
    assert.ok(css, 'la feuille principale est associée à la page rendue');
    const feuille = await fetch(new URL(css[1].replaceAll('&amp;', '&'), origine));
    assert.equal(feuille.status, 200, 'les ressources versionnées passent par le relais du module');
    assert.match(feuille.headers.get('content-type') || '', /text\/css/);

    // Identifiant Web aléatoire réservé au test : aucune identité Cloud n’est configurée.
    const connexion = await fetch(origine + '/login', {
      method: 'POST', redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origine },
      body: new URLSearchParams({ username: 'fixture-admin', password: motDePasseLocalTest }),
    });
    assert.equal(connexion.status, 303, 'le formulaire de connexion fonctionne via le relais');
    assert.equal(connexion.headers.get('location'), '/admin/atelier3d/', 'après connexion, retour au chemin Atelier intégré');
    const cookie = connexion.headers.get('set-cookie')?.split(';', 1)[0];
    assert.ok(cookie?.startsWith('anycubic_session='), 'le relais conserve uniquement le cookie de session prévu');
    const diagnostic = await fetch(origine + '/imprimante-api/diagnostic', { headers: { Cookie: cookie } });
    assert.equal(diagnostic.status, 200);
    assert.equal((await diagnostic.json()).version, paquet.version, 'la version API correspond au package livré');
    const buse = await fetch(origine + '/imprimante-api/nozzle', { headers: { Cookie: cookie } });
    assert.deepEqual(await buse.json(), { nozzle: { material: 'brass', diameter: 0.4, installed: 'origin' } }, 'l’ancien état local de buse est relu depuis le nouvel appdata');
    const plateau = await fetch(origine + '/imprimante-api/plate', { headers: { Cookie: cookie } });
    assert.deepEqual(await plateau.json(), { plate: { type: 'textured-pei', installed: 'origin' } }, 'l’ancien état local de plateau est relu depuis le nouvel appdata');

    const health = await fetch(origine + '/imprimante-api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { service: 'ok' }, 'le contrôle local ne dépend pas du Cloud');
    assert.deepEqual(journaux, [], 'le démarrage sans compte n’émet aucune erreur de transport');

    await atelier.arreter();
    ferme = true;
    await atelier.arreter();
    const repertoiresApresArret = (await readdir(tmpdir())).filter((nom) => nom.startsWith('nx3d-'));
    assert.deepEqual(repertoiresApresArret.filter((nom) => !repertoiresAvantDemarrage.has(nom)), [], 'le socket temporaire est supprimé après arrêt');

    const unavailable = await fetch(origine + '/admin/atelier3d/');
    assert.equal(unavailable.status, 503, 'le relais ne relance pas un processus après son arrêt');
  } finally {
    if (!ferme) await atelier.arreter();
    serveur.closeAllConnections();
    if (serveur.listening) { serveur.close(); await once(serveur, 'close'); }
    await rm(temporaire, { recursive: true, force: true });
  }
});

test('la version et les dépendances Python intégrées correspondent au module livré', async () => {
  const requirements = await readFile(new URL('../serveur/requirements.txt', import.meta.url), 'utf8');
  assert.match(requirements, /^aiohttp==3\.14\.5$/m);
  assert.match(requirements, /^paho-mqtt==2\.2\.0$/m);
  assert.equal(paquet.version, '1.0.0');
  assert.equal(paquet.type, 'module');
});
