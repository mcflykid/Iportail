// Façade du NAS : état des disques baie par baie, sans DOM (testé sous Node).
// Les états viennent du serveur (ok, attention, erreur, inconnu) et prennent les mots de DSM.
const ETATS = {
  ok: { libelle: 'Normal', ton: 'ok' },
  attention: { libelle: 'À surveiller', ton: 'alerte' },
  erreur: { libelle: 'En défaut', ton: 'erreur' },
};
const INCONNU = { libelle: 'Inconnu', ton: null };
// Borne de sûreté (DSM en expose au plus 32) : la façade est paginée, chaque baie retenue reste joignable.
const BAIES_MAX = 64;
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

// Début de page aligné sur la taille courante : quand la taille change (seuil de hauteur franchi),
// la page retenue contient toujours la première baie qui était affichée, sans répétition ni saut.
export function debutPage(debut, total, taille) {
  const derniere = Math.max(0, Math.floor((total - 1) / taille) * taille);
  const voulu = Number.isFinite(debut) && debut > 0 ? debut : 0;
  return Math.min(Math.floor(voulu / taille) * taille, derniere);
}

export function etatBaie(etat) {
  return typeof etat === 'string' && Object.hasOwn(ETATS, etat) ? { ...ETATS[etat] } : { ...INCONNU };
}

function baie(disque) {
  const { libelle, ton } = etatBaie(disque.etat);
  const position = Number.isInteger(disque.position) && disque.position > 0 && disque.position < 100 ? disque.position : null;
  const degres = Number.isFinite(disque.temperature) && disque.temperature >= 0 && disque.temperature <= 100 ? disque.temperature : null;
  return { nom: position === null ? 'Baie inconnue' : `Baie ${position}`, etat: libelle, ton,
    temperature: degres === null ? '—' : `${Math.round(degres)} °C` };
}

export function resumeBaies(donnees) {
  const disques = Array.isArray(donnees?.disques) ? donnees.disques.filter((d) => d && typeof d === 'object') : [];
  if (donnees?.disquesDisponibles !== true) return { titre: 'Inventaire des disques indisponible', ton: null, baies: [] };
  if (!disques.length) return { titre: 'Aucun disque détecté', ton: null, baies: [] };
  const tons = disques.map((d) => etatBaie(d.etat).ton);
  const compter = (t) => tons.filter((x) => x === t).length;
  const [enDefaut, aSurveiller, inconnus] = [compter('erreur'), compter('alerte'), compter(null)];
  const [titre, ton] = enDefaut ? [`${pluriel(enDefaut, 'disque')} en défaut`, 'erreur']
    : aSurveiller ? [`${pluriel(aSurveiller, 'disque')} à surveiller`, 'alerte']
      : inconnus ? [`État de ${pluriel(inconnus, 'disque')} inconnu`, null]
        : ['Tous les disques sont normaux', 'ok'];
  return { titre, ton, baies: disques.slice(0, BAIES_MAX).map(baie) };
}

// Débit d'une interface (octets par seconde) en unités binaires, comme les capacités des volumes : « 1,1 Mio/s ».
const NOMBRE_DEBIT = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
export function formaterDebit(valeur) {
  if (typeof valeur !== 'number' || !Number.isFinite(valeur) || valeur < 0) return '—';
  const unites = ['o/s', 'Kio/s', 'Mio/s', 'Gio/s'];
  let taille = valeur, rang = 0;
  while (taille >= 1024 && rang < unites.length - 1) { taille /= 1024; rang++; }
  return `${NOMBRE_DEBIT.format(taille)} ${unites[rang]}`;
}
