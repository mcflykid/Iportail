import assert from 'node:assert/strict';
import test from 'node:test';
import { lireCarteSynology } from '../server/prive/sources/serveurs.js';
import { lireStockageSynology } from '../server/supervision/synology.js';
import { issuesDepuisMesures } from '../server/supervision/familles.js';

import { donnees } from './fixtures/synology-sante.js';

function simuler(t, source = donnees, appels = []) {
  return async (chemin) => {
    const url = new URL(chemin, 'https://dsm.example.test');
    assert.equal(url.origin, 'https://dsm.example.test');
    const api = url.searchParams.get('api');
    appels.push(api);
    if (api === 'SYNO.Storage.CGI.Smart') assert.equal(url.searchParams.get('device'), '/dev/sda');
    return { success: Object.hasOwn(source, api), data: source[api] };
  };
}

test('la carte privée projette la santé DSM et filtre les champs privés', async (t) => {
  const appels = [];
  const carte = await lireCarteSynology(simuler(t, donnees, appels));
  assert.deepEqual(carte.disques[0].smart, { etat: 'erreur', heures: 27000, secteursRealloues: 8, vieRestante: 79 });
  assert.equal(carte.disques[0].temperature, 40);
  assert.equal(appels.filter((api) => api === 'SYNO.Storage.CGI.Smart').length, 1);
  assert.deepEqual(carte.volumes[0], { position: 1, etat: 'attention', total: 1000, utilise: 400, libre: 600,
    raid: 'RAID 6', reconstruction: 33 });
  const texte = JSON.stringify(carte);
  for (const attendu of ['86402', 'eth0', 'Conseiller de sécurité', 'Score', 'Alertes', '950', '42962']) assert.ok(texte.includes(attendu), attendu);
  assert.doesNotMatch(texte, /serial-factice|192\.0\.2\.42|exemple.invalid|\/dev\/sda/);
  assert.ok(carte.sections.every((s) => s.mesures.every((m) => m.valeur != null)));
});

test('la supervision détecte SMART, volume et mise à jour, et garde un état inconnu en cas de refus DSM', async (t) => {
  const mesures = await lireStockageSynology(simuler(t));
  assert.equal(mesures.nas_disk_1, 1);
  assert.equal(mesures.nas_raid, 1);
  assert.equal(mesures.nas_maj, 1);
  assert.ok(issuesDepuisMesures(mesures).some((i) => i.nom === 'synology:maj' && i.presente));
  const sansMaj = { ...donnees, 'SYNO.Core.Upgrade.Server': undefined };
  assert.equal((await lireStockageSynology(simuler(t, sansMaj))).nas_maj, undefined);
  const aJour = { ...donnees, 'SYNO.Core.Upgrade.Server': { available: false } };
  assert.equal((await lireStockageSynology(simuler(t, aJour))).nas_maj, 0);
});

test('les trois événements arrivent au centre privé après deux relevés et la mise à jour est informative', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { creerSupervision } = await import('../server/supervision/index.js');
  const { ouvrirStockage, PAS } = await import('../server/supervision/stockage.js');
  const dossier = await mkdtemp(join(tmpdir(), 'synology-centre-'));
  const fichier = join(dossier, 'supervision.sqlite');
  let date = 1_800_000_000_000;
  let mesures = { nas_disk_1: 1, nas_raid: 1, nas_maj: 1 };
  const moteur = creerSupervision({ fichier, horloge: () => date, collecter: async () => mesures,
    envoyer: async () => assert.fail('Discord est désactivé'), alertes: { synology: 'local' },
    acheminement: () => ({ active: true, banniere: true }) });
  const stockage = ouvrirStockage(fichier);
  try {
    const relever = async () => { await moteur.relever(); date += PAS; };
    await relever();
    assert.deepEqual(stockage.centre.lire(date), []);
    await relever();
    assert.deepEqual(stockage.centre.lire(date).map(({ texte, gravite }) => [texte, gravite]).sort(), [
      ['Un disque du Synology est en défaut.', 'critique'],
      ['Un volume ou groupe de stockage Synology est dégradé.', 'critique'],
      ['Une mise à jour DSM est disponible.', 'info'],
    ]);
    mesures = {};
    await relever();
    assert.equal(stockage.centre.lire(date).length, 3);
    mesures = { nas_maj: 0 };
    await relever();
    await relever();
    assert.equal(stockage.centre.lire(date)[0].texte, 'Aucune mise à jour DSM disponible.');
  } finally {
    stockage.fermer();
    moteur.fermer();
    await rm(dossier, { recursive: true, force: true });
  }
});

test('une version DSM incompatible est contournée et les mesures non fournies sont omises', async () => {
  const versions = [];
  const carte = await lireCarteSynology(async (chemin) => {
    const { searchParams } = new URL(chemin, 'https://dsm.example.test');
    switch (searchParams.get('api')) {
      case 'SYNO.DSM.Info':
        return { success: true, data: { uptime: 0 } };
      case 'SYNO.Core.Upgrade.Server': {
        const version = searchParams.get('version');
        versions.push(version);
        return version === '2' ? { success: false, error: { code: 104 } }
          : { success: true, data: { available: false } };
      }
      default:
        return { success: false, error: { code: 105 } };
    }
  });
  assert.deepEqual(versions, ['2', '4']);
  assert.deepEqual(carte.sections, [{ titre: 'Mises à jour DSM', mesures: [{ libelle: 'État', valeur: 'À jour' }] }]);
  assert.deepEqual(carte.disques, []);
  assert.equal(carte.mesures.find(({ libelle }) => libelle === 'En service').valeur, 0);
  assert.equal(carte.mesures.some(({ libelle }) => libelle === 'Temp. NAS'), false);
});

test('Le widget reçoit le modèle de chaque baie, y compris le second champ DSM', async t => {
  const source = structuredClone(donnees);
  const stockage = Object.values(source).find(x => Array.isArray(x?.disks));
  assert.ok(stockage);
  stockage.disks = [
    {bay:1,model:'  WD Red Plus  ',status:'normal'},
    {bay:2,model:' ',model_name:'IronWolf',status:'normal'},
    {bay:3,serial:'numero-interdit',status:'normal'},
  ];
  const carte = await lireCarteSynology(simuler(t,source));
  assert.deepEqual(carte.disques.map(d=>[d.position,d.modele]),[[1,'WD Red Plus'],[2,'IronWolf'],[3,'']]);
  assert.doesNotMatch(JSON.stringify(carte.disques),/numero-interdit/);
});
