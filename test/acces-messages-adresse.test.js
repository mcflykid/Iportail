// #870 : les refus de l'adresse d'un service disent quoi faire (sans changer aucun contrôle).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerAcces } from '../server/prive/acces.js';
import { creerCoffre } from '../server/prive/coffre.js';

async function acces(t, env) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-messages-adresse-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const coffre = creerCoffre({ dossier, env: {} });
  return { coffre, acces: creerAcces({ coffre, env }) };
}

test('une origine non autorisée indique la variable à renseigner, sans refuser autre chose', async (t) => {
  const { coffre, acces: a } = await acces(t, { SONARR_URL_ORIGINES: 'http://sonarr:8989' });
  assert.throws(() => a.ecrire('sonarr', { url: 'http://autre-conteneur:8989' }), (erreur) => {
    assert.equal(erreur.statut, 400);
    assert.match(erreur.message, /Adresse non autorisée par le serveur/);
    assert.match(erreur.message, /http:\/\/autre-conteneur:8989/);
    assert.match(erreur.message, /SONARR_URL_ORIGINES dans iportail\.env, puis relancez Iportail/);
    return true;
  });
  assert.equal(coffre.lire('SONARR_URL'), undefined, 'rien n’est écrit après un refus');
  a.ecrire('sonarr', { url: 'http://sonarr:8989' });
  assert.equal(coffre.lire('SONARR_URL'), 'http://sonarr:8989');
});

test('le refus de clé à ressaisir explique la raison, et le champ d’adresse annonce sa variable d’origines', async (t) => {
  const { coffre, acces: a } = await acces(t, { RADARR_URL_ORIGINES: 'http://radarr:7878,http://nouveau-radarr:7878' });
  a.ecrire('radarr', { url: 'http://radarr:7878', cle: 'cle-fictive' });
  assert.throws(() => a.ecrire('radarr', { url: 'http://nouveau-radarr:7878' }), (erreur) => {
    assert.match(erreur.message, /Saisissez de nouveau « Clé d’API »/);
    assert.match(erreur.message, /l’ancienne clé ne doit pas lui être envoyée sans votre accord/);
    return true;
  });
  assert.equal(coffre.lire('RADARR_URL'), 'http://radarr:7878');
  const champs = a.etat().radarr;
  assert.equal(champs.find((c) => c.id === 'url').variableOrigines, 'RADARR_URL_ORIGINES');
  assert.equal(champs.find((c) => c.id === 'cle').variableOrigines, undefined);
});
