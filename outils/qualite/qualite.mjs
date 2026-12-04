import path from 'node:path';
import { Linter } from 'eslint';

const SEUIL_COMPLEXITE = 12;
const PROFONDEUR_MAXIMALE = 4;

function cheminRelatif(racine, fichier) {
  return path.relative(racine, fichier).split(path.sep).join('/');
}

function perimetreModule(chemin) {
  const match = /^(modules|distribution)\/([^/]+)\//.exec(chemin);
  return match ? { collection: match[1], id: match[2] } : null;
}

function cheminCible(racine, fichier, specifier) {
  if (specifier.startsWith('/app/')) return specifier.slice('/app/'.length);
  if (/^\/(?:modules|distribution|server)\//.test(specifier)) return specifier.slice(1);
  if (!specifier.startsWith('.')) return null;
  const absolu = path.resolve(racine, path.dirname(fichier), specifier);
  return cheminRelatif(racine, absolu);
}

function estFichierNavigateur(chemin) {
  return /^web\/(public|admin)\//.test(chemin)
    || /^(modules|distribution)\/[^/]+\/portail\//.test(chemin);
}

function estCibleServeur(chemin) {
  return /^server\//.test(chemin)
    || /^(modules|distribution)\/[^/]+\/serveur\//.test(chemin)
    || /^(modules|distribution)\/[^/]+\/module\.mjs$/.test(chemin);
}

function ruleFrontieres(racine) {
  function verifier(context, node, source) {
    if (!source || typeof source.value !== 'string') return;
    const fichier = cheminRelatif(racine, context.filename);
    const cible = cheminCible(racine, context.filename, source.value);
    if (!cible) return;

    if (estFichierNavigateur(fichier) && estCibleServeur(cible)) {
      context.report({
        node,
        messageId: 'navigateurVersServeur',
        data: { source: source.value },
      });
    }

    const moduleSource = perimetreModule(fichier);
    const moduleCible = perimetreModule(cible);
    if (moduleSource && moduleCible && moduleSource.id !== moduleCible.id) {
      context.report({
        node,
        messageId: 'interModule',
        data: { source: moduleSource.id, cible: moduleCible.id },
      });
    }
  }

  return {
    meta: {
      type: 'problem',
      schema: [],
      messages: {
        navigateurVersServeur: 'Un fichier navigateur ne peut pas importer le code serveur « {{source}} ».',
        interModule: 'Le module « {{source}} » ne peut pas importer directement le module « {{cible}} ».',
      },
    },
    create(context) {
      return {
        ImportDeclaration(node) { verifier(context, node, node.source); },
        ExportNamedDeclaration(node) { verifier(context, node, node.source); },
        ExportAllDeclaration(node) { verifier(context, node, node.source); },
        ImportExpression(node) { verifier(context, node, node.source); },
        CallExpression(node) {
          if (node.callee.type === 'Identifier' && node.callee.name === 'require' && node.arguments.length === 1) {
            verifier(context, node, node.arguments[0]);
          }
        },
      };
    },
  };
}

export function analyserSource(source, { racine, fichier }) {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify(source, {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
    },
    plugins: {
      iportail: {
        rules: {
          frontieres: ruleFrontieres(racine),
        },
      },
    },
    rules: {
      complexity: ['error', { max: SEUIL_COMPLEXITE }],
      'max-depth': ['error', PROFONDEUR_MAXIMALE],
      'no-unreachable': 'error',
      'iportail/frontieres': 'error',
    },
  }, { filename: path.resolve(racine, fichier) });
}

function groupeDiagnostic(diagnostic) {
  if (diagnostic.ruleId === 'complexity') {
    const mesure = /complexity of (\d+)/.exec(diagnostic.message);
    if (mesure) {
      return { cle: 'complexity\u0000' + diagnostic.message.replace(/complexity of \d+/, 'complexity of #'), mesure: Number(mesure[1]) };
    }
  }
  if (diagnostic.ruleId === 'max-depth') {
    const mesure = /nested too deeply \((\d+)\)/.exec(diagnostic.message);
    if (mesure) {
      return { cle: 'max-depth\u0000' + diagnostic.message.replace(/nested too deeply \(\d+\)/, 'nested too deeply (#)'), mesure: Number(mesure[1]) };
    }
  }
  return { cle: [diagnostic.ruleId, diagnostic.messageId, diagnostic.message].join('\u0000') };
}

function indexerDette(dette) {
  const mesures = new Map();
  const compte = new Map();
  for (const diagnostic of dette) {
    const groupe = groupeDiagnostic(diagnostic);
    if (groupe.mesure === undefined) {
      compte.set(groupe.cle, (compte.get(groupe.cle) ?? 0) + 1);
      continue;
    }
    if (!mesures.has(groupe.cle)) mesures.set(groupe.cle, []);
    mesures.get(groupe.cle).push(groupe.mesure);
  }
  for (const valeurs of mesures.values()) valeurs.sort((a, b) => b - a);
  return { mesures, compte, rangs: new Map() };
}

function estNouvelleErreur(diagnostic, dette) {
  const groupe = groupeDiagnostic(diagnostic);
  const compteRestant = dette.compte.get(groupe.cle) ?? 0;
  if (compteRestant === 0) return true;
  dette.compte.set(groupe.cle, compteRestant - 1);
  return false;
}

export function nouvellesErreurs(detteBase, detteCourante) {
  const dette = indexerDette(detteBase);
  const groupesCourants = new Map();
  const nouvelles = [];
  for (const diagnostic of detteCourante) {
    const groupe = groupeDiagnostic(diagnostic);
    if (groupe.mesure === undefined) {
      if (estNouvelleErreur(diagnostic, dette)) nouvelles.push(diagnostic);
      continue;
    }
    if (!groupesCourants.has(groupe.cle)) groupesCourants.set(groupe.cle, []);
    groupesCourants.get(groupe.cle).push({ diagnostic, mesure: groupe.mesure });
  }

  for (const [cle, erreurs] of groupesCourants) {
    erreurs.sort((a, b) => b.mesure - a.mesure);
    const mesuresBase = dette.mesures.get(cle) ?? [];
    erreurs.forEach(({ diagnostic, mesure }, index) => {
      if (mesuresBase[index] === undefined || mesure > mesuresBase[index]) nouvelles.push(diagnostic);
    });
  }
  return nouvelles;
}
