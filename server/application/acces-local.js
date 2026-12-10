// Accès local (#811) : cookie Secure, hôtes et relais d’administration, modes sans mot de passe réservés au poste local,
// proxy de confiance et HTTPS. Le réglage « sans mot de passe » est un état modifiable détenu ici.
import { readFileSync, unlinkSync } from 'node:fs';
import { listeAutorisee, configurerHsts } from '../securite.js';

export function creerAccesLocal({ env, role, roleDemande, journal, chemins, diagnostic, opts }) {
  const cookieSecurise = env.COOKIE_SECURE === '1';
  const hotesAdmin = (env.HOTES_ADMIN || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const relaisAdminRequis = role !== 'public' && env.ADMIN_PROXY_AUTORISES !== undefined;
  const relaisAdmin = listeAutorisee(env.ADMIN_PROXY_AUTORISES);
  if (relaisAdminRequis && (!relaisAdmin.size || !hotesAdmin.length || !cookieSecurise || env.EXIGER_2FA === '0')) {
    throw Object.assign(new Error('Le relais administratif exige des pairs et des hôtes explicites, le cookie Secure et la double authentification.'),
      { code: 'IPORTAIL_PROXY_CONFIGURATION' });
  }
  const signeProduction = env.NODE_ENV === 'production' || env.COOKIE_SECURE === '1' || env.TRUST_PROXY === '1' || roleDemande === 'public';
  // L’image de production refuse les deux modes sans mot de passe, même sans signal émis par un proxy.
  const sansAuth = env.AUTH_DESACTIVEE === '1';
  if (sansAuth && signeProduction) throw new Error('AUTH_DESACTIVEE=1 est interdit en production.');
  if (sansAuth) journal('[admin] ⚠ MODE ESSAI : mot de passe DÉSACTIVÉ. Accès limité au poste local.');
  const modeEssai = env.DEV === '1' && !signeProduction
    && ['prive', 'tout'].includes(roleDemande);
  const boucleLocale = (adresse) => ['127.0.0.1', '::1'].includes(String(adresse).replace(/^::ffff:/, ''));
  const connexionDirecteLocale = (req) => boucleLocale(req.socket.remoteAddress)
    && !Object.keys(req.headers).some((nom) => /^(?:forwarded$|x-forwarded-|x-real-ip$|cf-)/.test(nom));
  const connexionLocale = (req) => connexionDirecteLocale(req)
    && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? '');
  const fichierOuvert = chemins.modeLocal;
  const essaiLocal = (req) => modeEssai && connexionLocale(req);
  const lireOuvert = () => { try { return modeEssai && JSON.parse(readFileSync(fichierOuvert, 'utf8')).actif === true; } catch { return false; } };
  if (role !== 'public' && signeProduction) { try { unlinkSync(fichierOuvert); } catch { /* absent : rien à retirer */ } }   // en production, un ancien réglage « sans mot de passe » ne doit jamais se réactiver tout seul
  let ouvertPersistant = lireOuvert();
  if (ouvertPersistant) journal('[admin] ⚠ Mot de passe désactivé par réglage (poste local seulement).');
  // L’exception locale existante s’applique de la même façon aux routes et à leurs modules.
  function modeLocalPermis(req, ecriture = false) {
    if (!connexionLocale(req)) return false;
    if (sansAuth) return true;
    return ouvertPersistant && (!ecriture || Boolean(req.headers.origin));
  }
  // Ce choix de navigateur permet de rester visiteur après une déconnexion sur un portail local ouvert.
  const choixVisiteurLocal = req => /(?:^|;\s*)nexus_visiteur_local=1(?:;|$)/.test(req.headers.cookie || '');
  const accesLocalSansMotDePasse = (req, ecriture = false) => modeLocalPermis(req, ecriture) && !choixVisiteurLocal(req);
  const proxyFiable = env.TRUST_PROXY === '1';
  const autorises = listeAutorisee(env.PROXY_AUTORISES);
  const installationSurHttps = (req) => Boolean(req.socket.encrypted)
    || (proxyFiable && autorises.has(String(req.socket.remoteAddress || '').toLowerCase().replace(/^::ffff:/, ''))
      && req.headers['x-forwarded-proto'] === 'https');
  // Sans liste d'adresses de confiance (comportement voulu, testé), l'adresse transmise est ignorée : à corriger en production, sinon 5 échecs de n'importe qui bloquent aussi le propriétaire.
  if (proxyFiable && autorises.size === 0) diagnostic.evenement('proxy_confiance_absente');
  configurerHsts(cookieSecurise);
  const production = env.NODE_ENV === 'production';
  const codeDansFichier = production || !opts.journal;
  return {
    cookieSecurise, hotesAdmin, relaisAdminRequis, relaisAdmin, sansAuth, boucleLocale, connexionDirecteLocale,
      connexionLocale, fichierOuvert, essaiLocal, modeLocalPermis, choixVisiteurLocal, accesLocalSansMotDePasse, proxyFiable,
      autorises, installationSurHttps, production, codeDansFichier,
    get ouvertPersistant() { return ouvertPersistant; },
    set ouvertPersistant(actif) { ouvertPersistant = actif; },
  };
}
