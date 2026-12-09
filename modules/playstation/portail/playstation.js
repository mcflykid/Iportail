import { anneau, nombres, ouvrirConsole, quand } from '/app/app-console.js';
import { el } from '/app/dom.js';
import { carte } from '/app/vues-machine.js';
import { modelePlayStation, dureeJeu, METAUX } from './playstation-modele.js';

const date = { dateStyle: 'medium', timeStyle: 'short' };

// Répartition des trophées en anneau ; chaque métal connu garde son nom et son nombre à côté.
function resume(m) {
  const t = m.trophees;
  const connus = METAUX.filter(([, cle]) => t[cle] !== null);
  if (t.total === null && !connus.length) return null;
  const somme = connus.reduce((a, [, cle]) => a + t[cle], 0);
  return carte('cs-resume ps-resume', 'Trophées',
    anneau('Trophées', connus.map(([, cle]) => [somme ? t[cle] / somme * 100 : 0, cle]), nombres.format(t.total ?? somme), t.total === null ? 'connus' : 'obtenus'),
    el('ul', { classe: 'ps-metaux' }, connus.map(([libelle, cle]) => el('li', { 'data-metal': cle }, libelle, el('b', { texte: nombres.format(t[cle]) })))));
}

function lire(donnees) {
  const m = modelePlayStation(donnees);
  const releve = m.presenceReleveeLe ?? m.profilReleveLe;
  const jour = (iso) => iso ? [['Date', quand(iso, date)]] : [];
  const ton = m.statut === 'En jeu' ? 'jeu' : m.compte.etat === 'en-ligne' ? 'ligne' : 'hors';
  return {
    pseudo: m.pseudo, imageId: m.imageId, pochetteId: m.pochetteId, enCours: m.jeuActuel,
    presence: { ton, texte: ton === 'jeu' && m.console.plateforme ? 'En jeu sur ' + m.console.plateforme : m.statut ?? m.compte.libelle },
    abonnement: m.plus ? 'PS Plus ' + m.plus.toLowerCase() : null,
    score: m.niveau === null ? null : anneau('Niveau', m.progression === null ? [] : [[m.progression]], nombres.format(m.niveau), 'niveau'),
    jeux: m.jeux.map((j) => ({ ...j, court: dureeJeu(j.minutes), detail: [
      ...(dureeJeu(j.minutes) ? [['Temps de jeu', dureeJeu(j.minutes)]] : []), ...jour(j.date)] })),
    faits: m.tropheesRecents.map((f) => ({ ...f, detail: jour(f.date) })),
    avecFaits: m.vues.includes('trophees'),
    resume: () => resume(m),
    // Le détail des trophées reste dans son onglet ; présence inconnue : le plus souvent un accès à renouveler (#843).
    resumeAccueil: false, renouveler: m.compte.etat === 'inconnu',
    // Compte et console restent deux états distincts (#35) : l’un ne remplace jamais l’autre.
    avance: [['Compte', m.compte.libelle], ['Console', m.console.libelle], ['Plateforme', m.console.plateforme],
      ['Progression du niveau', m.progression === null ? null : m.progression + ' %'], ['Dernière connexion', quand(m.derniereConnexion, date)]],
    notes: [m.ecart, m.alerte, m.partiel.length ? 'Données partielles : ' + m.partiel.join(', ') + ' non communiqué(s).' : null].filter(Boolean),
    alerte: releve ? el('span', {}, 'Données en cache du ', quand(releve, date))
      : m.alerte ?? (m.ecart ? 'Compte et console ne concordent pas.' : m.partiel.length ? 'Données partielles.' : null),
  };
}

export function ouvrirApp(options = {}) {
  return ouvrirConsole({ ...options, id: 'playstation', nom: 'PlayStation', classe: 'ps-fenetre', motFaits: 'Trophées', lire });
}
