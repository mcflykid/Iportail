#!/usr/bin/env node
// Contrôle les fichiers suivis par Git. Chaque constat indique uniquement sa catégorie et sa ligne (0 pour le chemin).
import { execFileSync } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { NOM_ETAT_PRIVE, contientEtatPrive } from './etat-prive.mjs';

const LIMITE = 4 * 1024 * 1024;
const MOTS_INTERDITS = 'deploiement/nexus/mots-interdits.txt';
const BINAIRE = /\.(?:png|jpe?g|webp|gif|ico|woff2?|ttf|otf)$/i;
const CHEMIN_PRIVE = /^(?:deploiement\/nexus|data\/runtime|docs\/(?:historique|cloudflare|captures-banc))\/|(?:^|\/)(?:secrets?|appdata|donnees|\.ssh|\.aws|\.env[^/]*)(?:\/|$)|\.(?:pem|key|p12|pfx|kdbx|sqlite(?:3)?|db)(?:-wal|-shm|-journal)?$/i;
const MOTIFS = [
  ['adresse du réseau local', /\b(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/g],
  ['adresse de courriel', /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@(?!users\.noreply\.github\.com\b|example\.)[A-Za-z0-9.-]{1,253}\.[a-z]{2,63}\b/gi, /^noreply@anthropic\.com$/i],
  ['nom de domaine personnel', /\b[a-z0-9-]{1,63}\.(?:synology\.me|fbxos\.fr|duckdns\.org|ddns\.net)\b/gi],
  ['jeton ou secret probable', /\b(?:ghp_|github_pat_|xox[baprs]-|sk-[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,})/g],
];

// Dossiers de tests : la racine test/ et les tests propres à chaque module.
const DOSSIER_TESTS = /^(?:test|modules\/[a-z][a-z0-9-]*\/tests)\//;
// Plans privés fictifs admis dans les dossiers de tests. Aucun ne correspond au réseau réel (192.168.0.x),
// qui reste signalé partout. Un nouveau plan s'ajoute ici, après vérification, plutôt qu'au cas par cas.
const PLANS_FICTIFS = /^(?:10\.0\.0|10\.20\.30|10\.99\.\d{1,3}|192\.168\.(?:1|10|42|99))\.\d{1,3}$/;
// Domaines réservés par les RFC 2606 et 6761 : aucune boîte réelle ne peut y exister.
const DOMAINE_RESERVE = /@(?:[a-z0-9-]+\.)*(?:(?:test|example|invalid|localhost)|example\.(?:com|net|org))$/i;
// Textes de licence tiers recopiés à l'identique : l'avis de copyright (contact de l'auteur compris) doit être conservé.
const TEXTE_LICENCE = /(?:^|\/)(?:licences?\/[^/]+\.txt|(?:LICEN[CS]E|NOTICE|COPYING)(?:[.-][^/]*)?)$/;

// Ces valeurs documentent les plages réservées, les jeux d'essai et les mentions des composants distribués.
function exempleReconnu(nom, categorie, valeur) {
  if (categorie === 'adresse du réseau local') {
    // Le code Freebox, les filtres de destination et l'Atelier n'acceptent ou ne refusent que des IPv4 privées :
    // leurs tests ont besoin d'adresses privées, prises uniquement dans les plans fictifs listés.
    if (DOSSIER_TESTS.test(nom)) return PLANS_FICTIFS.test(valeur);
    return ['server/prive/sources/mesures.js', 'server/prive/sources/destinations.js', 'modules/actualites/serveur/reseau.js'].includes(nom) &&
      ['10.0.0.0', '172.16.0.0', '192.168.0.0'].includes(valeur);
  }
  if (categorie !== 'adresse de courriel') return false;
  return DOMAINE_RESERVE.test(valeur) || TEXTE_LICENCE.test(nom);
}

function verifierFichier(racine, nom) {
  const fichier = join(racine, nom);
  const stat = lstatSync(fichier);
  const reel = realpathSync(fichier);
  const rel = relative(racine, reel);
  if (!stat.isFile() || stat.isSymbolicLink() || !rel || rel === '..' || rel.startsWith('..' + sep) ||
      isAbsolute(rel) || reel !== fichier) throw new Error('type');
  return { fichier, stat };
}

function lireBorne({ fichier, stat }, limite) {
  if (stat.size > limite) throw new Error('taille');
  const fd = openSync(fichier, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const ouvert = fstatSync(fd);
    if (!ouvert.isFile() || ouvert.dev !== stat.dev || ouvert.ino !== stat.ino || realpathSync(fichier) !== fichier) throw new Error('type');
    if (ouvert.size > limite) throw new Error('taille');
    const octets = Buffer.allocUnsafe(Math.min(ouvert.size, limite) + 1);
    let lu = 0;
    while (lu < octets.length) {
      const n = readSync(fd, octets, lu, octets.length - lu, null);
      if (n === 0) break;
      lu += n;
    }
    if (lu !== ouvert.size) throw new Error('taille');
    return octets.toString('utf8', 0, lu);
  } finally { closeSync(fd); }
}

function controler() {
  const git = (args, cwd) => execFileSync('git', args, {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000, maxBuffer: 16 * 1024 * 1024,
  });
  const racine = realpathSync(git(['rev-parse', '--show-toplevel']).trimEnd());
  const fichiers = git(['ls-files', '--stage', '-z'], racine).split('\0').filter(Boolean);
  const motsInterdits = new Set();
  const noter = (categorie, ligne = 0) => {
    process.stdout.write(categorie + ' · ' + ligne + '\n');
    process.exitCode = 1;
  };

  // Le dictionnaire local est facultatif. S'il est suivi, le fichier est refusé sans être lu.
  if (!fichiers.some((entree) => entree.endsWith('\t' + MOTS_INTERDITS))) {
    try {
      const mots = lireBorne(verifierFichier(racine, MOTS_INTERDITS), 16 * 1024);
      for (const mot of mots.toLowerCase().split(/\r?\n/).map((ligne) => ligne.trim()).filter(Boolean)) motsInterdits.add(mot);
    } catch (e) { if (e.code !== 'ENOENT') noter('dictionnaire local illisible'); }
  }

  for (const entree of fichiers) {
    const tab = entree.indexOf('\t');
    const nom = entree.slice(tab + 1);
    if (CHEMIN_PRIVE.test(nom) || nom.split('/').some(partie => NOM_ETAT_PRIVE.test(partie))) { noter('chemin privé suivi'); continue; }
    let texte;
    try {
      if (tab < 0 || !/^100(?:644|755) [a-f0-9]+ 0$/.test(entree.slice(0, tab))) throw new Error('type');
      const fichier = verifierFichier(racine, nom);
      if (BINAIRE.test(nom) || nom === 'outils/verifier-publication.mjs') continue;
      texte = lireBorne(fichier, LIMITE);
    } catch (e) {
      noter(e.message === 'taille' ? 'fichier trop volumineux' : 'chemin hors dépôt ou de type interdit');
      continue;
    }
    if (contientEtatPrive(texte)) { noter('état privé ou secret embarqué'); continue; }
    texte.split('\n').forEach((ligne, i) => {
      for (const [categorie, motif, tolere] of MOTIFS) {
        for (const [valeur] of ligne.matchAll(motif)) {
          if (!exempleReconnu(nom, categorie, valeur) && (!tolere || !tolere.test(valeur))) { noter(categorie, i + 1); break; }
        }
      }
      const minuscule = ligne.toLowerCase();
      for (const mot of motsInterdits) if (minuscule.includes(mot)) { noter('mot interdit', i + 1); break; }
    });
  }
}

try { controler(); }
catch { process.stdout.write('contrôle de publication indisponible · 0\n'); process.exitCode = 1; }
