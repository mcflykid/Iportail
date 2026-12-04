import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { actionsContextuelles } from '../web/public/menu-contextuel.js';
import { contraste } from '../outils/icones/famille.mjs';
import { appliquerAccessibilite } from '../web/public/accessibilite.js';

// Correctifs du 24 novembre 2026 (soir) : voir docs/RAPPORT-defauts-2026-11-24.md.
const lire = (fichier) => readFileSync(new URL('../web/' + fichier, import.meta.url), 'utf8');
const css = lire('public/style.css');
// Dernière règle correspondant à un sélecteur : les correctifs sont ajoutés en fin de feuille.
const regle = (selecteur) => {
  const trouvees = [...css.matchAll(new RegExp('(?:^|\\n)' + selecteur.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\{([^}]*)\\}', 'g'))];
  assert.ok(trouvees.length, 'règle introuvable : ' + selecteur);
  return trouvees.at(-1)[1];
};

test('petit écran : une bande de 66 px réserve la place des boutons du haut et le bas de page est dégagé', () => {
  const bloc = css.slice(css.lastIndexOf('@media (max-width: 700px) {\n  .page { padding-top'));
  const haut = Number(/\.page \{ padding-top: (\d+)px; padding-bottom: (\d+)px;/.exec(bloc)?.[1]);
  const bas = Number(/\.page \{ padding-top: \d+px; padding-bottom: (\d+)px;/.exec(bloc)?.[1]);
  // Les boutons (#ouvrir-recherche, #bouton-centre-controle, #cadenas) mesurent 44 px et commencent à 14 px du bord.
  assert.ok(haut >= 14 + 44 + 4, 'bande du haut trop étroite : ' + haut);
  assert.ok(bas >= 24, 'bas de page trop serré : ' + bas);
  assert.match(css, /#ouvrir-recherche \{ top: 14px; right: 26px; width: 44px; height: 44px;/);
});

test('« Prochaines sorties » : le badge Démonstration est dans l’en-tête en flex, plus en dessous du titre', () => {
  assert.match(regle('.carte.sorties > header'), /display: flex;/);
  assert.match(regle('.carte.sorties > header .media-demo'), /margin-inline-start: 0;/);
  assert.match(regle('.carte.sorties > header h3'), /min-width: 0;/);
});

test('l’entrée à l’écran est courte et sans fond noir', () => {
  const fond = /#fond \{[^}]*transition: opacity (\.\d+)s;/.exec(css);
  assert.ok(fond && Number(fond[1]) <= 0.3, 'fondu du fond trop long');
  const sombre = /body\.sombre \{ color-scheme: dark;[^}]*background: (#[0-9a-f]{3,6});/.exec(css)?.[1];
  assert.ok(sombre && sombre !== '#111', 'fond sombre avant chargement : ' + sombre);
});

test('menu contextuel : voile léger et entrées « Modifier l’écran d’accueil » et « Supprimer l’app »', () => {
  const voile = /#bouton-centre-controle, \.page-fleche, [^{]*\{\n  filter: brightness\(([.\d]+)\) blur\(([.\d]+)px\);/.exec(css);
  assert.ok(voile, 'règle du voile introuvable');
  assert.ok(Number(voile[1]) >= 0.8 && Number(voile[2]) <= 2, 'voile trop fort : ' + voile.slice(1, 3));
  const textes = (type, extra = {}) => actionsContextuelles({ session: true, type, changer() {}, ...extra }).map((a) => [a.texte, Boolean(a.danger)]);
  // Depuis le 25 novembre 2026 : les deux commandes sont rangées dans « Options › », comme sur iPadOS.
  assert.deepEqual(textes('app'), [['Options', false]]);
  const options = actionsContextuelles({ session: true, type: 'app', changer() {} })[0].enfants;
  assert.deepEqual(options.map((a) => [a.texte, Boolean(a.danger)]), [['Modifier l’écran d’accueil', false], ['Supprimer l’app', true]]);
  assert.deepEqual(textes('dossier').map(([t]) => t), ['Renommer', 'Modifier l’écran d’accueil', 'Supprimer le dossier']);
  assert.deepEqual(actionsContextuelles({ session: false, type: 'app' }), []);
});

test('Fichiers vide : message simple avec icône, sans nom de variable, titre non sélectionnable', () => {
  const js = lire('../modules/fichiers/portail/fichiers.js'), fichiersCss = lire('../modules/fichiers/portail/fichiers.css');
  assert.ok(!js.includes('FICHIERS_RACINE'), 'le nom de variable ne doit plus être affiché');
  assert.match(js, /texte: 'Aucun dossier à afficher'/);
  assert.match(js, /fi-vide fi-etat-vide' \}, dessin\(ICO\.dossier\)/);
  assert.match(fichiersCss, /\.fi-entete, \.fi-fil, \.fi-fil h1 \{ user-select: none;/);
});

test('la date du Calendrier reste contrastée sur tout le fond en clair et en sombre', () => {
  const clair = regle('.cal-date');
  const sombre = regle('body[data-icones="sombre"] .cal-date');
  const texte = /(?:^|\s)color: (#\w+);/.exec(clair)?.[1];
  assert.ok(texte);
  for (const style of [clair, sombre]) {
    const fond = /background: (#[\da-f]{6}) linear-gradient\((#[\da-f]{6}), (#[\da-f]{6})\);/i.exec(style);
    assert.ok(fond);
    for (const couleur of fond.slice(1)) {
      const premierPlan = texte === '#fff' ? '#ffffff' : texte;
      assert.ok(contraste(premierPlan, couleur) >= 4.5, couleur);
    }
  }
});

test('tremblement de ±1° décalé selon l’icône', () => {
  const editeur = lire('admin/editeur.css');
  assert.match(editeur, /@keyframes tremble \{ from \{ transform: rotate\(-1deg\); \} to \{ transform: rotate\(1deg\); \} \}/);
  const delais = [...editeur.matchAll(/nth-child\((5n(?: \+ \d)?)\) \{ animation-delay: (-[.\d]+s);/g)];
  assert.equal(delais.length, 5);
  assert.equal(new Set(delais.map((d) => d[2])).size, 5, 'cinq phases différentes');
  assert.match(editeur, /animation-direction: alternate-reverse;/);
});

test('« Contraste renforcé » suit prefers-contrast tant que le visiteur n’a rien choisi', (t) => {
  const medias = new Map(), classes = new Set();
  t.after(() => { delete globalThis.matchMedia; delete globalThis.document; });
  globalThis.matchMedia = (requete) => medias.get(requete) ?? medias.set(requete, {
    matches: false, addEventListener(_, changer) { this.changer = changer; },
  }).get(requete);
  globalThis.document = {
    body: { classList: { toggle(classe, actif) { if (actif) classes.add(classe); else classes.delete(classe); } } },
    documentElement: { style: { setProperty() {} } },
  };
  appliquerAccessibilite({});
  assert.ok(!classes.has('contraste'));
  medias.get('(prefers-contrast: more)').matches = true;
  medias.get('(prefers-contrast: more)').changer();
  assert.ok(classes.has('contraste'), 'le réglage du système active le contraste');
  appliquerAccessibilite({ choixVisiteur: { contraste: false } });
  assert.ok(!classes.has('contraste'), 'un choix explicite du visiteur prime');
});
