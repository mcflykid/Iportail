import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { creerApplication } from './serveur-fixture.mjs';
import { emplacementApp, groupesAlphabetiques } from '../web/admin/reglages-modele.js';

test('Apps distingue la page actuelle, le Dock, les dossiers placés et la bibliothèque', () => {
  const modele = {
    pages: [{ elements: [{ type: 'app', id: 'a' }, { type: 'dossier', id: 'd' }] }, { elements: [] }],
    dock: ['b', 'reglages'],
    dossiers: { d: { label: 'Médias', enfants: ['c'] }, orphelin: { enfants: ['e'] } },
  };
  assert.deepEqual(emplacementApp(modele, 'a', 0), { page: true, dock: false, libelle: 'Page 1' });
  assert.deepEqual(emplacementApp(modele, 'a', 1), { page: false, dock: false, libelle: 'Page 1' });
  assert.deepEqual(emplacementApp(modele, 'b', 0), { page: false, dock: true, libelle: 'Dock' });
  assert.equal(emplacementApp(modele, 'c', 0).libelle, 'Dossier « Médias »');
  assert.equal(emplacementApp(modele, 'e', 0).libelle, 'Bibliothèque seulement');
  modele.pages[1].elements.push({ type: 'app', id: 'a' });
  assert.equal(emplacementApp(modele, 'a', 1).page, true);
  assert.deepEqual(groupesAlphabetiques(['Écho', '2', 'Zèbre'], (nom) => nom, { chiffresFin: true }).map(([lettre]) => lettre), ['E', 'Z', '#']);
});

test('le diagnostic admin est en lecture seule et projette les états sans les données des sources', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'reglages-102-'));
  const lectures = [];
  const app = creerApplication({ dossierDonnees, journal() {}, env: { ROLE: 'tout', DEV: '1', EXIGER_2FA: '0' },
    sourcesPrivees: { async lire(nom, arg) {
      lectures.push([nom, arg]);
      if (arg === 'plex') throw Error('adresse interne confidentielle');
      return { demo: nom === 'conteneurs', etat: 'ok', url: 'http://adresse-interne', cle: 'valeur-confidentielle' };
    } },
  });
  t.after(async () => {
    await app.supervision.arreter();
    await rm(dossierDonnees, { recursive: true, force: true });
  });
  const chemin = '/admin/api/prive/diagnostic';
  const requete = async (serveur, method = 'GET', headers = {}, url = chemin) => {
    const req = Object.assign(Readable.from([]), { method, url, socket: { remoteAddress: '127.0.0.1' },
      headers: { host: 'localhost', ...headers } });
    const entetes = new Headers();
    let statut, contenu;
    const res = {
      setHeader(nom, valeur) { entetes.set(nom, valeur); },
      writeHead(code, extra) {
        statut = code;
        for (const [nom, valeur] of Object.entries(extra ?? {})) this.setHeader(nom, valeur);
      },
      end(octets) { this.writableEnded = true; contenu = octets; },
    };
    await serveur.listeners('request')[0](req, res);
    return new Response(contenu, { status: statut, headers: entetes });
  };
  assert.equal((await requete(app.publique)).status, 404);
  assert.equal((await requete(app.admin)).status, 401);
  assert.deepEqual(lectures, []);
  const { jeton } = app.auth.creerSession();
  const headers = { cookie: app.auth.nomCookie + '=' + jeton };
  const { csrf } = app.auth.session({ headers });
  const req = () => requete(app.admin, 'GET', headers);
  const rep = await req();
  assert.equal(rep.status, 200);
  assert.equal(rep.headers.get('cache-control'), 'no-store');
  const diagnostic = await rep.json();
  assert.equal(diagnostic.sources.docker, 'demo');
  assert.equal(diagnostic.sources['service-plex'], 'indisponible');
  assert.equal(diagnostic.sources['serveur-nexus'], 'ok');
  assert.doesNotMatch(JSON.stringify(diagnostic), /adresse.interne|confidentiel|https?:/);
  const compte = lectures.length;
  await req();
  assert.equal(lectures.length, compte);
  assert.equal((await requete(app.admin, 'GET', headers, chemin + '?source=autre')).status, 400);
  assert.equal((await requete(app.admin, 'POST', { ...headers, origin: 'http://localhost', 'x-csrf': csrf })).status, 405);
});

test('le diagnostic signale une source dont la dernière collecte a échoué', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'reglages-102-echec-'));
  const app = creerApplication({ dossierDonnees, journal() {}, env: { ROLE: 'tout', DEV: '1', EXIGER_2FA: '0' },
    sourcesPrivees: {
      async lire() { return { demo: false, etat: 'ok' }; },
      dernierEtat() { return { echec: () => true, attendre: async () => {} }; },
    },
  });
  t.after(async () => {
    await app.supervision.arreter();
    await rm(dossierDonnees, { recursive: true, force: true });
  });
  const requete = async (serveur, method, headers, url) => {
    const req = Object.assign(Readable.from([]), { method, url, socket: { remoteAddress: '127.0.0.1' },
      headers: { host: 'localhost', ...headers } });
    const entetes = new Headers();
    let statut, contenu;
    const res = {
      setHeader(nom, valeur) { entetes.set(nom, valeur); },
      writeHead(code, extra) {
        statut = code;
        for (const [nom, valeur] of Object.entries(extra ?? {})) this.setHeader(nom, valeur);
      },
      end(octets) { this.writableEnded = true; contenu = octets; },
    };
    await serveur.listeners('request')[0](req, res);
    return new Response(contenu, { status: statut, headers: entetes });
  };
  const { jeton } = app.auth.creerSession();
  const reponse = await requete(app.admin, 'GET', { cookie: app.auth.nomCookie + '=' + jeton }, '/admin/api/prive/diagnostic');
  assert.equal(reponse.status, 200);
  const diagnostic = await reponse.json();
  for (const id of ['docker', 'serveur-nexus', 'appareil-netgear']) {
    assert.equal(diagnostic.sources[id], 'indisponible', id);
  }
});
