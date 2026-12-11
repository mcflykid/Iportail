// Authentification de l'administration / du portail privé.
// Exposé sur Internet : mot de passe haché (scrypt) + double authentification TOTP obligatoire (EXIGER_2FA, activé par défaut),
// codes de secours à usage unique, sessions courtes, journal des accès.
import { cheminsDonnees } from './chemins-donnees.js';
import { scrypt, randomBytes, randomInt, createHmac, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { closeSync, openSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { egalSansFuite } from './securite.js';
import { CLE_COMPTE_ADMIN, lireCompteAdmin, UTILISATEUR } from './prive/compte-coffre.js';

const scryptAsync = promisify(scrypt);
const PARAMS = { N: 32768, r: 8, p: 1, longueur: 64 };
const MAXMEM = 128 * PARAMS.N * PARAMS.r * 2;
const MOT_DE_PASSE_MIN = 12;
// Session longue, voulue par le propriétaire : connecté pendant 7 jours, puis le code à 6 chiffres est redemandé pour les pages privées.
// Pas de coupure d'inactivité : seule cette durée totale compte.
const DUREE_MAX_MS = 7 * 24 * 3600 * 1000;
// Après une saisie réussie du mot de passe administrateur, les confirmations ordinaires de la même session ne le
// redemandent pas pendant cette durée (#869). Fenêtre en mémoire seulement : un redémarrage la ferme.
export const DUREE_CONFIRMATION_MS = 15 * 60 * 1000;
const PAS_TOTP = 30;
const ALPHABET32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

async function hacher(motDePasse, sel, p = PARAMS) {
  return (await scryptAsync(motDePasse, sel, p.longueur, { N: p.N, r: p.r, p: p.p, maxmem: MAXMEM })).toString('hex');
}

// ---------- TOTP (RFC 6238, SHA-1, 6 chiffres, 30 s) ----------
function base32(octets) {
  let bits = 0, valeur = 0, sortie = '';
  for (const o of octets) { valeur = (valeur << 8) | o; bits += 8; while (bits >= 5) { sortie += ALPHABET32[(valeur >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) sortie += ALPHABET32[(valeur << (5 - bits)) & 31];
  return sortie;
}
function debase32(texte) {
  let bits = 0, valeur = 0; const sortie = [];
  for (const c of texte.replace(/[\s=-]/g, '').toUpperCase()) {
    const i = ALPHABET32.indexOf(c); if (i < 0) throw new Error('base32');
    valeur = (valeur << 5) | i; bits += 5;
    if (bits >= 8) { sortie.push((valeur >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(sortie);
}
export function totpCode(secretBase32, pas) {
  const compteur = Buffer.alloc(8); compteur.writeBigUInt64BE(BigInt(pas));
  const h = createHmac('sha1', debase32(secretBase32)).update(compteur).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, '0');
}
const pasActuel = (t = Date.now()) => Math.floor(t / 1000 / PAS_TOTP);
// Renvoie le pas accepté (tolérance ±1) ou null. Un pas déjà utilisé est refusé (anti-rejeu).
function verifierTotp(secret, code, dernierPas) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code.trim())) return null;
  const c = code.trim(), maintenant = pasActuel();
  for (const d of [0, -1, 1]) {
    const pas = maintenant + d;
    if (pas > (dernierPas ?? -1) && egalSansFuite(totpCode(secret, pas), c)) return pas;
  }
  return null;
}
const empreinte = (s) => createHash('sha256').update(s.toUpperCase().replace(/[\s-]/g, '')).digest('hex');
function codesSecours() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 8 }, () => { const c = Array.from({ length: 10 }, () => alphabet[randomInt(alphabet.length)]).join(''); return c.slice(0, 5) + '-' + c.slice(5); });
}

const DUREE_CODE_MS = 15 * 60 * 1000;               // durée de vie du code d'installation
// Même message pour un code faux ou expiré : un code expiré est remplacé dès la tentative, le journal montre le nouveau.
const ERREUR_CODE = 'Code d’installation incorrect ou expiré. Relisez le dernier code dans le journal.';
const ID_SESSION = /^[A-Za-z0-9_-]{16}$/;

// Libellés bornés relus d'un enregistrement (connexion ou fichier) : un texte invalide devient vide.
const libelle = (v) => typeof v === 'string' && v.length <= 40 && !/[\u0000-\u001f\u007f]/.test(v) ? v : '';
// Aucune adresse n'est gardée avec la session (#594) : seulement le type d'appareil, le navigateur et la provenance.
const descriptionAppareil = (s = {}) => ({ appareil: libelle(s.appareil), navigateur: libelle(s.navigateur),
  origine: ['local', 'tunnel', 'direct'].includes(s.origine) ? s.origine : '' });
// Famille du navigateur seule (« Safari », « Chrome ») : la version précise n'est pas montrée dans la liste.
const familleNavigateur = (n) => n.replace(/\s+[\d.]+$/, '');   // « Chrome 120.0.6099 » → « Chrome »
// Identifiant affiché d'une session : HMAC tronqué (96 bits) de son identifiant interne, propre à la session qui consulte
// et à ce démarrage du portail. Il ne révèle ni le jeton, ni son empreinte, ni l'identifiant interne.
export const ID_OPAQUE = /^[A-Za-z0-9_-]{16}$/;

export function creerAuth({ dossierDonnees, coffre, journal = console.log, exiger2fa = true, secure = false,
  codeDansFichier = false, diagnosticInstallation = null, annoncerCode = null }) {
  const { auth: fichier, sessions: fichierSessions, codeInstallation: fichierCode } = cheminsDonnees(dossierDonnees);
  let compte = lireCompteAdmin(dossierDonnees, coffre);
  // Sessions conservées sur disque (empreintes SHA-256 des jetons, jamais les jetons) : un redémarrage ou une mise à jour du
  // portail ne déconnecte pas le propriétaire pendant ses 7 jours.
  // Chaque session porte aussi un identifiant interne aléatoire (jamais dérivé du jeton) et une description minimale de
  // l'appareil, pour la liste des sessions actives : type d'appareil, navigateur et provenance.
  const sessions = new Map();
  // Clé des identifiants opaques de la liste : en mémoire seulement, renouvelée à chaque démarrage.
  const cleOpaque = randomBytes(32);
  const opaque = (idVue, id) => createHmac('sha256', cleOpaque).update(idVue + '\0' + id).digest('base64url').slice(0, 16);
  // Fin de la fenêtre de confirmation de chaque session (empreinte du jeton → instant), jamais enregistrée sur disque.
  const confirmations = new Map();
  const empreinteJeton = (jeton) => createHash('sha256').update(String(jeton)).digest('hex');
  const nouvelId = () => randomBytes(12).toString('base64url');
  const sauverSessions = () => {
    let temporaire, fd;
    try {
      temporaire = fichierSessions + '.' + randomBytes(12).toString('hex') + '.tmp';
      fd = openSync(temporaire, 'wx', 0o600);
      try { writeFileSync(fd, JSON.stringify(Object.fromEntries(sessions))); }
      finally { closeSync(fd); }
      renameSync(temporaire, fichierSessions);
      return true;
    } catch {
      if (fd !== undefined) {
        try { unlinkSync(temporaire); } catch { /* Le nettoyage reste facultatif si le volume est inaccessible. */ }
      }
      return false;
    }
  };
  try {
    const t0 = Date.now();
    let idsCrees = false;
    for (const [k, s] of Object.entries(JSON.parse(readFileSync(fichierSessions, 'utf8')))) {
      if (/^[0-9a-f]{64}$/.test(k) && s && Number.isFinite(s.expire) && s.expire > t0 && typeof s.csrf === 'string') {
        const idValide = typeof s.id === 'string' && ID_SESSION.test(s.id);
        idsCrees ||= !idValide;
        sessions.set(k, { expire: s.expire, dernier: Number(s.dernier) || t0, csrf: s.csrf, verrouillee: s.verrouillee === true,
          id: idValide ? s.id : nouvelId(), ...descriptionAppareil(s) });
      }
    }
    // Ancien format sans identifiant : l'identifiant créé est enregistré aussitôt, pour rester stable après un redémarrage.
    if (idsCrees) sauverSessions();
  } catch { /* pas de sessions enregistrées */ }
  // Lecture privée refusée faute de session : une ligne par minute au plus, sans jeton ni empreinte. Les trois motifs
  // distinguent une session perdue par ce portail (expirée), un cookie que ce portail ne connaît pas (autre instance)
  // et un cookie que le navigateur n'a pas présenté (intermédiaire, navigateur) : #826.
  const refus = { debut: -Infinity, absents: 0, inconnus: 0, expires: 0 };
  const signalerRefus = (t, motif) => {
    refus[motif]++;
    if (t - refus.debut < 60_000) return;
    const { absents, inconnus, expires } = refus;
    Object.assign(refus, { debut: t, absents: 0, inconnus: 0, expires: 0 });
    journal(`[admin] Session refusée : ${absents} sans cookie, ${inconnus} cookie(s) inconnu(s), ${expires} expiré(s) depuis le dernier relevé.`);
  };
  let codeInstallation = null, codeExpire = 0;
  let installation = null;                            // réservation de l'installation en cours : { debut }
  const nomCookie = secure ? '__Host-nexus_session' : 'nexus_session';
  const complet = () => Boolean(compte) && (!exiger2fa || compte.totp?.actif === true);

  function sauver(nouveau) {
    if (coffre) {
      const contenu = Buffer.from(JSON.stringify(nouveau));
      try { coffre.ecrire(CLE_COMPTE_ADMIN, contenu.toString('base64')); }
      finally { contenu.fill(0); }
    } else {
      const tmp = fichier + '.tmp';
      writeFileSync(tmp, JSON.stringify(nouveau), { mode: 0o600 });
      renameSync(tmp, fichier);
    }
    compte = nouveau;
  }
  function retirerFichierCode() {
    try { unlinkSync(fichierCode); }
    catch (erreur) {
      if (erreur.code !== 'ENOENT') {
        if (diagnosticInstallation) diagnosticInstallation('code_retrait_echec');
        else journal('[admin] Retirez le fichier code-installation du dossier de données.');
      }
    }
  }

  function nouveauCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const c = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('');
    codeInstallation = c.slice(0, 4) + '-' + c.slice(4);
    codeExpire = Date.now() + DUREE_CODE_MS;
    if (codeDansFichier) {
      const temporaire = fichierCode + '.' + randomBytes(12).toString('hex');
      try {
        writeFileSync(temporaire, codeInstallation + '\n', { mode: 0o600, flag: 'wx' });
        renameSync(temporaire, fichierCode);
      } catch {
        try { unlinkSync(temporaire); } catch { /* fichier temporaire absent */ }
        throw new Error('Impossible de créer le fichier privé code-installation.');
      }
      // Journal du conteneur (#646) : seulement tant qu'aucun compte n'existe, même inachevé. Un volume restauré ou une
      // installation interrompue garde le code dans le seul fichier protégé.
      if (annoncerCode && !compte) annoncerCode(codeInstallation, codeExpire);
      else journal('[admin] Ouvrez /admin/ et lisez le fichier code-installation du dossier de données (15 minutes).');
    } else journal(`[admin] Installation non terminée. Code d'installation (valable 15 minutes) : ${codeInstallation}`);
  }
  if (!complet()) nouveauCode();
  else if (codeDansFichier) retirerFichierCode();

  const purger = () => {
    const t = Date.now();
    for (const [k, s] of sessions) if (t > s.expire) sessions.delete(k);
    for (const [k, fin] of confirmations) if (t >= fin || !sessions.has(k)) confirmations.delete(k);
  };
  const parId = (id) => [...sessions].find(([, s]) => s.id === id);
  const codeValide = (c) => {
    if (!codeInstallation) return false;
    if (Date.now() > codeExpire) { nouveauCode(); return false; }          // la prochaine tentative utilise le nouveau code
    // Saisie tolérante (#646) : minuscules, espaces et tiret facultatifs. Le code garde ses 8 caractères aléatoires.
    const saisi = String(c || '').slice(0, 40).toUpperCase().replace(/[\s-]/g, '');
    return egalSansFuite(saisi, codeInstallation.replace('-', ''));
  };

  return {
    nomCookie, exiger2fa,
    configure: () => complet(),

    // Étape 1 : mot de passe (+ génération de la clé TOTP si la double authentification est exigée).
    async installer(code, motDePasse, utilisateur) {
      if (complet()) return { ok: false, erreur: 'Déjà configuré.' };
      if (!codeValide(code)) return { ok: false, erreur: ERREUR_CODE };
      if (typeof motDePasse !== 'string' || motDePasse.length < MOT_DE_PASSE_MIN || motDePasse.length > 200) return { ok: false, erreur: `Mot de passe : ${MOT_DE_PASSE_MIN} caractères minimum.` };
      // Réservation AVANT le calcul asynchrone : une seule tentative à la fois, conservée jusqu'à la confirmation ou à l'expiration.
      const nomUtilisateur = typeof utilisateur === 'string' ? utilisateur.trim().toLowerCase() : '';
      if (!UTILISATEUR.test(nomUtilisateur)) return { ok: false, erreur: 'Nom d’utilisateur : 3 à 40 caractères (lettres, chiffres, point, tiret, tiret bas).' };
      if (installation && Date.now() - installation.debut < DUREE_CODE_MS) return { ok: false, erreur: 'Installation déjà en cours.' };
      installation = { debut: Date.now() };
      const sel = randomBytes(16).toString('hex');
      let hash;
      try { hash = await hacher(motDePasse, sel); } catch (e) { installation = null; throw e; }
      const nouveau = { utilisateur: nomUtilisateur, algo: 'scrypt', N: PARAMS.N, r: PARAMS.r, p: PARAMS.p, longueur: PARAMS.longueur, sel, hash };
      let totp = null;
      if (exiger2fa) {
        const secret = base32(randomBytes(20));
        nouveau.totp = { secret, actif: false, dernierPas: -1, secours: [] };
        totp = { secret, uri: `otpauth://totp/Serveur:${nomUtilisateur}?secret=${secret}&issuer=Serveur&algorithm=SHA1&digits=6&period=30` };
      }
      try { sauver(nouveau); } catch (e) { installation = null; throw e; }
      if (!exiger2fa) {
        codeInstallation = null; installation = null;
        journal('[admin] Mot de passe défini (sans double authentification : essai local).');
        if (codeDansFichier) retirerFichierCode();
      }
      return { ok: true, totp };
    },

    // Étape 2 : confirmation du premier code TOTP ; renvoie les codes de secours (affichés une seule fois).
    async confirmerInstallation(code, codeTotp) {
      if (!exiger2fa || !compte?.totp || compte.totp.actif) return { ok: false, erreur: 'Rien à confirmer.' };
      if (!codeValide(code)) return { ok: false, erreur: ERREUR_CODE };
      const pas = verifierTotp(compte.totp.secret, codeTotp, -1);
      if (pas === null) return { ok: false, erreur: 'Code à 6 chiffres incorrect.' };
      const secours = codesSecours();
      sauver({ ...compte, totp: { ...compte.totp, actif: true, dernierPas: pas, secours: secours.map(empreinte) } });
      codeInstallation = null; installation = null;
      if (codeDansFichier) retirerFichierCode();
      journal('[admin] Installation terminée (mot de passe + double authentification).');
      return { ok: true, secours };
    },

    // Mot de passe + (si exigé) code TOTP ou code de secours. Réponse volontairement non détaillée.
    async verifier(motDePasse, codeTotp, utilisateur) {
      if (!complet() || typeof motDePasse !== 'string' || motDePasse.length > 200) return false;
      const h = await hacher(motDePasse, compte.sel, compte);
      // Le nom d'utilisateur compte seulement s'il a été défini à l'installation (anciens comptes sans nom : mot de passe seul).
      const nomOk = !compte.utilisateur || (typeof utilisateur === 'string' && egalSansFuite(utilisateur.trim().toLowerCase(), compte.utilisateur));
      const mdpOk = egalSansFuite(h, compte.hash) && nomOk;
      if (!exiger2fa) return mdpOk;
      let secondOk = false;
      if (typeof codeTotp === 'string') {
        const pas = verifierTotp(compte.totp.secret, codeTotp, compte.totp.dernierPas);
        if (pas !== null) { secondOk = true; if (mdpOk) sauver({ ...compte, totp: { ...compte.totp, dernierPas: pas } }); }
        else if (/^[A-Za-z0-9-]{11}$/.test(codeTotp.trim())) {                    // code de secours (usage unique)
          const e = empreinte(codeTotp), i = compte.totp.secours.indexOf(e);
          if (i >= 0) {
            secondOk = true;
            if (mdpOk) {
              const secours = compte.totp.secours.filter((_, n) => n !== i);
              sauver({ ...compte, totp: { ...compte.totp, secours } });
              journal(`[admin] Code de secours utilisé (${secours.length} restant(s)).`);
            }
          }
        }
      }
      return mdpOk && secondOk;
    },

    // Vérifie seulement le mot de passe (sans code à 6 chiffres) : sert à confirmer une action sensible déjà faite en session.
    async verifierMotDePasse(motDePasse) {
      if (!complet() || typeof motDePasse !== 'string' || motDePasse.length > 200) return false;
      return egalSansFuite(await hacher(motDePasse, compte.sel, compte), compte.hash);
    },

    async changer(actuel, nouveau) {
      if (!complet()) return { ok: false, erreur: 'Non configuré.' };
      const h = await hacher(typeof actuel === 'string' ? actuel : '', compte.sel, compte);
      if (!egalSansFuite(h, compte.hash)) return { ok: false, erreur: 'Mot de passe actuel incorrect.' };
      if (typeof nouveau !== 'string' || nouveau.length < MOT_DE_PASSE_MIN || nouveau.length > 200) return { ok: false, erreur: `Nouveau mot de passe : ${MOT_DE_PASSE_MIN} caractères minimum.` };
      const sel = randomBytes(16).toString('hex');
      const hash = await hacher(nouveau, sel);
      sauver({ ...compte, algo: 'scrypt', N: PARAMS.N, r: PARAMS.r, p: PARAMS.p, longueur: PARAMS.longueur, sel, hash });
      sessions.clear(); confirmations.clear(); sauverSessions();
      journal('[admin] Mot de passe changé, toutes les sessions fermées.');
      return { ok: true };
    },

    utilisateurRequis: () => Boolean(compte?.utilisateur),
    nomUtilisateur: () => compte?.utilisateur || null,
    nombreSessions: () => { purger(); return sessions.size; },
    secoursRestants: () => (compte?.totp?.secours?.length ?? 0),
    // Nouveaux codes de secours : mot de passe ET code à 6 chiffres actuel (un code de secours ne suffit pas). Les nouvelles
    // empreintes remplacent les anciennes en une seule écriture ; les codes en clair sont renvoyés une fois, jamais journalisés.
    async renouvelerSecours(motDePasse, codeTotp) {
      if (!exiger2fa || !complet() || typeof motDePasse !== 'string' || motDePasse.length > 200) return null;
      const mdpOk = egalSansFuite(await hacher(motDePasse, compte.sel, compte), compte.hash);
      const pas = verifierTotp(compte.totp.secret, codeTotp, compte.totp.dernierPas);  // lu après le calcul : anti-rejeu à jour
      if (!mdpOk || pas === null) return null;
      const secours = codesSecours();
      sauver({ ...compte, totp: { ...compte.totp, dernierPas: pas, secours: secours.map(empreinte) } });
      return secours;
    },

    // contexte : description de la connexion (decrireConnexion) ; seuls des libellés courts sont gardés, jamais l'adresse.
    // motDePasseSaisi : connexion avec le mot de passe ; ouvre la fenêtre de confirmation de la nouvelle session.
    creerSession(contexte = {}, { motDePasseSaisi = false } = {}) {
      purger();
      const jeton = randomBytes(32).toString('base64url');
      const t = Date.now();
      const csrf = randomBytes(24).toString('base64url');
      sessions.set(empreinteJeton(jeton), { expire: t + DUREE_MAX_MS, dernier: t, csrf, verrouillee: false, id: nouvelId(),
        ...descriptionAppareil(contexte) });
      // Une session non enregistrée vit en mémoire seulement : un redémarrage la perdrait sans autre trace.
      if (!sauverSessions()) journal('[admin] ⚠ Session non enregistrée sur disque : elle sera perdue au redémarrage. Vérifiez le dossier secrets.');
      if (motDePasseSaisi) confirmations.set(empreinteJeton(jeton), t + DUREE_CONFIRMATION_MS);
      return { jeton, csrf, maxAgeS: DUREE_MAX_MS / 1000 };
    },
    // passif : lecture automatique du navigateur (relevés) ; elle ne date PAS la dernière activité, seule une action du propriétaire le fait.
    session(req, { passif = false } = {}) {
      const brut = req.headers.cookie || '';
      const m = brut.split(/;\s*/).find((c) => c.startsWith(nomCookie + '='));
      if (!m) {
        if (String(req.url ?? '').startsWith('/admin/api/prive/')) signalerRefus(Date.now(), 'absents');
        return null;
      }
      const jeton = m.slice(nomCookie.length + 1);
      const cle = empreinteJeton(jeton);
      const s = sessions.get(cle);
      const t = Date.now();
      if (!s || t > s.expire) {
        if (s) { sessions.delete(cle); sauverSessions(); }
        signalerRefus(t, s ? 'expires' : 'inconnus');
        return null;
      }
      if (!passif && !s.verrouillee) s.dernier = t;
      // L’expiration est fixée à la création : elle permet de dater la session, même après un redémarrage.
      return { jeton, id: s.id, csrf: s.csrf, depuis: s.expire - DUREE_MAX_MS, verrouillee: s.verrouillee };
    },
    // Sessions valides vues par la session idCourant, la plus récemment active en tête. Jamais de jeton, d'empreinte, de
    // CSRF, d'identifiant interne ni d'adresse : un identifiant opaque, l'appareil, la famille du navigateur et les dates.
    // Une session verrouillée (#600) reste listée et révocable tant qu'elle est valide.
    listerSessions(idCourant) {
      purger();
      return [...sessions.values()].sort((a, b) => b.dernier - a.dernier).map((s) => ({
        id: opaque(idCourant, s.id), courante: s.id === idCourant, appareil: s.appareil, navigateur: familleNavigateur(s.navigateur),
        origine: s.origine, depuis: s.expire - DUREE_MAX_MS, dernier: s.dernier, verrouillee: s.verrouillee,
      }));
    },
    // Identifiant interne de la session que la session idCourant désigne par idOpaque, ou null.
    idInterne(idCourant, idOpaque) {
      purger();
      if (typeof idCourant !== 'string' || typeof idOpaque !== 'string' || !ID_OPAQUE.test(idOpaque)) return null;
      for (const s of sessions.values()) if (egalSansFuite(opaque(idCourant, s.id), idOpaque)) return s.id;
      return null;
    },
    // Ferme une session par son identifiant interne. Renvoie sa description, ou null si elle n'existe plus.
    revoquerSession(id) {
      purger();
      const trouvee = typeof id === 'string' && parId(id);
      if (!trouvee) return null;
      // Comme pour la déconnexion, la session est retirée de la mémoire même si l'écriture échoue : elle ne sert plus.
      sessions.delete(trouvee[0]); confirmations.delete(trouvee[0]);
      return { id, appareil: trouvee[1].appareil, navigateur: trouvee[1].navigateur, enregistree: sauverSessions() };
    },
    // Ferme toutes les sessions sauf celle dont l'identifiant est donné. Renvoie les identifiants fermés.
    revoquerAutresSessions(idConserve) {
      purger();
      const fermees = [];
      for (const [k, s] of sessions) if (s.id !== idConserve) { sessions.delete(k); confirmations.delete(k); fermees.push(s.id); }
      return { fermees, enregistree: !fermees.length || sauverSessions() };
    },
    modifierVerrouSession(jeton, verrouillee) {
      purger();
      const session = sessions.get(empreinteJeton(jeton));
      if (!session) return 401;
      const avant = session.verrouillee;
      if (avant === verrouillee) return 200;
      session.verrouillee = verrouillee;
      if (verrouillee) confirmations.delete(empreinteJeton(jeton));
      if (sauverSessions()) return 200;
      session.verrouillee = avant;
      return 503;
    },
    fermer(jeton) { sessions.delete(empreinteJeton(jeton)); confirmations.delete(empreinteJeton(jeton)); sauverSessions(); },
    // Fenêtre de confirmation (#869) : temps restant pour une session réelle, déverrouillée et valide ; 0 sinon.
    // Seul le jeton d’une vraie session y donne accès : aucun réglage local ni mode d’essai.
    confirmationRestante(jeton) {
      purger();
      const cle = empreinteJeton(jeton);
      const session = typeof jeton === 'string' && sessions.get(cle);
      if (!session || session.verrouillee) return 0;
      return Math.max(0, (confirmations.get(cle) ?? 0) - Date.now());
    },
    // Confirmation d’une action sensible : sans mot de passe dans la fenêtre (sauf fenetre: false, actions graves), sinon
    // vérification du mot de passe, dont la réussite ouvre la fenêtre. calculer : file des calculs coûteux du serveur.
    async confirmer(jeton, motDePasse, { fenetre = true, calculer = (travail) => travail() } = {}) {
      if (fenetre && jeton && this.confirmationRestante(jeton) > 0) return true;
      const ok = await calculer(() => this.verifierMotDePasse(motDePasse));
      if (ok && jeton) this.ouvrirConfirmation(jeton);
      return ok;
    },
    // Ouverte après une saisie réussie du mot de passe ; elle ne se prolonge que par une nouvelle saisie.
    ouvrirConfirmation(jeton) {
      const cle = empreinteJeton(jeton);
      const session = typeof jeton === 'string' && sessions.get(cle);
      if (session && !session.verrouillee) confirmations.set(cle, Date.now() + DUREE_CONFIRMATION_MS);
    },
  };
}

// __Host- exige Secure, Path=/ et aucun Domain : le cookie ne peut pas être posé ni lu par un sous-domaine.
export function cookieSession(nom, jeton, { maxAgeS, secure }) {
  return `${nom}=${jeton}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeS}${secure ? '; Secure' : ''}`;
}
export function cookieEfface(nom, { secure }) {
  return `${nom}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure ? '; Secure' : ''}`;
}
