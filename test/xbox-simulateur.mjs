// Recette manuelle : sert iPortail (données fictives, mode essai local) sur un port réel pour Safari dans le simulateur iOS.
// Utilisation : node test/xbox-simulateur.mjs [port]  puis  xcrun simctl openurl booted "http://127.0.0.1:<port>/#en-jeu"
// Le fragment choisit l’état fictif ; la page ouvre l’app Xbox toute seule. Aucun secret, aucun compte réel.
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { ErreurSessionXbox } from '../server/prive/sources/xbox-native.js';

const port = Number(process.argv[2] ?? 8099);
const dossier = await mkdtemp(join(tmpdir(), 'xbox-sim-'));
const d = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
d.reglages.apparence = 'automatique';
d.reglages.apparenceAuto = { mode: 'systeme' };
d.reglages.aujourdhui = [];
d.widgets = {}; d.piles = {};
d.pages = [{ id: 'public-128', elements: [] }];
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(d));

let etat = 'en-jeu';
const jeux = (imageId) => [
  { titre: 'Circuit nocturne', imageId, score: 440, date: '2026-11-29T20:10:00Z' },
  { titre: 'Rallye du soir', imageId, score: 0, date: '2026-11-27T18:00:00Z' },
  { titre: 'Une très longue aventure nocturne au bord de l’océan', imageId, score: 1210 }];
const succes = (imageId) => [
  { titre: 'Premier podium', imageId, date: '2026-11-29T21:12:00Z', score: 10 },
  { titre: 'La dernière ligne droite et un titre assez long', imageId, date: '2026-11-28T09:00:00Z', score: 25 }];
const sources = creerSourcesPrivees({ env: {} });
const lire = sources.lire;
sources.lire = async (type, nom) => {
  const base = await lire(type, nom);
  if (type !== 'service' || nom !== 'xbox') return base;
  if (etat === 'expiree') throw new ErreurSessionXbox();
  if (etat === 'erreur') throw new Error('panne');
  if (etat === 'a-relier') return base;
  const valeurs = etat === 'partiel' ? [['Statut', 'Hors ligne'], ['Gamerscore', 50880], ['Profil relevé', '2026-11-29T18:30:00Z']]
    : [['Gamerscore', 50880], ['Statut', etat === 'hors-ligne' ? 'Hors ligne' : 'En jeu'], ['En cours', 'Circuit nocturne'], ['Amis', 12], ['Abonnés', 18],
      ['Abonnem.', 9], ['Offre Xbox', 'Gold'], ['Game Pass', 'Actif'], ['Jeux récents', jeux(base.imageId)], ['Réalisations récentes', succes(base.imageId)]];
  return { ...base, demo: false, pseudo: 'PortailDemo', pochetteId: base.imageId, valeurs: valeurs.map(([libelle, valeur]) => ({ libelle, valeur })) };
};
const application = creerApplication({ dossierDonnees: dossier, sourcesPrivees: sources,
  env: { DEV: '1', EXIGER_2FA: '0' }, journal() {} });
// Une session fictive est injectée côté serveur : le simulateur n’a donc aucun mot de passe à saisir.
const cookie = application.auth.nomCookie + '=' + application.auth.creerSession().jeton;
const AUTO = `(async () => {
  const e = location.hash.slice(1) || 'en-jeu';
  await fetch('/__etat/' + e);
  const { ouvrirApp } = await import('/app/modules/xbox/xbox.js');
  setTimeout(() => ouvrirApp({ autorise: () => true }), 800);
})();`;
createServer((req, res) => {
  const chemin = new URL(req.url, 'http://x').pathname;
  if (chemin.startsWith('/__etat/')) { etat = decodeURIComponent(chemin.slice(8)); res.end('ok'); return; }
  if (chemin === '/__auto.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(AUTO); return; }
  if (chemin === '/' || chemin === '/index.html') {
    const ecrire = res.end.bind(res), morceaux = [], entetes = res.writeHead.bind(res);
    res.writeHead = (code, h) => { if (h && !Array.isArray(h)) for (const nom of Object.keys(h)) if (/^content-length$/i.test(nom)) delete h[nom]; return entetes(code, h); };
    res.write = (m) => { morceaux.push(Buffer.from(m)); return true; };
    res.end = (m) => {
      if (m) morceaux.push(Buffer.from(m));
      const html = Buffer.concat(morceaux).toString('utf8').replace('</body>', '<script type="module" src="/__auto.js"></script></body>');
      ecrire(html);
    };
  }
  req.headers.cookie = cookie;
  application.admin.emit('request', req, res);
}).listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port + '/'));
