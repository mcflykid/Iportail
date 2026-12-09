// Santé SMART (#753) : lancement de smartctl par le superviseur. Exécutable désigné, arguments séparés en lecture seule,
// environnement réduit, bornes de temps, de taille et de concurrence, disques reconnus par leur seul nom de périphérique.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { ENV_SMARTCTL, LIMITES_SMART, SMARTCTL, argumentsSmartctl, collecterSmart, demarrerCollecteSmart, listerDisques,
  lireDisque, planifierSmart } from '../server/smart/collecteur.js';

function faux(sortie = '{}', { code = 0, taille, erreur, jamais = false } = {}) {
  const appels = [];
  const lancer = (exe, args, options) => {
    const enfant = Object.assign(new EventEmitter(), { stdout: new PassThrough(), signaux: [] });
    enfant.kill = (signal) => { enfant.signaux.push(signal); queueMicrotask(() => enfant.emit('close', null, signal)); return true; };
    appels.push({ exe, args, options, enfant });
    queueMicrotask(() => {
      if (erreur) return enfant.emit('error', erreur);
      if (jamais) return;
      enfant.stdout.write(taille ? 'x'.repeat(taille) : sortie);
      if (!enfant.signaux.length) { enfant.stdout.end(); setImmediate(() => enfant.emit('close', code, null)); }
    });
    return enfant;
  };
  return { lancer, appels };
}

test('arguments : lecture seule, sans réveiller un disque en veille, nom validé', () => {
  assert.equal(SMARTCTL, '/usr/sbin/smartctl');
  assert.deepEqual(argumentsSmartctl('sda'), ['--json=c', '--all', '--nocheck=standby', '/dev/sda']);
  assert.deepEqual(argumentsSmartctl('nvme0'), ['--json=c', '--all', '--nocheck=standby', '/dev/nvme0']);
  // Aucune option qui écrit, lance un test ou change un réglage.
  for (const nom of ['sda', 'nvme1n1']) assert.ok(!argumentsSmartctl(nom).some((a) => /^(?:-[stoSX]|--(?:smart|test|offlineauto|saveauto|set|abort))/.test(a)));
  for (const nom of ['sda1', '../sda', '-s on', 'sda --set=standby,now', '']) assert.throws(() => argumentsSmartctl(nom), /disque/i);
  assert.deepEqual(Object.keys(ENV_SMARTCTL).sort(), ['LC_ALL', 'PATH']);
});

test('lecture d’un disque : exécutable désigné, sans shell ni secret, sortie rendue', async () => {
  const { lancer, appels } = faux('{"ok":1}', { code: 4 });
  const r = await lireDisque('sdb', { lancer });
  assert.deepEqual(r, { nom: 'sdb', code: 4, sortie: '{"ok":1}' });
  const [{ exe, args, options }] = appels;
  assert.equal(exe, SMARTCTL);
  assert.deepEqual(args, argumentsSmartctl('sdb'));
  assert.equal(options.shell, false);
  assert.deepEqual(options.env, ENV_SMARTCTL);
  assert.deepEqual(options.stdio, ['ignore', 'pipe', 'ignore']);
});

test('lecture d’un disque : délai, taille et échec de lancement bornés', async () => {
  const lent = faux('', { jamais: true });
  const delai = await lireDisque('sda', { lancer: lent.lancer, delaiMs: 20 });
  assert.deepEqual(delai, { nom: 'sda', code: null, sortie: null, motif: 'delai' });
  assert.deepEqual(lent.appels[0].enfant.signaux, ['SIGKILL']);
  const bavard = faux('', { taille: LIMITES_SMART.octets + 1 });
  const trop = await lireDisque('sda', { lancer: bavard.lancer });
  assert.equal(trop.motif, 'taille');
  assert.equal(trop.sortie, null);
  assert.deepEqual(bavard.appels[0].enfant.signaux, ['SIGKILL']);
  const absent = await lireDisque('sda', { lancer: faux('', { erreur: Object.assign(new Error('absent'), { code: 'ENOENT' }) }).lancer });
  assert.deepEqual(absent, { nom: 'sda', code: null, sortie: null, motif: 'lancement' });
  assert.ok(LIMITES_SMART.delaiMs <= 30_000 && LIMITES_SMART.octets <= 1 << 20 && LIMITES_SMART.disques <= 16);
});

test('collecte : un disque à la fois, nombre de disques borné', async () => {
  let enCours = 0, maximum = 0;
  const lire = async (nom) => { enCours++; maximum = Math.max(maximum, enCours); await new Promise((r) => setTimeout(r, 2)); enCours--; return { nom, code: 0, sortie: '{}' }; };
  const noms = Array.from({ length: 30 }, (_, i) => 'sd' + String.fromCharCode(97 + (i % 26)) + (i >= 26 ? 'a' : ''));
  const r = await collecterSmart(noms, { lire });
  assert.equal(maximum, 1);
  assert.equal(r.length, LIMITES_SMART.disques);
});

test('liste des disques : noms de périphériques reconnus seulement, liens et fichiers ordinaires refusés', () => {
  const type = (bloc, car = false, lien = false) => ({ isBlockDevice: () => bloc, isCharacterDevice: () => car, isSymbolicLink: () => lien });
  const entrees = { sda: type(true), sdb: type(true), sdc: type(false, false, true), sdd: type(false), sda1: type(true), nvme0: type(false, true),
    nvme0n1: type(true), nvme1n1: type(true), null: type(false, true), tty: type(false, true), 'sde;rm': type(true), loop0: type(true) };
  const noms = listerDisques({ lireDossier: () => Object.keys(entrees), lstat: (chemin) => entrees[chemin.split('/').pop()] });
  // nvme0n1 est l’espace de noms du contrôleur nvme0, déjà lu.
  assert.deepEqual(noms, ['nvme0', 'nvme1n1', 'sda', 'sdb']);
  assert.deepEqual(listerDisques({ lireDossier: () => { throw new Error('absent'); } }), []);
});

test('plan : désactivé par défaut, exige root, smartctl et l’option explicite', () => {
  const present = () => true, absent = () => false;
  assert.deepEqual(planifierSmart({ env: {}, uid: 0, existe: present }), { actif: false, motif: 'desactive' });
  assert.deepEqual(planifierSmart({ env: { IPORTAIL_SMART: 'oui' }, uid: 0, existe: present }), { actif: false, motif: 'desactive' });
  assert.deepEqual(planifierSmart({ env: { IPORTAIL_SMART: '1' }, uid: 1000, existe: present }), { actif: false, motif: 'sans_root' });
  assert.deepEqual(planifierSmart({ env: { IPORTAIL_SMART: '1' }, uid: 0, existe: absent }), { actif: false, motif: 'sans_smartctl' });
  assert.deepEqual(planifierSmart({ env: { IPORTAIL_SMART: '1' }, uid: 0, existe: present }), { actif: true, motif: 'active' });
});

test('relevés périodiques : premier relevé différé, pas de chevauchement, arrêt propre', async () => {
  const minuteurs = [];
  const minuteur = (f, ms) => { const m = { f, ms, annule: false }; minuteurs.push(m); return m; };
  const annuler = (m) => { if (m) m.annule = true; };
  const envois = [];
  let lectures = 0, liberer;
  const lire = (nom) => { lectures++; return new Promise((r) => { liberer = () => r({ nom, code: 0, sortie: '{}' }); }); };
  const collecte = demarrerCollecteSmart({ envoyer: (m) => envois.push(m), lister: () => ['sda'], lire, minuteur, annuler, maintenant: () => 1234 });
  assert.equal(minuteurs.length, 1);
  assert.equal(minuteurs[0].ms, LIMITES_SMART.premierMs);
  minuteurs[0].f();
  minuteurs[0].f();   // relevé déjà en cours : ignoré
  assert.equal(lectures, 1);
  liberer();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(envois, [{ type: 'smart', releve: 1234, disques: [{ nom: 'sda', code: 0, sortie: '{}' }] }]);
  assert.equal(minuteurs.at(-1).ms, LIMITES_SMART.intervalleMs);
  collecte.arreter();
  assert.ok(minuteurs.at(-1).annule);
});
