import { spawnSync } from 'node:child_process';

// Une CLI autonome peut être épinglée en CI. Sur le poste, utiliser le plugin Docker déjà installé.
const binaire = process.env.COMPOSE_BIN || 'docker';
const prefixe = process.env.COMPOSE_BIN ? [] : ['compose'];
export const lancerCompose = (args, options) => spawnSync(binaire, [...prefixe, ...args], options);
export const composePresent = lancerCompose(['version'], { stdio: 'ignore' }).status === 0;
