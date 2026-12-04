import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { tmpdir } from 'node:os';
import { creerApplication } from './serveur-fixture.mjs';

test('la configuration AiDot exige le CSRF, filtre RFC1918 et conserve les groupes sans renvoyer les adresses', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-aidot-reglages-'));
  const appareils = [{ id: 'lampe-a', nom: 'Lampe A', produit: 'Exemple', piece: 'Pièce fournisseur A' },
    { id: 'lampe-b', nom: 'Lampe B', produit: 'Exemple', piece: 'Pièce fournisseur B' }];
  const groupesInitiaux = [{ slug: 'autre', nom: 'Autre groupe', piece: 'Cuisine', membres: ['light.a', 'light.b'] }];
  const env = { DEV: '1', AUTH_DESACTIVEE: '1', MAISON_GROUPES: JSON.stringify(groupesInitiaux) };
  const sourcesPrivees = { lire: async () => appareils };
  let app = creerApplication({ dossierDonnees: dossier, env, journal() {}, sourcesPrivees });
  t.after(async () => {
    await app.supervision.arreter();
    await rm(dossier, { recursive: true, force: true });
  });
  async function demander(corps, csrf) {
    const req = Object.assign(Readable.from(corps === undefined ? [] : [Buffer.from(JSON.stringify(corps))]), {
      url: '/admin/api/prive/lumieres/aidot', method: corps === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf': csrf, host: 'localhost' }, socket: { remoteAddress: '127.0.0.1' },
    });
    let statut, entetes, texte;
    const res = {
      setHeader() {},
      writeHead(code, valeurs) { statut = code; entetes = valeurs; },
      end(valeur) { texte = valeur?.toString(); },
    };
    await app.admin.listeners('request')[0](req, res);
    return { statut, entetes, texte };
  }
  const poster = async (entree, csrf = 'essai') => (await demander(entree, csrf)).statut;
  const repInventaire = await demander();
  assert.equal(repInventaire.statut, 200, repInventaire.texte);
  const inventaire = JSON.parse(repInventaire.texte);
  const [lampeA, lampeB] = inventaire.appareils;
  assert.match(lampeA.id, /^[a-f0-9]{24}$/);
  const associer = { action: 'adresse', id: lampeA.id, adresse: '10.0.0.8' }; // Adresse fictive, utilisée pour tester RFC1918.
  assert.equal((await poster(associer, 'invalide')), 403);
  assert.equal((await poster({ ...associer, adresse: '192.0.2.1' })), 400);
  assert.equal((await poster({ ...associer, id: 'inconnue' })), 400);
  assert.equal((await poster(associer)), 200);
  const pieceA = { action: 'piece', id: lampeA.id, piece: 'Pièce choisie A' };
  assert.equal(await poster(pieceA, 'invalide'), 403, 'un jeton CSRF invalide refuse aussi une pièce');
  assert.equal(await poster({ action: 'piece', id: 'inconnue', piece: 'Pièce locale' }), 400);
  assert.equal(await poster({ ...pieceA, piece: ' '.repeat(2) }), 400);
  assert.equal(await poster(pieceA), 200);
  let liste = JSON.parse((await demander()).texte);
  assert.deepEqual(liste.appareils.map(({ id, piece, pieceFournisseur, piecePersonnalisee }) =>
    ({ id, piece, pieceFournisseur, piecePersonnalisee })), [
    { id: lampeA.id, piece: 'Pièce choisie A', pieceFournisseur: 'Pièce fournisseur A', piecePersonnalisee: true },
    { id: lampeB.id, piece: 'Pièce fournisseur B', pieceFournisseur: 'Pièce fournisseur B', piecePersonnalisee: false },
  ]);
  const groupe = { action: 'groupe', slug: 'paire', nom: 'Paire fictive', piece: 'Salon', membres: [lampeA.id, lampeB.id] };
  assert.equal((await poster({ ...groupe, membres: [lampeA.id, lampeA.id] })), 400);
  assert.equal((await poster(groupe)), 200);
  const { entetes, texte } = await demander();
  assert.equal(entetes['Cache-Control'], 'no-store');
  assert.doesNotMatch(texte, /10\.0\.0\.8|lampe-a|lampe-b/);
  const d = JSON.parse(texte);
  assert.equal(d.appareils[0].adresseRenseignee, true);
  assert.deepEqual(d.groupes[0].membres, [lampeA.id, lampeB.id]);
  assert.doesNotMatch(await readFile(join(dossier, 'coffre.json'), 'utf8'), /10\.0\.0\.8|Paire fictive/);
  assert.doesNotMatch(await readFile(join(dossier, 'coffre.json'), 'utf8'), /Pièce choisie A/);
  await app.supervision.arreter();
  app = creerApplication({ dossierDonnees: dossier, env, journal() {}, sourcesPrivees });
  liste = JSON.parse((await demander()).texte);
  assert.equal(liste.appareils[0].piece, 'Pièce choisie A', 'la pièce personnalisée survit au redémarrage du portail');
  assert.equal(liste.appareils[1].piece, 'Pièce fournisseur B', 'la pièce reste associée à la bonne lampe');
  const renommer = { ...groupe, nom: 'Paire renommée' };
  assert.equal(await poster(renommer), 200);
  liste = JSON.parse((await demander()).texte);
  assert.equal(liste.groupes[0].nom, renommer.nom);
  assert.equal(liste.appareils[0].piece, 'Pièce choisie A', 'enregistrer un groupe conserve les pièces individuelles');
  const supprimer = { action: 'supprimer-groupe', slug: groupe.slug };
  assert.equal(await poster(supprimer, 'invalide'), 403);
  assert.equal(await poster({ ...supprimer, slug: 'autre' }), 400);
  assert.equal(JSON.parse((await demander()).texte).groupes.length, 1);
  const suppression = await demander(supprimer, 'essai');
  assert.equal(suppression.statut, 200);
  assert.deepEqual(JSON.parse(suppression.texte).groupes, []);
  assert.deepEqual(JSON.parse((await demander()).texte).groupes, []);
  assert.equal(await poster(supprimer), 400);
  assert.equal(await poster({ action: 'supprimer-piece', id: lampeA.id }), 200);
  liste = JSON.parse((await demander()).texte);
  assert.equal(liste.appareils[0].piece, 'Pièce fournisseur A');
  assert.equal(liste.appareils[0].piecePersonnalisee, false);
});
