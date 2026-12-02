// Mentions légales affichées par le « ? » en bas à droite du portail public (confidentialité, conditions, cookies).
// Le texte est un fichier du propriétaire (<DATA_DIR>/mentions-legales.json), jamais dans Git (il contient un contact).
// Format : { confidentialite|conditions|cookies: { title, date, blocks: [ ['h2'|'p', [ 'texte' | { text, href? } ]] ] } }
import { cheminsDonnees } from './chemins-donnees.js';
import { createHash, randomBytes } from 'node:crypto';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { lireSourcePrivee, preparerSourcePrivee, synchroniserDossier } from './stockage/reprise-coffre.js';

export const CLE_MENTIONS = 'PORTAIL_MENTIONS_LEGALES';
const LIMITE_SOURCE = 200 * 1024;
const LIMITE_PUBLICATION = 208 * 1024;
export const LIMITE_MENTIONS_ENCODEES = Math.ceil(LIMITE_PUBLICATION / 3) * 4;
const RUBRIQUES = ['confidentialite', 'conditions', 'cookies'];
const DEFAUT = Object.fromEntries(RUBRIQUES.map((cle, i) => [cle, {
  title: ['Politique de confidentialité', 'Conditions d’utilisation', 'Cookies'][i], date: '',
  blocks: [['p', ['Ce texte n’a pas encore été renseigné.']]],
}]));

const texte = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const lienSur = (h) => (typeof h === 'string' && /^(https:\/\/|mailto:)[^\s<>"']{1,300}$/.test(h) ? h : null);

export function validerMentions(brut) {
  const sortie = {};
  for (const cle of RUBRIQUES) {
    const r = brut?.[cle];
    if (!r || !Array.isArray(r.blocks)) { sortie[cle] = DEFAUT[cle]; continue; }
    const blocks = r.blocks.slice(0, 200).filter((b) => Array.isArray(b) && ['h2', 'p'].includes(b[0]) && Array.isArray(b[1])).map((b) => [b[0],
      b[1].slice(0, 40).map((x) => (typeof x === 'string' ? texte(x, 4000)
        : { text: texte(x?.text, 400), ...(lienSur(x?.href) ? { href: lienSur(x.href) } : {}) })).filter((x) => (typeof x === 'string' ? x : x.text))]);
    sortie[cle] = { title: texte(r.title, 120) || DEFAUT[cle].title, date: texte(r.date, 120), blocks: blocks.length ? blocks : DEFAUT[cle].blocks };
  }
  return sortie;
}

export function mentionsEncodeesValides(valeur) {
  try {
    const octets = Buffer.from(valeur, 'base64');
    return octets.length <= LIMITE_PUBLICATION && octets.toString('base64') === valeur &&
      JSON.stringify(validerMentions(JSON.parse(octets))) === octets.toString();
  } catch { return false; }
}

function lireTexte(contenu) {
  if (!contenu) return null;
  const texte = validerMentions(JSON.parse(contenu));
  if (contenu.length > LIMITE_SOURCE && !contenu.equals(Buffer.from(JSON.stringify(texte)))) return null;
  return texte;
}

export function lireMentionsLocales(dossier) {
  try {
    const fichier = cheminsDonnees(dossier).mentions;
    const contenu = lireSourcePrivee(dossier, fichier, LIMITE_PUBLICATION);
    if (!contenu) return undefined;
    const texte = lireTexte(contenu);
    return texte ? Buffer.from(JSON.stringify(texte)).toString('base64') : '';
  } catch { return ''; }
}

function synchroniserMentions(dossier, coffre) {
  const { mentions, coffre: fichierCoffre } = cheminsDonnees(dossier);
  const preparer = () => preparerSourcePrivee(dossier, mentions, LIMITE_PUBLICATION);
  let source;
  try { source = preparer(); } catch { return; }
  const avant = coffre.lire(CLE_MENTIONS);
  let publication;
  if (source) {
    try {
      const texte = lireTexte(source.contenu);
      if (!texte) return;
      publication = Buffer.from(JSON.stringify(texte));
    }
    catch { return; }
  } else if (avant !== undefined) publication = Buffer.from(avant, 'base64');
  else return;

  const erreur = () => new Error('Reprise des mentions légales indisponible. Vérifiez le volume et le coffre.');
  const valeur = publication.toString('base64');
  if (!mentionsEncodeesValides(valeur)) throw erreur();
  if (valeur !== avant) coffre.ecrire(CLE_MENTIONS, valeur);
  const relue = coffre.relireReglage(CLE_MENTIONS);
  const empreinte = octets => createHash('sha256').update(octets).digest('hex');
  if (!relue || empreinte(Buffer.from(relue, 'base64')) !== empreinte(publication)) throw erreur();
  synchroniserDossier(fichierCoffre);
  if (source?.contenu.equals(publication)) return;

  const temporaire = mentions + '.' + randomBytes(8).toString('hex') + '.tmp';
  try {
    writeFileSync(temporaire, publication, { mode: 0o600, flag: 'wx', flush: true });
    if (source) source.verifier();
    else if (preparer()) throw erreur();
    renameSync(temporaire, mentions);
    synchroniserDossier(mentions);
  } finally { rmSync(temporaire, { force: true }); }
}

export function creerMentions(dossier, { journalActif = false, coffre, journal = () => {} } = {}) {
  if (coffre) {
    try { synchroniserMentions(dossier, coffre); }
    catch { journal('[coffre] Reprise des mentions légales indisponible. Le texte local reste en service.'); }
  }
  let fichier;
  let cache = null, lu = 0;
  return () => {
    const suivant = cheminsDonnees(dossier).mentions;
    if (cache && suivant === fichier && Date.now() - lu < 60_000) return cache;
    fichier = suivant;
    let texte = null;
    try {
      texte = lireTexte(lireSourcePrivee(dossier, fichier, LIMITE_PUBLICATION));
    } catch { /* fichier absent ou invalide : texte par défaut */ }
    cache = texte ?? validerMentions(null);
    if (journalActif) {
      const rubrique = cache.confidentialite;
      const blocs = JSON.stringify(rubrique.blocks) === JSON.stringify(DEFAUT.confidentialite.blocks) ? [] : rubrique.blocks;
      cache.confidentialite = { ...rubrique, blocks: [...blocs,
        ['h2', ['Journal des accès']],
        ['p', ['Pour suivre les accès au portail, le serveur enregistre les ouvertures de page, les tentatives de connexion et les déconnexions. Il conserve la date, l’adresse IP, le navigateur, le système et le type d’appareil déclarés. Le lieu approximatif est indiqué quand le réseau le fournit. Une session authentifiée est associée au nom du compte.']],
        ['p', ['Seul l’administrateur peut consulter cet historique. Le serveur le conserve 7 jours, puis l’efface automatiquement. Personne ne peut l’effacer plus tôt.']],
      ] };
    }
    lu = Date.now();
    return cache;
  };
}
