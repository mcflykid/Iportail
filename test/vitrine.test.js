import test from 'node:test';
import assert from 'node:assert/strict';
import { projectionPublique, valider, widgetPriveSeulement } from '../server/disposition.js';
import { creerCacheVitrine, nettoyerVitrine, presenterVitrine, trouverWidgetVitrine } from '../server/vitrine.js';

const app = (id, col, lig) => ({ type: 'app', id, col, lig, w: 1, h: 1 });
const widget = (id, col, lig, w = 4, h = 2) => ({ type: 'widget', id, col, lig, w, h });

function disposition() {
  return {
    version: 3, rev: 1, reglages: { grilleMoyenne: true },
    apps: { plex: { label: 'Plex', href: 'https://plex.exemple.test/', icone: '/assets/icons/plex.png' } },
    widgets: {
      montre: { type: 'prive-serveur', label: 'Serveur', config: { machine: 'nexus', app: 'plex' } },
      absent: { type: 'prive-conteneur', label: 'Essai absent', config: { conteneur: 'secret-factice' } },
      camera: { type: 'prive-camera', label: 'Caméra', config: {} },
      lumieres: { type: 'prive-lumieres', label: 'Lumières', config: {} },
      reseau: { type: 'prive-reseau', label: 'Réseau', config: {} },
    },
    piles: {}, dossiers: {},
    pages: [
      { id: 'publique', elements: [app('plex', 0, 0), widget('montre', 2, 0), widget('camera', 0, 4, 4, 4), widget('lumieres', 4, 4), widget('reseau', 8, 4, 4, 6)] },
      { id: 'privee', prive: true, elements: [widget('absent', 0, 0)] },
    ],
    dock: ['plex'],
  };
}

test('seuls les widgets explicitement posés en public entrent dans la copie vitrine', () => {
  const source = disposition();
  const publice = projectionPublique(source);
  const [idPublic, widgetPublic] = Object.entries(publice.widgets).find(([, widget]) => widget.type === 'vitrine');
  assert.ok(widgetPublic);
  assert.match(idPublic, /^vitrine-[a-f0-9]{24}$/);
  assert.deepEqual(trouverWidgetVitrine(source, widgetPublic.config.id), { id: 'montre', widget: source.widgets.montre });
  assert.equal(JSON.stringify(publice).includes('absent'), false);
  assert.equal(JSON.stringify(publice).includes('camera'), false);
  assert.equal(JSON.stringify(publice).includes('lumieres'), false);
  assert.equal(JSON.stringify(publice).includes('reseau'), false);
  assert.deepEqual(publice.pages[0].elements.filter((e) => e.type === 'widget').map((e) => e.id), [idPublic]);
});

test('le cache vitrine expire et ne sert que la valeur associée à sa clé', () => {
  let maintenant = 0;
  const cache = creerCacheVitrine({ delai: 1000, horloge: () => maintenant });
  cache.ecrire('id-factice', { cpu: 12 });
  assert.deepEqual(cache.lire('id-factice'), { cpu: 12 });
  assert.equal(cache.lire('autre'), null);
  maintenant = 1000;
  assert.equal(cache.lire('id-factice'), null);
});

test('les widgets de commande ou d’accès au réseau restent privés', () => {
  for (const type of ['prive-camera', 'prive-lumieres', 'prive-reseau']) {
    assert.equal(widgetPriveSeulement({ type }), true, type);
  }
  assert.equal(widgetPriveSeulement({ type: 'prive-serveur', config: { machine: 'nexus' } }), false);
  for (const appareil of ['appletv', 'playstation', 'xbox']) {
    assert.equal(widgetPriveSeulement({ type: 'prive-appareil', config: { appareil } }), true, appareil);
  }
});

test('un ancien placement sensible est déplacé vers une page privée au chargement', () => {
  const source = disposition();
  const resultat = valider(source, { lectureHistorique: true });
  assert.equal(resultat.ok, true, JSON.stringify(resultat.erreurs));
  const pageCamera = resultat.disposition.pages.find((page) => page.elements.some((e) => e.id === 'camera'));
  assert.equal(pageCamera?.prive, true);
});

test('le nettoyage vitrine écarte les clés et les adresses même dans les objets imbriqués', () => {
  const resultat = nettoyerVitrine({ type: 'prive-serveur' }, {
    titre: 'Serveur',
    cpu: 24,
    volumes: [{ valeur: 5, serialNumber: 'SENTINELLE', url: 'http://192.168.1.4:8080', chemin: '/data/nexus' }],
    texte: 'Accès local sur 192.168.1.4',
    liste: [{ nom: 'Disque', serialNumber: 'SENTINELLE', valeur: 5 }],
  });
  const rendu = JSON.stringify(resultat);
  assert.equal(rendu.includes('secret-factice'), false);
  assert.equal(rendu.includes('192.168.1.4'), false);
  assert.equal(rendu.includes('/data/nexus'), false);
  assert.equal(rendu.includes('SENTINELLE'), false);
  assert.equal(resultat.cpu, 24);
  assert.equal(resultat.volumes[0].valeur, 5);
});

test('la projection vitrine est définie par type et rejette les champs non déclarés', () => {
  const serveur = nettoyerVitrine({ type: 'prive-serveur' }, {
    cpu: 18, temperature: 43, nom: 'nexus', machine: 'nexus', adresse: '10.0.0.2',
  });
  assert.deepEqual(serveur, { cpu: 18, temperature: 43 });
  assert.equal(nettoyerVitrine({ type: 'prive-type-inconnu' }, { cpu: 18 }), null);
});

test('la projection garde les mesures utiles du catalogue, de l’énergie, de Docker et des services sans noms libres', () => {
  const catalogue = nettoyerVitrine({ type: 'prive-catalogue' }, { demo: false, valeurs: [
    { libelle: 'IP publique', valeur: '203.0.113.40', unite: '' },
    { libelle: 'Débit', valeur: 1250, unite: 'o/s' },
  ] });
  assert.deepEqual(catalogue, { demo: false, valeurs: [{ valeur: 1250 }] });

  const energie = nettoyerVitrine({ type: 'prive-consommation' }, { maison: {
    watts: 240, jours: [{ wh: 900, minutes: 30, estimee: false, date: '2026-11-27' }], contrat: 'contrat-secret',
  }, tarifKwh: 0.25 });
  assert.deepEqual(energie, { maison: { watts: 240, jours: [{ wh: 900, minutes: 30, estimee: false }] } });

  const services = nettoyerVitrine({ type: 'prive-services' }, { services: [{
    id: 'plex', nom: 'Plex', disponible: true, tempsReponseMs: 36, disponibilite24h: 99.5,
    historique: [{ observations: 4, reussites: 3, date: 1234 }],
  }], sauvegardes: [{ nom: 'NAS secret', ageMs: 5000, seuilJours: 7, ancienne: false }] });
  assert.deepEqual(services, { services: [{ disponible: true, tempsReponseMs: 36, disponibilite24h: 99.5,
    historique: [{ observations: 4, reussites: 3 }] }], sauvegardes: [{ ageMs: 5000, seuilJours: 7, ancienne: false }] });

  const docker = nettoyerVitrine({ type: 'prive-conteneurs-sante' }, { demo: false, elements: [
    { nom: 'proxy-portail-secret', etat: 'running', age: 12, redemarrages: 0, adresse: '10.0.0.5' },
  ] });
  assert.deepEqual(docker, { demo: false, elements: [{ etat: 'running', age: 12, redemarrages: 0 }] });
});

test('la réponse vitrine ne contient que six lignes présentées et au plus vingt-quatre points de courbe', () => {
  const points = Array.from({ length: 40 }, (_, valeur) => ({ valeurs: [valeur], libelle: 'secret' }));
  const resultat = presenterVitrine({ type: 'prive-serveur' }, {
    cpuPct: 18, memoirePct: 24, rx: 12, tx: 8, temperature: 43, batterie: 91, age: 60, extra: 'secret',
  });
  assert.deepEqual(resultat.lignes, [
    { nom: 'Processeur', valeur: '18 %' }, { nom: 'Mémoire', valeur: '24 %' },
    { nom: 'Réception', valeur: '12 o/s' }, { nom: 'Envoi', valeur: '8 o/s' },
    { nom: 'Température', valeur: '43 °C' }, { nom: 'Mesure', valeur: '91' },
  ]);
  assert.equal(resultat.lignes.length, 6);
  const courbe = presenterVitrine({ type: 'prive-stats-cpu' }, { points });
  assert.equal(courbe.points.length, 24);
  assert.equal(courbe.points[0], 16);
  assert.equal(JSON.stringify({ resultat, courbe }).includes('secret'), false);
});

test('les vitrines Kobra et ACE publient leurs propres mesures et gardent le diagnostic dans la partie privée', () => {
  const releve = {
    availability: 'online', kobra: [['État', 'En impression'], ['Buse', 0], ['Avancement', 12], ['Inconnu', 'privé']],
    ace: [['Séchage', 'Inactif'], ['Humidité', 0], ['Temp.', null], ['Jeton', 'privé']],
  };
  const imprimante = presenterVitrine({ type: 'prive-imprimante3d' }, releve);
  const boitier = presenterVitrine({ type: 'prive-ace' }, releve);
  assert.deepEqual(imprimante.lignes.slice(0, 2), [{ nom: 'État', valeur: 'En impression' }, { nom: 'Avancement', valeur: '12 %' }]);
  assert.ok(imprimante.lignes.some(l => l.nom === 'Buse' && l.valeur === '0 °C'));
  assert.deepEqual(boitier.lignes, [
    { nom: 'Séchage', valeur: 'Inactif' }, { nom: 'Temp.', valeur: '—' },
    { nom: 'Humidité', valeur: '0 %' }, { nom: 'Restant', valeur: '—' },
  ]);
  const perime = presenterVitrine({ type: 'prive-ace' }, { ...releve, availability: 'stale' });
  assert.equal(perime.lignes[0].valeur, 'Relevé périmé');
  assert.ok(perime.lignes.slice(1).every(l => l.valeur === '—'));
  const erreur = presenterVitrine({ type: 'prive-imprimante3d' }, { ...releve, diagnostic: 'authentification_refusee' });
  assert.equal(erreur.lignes[0].valeur, 'Indisponible');
  assert.doesNotMatch(JSON.stringify([imprimante, boitier, erreur]), /privé|Jeton|authentification/i);
});
