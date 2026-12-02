// Mentions légales affichées par le « ? » en bas à droite du portail public (confidentialité, conditions, cookies).
// Le texte est un fichier du propriétaire (<DATA_DIR>/mentions-legales.json), jamais dans Git (il contient un contact).
// Format : { confidentialite|conditions|cookies: { title, date, blocks: [ ['h2'|'p', [ 'texte' | { text, href? } ]] ] } }
import { cheminsDonnees } from './chemins-donnees.js';
import { readFileSync, statSync } from 'node:fs';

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

export function creerMentions(dossier, { journalActif = false } = {}) {
  let fichier;
  let cache = null, lu = 0;
  return () => {
    const suivant = cheminsDonnees(dossier).mentions;
    if (cache && suivant === fichier && Date.now() - lu < 60_000) return cache;
    fichier = suivant;
    let brut = null;
    try { if (statSync(fichier).size <= 200 * 1024) brut = JSON.parse(readFileSync(fichier, 'utf8')); } catch { /* fichier absent ou invalide : texte par défaut */ }
    cache = validerMentions(brut);
    if (journalActif) {
      const rubrique = cache.confidentialite;
      const blocs = rubrique.blocks === DEFAUT.confidentialite.blocks ? [] : rubrique.blocks;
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
