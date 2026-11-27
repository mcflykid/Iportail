import { validerDefinition, adresseValide } from './validation.js';
import { creerCatalogue } from './catalogue.js';
import { requeteJson, requeteJsonSession, ouvrirSession, ouvrirSessionEntete } from './transport.js';
import { definitions as definitionsNatives } from './definitions.js';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function chercher(objet, chemin) {
  let valeur = objet;
  for (const cle of chemin.split('.')) {
    if (valeur === null || typeof valeur !== 'object' || !Object.hasOwn(valeur, cle)) return undefined;
    valeur = valeur[cle];
  }
  return valeur;
}
function nombre(v) { return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null; }
function calculer(reponse, calcul) {
  const valeur = calcul.chemin === '@' ? reponse : chercher(reponse, calcul.chemin);
  if (calcul.type === 'longueur') return Array.isArray(valeur) || typeof valeur === 'string' ? valeur.length : null;
  if (calcul.type === 'compte') return valeur && typeof valeur === 'object' ? Object.keys(valeur).length : typeof valeur === 'number' && Number.isFinite(valeur) && valeur >= 0 ? valeur : null;
  if (calcul.type === 'indicateur') return typeof valeur === 'boolean' ? Number(valeur) : null;
  if (calcul.type === 'somme') {
    if (!Array.isArray(valeur)) return null;
    if (calcul.propriete) {
      const valeurs = valeur.map((v) => nombre(chercher(v, calcul.propriete)));
      if (valeurs.includes(null)) return null;
      return valeurs.reduce((total, v) => total + v, 0);
    }
    return valeur.reduce((total, v) => total + (nombre(v) ?? 0), 0);
  }
  if (calcul.type === 'compte-si') return Array.isArray(valeur) ? valeur.filter((item) => calcul.conditions.every((condition) => chercher(item, condition.chemin) === condition.egal)).length : null;
  return null;
}
function valeurChamp(reponse, champ, secrets = []) {
  const valeur = champ.calcul ? calculer(reponse, { ...champ.calcul, chemin: champ.calcul.chemin ?? champ.chemin }) : (chercher(reponse, champ.chemin) ?? (champ.cheminSecours ? chercher(reponse, champ.cheminSecours) : undefined));
  if (champ.format === 'texte' || champ.format === 'etat') {
    if (typeof valeur !== 'string') return null;
    const texte = valeur.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
    if (secrets.some((secret) => secret && texte.includes(secret))) return null;
    return texte || null;
  }
  const n = nombre(valeur);
  if (n === null) return null;
  if (secrets.some((secret) => String(n) === secret)) return null;
  if (champ.format === 'pourcentage' && n > 100) return null;
  return champ.format === 'duree' ? Math.round(n) : champ.format === 'pourcentage' ? Math.round(n * 10) / 10 : n;
}
function erreurIndisponible() { return Object.assign(new Error('Service indisponible'), { statut: 503 }); }
const UNITES = { pourcentage: '%', octets: 'o', 'octets-par-seconde': 'o/s', 'octets/s': 'o/s', duree: 's' };
const uniteChamp = (champ) => champ.unite ?? UNITES[champ.format];

export function creerMoteur({ dossierDefinitions, definitions = [], env = process.env, journal = () => {}, resoudre, lireJson = requeteJson } = {}) {
  const dossierStockage = dossierDefinitions ?? join(env.DATA_DIR || resolve(fileURLToPath(new URL('../../data/runtime', import.meta.url))), 'catalogue');
  const catalogue = creerCatalogue({ dossier: dossierStockage, definitionsInitiales: [...definitionsNatives, ...definitions] });
  return {
    catalogue,
    async lire(id, { adresse, acces = {} } = {}) {
      try {
        const def = await catalogue.lire(id);
        if (!def) throw new Error('service absent');
        const url = adresse ?? def.adresseParDefaut ?? env[`BOUTIQUE_${id.toUpperCase()}_URL`];
        if (!adresseValide(url)) throw new Error('adresse absente ou invalide');
        const signal = AbortSignal.timeout(4000);
        const enTetes = {};
        const secretValide = (id) => {
          const v = acces[id];
          if (typeof v !== 'string' || !v.trim() || v.length > 2048 || /[\r\n\u0000]/.test(v)) throw new Error('accès absent');
          return v;
        };
        const valeursSensibles = [url, ...def.acces.filter((champ) => champ.secret).map(({ id }) => acces[id])]
          .filter((v) => typeof v === 'string' && v.length > 0);
        let lire = lireJson;
        let cookie;
        const connexion = def.connexion;
        if (connexion.type === 'entete-cle') enTetes[connexion.entete] = secretValide(connexion.champ);
        else if (connexion.type === 'bearer') enTetes.authorization = `Bearer ${secretValide(connexion.champ)}`;
        else if (connexion.type === 'basic') {
          const identifiant = secretValide(connexion.champUtilisateur), motDePasse = secretValide(connexion.champMotDePasse);
          enTetes.authorization = `Basic ${Buffer.from(`${identifiant}:${motDePasse}`, 'utf8').toString('base64')}`;
        } else if (connexion.type === 'session-identifiants') {
          const utilisateur = secretValide(connexion.champUtilisateur), motDePasse = secretValide(connexion.champMotDePasse);
          const base = new URL(url);
          cookie = await ouvrirSession(`${base.origin}/`, { originesAutorisees: [base.origin], resoudre, signal, certificatLocal: connexion.certificatLocal === true,
            cheminConnexion: connexion.cheminConnexion, cookie: connexion.cookie, nomChampUtilisateur: connexion.nomChampUtilisateur,
            nomChampMotDePasse: connexion.nomChampMotDePasse, utilisateur, motDePasse });
          enTetes.cookie = cookie;
          lire = requeteJsonSession;
        } else if (connexion.type === 'session-entete') {
          const motDePasse = secretValide(connexion.champMotDePasse);
          const base = new URL(url);
          const session = await ouvrirSessionEntete(`${base.origin}/`, { originesAutorisees: [base.origin], resoudre, signal,
            certificatLocal: connexion.certificatLocal === true, cheminConnexion: connexion.cheminConnexion,
            nomChampMotDePasse: connexion.nomChampMotDePasse, cheminJeton: connexion.cheminJeton,
            entete: connexion.entete, motDePasse, nomChampUtilisateur: connexion.nomChampUtilisateur,
            utilisateur: connexion.champUtilisateur ? secretValide(connexion.champUtilisateur) : undefined });
          enTetes[session.entete] = connexion.bearer ? `Bearer ${session.jeton}` : session.jeton;
          valeursSensibles.push(session.jeton);
        }
        const reponses = new Map();
        await Promise.all(def.requetes.map(async (req) => {
          const base = new URL(url);
          const chemin = req.chemin.split('?', 1)[0].replace(/\{([a-z][a-z0-9-]*)\}/g, (_, id) => {
            const valeur = acces[id];
            if (typeof valeur !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(valeur)) throw new Error('Segment invalide');
            return valeur;
          });
          base.pathname = base.pathname.replace(/\/$/, '') + chemin;
          const query = req.chemin.includes('?') ? req.chemin.slice(req.chemin.indexOf('?')) : '';
          base.search = query;
          base.hash = '';
          reponses.set(req.id, await lire(base.href, { resoudre, delai: 3500, limite: 1024 * 1024, headers: req.ocs ? { ...enTetes, 'ocs-apirequest': 'true' } : enTetes, signal,
            originesAutorisees: [base.origin], certificatLocal: connexion.certificatLocal === true }));
        }));
        const valeurs = def.champs.map((champ) => {
          const valeur = valeurChamp(reponses.get(champ.requete), champ, valeursSensibles);
          if (valeur === null) throw new Error('mesure invalide');
          const unite = uniteChamp(champ);
          return [champ.libelle, valeur, ...(unite ? [unite] : [])];
        });
        let liste;
        if (def.liste) {
          const lignes = chercher(reponses.get(def.liste.requete), def.liste.chemin);
          if (!Array.isArray(lignes)) throw new Error('liste invalide');
          liste = {
            champs: def.liste.champs.map((champ) => ({ libelle: champ.libelle, format: champ.format, ...(uniteChamp(champ) ? { unite: uniteChamp(champ) } : {}) })),
            elements: lignes.slice(0, def.liste.limite ?? 10).map((ligne) => def.liste.champs.map((champ) => {
              const valeur = valeurChamp(ligne, champ, valeursSensibles);
              return valeur === null ? '—' : valeur;
            })),
          };
        }
        return { valeurs, ...(liste ? { liste } : {}), demo: false };
      } catch {
        try { journal(`[catalogue] Lecture indisponible pour ${String(id).replace(/[^a-z0-9-]/gi, '').slice(0, 40)}.`); } catch { /* Le journal ne bloque pas une réponse d'erreur. */ }
        throw erreurIndisponible();
      }
    },
  };
}
