// Comptes des processus du conteneur. Le superviseur démarre en root avec les seules capacités SETUID et SETGID ;
// chaque enfant prend son compte avant de charger son code, puis vérifie qu’il ne peut plus revenir en root.
export const COMPTE_PORTAIL = 1000;
export const COMPTE_PROXY = 1001;
// Groupe du dossier /iportail-moteur (root:1001, 0750 dans l’image) : seul le proxy peut le traverser.
export const GROUPE_MOTEUR = 1001;
// Groupe de la socket filtrée : partagé par le proxy (groupe principal) et le portail.
export const GROUPE_LECTURE = 1002;
export const SOCKET_MOTEUR = '/iportail-moteur/docker.sock';
export const SOCKET_FILTREE = '/run/iportail-docker/proxy.sock';

export const identitePortail = (lectureDocker) => ({
  uid: COMPTE_PORTAIL, gid: COMPTE_PORTAIL, groupes: lectureDocker ? [COMPTE_PORTAIL, GROUPE_LECTURE] : [COMPTE_PORTAIL],
});
// Sans socket du moteur (proxy de socket amont, groupeSocket null) : ni groupe de socket, ni accès à /iportail-moteur.
export const identiteProxy = (groupeSocket) => ({
  uid: COMPTE_PROXY, gid: GROUPE_LECTURE,
  groupes: groupeSocket === null ? [GROUPE_LECTURE] : [...new Set([GROUPE_LECTURE, GROUPE_MOTEUR, groupeSocket])],
});

// Ordre imposé : groupes supplémentaires, groupe, puis utilisateur (après setuid, plus aucun changement n’est permis).
export function prendreIdentite({ uid, gid, groupes }, processus = process) {
  processus.setgroups(groupes);
  processus.setgid(gid);
  processus.setuid(uid);
  let retour = false;
  try { processus.setuid(0); retour = true; } catch { /* attendu : le noyau a retiré toutes les capacités */ }
  const obtenus = processus.getgroups();
  if (retour || processus.getuid() !== uid || processus.geteuid() !== uid || processus.getgid() !== gid
    || processus.getegid() !== gid || obtenus.some((g) => !groupes.includes(g) && g !== gid)
    || groupes.some((g) => !obtenus.includes(g))) {
    throw new Error('Changement de compte incomplet');
  }
}
