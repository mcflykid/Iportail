import { accessSync, constants, statSync } from 'node:fs';
import { get } from 'node:http';
import { dossierDonneesConfigure } from '../server/chemins-donnees.js';

const roles = ['unique', 'public', 'prive', 'tout'];

function volumeAccessible(env, role) {
  try {
    const dossier = dossierDonneesConfigure(env);
    if (!statSync(dossier).isDirectory()) return false;
    const droits = constants.R_OK | constants.X_OK | (role === 'public' ? 0 : constants.W_OK);
    accessSync(dossier, droits);
    return true;
  } catch {
    return false;
  }
}

function sonder(port, hote) {
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return null;
  const entetes = { 'X-Iportail-Diagnostic': '1' };
  if (hote) entetes.Host = hote;
  return new Promise(resoudre => {
    try {
      const requete = get({
        hostname: '127.0.0.1', port: Number(port), path: '/health', headers: entetes,
        signal: AbortSignal.timeout(2500),
      }, reponse => {
        if (reponse.statusCode !== 200 || !roles.includes(reponse.headers['x-iportail-role'])) {
          resoudre({});
          reponse.destroy();
          return;
        }
        let corps = '';
        reponse.setEncoding('utf8');
        reponse.on('data', morceau => {
          corps += morceau;
          if (corps.length > 64) {
            resoudre({});
            reponse.destroy();
          }
        });
        reponse.on('error', () => resoudre({}));
        reponse.on('end', () => resoudre(corps === '{"ok":true}' ? { role: reponse.headers['x-iportail-role'] } : {}));
      });
      requete.on('error', () => resoudre(null));
    } catch {
      resoudre(null);
    }
  });
}

const [role, ...autres] = process.argv.slice(2);
if (!roles.includes(role) || autres.length) {
  console.error('Usage : node outils/diagnostic-installation.mjs unique|public|prive|tout');
  process.exitCode = 2;
} else {
  const env = process.env;
  const volume = volumeAccessible(env, role);
  const hoteAdmin = (env.HOTES_ADMIN || '').split(',').map(h => h.trim()).find(Boolean);
  const sondes = [];
  if (role === 'public' || role === 'tout') sondes.push(sonder(env.PORT_PUBLIC || '8080'));
  if (role !== 'public') sondes.push(sonder(env.PORT_ADMIN || '8081', hoteAdmin));
  const reponses = await Promise.all(sondes);
  const disponible = reponses.every(r => r?.role);
  const conforme = disponible && reponses.every(r => r.role === role);
  console.log(volume ? 'Volume : accessible.' : 'Volume : inaccessible. Vérifiez le montage et ses permissions.');
  const etat = disponible ? 'disponible.' : reponses.includes(null)
    ? 'injoignable. Vérifiez le démarrage et le port.' : 'réponse inattendue. Vérifiez le port et les hôtes autorisés.';
  console.log('Instance : ' + etat);
  if (disponible) console.log(conforme ? 'Rôle : conforme.' : 'Rôle : différent du rôle attendu. Vérifiez la configuration ROLE.');
  process.exitCode = volume && conforme ? 0 : 1;
}
