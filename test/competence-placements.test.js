import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { projectionPublique, valider } from '../server/disposition.js';
import { fabriquerWidget } from '../web/public/widgets.js';
import { varianteWidget } from '../web/public/widgets-variantes.js';

const lire = nom => JSON.parse(readFileSync(new URL('./exemples/' + nom + '.json', import.meta.url)));
const position = (id, w, h, col = 0, lig = 0) => ({ type: 'widget', id, col, lig, w, h });

test('chaque variante de référence reste disponible aux formats déjà enregistrables', () => {
  for (const [type, variante, appareil, tailles] of lire('competences/variantes')) {
    const courante = varianteWidget(type, variante);
    assert.ok(courante, type + ' : variante absente ' + variante);
    for (const [w, h] of tailles) {
      const valeur = { variante };
      if (appareil) valeur.appareil = appareil;
      if (variante === 'ville') valeur.fuseau = 'Europe/Paris';
      if (variante === 'mondiale') valeur.fuseaux = ['Europe/Paris', 'Asia/Tokyo', 'America/New_York'];
      if (type === 'meteo') Object.assign(valeur, { ville: 'Ville fictive', lat: 48, lon: 2 });
      const d = lire('catalogue');
      d.widgets.essai = { type, label: 'Essai', config: valeur };
      d.pages.push({ id: 'essai', prive: true, elements: [position('essai', w, h)] });
      const r = valider(d);
      assert.ok(r.ok, variante + ' ' + w + '×' + h + ' : ' + r.erreurs?.join(', '));
      const config = r.disposition.widgets.essai.config;
      if (type === 'horloge' && variante !== 'mondiale') {
        assert.equal(config.variante, undefined);
        assert.equal(config.style, variante === 'analogique-sombre' ? 'analogique' : variante);
        assert.equal(config.fuseau, valeur.fuseau);
      } else assert.equal(config.variante, variante);
      assert.deepEqual(r.disposition.pages.at(-1).elements, [position('essai', w, h)]);
    }
  }
});

test('la lecture d’anciens widgets garde leurs places et filtre la page privée', () => {
  const d = lire('catalogue');
  d.widgets = { ...d.widgets, ...lire('competences/anciens-widgets') };
  const places = Object.keys(lire('competences/anciens-widgets')).map((id, i) =>
    position(id, i === 4 ? 2 : 4, 2, i % 3 * 4, Math.floor(i / 3) * 2));
  d.pages.push({ id: 'ancienne', prive: true, elements: places });
  const r = valider(d, { lectureHistorique: true });
  assert.ok(r.ok, r.erreurs?.join(', '));
  assert.deepEqual(r.disposition.pages.at(-1).elements, places);
  const { service, telechargements, lectures, actualites, horloge } = r.disposition.widgets;
  assert.equal(service.type, 'prive-conteneur');
  assert.deepEqual(service.config, { conteneur: 'gluetun', service: 'gluetun' });
  assert.equal(actualites.type, 'actualites');
  assert.equal(horloge.config.style, 'numerique');
  assert.equal(telechargements.type, 'prive-telechargements');
  assert.equal(lectures.type, 'prive-lectures');
  assert.equal(fabriquerWidget(telechargements), null);
  assert.equal(fabriquerWidget(lectures), null);
  assert.ok(!projectionPublique(r.disposition).pages.some(p => p.id === 'ancienne'));
});
