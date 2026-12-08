// Projection stricte du diagnostic du lecteur : seuls les codes, les nombres bornés et la forme des
// rapports (noms et types de champs) traversent le portail. Toute autre valeur fait refuser la réponse.
const CONSTATS = new Set(['cloud_ancien', 'mqtt_muet', 'mqtt_indisponible', 'horloge_decalee']);
const FLUX = new Set(['actif', 'attente', 'muet', 'indisponible', 'repos', 'pause', 'hors_ligne', 'inconnu']);
const TYPES = new Set(['objet', 'liste', 'texte', 'booléen', 'entier', 'décimal', 'vide', 'autre']);
const ETIQUETTE = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const CHEMIN = /^[A-Za-z][A-Za-z0-9_.[\]]{0,399}$/;
const SOURCES = ['mqtt', 'cloud'];
const MAX_ECHANTILLONS = { mqtt: 80, cloud: 20 };
const MAX_CHAMPS = 150;

function refuser() {
  throw new Error('Diagnostic invalide');
}
function entier(valeur, maximum) {
  return Number.isSafeInteger(valeur) && valeur >= 0 && valeur <= maximum ? valeur : refuser();
}
function nombre(valeur, minimum, maximum) {
  return typeof valeur === 'number' && Number.isFinite(valeur) && valeur >= minimum && valeur <= maximum ? valeur : refuser();
}
function objet(valeur) {
  return valeur !== null && typeof valeur === 'object' && !Array.isArray(valeur) ? valeur : refuser();
}

function projeterChamps(champs) {
  const entrees = Object.entries(objet(champs));
  if (entrees.length > MAX_CHAMPS) refuser();
  return Object.fromEntries(entrees.map(([chemin, ligne]) => {
    const { type, longueur, ...autres } = objet(ligne);
    if (!CHEMIN.test(chemin) || Object.keys(autres).length || typeof type !== 'string' ||
        !type.split('|').every(partie => TYPES.has(partie))) refuser();
    return [chemin, { type, ...(longueur !== undefined && { longueur: entier(longueur, 999) }) }];
  }));
}

function projeterEchantillon(ligne) {
  const { secondes, nature, etiquettes, repetitions, champs, cles_masquees: masquees, tronque } = objet(ligne);
  const projetees = Object.entries(objet(etiquettes));
  if (typeof nature !== 'string' || !ETIQUETTE.test(nature) || typeof tronque !== 'boolean' ||
      projetees.length > 3 || projetees.some(([nom, valeur]) =>
        !['type', 'action', 'state'].includes(nom) || typeof valeur !== 'string' || !ETIQUETTE.test(valeur))) refuser();
  return { secondes: nombre(secondes, 0, 100_000), nature, etiquettes: Object.fromEntries(projetees),
    repetitions: entier(repetitions, 1_000_000), champs: projeterChamps(champs),
    cles_masquees: entier(masquees, 1_000_000), tronque };
}

function projeterCapture(capture) {
  if (capture === null) return null;
  const { en_cours: enCours, fenetre_s: fenetre, ecoule_s: ecoule, recus, echantillons } = objet(capture);
  if (typeof enCours !== 'boolean') refuser();
  const comptes = objet(recus);
  const lignes = objet(echantillons);
  return { version: 1, en_cours: enCours, fenetre_s: entier(fenetre, 3600), ecoule_s: entier(ecoule, 3600),
    recus: Object.fromEntries(SOURCES.map(source => [source, entier(comptes[source], 10_000_000)])),
    echantillons: Object.fromEntries(SOURCES.map(source => {
      const liste = lignes[source];
      if (!Array.isArray(liste) || liste.length > MAX_ECHANTILLONS[source]) refuser();
      return [source, liste.map(projeterEchantillon)];
    })) };
}

export function projeterDiagnostic(donnees) {
  const { constats, age_cloud_s: age, flux_mqtt: flux, ecart_horloge_s: ecart, capture } = objet(donnees);
  if (!Array.isArray(constats) || constats.length > CONSTATS.size || new Set(constats).size !== constats.length ||
      !constats.every(code => CONSTATS.has(code)) || !FLUX.has(flux)) refuser();
  return { constats, age_cloud_s: age === null ? null : entier(age, 10_000_000), flux_mqtt: flux,
    ecart_horloge_s: ecart === null ? null : nombre(ecart, -4_102_444_800, 4_102_444_800),
    capture: projeterCapture(capture) };
}
