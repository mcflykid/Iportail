// Aperçu de l’app Freebox : la connexion et ses débits d’abord, puis trois cartes qui mènent au détail.
import { el } from '/app/socle.js';
import { resumeConnexion } from './freebox-resume.js';
import { courbeDebits } from './switch.js';

const rang = (libelle, valeur, alerte) => el('div', { classe: 'freebox-rang' },
  el('span', { texte: libelle }), el('span', { classe: alerte ? 'freebox-alerte' : undefined, texte: valeur }));

// La ligne de surface des réglages experts : la DMZ ouverte est le seul cas qui mérite une alerte.
export function etatAvance({ dhcp, dmz } = {}) {
  if (dmz?.actif === true) return { texte: 'DMZ activée', alerte: true };
  return { texte: dhcp || dmz ? 'Rien à signaler' : 'Indisponible', alerte: false };
}

function courbe(historique) {
  const points = (Array.isArray(historique) ? historique : []).map((p) => ({ ...p, date: p.date / 1000 }));
  return points.length ? courbeDebits({ points, debut: points[0].date, fin: points.at(-1).date }) : null;
}

export function vueApercu(donnees, historique, ouvrir) {
  const { resume = {}, details = {}, appareil = {} } = donnees;
  const r = resumeConnexion(donnees);
  const systeme = resume.systeme ?? details.systeme ?? {};
  const fibre = (resume.fibre ?? details.fibre)?.signal;
  const manques = resume.mesures?.find((m) => m.libelle === 'Manqués')?.valeur;
  const mesure = (libelle, valeur, fleche) => el('div', { classe: 'freebox-debit' },
    el('small', {}, el('span', { 'aria-hidden': 'true', texte: fleche + ' ' }), libelle), el('strong', { texte: valeur }));
  const acces = (cle, libelle, detail, alerte) => el('button', { type: 'button', classe: 'freebox-rang', 'data-ouvrir': cle, onclick: () => ouvrir(cle) },
    el('span', { texte: libelle }), el('span', {}, el('span', { classe: alerte ? 'freebox-alerte' : undefined, texte: detail }),
      el('span', { 'aria-hidden': 'true', texte: ' ›' })));
  const avance = etatAvance(details);
  return el('div', { classe: 'freebox-apercu' },
    el('section', { classe: 'freebox-signature', 'aria-label': 'Connexion' },
      el('p', { classe: 'freebox-etat', 'data-ton': r.ton }, el('i', { 'aria-hidden': 'true' }), r.etat),
      mesure('Réception', r.reception, '↓'), mesure('Émission', r.emission, '↑'), courbe(historique)),
    el('section', { classe: 'freebox-carte-apercu' }, el('h3', { texte: 'Votre box' }),
      rang('Modèle', systeme.modele || appareil.nom || '—'),
      rang('Fibre', fibre === true ? 'Signal présent' : fibre === false ? 'Signal coupé' : '—', fibre === false),
      acces('Détails', 'Tous les détails', ''),
      acces('Avancé', 'Réseau avancé', avance.texte, avance.alerte)),
    el('section', { classe: 'freebox-carte-apercu' }, el('h3', { texte: 'Maison et appels' }),
      rang('Alarme', details.maison?.alarme || 'État non disponible'),
      rang('Appels manqués', Number.isSafeInteger(manques) ? String(manques) : '—', manques > 0),
      acces('Maison', 'Capteurs', String(details.maison?.capteurs?.length ?? '—'))));
}
