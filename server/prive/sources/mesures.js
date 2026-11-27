import { BlockList, isIP } from 'node:net';

const IP_INTERNES = new BlockList();
for (const [adresse, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10],
  ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]]) {
  IP_INTERNES.addSubnet(adresse, bits, 'ipv4');
}
for (const [adresse, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) {
  IP_INTERNES.addSubnet(adresse, bits, 'ipv6');
}

export function ipPublique(valeur, secret) {
  const famille = typeof valeur === 'string' && !valeur.includes('%') && isIP(valeur);
  return famille && valeur !== secret && !IP_INTERNES.check(valeur, famille === 4 ? 'ipv4' : 'ipv6') ? valeur : null;
}

const ENTIER = new Intl.NumberFormat('fr-FR');
export const DECIMAL = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

export function compteur(valeur) {
  const nombre = typeof valeur === 'string' && /^\d{1,16}$/.test(valeur) ? Number(valeur) : valeur;
  if (!Number.isSafeInteger(nombre) || nombre < 0) throw new Error('Compteur invalide');
  return nombre;
}

export function valeur(libelle, nombre) {
  return [libelle, ENTIER.format(compteur(nombre))];
}

export function liste(donnees) {
  if (!Array.isArray(donnees)) throw new Error('Liste invalide');
  return donnees;
}

export function octets(nombre) {
  let mesure = compteur(nombre);
  const unites = ['o', 'ko', 'Mo', 'Go', 'To', 'Po'];
  let unite = 0;
  while (mesure >= 1000 && unite < unites.length - 1) {
    mesure /= 1000;
    unite++;
  }
  return (unite ? DECIMAL : ENTIER).format(mesure) + ' ' + unites[unite];
}
