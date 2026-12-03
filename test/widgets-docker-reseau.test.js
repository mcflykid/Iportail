import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const safari = process.env.IPORTAIL_TEST_SAFARI === '1';
const chrome = safari ? null : await chromiumPourTests();

for (const preference of safari ? [null] : ['no-preference', 'reduce']) {
  const titre = 'Les widgets Docker rendent les mesures réseau et le verre commun'
    + (preference === 'reduce' ? ' avec transparence réduite' : '');
  test(titre, { skip: !safari && !chrome, timeout: 45_000 }, (t) => verifierRendu(t, preference));
}

async function verifierRendu(t, preference) {
  let terminer;
  const resultat = new Promise((resolve) => { terminer = resolve; });
  const serveur = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/resultat' && req.method === 'POST') {
      let corps = '';
      for await (const partie of req) corps += partie;
      res.writeHead(204).end();
      terminer(corps);
      return;
    }
    const fichier = url.pathname === '/' ? 'test/fixtures/widgets-docker-reseau.html'
      : /^(?:\/web\/public\/[\w.-]+\.(?:js|css)|\/assets\/[\w/.-]+)$/.test(url.pathname)
        && !url.pathname.includes('..') ? url.pathname.slice(1) : null;
    const type = url.pathname === '/' ? 'text/html' : url.pathname.endsWith('.js') ? 'text/javascript'
      : url.pathname.endsWith('.css') ? 'text/css' : 'application/octet-stream';
    try {
      if (!fichier) { res.writeHead(404).end(); return; }
      const contenu = await readFile(new URL('../' + fichier, import.meta.url));
      res.writeHead(200, { 'Content-Type': type }).end(contenu);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve) => serveur.listen(0, '127.0.0.1', resolve));
  t.after(() => { serveur.closeAllConnections(); serveur.close(); });
  const origine = `http://127.0.0.1:${serveur.address().port}`;
  if (safari) {
    execFileSync('open', ['-a', 'Safari', origine]);
  } else {
    const dossier = await mkdtemp(join(tmpdir(), 'iportail-docker-reseau-'));
    let navigateur;
    t.after(async () => {
      await navigateur?.fermer();
      await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });
    navigateur = await ouvrirChromium(chrome, join(dossier, 'chrome'), origine);
    await navigateur.appeler('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-reduced-transparency', value: preference },
    ] });
    await navigateur.appeler('Page.navigate', { url: origine + '?transparence=' + preference });
  }
  assert.equal(await resultat, 'OK');
}
