import assert from 'node:assert/strict';
import test from 'node:test';
import { creerClientDocker, creerInventaireSupervision } from '../server/prive/sources/docker.js';

const image = (c) => 'sha256:' + c.repeat(64);
const liste = '/containers/json?all=true';

test('supervision Docker : routes GET exactes et empreintes déterministes, sans identifiants retournés', async () => {
  const appels = [];
  let lignes = [
    { Names: ['/portail'], Id: 'abcdef', State: 'running', Status: 'Up 20 minutes (healthy)', ImageID: image('1') },
    { Names: ['/service'], Id: '012345', State: 'exited', Status: 'Exited 10 minutes ago', ImageID: image('2') },
  ];
  let images = [{ Id: image('1'), RepoTags: ['image:stable'] }, { Id: image('2'), RepoTags: ['autre:stable'] }];
  const lire = creerInventaireSupervision('/test/docker-lecture.sock', async (options) => {
    assert.equal(options.method, 'GET');
    assert.ok(options.signal instanceof AbortSignal);
    appels.push(options.path);
    return options.path === liste ? lignes : images;
  });
  const sansImages = await lire();
  assert.deepEqual(appels, [liste]);
  assert.equal(sansImages.empreinteImages, null);
  assert.deepEqual(sansImages.conteneurs, [
    { nom: 'portail', etat: 'running', sante: 'healthy' }, { nom: 'service', etat: 'exited', sante: 'aucune' },
  ]);
  const avant = await lire({ images: true });
  assert.deepEqual(appels.slice(-2), [liste, '/images/json']);
  lignes = lignes.slice().reverse();
  lignes[1].Status = 'Up 21 minutes (healthy)';
  images = images.slice().reverse();
  const apres = await lire({ images: true });
  assert.equal(apres.empreinteImages, avant.empreinteImages);
  assert.equal(apres.empreinteConteneurs, avant.empreinteConteneurs);
  lignes[0].State = 'running';
  images[0] = { Id: image('3') };
  const change = await lire({ images: true });
  assert.notEqual(change.empreinteImages, apres.empreinteImages);
  assert.notEqual(change.empreinteConteneurs, apres.empreinteConteneurs);

  const strict = creerClientDocker('/test/docker-lecture.sock', () => assert.fail('route non autorisée'), { images: true });
  await assert.rejects(strict('/images/json?all=1'), /refusée/);
  await assert.rejects(strict('/images/inspect'), /refusée/);
});

test('un proxy refusant les images permet encore le contrôle des conteneurs', async () => {
  const lire = creerInventaireSupervision('/test/docker-lecture.sock', async ({ path }) => {
    if (path !== liste) throw new Error('route non autorisée');
    return [];
  });
  const resultat = await lire({ images: true });
  assert.deepEqual(resultat.conteneurs, []);
  assert.equal(resultat.empreinteImages, null);
});
