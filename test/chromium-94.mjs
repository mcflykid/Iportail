// Pilote les recettes locales par un tube DevTools, sans ouvrir de port.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';
import { diagnosticsNavigateurActifs, releverDiagnosticCDP } from '../outils/banc/diagnostic-navigateur.mjs';

// Le mode processus unique bloque Emulation.setDeviceMetricsOverride dès que Runtime est actif (Chromium 1255 :
// 10 échecs sur 10, aucun sans). Il reste disponible pour un bac à sable qui interdit les processus enfants.
const processusUnique = () => process.env.CHROMIUM_PROCESSUS_UNIQUE === '1';

export function argumentsLancement(profil) {
  return ['--headless', '--no-sandbox', ...(processusUnique() ? ['--single-process'] : []), '--disable-breakpad', '--disable-crash-reporter',
    '--disable-gpu', '--disable-gpu-compositing', '--allow-file-access-from-files', '--disable-background-networking',
    '--user-data-dir=' + profil, '--remote-debugging-pipe', '--window-size=1400,800', 'about:blank'];
}

export async function avecChromium(executable, profil, recette, delai = 4000) {
  const chrome = spawn(executable, argumentsLancement(profil), { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const sortie = once(chrome, 'exit');
  let id = 0, texte = '';
  const evenements = new Map();
  const commandes = new Map();
  chrome.stdio[4].setEncoding('utf8').on('data', (bloc) => {
    const lignes = (texte + bloc).split('\0');
    texte = lignes.pop();
    for (const ligne of lignes) {
      const { id, result, error, method, params } = JSON.parse(ligne);
      releverDiagnosticCDP(method, params);
      if (method) evenements.get(method)?.(params);
      const commande = commandes.get(id);
      if (!commande) continue;
      commandes.delete(id);
      if (error) commande.reject(new Error(error.message));
      else commande.resolve(result);
    }
  });
  // Sous Linux, l’arrêt d’un navigateur qui n’a pas tout lu réinitialise le tube (ECONNRESET). Les commandes
  // encore en attente reçoivent l’erreur ; après un « Délai Chromium », il n’en reste aucune et ce message est conservé.
  for (const tube of [chrome.stdio[3], chrome.stdio[4]]) tube.on('error', (erreur) => {
    for (const commande of commandes.values()) commande.reject(erreur);
  });
  const appeler = async (method, params = {}, sessionId) => {
    const reponse = Promise.withResolvers();
    const numero = ++id;
    commandes.set(numero, reponse);
    const timer = setTimeout(() => reponse.reject(new Error('Délai Chromium : ' + method)), delai);
    try {
      chrome.stdio[3].write(JSON.stringify({ id: numero, method, params, sessionId }) + '\0');
      return await reponse.promise;
    } finally { clearTimeout(timer); commandes.delete(numero); }
  };
  try {
    const { targetInfos } = await appeler('Target.getTargets');
    const { sessionId } = await appeler('Target.attachToTarget',
      { targetId: targetInfos.find(({ type }) => type === 'page').targetId, flatten: true });
    const envoyer = (method, params) => appeler(method, params, sessionId);
    if (diagnosticsNavigateurActifs()) {
      await envoyer('Log.enable');
      if (!processusUnique()) await envoyer('Runtime.enable');
    }
    return await recette(envoyer, (method, traiter) => evenements.set(method, traiter));
  } finally {
    chrome.kill('SIGTERM');
    await sortie;
  }
}

export function verifierDansChromium(executable, profil, adresse, expression) {
  return avecChromium(executable, profil, async (envoyer) => {
    await envoyer('Page.navigate', { url: adresse });
    for (let i = 0; i < 75; i++) {
      const { result } = await envoyer('Runtime.evaluate', { expression });
      if (result.value) return result.value;
      await pause(100);
    }
    throw new Error('La recette Chromium ne répond pas');
  });
}
