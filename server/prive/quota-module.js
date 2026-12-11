// Un verrou par racine logique, partagé entre les activations successives de la même app.
import { opendir, lstat, realpath } from 'node:fs/promises';
import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as patienter } from 'node:timers/promises';
import { verrouQuotaModule } from '../stockage/verrou-volume.js';
import { montagesSousVolume } from '../stockage/confinement-volume.js';
import { racinesDonneesModule } from '../chemins-donnees.js';

const PLAFOND = 256 * 1024 * 1024;
const MAX_ENTREES = 10_000;
const INTERVALLE = 60_000;
const ID_MODULE = /^[a-z][a-z0-9-]*$/;
const operations = new Map();
const depassement = () => Object.assign(new Error('Plafond de stockage atteint.'), { code: 'QUOTA_MODULE', statut: 507 });

const refus = () => Object.assign(new Error('Racine de stockage invalide.'), { code: 'OUTIL_REFUSE' });

async function mesurerChemin(chemin, volume, info, profondeur = 0) {
  if (++volume.entrees > MAX_ENTREES || volume.strict && profondeur > 64) throw depassement();
  let dossier;
  try {
    info ??= await lstat(chemin);
    if (info.dev !== volume.dev || volume.montages.has(chemin)) throw refus();
    if (volume.strict && !(info.isDirectory() || info.isFile() && info.nlink === 1)) throw refus();
    if (!info.isDirectory()) return info.isFile() ? info.size : 0;
    if (volume.strict && await realpath(chemin) !== chemin) throw refus();
    dossier = await opendir(chemin);
  } catch (e) {
    // Un producteur direct peut renommer son temporaire pendant le relevé.
    if (volume.strict && e.code === 'ENOENT') return 0;
    throw e;
  }
  let octets = 0;
  for await (const entree of dossier) {
    octets += await mesurerChemin(join(chemin, entree.name), volume, undefined, profondeur + 1);
  }
  return octets;
}

async function mesurerRacines(racine, chemins, strict = false) {
  const support = await lstat(racine);
  if (!support.isDirectory()) throw refus();
  const canonique = await realpath(racine);
  chemins = chemins.map(chemin => join(canonique, relative(racine, chemin)));
  racine = canonique;
  const volume = { entrees: 0, dev: support.dev, montages: montagesSousVolume(racine), strict };
  let octets = 0;
  for (const chemin of chemins) {
    let parent = racine, info;
    try {
      for (const partie of relative(racine, chemin).split(sep).slice(0, -1)) {
        parent = join(parent, partie);
        const dossier = await lstat(parent);
        if (!dossier.isDirectory() || dossier.dev !== volume.dev || volume.montages.has(parent)) throw refus();
      }
      info = await lstat(chemin);
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    // Une disparition en cours de parcours impose un nouvel inventaire avant toute écriture.
    if (info) octets += await mesurerChemin(chemin, volume, info);
    // Les anciens fichiers isolés ont leur temporaire à côté d’eux dans le volume.
    if (dirname(chemin) === racine && basename(chemin).endsWith('.json')) {
      let parcourues = 0;
      for await (const entree of await opendir(racine)) {
        if (strict && ++parcourues > MAX_ENTREES) throw depassement();
        if ((strict || entree.isFile()) && (entree.name === basename(chemin) + '.tmp' ||
          entree.name.startsWith('.' + basename(chemin) + '.') && entree.name.endsWith('.tmp'))) {
          octets += await mesurerChemin(join(racine, entree.name), volume);
        }
      }
    }
  }
  return { octets, entrees: volume.entrees };
}

// Le pic comprend tous les parents manquants et le fichier temporaire.
async function entreesAReserver(cible, racine) {
  let cout = 1;
  for (let dossier = dirname(cible); dossier !== racine; dossier = dirname(dossier)) {
    try { await lstat(dossier); break; }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    cout++;
  }
  return cout;
}

async function reserver(racine, id) {
  const fin = performance.now() + 2000;
  for (;;) {
    try { return verrouQuotaModule(racine, id); }
    catch (e) {
      if (![5, 6].includes(e.cause?.errcode) || performance.now() >= fin) throw e;
      await patienter(10);
    }
  }
}

function plafondModule(id, env) {
  if (typeof id !== 'string' || !ID_MODULE.test(id)) throw refus();
  const valeur = env?.['MODULE_' + id.toUpperCase().replaceAll('-', '_') + '_PLAFOND_OCTETS'];
  const plafond = valeur === undefined || valeur === '' ? PLAFOND : Number(valeur);
  if (!Number.isSafeInteger(plafond) || plafond <= 0 || plafond > PLAFOND) throw new Error('Plafond de module invalide.');
  return plafond;
}

function verifierChemins(racine, id, cibles) {
  const chemins = racinesDonneesModule(racine, id);
  const support = lstatSync(racine);
  if (!support.isDirectory()) throw refus();
  const canonique = realpathSync(racine);
  const montages = montagesSousVolume(canonique);
  for (const cible of cibles) {
    if (typeof cible !== 'string' || !isAbsolute(cible) || resolve(cible) !== cible ||
        !chemins.some(base => cible === base || cible.startsWith(base + sep))) throw refus();
    let chemin = canonique;
    const parties = relative(racine, cible).split(sep);
    for (const [i, partie] of parties.entries()) {
      chemin = join(chemin, partie);
      if (montages.has(chemin)) throw refus();
      const info = lstatSync(chemin, { throwIfNoEntry: false });
      if (!info) break;
      if (info.dev !== support.dev || !(info.isDirectory() || i === parties.length - 1 && info.isFile() && info.nlink === 1)) throw refus();
    }
  }
}

export function creerSuiviQuotas(dossierDonnees, { env, journal, producteursControles = [], horloge = () => performance.now() }) {
  const racine = resolve(dossierDonnees);
  const suivis = new Map();
  const controles = new Set(producteursControles);
  let boucle;
  function pour(id) {
    if (typeof id !== 'string' || !ID_MODULE.test(id)) throw refus();
    if (suivis.has(id)) return suivis.get(id);
    const abonnes = new Set();
    let etat, mesure, prochaine = -Infinity;
    async function relever() {
      let blocage;
      try {
        const plafond = plafondModule(id, env);
        const { octets } = await mesurerRacines(racine, racinesDonneesModule(racine, id), true);
        blocage = octets >= plafond ? 'plafond' : null;
      } catch (e) { blocage = e.code === 'QUOTA_MODULE' ? 'plafond' : 'indisponible'; }
      const change = etat !== blocage;
      etat = blocage;
      if (blocage && change) {
        const sujet = controles.has(id) ? 'Écritures suspendues pour ' : 'Problème de stockage pour ';
        journal?.('[modules] ' + sujet + id +
          (blocage === 'plafond' ? ' : plafond de stockage atteint.' : ' : stockage indisponible.'));
      }
      if (change) for (const notifier of abonnes) {
        try { notifier(etat); } catch { journal?.('[modules] Suivi du stockage indisponible pour ' + id + '.'); }
      }
      return etat;
    }
    const suivi = Object.freeze({
      etat: () => etat,
      actualiser() {
        if (mesure) return mesure;
        if (horloge() < prochaine) return Promise.resolve(etat);
        prochaine = horloge() + INTERVALLE;
        mesure = relever().finally(() => { mesure = undefined; });
        return mesure;
      },
      verifierChemins(...cibles) { verifierChemins(racine, id, cibles); },
      verifierEcriture(cible) {
        if (etat === 'plafond') throw depassement();
        if (etat !== null) throw refus();
        verifierChemins(racine, id, [cible]);
      },
      suivre(notifier) { abonnes.add(notifier); return () => abonnes.delete(notifier); },
    });
    suivis.set(id, suivi);
    return suivi;
  }
  function demarrer(idsActifs) {
    if (boucle) return;
    const courante = boucle = {};
    async function tourner() {
      for (const id of idsActifs()) {
        if (boucle !== courante) return;
        await pour(id).actualiser();
      }
      if (boucle === courante) courante.minuteur = setTimeout(tourner, INTERVALLE).unref();
    }
    void tourner();
  }
  function arreter() { clearTimeout(boucle?.minuteur); boucle = undefined; }
  function lireEtat(id) {
    const problemeStockage = pour(id).etat();
    if (problemeStockage) return { problemeStockage, ...(controles.has(id) && { ecrituresSuspendues: problemeStockage }) };
  }
  return { pour, lireEtat, demarrer, arreter };
}

export function quotaModule(dossierDonnees, id, { env, journal }) {
  const racine = resolve(dossierDonnees);
  const plafond = plafondModule(id, env);
  const chemins = racinesDonneesModule(racine, id);
  const cle = chemins[0];
  function observer(file, octets) {
    const alerte = octets >= plafond * 0.8 || file.alerte && octets >= plafond * 0.75;
    if (file.verrou && Boolean(alerte) !== file.alerte) {
      // Ce fichier de verrou est privé au quota. Son entier applicatif conserve le réarmement entre processus.
      file.verrou.exec(alerte ? 'PRAGMA user_version=1' : 'PRAGMA user_version=0');
      file.alerte = Boolean(alerte);
      file.modifie = true;
      if (alerte) journal?.('[modules] ⚠ Seuil de stockage atteint pour ' + id + '.');
    }
    return { octets, plafond, alerte: Boolean(alerte) };
  }
  async function serialiser(action, ecriture = true) {
    // Une rafale partage le verrou système et un seul inventaire. Après libération, une restauration
    // ou une écriture d’un autre processus sera comptée avant la prochaine réservation.
    let file = operations.get(cle);
    if (!file) {
      file = { fin: Promise.resolve(), attentes: 0 };
      operations.set(cle, file);
    }
    file.attentes++;
    const operation = file.fin.catch(() => {}).then(async () => {
      if (ecriture && !file.verrou) {
        file.verrou = await reserver(racine, id);
        file.alerte = file.verrou.prepare('PRAGMA user_version').get().user_version === 1;
        file.mesure = undefined;
      }
      return action(file);
    });
    file.fin = operation;
    try { return await operation; }
    finally {
      if (--file.attentes === 0) {
        operations.delete(cle);
        try { if (file.modifie) file.verrou.exec('COMMIT'); }
        finally { file.verrou?.close(); }
      }
    }
  }
  return {
    mesurer: () => serialiser(async file => observer(file, (await mesurerRacines(racine, chemins)).octets), false),
    ecrire: (cible, taille, remplacer) => serialiser(async file => {
      const mesure = file.mesure ??= await mesurerRacines(racine, chemins);
      observer(file, mesure.octets);
      // L’ancien fichier reste en place jusqu’au renommage du temporaire complet.
      if (taille > plafond - mesure.octets) throw depassement();
      const entrees = await entreesAReserver(resolve(cible), racine);
      if (entrees > MAX_ENTREES - mesure.entrees) throw depassement();
      file.mesure = undefined;
      const ancien = await remplacer();
      mesure.octets += taille - (ancien?.isFile() ? ancien.size : 0);
      mesure.entrees += entrees - (ancien ? 1 : 0);
      file.mesure = mesure;
      observer(file, mesure.octets);
    }),
    supprimer: action => serialiser(async file => {
      file.mesure = undefined;
      const supprime = await action();
      if (supprime && file.alerte) {
        try { observer(file, (await mesurerRacines(racine, chemins)).octets); }
        catch { /* La prochaine écriture devra refaire l’inventaire complet. */ }
      }
      return supprime;
    }),
  };
}
