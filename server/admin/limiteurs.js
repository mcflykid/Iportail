// Limiteurs, verrous progressifs, plafond des calculs scrypt, repère et appareils de confiance : une seule instance
// partagée par toutes les routes, sans quoi un plafond serait doublé (#811).
import { decrireConnexion } from '../prive/journal-connexions.js';
import { creerVerrouProgressif, PALIERS_ADRESSE, PALIERS_COMPTE } from '../prive/verrouillage.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHmac, randomBytes } from 'node:crypto';
import { repondreJson, creerLimiteur, egalSansFuite } from '../securite.js';

export function creerLimiteurs(app) {
  const { cookieSecurise, connexions, proxyFiable, autorises, auth, accesLocalSansMotDePasse, chemins } = app;
  // Repère d’appareil : cookie aléatoire réservé à l’API d’administration, distinct de la session. Il sert seulement
  // à savoir ce que CET appareil a déjà vu ; le journal n’en garde qu’un HMAC tronqué.
  const NOM_REPERE = 'iportail_repere', VIE_REPERE_S = 400 * 86400;
  const lireRepere = (req) => {
    const brut = String(req.headers.cookie ?? '').split(';').map((x) => x.trim()).find((x) => x.startsWith(NOM_REPERE + '='));
    const id = brut?.slice(NOM_REPERE.length + 1) ?? '';
    return /^[0-9a-f]{64}$/.test(id) ? id : '';
  };
  const cookieRepere = (id) => `${NOM_REPERE}=${id}; HttpOnly; SameSite=Strict; Path=/admin/api; Max-Age=${VIE_REPERE_S}${cookieSecurise ? '; Secure' : ''}`;
  const noterConnexion = (type, req, authentifie = false, entree = '', methode = '', repere = lireRepere(req)) => {
    // Une panne du journal (base verrouillée, disque plein) ne bloque jamais la requête en cours.
    try {
      connexions?.noter(type, decrireConnexion(req, { proxyFiable, autorises }), authentifie ? auth.nomUtilisateur() || 'Administrateur' : '',
        entree, methode, repere ? connexions.empreinteAppareil(repere) : '');
    } catch { /* le journal reprendra au lot suivant */ }
  };
  const noterVisite = (req, entree, admin) => {
    if (!connexions || req.method !== 'GET') return;
    const authentifie = Boolean(auth.session(req, { passif: true }));
    const accesLocal = admin && (entree === 'Accueil' || entree === 'Administration') && !authentifie && accesLocalSansMotDePasse(req);
    const methode = accesLocal ? 'local' : '';
    noterConnexion('visite', req, authentifie, entree, methode);
  };
  // Autres actions limitées (code d’installation, accès, appairage, lumières…) : fenêtre fixe de 5 essais par quart
  // d’heure, sans palier progressif. Une lampe hors ligne ne doit pas priver le propriétaire de commandes pendant des heures.
  const limiteurConnexion = creerLimiteur({ max: 5, fenetreMs: 15 * 60 * 1000 });
  // Connexion seulement, par adresse (ou appareil de confiance) : 5 échecs en 15 min verrouillent, de plus en plus
  // longtemps à chaque récidive (15 min… 24 h), puis la source est oubliée après 24 h de calme.
  const verrouConnexion = creerVerrouProgressif({ seuil: 5, fenetreMs: 15 * 60 * 1000, paliersMs: PALIERS_ADRESSE });
  // Compte : 10 échecs répartis en 15 min, visant le nom d’administrateur, le verrouillent 5 min… 60 min. Un appareil
  // de confiance et un code de secours y échappent : le propriétaire garde toujours un moyen d’entrer.
  const verrouCompte = creerVerrouProgressif({ seuil: 10, fenetreMs: 15 * 60 * 1000, paliersMs: PALIERS_COMPTE });
  // Codes de secours : aucun plafond global, qu’un attaquant pourrait saturer pour bloquer le propriétaire. Ils restent
  // soumis au verrou progressif de leur adresse ; leur entropie et leur usage unique bornent une recherche répartie.
  const limiteurGlobal = creerLimiteur({ max: 60, fenetreMs: 15 * 60 * 1000 });   // filet de sécurité si quelqu'un contourne la limite par adresse

  // Plafond de calculs coûteux (scrypt) simultanés : le surplus est refusé tout de suite, le site public reste réactif.
  let calculsEnCours = 0;
  const MAX_CALCULS = 2;
  const surCalcul = async (res, travail) => {
    if (calculsEnCours >= MAX_CALCULS) return repondreJson(res, 429, { erreur: 'Trop de demandes. Réessayez dans un instant.' }, { 'Retry-After': '5' });
    calculsEnCours += 1;
    try { return await travail(); } finally { calculsEnCours -= 1; }
  };
  // « Appareil de confiance » : après une connexion réussie, le navigateur reçoit un cookie signé (distinct de la session).
  // Avec lui, la connexion échappe au plafond global (60 essais / 15 min pour tout Internet) et à la limite de l'adresse,
  // et ne garde que sa propre limite (5 essais). Sans cela, n'importe qui pouvait bloquer le propriétaire en envoyant
  // 60 requêtes vides par quart d'heure (ou 5 si tous les visiteurs partagent l'adresse du tunnel). Le cookie ne remplace
  // ni le mot de passe ni le code : il ne change que le compteur utilisé.
  const NOM_APPAREIL = 'nexus_appareil', VIE_APPAREIL_MS = 90 * 86400e3;
  let secretAppareils;
  const cleAppareils = () => {
    if (secretAppareils) return secretAppareils;
    // Clé conservée dans les données (0600) pour survivre aux redémarrages ; à défaut, clé en mémoire (perdue au redémarrage).
    const f = chemins.appareilsConfiance;
    try { const b = readFileSync(f); if (b.length === 32) return (secretAppareils = b); } catch { /* absente : créée ci-dessous */ }
    secretAppareils = randomBytes(32);
    try { writeFileSync(f, secretAppareils, { mode: 0o600, flag: 'wx' }); } catch { /* lecture seule ou déjà là : clé en mémoire */ }
    return secretAppareils;
  };
  const signerAppareil = (base) => createHmac('sha256', cleAppareils()).update('appareil:' + base).digest('base64url');
  function appareilConfiance(req) {
    const brut = String(req.headers.cookie ?? '').split(';').map((x) => x.trim()).find((x) => x.startsWith(NOM_APPAREIL + '='));
    const m = /^([0-9a-f]{32})\.(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(brut?.slice(NOM_APPAREIL.length + 1) ?? '');
    if (!m || Number(m[2]) <= Date.now()) return null;
    return egalSansFuite(m[3], signerAppareil(m[1] + '.' + m[2])) ? m[1] : null;
  }
  function cookieAppareil(id = randomBytes(16).toString('hex')) {
    const base = id + '.' + (Date.now() + VIE_APPAREIL_MS);
    return `${NOM_APPAREIL}=${base}.${signerAppareil(base)}; HttpOnly; SameSite=Strict; Path=/admin/api/connexion; Max-Age=${VIE_APPAREIL_MS / 1000}${cookieSecurise ? '; Secure' : ''}`;
  }
  return { lireRepere, cookieRepere, noterConnexion, noterVisite, limiteurConnexion, verrouConnexion, verrouCompte, limiteurGlobal, surCalcul, appareilConfiance, cookieAppareil };
}
