// Consommation de toute la maison sans Home Assistant : relevé quotidien du Linky lu en natif (26/11/2026).
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { creerEnergieMaison } from '../server/prive/sources/energie-maison.js';

test('maison : conserve trois ans de relevés Linky pour les comparaisons', async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-linky-'));
  try {
    const t = Date.parse('2026-11-26T09:00:00Z');
    const energie = creerEnergieMaison({ dossier, env: {}, lireLampes: async () => [], horloge: () => t,
      lireConsoMaison: async () => [{ date: '2026-09-01', wh: 1 }, { date: '2026-11-24', wh: 8000 }, { date: '2026-11-25', wh: 9500 }] });
    await energie.relever();
    const { maison } = energie.lire();
    assert.equal(maison.watts, null);
    assert.deepEqual(maison.jours, [
      { date: '2026-09-01', minutes: null, wh: 1, estimee: false },
      { date: '2026-11-24', minutes: null, wh: 8000, estimee: false },
      { date: '2026-11-25', minutes: null, wh: 9500, estimee: false },
    ]);
    const vide = creerEnergieMaison({ dossier, env: {}, lireLampes: async () => [], horloge: () => t, lireConsoMaison: async () => null });
    await vide.relever();
    assert.equal(vide.lire().maison, null);
  } finally { await rm(dossier, { recursive: true, force: true }); }
});

test('maison : expose les comparaisons et les tarifs Linky sur plusieurs années', async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-linky-comparaison-'));
  try {
    const t = Date.parse('2026-11-26T09:00:00Z');
    const linky = {
      jours: [{ date: '2025-11-25', wh: 9000 }, { date: '2026-11-25', wh: 9500 }],
      repartition: { '2026-11-25': { hcWh: 3500, hpWh: 6000 } },
      cout: { historique: [{ mois: '2026-11', energieTtc: 58, abonnementTtc: 18, totalTtc: 76 }] },
      contrat: { puissance: '6 kVA', creuses: '22:00-06:00' },
      puissanceMax: { date: '2026-11-25', va: 5100 },
    };
    const energie = creerEnergieMaison({ dossier, env: {}, lireLampes: async () => [], horloge: () => t,
      lireConsoMaison: async () => linky });
    await energie.relever();
    const maison = energie.lire().maison;
    assert.deepEqual(maison.jours.map(({ date }) => date), ['2025-11-25', '2026-11-25']);
    assert.deepEqual(maison.repartition, linky.repartition);
    assert.deepEqual(maison.cout, linky.cout);
    assert.deepEqual(maison.contrat, linky.contrat);
    assert.deepEqual(maison.puissanceMax, linky.puissanceMax);
  } finally { await rm(dossier, { recursive: true, force: true }); }
});
