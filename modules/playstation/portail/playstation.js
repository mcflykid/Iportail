import { anneau, nombres, ouvrirConsole, quand, el, carte } from '/app/socle.js';
import { modelePlayStation, dureeJeu, METAUX } from './playstation-modele.js';

const date = { dateStyle: 'medium', timeStyle: 'short' };
const LIBELLES_METAUX = Object.fromEntries(METAUX.map(([libelle, cle]) => [cle, libelle]));
const somme = (c) => c ? Object.values(c).reduce((a, b) => a + b, 0) : null;

// Répartition des trophées en anneau ; chaque métal connu garde son nom et son nombre à côté.
function resume(m) {
  const t = m.trophees;
  const connus = METAUX.filter(([, cle]) => t[cle] !== null);
  if (t.total === null && !connus.length) return null;
  const total = connus.reduce((a, [, cle]) => a + t[cle], 0);
  return carte('cs-resume ps-resume', 'Trophées',
    anneau('Trophées', connus.map(([, cle]) => [total ? t[cle] / total * 100 : 0, cle]), nombres.format(t.total ?? total), t.total === null ? 'connus' : 'obtenus'),
    el('ul', { classe: 'ps-metaux' }, connus.map(([libelle, cle]) => el('li', { 'data-metal': cle }, libelle, el('b', { texte: nombres.format(t[cle]) })))),
    m.niveau === null ? null : el('p', { classe: 'vm-note', texte: 'Niveau ' + nombres.format(m.niveau)
      + (m.progression === null ? '' : ' · ' + m.progression + ' % vers le niveau ' + nombres.format(m.niveau + 1)) }));
}

// Sur l’accueil : les métaux en une ligne, le détail reste dans l’onglet Trophées.
function collection(m) {
  const t = m.trophees;
  const connus = METAUX.filter(([, cle]) => t[cle] !== null);
  if (!connus.length) return null;
  return el('section', { classe: 'vm-carte cs-collection', 'aria-label': 'Trophées' },
    el('header', {}, el('h2', { texte: 'Trophées' }), t.total === null ? null : el('small', { texte: nombres.format(t.total) + ' obtenus' })),
    el('ul', { classe: 'ps-puces' }, connus.map(([libelle, cle]) => el('li', { 'data-metal': cle }, libelle + ' ', el('b', { texte: nombres.format(t[cle]) })))));
}

function lire(donnees) {
  const m = modelePlayStation(donnees);
  const releve = m.presenceReleveeLe ?? m.profilReleveLe;
  const cache = releve ? el('span', {}, 'Données en cache du ', quand(releve, date)) : null;
  const ton = m.statut === 'En jeu' ? 'jeu' : m.compte.etat === 'en-ligne' ? 'ligne' : 'hors';
  return {
    pseudo: m.pseudo, imageId: m.imageId, pochetteId: m.pochetteId, enCours: m.jeuActuel,
    presence: { ton, texte: ton === 'jeu' && m.console.plateforme ? 'En jeu sur ' + m.console.plateforme : m.statut ?? m.compte.libelle },
    abonnement: m.plus ? 'PS Plus ' + m.plus.toLowerCase() : null,
    score: m.niveau === null ? null : anneau('Niveau', m.progression === null ? [] : [[m.progression]], nombres.format(m.niveau), 'niveau'),
    jeux: m.jeux.map((j) => {
      const obtenus = somme(j.obtenus), definis = somme(j.definis);
      return { ...j, court: dureeJeu(j.minutes), valeur: j.progression === null ? dureeJeu(j.minutes) : j.progression + ' %',
        legende: j.progression === null ? null : j.progression + ' % des trophées', detail: [
          ...(obtenus === null ? [] : [['Trophées', nombres.format(obtenus) + (definis ? ' sur ' + nombres.format(definis) : '')]]),
          ...(j.obtenus?.platine ? [['Platine', 'Obtenu']] : []),
          ...(dureeJeu(j.minutes) ? [['Temps de jeu', dureeJeu(j.minutes)]] : []),
          ...(j.plateforme ? [['Plateforme', j.plateforme]] : []),
          ...(j.date ? [[j.duCatalogue ? 'Trophées mis à jour' : 'Dernière partie', quand(j.date, date)]] : [])] };
    }),
    faits: m.tropheesRecents.map((f) => ({ ...f, detail: [...(f.jeu ? [['Jeu', f.jeu]] : []),
      ...(f.metal ? [['Trophée', LIBELLES_METAUX[f.metal]]] : []), ...(f.date ? [['Obtenu le', quand(f.date, date)]] : []),
      ...(f.rarete === undefined ? [] : [['Rareté', nombres.format(f.rarete) + ' % des joueurs']])] })),
    avecFaits: m.vues.includes('trophees'),
    resume: () => resume(m),
    collection: () => collection(m),
    // Présence inconnue : le plus souvent un accès à renouveler (#843).
    renouveler: m.compte.etat === 'inconnu',
    // Compte et console restent deux états distincts (#35) : l’un ne remplace jamais l’autre.
    avance: [['Compte', m.compte.libelle], ['Console', m.console.libelle], ['Plateforme', m.console.plateforme],
      ['Progression du niveau', m.progression === null ? null : m.progression + ' %'], ['Dernière connexion', quand(m.derniereConnexion, date)],
      ...(m.presenceReleveeLe ? [['Présence relevée', quand(m.presenceReleveeLe, date)]] : []),
      ...(m.profilReleveLe ? [['Profil relevé', quand(m.profilReleveLe, date)]] : [])],
    notes: [m.ecart, m.alerte, m.alerteJeux, m.partiel.length ? 'Données partielles : ' + m.partiel.join(', ') + ' non communiqué(s).' : null].filter(Boolean),
    alerte: cache && m.alerteJeux ? el('span', {}, cache, el('br'), m.alerteJeux)
      : cache ?? m.alerteJeux ?? m.alerte ?? (m.ecart ? 'Compte et console ne concordent pas.' : m.partiel.length ? 'Données partielles.' : null),
  };
}

export function ouvrirApp(options = {}) {
  return ouvrirConsole({ ...options, id: 'playstation', nom: 'PlayStation', classe: 'ps-fenetre', motFaits: 'Trophées', motUnite: 'trophée', lire });
}
