import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { nombre } from './commun.js';

export const MAX_BAIES_SYNOLOGY = 32;
export const baieSynologyValide = (numero) => Number.isInteger(numero) && numero > 0 && numero <= MAX_BAIES_SYNOLOGY;

const ETATS_OK = new Set(['ok', 'passed', 'healthy', 'normal']);
const ETATS_ERREUR = new Set(['failed', 'failing', 'bad', 'error', 'critical', 'crashed']);
const ETATS_VIDES = new Set(['empty', 'not_present']);

async function lireSqlite(fichier, lire) {
  const { DatabaseSync } = await import('node:sqlite');
  const base = new DatabaseSync(fichier, { readOnly: true });
  try {
    base.exec('PRAGMA query_only = ON; PRAGMA trusted_schema = OFF; BEGIN');
    return lire(base);
  } finally {
    base.close();
  }
}

function etatDisque(etat) {
  const valeur = String(etat ?? '').trim().toLowerCase();
  if (ETATS_OK.has(valeur)) return 'ok';
  if (ETATS_ERREUR.has(valeur)) return 'erreur';
  if (ETATS_VIDES.has(valeur)) return 'vide';
  return 'attention';
}

function baie(index, etat, valeur, nom) {
  const temperature = nombre(valeur);
  const libelle = typeof nom === 'string' ? nom.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60) : '';
  return {
    numero: index + 1, etat, nom: libelle || null,
    temperature: etat !== 'vide' && temperature !== null && temperature >= 0 && temperature <= 100 ? temperature : null,
  };
}

function lireBeszel(fichier) {
  return lireSqlite(fichier, (base) => {
    const systemes = base.prepare('SELECT id, status FROM systems LIMIT 2').all();
    if (systemes.length !== 1 || systemes[0].status !== 'up') throw new Error('Système Beszel indisponible');
    const lignes = base.prepare(`
      SELECT * FROM smart_devices
      WHERE system = ? AND LOWER(COALESCE(type, '')) <> 'mdraid'
      ORDER BY type, id
      LIMIT 10
    `).all(systemes[0].id);
    return { nom: 'Serveur', baies: lignes.map((ligne, index) => baie(index, etatDisque(ligne.state), ligne.temp, ligne.model || ligne.name)) };
  });
}

async function lireSynology(json, _env, _horloge, sensibles = []) {
  const [{ texteAppareil }, { lireInventaireDisquesSynology }] = await Promise.all([
    import('../prive/sources/appareils-riches.js'),
    import('../supervision/synology.js'),
  ]);
  const disques = await lireInventaireDisquesSynology(json);
  return { nom: 'Synology', baies: disques.flatMap(({ position, etat, temperature, modele }) =>
    etat === 'inconnu' ? [] : [{ numero: position, etat, nom: texteAppareil(modele, sensibles), temperature }]) };
}

// Disques du serveur Serveur (remplace Beszel) : lus directement dans /sys (monté en lecture seule dans le conteneur) :
// nom (modèle) et température actuelle donnés par le noyau (module drivetemp). Aucun droit particulier, aucun service à part.
// Pas d'état SMART détaillé (smartctl exigerait des droits système élevés sur un conteneur exposé) : l'état est déduit de la
// température, par la seule règle etatThermique (widget, app et fiche du serveur : #816).
export const NOM_DISQUE_PHYSIQUE = /^(?:sd[a-z]{1,24}|nvme[0-9]{1,24}n1)$/;
export const MAX_DISQUES_SUPERVISION = 12;

// Attention dès le seuil du composant (disque rotatif 55 °C, SSD 60, NVMe 70), erreur 15 °C au-dessus.
export const etatThermique = (t, seuil = 55) => t === null ? 'inconnu' : t >= seuil + 15 ? 'erreur' : t >= seuil ? 'attention' : 'ok';

export async function lireInfosDisques(racine, { seuils = false } = {}) {
  if (!racine) return [];
  const lireTexte = async (chemin) => (await readFile(chemin, 'utf8')).trim();
  const noms = (await readdir(join(racine, 'block')).catch(() => [])).filter((n) => NOM_DISQUE_PHYSIQUE.test(n))
    .sort((a, b) => (a.startsWith('sd') === b.startsWith('sd') ? a.localeCompare(b, 'fr', { numeric: true }) : a.startsWith('sd') ? -1 : 1));
  const disques = [];
  for (const nom of noms) {
    if (disques.length === MAX_DISQUES_SUPERVISION) break;
    const base = join(racine, 'block', nom);
    try {
      if (await lireTexte(join(base, 'removable')) !== '0') continue;
      const modele = (await lireTexte(join(base, 'device', 'model')).catch(() => ''))
        .replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60);
      let temperature = null;
      try {
        // SATA : device/hwmon/hwmonN ; NVMe : device/hwmonN directement.
        const dossiers = [join(base, 'device'), join(base, 'device', 'hwmon')];
        for (const dossier of dossiers) {
          for (const h of (await readdir(dossier).catch(() => [])).filter((x) => /^hwmon\d+$/.test(x)).sort()) {
            const texte = await lireTexte(join(dossier, h, 'temp1_input')).catch(() => '');
            if (!/^-?\d+$/.test(texte)) continue;
            const brute = Number(texte) / 1000;
            if (brute >= -40 && brute <= 150) { temperature = Math.round(brute); break; }
          }
          if (temperature !== null) break;
        }
      } catch { /* pas de capteur pour ce disque */ }
      const disque = { dev: nom, nom: modele || nom, temperature };
      if (seuils) {
        const rotatif = await lireTexte(join(base, 'queue', 'rotational')).catch(() => '');
        disque.seuil = nom.startsWith('nvme') ? 70 : rotatif === '1' ? 55 : rotatif === '0' ? 60 : null;
      }
      disques.push(disque);
    } catch { /* disque illisible : ignoré */ }
  }
  return disques;
}

async function lireSysteme(racine) {
  const disques = await lireInfosDisques(racine, { seuils: true });
  const baies = disques.slice(0, 10).map(({ nom, temperature, seuil }, i) =>
    baie(i, temperature === null ? 'ok' : etatThermique(temperature, seuil ?? undefined), temperature, nom));
  if (!baies.length) throw new Error('Aucun disque lisible');
  return { nom: 'Serveur', baies };
}

export function creerDisques(env, appeler, delais) {
  const { BESZEL_DB, DISQUES_SYS } = env;
  let lireDsm;
  return {
    nexus: DISQUES_SYS ? () => lireSysteme(DISQUES_SYS) : BESZEL_DB ? () => lireBeszel(BESZEL_DB) : null,
    synology: env.SYNOLOGY_URL ? async () => {
      if (!lireDsm) {
        const { creerLecteurDsm } = await import('../prive/sources/synology-native.js');
        lireDsm ??= creerLecteurDsm(env, lireSynology, appeler, Date.now, delais);
      }
      if (!lireDsm) throw new Error('Configuration DSM incomplète');
      return lireDsm();
    } : null,
  };
}
