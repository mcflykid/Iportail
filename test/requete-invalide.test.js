import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';

function statutHttp(server, cible) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port: server.address().port });
    socket.setTimeout(3000, () => socket.destroy(new Error('Délai de la requête de test dépassé')));
    const blocs = [];
    socket.on('error', reject);
    socket.on('data', (bloc) => blocs.push(bloc));
    socket.once('connect', () => socket.write(
      `GET ${cible} HTTP/1.1\r\nHost: 127.0.0.1:${server.address().port}\r\nConnection: close\r\n\r\n`));
    socket.once('close', () => {
      const ligne = Buffer.concat(blocs).toString('latin1').split('\r\n', 1)[0];
      resolve(Number(ligne.split(' ')[1]));
    });
  });
}

test('les chemins HTTP invalides sont des erreurs client sur les deux écoutes', async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'requete-invalide-'));
  const erreurs = [];
  const app = creerApplication({
    dossierDonnees: dossier,
    env: { DEV: '1', EXIGER_2FA: '0' },
    journal: (message) => { if (message.startsWith('[erreur]')) erreurs.push(message); },
  });

  try {
    for (const serveur of [app.publique, app.admin]) {
      serveur.listen(0, '127.0.0.1');
      await once(serveur, 'listening');
    }

    assert.equal(await statutHttp(app.publique, '//'), 400);
    assert.equal(await statutHttp(app.admin, '//'), 400);
    assert.equal(await statutHttp(app.publique, '/'), 200);
    assert.equal(await statutHttp(app.admin, '/'), 200);
    assert.equal(await statutHttp(app.admin, '/admin/api/prive/informations'), 401);
    assert.deepEqual(erreurs, []);
  } finally {
    for (const serveur of [app.admin, app.publique]) {
      serveur.closeAllConnections?.();
      if (serveur.listening) await new Promise((resolve) => serveur.close(resolve));
    }
    app.connexions?.fermer?.();
    await app.supervision?.arreter?.();
    await app.arreterModules();
    await rm(dossier, { recursive: true, force: true });
  }
});
