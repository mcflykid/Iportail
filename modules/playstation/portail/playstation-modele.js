// Modèle de l’app PlayStation : transforme la réponse de la route privée en vues, sans toucher au DOM.
// La réponse reste la seule source : { demo, valeurs:[{libelle,valeur}], imageId, pochetteId, pseudo } ; en démonstration, l’app demande à relier le compte..
// Le compte et la console sont deux états distincts (#35) : « Présence compte » ne se déduit jamais de « Statut console ».

const ID_IMAGE = /^[a-f0-9]{24}$/;
const METAUX = [['Platine', 'platine'], ['Or', 'or'], ['Argent', 'argent'], ['Bronze', 'bronze']];
const nombre = (v) => Number.isFinite(v) && v >= 0 ? v : null;
const texte = (v) => typeof v === 'string' && v.trim() && v !== '—' ? v.trim() : null;
const dateIso = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null;
const idImage = (v) => typeof v === 'string' && ID_IMAGE.test(v) ? v : null;
const etat = (v) => v === 'En ligne' ? 'en-ligne' : v === 'Hors ligne' ? 'hors-ligne' : 'inconnu';
const PLATEFORMES = new Set(['PS5', 'PS4', 'PS3', 'PS Vita', 'PC']);
const MESSAGES_JEUX = {
  'Lecteur limité': 'L’accès PSNAWP affiche le profil et les trophées du compte. L’historique des jeux nécessite un accès OAuth PlayStation.',
  Refusé: 'PlayStation a refusé l’accès à l’historique des jeux.',
  Inaccessible: 'La liste des jeux n’a pas pu être lue.',
  Vide: 'PlayStation n’a communiqué aucun jeu récent.',
};
const NOMS_METAUX = ['platine', 'or', 'argent', 'bronze'];
const compteurs = (v) => v && typeof v === 'object' && NOMS_METAUX.every((c) => Number.isSafeInteger(v[c]) && v[c] >= 0)
  ? Object.fromEntries(NOMS_METAUX.map((c) => [c, v[c]])) : null;
// Champs facultatifs : présents seulement s’ils ont la forme attendue.
const facultatifs = (paires) => Object.fromEntries(paires.filter(([, v]) => v !== null && v !== undefined));

function listeJeux(valeur) {
  if (!Array.isArray(valeur)) return [];
  return valeur.slice(0, 48).flatMap((j) => {
    const titre = texte(j?.titre);
    if (!titre) return [];
    return [{ titre, minutes: nombre(j.minutes), progression: nombre(j.progression) !== null && j.progression <= 100 ? j.progression : null,
      date: dateIso(j.date), imageId: idImage(j.imageId), ...facultatifs([
        ['cle', typeof j.cle === 'string' && /^NPWR\d{5}_\d{2}$/.test(j.cle) ? j.cle : null],
        ['duCatalogue', j.duCatalogue === true ? true : null],
        ['plateforme', PLATEFORMES.has(j.plateforme) ? j.plateforme : null], ['obtenus', compteurs(j.obtenus)], ['definis', compteurs(j.definis)]]) }];
  });
}

function listeTrophees(valeur) {
  if (!Array.isArray(valeur)) return [];
  return valeur.slice(0, 12).flatMap((t) => {
    const titre = texte(t?.titre);
    return titre ? [{ titre, date: dateIso(t.date), imageId: idImage(t.imageId), ...facultatifs([
      ['metal', NOMS_METAUX.includes(t.metal) ? t.metal : null], ['jeu', texte(t.jeu)],
      ['rarete', nombre(t.rarete) !== null && t.rarete <= 100 ? t.rarete : null]]) }] : [];
  });
}

export function modelePlayStation(d) {
  const valeurs = new Map((Array.isArray(d?.valeurs) ? d.valeurs : []).map(({ libelle, valeur }) => [libelle, valeur]));
  const t = (cle) => texte(valeurs.get(cle));
  const n = (cle) => nombre(valeurs.get(cle));
  const statutCompte = t('Présence compte'), statutConsole = t('Statut console');
  const acces = t('Accès présence');
  const statut = t('Statut');
  const titre = t('En cours');
  const compteur = Object.fromEntries(METAUX.map(([libelle, cle]) => [cle, n(libelle)]));
  const connus = METAUX.map(([, cle]) => compteur[cle]).filter((v) => v !== null);
  const total = n('Total') ?? (connus.length === 4 ? connus.reduce((a, b) => a + b, 0) : null);
  const jeux = listeJeux(valeurs.get('Jeux récents'));
  const trophees = listeTrophees(valeurs.get('Réalisations récentes'));
  const accesJeux = t('Accès jeux');

  // Le compte et la console sont deux sources : on signale un écart sans le résoudre à la place du serveur.
  const compte = { etat: etat(statutCompte), libelle: statutCompte ?? 'Non communiqué' };
  const console_ = { etat: etat(statutConsole), libelle: statutConsole ?? 'Non communiqué', plateforme: t('Plateforme') };
  const ecart = compte.etat === 'hors-ligne' && console_.etat === 'en-ligne'
    ? 'Le compte apparaît hors ligne alors que la console est en ligne. Cela peut correspondre à « Apparaître hors ligne » : le jeu en cours n’est pas affiché.'
    : compte.etat === 'en-ligne' && console_.etat === 'hors-ligne'
      ? 'Le compte est en ligne alors que la console est hors ligne (par exemple depuis un autre appareil).' : null;

  const accesRevoque = acces === 'Révoqué';
  const alerte = accesRevoque ? 'L’accès PlayStation a été révoqué ou a expiré. Renouvelez l’accès dans Réglages.'
    : acces === 'Refusé' ? 'La présence n’est pas partagée par ce compte (accès refusé). Le profil et les trophées restent affichés.'
      : acces === 'Inaccessible' ? 'La présence n’a pas pu être lue. Les dernières valeurs connues sont affichées quand elles existent.' : null;
  const manques = [];
  if (n('Niveau') === null) manques.push('niveau');
  if (!statutCompte && !statutConsole) manques.push('présence');
  if (total === null) manques.push('trophées');
  if (!d?.pseudo) manques.push('pseudo');

  return {
    pseudo: texte(d?.pseudo),
    imageId: idImage(d?.imageId),
    pochetteId: idImage(d?.pochetteId),
    niveau: n('Niveau'), progression: n('Progression') !== null && n('Progression') <= 100 ? n('Progression') : null,
    plus: t('PS Plus'),
    statut, jeuActuel: titre, compte, console: console_, ecart, alerte,
    renouveler: accesRevoque || (accesJeux !== 'Lecteur limité' && compte.etat === 'inconnu'),
    derniereConnexion: dateIso(t('Dern. conn')),
    presenceReleveeLe: dateIso(t('Présence relevée')), profilReleveLe: dateIso(t('Profil relevé')),
    trophees: { ...compteur, total },
    jeux, tropheesRecents: trophees,
    alerteJeux: Object.hasOwn(MESSAGES_JEUX, accesJeux) ? MESSAGES_JEUX[accesJeux] : null,
    // Les vues Jeux et Trophées n’existent que si des données les alimentent.
    vues: ['accueil', ...(jeux.length ? ['jeux'] : []),
      ...(total !== null || connus.length || n('Niveau') !== null || trophees.length ? ['trophees'] : [])],
    partiel: manques,
  };
}

export function dureeJeu(minutes) {
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  if (minutes < 60) return minutes + ' min';
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return h + ' h' + (m ? ' ' + String(m).padStart(2, '0') : '');
}

export { METAUX };
