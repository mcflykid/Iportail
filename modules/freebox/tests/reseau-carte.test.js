import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chargerInterface } from '../../../test/charger-interface.mjs';
import { installerDom } from '../../../test/dom-minimal.mjs';
import { construireReseau, profilsReseau } from '../../../server/prive/sources/reseau-topologie.js';
import { creerSourcesPrivees } from '../../../server/prive/sources/index.js';
import { creerInventaireReseau } from '../../../server/supervision/inventaire-reseau.js';
import { hoteReseau, reseauSimule } from '../../../test/reseau-126-fixture.mjs';

const { creerRubriqueReseau, elaguer, regrouperPortsLibres } = await chargerInterface('freebox', 'reseau.js');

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

test('la carte affiche l’identité et les ports réellement relevés du commutateur', async (t) => {
  installerDom();
  t.after(() => { delete globalThis.document; });
  const dossier = await mkdtemp(join(tmpdir(), 'carte-freebox-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const cas = [
    { cle: 'ip', nom: 'Commutateur Boréal · GS308E', ports: true },
    { cle: 'configuration', nom: 'Netgear' },
    { cle: 'hors-ligne', nom: 'Netgear GS308E' },
    { cle: 'mac', nom: 'Netgear GS308E' },
    { cle: 'inconnu', nom: 'Commutateur' },
  ];
  for (const { cle, nom, ports } of cas) {
    await t.test(cle, async (t) => {
      const d = reseauSimule();
      const suivi = d.hotes.find((h) => h.primary_name === 'Netgear GS308E');
      const amont = d.portsBox[1];
      suivi.primary_name = 'Équipement filaire';
      d.profils = [];
      d.portAmontNetgear = amont.id;
      if (['ip', 'configuration', 'hors-ligne'].includes(cle)) {
        d.profils = profilsReseau({ NETGEAR_URL: 'http://' + suivi.l3connectivities[0].addr,
          NETGEAR_NOM: cle === 'ip' ? 'Commutateur Boréal' : cle === 'hors-ligne' ? nom : undefined }, []);
      }
      if (cle === 'hors-ligne') {
        d.hotes = d.hotes.filter((h) => h !== suivi);
        amont.mac_list = amont.mac_list.filter((e) => e.mac !== suivi.l2ident.id);
      }
      if (cle === 'ip') suivi.vendor_name = 'Netgear GS308E';
      if (cle === 'mac') amont.mac_list.find((e) => e.mac === suivi.l2ident.id).name = 'Netgear GS308E';
      if (!ports) delete d.portsSwitch;

      const inventaire = creerInventaireReseau({ fichier: join(dossier, cle + '.sqlite'), lireSources: async () => d });
      const donnees = await inventaire.lire();
      t.mock.method(globalThis, 'fetch', async (chemin) => {
        assert.equal(chemin, '/admin/api/prive/reseau');
        return Response.json(donnees);
      });
      const vue = creerRubriqueReseau();
      await vue.actualiser();
      vue.afficher();
      vue.noeud.tous('button').find((b) => b.textContent === 'Carte').dispatchEvent(new Event('click'));
      const branche = vue.noeud.tous('li').find((n) => n.getAttribute('data-noeud') === 'switch');
      assert.equal(branche.children[0].tous('strong')[0].textContent, nom);
      assert.doesNotMatch(branche.textContent, /Ports non relevés/);
      if (ports) {
        const port = branche.tous('li').find((n) => n.children[0].tous('strong')[0]?.textContent === 'Port 3');
        assert.equal(port?.children[0].tous('small')[0].textContent, '1000 Mbit/s');
        assert.equal(port?.tous('button')[0].tous('strong')[0].textContent, 'PlayStation 5');
        assert.match(branche.textContent, /Ports 5 à 8 · libres/);
      } else {
        assert.ok(branche.tous('li').every((n) => !n.getAttribute('data-noeud')?.startsWith('port')));
      }
    });
  }
});

test('la carte rapproche le commutateur de ses sources de suivi', async (t) => {
  installerDom();
  t.after(() => { delete globalThis.document; });
  const dossier = await mkdtemp(join(tmpdir(), 'suivi-commutateur-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const commutateur = hoteReseau('Équipement filaire', 85);
  const poste = hoteReseau('Poste Indigo', 86);
  const adresse = 'http://' + commutateur.l3connectivities[0].addr;
  const exportPorts = 'http://192.168.99.87/ports';
  const suivi = { reglages: { pastillesAppareils: { netgear: 'boreal' } },
    apps: { boreal: { label: 'Commutateur Boréal MX-48', href: adresse } } };
  const cas = [
    { cle: 'IP de l’appareil suivi', disposition: suivi, nom: 'Commutateur Boréal MX-48', observe: true },
    { cle: 'adresse de sonde sans suffixe', reglages: { NETGEAR_URL: 'http://commutateur-essai', NETGEAR_NOM: 'Commutateur Ardoise',
      NETGEAR_MODELE: 'AX-16', NETGEAR_PORT_AMONT_FREEBOX: '3', NETGEAR_PORTS_URL: exportPorts }, nom: 'Commutateur Ardoise · AX-16' },
    { cle: 'MAC fournie par l’export', reglages: { NETGEAR_URL: 'http://' + poste.l3connectivities[0].addr, NETGEAR_PORTS_URL: exportPorts },
      nom: 'Commutateur Opale · RX-24', ports: true, observe: true },
    { cle: 'aucun suivi', disposition: { apps: suivi.apps }, reglages: { NETGEAR_PORT_AMONT_FREEBOX: '3' }, nom: 'Commutateur' },
  ];
  for (const [i, { cle, disposition, reglages, nom, ports, observe }] of cas.entries()) {
    await t.test(cle, async (t) => {
      const env = { FREEBOX_URL: 'http://192.168.99.254', FREEBOX_APP_TOKEN: 'jeton-fictif', ...reglages };
      const portsBox = [{ id: 3, link: 'up', mac_list: [commutateur.l2ident.id, poste.l2ident.id] }];
      const sources = creerSourcesPrivees({ env, lireDisposition: () => disposition, appelerHttp: async (url, options) => {
        if (url.href === exportPorts) {
          assert.equal(options.method, 'GET');
          if (!ports) return new Response(null, { status: 503 });
          return Response.json({ name: 'Commutateur Opale', model: 'RX-24', mac: commutateur.l2ident.id.replaceAll(':', '-'),
            ports: [{ id: 7, link: 'up', speed: 1000, mac_list: [poste.l2ident.id] }] });
        }
        assert.equal(url.origin, env.FREEBOX_URL);
        const result = {
          'login/': { challenge: 'challenge-fictif' }, 'login/session/': { session_token: 'session-fictive' },
          'lan/browser/pub/': [commutateur, poste], 'switch/status/': portsBox,
        }[url.pathname.replace(/^\/api\/v8\//, '')];
        return result ? Response.json({ success: true, result }) : new Response(null, { status: 404 });
      } });
      const inventaire = creerInventaireReseau({ fichier: join(dossier, i + '.sqlite'), lireSources: sources.lireTopologieNatif });
      const donnees = await inventaire.lire();
      t.mock.method(globalThis, 'fetch', async () => Response.json(donnees));
      const vue = creerRubriqueReseau();
      await vue.actualiser();
      vue.afficher();
      vue.noeud.tous('button').find((b) => b.textContent === 'Carte').dispatchEvent(new Event('click'));

      const branche = vue.noeud.tous('li').find((n) => n.getAttribute('data-noeud') === 'switch');
      assert.equal(branche?.children[0].tous('strong')[0].textContent, nom);
      const portBox = vue.noeud.tous('li').find(n => n.getAttribute('data-noeud') === 'port'
        && n.children[0].tous('strong')[0]?.textContent === 'Port 3');
      assert.ok(portBox?.tous('li').includes(branche), 'le commutateur reste sous le port de la box');
      assert.doesNotMatch(branche.textContent, /Ports non relevés/);
      const portsAval = branche.tous('li').filter(n => n.getAttribute('data-noeud')?.startsWith('port'));
      assert.equal(portsAval.length, ports ? 1 : 0);
      if (ports) assert.match(portsAval[0].textContent, /Port 7.*Poste Indigo/);
      if (observe) {
        const fiches = donnees.appareils.filter(a => a.mac === commutateur.l2ident.id);
        assert.deepEqual(fiches.map(a => [a.type, a.etat]), [['switch', 'en-ligne']]);
        assert.equal(donnees.appareils.filter(a => a.type === 'switch').length, 1);
      }
    });
  }
});

test('la recherche garde le commutateur quand on saisit le modèle affiché sur la carte', async (t) => {
  installerDom();
  t.after(() => { delete globalThis.document; });
  const hote = hoteReseau('Équipement filaire', 12);
  const profils = profilsReseau({ NETGEAR_URL: hote.l3connectivities[0].addr, NETGEAR_NOM: 'Commutateur Atlas' }, []);
  const portsBox = [{ id: 1, link: 'up', mac_list: [{ mac: hote.l2ident.id, name: 'Netgear GS308E' }] }];
  const dossier = await mkdtemp(join(tmpdir(), 'recherche-freebox-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  let date = 1_800_000_000_000;
  let sources = { hotes: [hote], profils };
  const inventaire = creerInventaireReseau({ fichier: join(dossier, 'inventaire.sqlite'), lireSources: async () => sources, horloge: () => date });
  assert.equal((await inventaire.lire()).appareils.find((a) => a.type === 'switch')?.modele, undefined);
  sources = { hotes: [], profils: [{ ...profils[0], nom: 'Commutateur Atlas GS308E' }] };
  date += 31_000;
  let donnees = await inventaire.lire();
  t.mock.method(globalThis, 'fetch', async (chemin) => {
    assert.equal(chemin, '/admin/api/prive/reseau');
    return Response.json(donnees);
  });
  const vue = creerRubriqueReseau();
  await vue.actualiser();
  vue.afficher();
  vue.noeud.tous('button').find((b) => b.textContent === 'Carte').dispatchEvent(new Event('click'));
  const commutateur = () => vue.noeud.tous('li').find((n) => n.getAttribute('data-noeud') === 'switch');
  const champ = vue.noeud.tous('input').find((n) => n.getAttribute('type') === 'search');
  assert.equal(commutateur()?.tous('strong')[0]?.textContent, 'Commutateur Atlas · GS308E');
  champ.value = 'GS308E';
  champ.dispatchEvent(new Event('input'));
  assert.equal(commutateur()?.tous('strong')[0]?.textContent, 'Commutateur Atlas · GS308E');
  assert.equal(donnees.appareils.find((a) => a.type === 'switch' && a.etat === 'hors-ligne')?.modele, 'GS308E');
  sources = { hotes: [hote], portsBox, profils };
  date += 31_000;
  donnees = await inventaire.lire();
  await vue.actualiser();
  assert.equal(commutateur()?.tous('strong')[0]?.textContent, 'Commutateur Atlas · GS308E');
  assert.equal(donnees.appareils.find((a) => a.type === 'switch' && a.etat === 'en-ligne')?.modele, 'GS308E');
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
