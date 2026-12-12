import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { el } from '../web/public/dom.js';
import { titreWidget } from '../web/public/widgets-variantes.js';

const cas = [
  ['media-recents', 'Ajouts récents Plex', 'Plex - Ajouts récents'],
  ['media-livres', 'Ajouts récents Kavita', 'Kavita - Ajouts récents'],
  ['musique', 'Musique', 'Musique - Ajouts récents'],
  ['media-historique', 'Activité Plex', 'Plex - Activité'],
  ['lecture', 'Plex', 'Plex - Diffusion'],
  ['media-classement', 'Classement annuel', 'Plex - Classement annuel'],
  ['prive-stats-temperature-cpu', 'Température CPU', 'Orion - Température CPU'],
  ['prive-stats-memoire', 'RAM', 'Orion - Utilisation RAM'],
  ['prive-stats-temperatures', 'Disque température', 'Orion - Température des disques'],
  ['prive-stats-disques', 'Disque E/S', 'Orion - E/S des disques'],
  ['prive-appareil', 'Appareils', 'Freebox - Appareils', 'freebox-appareils'],
  ['prive-appareil', 'Débits', 'Freebox - Débits', 'freebox-debits'],
  ['prive-appareil', 'Électricité', 'Enedis - Électricité', 'enedis-resume'],
  ['prive-appareil', 'Électricité', 'Enedis - Puissance', 'enedis-courbe'],
  ['prive-appareil', 'Électricité', 'Enedis - Coût', 'enedis-cout'],
  ['prive-conteneurs-sante', 'Docker', 'Orion - Conteneurs'],
  ['sorties', 'Prochaines sorties', 'Plex - Prochaines sorties'],
  ['actualites', 'Actualités', 'Actualités - À la une'],
  ['prive-stats-reseau', 'LAN', 'Orion - Utilisation LAN'],
  ['prive-stats-cpu', 'Statistiques CPU', 'Orion - Utilisation CPU'],
  ['disques', 'Disques · Atlas', 'Atlas - État des disques'],
  ['disques', 'Disques · Synology', 'Synology - État des disques'],
];

test('les 22 titres et leurs infobulles gardent la disposition intacte', () => {
  for (const [type, label, attendu, variante] of cas) {
    const w = Object.freeze({ type, label, config: Object.freeze({ variante }) });
    assert.deepEqual(titreWidget(w, 'Orion'), { texte: attendu, title: attendu });
  }
  assert.equal(titreWidget({ type: 'prive-stats-cpu', label: 'CPU' }).texte, 'Serveur - Utilisation CPU');
  assert.equal(titreWidget({ type: 'prive-stats-memoire', label: 'RAM - Serveur Atlas' }).texte, 'Atlas - Utilisation RAM');
  assert.equal(titreWidget({ type: 'media-recents', label: 'Mes films' }).texte, 'Mes films');
});

test('le rendu des titres crée uniquement du texte, avec la même valeur au survol', t => {
  const precedent = globalThis.document;
  t.after(() => { globalThis.document = precedent; });
  globalThis.document = {
    createElement: tag => ({
      tag, attributs: {}, append(...enfants) { this.enfants = enfants; },
      setAttribute(nom, valeur) { this.attributs[nom] = valeur; },
    }),
  };
  for (const [type, label, attendu, variante] of cas) {
    const span = el('span', titreWidget({ type, label, config: { variante } }, 'Orion'));
    assert.equal(span.textContent, attendu);
    assert.equal(span.attributs.title, attendu);
    assert.deepEqual(span.enfants, []);
  }
  const personnalise = el('span', titreWidget({ type: 'actualites', label: '<b>Journal</b>' }));
  assert.equal(personnalise.textContent, '<b>Journal</b>');
  assert.deepEqual(personnalise.enfants, []);
});

test('la marge du titre ne réserve ni icône ni étiquette de machine', () => {
  const lire = f => readFileSync(new URL('../web/public/' + f, import.meta.url), 'utf8');
  assert.doesNotMatch(lire('style.css') + lire('widgets.js'), /stats-machine|icone-app-widget|poserIconeApp|--icone-app-|header h3 > \.ctr-icone/);
  assert.match(lire('style.css'), /\.carte:is\(\.prive-stats, \.sante-conteneurs[^{}]*h3 \{[^}]*justify-content: flex-start/);
});

test('les anciennes périodes ne se répètent pas et la réponse précise le nom générique', () => {
  assert.equal(titreWidget({ type: 'prive-stats-freebox', label: 'Débits Freebox · 24 h' }).texte, 'Freebox - Débits');
  assert.equal(titreWidget({ type: 'disques', label: 'Disques · Serveur' }, 'Orion').texte, 'Orion - État des disques');
  assert.equal(titreWidget({ type: 'prive-appareil', label: 'Électricité · Coût', config: { variante: 'enedis-cout' } }).texte, 'Enedis - Coût');
});

test('Enedis conserve le titre personnel et indique une seule fois la mesure', () => {
  const titre = (label, variante = 'enedis-cout') => titreWidget({ type: 'prive-appareil', label, config: { variante } }).texte;
  assert.equal(titre('Logement'), 'Logement · Coût');
  assert.equal(titre('Logement · Coût'), 'Logement · Coût');
  assert.equal(titre('Enedis - Coût'), 'Enedis - Coût');
  assert.equal(titre('Logement', 'enedis-resume'), 'Logement');
});
