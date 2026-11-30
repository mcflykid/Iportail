// Catalogue des apps : installation, activation et désactivation des modules.
//
// Principes (voir docs/catalogue-apps.md) :
// - le code exécutable vient toujours de l’image : /app/modules (intégré) ou /app/distribution (collection immuable) ;
// - le volume de données ne reçoit qu’un fichier d’état (modules-catalogue.json), jamais de code ;
// - « installer » enregistre un paquet distribué et vérifié, puis le charge ; « désactiver » masque sans rien effacer ;
// - MODULES_DESACTIVES reste prioritaire : le catalogue ne peut pas réactiver ce que le serveur a coupé ;
// - aucun succès n’est annoncé avant la relecture de l’état effectif.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { identifiantModuleValide, lireManifestesModules } from './modules.js';

const FICHIER_ETAT = 'modules-catalogue.json';
const LIMITE_FICHIERS = 2000;
const LIMITE_OCTETS = 20 * 1024 * 1024;

// Compare deux versions « 1.2.3 » ; une version illisible est traitée comme incompatible.
export function versionAuMoins(version, minimum) {
  const lire = (v) => /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? ''))?.slice(1).map(Number);
  const a = lire(version), b = lire(minimum);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

// Empreinte d’un dossier de paquet : chemins triés et contenu. Liens symboliques et fichiers spéciaux sont refusés.
export function empreinteDossierSync(dossier) {
  const lignes = [];
  let fichiers = 0, octets = 0;
  const parcourir = (chemin, prefixe) => {
    const entrees = readdirSync(chemin, { withFileTypes: true }).sort((x, y) => (x.name < y.name ? -1 : 1));
    for (const e of entrees) {
      const complet = join(chemin, e.name), relatif = prefixe + e.name;
      const info = lstatSync(complet);
      if (info.isDirectory()) { parcourir(complet, relatif + '/'); continue; }
      if (!info.isFile()) throw new Error('type-interdit');
      if (++fichiers > LIMITE_FICHIERS || (octets += info.size) > LIMITE_OCTETS) throw new Error('trop-volumineux');
      lignes.push(relatif + '\0' + createHash('sha256').update(readFileSync(complet)).digest('hex'));
    }
  };
  parcourir(dossier, '');
  return createHash('sha256').update(lignes.join('\n')).digest('hex');
}
// Version asynchrone : cède la main avant le calcul pour que l’état « en cours » reste observable.
export async function empreinteDossier(dossier) {
  await new Promise((fin) => setImmediate(fin));
  return empreinteDossierSync(dossier);
}

// Lit le catalogue de distribution livré dans l’image. Un fichier absent ou illisible équivaut à une collection vide.
export function lireDistribution(racine, journal = () => {}) {
  const paquets = new Map();
  if (!racine) return paquets;
  const fichier = join(racine, 'catalogue.json');
  if (!existsSync(fichier)) return paquets;
  let brut;
  try { brut = JSON.parse(readFileSync(fichier, 'utf8')); } catch { journal('[catalogue] Catalogue de distribution illisible.'); return paquets; }
  if (brut?.version !== 1 || !Array.isArray(brut.paquets)) { journal('[catalogue] Catalogue de distribution invalide.'); return paquets; }
  for (const p of brut.paquets) {
    if (!p || !identifiantModuleValide(p.id) || !/^[0-9a-f]{64}$/.test(p.sha256 ?? '') || typeof p.version !== 'string' || paquets.has(p.id)) continue;
    paquets.set(p.id, { id: p.id, version: p.version, sha256: p.sha256, dossier: join(racine, p.id) });
  }
  return paquets;
}

function lireEtat(fichier, journal) {
  try {
    const brut = JSON.parse(readFileSync(fichier, 'utf8'));
    const ids = (liste) => [...new Set((Array.isArray(liste) ? liste : []).filter((id) => typeof id === 'string' && identifiantModuleValide(id)))];
    return { version: 1, rev: Number.isInteger(brut.rev) ? brut.rev : 0, installes: ids(brut.installes), desactives: ids(brut.desactives) };
  } catch (erreur) {
    if (erreur.code !== 'ENOENT') journal('[catalogue] État des modules illisible : valeurs par défaut utilisées.');
    return { version: 1, rev: 0, installes: [], desactives: [] };
  }
}

// État lu au démarrage : permet à l’application de ne pas charger un module désactivé ou d’ajouter les paquets installés.
export function lireEtatCatalogue(dossierDonnees, journal) {
  return lireEtat(join(dossierDonnees, FICHIER_ETAT), journal);
}

const ERREURS = {
  inconnu: [404, 'Cette app n’existe pas dans le catalogue.'],
  'deja-integre': [409, 'Cette app est déjà intégrée à l’image.'],
  'non-installee': [409, 'Installez d’abord cette app.'],
  serveur: [409, 'Cette app est désactivée par la configuration du serveur (MODULES_DESACTIVES).'],
  indispensable: [409, 'Cette app est indispensable et ne peut pas être désactivée.'],
  'operation-en-cours': [409, 'Une opération est déjà en cours pour cette app.'],
  'paquet-absent': [409, 'Le paquet n’est pas présent dans cette image.'],
  integrite: [409, 'Le contenu du paquet ne correspond pas au catalogue de distribution.'],
  incompatible: [409, 'Cette app demande une version plus récente d’Iportail.'],
  invalide: [409, 'Le manifeste du paquet est invalide.'],
  'echec-chargement': [500, 'L’app n’a pas pu être chargée ; rien n’a été enregistré.'],
  ecriture: [500, 'L’état n’a pas pu être enregistré ; rien n’a été modifié.'],
};
export const erreurCatalogue = (code, details = {}) => ({ ok: false, code, statut: ERREURS[code][0], erreur: ERREURS[code][1], ...details });

export function creerCatalogueApps({ dossierDonnees, racineModules, racineDistribution, env = {}, journal = () => {}, versionPortail,
  modules, manifestes, creerInstance }) {
  const fichierEtat = join(dossierDonnees, FICHIER_ETAT);
  const desactivesServeur = new Set((env.MODULES_DESACTIVES || '').split(',').map((id) => id.trim()).filter(Boolean));
  const integres = lireManifestesModules(racineModules);
  const distribution = lireDistribution(racineDistribution, journal);
  const manifestesDistribues = racineDistribution ? lireManifestesModules(racineDistribution) : new Map();
  const inactifs = new Map();               // instances retirées à chaud : réactivables sans redémarrage
  const operations = new Map();              // id -> 'installation' | 'activation' | 'desactivation'
  let etat = lireEtat(fichierEtat, journal);

  const fiche = (id) => (integres.get(id) ?? manifestesDistribues.get(id))?.fiche;
  const estIntegre = (id) => integres.has(id);
  const estInstalle = (id) => estIntegre(id) || etat.installes.includes(id);
  const voulu = (id) => estInstalle(id) && !etat.desactives.includes(id) && !desactivesServeur.has(id);
  const effectif = (id) => modules.has(id);

  function ecrire(suivant) {
    mkdirSync(dossierDonnees, { recursive: true, mode: 0o700 });
    const tmp = fichierEtat + '.tmp';
    writeFileSync(tmp, JSON.stringify({ ...suivant, rev: etat.rev + 1 }, null, 2), { mode: 0o600 });
    renameSync(tmp, fichierEtat);
    etat = { ...suivant, rev: etat.rev + 1 };
  }

  // Un paquet est acceptable s’il figure au catalogue de l’image, si son contenu correspond à l’empreinte et s’il est compatible.
  async function verifierPaquet(id) {
    const paquet = distribution.get(id), meta = manifestesDistribues.get(id);
    if (!paquet || !existsSync(paquet.dossier)) return { ok: false, code: 'paquet-absent' };
    if (!meta) return { ok: false, code: 'invalide' };
    const minimum = meta.fiche?.iportailMin;
    if (minimum && !versionAuMoins(versionPortail, minimum)) return { ok: false, code: 'incompatible', minimum };
    let empreinte;
    try { empreinte = await empreinteDossier(paquet.dossier); } catch { return { ok: false, code: 'integrite' }; }
    return empreinte === paquet.sha256 ? { ok: true } : { ok: false, code: 'integrite' };
  }

  const dependantsActifs = (id) => [...modules.keys()].filter((autre) => autre !== id && (fiche(autre)?.dependances ?? []).includes(id));
  const dependancesManquantes = (id) => (fiche(id)?.dependances ?? []).filter((d) => !effectif(d));

  function charger(id) {
    const reprise = inactifs.get(id);
    if (reprise) { modules.set(id, reprise); inactifs.delete(id); return true; }
    const meta = manifestes.get(id) ?? manifestesDistribues.get(id);
    if (!meta) return false;
    try {
      const instance = creerInstance(id, meta);
      if (!instance) return false;
      manifestes.set(id, meta);
      modules.set(id, instance);
      return true;
    } catch { return false; }
  }

  // Motif d’indisponibilité lisible : une app absente ou incompatible n’affiche aucune action.
  async function motif(id) {
    if (desactivesServeur.has(id)) return { code: 'serveur', texte: 'Désactivée par la configuration du serveur (MODULES_DESACTIVES).' };
    if (estIntegre(id)) return null;
    const verification = await verifierPaquet(id);
    if (verification.ok) return null;
    return { code: verification.code, texte: ({
      'paquet-absent': 'Le paquet n’est pas présent dans cette image Iportail.',
      integrite: 'Le contenu du paquet ne correspond pas au catalogue : installation refusée.',
      incompatible: `Demande Iportail ${verification.minimum} ou plus récent.`,
      invalide: 'Le manifeste du paquet est invalide.',
    })[verification.code] };
  }

  async function entree(id, session) {
    const f = fiche(id) ?? {};
    const integre = estIntegre(id);
    // Entrée référencée sans manifeste lisible : portée la plus restrictive, aucune action possible.
    const meta = integres.get(id) ?? manifestesDistribues.get(id) ?? { portee: 'privee', sessionReelle: true };
    const bloquees = voulu(id) ? dependancesManquantes(id) : [];
    const m = await motif(id) ?? (bloquees.length ? {
      code: 'dependance-inactive',
      texte: 'Dépendance inactive : ' + bloquees.map(dependance => fiche(dependance)?.nom ?? dependance).join(', ') + '.',
    } : null);
    let statut;
    if (m) statut = 'indisponible';
    else if (!estInstalle(id)) statut = 'disponible';
    else statut = voulu(id) ? 'active' : 'desactivee';
    const enAttente = estInstalle(id) && !m && voulu(id) && !effectif(id);
    const operation = operations.get(id) ?? null;
    const reel = Boolean(session);
    const actions = [];
    if (reel && !operation && statut === 'disponible') actions.push('installer');
    if (reel && !operation && statut === 'desactivee') actions.push('activer');
    if (reel && !operation && statut === 'active' && !f.indispensable) actions.push('desactiver');
    const accessible = effectif(id) && (meta.portee === 'publique' || session || !meta.sessionReelle);
    if (statut === 'active' && accessible) actions.push('ouvrir');
    return {
      id, nom: f.nom ?? id, description: f.description ?? '', categorie: f.categorie ?? 'Autres', version: f.version ?? null,
      portee: meta.portee, sessionReelle: meta.sessionReelle === true, prerequis: f.prerequis ?? [], dependances: f.dependances ?? [],
      widgets: f.widgets ?? [], indispensable: f.indispensable === true, origine: integre ? 'integre' : 'distribution',
      statut, motif: m, operation, actions, redemarrageRequis: enAttente,
      dependants: statut === 'active' ? dependantsActifs(id) : [],
    };
  }

  // Une app indisponible peut rester réactivable si seule la distribution la bloque : ses actions sont retirées.
  async function lister(session) {
    const ids = [...new Set([...integres.keys(), ...distribution.keys()])].sort();
    const entrees = [];
    for (const id of ids) {
      const e = await entree(id, session);
      if (e.statut === 'indisponible') e.actions = e.actions.filter((a) => a === 'ouvrir');
      entrees.push(e);
    }
    return { rev: etat.rev, apps: entrees, distribution: distribution.size > 0 };
  }

  async function executer(id, nom, action) {
    if (!estIntegre(id) && !distribution.has(id)) return erreurCatalogue('inconnu');
    if (operations.has(id)) return erreurCatalogue('operation-en-cours');
    operations.set(id, nom);
    try { return await action(); }
    finally { operations.delete(id); }
  }

  async function confirmer(id, details = {}) {
    operations.delete(id);                   // l’état renvoyé doit proposer les actions suivantes, pas celles d’une opération en cours
    const apps = (await lister(true)).apps;
    return { ok: true, app: apps.find((a) => a.id === id), ...details };
  }

  async function installer(id) {
    return executer(id, 'installation', async () => {
      if (estIntegre(id)) return erreurCatalogue('deja-integre');
      if (desactivesServeur.has(id)) return erreurCatalogue('serveur');
      if (estInstalle(id) && effectif(id)) return confirmer(id, { inchange: true });
      const verification = await verifierPaquet(id);
      if (!verification.ok) return erreurCatalogue(verification.code, verification.minimum ? { minimum: verification.minimum } : {});
      const manquantes = (fiche(id)?.dependances ?? []).filter((d) => !effectif(d));   // installée et active
      if (manquantes.length) return { ...erreurCatalogue('non-installee'), erreur: 'Installez et activez d’abord : ' + manquantes.join(', ') + '.', dependances: manquantes };
      const precedent = etat;
      try { ecrire({ ...etat, installes: [...new Set([...etat.installes, id])], desactives: etat.desactives.filter((x) => x !== id) }); }
      catch { return erreurCatalogue('ecriture'); }
      if (!charger(id)) {
        try { ecrire({ ...precedent }); } catch { /* l’état d’origine reste lisible : le chargement a échoué avant tout usage */ }
        journal('[catalogue] Chargement impossible pour ' + id + '.');
        return erreurCatalogue('echec-chargement');
      }
      journal('[catalogue] ' + id + ' installé.');
      return confirmer(id);
    });
  }

  async function activer(id) {
    return executer(id, 'activation', async () => {
      if (!estInstalle(id)) return erreurCatalogue('non-installee');
      if (desactivesServeur.has(id)) return erreurCatalogue('serveur');
      if (voulu(id) && effectif(id)) return confirmer(id, { inchange: true });
      if (!estIntegre(id)) {
        const verification = await verifierPaquet(id);
        if (!verification.ok) return erreurCatalogue(verification.code);
      }
      const manquantes = dependancesManquantes(id);
      if (manquantes.length) return { ...erreurCatalogue('non-installee'), erreur: 'Activez d’abord : ' + manquantes.join(', ') + '.', dependances: manquantes };
      try { ecrire({ ...etat, desactives: etat.desactives.filter((x) => x !== id) }); } catch { return erreurCatalogue('ecriture'); }
      // Un module intégré non chargé au démarrage a besoin du redémarrage : son câblage se fait à l’ouverture du service.
      if (!effectif(id) && ((estIntegre(id) && !inactifs.has(id)) || !charger(id))) {
        journal('[catalogue] ' + id + ' réactivé : redémarrage requis.');
        return confirmer(id, { redemarrageRequis: true });
      }
      journal('[catalogue] ' + id + ' activé.');
      return confirmer(id);
    });
  }

  async function desactiver(id) {
    return executer(id, 'desactivation', async () => {
      if (!estInstalle(id)) return erreurCatalogue('non-installee');
      if (fiche(id)?.indispensable) return erreurCatalogue('indispensable');
      if (etat.desactives.includes(id) && !effectif(id)) return confirmer(id, { inchange: true });
      const dependants = dependantsActifs(id);
      if (dependants.length) return { ...erreurCatalogue('indispensable'), erreur: 'Désactivez d’abord : ' + dependants.join(', ') + '.', dependants };
      try { ecrire({ ...etat, desactives: [...new Set([...etat.desactives, id])] }); } catch { return erreurCatalogue('ecriture'); }
      const instance = modules.get(id);
      if (instance) { inactifs.set(id, instance); modules.delete(id); }
      journal('[catalogue] ' + id + ' désactivé.');
      return confirmer(id);
    });
  }

  return { lister, installer, activer, desactiver, etat: () => etat, modulesDistribuesInstalles: () => [...distribution.keys()].filter((id) => etat.installes.includes(id)),
    manifestesDistribues, distribution };
}
