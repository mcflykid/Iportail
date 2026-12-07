import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { prechaufferWidgets } from '../server/prechauffage-widgets.js';
import { cacheSource } from '../server/sources/commun.js';
import { minimumSource } from '../web/public/cadences-sources.js';
import { creerOrdonnanceur } from '../web/public/rafraichissement.js';

// Les délais sont fictifs. L’horloge avance jusqu’à la prochaine réponse amont,
// après avoir laissé les promesses du cache et de l’ordonnanceur se résoudre.
const profils = [
  ['PlayStation', 'service/playstation', 800],
  ['Xbox', 'service/xbox', 600],
  ['HP', 'service/imprimante', 900],
  ['Apple TV', 'service/appletv', 350],
  ['Caméra', 'camera/fictive', 250, 900],
  ['Lumières', 'lumieres', 180],
];

for (const prechauffage of [false, true]) {
  test('latence des six widgets sur deux pages, préchauffage ' + (prechauffage ? 'activé' : 'désactivé'), async (t) => {
    let temps = 0;
    let reveil;
    const amont = new Map();
    const ordonnanceur = creerOrdonnanceur({
      maintenant: () => temps,
      reveiller: (delai) => { reveil = delai; },
    });
    const widgets = profils.map(([nom, route, delai, dureeCamera]) => {
      const chemin = '/admin/api/prive/' + route;
      const duree = dureeCamera ?? minimumSource(chemin);
      const appels = [];
      const requetes = [];
      const donnees = [];
      const lire = cacheSource(() => {
        const numero = appels.push(temps);
        return new Promise((resoudre) => {
          assert.equal(amont.has(nom), false, 'une seule collecte en vol pour ' + nom);
          amont.set(nom, { fin: temps + delai, livrer: () => resoudre({ numero }) });
        });
      }, null, { duree, enFond: dureeCamera === undefined, horloge: () => temps });
      const abonne = ordonnanceur.abonner(chemin, () => {
        requetes.push(temps);
        return lire();
      }, async (lecture) => {
        const { numero } = await lecture;
        donnees.push({ temps, numero });
      });
      return { nom, delai, appels, requetes, donnees, lire, abonne };
    });
    const [ps, xbox, hp, tv, camera, lumieres] = widgets;

    async function terminerCollectes() {
      await setImmediate();
      while (amont.size) {
        temps = Math.min(...Array.from(amont.values(), ({ fin }) => fin));
        for (const [nom, { fin, livrer }] of amont) {
          if (fin !== temps) continue;
          amont.delete(nom);
          livrer();
        }
        await setImmediate();
      }
    }

    async function mesurer(etape, visibles, attendus, attente = 0) {
      const debut = temps;
      const compteurs = visibles.map(({ appels, requetes }) => [appels.length, requetes.length]);
      for (const widget of widgets) widget.abonne.visible(visibles.includes(widget));
      const planification = reveil;
      assert.equal(planification, attente);
      temps += Math.max(0, planification);
      const passage = ordonnanceur.verifier();
      await terminerCollectes();
      await passage;
      const releves = visibles.map((widget, i) => {
        const [collectesAvant, requetesAvant] = compteurs[i];
        const requete = widget.requetes[requetesAvant];
        const donnee = widget.donnees.at(-1);
        assert.equal(donnee.temps >= debut, true);
        return {
          widget: widget.nom,
          planificationMs: requete === undefined ? null : requete - debut,
          attenteReponseMs: requete === undefined ? null : donnee.temps - requete,
          donneeMs: donnee.temps - debut,
          generation: donnee.numero,
          requetes: widget.requetes.length - requetesAvant,
          collectes: widget.appels.length - collectesAvant,
        };
      });
      assert.deepEqual(releves.map(({ donneeMs, generation, requetes, collectes }) =>
        [donneeMs, generation, requetes, collectes]), attendus);
      t.diagnostic(JSON.stringify({ etape, reveilMs: planification, releves }));
    }

    if (prechauffage) {
      const privee = {
        widgets: { hp: { type: 'prive-appareil', config: { appareil: 'imprimante' } } },
        pages: [{ prive: true, elements: [{ type: 'widget', id: 'hp', h: 2 }] }],
      };
      const passe = prechaufferWidgets({ privee, privees: { cacheWidget(famille, source) {
        assert.deepEqual([famille, source], ['service', 'imprimante']);
        return hp.lire;
      } } });
      await terminerCollectes();
      await passe;
      assert.deepEqual(hp.appels, [0]);
    }

    await mesurer('ouverture', [ps, hp, lumieres], [
      [ps.delai, 1, 1, 1], prechauffage ? [0, 1, 1, 0] : [hp.delai, 1, 1, 1], [lumieres.delai, 1, 1, 1],
    ]);
    await mesurer('navigation vers une page froide', [xbox, tv, camera], [
      [xbox.delai, 1, 1, 1], [tv.delai, 1, 1, 1], [camera.delai, 1, 1, 1],
    ]);
    await mesurer('retour immédiat', [ps, hp, lumieres], [
      [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0],
    ]);
    // À chaque requête, le cycle client repart, y compris si le serveur sert le cache expiré.
    const avantRenouvellement = lumieres.donnees[0].temps + 5_000 - temps;
    await mesurer('renouvellement en arrière-plan', [lumieres], [[avantRenouvellement, 1, 1, 1]], avantRenouvellement);
    const avantLecture = 5_000 - lumieres.delai;
    await mesurer('cycle suivant', [lumieres], [[avantLecture, 2, 1, 0]], avantLecture);
    assert.deepEqual(lumieres.requetes.slice(1).map((date, i) => date - lumieres.requetes[i]), [5_180, 5_000]);
    assert.deepEqual(widgets.map(({ appels }) => appels.length), [1, 1, 1, 1, 1, 2]);
  });
}
