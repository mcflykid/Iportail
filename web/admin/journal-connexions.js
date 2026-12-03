import { el, fermerAuClicExterieur } from '/app/dom.js';
import { api } from '/app/connexion.js';
import { formatDate } from '/app/region.js';
import { groupe, rangee } from './composants-ios.js';

// [titre, état court, ton de la pastille] : partagés avec la feuille « Depuis votre dernière visite ».
export const TYPES = {
  visite: ['Ouverture du portail', 'Visite'],
  connexion: ['Connexion réussie', 'Réussie', 'ok'],
  refus: ['Connexion refusée', 'Refusée', 'indisponible'],
  blocage: ['Tentative limitée', 'Limitée', 'indisponible'],
  deconnexion: ['Déconnexion', 'Sortie'],
  effacement: ['Tentative d’effacement', 'Refusée', 'indisponible'],
  alteration: ['Altération détectée', 'Alerte', 'indisponible'],
  saturation: ['Journal saturé', 'Alerte', 'attention'],
  reglage: ['Alertes de sécurité réduites', 'Alerte', 'attention'],
};
// Constats d’Iportail lui-même : ni appareil ni lieu, seule leur cause compte.
const CONSTATS = new Set(['alteration', 'saturation']);
export const METHODES = { 'mot-de-passe': 'Mot de passe', double: 'Double authentification', local: 'Mode local sans mot de passe' };
const ORIGINES = { local: 'Réseau local', tunnel: 'Tunnel Cloudflare', direct: 'Internet direct' };
const dates = formatDate('fr-FR', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Europe/Paris' });
const relatives = new Intl.RelativeTimeFormat('fr-FR', { numeric: 'always' });
const nombres = new Intl.NumberFormat('fr-FR');
const pluriel = (n, singulier, pluriel) => nombres.format(n) + ' ' + (n === 1 ? singulier : pluriel);
const pays = new Intl.DisplayNames(['fr'], { type: 'region' });
const heures = formatDate('fr-FR', { timeStyle: 'short', timeZone: 'Europe/Paris' });

// Lieu estimé d’après le réseau : ville, région et pays fournis par le tunnel, sinon la provenance.
export function lieuApproximatif(ligne) {
  const lieu = [ligne.ville, ligne.region, /^[A-Z]{2}$/.test(ligne.pays) ? pays.of(ligne.pays) : ''].filter(Boolean).join(', ');
  return lieu || ORIGINES[ligne.origine] || 'Lieu inconnu';
}

function dateRelative(date, maintenant) {
  const secondes = Math.round((date - maintenant) / 1000);
  if (Math.abs(secondes) < 60) return 'À l’instant';
  for (const [unite, taille] of [['day', 86400], ['hour', 3600], ['minute', 60]]) {
    if (Math.abs(secondes) >= taille) return relatives.format(Math.trunc(secondes / taille), unite);
  }
}

function heure(date, texte = dates.format(date)) {
  return el('time', { datetime: new Date(date).toISOString(), texte });
}

function pastille(ligne) {
  const [, texte, etat] = TYPES[ligne.evenement];
  return el('span', { classe: 'ios-etat', 'data-etat': etat, texte });
}

function ouvrirFiche(ligne, bouton, maintenant) {
  const titre = TYPES[ligne.evenement][0];
  const localisation = [
    ligne.ville, ligne.region, /^[A-Z]{2}$/.test(ligne.pays) ? pays.of(ligne.pays) : '',
  ].filter(Boolean).join(', ');
  const champs = [
    ['Date et heure de Paris', heure(ligne.date)],
    ['Temps écoulé', dateRelative(ligne.date, maintenant)],
    ['Méthode', METHODES[ligne.methode] ?? 'Non renseignée'],
    ['Compte', ligne.compte || (ligne.evenement === 'visite' && ligne.methode !== 'local' ? 'Visiteur anonyme' : 'Non renseigné')],
    CONSTATS.has(ligne.evenement) ? ['Constat', ligne.entree || 'Non renseigné']
      : ligne.evenement === 'reglage' ? ['Changement', ligne.entree || 'Non renseigné'] : ['Entrée', ligne.entree || 'Administration'],
    ['Adresse IP', ligne.ip || 'Inconnue'],
    ['Provenance', ORIGINES[ligne.origine] ?? 'Inconnue'],
    ['Appareil estimé', ligne.appareil],
    ['Système', ligne.systeme],
    ['Navigateur', ligne.navigateur],
  ];
  if (localisation) champs.push(['Localisation réseau', localisation]);
  if (ligne.nombre > 1) champs.push(['Événements regroupés', nombres.format(ligne.nombre)]);
  const fermer = el('button', { type: 'button', autofocus: true, texte: 'Fermer', onclick: () => dialogue.close() });
  const dialogue = el('dialog', { classe: 'journal-fiche', 'aria-label': titre },
    el('header', {}, el('h3', { texte: titre }), fermer),
    el('dl', { classe: 'ios-liste' }, champs.map(([libelle, valeur]) =>
      el('div', { classe: 'ios-ligne' }, el('dt', { texte: libelle }), el('dd', {}, valeur)))));
  fermerAuClicExterieur(dialogue);
  dialogue.addEventListener('close', () => {
    dialogue.remove();
    if (bouton.isConnected) bouton.focus({ preventScroll: true });
  }, { once: true });
  bouton.closest('.journal-prive').append(dialogue);
  dialogue.showModal();
}

// L’intégrité passe avant le bilan : une altération ou une saturation s’affiche en tête de Surveillance.
function alertesIntegrite({ etat, ruptures = [], derniereAlteration, saturation } = {}) {
  const alertes = [];
  if (etat === 'altere') alertes.push(rangee({ titre: 'Journal altéré', classe: 'journal-alerte',
    sousTitre: (ruptures[0]?.texte ?? derniereAlteration?.entree ?? 'Modification détectée') + '. Le fichier a été modifié en dehors d’Iportail.',
    controle: el('span', { classe: 'ios-etat', 'data-etat': 'indisponible', texte: 'Alerte' }) }));
  if (saturation) alertes.push(rangee({ titre: 'Journal saturé', classe: 'journal-alerte',
    sousTitre: 'Un afflux inhabituel de visites ou d’échecs est regroupé par heure. Aucune connexion n’est perdue.',
    controle: el('span', { classe: 'ios-etat', 'data-etat': 'attention', texte: 'Alerte' }) }));
  return alertes;
}

function dessinerBilan(zone, { bilan, sessionsOuvertes, sessionDepuis, diagnostics, integrite, compteProtegeJusqua }) {
  const colonnes = ['heures24', 'jours7'];
  const lignes = [
    ['Connexions réussies', 'connexions'], ['Connexions refusées', 'refus'],
    ['Tentatives limitées', 'limitations'], ['Adresses limitées', 'adressesLimitees'],
  ];
  zone.replaceChildren(groupe('Surveillance', [
    ...alertesIntegrite(integrite),
    // Verrou temporaire du compte après des échecs répartis : il se lève seul ; appareil de confiance et code de secours passent.
    Number.isFinite(compteProtegeJusqua) ? rangee({ titre: 'Compte protégé jusqu’à ' + heures.format(compteProtegeJusqua), classe: 'journal-alerte',
      sousTitre: 'Trop d’échecs répartis. Un appareil de confiance ou un code de secours reste accepté.',
      controle: el('span', { classe: 'ios-etat', 'data-etat': 'attention', texte: 'Protégé' }) }) : null,
    el('table', { classe: 'journal-bilan' },
      el('thead', {}, el('tr', {}, el('td'), ['24 h', '7 jours'].map(texte => el('th', { scope: 'col', texte })))),
      el('tbody', {}, lignes.map(([texte, cle]) => el('tr', {}, el('th', { scope: 'row', texte }),
        colonnes.map(periode => el('td', { texte: nombres.format(bilan[periode][cle]) }))))),
    ),
    el('p', { classe: 'journal-derniere' }, 'Dernière réussite · ',
      bilan.derniereConnexion === null ? 'Aucune dans le journal' : heure(bilan.derniereConnexion)),
    el('p', { classe: 'journal-derniere', texte: pluriel(sessionsOuvertes, 'session administrateur active', 'sessions administrateur actives') }),
    // Une session conservée après un redémarrage reste active : dater son ouverture évite de croire à une connexion absente.
    Number.isFinite(sessionDepuis)
      ? el('p', { classe: 'journal-derniere' }, 'Session courante ouverte le ', heure(sessionDepuis))
      : null,
    integrite?.etat === 'intact' && Number.isFinite(integrite.verifieeLe)
      ? el('p', { classe: 'journal-derniere' }, 'Intégrité vérifiée à ', heure(integrite.verifieeLe, heures.format(integrite.verifieeLe)))
      : null,
  ]));
  if (diagnostics?.atelier3d === 'droits_dossier') {
    zone.prepend(groupe('Atelier 3D', [rangee({
      titre: 'Droits du dossier trop ouverts', sousTitre: 'Matériel MQTT historique non repris.',
    })]));
  }
}

export function journalConnexions() {
  const choisir = (texte, options, valeur) => el('select', { 'aria-label': texte },
    options.map(([id, nom]) => el('option', { value: id, texte: nom, selected: id === valeur })));
  const periode = choisir('Période', [['1', '24 heures'], ['7', '7 jours']], '7');
  const type = choisir('Événement', [['', 'Tous'], ...Object.entries(TYPES).map(([id, [titre]]) => [id, titre])], '');
  const recherche = el('input', { type: 'search', maxlength: 80, placeholder: 'IP, compte, ville, navigateur', 'aria-label': 'Rechercher dans le journal' });
  const chercher = el('button', { type: 'submit', texte: 'Rechercher' });
  const filtres = el('form', { classe: 'journal-filtres' },
    el('label', {}, 'Période', periode), el('label', {}, 'Événement', type),
    el('div', { classe: 'journal-recherche' }, recherche, chercher));
  const bilan = el('div');
  const statut = el('p', { role: 'status', classe: 'ios-pied journal-statut' });
  const liste = el('ol', { classe: 'ios-liste journal-lignes', role: 'list' });
  const reessayer = el('button', { type: 'button', classe: 'journal-reessayer', hidden: true, texte: 'Réessayer' });
  const precedent = el('button', { type: 'button', texte: 'Plus récents' });
  const suivant = el('button', { type: 'button', texte: 'Plus anciens' });
  const numero = el('span');
  const navigation = el('nav', { classe: 'journal-pagination', 'aria-label': 'Pages du journal', hidden: true },
    precedent, numero, suivant);
  const cadre = el('section', { classe: 'journal-prive', 'aria-label': 'Journal des connexions' },
    bilan, filtres, statut, reessayer, liste, navigation,
    el('p', { classe: 'ios-pied', texte: 'Heure de Paris. Conservé 7 jours, sans effacement possible. Les appareils sont estimés. Les limitations passées peuvent avoir expiré.' }));
  let demande = 0, page = 0, curseurs = [0], filtresAppliques;
  let chargerEnCours = false, essai;

  async function charger(index, curseur, origine) {
    const id = ++demande;
    const params = new URLSearchParams(filtresAppliques);
    if (curseur) params.set('avant', String(curseur));
    essai = [index, curseur];
    chargerEnCours = true;
    precedent.setAttribute('aria-disabled', 'true');
    suivant.setAttribute('aria-disabled', 'true');
    reessayer.setAttribute('aria-disabled', 'true');
    statut.textContent = 'Chargement…';
    liste.setAttribute('aria-busy', 'true');
    const r = await api('prive/journal-connexions?' + params);
    if (id !== demande || !cadre.isConnected) return;
    chargerEnCours = false;
    liste.setAttribute('aria-busy', 'false');
    reessayer.removeAttribute('aria-disabled');
    if (!r.ok) {
      const restituerFocus = document.activeElement === origine && navigation.contains(origine);
      navigation.hidden = liste.hidden = true;
      bilan.replaceChildren();
      liste.replaceChildren();
      statut.textContent = r.statut === 401 ? 'Reconnectez-vous pour consulter le journal.' : 'Journal indisponible.';
      reessayer.hidden = r.statut === 401;
      if (restituerFocus) (reessayer.hidden ? chercher : reessayer).focus({ preventScroll: true });
      return;
    }
    const { lignes, suite, totaux } = r.donnees;
    if (index && !lignes.length) { curseurs = [0]; return charger(0, 0, origine); }
    page = index;
    curseurs[index] = curseur;
    if (suite) curseurs[index + 1] = lignes.at(-1).id;
    const maintenant = Date.now();
    const effectif = Object.values(totaux).reduce((s, n) => s + n, 0);
    dessinerBilan(bilan, r.donnees);
    liste.hidden = !lignes.length;
    liste.replaceChildren(...lignes.map(ligne => {
      const bouton = rangee({ titre: TYPES[ligne.evenement][0], classe: 'journal-ligne', chevron: true,
        sousTitre: [dateRelative(ligne.date, maintenant), CONSTATS.has(ligne.evenement) || ligne.evenement === 'reglage' ? ligne.entree : ligne.navigateur].filter(Boolean).join(' · '),
        controle: pastille(ligne), onclick: () => {
          if (!chargerEnCours) ouvrirFiche(ligne, bouton, Date.now());
        } });
      bouton.setAttribute('aria-haspopup', 'dialog');
      return el('li', {}, bouton);
    }));
    numero.textContent = 'Page ' + nombres.format(page + 1);
    precedent.setAttribute('aria-disabled', String(page === 0));
    suivant.setAttribute('aria-disabled', String(!suite));
    const focusActif = origine && document.activeElement === origine;
    navigation.hidden = !page && !suite;
    if (focusActif && navigation.contains(origine)) {
      if (navigation.hidden) chercher.focus({ preventScroll: true });
      else if (origine.getAttribute('aria-disabled') === 'true')
        (origine === suivant ? precedent : suivant).focus({ preventScroll: true });
    }
    if (focusActif && origine === reessayer) chercher.focus({ preventScroll: true });
    reessayer.hidden = true;
    statut.textContent = effectif ? pluriel(effectif, 'événement', 'événements') + ' · ' + numero.textContent
      : 'Aucun événement pour ces filtres.';
  }

  function appliquerFiltres(e) {
    e?.preventDefault();
    filtresAppliques = { jours: periode.value, type: type.value, q: recherche.value.trim(), limite: '3' };
    curseurs = [0];
    liste.replaceChildren();
    navigation.hidden = true;
    void charger(0, 0);
  }

  precedent.onclick = () => {
    if (!chargerEnCours && page) void charger(page - 1, curseurs[page - 1], precedent);
  };
  suivant.onclick = () => {
    if (!chargerEnCours && suivant.getAttribute('aria-disabled') === 'false')
      void charger(page + 1, curseurs[page + 1], suivant);
  };
  reessayer.onclick = () => {
    if (!chargerEnCours && essai) void charger(...essai, reessayer);
  };
  filtres.addEventListener('submit', appliquerFiltres);
  periode.addEventListener('change', appliquerFiltres);
  type.addEventListener('change', appliquerFiltres);
  appliquerFiltres();
  return cadre;
}
