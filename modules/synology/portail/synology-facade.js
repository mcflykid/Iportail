// Façade du NAS : état des disques baie par baie, sans DOM (testé sous Node).
// Les états viennent du serveur (ok, attention, erreur, inconnu) et prennent les mots de DSM.
const ETATS = {
  ok: { libelle: 'Normal', ton: 'ok' },
  attention: { libelle: 'À surveiller', ton: 'alerte' },
  erreur: { libelle: 'En défaut', ton: 'erreur' },
};
const INCONNU = { libelle: 'Inconnu', ton: null };
// Borne de sûreté (DSM en expose au plus 32) : toutes les baies retenues sont dessinées ensemble, sans pagination.
const BAIES_MAX = 64;
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

export function etatBaie(etat) {
  return typeof etat === 'string' && Object.hasOwn(ETATS, etat) ? { ...ETATS[etat] } : { ...INCONNU };
}

function baie(disque) {
  const { libelle, ton } = disque.nonDetecte ? { libelle: 'Disque non détecté', ton: null } : etatBaie(disque.etat);
  const position = Number.isInteger(disque.position) && disque.position > 0 && disque.position < 100 ? disque.position : null;
  const degres = Number.isFinite(disque.temperature) && disque.temperature >= 0 && disque.temperature <= 100 ? disque.temperature : null;
  return { nom: position === null ? 'Baie inconnue' : `Baie ${position}`, etat: libelle, ton,
    temperature: degres === null ? '—' : `${Math.round(degres)} °C` };
}

// Le DSM peut omettre des positions du châssis. Une absence de relevé ne prouve pas qu’une baie est vide.
export function disquesDuChassis(donnees) {
  const disques = Array.isArray(donnees?.disques) ? donnees.disques.filter((disque) => disque && typeof disque === 'object') : [];
  if (donnees?.disquesDisponibles !== true || !/^(?:Synology +)?DS1813\+$/i.test(String(donnees?.nom ?? '').trim())) return disques;
  const positions = new Set(disques.map((disque) => disque.position));
  const manquants = Array.from({ length: 8 }, (_, index) => index + 1)
    .filter((position) => !positions.has(position)).map((position) => ({ position, nonDetecte: true }));
  return [...disques, ...manquants].sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity));
}

export function resumeBaies(donnees) {
  const disques = Array.isArray(donnees?.disques) ? donnees.disques.filter((d) => d && typeof d === 'object') : [];
  if (donnees?.disquesDisponibles !== true) return { titre: 'Inventaire des disques indisponible', ton: null, baies: [] };
  const baies = disquesDuChassis(donnees).slice(0, BAIES_MAX).map(baie);
  if (!disques.length) return { titre: 'Aucun disque détecté', ton: null, baies };
  const tons = disques.map((d) => etatBaie(d.etat).ton);
  const compter = (t) => tons.filter((x) => x === t).length;
  const [enDefaut, aSurveiller, inconnus] = [compter('erreur'), compter('alerte'), compter(null)];
  const [titre, ton] = enDefaut ? [`${pluriel(enDefaut, 'disque')} en défaut`, 'erreur']
    : aSurveiller ? [`${pluriel(aSurveiller, 'disque')} à surveiller`, 'alerte']
      : inconnus ? [`État de ${pluriel(inconnus, 'disque')} inconnu`, null]
        : ['Tous les disques sont normaux', 'ok'];
  return { titre, ton, baies };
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

// Un total partiel donnerait une image trompeuse de l'espace restant.
export function capaciteVolumes(volumes) {
  function somme(champ) {
    if (!volumes.length || !volumes.every((volume) => Number.isFinite(volume[champ]) && volume[champ] >= 0)) return null;
    const total = volumes.reduce((accumule, volume) => accumule + volume[champ], 0);
    return Number.isFinite(total) ? total : null;
  }
  return { utilise: somme('utilise'), libre: somme('libre') };
}
