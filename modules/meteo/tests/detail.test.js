import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { installerDom } from '../../../test/dom-minimal.mjs';

const web = new URL('../../../web/public/', import.meta.url);
// Le rendu et les lectures JSON sont réels. Seuls la fenêtre native et le chargement de la feuille sont simulés.
const socle = 'data:text/javascript,' + encodeURIComponent(`
  export { el, svg, jsonGet } from '${new URL('dom.js', web)}';
  export { temperature } from '${new URL('region.js', web)}';
  export const tenirSurUneLigne = n => n;
  export const restaurerFenetre = () => false;
  export const chargerFeuilleModule = async () => {};
  export function equiperFenetre(dialogue) { dialogue.open = true; }
`);
const crochet = registerHooks({ resolve(id, contexte, suivant) {
  if (id === '/app/socle.js') return suivant(socle, contexte);
  return suivant(id.startsWith('/app/') ? new URL(id.slice(5), web).href : id, contexte);
} });
const { ouvrirDetailMeteo } = await import('../portail/meteo-detail.js');
const { ouvrirApp } = await import('../portail/meteo.js');
const { iconeMeteo } = await import('../portail/icone-meteo.js');
const { cielMeteo: ciel, libelleMeteo: libelle } = await import('../portail/meteo-modele.js');
crochet.deregister();

const parcourir = (n) => [n, ...n.children.flatMap(parcourir)];
const tous = (n, classe) => parcourir(n).filter((enfant) => enfant.className.split(' ').includes(classe));
const trouver = (n, classe) => tous(n, classe)[0];

function simuler(t) {
  installerDom();
  const creer = document.createElement;
  const classes = new Set();
  document.createElement = (b) => {
    const n = creer(b);
    const styles = new Map();
    Object.defineProperties(n, {
      childElementCount: { get: () => n.children.length },
      firstChild: { get: () => n.enfants[0] },
    });
    Object.assign(n, { dataset: {}, clientWidth: 288, offsetHeight: 140, scrollTop: 0, style: { setProperty: styles.set.bind(styles), getPropertyValue: styles.get.bind(styles) },
      classList: { contains: classes.has.bind(classes), toggle: (c, oui) => oui ? classes.add(c) : classes.delete(c) },
      contains: (enfant) => parcourir(n).includes(enfant),
      focus: () => { document.activeElement = n; }, getAnimations: () => [], querySelector: (s) => trouver(n, s.slice(1)),
      remove: () => { document.body.enfants = document.body.enfants.filter((enfant) => enfant !== n); },
      close: () => { n.open = false; n.dispatchEvent(new Event('close')); },
    });
    return n;
  };
  document.body = document.createElement('body');
  document.head = document.createElement('head');
  document.getElementById = (id) => parcourir(document.body).find((n) => n.getAttribute('id') === id);
  document.querySelector = (s) => s.startsWith('#') ? document.getElementById(s.split('[')[0]) : null;
  let redimensionner;
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  globalThis.ResizeObserver = class {
    constructor(rappel) { redimensionner = rappel; }
    observe() {}
    disconnect() { redimensionner = undefined; }
  };
  t.after(() => { delete globalThis.ResizeObserver; delete globalThis.document; });
  return { redimensionner: (zone, largeur) => { zone.clientWidth = largeur; redimensionner(); } };
}

const releve = { ville: 'Villefictive <em>témoin</em>', temperature: 0, ressenti: -3, code: 3, jour: true,
  min: 0, max: 0, dateJour: '2026-12-01',
  prochaines: Array.from({ length: 24 }, (_, i) => ({ h: i, code: 3, temperature: 0, pluie: 0, nuages: i ? null : 0,
    precipitations: i ? null : 0, vent: i ? null : 0 })),
  jours: [{ date: '2026-12-01', code: 3, min: 0, max: 0, pluie: 0 }, { date: '2026-12-02', code: 3, min: -10, max: 10 }],
  details: { humidite: 0, pointRosee: 0, vent: 0, rafales: 0, directionVent: 0, uv: 2.7, lever: '08:21', coucher: '16:56',
    pression: 1018, tendancePression: 0, visibilite: 12.5,
    precipitations: { ecoulees: 0, prevues: 1.2, prochaine: { debut: '12:00', fin: '13:00', mm: 1.2 } } },
  vigilanceLieu: 'Département fictif', vigilance: [{ niveau: 'orange', phenomene: 'Vent violent' }] };

function ouvrir(m) {
  ouvrirDetailMeteo(m, { iconeMeteo, ciel, libelle });
  return document.getElementById('meteo-detail');
}

test('la fiche hiérarchise la vigilance et garde la synthèse, toutes les heures et les jours reçus', (t) => {
  const { redimensionner } = simuler(t);
  const d = ouvrir(releve);
  const zone = trouver(d, 'md-defile'), rappel = trouver(zone, 'md-rappel'), heures = trouver(zone, 'md-heures');
  assert.equal(zone.getAttribute('tabindex'), '0');
  assert.equal(zone.getAttribute('aria-label'), 'Prévisions météo');
  assert.match(trouver(zone, 'md-entete').textContent, /Ressenti −3°.*Vigilance orange/);
  assert.equal(trouver(d, 'md-ville').textContent, releve.ville);
  assert.equal(d.tous('em').length, 0);
  assert.match(rappel.textContent, /0°.*Ressenti −3°/);
  assert.equal(rappel.dataset.visible, 'false');
  zone.scrollTop = 140;
  zone.dispatchEvent(new Event('scroll'));
  assert.equal(rappel.dataset.visible, 'true');
  zone.scrollTop = 0;
  zone.dispatchEvent(new Event('scroll'));
  assert.equal(rappel.dataset.visible, 'false');
  assert.match(zone.textContent, /Vigilance orange.*Prévisions horaires.*Prévisions sur 2 jours.*Données Open-Meteo/s);
  assert.equal(tous(heures, 'md-heure').length, 24);
  for (const [largeur, colonnes] of [[288, '6'], [550, '12'], [1160, '24']]) {
    redimensionner(heures, largeur);
    assert.equal(heures.style.getPropertyValue('--colonnes'), colonnes);
    assert.equal(tous(heures, 'md-heure').length, 24);
  }
  assert.equal(tous(zone, 'md-jour-actuel').length, 1);
  assert.equal(trouver(zone, 'md-jour-actuel').style.getPropertyValue('left'), '50%');
  assert.equal(tous(zone, 'md-plage-nulle').length, 1);
  assert.equal(d.tous('a').find((a) => a.textContent.includes('Open-Meteo')).getAttribute('rel'), 'noopener noreferrer');
});

test('les cartes précisent les mesures et les vues horaires distinguent zéro et absence', (t) => {
  simuler(t);
  const d = ouvrir(releve);
  for (const motif of [/Température réelle 0°.*−3°/, /Point de rosée 0°/, /Direction N · 0°/, /Maximum du jour.*2,7.*Faible/,
    /Pression à la surface.*Stable.*3 h/, /8 h 35/, /Visibilité.*12,5 km/, /0 mm.*écoulés.*1,2 mm.*prévus.*1 mm[/]h.*12:00.*13:00/s]) {
    assert.match(d.textContent, motif);
  }
  const vue = d.tous('select')[0];
  const valeurs = () => d.tous('b').slice(0, 2).map((b) => b.textContent);
  for (const [nom, valeur] of [['nuages', '0 %'], ['pluie', '0 mm'], ['vent', '0 km/h'], ['conditions', '0°']]) {
    vue.value = nom;
    vue.dispatchEvent(new Event('change'));
    assert.deepEqual(valeurs(), [valeur, nom === 'conditions' ? '0°' : '–']);
  }
  d.close();
  assert.equal(document.body.children.length, 0);
});

test('une prévision incomplète ne décale ni le jour actuel ni les liens de repli', (t) => {
  simuler(t);
  const d = ouvrir({ ...releve, vigilance: undefined, details: { precipitations: { ecoulees: null, prevues: 0, prochaine: null } },
    jours: releve.jours.slice(1), prochaines: [{ h: 12, temperature: 2, code: 0, actuelle: false }] });
  assert.ok(!trouver(d, 'md-jour-actuel'));
  assert.doesNotMatch(trouver(d, 'md-jours').textContent, /Aujourd’hui/);
  assert.match(trouver(d, 'md-heures').textContent, /12 h/);
  assert.equal(d.tous('select').length, 0);
  assert.doesNotMatch(d.textContent, /Visibilité/);
  assert.match(d.textContent, /Cumul indisponible.*0 mm prévus/s);
  assert.deepEqual(d.tous('a').map((a) => a.getAttribute('href')), ['https://vigilance.meteofrance.fr/fr', 'https://open-meteo.com/']);
});

test('l’ouverture annonce le chargement, l’échec puis le résultat après réessai dans la même fenêtre', async (t) => {
  simuler(t);
  const appel = ouvrirApp();
  const d = document.getElementById('meteo-detail');
  assert.ok(d?.open);
  assert.match(d.textContent, /Chargement des prévisions/);
  await appel;
  assert.match(d.textContent, /Prévisions indisponibles/);
  t.mock.method(globalThis, 'fetch', async () => Response.json(releve));
  const retenter = d.tous('button').find((b) => b.textContent === 'Réessayer');
  retenter.focus();
  retenter.dispatchEvent(new Event('click'));
  assert.equal(document.activeElement, trouver(d, 'md-defile'));
  await new Promise((ok) => setImmediate(ok));
  assert.equal(document.getElementById('meteo-detail'), d);
  assert.ok(d.open);
  assert.match(d.textContent, /Prévisions sur 2 jours/);
  assert.ok(!d.tous('button').includes(retenter));
});

test('fermer pendant le chargement annule la lecture et permet une réouverture', async (t) => {
  simuler(t);
  let requete;
  t.mock.method(globalThis, 'fetch', (_url, { signal }) => {
    requete = signal;
    return new Promise((_resoudre, refuser) =>
      signal.addEventListener('abort', () => refuser(signal.reason), { once: true }));
  });
  const attente = ouvrirApp();
  const premiere = document.getElementById('meteo-detail');
  premiere.close();
  assert.ok(requete.aborted);
  await attente;
  assert.equal(document.getElementById('meteo-detail'), undefined);

  t.mock.method(globalThis, 'fetch', async () => Response.json(releve));
  const suivante = await ouvrirApp();
  assert.notEqual(suivante, premiere);
  assert.match(suivante.textContent, /Prévisions sur 2 jours/);
  assert.equal(trouver(suivante, 'md-defile').scrollTop, 0);
});

test('la qualité de l’air apparaît uniquement avec un indice valide, zéro compris', async (t) => {
  simuler(t);
  for (const indice of [null, 0]) {
    const fond = ouvrirDetailMeteo(releve, { ciel, libelle, iconeMeteo,
      lireAir: async () => ({ ville: releve.ville, indice }) });
    await Promise.resolve();
    const titres = tous(fond, 'md-titre').map(n => n.textContent);
    assert.equal(titres.includes('Qualité de l’air'), indice !== null);
    fond.close();
  }
});
