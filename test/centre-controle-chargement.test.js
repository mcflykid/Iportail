import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { installerCentreControle } from '../web/public/centre-controle.js';
import { viderSourcesPrivees } from '../web/public/rafraichissement.js';

// Le vrai rendu est exécuté sur un arbre DOM minimal, sans navigateur ni serveur.
class Element extends EventTarget {
  enfants = [];
  attributs = new Map();
  dataset = {};
  className = '';
  texte = '';

  constructor(balise) { super(); this.balise = balise; }
  get isConnected() { return this.balise === 'body' || this.parent?.isConnected === true; }
  get disabled() { return this.attributs.has('disabled'); }
  set disabled(valeur) { if (valeur) this.attributs.set('disabled', ''); else this.attributs.delete('disabled'); }
  setAttribute(nom, valeur) { this.attributs.set(nom, valeur); }
  get textContent() { return this.texte + this.enfants.map((n) => n.textContent).join(''); }
  set textContent(valeur) { this.texte = valeur; this.replaceChildren(); }
  append(...noeuds) {
    for (const n of noeuds) {
      const enfant = n instanceof Element ? n : Object.assign(new Element('#texte'), { texte: String(n) });
      enfant.parent = this;
      this.enfants.push(enfant);
    }
  }
  prepend(noeud) { noeud.parent = this; this.enfants.unshift(noeud); }
  replaceChildren(...noeuds) {
    for (const n of this.enfants) n.parent = null;
    this.enfants = [];
    this.append(...noeuds);
  }
  contains(noeud) { return this === noeud || this.enfants.some((n) => n.contains(noeud)); }
  querySelectorAll(selecteurs) {
    const classes = selecteurs.split(', ').map((selecteur) => selecteur.slice(1));
    return this.enfants.flatMap((n) => [
      ...(classes.some((classe) => n.className.split(' ').includes(classe)) ? [n] : []),
      ...n.querySelectorAll(selecteurs),
    ]);
  }
  querySelector(selecteur) {
    const [classeOuBalise, pseudo] = selecteur.split(':');
    const attribut = /^\[([^=]+)="([^"]+)"\]$/.exec(classeOuBalise);
    const correspond = (n) => (attribut ? n.attributs.get(attribut[1]) === attribut[2]
      : classeOuBalise.startsWith('.') ? n.className.split(' ').includes(classeOuBalise.slice(1)) : n.balise === classeOuBalise)
      && (!pseudo || n.attributs.has('disabled') || n.disabled);
    for (const n of this.enfants) {
      const trouve = correspond(n) ? n : n.querySelector(selecteur);
      if (trouve) return trouve;
    }
    return null;
  }
  remove() { this.parent.enfants = this.parent.enfants.filter((n) => n !== this); this.parent = null; }
  focus() {}
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
}

function ouvrirCentre(t, moduleDisponible, reglages = {}) {
  const body = new Element('body'), ecran = new Element('main');
  body.append(ecran);
  const document = Object.assign(new EventTarget(), {
    body, createElement: (balise) => new Element(balise), createElementNS: (_, balise) => new Element(balise),
    getElementById: (id) => id === 'ecran' ? ecran : null, activeElement: null,
  });
  for (const [cle, valeur] of Object.entries({ document, matchMedia: () => ({ matches: false }) })) {
    const avant = Object.getOwnPropertyDescriptor(globalThis, cle);
    Object.defineProperty(globalThis, cle, { configurable: true, value: valeur });
    t.after(() => avant ? Object.defineProperty(globalThis, cle, avant) : delete globalThis[cle]);
  }

  const centre = installerCentreControle({ lireDisposition: () => ({}), autorise: () => true, sombreAffiche: () => false, moduleDisponible, ...reglages });
  t.after(() => { centre.supprimer(); viderSourcesPrivees(); });
  centre.actualiser(true);
  assert.equal(centre.ouvrir(), true);
  const dialogue = body.querySelector('[id="centre-controle"]');
  assert.equal(dialogue.open, true);
  return { body, dialogue };
}

test('les sept états de chargement disparaissent au fil des réponses sans rouvrir le Centre', async (t) => {
  const lectures = new Map();
  t.mock.method(globalThis, 'fetch', (chemin) => {
    const lecture = Promise.withResolvers();
    lectures.set(chemin, lecture);
    return lecture.promise;
  });
  const { body, dialogue } = ouvrirCentre(t);

  const etats = [
    ['[data-rond="vpn"]', 'small', 'Coupé'],
    ['[data-rond="freebox"]', 'small', 'En ligne'],
    ['[data-rond="wifi"]', 'small', '2 appareils'],
    ['[data-rond="internet"]', 'small', '640 o/s'],
    ['[data-tuile="lecture"]', 'strong', 'Film fictif'],
    ['[data-tuile="maison"]', 'small', '1 allumée'],
    ['[data-tuile="imprimante"]', 'small', '45 % · reste 20 min'],
  ];
  const textes = () => etats.map(([tuile, balise]) => {
    const noeud = dialogue.querySelector(tuile);
    const etat = noeud.querySelector('small').textContent;
    return etat === 'Chargement…' ? etat : noeud.querySelector(balise).textContent;
  });
  const attendus = etats.map(() => 'Chargement…');
  assert.deepEqual(textes(), attendus);
  await setImmediate();

  const repondre = async (route, donnees) => {
    const lecture = lectures.get('/admin/api/prive/' + route);
    assert.ok(lecture, `lecture lancée pour ${route}`);
    lecture.resolve(Response.json(donnees));
    await setImmediate();
    assert.equal(body.querySelector('[id="centre-controle"]'), dialogue);
    assert.equal(dialogue.open, true);
  };
  const reponses = [
    ['service/gluetun', { valeurs: [{ libelle: 'IP publique', valeur: '—' }] }, [0]],
    ['serveur/freebox', { etatConnexion: 'En ligne', complements: { bornes: [{ total: 2 }] }, mesures: [{ libelle: 'Débit ↓', valeur: 640 }] }, [1, 2, 3]],
    ['lecture', { lectures: [{ titre: 'Film fictif', etat: 'lecture' }] }, [4]],
    ['lumieres', { elements: [{ id: 'lampe-test', nom: 'Lampe fictive', piece: 'Pièce fictive', etat: 'on' }] }, [5]],
    ['atelier3d/etat', { etat: 'disponible', machine: {
      statut: { valeur: 'en_cours' }, progression_pct: { valeur: 45 }, temps_restant_min: { valeur: 20 },
    } }, [6]],
  ];
  for (const [route, donnees, indices] of reponses) {
    await repondre(route, donnees);
    for (const indice of indices) attendus[indice] = etats[indice][2];
    assert.deepEqual(textes(), attendus, `rendu après la réponse de ${route}`);
  }

  // La lecture principale est visible alors que son repli Apple TV n’a pas encore répondu.
  await repondre('service/appletv', { valeurs: [{ libelle: 'Titre', valeur: 'Morceau fictif' }] });
  assert.deepEqual(textes(), attendus);
});

test('une relecture Maison bloquée libère le Centre à la prochaine lecture exploitable ou à l’échéance', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const lecturesMaison = [], lecturesVpn = [], commandes = [];
  t.mock.method(globalThis, 'fetch', (chemin) => {
    const lecture = Promise.withResolvers();
    if (chemin.endsWith('/lumieres')) lecturesMaison.push(lecture);
    else if (chemin.endsWith('/gluetun')) lecturesVpn.push(lecture);
    else if (chemin.endsWith('/lumieres/commande')) commandes.push(lecture);
    else return Promise.resolve(Response.json({ lectures: [] }));
    return lecture.promise;
  });
  const { dialogue } = ouvrirCentre(t, (id) => ['maison', 'airvpn'].includes(id));
  const maison = () => dialogue.querySelector('[data-tuile="maison"]');
  const piece = () => maison().querySelector('.cc-piece');
  const vpn = () => dialogue.querySelector('[data-rond="vpn"]').querySelector('small').textContent;
  const lampes = (etat) => Response.json({ elements: [{ id: 'lampe-test', nom: 'Lampe fictive', piece: 'Pièce fictive', etat }] });
  const vpnCoupe = () => Response.json({ valeurs: [{ libelle: 'IP publique', valeur: '—' }] });
  const vpnActif = () => Response.json({ valeurs: [{ libelle: 'IP publique', valeur: '192.0.2.1' }] });
  const etatPiece = (texte, disabled) => assert.deepEqual([piece().querySelector('small').textContent, piece().disabled], [texte, disabled]);

  lecturesMaison[0].resolve(lampes('off'));
  lecturesVpn[0].resolve(vpnCoupe());
  await setImmediate();
  etatPiece('Éteinte', false);

  t.mock.timers.tick(10_000); // Cette lecture est antérieure à la commande.
  piece().dispatchEvent(new Event('click'));
  commandes[0].resolve(Response.json({ ok: true }));
  await setImmediate();
  assert.equal(lecturesMaison.length, 3);
  lecturesMaison[1].resolve(lampes('on'));
  await setImmediate();
  etatPiece('Envoi…', true);

  t.mock.timers.tick(10_000);
  lecturesMaison[3].resolve(lampes('on'));
  lecturesVpn[3].resolve(vpnActif());
  await setImmediate();
  etatPiece('Allumée', false);
  assert.equal(vpn(), 'Sécurisé');
  lecturesMaison[2].resolve(lampes('off')); // La relecture immédiate arrive trop tard.
  await setImmediate();
  etatPiece('Allumée', false);

  piece().dispatchEvent(new Event('click'));
  commandes[1].resolve(Response.json({ ok: true }));
  await setImmediate();
  lecturesMaison[4].resolve(Response.json({ elements: null }));
  await setImmediate();
  etatPiece('Envoi…', true);

  t.mock.timers.tick(20_000); // Les lectures Maison périodiques restent en attente.
  lecturesVpn.at(-1).resolve(vpnCoupe());
  await setImmediate();
  assert.equal(maison().querySelector('small').textContent, 'Injoignable');
  assert.equal(piece(), null);
  assert.equal(vpn(), 'Coupé');

  lecturesMaison.at(-1).resolve(lampes('off'));
  await setImmediate();
  etatPiece('Éteinte', false);
});

test('changer le thème pendant la relecture conserve l’attente des commandes Maison', async (t) => {
  let disposition = { reglages: { apparence: 'clair' } };
  const relecture = Promise.withResolvers();
  const lampes = (etat) => Response.json({ elements: [{ id: 'lampe-test', nom: 'Lampe fictive', piece: 'Pièce fictive', etat }] });
  let lecturesMaison = 0;
  t.mock.method(globalThis, 'fetch', async (chemin, options) => {
    if (chemin === '/admin/api/prive/lumieres') return lecturesMaison++ ? relecture.promise : lampes('off');
    if (chemin === '/admin/api/prive/lumieres/commande') return Response.json({ ok: true });
    if (chemin === '/admin/api/disposition') return Response.json(options.method === 'PUT' ? JSON.parse(options.body) : disposition);
    assert.equal(chemin, '/admin/api/prive/lecture');
    return Response.json({ lectures: [] });
  });
  const { dialogue } = ouvrirCentre(t, (id) => id === 'maison', {
    lireDisposition: () => disposition,
    surDisposition: (donnees) => { disposition = donnees; },
    sombreAffiche: () => disposition.reglages.apparence === 'sombre',
  });
  const piece = () => dialogue.querySelector('.cc-piece');
  const theme = () => dialogue.querySelector('[data-tuile="theme"]');
  const etatMaison = () => [piece().querySelector('small').textContent,
    ...dialogue.querySelectorAll('.cc-piece, .cc-scene').map((b) => b.disabled)];

  await setImmediate();
  piece().dispatchEvent(new Event('click'));
  await setImmediate();
  assert.equal(lecturesMaison, 2);
  assert.deepEqual(etatMaison(), ['Envoi…', true, true, true]);

  theme().dispatchEvent(new Event('click'));
  await setImmediate();
  assert.equal(theme().querySelector('small').textContent, 'Sombre');
  assert.deepEqual(etatMaison(), ['Envoi…', true, true, true]);

  relecture.resolve(lampes('on'));
  await setImmediate();
  assert.deepEqual(etatMaison(), ['Allumée', false, false, false]);
});
