import test from 'node:test';
import assert from 'node:assert/strict';
import { rechercherHistorique } from '../portail/historique.js';

test('la recherche traverse les pages, ignore casse et accents et combine le filtre', async () => {
  const pages = [];
  const lignes = [
    { nom: 'Autre.gcode', etat: 'terminee' },
    { nom: 'Éléphant interrompu.gcode', etat: 'arretee' },
    { nom: 'Éléphant terminé.gcode', etat: 'terminee' },
  ];
  const lire = async page => {
    pages.push(page);
    return { etat: 'disponible', impressions: page === 1 ? lignes.slice(0, 1) : lignes.slice(1), suite: page === 1 };
  };
  assert.deepEqual(await rechercherHistorique({ texte: 'ELEPHANT', etat: 'arretee', plage: 100 }, lire), {
    etat: 'disponible', impressions: [lignes[1]], limiteAtteinte: false, couverturePartielle: false,
  });
  assert.deepEqual(pages, [1, 2]);
});

test('la plage choisie borne les lectures, même si le fournisseur indique une suite', async () => {
  const pages = [];
  const resultat = await rechercherHistorique({ texte: '', etat: 'inconnu', plage: 100 }, async page => {
    pages.push(page);
    return { etat: 'disponible', impressions: [{ nom: 'Inconnue.gcode', etat: null }], suite: true, couverture_partielle: page === 2 };
  });
  assert.deepEqual(pages, [1, 2, 3, 4, 5]);
  assert.equal(resultat.impressions.length, 5);
  assert.equal(resultat.limiteAtteinte, true);
  assert.equal(resultat.couverturePartielle, true);
});

test('un échec intermédiaire et une annulation ne livrent aucun résultat partiel', async () => {
  const options = { texte: 'cube', etat: '', plage: 100 };
  const pageUne = { etat: 'disponible', impressions: [{ nom: 'cube.gcode' }], suite: true };
  assert.deepEqual(await rechercherHistorique(options, async page =>
    page === 1 ? pageUne : { etat: 'echange_limite' }), { etat: 'echange_limite' });
  const controle = new AbortController();
  const pages = [];
  await assert.rejects(() => rechercherHistorique(options, async page => {
    pages.push(page);
    controle.abort();
    return pageUne;
  }, controle.signal), { name: 'AbortError' });
  assert.deepEqual(pages, [1]);
});
