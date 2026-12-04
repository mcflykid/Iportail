import { readFileSync } from 'node:fs';

const canaux = ['stable', 'developpement'];
const architectures = ['amd64', 'arm64'];
const fuseaux = new Map([
  ['fr-FR', 'Europe/Paris'],
  ['en-US', 'America/New_York'],
]);

function lireJsonl(fichier) {
  return readFileSync(fichier, 'utf8').split(/\r?\n/).flatMap((texte, index) => {
    if (!texte.trim()) return [];
    const source = `${fichier}:${index + 1}`;
    let ligne;
    try {
      ligne = JSON.parse(texte);
    } catch {
      throw new Error(`${source} : JSON invalide.`);
    }
    if (!ligne || typeof ligne !== 'object' || Array.isArray(ligne)) {
      throw new Error(`${source} : objet attendu.`);
    }
    return [{ ligne, source }];
  });
}

function combinaison({ canal, architecture, locale }) {
  return JSON.stringify([canal, architecture, locale]);
}

function verifierPlan(entrees) {
  if (entrees.length !== 8) throw new Error('Le plan doit contenir huit combinaisons.');
  const identites = new Map();
  const plan = new Map();
  for (const { ligne, source } of entrees) {
    const { canal, sha, reference, image, architecture, locale, fuseau, resultat } = ligne;
    const cle = combinaison(ligne);
    if (!canaux.includes(canal) || !architectures.includes(architecture) ||
        !fuseaux.has(locale) || fuseaux.get(locale) !== fuseau ||
        resultat !== 'inconnu' || plan.has(cle)) {
      throw new Error(`${source} : combinaison de plan invalide ou dupliquée.`);
    }

    const stable = canal === 'stable';
    const referenceValide = stable
      ? typeof reference === 'string' && /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(reference)
      : reference === sha;
    const imageAttendue = stable ? `iportail:stable-${reference}-${sha}` : `iportail:developpement-${sha}`;
    const identite = JSON.stringify([reference, sha]);
    if (typeof sha !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha) ||
        !referenceValide || image !== imageAttendue ||
        (identites.has(canal) && identites.get(canal) !== identite)) {
      throw new Error(`${source} : identité du canal incohérente.`);
    }
    identites.set(canal, identite);
    plan.set(cle, { canal, reference, sha, image, architecture, locale, fuseau, resultat });
  }
  return plan;
}

function rapprocher(plan, fichiers) {
  const observes = new Map();
  for (const fichier of fichiers) {
    for (const { ligne, source } of lireJsonl(fichier)) {
      const cle = combinaison(ligne);
      const attendu = plan.get(cle);
      if (!attendu || attendu.sha !== ligne.sha || attendu.reference !== ligne.reference) {
        throw new Error(`${source} : observation hors plan (canal, architecture native, locale ou révision).`);
      }
      if (attendu.image !== ligne.image || attendu.fuseau !== ligne.fuseau) {
        throw new Error(`${source} : image ou fuseau différent du plan.`);
      }
      if (ligne.resultat !== 'reussi' && ligne.resultat !== 'echec') {
        throw new Error(`${source} : résultat observé attendu (reussi ou echec).`);
      }
      if (observes.has(cle)) throw new Error(`${source} : observation dupliquée.`);
      observes.set(cle, ligne.resultat);
    }
  }

  return Array.from(plan, ([cle, ligne]) => ({
    ...ligne,
    resultat: observes.get(cle) ?? ligne.resultat,
  }));
}

try {
  const [, , fichierPlan, ...recus] = process.argv;
  if (!fichierPlan) throw new Error('Usage : node outils/bilan-compose.mjs plan.jsonl [recu.jsonl …]');
  const lignes = rapprocher(verifierPlan(lireJsonl(fichierPlan)), recus);
  const reussis = lignes.filter(ligne => ligne.resultat === 'reussi').length;
  const echecs = lignes.filter(ligne => ligne.resultat === 'echec').length;
  const total = lignes.length;
  const manquants = total - reussis - echecs;
  console.log(JSON.stringify({ total, reussis, echecs, manquants, lignes }, null, 2));
  process.exitCode = reussis === total ? 0 : 2;
} catch (erreur) {
  console.error(erreur.message);
  process.exitCode = 1;
}
