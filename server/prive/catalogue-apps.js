// Catalogue des apps : installation, activation et désactivation des modules.
//
// Principes (voir docs/catalogue-apps.md) :
// - le code exécutable vient toujours de l’image : /app/modules (intégré) ou /app/distribution (collection immuable) ;
// - le volume de données ne reçoit qu’un fichier d’état (modules-catalogue.json), jamais de code ;
// - « installer » enregistre un paquet distribué et vérifié, puis le charge ; « désactiver » masque sans rien effacer ;
// - MODULES_DESACTIVES reste prioritaire : le catalogue ne peut pas réactiver ce que le serveur a coupé ;
// - aucun succès n’est annoncé avant la relecture de l’état effectif.
import { retirerLecturesModule } from '../lectures-modules.js';
import { demarrerModule, ecarterModule } from './demarrage-module.js';
import { quotaModule } from './quota-module.js';
import { cheminsDonnees } from '../chemins-donnees.js';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { identifiantModuleValide, lireManifestesModules } from './modules.js';
import { CLE_CATALOGUE, ecrireCatalogueCoffre, INITIALISATION_APPS, lireCatalogueEncode, MIGRATION_HP } from './catalogue-coffre.js';

import { versionAuMoins } from './version-modules.js';
export { versionAuMoins };

const LIMITE_FICHIERS = 2000;
const LIMITE_OCTETS = 20 * 1024 * 1024;

// Empreinte d’un dossier de paquet : chemins triés et contenu. Liens symboliques et fichiers spéciaux sont refusés.
function inspecterDossier(dossier, calculerEmpreinte = true) {
  if (!lstatSync(dossier).isDirectory()) throw new Error('type-interdit');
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
      if (calculerEmpreinte) lignes.push(relatif + '\0' + createHash('sha256').update(readFileSync(complet)).digest('hex'));
    }
  };
  parcourir(dossier, '');
  return { octets, empreinte: calculerEmpreinte ? createHash('sha256').update(lignes.join('\n')).digest('hex') : null };
}

export function empreinteDossierSync(dossier) {
  return inspecterDossier(dossier).empreinte;
}
// Version asynchrone : cède la main avant le calcul pour que l’état « en cours » reste observable.
async function inspecterPaquet(dossier) {
  await new Promise((fin) => setImmediate(fin));
  return inspecterDossier(dossier);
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

// Une app indispensable (le cœur) ne reste jamais désactivée par le catalogue : seul MODULES_DESACTIVES peut la couper.
// L’état corrigé est réécrit à la prochaine opération du catalogue.
function sansIndispensables(etat, manifestes) {
  if (!manifestes) return etat;
  const desactives = etat.desactives.filter((id) => manifestes.get(id)?.fiche?.indispensable !== true);
  return desactives.length === etat.desactives.length ? etat : { ...etat, desactives };
}

function lireEtat(fichier, journal, coffre) {
  try {
    const brut = coffre && !existsSync(fichier) ? lireCatalogueEncode(coffre.lire(CLE_CATALOGUE)) ?? {}
      : JSON.parse(readFileSync(fichier, 'utf8'));
    const ids = (liste) => [...new Set((Array.isArray(liste) ? liste : []).filter((id) => typeof id === 'string' && identifiantModuleValide(id)))];
    return { version: 1, rev: Number.isInteger(brut.rev) ? brut.rev : 0, installes: ids(brut.installes), desactives: ids(brut.desactives), migrations: ids(brut.migrations) };
  } catch (erreur) {
    if (erreur.code !== 'ENOENT') journal('[catalogue] État des modules illisible : valeurs par défaut utilisées.');
    return { version: 1, rev: 0, installes: [], desactives: [], migrations: [] };
  }
}

// État lu au démarrage : permet à l’application de ne pas charger un module désactivé ou d’ajouter les paquets installés.
export function lireEtatCatalogue(dossierDonnees, journal, { hpDeplace = false, coffre, manifestes } = {}) {
  const { catalogueModules: fichier, disposition, auth, appareilsConfiance, modeLocal, supervision } = cheminsDonnees(dossierDonnees);
  const etat = sansIndispensables(lireEtat(fichier, journal, coffre), manifestes);
  const migrerHp = hpDeplace && !etat.migrations.includes(MIGRATION_HP);
  const choixEnregistres = coffre?.lire(CLE_CATALOGUE) !== undefined;
  const installationExistante = [fichier, disposition, auth, appareilsConfiance, modeLocal, supervision].some(chemin => existsSync(chemin));
  const initialiser = manifestes && !installationExistante && !choixEnregistres;
  if (!initialiser && !migrerHp) return etat;

  // Volume neuf : seul le cœur (apps indispensables) reste actif, avec l’App Store qui permet de choisir les autres.
  // L’App Store reste désactivable ensuite : Réglages > Apps garde le même catalogue.
  const desactives = initialiser ? [...manifestes].filter(([id, meta]) => id !== 'appstore' && !meta.fiche.indispensable)
    .map(([id]) => id).sort() : etat.desactives;
  const migrations = [...etat.migrations];
  if (migrerHp) migrations.push(MIGRATION_HP);
  if (initialiser) migrations.push(INITIALISATION_APPS);
  const suivant = {
    ...etat, rev: etat.rev + 1, migrations, desactives,
    installes: migrerHp && installationExistante && !choixEnregistres
      ? [...new Set([...etat.installes, 'hp'])] : etat.installes,
  };
  const temporaire = fichier + '.' + randomUUID() + '.tmp';
  try {
    if (coffre && !existsSync(fichier)) {
      ecrireCatalogueCoffre(coffre, dossierDonnees, suivant);
      return suivant;
    }
    // Un ancien état illisible reste disponible pour réparation. HP peut quand même être servi dans le registre.
    if (existsSync(fichier)) JSON.parse(readFileSync(fichier, 'utf8'));
    writeFileSync(temporaire, JSON.stringify(suivant, null, 2), { flag: 'wx', mode: 0o600 });
    renameSync(temporaire, fichier);
  } catch {
    journal('[catalogue] État initial ou migration non enregistré, réessai au prochain démarrage.');
  } finally {
    try { rmSync(temporaire, { force: true }); } catch { /* L’état actif reste au chemin standard. */ }
  }
  return suivant;
}

const ERREURS = {
  inconnu: [404, 'Cette app n’existe pas dans le catalogue.'],
  'deja-integre': [409, 'Cette app est déjà intégrée à l’image.'],
  'non-installee': [409, 'Installez d’abord cette app.'],
  serveur: [409, 'Cette app est désactivée par la configuration du serveur (MODULES_DESACTIVES).'],
  indispensable: [409, 'Cette app est indispensable et ne peut pas être désactivée.'],
  'operation-en-cours': [409, 'Une opération est déjà en cours dans le catalogue.'],
  'deja-installee': [409, 'Désinstallez d’abord cette app.'],
  'donnees-protegees': [409, 'La suppression des données n’est pas proposée pour cette app.'],
  'effacement-impossible': [500, 'Les réglages de cette app n’ont pas pu être supprimés.'],
  'paquet-absent': [409, 'Le paquet n’est pas présent dans cette image.'],
  integrite: [409, 'Le contenu du paquet ne correspond pas au catalogue de distribution.'],
  incompatible: [409, 'Cette app demande une version plus récente d’Iportail.'],
  invalide: [409, 'Le manifeste du paquet est invalide.'],
  'echec-chargement': [500, 'L’app n’a pas pu être chargée ; rien n’a été enregistré.'],
  ecriture: [500, 'L’état n’a pas pu être enregistré ; rien n’a été modifié.'],
};
const erreurCatalogue = (code, details = {}) => ({ ok: false, code, statut: ERREURS[code][0], erreur: ERREURS[code][1], ...details });

// `distribution` et `manifestesDistribues` peuvent être fournis par l’appelant qui les a déjà lus au démarrage.
export function creerCatalogueApps({ dossierDonnees, racineModules, racineDistribution, env = {}, journal = () => {}, versionPortail, coffre,
  modules, manifestes, creerInstance, etatInitial, lireEtatStockage, distribution = lireDistribution(racineDistribution, journal),
  manifestesDistribues = racineDistribution ? lireManifestesModules(racineDistribution) : new Map() }) {
  const { catalogueModules: fichierEtat, modules: racineReglages } = cheminsDonnees(dossierDonnees);
  const desactivesServeur = new Set((env.MODULES_DESACTIVES || '').split(',').map((id) => id.trim()).filter(Boolean));
  const integres = lireManifestesModules(racineModules);
  const inactifs = new Map();               // instances retirées à chaud : réactivables sans redémarrage
  const operations = new Map();
  const taillesIntegrees = new Map([...integres].map(([id, meta]) => {
    try { return [id, inspecterDossier(meta.dossier, false).octets]; }
    catch { return [id, null]; }
  }));
  let etat = sansIndispensables(etatInitial ?? lireEtat(fichierEtat, journal, coffre), integres);
  let valeurInitiale = coffre?.lire(CLE_CATALOGUE);

  const fiche = (id) => (integres.get(id) ?? manifestesDistribues.get(id))?.fiche;
  const estIntegre = (id) => integres.has(id);
  const estInstalle = (id) => estIntegre(id) || etat.installes.includes(id);
  const voulu = (id) => estInstalle(id) && !etat.desactives.includes(id) && !desactivesServeur.has(id);
  const effectif = (id) => modules.has(id);

  function ecrire(suivant) {
    const prochain = { ...suivant, rev: etat.rev + 1 };
    if (coffre && !existsSync(fichierEtat)) {
      if (coffre.lire(CLE_CATALOGUE) !== valeurInitiale) throw new Error('Redémarrage requis après import du catalogue.');
      ecrireCatalogueCoffre(coffre, dossierDonnees, prochain);
      valeurInitiale = coffre.lire(CLE_CATALOGUE);
    } else {
      mkdirSync(dossierDonnees, { recursive: true, mode: 0o700 });
      const tmp = fichierEtat + '.tmp';
      writeFileSync(tmp, JSON.stringify(prochain, null, 2), { mode: 0o600 });
      renameSync(tmp, fichierEtat);
    }
    etat = prochain;
  }

  // Un paquet est acceptable s’il figure au catalogue de l’image, si son contenu correspond à l’empreinte et s’il est compatible.
  async function verifierPaquet(id) {
    const paquet = distribution.get(id), meta = manifestesDistribues.get(id);
    if (!paquet || !existsSync(paquet.dossier)) return { ok: false, code: 'paquet-absent' };
    if (!meta) return { ok: false, code: 'invalide' };
    const minimum = meta.fiche?.iportailMin;
    if (minimum && !versionAuMoins(versionPortail, minimum)) return { ok: false, code: 'incompatible', minimum };
    let contenu;
    try { contenu = await inspecterPaquet(paquet.dossier); } catch { return { ok: false, code: 'integrite' }; }
    return contenu.empreinte === paquet.sha256 ? { ok: true, octets: contenu.octets } : { ok: false, code: 'integrite' };
  }

  const dependantsActifs = (id) => [...modules.keys()].filter((autre) => autre !== id && (fiche(autre)?.dependances ?? []).includes(id));
  const dependancesManquantes = (id) => (fiche(id)?.dependances ?? []).filter((d) => !effectif(d));

  function preparerModule(id) {
    const reprise = inactifs.get(id);
    if (reprise) return reprise;
    const meta = manifestes.get(id) ?? manifestesDistribues.get(id);
    if (!meta) return null;
    try { return creerInstance(id, meta); } catch { return null; }
  }

  async function publierModule(id, instance, prochainEtat) {
    if (instance) {
      modules.set(id, instance);
      inactifs.delete(id);
      if (!await demarrerModule(modules, id, instance, journal)) return erreurCatalogue('echec-chargement');
    }
    try { if (prochainEtat) ecrire(prochainEtat); }
    catch {
      if (instance) await ecarterModule(modules, id, instance);
      return erreurCatalogue('ecriture');
    }
    if (instance) manifestes.set(id, manifestes.get(id) ?? manifestesDistribues.get(id));
    return null;
  }

  // Motif d’indisponibilité lisible : une app absente ou incompatible n’affiche aucune action.
  function motif(id, verification) {
    if (desactivesServeur.has(id)) return { code: 'serveur', texte: 'Désactivée par la configuration du serveur (MODULES_DESACTIVES).' };
    if (estIntegre(id)) {
      const minimum = integres.get(id).fiche.iportailMin;
      return minimum && !versionAuMoins(versionPortail, minimum)
        ? { code: 'incompatible', texte: `Demande Iportail ${minimum} ou plus récent.` } : null;
    }
    if (verification.ok) return null;
    return { code: verification.code, texte: ({
      'paquet-absent': 'Le paquet n’est pas présent dans cette image Iportail.',
      integrite: 'Le contenu du paquet ne correspond pas au catalogue : installation refusée.',
      incompatible: `Demande Iportail ${verification.minimum} ou plus récent.`,
      invalide: 'Le manifeste du paquet est invalide.',
    })[verification.code] };
  }

  // L’effacement ne peut atteindre qu’un fichier réservé au module, jamais un chemin fourni par la requête.
  function fichierReglages(id) {
    const dossier = join(racineReglages, id);
    const fichier = join(dossier, 'reglages.json');
    try {
      if (![racineReglages, dossier].every((chemin) => lstatSync(chemin).isDirectory())) return null;
      return lstatSync(fichier).isFile() ? fichier : null;
    } catch (erreur) {
      if (erreur.code === 'ENOENT') return null;
      throw erreur;
    }
  }

  async function entree(id, session, confirmee = false) {
    const f = fiche(id) ?? {};
    const integre = estIntegre(id);
    // Entrée référencée sans manifeste lisible : portée la plus restrictive, aucune action possible.
    const meta = integres.get(id) ?? manifestesDistribues.get(id) ?? { portee: 'privee', sessionReelle: true };
    const verification = integre ? null : await verifierPaquet(id);
    const bloquees = voulu(id) ? dependancesManquantes(id) : [];
    const m = motif(id, verification) ?? (bloquees.length ? {
      code: 'dependance-inactive',
      texte: 'Dépendance inactive : ' + bloquees.map(dependance => fiche(dependance)?.nom ?? dependance).join(', ') + '.',
    } : null);
    let statut;
    if (m) statut = 'indisponible';
    else if (!estInstalle(id)) statut = 'disponible';
    else statut = voulu(id) ? 'active' : 'desactivee';
    const enAttente = estInstalle(id) && !m && voulu(id) && !effectif(id);
    const operation = confirmee ? null : operations.get(id) ?? null;
    const reel = Boolean(session);
    const actions = [];
    if (reel && !operation && statut === 'disponible') actions.push('installer');
    if (reel && !operation && statut === 'desactivee') actions.push('activer');
    if (reel && !operation && statut === 'active' && !f.indispensable) actions.push('desactiver');
    const accessible = effectif(id) && (meta.portee === 'publique' || session || !meta.sessionReelle);
    const etatStockage = reel && statut === 'active' && effectif(id) && lireEtatStockage?.(id);
    if (statut === 'active' && accessible) actions.push('ouvrir');
    if (reel && !operation && !integre && !f.indispensable && estInstalle(id)) actions.push('desinstaller');
    if (reel && !operation && verification?.ok && !estInstalle(id) && f.reglagesEffacables) {
      try { if (fichierReglages(id)) actions.push('supprimer-donnees'); } catch { /* volume inaccessible */ }
    }
    return {
      id, ...(f.iconeNative && { iconeNative: true }), sousTitre: f.sousTitre ?? '', aLaUne: f.aLaUne === true, nouveautes: f.nouveautes ?? [],
      acces: (meta.permissions ?? []).filter(permission => ['internet', 'reseau-local', 'coffre'].includes(permission)),
      donnees: f.donnees ?? [], emplacementDonnees: f.emplacementDonnees ?? '', accesReseau: f.accesReseau ?? [],
      iportailMin: f.iportailMin ?? null, taille: integre ? taillesIntegrees.get(id) : verification?.octets ?? null,
      installee: estInstalle(id), versionImage: versionPortail, nom: f.nom ?? id, description: f.description ?? '', categorie: f.categorie ?? 'Autres', version: f.version ?? null,
      portee: meta.portee, sessionReelle: meta.sessionReelle === true, prerequis: f.prerequis ?? [], dependances: f.dependances ?? [],
      widgets: f.widgets ?? [], indispensable: f.indispensable === true, origine: integre ? 'integre' : 'distribution',
      statut, motif: m, operation, actions, redemarrageRequis: enAttente, ...etatStockage,
      dependants: statut === 'active' ? dependantsActifs(id) : [],
    };
  }

  // Une app indisponible peut rester réactivable si seule la distribution la bloque : ses actions sont retirées.
  async function lister(session) {
    const ids = [...new Set([...integres.keys(), ...distribution.keys()])].sort();
    const entrees = [];
    for (const id of ids) entrees.push(await entree(id, session));
    return { rev: etat.rev, apps: entrees, distribution: distribution.size > 0 };
  }

  async function executer(id, nom, action) {
    if (!estIntegre(id) && !distribution.has(id)) return erreurCatalogue('inconnu');
    if (operations.size) return erreurCatalogue('operation-en-cours');
    operations.set(id, nom);
    try { return await action(); }
    finally { operations.delete(id); }
  }

  async function confirmer(id, details = {}) {
    return { ok: true, app: await entree(id, true, true), ...details };
  }

  async function installer(id) {
    return executer(id, 'installation', async () => {
      if (estIntegre(id)) return erreurCatalogue('deja-integre');
      if (desactivesServeur.has(id)) return erreurCatalogue('serveur');
      if (estInstalle(id)) return confirmer(id, { inchange: true });
      const verification = await verifierPaquet(id);
      if (!verification.ok) return erreurCatalogue(verification.code, verification.minimum ? { minimum: verification.minimum } : {});
      const manquantes = dependancesManquantes(id);   // installée et active
      if (manquantes.length) return { ...erreurCatalogue('non-installee'), erreur: 'Installez et activez d’abord : ' + manquantes.join(', ') + '.', dependances: manquantes };
      const instance = preparerModule(id);
      if (!instance) {
        journal('[catalogue] Chargement impossible pour ' + id + '.');
        return erreurCatalogue('echec-chargement');
      }
      const echec = await publierModule(id, instance, { ...etat, installes: [...etat.installes, id],
        desactives: etat.desactives.filter(x => x !== id) });
      if (echec) return echec;
      journal('[catalogue] ' + id + ' installé.');
      return confirmer(id);
    });
  }

  async function activer(id) {
    return executer(id, 'activation', async () => {
      if (!estInstalle(id)) return erreurCatalogue('non-installee');
      if (desactivesServeur.has(id)) return erreurCatalogue('serveur');
      const minimum = integres.get(id)?.fiche.iportailMin;
      if (minimum && !versionAuMoins(versionPortail, minimum)) return erreurCatalogue('incompatible', { minimum });
      if (voulu(id) && effectif(id)) return confirmer(id, { inchange: true });
      if (!estIntegre(id)) {
        const verification = await verifierPaquet(id);
        if (!verification.ok) return erreurCatalogue(verification.code);
      }
      const manquantes = dependancesManquantes(id);
      if (manquantes.length) return { ...erreurCatalogue('non-installee'), erreur: 'Activez d’abord : ' + manquantes.join(', ') + '.', dependances: manquantes };
      const redemarrageRequis = estIntegre(id) && !effectif(id) && !inactifs.has(id) && !manifestes.get(id)?.activationAChaud;
      const instance = effectif(id) || redemarrageRequis ? null : preparerModule(id);
      if (!effectif(id) && !redemarrageRequis && !instance) return erreurCatalogue('echec-chargement');
      const dejaVoulu = !etat.desactives.includes(id);
      const echec = await publierModule(id, instance, dejaVoulu ? null : { ...etat, desactives: etat.desactives.filter(x => x !== id) });
      if (echec) return echec;
      if (redemarrageRequis) {
        if (!dejaVoulu) journal('[catalogue] ' + id + ' réactivé : redémarrage requis.');
        return confirmer(id, { redemarrageRequis: true, ...(dejaVoulu ? { inchange: true } : {}) });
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
      if (instance) {
        inactifs.set(id, instance);
        modules.delete(id);
        retirerLecturesModule(instance);
        try { await (instance.suspendre ?? instance.arreter)?.call(instance); }
        catch { journal('[catalogue] Arrêt indisponible pour ' + id + '.'); }
      }
      journal('[catalogue] ' + id + ' désactivé.');
      return confirmer(id);
    });
  }

  async function desinstaller(id) {
    return executer(id, 'desinstallation', async () => {
      if (estIntegre(id)) return erreurCatalogue('deja-integre');
      if (fiche(id)?.indispensable) return erreurCatalogue('indispensable');
      if (!estInstalle(id)) return confirmer(id, { inchange: true });
      const dependants = dependantsActifs(id);
      if (dependants.length) return { ...erreurCatalogue('indispensable'), erreur: 'Désactivez d’abord : ' + dependants.join(', ') + '.', dependants };
      try {
        ecrire({ ...etat, installes: etat.installes.filter((x) => x !== id), desactives: etat.desactives.filter((x) => x !== id) });
      } catch { return erreurCatalogue('ecriture'); }
      const instance = modules.get(id) ?? inactifs.get(id);
      modules.delete(id);
      if (instance) {
        retirerLecturesModule(instance);
        try { await (instance.arreter ?? instance.suspendre)?.call(instance); }
        catch { journal('[catalogue] Arrêt indisponible pour ' + id + '.'); }
      }
      manifestes.delete(id);
      inactifs.delete(id);
      journal('[catalogue] ' + id + ' désinstallé.');
      return confirmer(id);
    });
  }

  async function supprimerDonnees(id) {
    return executer(id, 'effacement', async () => {
      if (estInstalle(id)) return erreurCatalogue('deja-installee');
      if (!fiche(id)?.reglagesEffacables || !manifestesDistribues.has(id)) return erreurCatalogue('donnees-protegees');
      const verification = await verifierPaquet(id);
      if (!verification.ok) return erreurCatalogue(verification.code);
      try {
        const fichier = fichierReglages(id);
        if (!fichier) return confirmer(id, { inchange: true });
        unlinkSync(fichier);
      } catch { return erreurCatalogue('effacement-impossible'); }
      journal('[catalogue] Réglages effacés pour ' + id + '.');
      return confirmer(id);
    });
  }

  let mesureEnCours;
  async function tailleDonnees(id) {
    const meta = integres.get(id) ?? manifestesDistribues.get(id);
    if (!meta || !estInstalle(id)) return null;
    // Un seul inventaire du volume à la fois, même si plusieurs fiches sont ouvertes.
    if (mesureEnCours) return mesureEnCours.id === id ? mesureEnCours.promesse : null;
    const promesse = (async () => {
      try {
        const { octets } = await quotaModule(dossierDonnees, id, { env }).mesurer();
        return octets || (meta.permissions?.includes('stockage') || meta.fiche?.reglagesEffacables ? 0 : null);
      } catch { return null; }
    })();
    mesureEnCours = { id, promesse };
    try { return await promesse; }
    finally { mesureEnCours = null; }
  }

  return { lister, tailleDonnees, installer, activer, desactiver, desinstaller, 'supprimer-donnees': supprimerDonnees };
}
