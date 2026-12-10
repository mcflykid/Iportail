import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, mkdir, writeFile, appendFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerPartages } from '../modules/fichiers/serveur/partages.js';
import { creerFichiers } from '../modules/fichiers/serveur/fichiers.js';

test('HTTP local : HEAD, reprise, annulation avant le corps et 50 téléchargements pour cinq places', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'transferts-test-'));
  t.after(() => rm(dossierDonnees, { recursive: true, force: true }));
  const p = creerPartages({ dossierDonnees, fichiers: { infosPartage: async () => ({ nom: 'Note', type: 'fichier' }) } });
  const lien = await p.creer({ chemin: 'note.txt', limite: 5 });
  const ressource = 'fichier:note.txt';
  let partageActif = lien.id;
  const ticket = () => p.emettreTransfert(partageActif, ressource);
  let annoncer, signaler;
  const recu = new Promise((resolve) => { annoncer = resolve; });
  const ferme = new Promise((resolve) => { signaler = resolve; });
  const serveur = createServer(async (req, res) => {
    const transfert = { ticket: req.headers['x-transfert'], ressource };
    if (req.method === 'HEAD') return res.writeHead(200).end();
    const tentative = await p.ouvrirTransfert(partageActif, transfert);
    if (!tentative) return res.writeHead(404).end();
    res.once('close', () => { void tentative.terminer().then(signaler); });
    if (req.url === '/attendre') { annoncer(); return; }
    tentative.premierOctet();
    res.end(req.headers.range ? 'fin' : 'début');
  }).listen(0, '127.0.0.1');
  t.after(() => { serveur.closeAllConnections(); return new Promise((resolve) => serveur.close(resolve)); });
  await once(serveur, 'listening');
  const adresse = 'http://127.0.0.1:' + serveur.address().port;
  const envoyer = (identifiant, options = {}, chemin = '/') => fetch(adresse + chemin, {
    ...options, headers: { 'x-transfert': identifiant, ...options.headers },
  });
  const coupe = new AbortController();
  const arret = envoyer(await ticket(), { signal: coupe.signal }, '/attendre').catch(() => null);
  await recu;
  coupe.abort();
  await arret;
  await ferme;
  assert.equal((await p.lister())[0].telechargements, 0);
  const reprises = await ticket();
  assert.equal((await envoyer(reprises, { method: 'HEAD' })).status, 200);
  assert.equal(await (await envoyer(reprises)).text(), 'début');
  assert.equal(await (await envoyer(reprises, { headers: { Range: 'bytes=4-' } })).text(), 'fin');
  assert.equal((await p.lister())[0].telechargements, 1);
  const autre = await p.creer({ chemin: 'note.txt', limite: 5 });
  partageActif = autre.id;
  const tokens = await Promise.all(Array.from({ length: 50 }, () => ticket()));
  const resultats = await Promise.all(tokens.map(async (cle) => {
    const r = await envoyer(cle);
    await r.arrayBuffer();
    return r.status;
  }));
  assert.equal(resultats.filter((s) => s === 200).length, 5);
  assert.equal(resultats.filter((s) => s === 404).length, 45);
  assert.equal((await p.lister()).find((v) => v.id === autre.id).telechargements, 5);
  assert.equal((await p.trouver(lien.id)).telechargements, 1);
});

test('le ZIP écarte un membre modifié après inventaire et borne le nombre d’entrées', async (t) => {
  const racine = await mkdtemp(join(tmpdir(), 'zip-taille-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  await mkdir(join(racine, 'Dossier'));
  await writeFile(join(racine, 'Dossier', 'a.txt'), 'un');
  await writeFile(join(racine, 'Dossier', 'b.txt'), 'deux');
  await assert.rejects(creerFichiers({ racine, limitesZip: { entrees: 1 } }).archiveSous('Dossier', ''), { statut: 413 });
  const { flux } = await creerFichiers({ racine }).archiveSous('Dossier', '');
  await appendFile(join(racine, 'Dossier', 'a.txt'), ' modifié');
  const contenu = Buffer.concat(await Array.fromAsync(flux)).toString('latin1');
  assert.doesNotMatch(contenu, /a\.txt/);
  assert.match(contenu, /b\.txt/);
});
