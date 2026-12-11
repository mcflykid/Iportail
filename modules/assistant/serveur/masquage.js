// Masque, avant tout envoi à un modèle, ce qui identifie l’installation ou ouvre un accès.
// Filet de sécurité seulement : la fiche envoyée reste construite à partir d’une liste fermée de champs.

// L’ordre compte : une adresse web contient un hôte, un chemin et parfois un jeton.
const REGLES = [
  [/"(?:[\w-]*(?:password|passwd|secret|token|key|mot_de_passe|clé)[\w-]*)"\s*:\s*"(?:\\.|[^"\\])*"/giu, '[secret]'],
  [/\bsk-[a-z\d_-]{8,}/gi, '[clé]'],
  [/-----BEGIN [A-Z ]+-----[\s\S]*?(-----END [A-Z ]+-----|$)/g, '[clé]'],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, '[adresse web]'],
  [/(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu, '[e-mail]'],
  [/\b(?:bearer|basic)\s+[\w.~+/=-]{8,}/gi, '[jeton]'],
  [/\b([\w-]*(?:password|passwd|mot[ _-]?de[ _-]?passe|secret|token|api[_-]?key|cl[ée])[\w-]*)(\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1$2[secret]'],
  [/\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi, '[adresse matérielle]'],
  [/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g, '[adresse IP]'],
  [/(?<![\w:])(?=[0-9a-f:]*[0-9a-f])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?:%\w+)?(?![\w:])/gi, (v) => /^\d{1,2}:\d{2}(:\d{2})?$/.test(v) ? v : '[adresse IP]'],
  [/\b\d{1,5}(?:[ -](?:bis|ter))?[ \t]+(?:rue|avenue|boulevard|allée|chemin|impasse|route|place|quai)\b[^\n,;.!?]{1,120}/giu, '[adresse]'],
  [/(?<![\p{L}\p{N}/._-])[\p{L}\p{N}._-]+(?:\/[\p{L}\p{N}._-]+)+/gu, v => /^(?:[kmgt]?o|[kmgt]?b)\/s\.*$/i.test(v) ? v : '[chemin]'],
  [/(?<![\w.])(?:~|\.{1,2})?(?:\/[\p{L}\p{N}._@-]+)+\/?/gu, '[chemin]'],
  [/\\\\[^\s\\]+(?:\\[^\s\\]+)+/gu, '[chemin]'],
  [/\b[A-Z]:\\[^\s"']+/gi, '[chemin]'],
  [/\b(?:[a-z0-9-]+\.)+(?:[a-z]{2,63})\b/gi, '[hôte]'],
  // Longues suites mêlant lettres et chiffres : jetons, empreintes, identifiants.
  [/\b(?=[\w+=-]*\d)(?=[\w+=-]*[a-z])[\w+=-]{24,}\b/gi, '[jeton]'],
];

export const LIMITE_FICHE = 4000;

export function masquer(texte, { noms = [], limite = LIMITE_FICHE } = {}) {
  // Les caractères de commande et d’inversion pourraient cacher une partie du texte à la relecture.
  let sortie = String(texte ?? '').slice(0, 32 * 1024).replace(/[^\P{C}\n]/gu, '');
  // Noms propres à l’installation (machine, compte, appareils), fournis par le serveur.
  for (const nom of [...noms].filter((n) => typeof n === 'string' && n.trim()).sort((a, b) => b.length - a.length)) {
    const litteral = nom.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const motif = litteral.length < 3 ? '(?<![\\p{L}\\p{N}])' + litteral + '(?![\\p{L}\\p{N}])' : litteral;
    sortie = sortie.replace(new RegExp(motif, 'giu'), '[nom]');
  }
  for (const [motif, remplacement] of REGLES) sortie = sortie.replace(motif, remplacement);
  return sortie.slice(0, limite);
}
