// Garde : les données de la Freebox, du serveur et du NAS ne se mélangent pas (#806). Valeurs fictives.
import assert from 'node:assert/strict';
import test from 'node:test';
import { collecterMesuresAppareils } from '../server/notifications.js';
import { VARIANTES_WIDGETS } from '../web/public/widgets-variantes.js';
import { installerDom } from './dom-minimal.mjs';

installerDom();
const { stockageFreebox } = await import('../web/public/widgets-serveurs.js');

test('chaque température et chaque débit relevé garde sa machine', async () => {
  const mesures = await collecterMesuresAppareils({
    lireFreeboxNative: async (cle) => cle === 'connexion' ? { rate_down: 11, rate_up: 12 }
      : { sensors: [{ id: 'temp_cpum', name: 'CPU', value: 83 }] },
    lireCarteSynology: async () => ({ mesures: [{ libelle: 'Temp. NAS', valeur: 42 }] }),
  }, { temperature: 51 }, {});
  assert.deepEqual(mesures, { fbx_descendant: 11, fbx_montant: 12, t_nexus: 51, t_synology: 42, t_freebox: 83 });
});

test('chaque variante de widget lit la machine de son nom', () => {
  for (const [id, { appareil }] of Object.entries(VARIANTES_WIDGETS['prive-appareil'])) assert.equal(appareil, id.split('-')[0], id);
});

test('le disque de la Freebox est toujours nommé comme tel', () => {
  const releve = { sections: [{ titre: 'Disque', mesures: [{ libelle: 'Temp. HDD', valeur: 38, unite: '°C' }] }] };
  assert.deepEqual(stockageFreebox(releve).stockage.map((m) => m.libelle), ['Disque Freebox']);
  assert.deepEqual(stockageFreebox({ disques: [{ position: 1, temperature: 39 }] }).thermometres.map((m) => m.libelle), ['Disque Freebox']);
});
