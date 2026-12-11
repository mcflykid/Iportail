import { fileURLToPath } from 'node:url';
import { CERTIFICATS_MQTT, LIMITE_MATERIEL_ATELIER3D, lireFichierMateriel, validerMaterielAtelier3d } from '../../server/prive/coffre-materiel-atelier3d.js';

const preparateur = fileURLToPath(new URL('./outils/preparer-materiel-client.py', import.meta.url));
export const DROITS_MATERIEL_HISTORIQUE = 'droits_dossier';

export async function materialiserPourLecteur(espace, item, chemins) {
  const env = {
    // Ces variables ne contiennent que des chemins. Le lecteur ne replie pas sur un ancien fichier géré.
    ANYCUBIC_CLIENT_FILE: chemins.clientMonte || await espace.chemin('client.json'),
    ANYCUBIC_MQTT_DIR: chemins.mqttMonte || await espace.chemin('mqtt'),
  };
  if (!chemins.clientMonte && item?.profil) await espace.ecrire('client.json', lireFichierMateriel(item.profil));
  if (!chemins.mqttMonte && item?.mqtt) {
    await espace.creerDossier('mqtt');
    for (const [cle, nom] of Object.entries(CERTIFICATS_MQTT)) {
      await espace.ecrire('mqtt/' + nom, lireFichierMateriel(item.mqtt[cle]));
    }
  }
  return env;
}

export async function telechargerMateriel(sousProcessus, python, env, profilExistant) {
  const proc = sousProcessus(python, ['-B', preparateur, '--vers-coffre', ...(profilExistant ? ['--mqtt-seul'] : [])], {
    env, stdio: ['ignore', 'ignore', 'ignore', 'pipe'], timeout: 40_000, killSignal: 'SIGKILL',
  });
  const fin = new Promise((ok, echec) => {
    proc.once('error', echec);
    proc.once('close', code => code === 0 ? ok() : echec(new Error('Récupération du matériel indisponible')));
  });
  // Le canal n’est ni stdout ni stderr. Toujours attendre le code du processus, même en cas de réponse invalide.
  const flux = (async () => {
    const morceaux = [];
    let taille = 0;
    for await (const bloc of proc.stdio[3]) {
      taille += bloc.length;
      if (taille > LIMITE_MATERIEL_ATELIER3D) {
        proc.kill('SIGKILL');
        throw new Error('Réponse du préparateur trop grande');
      }
      morceaux.push(bloc);
    }
    return Buffer.concat(morceaux);
  })();
  const [, message] = await Promise.all([fin, flux]);
  try {
    const item = JSON.parse(message.toString('utf8'));
    return validerMaterielAtelier3d({ ...item, installeeLe: new Date().toISOString(),
      profil: profilExistant ?? item.profil });
  } catch { throw new Error('Récupération du matériel non vérifiée'); }
}
