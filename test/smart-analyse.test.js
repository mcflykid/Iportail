// Santé SMART (#753) : lecture des sorties `smartctl --json` fictives (SATA, NVMe, USB sans SMART, veille, sorties hostiles).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TAILLE_MAX_SORTIE, analyserSortie, resumerDisques } from '../server/smart/analyse.js';

const exemple = (nom) => readFileSync(new URL(`./exemples/smart/${nom}.json`, import.meta.url), 'utf8');
const codes = (disque) => disque.raisons.map((r) => r.code);

test('SATA sain : état bon, mesures clés lues, aucun numéro de série exposé', () => {
  const d = analyserSortie(exemple('sata-sain'), 'sda');
  assert.equal(d.nom, 'sda');
  assert.equal(d.type, 'ata');
  assert.equal(d.etat, 'ok');
  assert.equal(d.modele, 'EXEMPLE HDD 8000');
  assert.equal(d.capacite, 8001563222016);
  assert.equal(d.temperature, 36);
  assert.equal(d.heures, 21034);
  assert.deepEqual(d.raisons, []);
  assert.deepEqual(d.autoTest, { reussi: true, libelle: 'Completed without error' });
  const reallocation = d.attributs.find((a) => a.id === 5);
  assert.deepEqual(reallocation, { id: 5, nom: 'Reallocated_Sector_Ct', valeur: 100, pire: 100, seuil: 5, brut: 0, niveau: 'ok' });
  assert.doesNotMatch(JSON.stringify(d), /FICTIF-0001/);
});

test('SATA défaillant : statut global, seuil constructeur, secteurs réalloués et en attente, auto-test et température', () => {
  const d = analyserSortie(exemple('sata-defaillant'), 'sdb');
  assert.equal(d.etat, 'critique');
  const r = codes(d);
  for (const code of ['smart-echec', 'attribut-echec', 'reallocations', 'en-attente', 'delais', 'attribut-echec-passe', 'auto-test-echec', 'temperature']) {
    assert.ok(r.includes(code), code);
  }
  assert.equal(d.raisons.find((x) => x.code === 'reallocations').niveau, 'critique');
  assert.equal(d.raisons.find((x) => x.code === 'reallocations').valeur, 1840);
  assert.equal(d.raisons.find((x) => x.code === 'en-attente').niveau, 'critique');
  // Délais de commande : seuls les 16 bits bas comptent (valeur brute regroupée par certains constructeurs).
  assert.equal(d.raisons.find((x) => x.code === 'delais').valeur, 1);
  assert.equal(d.raisons.find((x) => x.code === 'delais').niveau, 'attention');
  assert.equal(d.raisons.find((x) => x.code === 'temperature').niveau, 'attention');
  assert.equal(d.raisons[0].niveau, 'critique', 'les raisons les plus graves d’abord');
  assert.equal(d.attributs.find((a) => a.id === 5).niveau, 'critique');
});

test('NVMe : journal de santé lu, usure et réserve, seuils propres au NVMe', () => {
  const d = analyserSortie(exemple('nvme'), 'nvme0');
  assert.equal(d.type, 'nvme');
  assert.equal(d.etat, 'ok');
  assert.equal(d.temperature, 41);
  assert.equal(d.heures, 4100);
  assert.deepEqual(d.nvme, { alerteCritique: 0, reserve: 100, seuilReserve: 10, usure: 3, erreursMedia: 0, arretsBrutaux: 7 });
  assert.deepEqual(d.attributs, []);
  const use = JSON.parse(exemple('nvme'));
  Object.assign(use.nvme_smart_health_information_log, { percentage_used: 93, media_errors: 2, available_spare: 5, critical_warning: 4 });
  use.temperature.current = 72;
  const usee = analyserSortie(JSON.stringify(use), 'nvme0');
  assert.equal(usee.etat, 'critique');
  assert.deepEqual(codes(usee).sort(), ['nvme-alerte', 'nvme-erreurs-media', 'nvme-reserve', 'nvme-usure', 'temperature'].sort());
  assert.equal(usee.raisons.find((x) => x.code === 'nvme-usure').niveau, 'attention');
  assert.equal(usee.raisons.find((x) => x.code === 'temperature').niveau, 'attention');
  use.nvme_smart_health_information_log.percentage_used = 100;
  assert.equal(analyserSortie(JSON.stringify(use), 'nvme0').raisons.find((x) => x.code === 'nvme-usure').niveau, 'critique');
});

test('USB sans SMART : état inconnu, sans raison inventée, avec un motif lisible', () => {
  const d = analyserSortie(exemple('usb-sans-smart'), 'sdc');
  assert.equal(d.etat, 'inconnu');
  assert.equal(d.motif, 'sans-smart');
  assert.deepEqual(d.raisons, []);
  assert.equal(d.temperature, null);
  assert.equal(d.modele, null);
});

test('veille : le disque n’est pas réveillé, l’état le signale', () => {
  const d = analyserSortie(exemple('veille'), 'sda');
  assert.equal(d.etat, 'veille');
  assert.deepEqual(d.raisons, []);
});

test('sorties tronquées, vides ou trop grosses : état inconnu, jamais d’exception', () => {
  const complet = exemple('sata-sain');
  for (const texte of [complet.slice(0, complet.length / 2), '', '   ', 'null', '[]', '42', '"texte"', 'x'.repeat(2 << 20), null, undefined, 12]) {
    const d = analyserSortie(texte, 'sda');
    assert.equal(d.etat, 'inconnu');
    assert.equal(d.motif, 'illisible');
    assert.deepEqual(d.raisons, []);
  }
});

test('sortie hostile : types faux, valeurs hors bornes, textes de contrôle et tables démesurées sont neutralisés', () => {
  const hostile = {
    __proto__: null,
    smartctl: { exit_status: 'x' },
    device: { protocol: { faux: true } },
    model_name: '\u0007<img src=x onerror=alert(1)>‮' + 'A'.repeat(500),
    user_capacity: { bytes: -5 },
    smart_status: { passed: 'false' },
    temperature: { current: 1e9 },
    power_on_time: { hours: Number.MAX_SAFE_INTEGER * 4 },
    ata_smart_attributes: { table: [
      ...Array.from({ length: 2000 }, (_, i) => ({ id: 300 + i, name: 'X'.repeat(300), value: 'a', raw: { value: 'b' } })),
      { id: 5, name: 'Reallocated_Sector_Ct', value: 100, worst: 100, thresh: 5, when_failed: '', raw: { value: -3 } },
    ] },
    ata_smart_self_test_log: { standard: { table: 'pas une liste' } },
  };
  const texte = JSON.stringify(hostile).replace('{', '{"__proto__":{"pollue":true},');
  assert.ok(texte.length < TAILLE_MAX_SORTIE, 'la sortie hostile reste sous la taille permise : elle est bien analysée');
  const d = analyserSortie(texte, 'sda');
  assert.equal({}.pollue, undefined);
  assert.equal(d.temperature, null);
  assert.equal(d.heures, null);
  assert.equal(d.capacite, null);
  assert.ok(d.modele.length <= 64);
  assert.doesNotMatch(d.modele, /[\u0000-\u001f\u007f‮]/);
  assert.ok(d.attributs.length <= 32);
  assert.ok(d.attributs.every((a) => a.nom.length <= 40));
  assert.equal(d.autoTest, null);
  // « passed » doit être un vrai booléen : une chaîne ne fait pas conclure à une panne, ni à un bon état.
  assert.ok(!codes(d).includes('smart-echec'));
  assert.ok(!codes(d).includes('reallocations'));
});

test('nom de disque inattendu : refusé', () => {
  for (const nom of ['../etc/passwd', 'sda1', 'mmcblk0', '', null, 'nvme0n1p1', 'SDA']) {
    assert.throws(() => analyserSortie(exemple('sata-sain'), nom), /nom de disque/i);
  }
});

test('résumé : compte par état et retient le plus grave', () => {
  const disques = ['sata-sain', 'sata-defaillant', 'nvme', 'usb-sans-smart', 'veille'].map((n, i) => analyserSortie(exemple(n), ['sda', 'sdb', 'nvme0', 'sdc', 'sdd'][i]));
  assert.deepEqual(resumerDisques(disques), { total: 5, ok: 2, attention: 0, critique: 1, inconnu: 1, veille: 1, pire: 'critique' });
  assert.equal(resumerDisques([]).pire, 'inconnu');
  assert.equal(resumerDisques([analyserSortie(exemple('nvme'), 'nvme0')]).pire, 'ok');
});

test('sans statut global, une structure SMART vide ou invalide ne vaut pas un bon état', () => {
  for (const journal of [{}, { media_errors: '0' }, { unsafe_shutdowns: 3 }, { available_spare_threshold: 10 }]) {
    const d = analyserSortie(JSON.stringify({ nvme_smart_health_information_log: journal }), 'nvme0');
    assert.equal(d.etat, 'inconnu');
    assert.equal(d.motif, 'sans-smart');
  }
  for (const a of [{ id: 5 }, { id: 5, raw: { value: -1 } }, { id: 5, thresh: 10 }, { id: 9, raw: { value: 7 } }]) {
    const d = analyserSortie(JSON.stringify({ ata_smart_attributes: { table: [a] } }), 'sda');
    assert.equal(d.etat, 'inconnu');
    assert.equal(d.motif, 'sans-smart');
  }
});

test('sans statut global, les mesures à zéro et les alertes restent interprétées', () => {
  const ata = a => analyserSortie(JSON.stringify({ ata_smart_attributes: { table: [a] } }), 'sda').etat;
  const nvme = n => analyserSortie(JSON.stringify({ nvme_smart_health_information_log: n }), 'nvme0').etat;
  assert.equal(ata({ id: 5, raw: { value: 0 } }), 'ok');
  assert.equal(ata({ id: 5, when_failed: 'now' }), 'critique');
  assert.equal(ata({ id: 197, raw: { value: 1 } }), 'critique');
  assert.equal(nvme({ critical_warning: 0 }), 'ok');
  assert.equal(nvme({ percentage_used: 95 }), 'attention');
  assert.equal(nvme({ media_errors: 1 }), 'critique');
});
