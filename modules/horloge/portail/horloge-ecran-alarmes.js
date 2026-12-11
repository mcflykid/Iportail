import { el } from '/app/socle.js';
import { ALARMES_MAX, CLE_ALARMES, creerServiceAlarmes, heureValide } from './horloge-alarmes.js';
import { autoriserSon, sonner } from './horloge-son.js';

let service, veille;
let arreterSon, signaux = [];
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const SEMAINE = [1, 2, 3, 4, 5, 6, 0];
const formatDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const bouton = (texte, onclick, attributs = {}) => el('button', { type: 'button', classe: 'horloge-capsule', texte, onclick, ...attributs });

function surveillerSon() {
  if (arreterSon && !service.lire().some((a) => signaux.some(([id, date]) => a.id === id && a.signal?.date === date))) {
    arreterSon();
    arreterSon = null;
  }
}

export function activerAlarmes() {
  if (!service) {
    service = creerServiceAlarmes({ heureCourante: () => Date.now(), sonner: (ids) => {
      arreterSon?.();
      signaux = service.lire().filter((a) => ids.includes(a.id)).map((a) => [a.id, a.signal.date]);
      arreterSon = sonner();
    } });
    service.ecouter(surveillerSon);
    const reprendre = () => { if (!document.hidden) void actualiser(); };
    document.addEventListener('visibilitychange', reprendre);
    window.addEventListener('pageshow', reprendre);
    window.addEventListener('storage', (e) => { if (e.key === CLE_ALARMES || e.key === null) void actualiser(); });
  }
  void actualiser();
  return service;
}

async function actualiser(action = service.actualiser()) {
  await action;
  clearTimeout(veille);
  const prochaines = service.lire().filter((a) => a.active).map((a) => a.prochaine);
  if (prochaines.length) veille = setTimeout(() => { void actualiser(); },
    Math.max(0, Math.min(60_000, Math.min(...prochaines) - Date.now())));
}

export function ecranAlarmes(ajouter) {
  const formulaire = el('div');
  const liste = el('ul', { classe: 'horloge-alarmes' });
  const vide = el('p', { classe: 'horloge-note', texte: 'Aucune alarme. Utilisez Ajouter une alarme pour en programmer une.' });
  const stockage = el('p', { classe: 'horloge-note', texte: 'Stockage indisponible. Les alarmes sont conservées pendant cette ouverture de la page.' });
  const limite = el('p', { classe: 'horloge-note', texte: 'Limite de ' + ALARMES_MAX + ' alarmes atteinte.' });

  function edition(alarme) {
    const champ = el('input', { type: 'time', required: true, value: alarme?.heure ?? '' });
    const cases = SEMAINE.map((j) => el('input', { type: 'checkbox', value: j, checked: alarme?.jours.includes(j) }));
    const envoyer = el('button', { type: 'submit', classe: 'horloge-capsule', texte: 'Enregistrer' });
    const sauver = async (e) => {
      e.preventDefault();
      if (envoyer.disabled) return;
      if (!heureValide(champ.value)) { champ.focus(); return; }
      envoyer.disabled = true;
      autoriserSon();
      const jours = SEMAINE.filter((_, i) => cases[i].checked).sort((a, b) => a - b);
      await actualiser(service.enregistrer(alarme?.id, champ.value, jours));
      fermer();
    };
    const fermer = () => {
      if (!formulaire.contains(champ)) return;
      formulaire.replaceChildren();
      const edition = alarme && liste.querySelector('#horloge-editer-' + alarme.id);
      (edition || (ajouter.disabled ? liste.querySelector('button') : ajouter))?.focus();
    };
    formulaire.replaceChildren(el('form', { classe: 'horloge-formulaire', 'aria-label': alarme ? 'Modifier l’alarme' : 'Nouvelle alarme', onsubmit: sauver },
      el('label', { classe: 'horloge-champ' }, el('span', { texte: 'Heure' }), champ),
      el('fieldset', { classe: 'horloge-jours' }, el('legend', { texte: 'Répéter' }),
        ...SEMAINE.map((j, i) => el('label', {}, cases[i], el('span', { texte: JOURS[j] }))),
        el('p', { classe: 'horloge-note', texte: 'Sans jour sélectionné, l’alarme sonne une fois.' })),
      el('div', { classe: 'horloge-actions' }, bouton('Annuler', fermer), envoyer)));
    champ.focus();
  }

  function carte(a) {
    const nom = 'l’alarme de ' + a.heure;
    const actif = el('input', { id: 'horloge-active-' + a.id, type: 'checkbox', role: 'switch', checked: a.active,
      'aria-label': 'Alarme de ' + a.heure, onchange: () => {
        if (actif.checked) autoriserSon();
        void actualiser(service.activer(a.id, actif.checked));
      } });
    const repetition = SEMAINE.filter((j) => a.jours.includes(j)).map((j) => JOURS[j]).join(', ') || 'Une fois';
    const prochaine = a.active ? el('p', {}, 'Prochaine occurrence ', el('time', {
      dateTime: new Date(a.prochaine).toISOString(), texte: formatDate.format(a.prochaine),
    })) : null;
    const aSonne = a.signal?.etat === 'sonnee';
    const action = a.signal && bouton(aSonne ? 'Arrêter' : 'Effacer l’alerte', () => {
      void actualiser(service.acquitter(a.id, a.signal.date));
    }, { id: 'horloge-signal-' + a.id, 'aria-label': aSonne ? 'Arrêter ' + nom : 'Effacer l’alerte de ' + a.heure });
    return el('li', { classe: 'horloge-alarme' },
      el('div', { classe: 'horloge-alarme-tete' }, el('time', { dateTime: a.heure, texte: a.heure }),
        el('label', { classe: 'horloge-interrupteur' }, actif, el('span', { texte: a.active ? 'Activée' : 'Désactivée' }))),
      el('p', { texte: repetition }), prochaine,
      a.signal && el('p', { classe: 'horloge-alerte', texte: (aSonne ? 'Alarme déclenchée' : 'Alarme manquée') + ' · ' + formatDate.format(a.signal.date) }),
      el('div', { classe: 'horloge-actions' }, action,
        bouton('Modifier', () => edition(a), { id: 'horloge-editer-' + a.id, 'aria-label': 'Modifier ' + nom }),
        bouton('Supprimer', () => { void actualiser(service.supprimer(a.id)); },
          { id: 'horloge-supprimer-' + a.id, 'aria-label': 'Supprimer ' + nom })));
  }

  function rafraichir() {
    const alarmes = service.lire();
    const focus = liste.contains(document.activeElement) ? document.activeElement.id : '';
    liste.replaceChildren(...alarmes.map(carte));
    vide.hidden = alarmes.length > 0;
    limite.hidden = alarmes.length < ALARMES_MAX;
    ajouter.disabled = !limite.hidden;
    stockage.hidden = service.persistantes();
    if (focus) {
      const id = focus.replace(/^horloge-(?:supprimer|signal)-/, 'horloge-editer-');
      (liste.querySelector('#' + focus) ?? liste.querySelector('#' + id) ?? liste.querySelector('button') ?? ajouter).focus();
    }
  }

  const noeud = el('div', { classe: 'horloge-vue-alarmes' }, el('p', { classe: 'horloge-note',
    texte: 'Les alarmes suivent l’heure de cet appareil. Après avoir chargé le portail, ouvrez cet onglet pour autoriser le son et gardez la page ouverte. En arrière-plan, le signal peut être retardé et le navigateur peut bloquer le son.' }),
  formulaire, vide, liste, limite, stockage);
  rafraichir();
  return { noeud, rafraichir, ajouter: () => edition(null) };
}
