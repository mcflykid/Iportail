import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { installerHorloge, monter, ouvrirApp, saisir } from './dom-horloge.mjs';

const CLE_VILLES = 'iportail-horloge-villes';
const nomme = (racine, classe, nom) => {
  const element = racine.querySelectorAll(classe).find((n) => (n.getAttribute('aria-label') ?? n.textContent) === nom);
  assert.ok(element, nom);
  return element;
};
const bouton = (racine, nom) => nomme(racine, 'button', nom);
const onglet = (racine, nom) => nomme(racine, '[role="tab"]', nom);
const panneau = (racine) => racine.querySelector('[role="tabpanel"]');
const soumettre = (formulaire) => formulaire.dispatchEvent(new Event('submit', { cancelable: true }));

test('les quatre onglets conservent le clavier et des actions contextuelles', (t) => {
  const { document } = installerHorloge(t);
  const dialogue = ouvrirApp();
  const onglets = dialogue.querySelectorAll('[role="tab"]');
  assert.deepEqual(onglets.map((o) => o.textContent), ['Horloges', 'Alarmes', 'Chronomètre', 'Minuteurs']);
  const segment = dialogue.querySelector('[role="tablist"]');
  // Le DOM simulé fournit la cible de l’évènement délégué.
  const touche = (key, cible) => {
    const evenement = Object.assign(new Event('keydown', { cancelable: true }), { key });
    Object.defineProperty(evenement, 'target', { value: cible });
    segment.dispatchEvent(evenement);
    return evenement.defaultPrevented;
  };
  assert.equal(touche('ArrowRight', onglets[0]), true);
  assert.equal(document.activeElement, onglets[1]);
  assert.equal(onglets[1].getAttribute('aria-selected'), 'true');
  assert.equal(panneau(dialogue).getAttribute('aria-labelledby'), onglets[1].id);
  assert.ok(bouton(dialogue, 'Ajouter une ville').hidden);
  assert.ok(!bouton(dialogue, 'Ajouter une alarme').hidden);
  assert.equal(touche('End', onglets[1]), true);
  assert.deepEqual(onglets.map((o) => o.tabIndex), [-1, -1, -1, 0]);
  assert.equal(touche('Home', onglets[3]), true);
  assert.equal(document.activeElement, onglets[0]);
  dialogue.close();
});

test('les villes se réordonnent entre pages, gardent la référence et annoncent la limite', (t) => {
  const { document, memoire } = installerHorloge(t);
  const villes = ['Asia/Tokyo', 'Europe/Rome', 'Europe/Oslo', 'Africa/Cairo', 'America/Toronto', 'Asia/Seoul',
    'Europe/Lisbon', 'Europe/Madrid', 'Asia/Singapore', 'Europe/Paris', 'America/Lima'];
  memoire.set(CLE_VILLES, JSON.stringify(villes));
  const dialogue = ouvrirApp();
  const affichees = (d) => d.querySelectorAll('[data-fuseau]').map((n) => n.dataset.fuseau);
  assert.deepEqual(affichees(dialogue), ['Europe/Paris', ...villes.slice(0, 8)]);
  assert.ok(bouton(dialogue, 'Ajouter une ville').disabled);
  assert.match(panneau(dialogue).textContent, /Limite de 11 villes atteinte/);
  bouton(dialogue, 'Modifier les villes').clic();
  bouton(dialogue, 'Descendre Madrid').clic();
  assert.deepEqual(affichees(dialogue), ['Europe/Paris', 'Europe/Madrid', 'America/Lima']);
  assert.equal(document.activeElement, bouton(dialogue, 'Descendre Madrid'));
  bouton(dialogue, 'Monter Madrid').clic();
  assert.deepEqual(affichees(dialogue), ['Europe/Paris', ...villes.slice(0, 8)]);
  bouton(dialogue, 'Descendre Tokyo').clic();
  dialogue.close();
  const rouvert = ouvrirApp();
  assert.deepEqual(affichees(rouvert).slice(0, 3), ['Europe/Paris', 'Europe/Rome', 'Asia/Tokyo']);
  rouvert.close();
});

test('la recherche vide est annoncée et l’ajout au plafond restitue un focus utilisable', (t) => {
  const { document, memoire } = installerHorloge(t);
  memoire.set(CLE_VILLES, JSON.stringify(['Asia/Tokyo', 'Europe/Rome', 'Europe/Oslo', 'Africa/Cairo', 'Asia/Seoul',
    'Europe/Lisbon', 'Europe/Madrid', 'Asia/Singapore', 'Europe/Paris', 'America/Lima']));
  const dialogue = ouvrirApp();
  bouton(dialogue, 'Ajouter une ville').clic();
  const feuille = dialogue.querySelector('.horloge-feuille');
  const recherche = feuille.querySelector('input');
  saisir(recherche, 'Ville fictive introuvable');
  assert.match(feuille.querySelector('[role="status"]').textContent, /Aucune ville/);
  assert.equal(feuille.querySelectorAll('.horloge-resultat').length, 0);
  saisir(recherche, 'Toronto');
  bouton(feuille, 'Toronto').clic();
  assert.equal(document.activeElement, bouton(dialogue, 'Modifier les villes'));
  assert.ok(bouton(dialogue, 'Ajouter une ville').disabled);
  assert.ok(dialogue.querySelector('[data-fuseau="America/Toronto"]'), 'la page de la nouvelle ville est affichée');
  dialogue.close();
});

test('le chronomètre rend les en-têtes et les tours absolus après troncature', (t) => {
  installerHorloge(t);
  const dialogue = ouvrirApp();
  onglet(dialogue, 'Chronomètre').clic();
  bouton(dialogue, 'Démarrer').clic();
  for (let i = 1; i <= 102; i++) {
    t.mock.timers.tick(i * 10);
    bouton(dialogue, 'Tour').clic();
  }
  assert.deepEqual(dialogue.querySelectorAll('th').slice(0, 3).map((n) => n.textContent), ['Tour', 'Temps au tour', 'Total']);
  const lignes = dialogue.querySelector('tbody').children;
  assert.equal(lignes.length, 99);
  assert.deepEqual(lignes[0].children.map((n) => n.textContent), ['102', '00:01,02', '00:52,53']);
  assert.equal(lignes.at(-1).children[0].textContent, '4');
  bouton(dialogue, 'Arrêter').clic();
  bouton(dialogue, 'Effacer').clic();
  assert.equal(dialogue.querySelector('tbody').children.length, 0);
  dialogue.close();
});

test('le minuteur valide les champs et annonce une seule fin même si l’audio échoue', async (t) => {
  installerHorloge(t);
  const dialogue = ouvrirApp();
  onglet(dialogue, 'Minuteurs').clic();
  const champs = dialogue.querySelectorAll('input');
  assert.deepEqual(champs.map((n) => n.getAttribute('max')), ['99', '59', '59']);
  assert.deepEqual(dialogue.querySelectorAll('label').map((n) => n.children[0].textContent), ['Heures', 'Minutes', 'Secondes']);
  for (const champ of champs) saisir(champ, '0');
  assert.ok(bouton(dialogue, 'Démarrer').disabled);
  saisir(champs[2], '60');
  assert.ok(bouton(dialogue, 'Démarrer').disabled);
  saisir(champs[2], '5');
  soumettre(dialogue.querySelector('form'));
  t.mock.timers.tick(1000);
  bouton(dialogue, 'Pause').clic();
  t.mock.timers.tick(8000);
  assert.equal(dialogue.querySelector('[role="timer"]').textContent, '00:04');
  bouton(dialogue, 'Reprendre').clic();
  t.mock.timers.tick(4050);
  await setImmediate();
  assert.equal(dialogue.querySelector('[role="status"]').textContent, 'Minuteur terminé.');
  t.mock.timers.tick(2000);
  assert.equal(dialogue.querySelector('[role="status"]').textContent, 'Minuteur terminé.');
  bouton(dialogue, 'Nouveau décompte').clic();
  bouton(dialogue, '3 min').clic();
  assert.equal(champs[1].value, '3');
  soumettre(dialogue.querySelector('form'));
  bouton(dialogue, 'Annuler').clic();
  assert.equal(champs[1].value, '3');
  dialogue.close();
});

test('une échéance passée pendant la suspension reste affichée si Annuler est actionné au retour', (t) => {
  installerHorloge(t);
  const dialogue = ouvrirApp();
  onglet(dialogue, 'Minuteurs').clic();
  const champs = dialogue.querySelectorAll('input');
  saisir(champs[1], '0');
  saisir(champs[2], '1');
  soumettre(dialogue.querySelector('form'));
  t.mock.timers.setTime(Date.now() + 1001);
  bouton(dialogue, 'Annuler').clic();
  assert.equal(dialogue.querySelector('[role="status"]').textContent, 'Minuteur terminé.');
  bouton(dialogue, 'Nouveau décompte').clic();
  dialogue.close();
});

test('une alarme locale se crée, se déclenche sans audio, se modifie et se supprime', async (t) => {
  const debut = new Date(2026, 11, 1, 10, 7, 59, 0);
  const { document } = installerHorloge(t, debut);
  const dialogue = ouvrirApp();
  onglet(dialogue, 'Alarmes').clic();
  assert.match(panneau(dialogue).textContent, /Aucune alarme/);
  assert.match(panneau(dialogue).textContent, /page ouverte/);
  bouton(dialogue, 'Ajouter une alarme').clic();
  const champ = dialogue.querySelector('input[type="time"]');
  assert.equal(document.activeElement, champ);
  saisir(champ, '10:08');
  soumettre(dialogue.querySelector('form'));
  await setImmediate();
  assert.match(panneau(dialogue).textContent, /Prochaine occurrence/);
  assert.equal(dialogue.querySelector('[role="switch"]').checked, true);
  onglet(dialogue, 'Horloges').clic();
  t.mock.timers.tick(1050);
  await setImmediate();
  assert.match(dialogue.querySelector('#horloge-alertes').textContent, /Alarme déclenchée à 10:08/);
  assert.equal(onglet(dialogue, 'Alarmes').getAttribute('aria-describedby'), 'horloge-alertes');
  onglet(dialogue, 'Alarmes').clic();
  assert.match(panneau(dialogue).textContent, /Alarme déclenchée/);
  assert.equal(dialogue.querySelector('[role="switch"]').checked, false);
  bouton(dialogue, 'Arrêter l’alarme de 10:08').clic();
  await setImmediate();
  assert.equal(dialogue.querySelector('#horloge-alertes').textContent, '');
  assert.doesNotMatch(panneau(dialogue).textContent, /Alarme déclenchée/);
  bouton(dialogue, 'Modifier l’alarme de 10:08').clic();
  saisir(dialogue.querySelector('input[type="time"]'), '11:30');
  dialogue.querySelectorAll('input[type="checkbox"]').find((n) => n.value === '1').checked = true;
  soumettre(dialogue.querySelector('form'));
  await setImmediate();
  assert.match(panneau(dialogue).textContent, /11:30.*lundi/is);
  const interrupteur = dialogue.querySelector('[role="switch"]');
  interrupteur.checked = true;
  interrupteur.dispatchEvent(new Event('change'));
  await setImmediate();
  assert.match(panneau(dialogue).textContent, /Prochaine occurrence/);
  bouton(dialogue, 'Supprimer l’alarme de 11:30').clic();
  await setImmediate();
  assert.match(panneau(dialogue).textContent, /Aucune alarme/);
  dialogue.close();
});

test('le cadran se choisit par ville et reste choisi après réouverture', (t) => {
  installerHorloge(t);
  const dialogue = ouvrirApp();
  bouton(dialogue, 'Modifier les villes').dispatchEvent(new Event('click'));
  const tokyo = dialogue.querySelector('[data-fuseau="Asia/Tokyo"]');
  const choix = tokyo.querySelector('select');
  assert.ok(choix);
  choix.value = 'numerique';
  choix.dispatchEvent(new Event('change'));
  assert.ok(tokyo.querySelector('.horloge-cadran').classList.contains('cadran-masque'));
  dialogue.close();
  const seconde = ouvrirApp();
  assert.ok(seconde.querySelector('[data-fuseau="Asia/Tokyo"]').querySelector('.horloge-cadran').classList.contains('cadran-masque'));
  assert.ok(seconde.querySelector('[data-fuseau="America/New_York"]').querySelector('.horloge-cadran'));
  seconde.close();
});

test('le grand widget mondial montre quatre cadrans et le moyen garde la liste', (t) => {
  const { document } = installerHorloge(t);
  const config = { variante: 'mondiale', fuseaux: ['Asia/Tokyo', 'America/New_York', 'Australia/Sydney', 'Africa/Cairo'] };
  for (const [h, nombre] of [[4, 4], [2, 0]]) {
    const cadre = document.createElement('div');
    monter(cadre, { config }, { w: 4, h, apercu: true });
    assert.equal(cadre.querySelectorAll('.horloge-cadran').length, nombre);
    assert.equal(cadre.querySelectorAll('time').length, 4);
  }
});

test('la carte montre les villes choisies et déplace la nuit avec l’heure UTC', async (t) => {
  const { memoire } = installerHorloge(t, new Date('2026-03-20T12:00:00Z'));
  memoire.set(CLE_VILLES, JSON.stringify(['Asia/Tokyo']));
  const dialogue = ouvrirApp();
  bouton(dialogue, 'Carte jour et nuit').dispatchEvent(new Event('click'));
  await setImmediate();
  const carte = dialogue.querySelector('.horloge-carte');
  assert.ok(carte.open);
  assert.match(carte.textContent, /Tokyo/);
  assert.match(carte.textContent, /Paris/);
  const nuit = carte.querySelector('.horloge-carte-nuit');
  const midi = nuit.getAttribute('d');
  const centreNuit = (trace) => {
    const points = trace.slice(1, -1).split('L').map(p => p.split(' ').map(Number));
    const equateur = points.filter(([, y]) => y === 90);
    assert.equal(equateur.length, 2);
    return (equateur[0][0] + equateur[1][0]) / 2;
  };
  // À midi UTC, la nuit à l’équateur est centrée près de l’antiméridien.
  const centreMidi = centreNuit(midi);
  assert.ok(Math.min(centreMidi, 360 - centreMidi) < 5);
  t.mock.timers.setTime(Date.parse('2026-03-21T00:00:00Z'));
  t.mock.timers.tick(60_000);
  assert.ok(Math.abs(centreNuit(nuit.getAttribute('d')) - 180) < 5);
  carte.close();
  assert.equal(document.activeElement, bouton(dialogue, 'Carte jour et nuit'));
  dialogue.close();
});
