// Identité de Synology (étude iportail-7, fiche 13) : sarcelle sur le socle iOS commun,
// et un Aperçu qui répond d’abord à « mes disques vont-ils bien ? », baie par baie.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { etatBaie, formaterDebit, resumeBaies, capaciteVolumes } from '../modules/synology/portail/synology-facade.js';
import { demoServeur } from '../server/prive/sources/serveurs.js';

const lire = (chemin) => readFileSync(new URL(chemin, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const css = lire('../modules/synology/portail/synology.css');
const apparence = lire('../web/public/apps-apparence.css');
const luminance = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((t, c, i) => t + c * [.2126, .7152, .0722][i], 0);
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
const disque = (position, etat, temperature = 34) => ({ position, etat, temperature, modele: 'Disque fictif' });

test('chaque baie dit son état avec les mots de DSM, sans jamais inventer', () => {
  assert.deepEqual(etatBaie('ok'), { libelle: 'Normal', ton: 'ok' });
  assert.deepEqual(etatBaie('attention'), { libelle: 'À surveiller', ton: 'alerte' });
  assert.deepEqual(etatBaie('erreur'), { libelle: 'En défaut', ton: 'erreur' });
  for (const inconnu of ['inconnu', 'toString', '__proto__', '', null, undefined, ['ok'], { toString: () => 'ok' }])
    assert.deepEqual(etatBaie(inconnu), { libelle: 'Inconnu', ton: null }, String(inconnu));
});

test('la façade résume l’état des disques, le défaut avant la surveillance', () => {
  const huit = Array.from({ length: 8 }, (_, i) => disque(i + 1, 'ok', 33 + i));
  const sain = resumeBaies({ disquesDisponibles: true, disques: huit });
  assert.equal(sain.titre, 'Tous les disques sont normaux');
  assert.equal(sain.ton, 'ok');
  assert.equal(sain.baies.length, 8);
  assert.deepEqual(sain.baies[0], { nom: 'Baie 1', etat: 'Normal', ton: 'ok', temperature: '33 °C' });

  const surveiller = resumeBaies({ disquesDisponibles: true, disques: huit.map((d) => d.position === 6 ? { ...d, etat: 'attention' } : d) });
  assert.equal(surveiller.titre, '1 disque à surveiller');
  assert.equal(surveiller.ton, 'alerte');
  assert.equal(resumeBaies({ disquesDisponibles: true, disques: [disque(1, 'attention'), disque(2, 'attention')] }).titre, '2 disques à surveiller');
  const defaut = resumeBaies({ disquesDisponibles: true, disques: [disque(1, 'attention'), disque(2, 'erreur'), disque(3, 'erreur')] });
  assert.equal(defaut.titre, '2 disques en défaut');
  assert.equal(defaut.ton, 'erreur');

  // Un état non communiqué n’est pas présenté comme sain.
  const incomplet = resumeBaies({ disquesDisponibles: true, disques: [disque(1, 'ok'), disque(2, 'inconnu')] });
  assert.equal(incomplet.titre, 'État de 1 disque inconnu');
  assert.equal(incomplet.ton, null);
  assert.deepEqual(resumeBaies({ disquesDisponibles: false, disques: [] }), { titre: 'Inventaire des disques indisponible', ton: null, baies: [] });
  assert.deepEqual(resumeBaies({ disquesDisponibles: true, disques: [] }), { titre: 'Aucun disque détecté', ton: null, baies: [] });
  assert.deepEqual(resumeBaies({}), { titre: 'Inventaire des disques indisponible', ton: null, baies: [] });
  assert.deepEqual(resumeBaies(null), { titre: 'Inventaire des disques indisponible', ton: null, baies: [] });
});

test('la façade borne et assainit les données reçues', () => {
  const [baie] = resumeBaies({ disquesDisponibles: true, disques: [{ position: '<b>1</b>', etat: 'ok', temperature: 900 }] }).baies;
  assert.deepEqual(baie, { nom: 'Baie inconnue', etat: 'Normal', ton: 'ok', temperature: '—' });
  assert.equal(resumeBaies({ disquesDisponibles: true, disques: [null, 'x', disque(2, 'ok')] }).baies.length, 1, 'entrées non objet ignorées');
  // Toute baie comptée dans la phrase reste joignable (la façade est paginée) ; seule une borne de sûreté s’applique.
  const vingtCinq = Array.from({ length: 25 }, (_, i) => disque(i + 1, i === 24 ? 'erreur' : 'ok'));
  const resume25 = resumeBaies({ disquesDisponibles: true, disques: vingtCinq });
  assert.equal(resume25.titre, '1 disque en défaut');
  assert.equal(resume25.baies.length, 25);
  assert.deepEqual(resume25.baies.at(-1), { nom: 'Baie 25', etat: 'En défaut', ton: 'erreur', temperature: '34 °C' });
  assert.equal(resumeBaies({ disquesDisponibles: true, disques: Array.from({ length: 200 }, (_, i) => disque(i + 1, 'ok')) }).baies.length, 64, 'borne de sûreté');
});

test('les débits réseau s’écrivent en unités lisibles, sans inventer de valeur', () => {
  assert.equal(formaterDebit(1_200_000), '1,1 Mio/s');
  assert.equal(formaterDebit(300_000), '293 Kio/s');
  assert.equal(formaterDebit(0), '0 o/s', 'zéro mesuré');
  for (const absent of [-1, Number.NaN, Infinity, null, '12']) assert.equal(formaterDebit(absent), '—', String(absent));
});

test('la démonstration Synology montre sa baie fictive dans la façade', () => {
  const demo = demoServeur('synology');
  assert.equal(demo.demo, true);
  assert.equal(demo.disquesDisponibles, true);
  assert.deepEqual(resumeBaies(demo), { titre: 'Tous les disques sont normaux', ton: 'ok',
    baies: [{ nom: 'Baie 1', etat: 'Normal', ton: 'ok', temperature: '32 °C' }] });
  assert.equal(demoServeur('nexus').disquesDisponibles, undefined, 'le serveur Nexus n’est pas concerné');
});

test('Synology porte la sarcelle de son étude, lisible en clair et en sombre, avec une barre de 56 px', () => {
  const clair = /\.synology-fenetre \{[^}]*--sy-accent:\s*(#[0-9a-f]{6})/.exec(css)?.[1];
  const sombre = /body\.sombre \.synology-fenetre \{[^}]*--sy-accent:\s*(#[0-9a-f]{6})/.exec(css)?.[1];
  assert.equal(clair, '#176563');
  assert.equal(sombre, '#91dbd2');
  for (const s of ['#ffffff', '#f2f2f7']) assert.ok(ratio(clair, s) >= 4.5, `clair sur ${s}`);
  for (const s of ['#1c1c1e', '#2c2c2e']) assert.ok(ratio(sombre, s) >= 4.5, `sombre sur ${s}`);
  // Bouton plein : texte lisible sur la sarcelle dans les deux thèmes.
  const plein = (bloc) => /--sy-plein:\s*(#[0-9a-f]{6})/.exec(bloc)?.[1];
  const surPlein = (bloc) => /--sy-sur-plein:\s*(#[0-9a-f]{6})/.exec(bloc)?.[1];
  const blocClair = /\.synology-fenetre \{[^}]*\}/.exec(css)[0];
  const blocSombre = /body\.sombre \.synology-fenetre \{[^}]*\}/.exec(css)[0];
  for (const bloc of [blocClair, blocSombre]) assert.ok(ratio(plein(bloc), surPlein(bloc)) >= 4.5, `bouton plein ${plein(bloc)}`);
  assert.match(css, /button\.synology-action \{[^}]*color: var\(--sy-sur-plein\); background: var\(--sy-plein\)/);
  // L’accent devient celui du socle dans la fenêtre : focus, cases et barres suivent la sarcelle.
  assert.match(blocClair, /--accent: var\(--sy-accent\)/);
  assert.match(blocClair, /--focus: var\(--sy-accent\)/);
  assert.match(blocSombre, /--accent: var\(--sy-accent\)/);
  assert.doesNotMatch(apparence, /--sy-accent/, 'la couche partagée ne remplace plus l’accent de Synology');
  assert.match(css, /\.synology-entete \{[^}]*min-height: var\(--entete-app\)/);
  assert.match(blocClair, /font: 15px\/1\.35 var\(--police\)/);
  assert.match(blocClair, /box-shadow: var\(--ombre-flottante\)/);
  assert.match(css, /\.synology-facade/, 'façade des baies stylée');
  // Le style d’icônes sombre ne vise que l’accueil : la fenêtre reste claire et garde la sarcelle claire.
  assert.doesNotMatch(css, /data-icones/, 'le thème de la fenêtre suit seulement body.sombre');
  assert.doesNotMatch(css, /#007aff|#0a84ff|#0062cc|#5eb0ff/i, 'plus aucun bleu système');
});

test('le résumé additionne les capacités connues et refuse un total incomplet', () => {
  assert.deepEqual(capaciteVolumes([{ utilise: 0, libre: 30 }, { utilise: 20, libre: 10 }]),
    { utilise: 20, libre: 40 });
  assert.deepEqual(capaciteVolumes([{ utilise: 20, libre: null }, { utilise: 1, libre: 15 }]),
    { utilise: 21, libre: null });
  assert.deepEqual(capaciteVolumes([{ utilise: -1, libre: '20' }]), { utilise: null, libre: null });
  assert.deepEqual(capaciteVolumes([]), { utilise: null, libre: null });
});
