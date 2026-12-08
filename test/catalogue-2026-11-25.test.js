// Catalogue des widgets revu le 25 novembre 2026 (demande du propriétaire) : tri des conteneurs, tailles retirées ou ajoutées,
// widgets Home Assistant et NetGear retirés, dernier relevé d'encre gardé sur disque.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { trierConteneursParCpu } from '../web/public/widgets.js';
import { FORMATS_SERVICES, SERVICES_PETIT_ET_MOYEN } from '../web/public/services-modele.js';
import { valider, widgetRetire } from '../server/disposition.js';
import { creerImprimanteIPP, lireDernierReleve } from '../server/prive/sources/ipp.js';

test('widget Conteneurs : du plus gros processeur au plus petit, puis sans mesure, puis arrêtés', () => {
  const tries = trierConteneursParCpu([
    { nom: 'b', etat: 'running', cpu: 0.04 }, { nom: 'arret', etat: 'exited', cpu: null },
    { nom: 'gros', etat: 'running', cpu: 12.3 }, { nom: 'a', etat: 'running', cpu: 0.01 },
    { nom: 'inconnu', etat: 'running', cpu: null }, { nom: 'moyen', etat: 'running', cpu: 2.7 },
  ]).map((c) => c.nom);
  // 0,04 et 0,01 s'affichent tous deux « 0,0 % » : ils restent dans l'ordre alphabétique (pas d'échange à chaque actualisation).
  assert.deepEqual(tries, ['gros', 'moyen', 'a', 'b', 'inconnu', 'arret']);
});

test('tailles : Sonarr et Radarr sans Énorme, Petit pour Gluetun et quatre autres services', () => {
  for (const s of ['sonarr', 'radarr']) assert.ok(!FORMATS_SERVICES[s].some(([w, h]) => w === 4 && h === 6));
  assert.deepEqual(FORMATS_SERVICES.sonarr, [[2, 2], [4, 2]]);
  assert.ok(FORMATS_SERVICES.gluetun.some(([w, h]) => w === 2 && h === 2));
  assert.deepEqual([...SERVICES_PETIT_ET_MOYEN].sort(), ['dockhand', 'kavita', 'posterizarr', 'tautulli']);
});

function disposition() {
  return {
    version: 3, rev: 1, apps: {}, dock: [], dossiers: {},
    widgets: {
      conteneurs: { type: 'prive-conteneurs', label: 'Conteneurs', config: {} },
      sonarr: { type: 'prive-conteneur', label: 'Sonarr', config: { conteneur: 'sonarr', service: 'sonarr' } },
      ha: { type: 'prive-conteneur', label: 'Home Assistant', config: { conteneur: 'home-assistant' } },
      switch: { type: 'prive-appareil', label: 'NetGear', config: { appareil: 'netgear' } },
      voisin: { type: 'prive-conteneur', label: 'Plex', config: { conteneur: 'plex', service: 'plex' } },
    },
    pages: [{ id: 'publique', elements: [] }, { id: 'privee', prive: true, elements: [
      { type: 'widget', id: 'conteneurs', col: 0, lig: 0, w: 8, h: 6 },
      { type: 'widget', id: 'sonarr', col: 8, lig: 0, w: 4, h: 6 },
    ] }, { id: 'privee-2', prive: true, elements: [
      { type: 'widget', id: 'ha', col: 0, lig: 0, w: 4, h: 2 },
      { type: 'widget', id: 'switch', col: 4, lig: 0, w: 2, h: 2 },
      { type: 'widget', id: 'voisin', col: 6, lig: 0, w: 4, h: 2 },
    ] }],
  };
}

test('migration : Conteneurs ramené en Grand, Sonarr 4 × 6 en 4 × 2, Home Assistant et NetGear retirés, voisins intacts', () => {
  for (const lectureHistorique of [true, false]) {
    const v = valider(disposition(), { lectureHistorique });
    assert.ok(v.ok, v.erreurs?.join(' | '));
    const place = (id) => v.disposition.pages.flatMap((p) => p.elements).find((e) => e.id === id);
    assert.deepEqual([place('conteneurs').w, place('conteneurs').h, place('conteneurs').col, place('conteneurs').lig], [4, 4, 0, 0]);
    assert.deepEqual([place('sonarr').w, place('sonarr').h], [4, 2]);
    assert.equal(place('ha'), undefined);
    assert.equal(place('switch'), undefined);
    assert.equal(v.disposition.widgets.ha, undefined);
    assert.equal(v.disposition.widgets.switch, undefined);
    assert.deepEqual([place('voisin').col, place('voisin').lig, place('voisin').w, place('voisin').h], [6, 0, 4, 2]);
  }
  assert.equal(widgetRetire({ type: 'prive-conteneur', config: { service: 'homeassistant' } }), true);
  assert.equal(widgetRetire({ type: 'prive-conteneur', config: { conteneur: 'plex' } }), false);
});

test('imprimante : le dernier relevé d’encre survit à un redémarrage, jamais de valeur inventée', async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-encre-'));
  const fichier = join(dossier, 'imprimante-encre.json');
  try {
    assert.equal(lireDernierReleve(fichier), null);
    const ipp = (niveaux) => {
      const attribut = (tag, nom, valeur) => {
        const cle = Buffer.from(nom), donnees = typeof valeur === 'number' ? Buffer.alloc(4) : Buffer.from(valeur);
        if (typeof valeur === 'number') donnees.writeInt32BE(valeur);
        return Buffer.concat([Buffer.from([tag, 0, cle.length]), cle, Buffer.from([0, donnees.length]), donnees]);
      };
      return new Response(Buffer.concat([Buffer.from([1, 1, 0, 0, 0, 0, 0, 1, 4]), attribut(0x23, 'printer-state', 3),
        attribut(0x42, 'marker-names', 'Black'), attribut(0x42, '', 'Tri-color'),
        attribut(0x21, 'marker-levels', niveaux[0]), attribut(0x21, '', niveaux[1]), Buffer.from([3])]),
      { headers: { 'Content-Type': 'application/ipp' } });
    };
    const config = { IMPRIMANTE_URL: 'http://imprimante.invalid' };
    await creerImprimanteIPP(config, async () => ipp([70, 35]), () => 1_000, { fichier })();
    assert.deepEqual(JSON.parse(await readFile(fichier, 'utf8')), { noir: 70, couleur: 35, date: 1_000,
      historique: [{ jour: '1970-01-01', noir: 70, couleur: 35 }] });
    // Nouveau démarrage, imprimante endormie : les niveaux viennent du fichier, avec l'heure du relevé.
    const endormie = creerImprimanteIPP(config, async () => { throw new TypeError('fetch failed'); }, () => 2_000, { fichier });
    const lignes = await endormie();
    assert.deepEqual(lignes.find(([l]) => l === 'Encre N.'), ['Encre N.', 70, '%']);
    assert.deepEqual(lignes.find(([l]) => l === 'Encre coul'), ['Encre coul', 35, '%']);
    assert.ok(lignes.some(([l]) => l === 'Dernier relevé'));
    // Fichier abîmé : ignoré, les niveaux restent inconnus (« — »).
    await (await import('node:fs/promises')).writeFile(fichier, '{"noir": 900}');
    assert.equal(lireDernierReleve(fichier), null);
  } finally { await rm(dossier, { recursive: true, force: true }); }
});
