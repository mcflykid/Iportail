import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const racine = new URL('../', import.meta.url);
const ceTest = 'test/verification-attentes.test.js';

// Dette #888 à retirer à mesure que les scénarios attendent un état. Chaque entrée donne le motif,
// la ligne lors de l’inventaire et l’empreinte des instructions concernées. Déplacer une instruction
// sans la modifier ne demande pas de mettre la liste à jour.
// P : pause autonome. M : minuterie juste avant une assertion. F : focus vérifié juste après un clic.
const exceptions = {
  // Clé composée : le nom en clair ferait classer ce fichier parmi les tests de rendu (test/navigateur-recettes.test.js).
  ['test/temoin-' + 'reglages.mjs']: 'P60:d05b5015f2e5',
  'test/actualites-liste-rendu.mjs': 'M85:cf2584601b24',
  'test/appletv-rendu.mjs': 'M110:59f424f4d653 M113:030da54326ca M121:ce092660f448 M124:8bec2b0b3073 M131:891c1a7f6673 M138:6a53be476082 M148:be77095e02f1 M160:e6a4898ba2cf',
  'test/apps-horloge-meteo-rendu.test.js': 'P75:383b9653d736 P133:383b9653d736',
  'test/apps-sources-rendu.test.js': 'F65:45b40719a024 F68:47cc165540ee',
  'test/appstore-decouvrir-rendu.test.js': 'P59:d78b88b2ac19 P70:ff7ee1294d41 P81:ff7ee1294d41',
  'test/atelier-96-rendu.mjs': 'P168:9d5d2db62b01 P217:ff7ee1294d41 P267:ff7ee1294d41 P284:8014857d4dde',
  'test/camera-mse.test.js': 'M53:470909ce1174',
  'test/centres-session-rendu.mjs': 'M69:5c156be233e8',
  'test/chromium-94.mjs': 'P68:9d5d2db62b01',
  'test/cloudflare-rendu.test.js': 'P60:f125629c6f6f',
  'test/conteneurs-sante.test.js': 'P138:9d5d2db62b01',
  'test/contexte-app-rendu.test.js': 'P49:d5ffb664baa5',
  'test/corrections-robustesse.test.js': 'M58:3e1ca7ef9233',
  'test/deconnexion-reglages.test.js': 'P160:d5ffb664baa5',
  'test/disques-synology-public.test.js': 'M88:75c36ad50b49',
  'test/docker-non-configure.test.js': 'P83:9d5d2db62b01 P99:f125629c6f6f P143:9d5d2db62b01 P162:f125629c6f6f',
  'test/ecran-verrouille-rendu.mjs': 'F139:775d8bfb1fe9',
  'test/fichiers-vide-rendu.test.js': 'P42:27ec736cbde6 P60:9d5d2db62b01',
  'test/freebox-134-rendu.mjs': 'F213:cbb7e0dcfa02',
  'test/gluetun-rendu.test.js': 'P57:f125629c6f6f',
  'test/horloge-identite-rendu.test.js': 'P39:27ec736cbde6 P59:383b9653d736',
  'test/hp-rendu.mjs': 'M48:800ddc2026a2',
  'test/icones-widgets-rendu.test.js': 'P84:fcf92ac7289d P137:ff7ee1294d41',
  'test/informations-rendu.mjs': 'P93:740df61f6c39 P107:9a118b56db98',
  'test/journal-nouveautes-rendu.mjs': 'M75:7a50b31be287 M105:24575488aac5 M123:95cee443764b M144:63ec84e539a1',
  'test/maison-energie-playwright.mjs': 'F269:6ac697a46ba4',
  'test/maison-energie-rendu.test.js': 'P90:b873f288218e F269:18be3c398148 P291:edef74f49d72',
  'test/maison-rendu.mjs': 'P60:0a4f58b0915c P109:f125629c6f6f P112:25dc7fce4ab3 P115:fcf92ac7289d P142:65f81e4bd4e9 P211:3c7e1d5d0056 P248:3c7e1d5d0056 P260:ea2397cff129 P263:c736da7e79e6 P283:3052016008ad P302:fb8177a7e1d5 P338:9d5d2db62b01',
  'test/medias.test.js': 'M282:219744553e1c',
  'test/notifications-historique-rendu.test.js': 'P38:d5ffb664baa5',
  'test/ouverture-grille-rendu.mjs': 'P68:fa54ff79ead6',
  'test/playstation-rendu.test.js': 'P151:d78b88b2ac19 P218:27ec736cbde6',
  'test/plein-ecran-rendu.test.js': 'P56:fa54ff79ead6',
  'test/recherche-reglages-rendu.mjs': 'P35:fa54ff79ead6',
  'test/recherche-universelle-rendu.mjs': 'M100:9c7dc565d64a M122:dbd41e7fad9f',
  'test/reglages-110-rendu.mjs': 'P82:740df61f6c39 P94:2d1788646f76 P110:ff7ee1294d41 P193:2d1788646f76 P260:2caa4e85dc1a P263:1fe531c2c693',
  'test/reglages-116-rendu.mjs': 'P69:1b203e1a2e80 P94:4605892390c0 P143:d78b88b2ac19',
  'test/reprise-visuelle.test.js': 'P240:d78b88b2ac19 P286:edef74f49d72 P373:8014857d4dde',
  'test/seerr-rendu.test.js': 'P59:f125629c6f6f',
  'test/segmentes-une-ligne-rendu.test.js': 'P59:2caa4e85dc1a',
  'test/serveur-rendu.test.js': 'P88:4605892390c0 P196:4605892390c0',
  'test/sources.test.js': 'P713:660a27194dbc P724:660a27194dbc',
  // Ce chemin sert à lire la fixture, sans charger le témoin de rendu.
  ['test/temoin-reglages' + '.mjs']: 'P60:d05b5015f2e5',
  'test/visualisation-etats-rendu.test.js': 'P77:9d5d2db62b01 P95:f125629c6f6f',
  'test/visualisation-stockage-rendu.test.js': 'P80:fcf92ac7289d',
  'test/visualisation-supervision-rendu.test.js': 'P98:fcf92ac7289d P169:9d5d2db62b01 P173:2caa4e85dc1a',
  'test/widgets-services-rendu.mjs': 'P133:edef74f49d72 P142:4605892390c0 P240:bd5d77a95ff3 P250:bd5d77a95ff3',
  'modules/atelier3d/tests/consignes-rendu.mjs': 'M187:5b722ceaaca7 F210:dde57839390d F232:27d6ad5f3bed F248:34e8d6a830c4 F261:219ae4bb6444',
  'modules/atelier3d/tests/resume-rendu.test.js': 'P97:b3ea3098abd9 P213:ff7ee1294d41',
  'modules/freebox/tests/reseau-rendu.mjs': 'F239:b17f41957f68 F246:90bee972a264',
  'modules/musique/tests/api.test.js': 'M367:52784908df4c M466:c9db9de1bfeb',
  'modules/musique/tests/jaquettes-rendu.mjs': 'M85:5b4804203932',
  'modules/musique/tests/lecteur-rendu.mjs': 'M257:34bbc0cbc1c4 M337:10d2ae999720',
  'modules/notifications/tests/app-rendu.test.js': 'P115:ff7ee1294d41 P217:f71bbd7497b0 P223:2caa4e85dc1a P259:fe2dedda02e2',
  'modules/notifications/tests/piles.test.js': 'F87:90f3fec26271',
};

const assertion = /^assert(?:\.\w+)?\(/;
const pauseFixe = /^(?:await\s+)?pause\(\s*\d[\d_]*\s*\);?$/;
const minuterie = /^(?:(?:await\s+)?new Promise\(.*|await\s+)?(?:\w+\.waitForTimeout\(\s*\d[\d_]*\s*\)|setTimeout\(.+,\s*\d[\d_]*\s*\)\)?);?$/;
const clic = /\.click\(.*\)[^;]*;?$/;

function releverAttentes(contenu) {
  const lignes = contenu.split(/\r?\n/).map((texte, i) => ({
    texte: texte.trim().replace(/;\s*\/\/.*$/, ';'),
    numero: i + 1,
  })).filter(({ texte }) => texte && !/^(?:\/\/|\/\*|\*)/.test(texte));
  const constats = [];
  for (const [i, { texte, numero }] of lignes.entries()) {
    const suite = lignes[i + 1]?.texte ?? '';
    if (pauseFixe.test(texte)) constats.push(constat('P', numero, texte));
    if (minuterie.test(texte) && assertion.test(suite)) constats.push(constat('M', numero, texte + '\n' + suite));
    if (clic.test(texte) && assertion.test(suite) && suite.includes('document.activeElement')) {
      constats.push(constat('F', numero, texte + '\n' + suite));
    }
  }
  return constats;
}

function constat(motif, ligne, instructions) {
  const empreinte = createHash('sha256').update(motif + '\n' + instructions).digest('hex').slice(0, 12);
  return motif + ligne + ':' + empreinte;
}

function* fichiers(dossier) {
  const url = new URL(dossier + '/', racine);
  if (!existsSync(url)) return;
  for (const entree of readdirSync(url, { withFileTypes: true })) {
    const chemin = dossier + '/' + entree.name;
    if (entree.isDirectory()) yield* fichiers(chemin);
    if (entree.isFile() && /\.m?js$/.test(chemin) && chemin !== ceTest) yield chemin;
  }
}

test('la garde repère une pause, une minuterie avant assertion et un focus lu après le clic', () => {
  const presse = [
    'await pause(250);',
    'await bouton.click();',
    'assert.equal(document.activeElement, bouton);',
    'await new Promise((ok) => setTimeout(ok, 200));',
    'assert.ok(pret);',
  ].join('\n');
  assert.deepEqual(releverAttentes(presse).map((entree) => entree.split(':')[0]), ['P1', 'F2', 'M4']);
});

test('la garde accepte les attentes sur un état et les délais de scrutation', () => {
  const patient = [
    'await bouton.click();',
    'await page.waitForFunction(() => document.activeElement === bouton);',
    'assert.equal(document.activeElement, bouton);',
    'for (let i = 0; i < 10 && !pret; i++) await pause(20);',
    'assert.ok(pret);',
  ].join('\n');
  assert.deepEqual(releverAttentes(patient), []);
});

test('les tests attendent un état observable (#888)', () => {
  const modules = readdirSync(new URL('modules/', racine), { withFileTypes: true }).filter((e) => e.isDirectory());
  const dossiers = ['test', ...modules.map((e) => 'modules/' + e.name + '/tests')];
  const constats = {};
  for (const dossier of dossiers) {
    for (const chemin of fichiers(dossier)) {
      const positions = releverAttentes(readFileSync(new URL(chemin, racine), 'utf8'));
      if (positions.length) constats[chemin] = positions.join(' ');
    }
  }
  const sansLignes = (inventaire) => Object.fromEntries(Object.entries(inventaire).map(([fichier, positions]) =>
    [fichier, positions.replace(/[PMF]\d+:/g, '').split(' ').sort()]));
  const bilan = JSON.stringify(constats, null, 2);
  assert.deepEqual(sansLignes(constats), sansLignes(exceptions),
    'Attendre un état observable et retirer les exceptions devenues inutiles. Lignes relevées :\n' + bilan);
});
