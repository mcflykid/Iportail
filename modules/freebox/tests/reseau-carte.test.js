import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chargerInterface } from '../../../test/charger-interface.mjs';
import { construireReseau } from '../../../server/prive/sources/reseau-topologie.js';
import { reseauSimule } from '../../../test/reseau-126-fixture.mjs';

const { elaguer, regrouperPortsLibres } = await chargerInterface('freebox', 'reseau.js');

// Topologie fictive (adresses réservées à la documentation) : box → Ethernet (ports, switch Netgear) et Wi-Fi par bande.
const reseau = construireReseau(reseauSimule());
const parId = new Map(reseau.appareils.map((a) => [a.id, a]));
const box = reseau.arbre.enfants[0];
const noms = (n) => [n.nom, ...(n.enfants ?? []).flatMap(noms)];
const tous = new Set(reseau.appareils.map((a) => a.id));

test('sans filtre la carte garde toute la hiérarchie box → switch → appareils', () => {
  const vue = elaguer(box, tous, parId, false);
  const ethernet = vue.enfants.find((n) => n.id === 'ethernet');
  const switchNetgear = ethernet.enfants.flatMap((p) => p.enfants).find((n) => n.type === 'switch');
  assert.ok(switchNetgear, 'le switch est relié à un port de la box');
  assert.ok(noms(switchNetgear).includes('PlayStation 5'), 'un appareil est relié à un port du switch');
  assert.ok(vue.enfants.some((n) => n.type === 'wifi' && n.enfants.length), 'les bandes Wi-Fi portent leurs appareils');
});

test('un filtre ne garde que les branches menant à un appareil retenu', () => {
  const ps5 = reseau.appareils.find((a) => a.nom === 'PlayStation 5');
  const vue = elaguer(box, new Set([ps5.id]), parId, true);
  const liste = noms(vue);
  assert.ok(liste.includes('Netgear GS308E') && liste.includes('PlayStation 5') && liste.includes('Ethernet Freebox'));
  assert.ok(!liste.includes('iPhone') && !liste.some((n) => n.startsWith('Wi-Fi')), 'les autres branches disparaissent');
  assert.equal(elaguer(box, new Set(), parId, true), null, 'aucun appareil retenu : plus de carte');
});

test('les appareils ignorés ne figurent pas sur la carte', () => {
  const iphone = reseau.appareils.find((a) => a.nom === 'iPhone');
  const ignores = new Map(parId).set(iphone.id, { ...iphone, ignore: true });
  const retenus = new Set([...tous].filter((id) => id !== iphone.id));
  assert.ok(!noms(elaguer(box, retenus, ignores, false)).includes('iPhone'));
});

test('les ports libres consécutifs sont regroupés, les ports actifs gardent leur ligne', () => {
  const port = (n, etat, enfants = []) => ({ type: 'port', nom: 'Port ' + n, etat, enfants });
  const sortie = regrouperPortsLibres([port(1, 'en-ligne'), port(2, 'hors-ligne'), port(3, 'hors-ligne'), port(4, 'en-ligne', [{ nom: 'x' }]), port(5, 'hors-ligne')]);
  assert.equal(sortie.length, 4);
  assert.deepEqual(sortie[1].libres.map((p) => p.nom), ['Port 2', 'Port 3']);
  assert.equal(sortie[3].libres.length, 1);
});

test('Réglages ne propose plus de rubrique Réseau : la recherche mène à Freebox', async () => {
  const source = await readFile(new URL('../../../web/admin/fenetre-reglages.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\['reseau', 'reseau'/, 'pas de ligne Réseau dans la navigation');
  assert.doesNotMatch(source, /TITRES = \{[^}]*reseau:/s);
  assert.match(source, /ouvrir-freebox-reseau/, 'la recherche de Réglages ouvre la carte de Freebox');
  const { REGLAGES_RECHERCHABLES } = await import('../../../web/public/recherche-reglages.js');
  const reseauRecherche = REGLAGES_RECHERCHABLES.find((r) => r.section === 'reseau');
  assert.deepEqual(reseauRecherche.chemin, ['Freebox', 'Réseau']);
});

test('la recherche globale ne propose Réseau que si Freebox est disponible', async () => {
  const { definirModules } = await import('../../../web/public/modules-apps.js');
  const { reglagesCorrespondants } = await import('../../../web/public/recherche-reglages.js');
  const reseau = () => reglagesCorrespondants('réseau', { session: true, privees: true }).some((r) => r.section === 'reseau');
  definirModules(['freebox', 'synology']);
  assert.equal(reseau(), true, 'Freebox active');
  definirModules(['synology']);
  assert.equal(reseau(), false, 'Freebox désactivée : pas de résultat sans destination');
});
