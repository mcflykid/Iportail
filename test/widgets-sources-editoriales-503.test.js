import assert from 'node:assert/strict';
import test from 'node:test';
import { minimumSource } from '../web/public/cadences-sources.js';
import { creerOrdonnanceur } from '../web/public/rafraichissement.js';
import { creerReponsesWidgetsEditoriaux } from './exemples/widgets-sources-editoriales.mjs';

const chemins = [
  '/api/actualites',
  '/admin/api/prive/actualites',
  '/admin/api/prive/medias/livres',
  '/admin/api/prive/medias/recents',
  '/admin/api/prive/widget/classement',
];

function scenario(chemin, aChaud) {
  let temps = 0, panne = !aChaud, appels = 0, reveil;
  const url = new URL(chemin, 'https://portail.example');
  const ordonnanceur = creerOrdonnanceur({ maintenant: () => temps, reveiller: (delai) => { reveil = delai; } });
  async function charger() {
    appels++;
    const reponse = creerReponsesWidgetsEditoriaux({ maintenant: Date.UTC(2026, 11, 4), panne })(url);
    if (reponse.status === 503) throw new Error('HTTP 503');
    return reponse.json;
  }
  function abonner() {
    const resultats = [];
    const abonnement = ordonnanceur.abonner(chemin, charger, (lecture) =>
      lecture.then(() => resultats.push('données'), (erreur) => resultats.push(erreur.message)));
    abonnement.visible(true);
    return { resultats, ...abonnement };
  }
  return {
    ordonnanceur, abonner, charger, appels: () => appels, reveil: () => reveil,
    avancer(ms) { temps += ms; },
    retablir() { panne = false; },
    declencherPanne() { panne = true; temps += minimumSource(chemin); },
  };
}

for (const chemin of chemins) {
  for (const aChaud of [false, true]) {
    const etat = aChaud ? 'avec un relevé précédent' : 'à froid';
    test(`${chemin} · le 503 terminal atteint les abonnés présents ${etat}`, async () => {
      const banc = scenario(chemin, aChaud);
      const premier = banc.abonner();
      const second = banc.abonner();
      await banc.ordonnanceur.verifier();
      if (aChaud) {
        banc.declencherPanne();
        await banc.ordonnanceur.verifier();
      }
      const attendu = aChaud ? ['données', 'HTTP 503'] : ['HTTP 503'];
      assert.deepEqual(premier.resultats, attendu);
      assert.deepEqual(second.resultats, attendu);
      await assert.rejects(banc.ordonnanceur.lire(chemin, banc.charger), /HTTP 503/);
      assert.equal(banc.appels(), attendu.length, 'la lecture ponctuelle partage le résultat de la requête');
    });
  }

  test(`${chemin} · un nouvel abonné reçoit le 503 mémorisé sans relancer HTTP`,
    async () => {
      const banc = scenario(chemin, false);
      const premier = banc.abonner();
      await banc.ordonnanceur.verifier();
      assert.deepEqual(premier.resultats, ['HTTP 503']);
      premier.arreter();
      const formatSuivant = banc.abonner();
      const reveil = banc.reveil();
      await banc.ordonnanceur.verifier();
      assert.equal(banc.appels(), 1, 'le délai de recul reste intact');
      assert.deepEqual(formatSuivant.resultats, ['HTTP 503']);
      assert.equal(reveil, 0, 'le minuteur livre le cache dès l’abonnement');

      formatSuivant.visible(false);
      formatSuivant.visible(true);
      banc.ordonnanceur.ongletVisible(false);
      banc.ordonnanceur.ongletVisible(true);
      const base = Math.max(5_000, minimumSource(chemin));
      const recul = Math.max(base, Math.min(900_000, 2 * base));
      assert.equal(banc.reveil(), recul, 'le même rejet ne programme pas de nouveau réveil immédiat');

      banc.retablir();
      banc.avancer(recul - 1);
      await banc.ordonnanceur.verifier();
      assert.equal(banc.appels(), 1);
      assert.deepEqual(formatSuivant.resultats, ['HTTP 503']);
      banc.avancer(1);
      await banc.ordonnanceur.verifier();
      assert.equal(banc.appels(), 2);
      assert.deepEqual(formatSuivant.resultats, ['HTTP 503', 'données']);
    });
}
