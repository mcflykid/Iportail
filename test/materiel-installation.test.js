import test from 'node:test';
import assert from 'node:assert/strict';
import { issuesDepuisMesures } from '../server/supervision/familles.js';
import { mesuresSynology } from '../server/supervision/synology.js';
import { construireReseau, profilsReseau } from '../server/prive/sources/reseau-topologie.js';
import { hoteReseau } from './reseau-126-fixture.mjs';

test('la carte utilise les ports remontés et le nom du commutateur déclaré', () => {
  const commutateur = { id: 'netgear', nom: 'Commutateur de test', type: 'switch', ip: '192.168.99.18' };
  const topologie = construireReseau({
    hotes: [{ primary_name: 'Poste de test', active: true, l2ident: { id: '02:00:00:00:01:02' } }],
    profils: [commutateur],
    portsSwitch: [{ id: 2, link: 'up' }, { id: 12, link: 'up', mac_list: [{ mac: '02:00:00:00:01:02' }] }],
  });
  const noeud = topologie.arbre.enfants[0].enfants[0].enfants.find(n => n.id === 'netgear');
  assert.equal(noeud.nom, commutateur.nom);
  assert.deepEqual(noeud.enfants.map(n => n.id), ['netgear-2', 'netgear-12']);
  assert.equal(noeud.enfants[1].enfants[0].nom, 'Poste de test');
});

test('la carte sans matériel déclaré ne fabrique pas de ports de commutateur', () => {
  const topologie = construireReseau({ hotes: [] });
  assert.equal(topologie.arbre.enfants[0].enfants[0].enfants.length, 0);
});

test('un signalement Netgear sur un port ne remplace pas le commutateur configuré absent', () => {
  const borne = hoteReseau('Netgear Point d’accès', 13);
  const commutateur = hoteReseau('Équipement filaire', 12, { name: 'COMMUTATEUR-TEST.local' });
  const portsBox = [{ id: 1, link: 'up', mac_list: [{ mac: borne.l2ident.id, name: borne.primary_name }] }];
  for (const [adresse, hotes, observe] of [
    ['192.168.99.12', [borne], false],
    ['commutateur-test.local', [borne], false],
    ['commutateur-test.local', [borne, commutateur], true],
  ]) {
    const profils = profilsReseau({ NETGEAR_URL: adresse, NETGEAR_NOM: 'Commutateur de test' }, []);
    const { arbre, appareils } = construireReseau({ hotes, portsBox, profils });
    const ethernet = arbre.enfants[0].enfants[0];
    const branche = ethernet.enfants.find((n) => n.id === 'netgear');
    const fiche = appareils.find((a) => a.id === branche?.appareil);
    assert.equal(appareils.find((a) => a.mac === borne.l2ident.id)?.nom, borne.primary_name);
    assert.equal(fiche?.nom, profils[0].nom);
    assert.equal(fiche.etat, observe ? 'en-ligne' : 'indisponible');
    assert.equal(fiche.mac ?? null, observe ? commutateur.l2ident.id : null);
    assert.equal(fiche.url, profils[0].url);
    assert.equal(fiche.observe === false, !observe);
  }
});

test('la carte extrait le modèle du second nom du commutateur identifié par son IP', () => {
  const hote = hoteReseau('Commutateur Boréal', 12, { name: 'Netgear GS308E' });
  const profils = profilsReseau({ NETGEAR_URL: hote.l3connectivities[0].addr, NETGEAR_NOM: hote.primary_name }, []);
  const { arbre } = construireReseau({ hotes: [hote], profils });
  const branche = arbre.enfants[0].enfants[0].enfants.find((n) => n.id === 'netgear');
  assert.equal(branche?.nom, 'Commutateur Boréal');
  assert.equal(branche?.modele, 'GS308E');
});

test('un NAS avec un autre nombre de disques utilise les mesures et le seuil explicite', () => {
  const mesures = mesuresSynology({ disks: [{ bay: 1, temp: 32 }, { bay: 12, temp: 57 }] });
  assert.equal(mesures.nas_count, 2);
  assert.equal(mesures.nas_t_12, 57);
  const qualifier = (attendus) => issuesDepuisMesures(mesures, undefined, [], attendus);
  assert.ok(qualifier().some(i => i.nom === 'synology:baie:12:temperature' && i.presente));
  assert.ok(!qualifier().some(i => i.nom === 'synology:inventaire'));
  assert.ok(qualifier(2).some(i => i.nom === 'synology:inventaire' && !i.presente));
  assert.ok(qualifier(3).some(i => i.nom === 'synology:inventaire' && i.presente));
});
