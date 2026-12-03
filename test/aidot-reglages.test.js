import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { tmpdir } from 'node:os';
import { creerApplication } from './serveur-fixture.mjs';

test('la configuration AiDot exige le CSRF, filtre RFC1918 et conserve les groupes sans renvoyer les adresses', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-aidot-reglages-'));
  const appareils = [{ id: 'lampe-a', nom: 'Lampe A', produit: 'Exemple' }, { id: 'lampe-b', nom: 'Lampe B', produit: 'Exemple' }];
  const groupesInitiaux = [{ slug: 'autre', nom: 'Autre groupe', piece: 'Cuisine', membres: ['light.a', 'light.b'] }];
  const app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', AUTH_DESACTIVEE: '1', MAISON_GROUPES: JSON.stringify(groupesInitiaux) }, journal() {},
    sourcesPrivees: { lire: async () => appareils } });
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
  const inventaire = JSON.parse((await demander()).texte);
  const [lampeA, lampeB] = inventaire.appareils;
  assert.match(lampeA.id, /^[a-f0-9]{24}$/);
  const associer = { action: 'adresse', id: lampeA.id, adresse: '10.0.0.8' }; // Adresse fictive, utilisée pour tester RFC1918.
  assert.equal((await poster(associer, 'invalide')), 403);
  assert.equal((await poster({ ...associer, adresse: '192.0.2.1' })), 400);
  assert.equal((await poster({ ...associer, id: 'inconnue' })), 400);
  assert.equal((await poster(associer)), 200);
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
  const renommer = { ...groupe, nom: 'Paire renommée' };
  assert.equal(await poster(renommer), 200);
  assert.equal(JSON.parse((await demander()).texte).groupes[0].nom, renommer.nom);
  const supprimer = { action: 'supprimer-groupe', slug: groupe.slug };
  assert.equal(await poster(supprimer, 'invalide'), 403);
  assert.equal(await poster({ ...supprimer, slug: 'autre' }), 400);
  assert.equal(JSON.parse((await demander()).texte).groupes.length, 1);
  const suppression = await demander(supprimer, 'essai');
  assert.equal(suppression.statut, 200);
  assert.deepEqual(JSON.parse(suppression.texte).groupes, []);
  assert.deepEqual(JSON.parse((await demander()).texte).groupes, []);
  assert.equal(await poster(supprimer), 400);
});
