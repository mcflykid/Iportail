// Un verrou par racine logique, partagé entre les activations successives de la même app.
import { opendir, lstat, realpath } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { setTimeout as patienter } from 'node:timers/promises';
import { verrouQuotaModule } from '../stockage/verrou-volume.js';
import { montagesSousVolume } from '../stockage/confinement-volume.js';
import { racinesDonneesModule } from '../chemins-donnees.js';

const PLAFOND = 256 * 1024 * 1024;
const MAX_ENTREES = 10_000;
const operations = new Map();
const depassement = () => Object.assign(new Error('Plafond de stockage atteint.'), { code: 'QUOTA_MODULE' });

const refus = () => Object.assign(new Error('Racine de stockage invalide.'), { code: 'OUTIL_REFUSE' });

async function mesurerChemin(chemin, volume, info) {
  if (++volume.entrees > MAX_ENTREES) throw depassement();
  info ??= await lstat(chemin);
  if (info.dev !== volume.dev || volume.montages.has(chemin)) throw refus();
  if (!info.isDirectory()) return info.isFile() ? info.size : 0;
  let octets = 0;
  for await (const entree of await opendir(chemin)) octets += await mesurerChemin(join(chemin, entree.name), volume);
  return octets;
}

async function mesurerRacines(racine, chemins) {
  const support = await lstat(racine);
  if (!support.isDirectory()) throw refus();
  const canonique = await realpath(racine);
  chemins = chemins.map(chemin => join(canonique, relative(racine, chemin)));
  racine = canonique;
  const volume = { entrees: 0, dev: support.dev, montages: montagesSousVolume(racine) };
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
      for await (const entree of await opendir(racine)) {
        if (entree.isFile() && (entree.name === basename(chemin) + '.tmp' ||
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

export function quotaModule(dossierDonnees, id, { env, journal }) {
  const racine = resolve(dossierDonnees);
  const chemins = racinesDonneesModule(racine, id);
  const valeur = env?.['MODULE_' + id.toUpperCase().replaceAll('-', '_') + '_PLAFOND_OCTETS'];
  const plafond = valeur === undefined || valeur === '' ? PLAFOND : Number(valeur);
  if (!Number.isSafeInteger(plafond) || plafond <= 0 || plafond > PLAFOND) throw new Error('Plafond de module invalide.');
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
