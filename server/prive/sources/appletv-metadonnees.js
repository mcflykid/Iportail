import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { texteAppareil } from './appareils-riches.js';

const script = fileURLToPath(new URL('../../../modules/appletv/lecture.py', import.meta.url));
const interprete = '/opt/appletv/bin/python';
const lectures = new Map([['Playing', 'Lecture'], ['Paused', 'Pause'], ['Idle', 'Au repos'],
  ['Loading', 'Chargement'], ['Seeking', 'Recherche'], ['Stopped', 'Arrêtée']]);

export function presenterMetadonnees(d, sensibles = []) {
  const lignes = [];
  if (lectures.has(d?.lecture)) lignes.push(['Lecture', lectures.get(d.lecture)]);
  for (const [libelle, valeur] of [['App', d?.app], ['Titre', d?.titre]]) {
    const texte = texteAppareil(valeur, sensibles);
    if (texte) lignes.push([libelle, texte]);
  }
  return lignes;
}

export function creerMetadonneesAppleTv(env) {
  if (!env.APPLETV_AIRPLAY_CREDENTIALS || !existsSync(script) || !existsSync(interprete)) return null;
  const config = { adresse:env.APPLETV_ADRESSE, airplay:env.APPLETV_AIRPLAY_CREDENTIALS, companion:env.APPLETV_COMPANION_CREDENTIALS };
  let enCours = null, expiration = 0, resultat = [];
  return function lire() {
    if (enCours) return enCours;
    if (Date.now() < expiration) return Promise.resolve(resultat);
    enCours = new Promise(resoudre => {
      const enfant = spawn(interprete, ['-I', '-B', script], {
        stdio: ['pipe', 'pipe', 'ignore'], env: { PATH: '/usr/bin:/bin' }, timeout: 9500, killSignal: 'SIGKILL',
      });
      let sortie = '', tropLongue = false;
      enfant.stdout.setEncoding('utf8');
      enfant.stdout.on('data', bloc => {
        if (tropLongue) return;
        if (sortie.length + bloc.length > 4096) { tropLongue = true; enfant.kill('SIGKILL'); }
        else sortie += bloc;
      });
      enfant.stdin.on('error', () => {});
      enfant.stdin.end(JSON.stringify(config));
      enfant.once('error', () => resoudre([]));
      enfant.once('close', code => {
        try { if (code === 0 && !tropLongue) return resoudre(presenterMetadonnees(JSON.parse(sortie), Object.values(config))); }
        catch { /* Une lecture incomplète laisse l'état Companion disponible. */ }
        resoudre([]);
      });
    }).then(lignes => {
      expiration = Date.now() + 30_000;
      resultat = lignes;
      return lignes;
    }).finally(() => { enCours = null; });
    return enCours;
  };
}
