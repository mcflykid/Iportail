// Preuve d’isolement de la lecture de Docker, dans le conteneur démarré (CI « Image et installation Compose ») :
//   docker compose exec -T portail node outils/verifier-isolation-docker.mjs
// 1. Comptes réels : superviseur en root avec SETUID/SETGID seulement, proxy en 1001 avec le groupe de la socket,
//    portail en 1000 sans ce groupe, aucun des deux enfants avec une capacité.
// 2. Un processus qui a exactement l’identité du portail ne peut pas ouvrir la socket du moteur (EACCES),
//    mais se connecte à la socket filtrée.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { SOCKET_FILTREE, SOCKET_MOTEUR, identitePortail, prendreIdentite } from '../server/identite.js';

const ouvrir = (chemin) => new Promise((resolve) => {
  const s = connect(chemin);
  s.once('connect', () => { s.destroy(); resolve('ok'); }).once('error', (e) => resolve(e.code));
});

if (process.argv[2] === '--sonde') {
  prendreIdentite(identitePortail(true));
  process.stdout.write(JSON.stringify({ uid: process.getuid(), gid: process.getgid(), groupes: process.getgroups().sort(),
    moteur: await ouvrir(SOCKET_MOTEUR), filtree: await ouvrir(SOCKET_FILTREE) }));
  process.exit(0);
}

assert.equal(process.getuid(), 0, 'à lancer avec docker compose exec, sans -u');
const statut = (pid) => Object.fromEntries(readFileSync(`/proc/${pid}/status`, 'utf8').split('\n')
  .map((l) => l.split(':\t')).filter(([, v]) => v !== undefined).map(([k, v]) => [k, v.trim()]));
const processus = readdirSync('/proc').filter((n) => /^\d+$/.test(n)).flatMap((pid) => {
  try { return [{ pid, ligne: readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0'), statut: statut(pid) }]; } catch { return []; }
});
const trouver = (motif) => processus.filter(({ ligne }) => ligne.some((a) => a.endsWith(motif[0])) && (!motif[1] || ligne.includes(motif[1])));
const [superviseur] = trouver(['server/superviseur.js']);
const [proxy] = trouver(['server/lancer-sous.js', 'proxy']);
const [portail] = trouver(['server/lancer-sous.js', 'portail']);
assert.ok(superviseur && proxy && portail, 'superviseur, proxy et portail attendus');

const groupeSocket = statSync(SOCKET_MOTEUR).gid;
// Première barrière : le dossier de la socket n’est traversable que par le groupe du proxy.
const dossier = statSync('/iportail-moteur');
assert.deepEqual([dossier.uid, dossier.gid, dossier.mode & 0o777], [0, 1001, 0o750]);
const ids = (s, champ) => s[champ].split(/\s+/).map(Number);
const groupes = (s) => (s.Groups ? s.Groups.split(/\s+/).filter(Boolean).map(Number) : []);
// SETUID (7) et SETGID (6) seulement.
assert.equal(superviseur.statut.CapEff, '00000000000000c0');
assert.deepEqual(ids(proxy.statut, 'Uid'), [1001, 1001, 1001, 1001]);
assert.ok(groupes(proxy.statut).includes(groupeSocket));
assert.deepEqual(ids(portail.statut, 'Uid'), [1000, 1000, 1000, 1000]);
assert.deepEqual(ids(portail.statut, 'Gid'), [1000, 1000, 1000, 1000]);
assert.deepEqual(groupes(portail.statut).sort(), [1000, 1002]);
for (const enfant of [proxy, portail]) {
  for (const champ of ['CapPrm', 'CapEff', 'CapAmb']) assert.equal(enfant.statut[champ], '0000000000000000', champ);
  assert.equal(enfant.statut.NoNewPrivs, '1');
}

const sonde = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--sonde'], { encoding: 'utf8' });
assert.equal(sonde.status, 0, sonde.stderr);
const acces = JSON.parse(sonde.stdout);
assert.deepEqual(acces, { uid: 1000, gid: 1000, groupes: [1000, 1002], moteur: 'EACCES', filtree: 'ok' });
console.log(JSON.stringify({ groupeSocket, portail: groupes(portail.statut), proxy: groupes(proxy.statut), acces }));
