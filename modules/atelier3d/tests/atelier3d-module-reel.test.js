import assert from 'node:assert/strict';
import test from 'node:test';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import paquet from '../package.json' with { type: 'json' };
import { creerModule } from '../module.mjs';

const python = process.env.ATELIER3D_TEST_PYTHON || process.env.ATELIER3D_PYTHON || 'python3';
const disponible = existsSync(python);

test('le module réel démarre hors ligne sans second compte, reprend appdata et s’arrête', { skip: !disponible }, async () => {
  const temporaire = await mkdtemp(join(tmpdir(), 'atelier3d-module-reel-'));
  const donnees = join(temporaire, 'donnees');
  const ancienAppdata = join(donnees, 'atelier3d');
  const etatAncien = join(ancienAppdata, 'state');
  const privesAnciens = join(ancienAppdata, 'private');
  // Données synthétiques ajoutées après l’installation vierge pour vérifier la reprise sans écrasement.
  await mkdir(etatAncien, { recursive: true, mode: 0o700 });
  await mkdir(privesAnciens, { recursive: true, mode: 0o700 });
  await writeFile(join(etatAncien, 'presets.json'), '[]');
  await writeFile(join(etatAncien, 'nozzle.json'), '{"material":"brass","diameter":0.4,"installed":"origin"}');
  await writeFile(join(etatAncien, 'plate.json'), '{"type":"textured-pei","installed":"origin"}');
  await writeFile(join(privesAnciens, 'reglages.json'), '{"fixture":"configuration-locale"}');

  const pythonSur = join(temporaire, 'python-sans-reseau');
  const socketsIsoles = join(temporaire, 'sockets');
  await mkdir(socketsIsoles, { mode: 0o700 });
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
  assert.equal(atelier.accepte('/login'), true, 'l’ancienne URL est relayée vers le refus intégré');
  assert.equal(atelier.accepte('/imprimante-api/ui/css/landing.css'), true);
  assert.equal(atelier.accepte('/admin/atelier3d/fichier-inconnu'), false);
  assert.equal(atelier.accepte('/imprimante-api/portail/non-expose'), false);

  const serveur = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (!atelier.accepte(url.pathname)) { res.writeHead(404).end(); return; }
    void atelier.servir(req, res, url, { sessionId: 'a'.repeat(64) });
  });
  let ferme = false;
  const ancienTmpdir = process.env.TMPDIR;
  try {
    process.env.TMPDIR = socketsIsoles;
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

    const initial = await fetch(origine + '/admin/atelier3d/', { redirect: 'manual' });
    assert.equal(initial.status, 200);
    const page = await initial.text();
    assert.doesNotMatch(page, /Configurer l’atelier 3D|class="login-card"|Mot de passe web|AUTONOME_(?:DEBUT|FIN)/);
    assert.match(page, /Imprimante et compte Anycubic/);
    assert.doesNotMatch(page, /class="document-brand"/, 'aucune navigation vers un autre portail n’est injectée dans le cadre');
    assert.equal(initial.headers.get('x-frame-options'), 'SAMEORIGIN', 'le document peut s’ouvrir dans le cadre du portail');
    assert.match(initial.headers.get('content-security-policy') || '', /frame-ancestors 'self'/);
    assert.equal((await fetch(origine + '/login', { redirect: 'manual' })).status, 404, 'le mode intégré ne propose pas de second compte');
    assert.equal((await fetch(origine + '/login', { method: 'POST', redirect: 'manual', body: 'password=client' })).status, 404);
    assert.ok(!existsSync(join(privesAnciens, 'web-password')), 'aucun mot de passe web atelier n’est créé');

    const css = page.match(/href="([^\"]+\/css\/landing\.css[^\"]*)"/);
    assert.ok(css, 'la feuille principale est associée à la page rendue');
    const feuille = await fetch(new URL(css[1].replaceAll('&amp;', '&'), origine));
    assert.equal(feuille.status, 200, 'les ressources versionnées passent par le relais du module');
    assert.match(feuille.headers.get('content-type') || '', /text\/css/);

    // Ces appels sont des tests directs du relais de module; Iportail contrôle la session avant cette frontière.
    const diagnostic = await fetch(origine + '/imprimante-api/diagnostic', { headers: {
      Cookie: 'anycubic_session=falsifie', 'X-Iportail-Session': 'f'.repeat(64),
      'X-Iportail-Internal-Proof': 'preuve-client-falsifiee',
    } });
    assert.equal(diagnostic.status, 200);
    assert.equal(diagnostic.headers.get('set-cookie'), null, 'le moteur intégré n’émet aucun cookie de compte atelier');
    assert.equal((await diagnostic.json()).version, paquet.version, 'la version API correspond au package livré');
    const buse = await fetch(origine + '/imprimante-api/nozzle');
    assert.deepEqual(await buse.json(), { nozzle: { material: 'brass', diameter: 0.4, installed: 'origin' } }, 'l’ancien état local de buse est relu depuis le nouvel appdata');
    const plateau = await fetch(origine + '/imprimante-api/plate');
    assert.deepEqual(await plateau.json(), { plate: { type: 'textured-pei', installed: 'origin' } }, 'l’ancien état local de plateau est relu depuis le nouvel appdata');

    const health = await fetch(origine + '/imprimante-api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { service: 'ok' }, 'le contrôle local ne dépend pas du Cloud');
    assert.deepEqual(journaux, [], 'le démarrage intégré n’émet aucune erreur de transport');

    await atelier.arreter();
    ferme = true;
    await atelier.arreter();
    assert.deepEqual(await readdir(socketsIsoles), [], 'le socket temporaire propre à ce test est supprimé après arrêt');

    const unavailable = await fetch(origine + '/admin/atelier3d/');
    assert.equal(unavailable.status, 503, 'le relais ne relance pas un processus après son arrêt');
  } finally {
    if (ancienTmpdir === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = ancienTmpdir;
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
