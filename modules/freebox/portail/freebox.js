import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { el, svg, jsonGet } from '/app/dom.js';

const SECTIONS = ['Aperçu', 'Wi-Fi', 'Appels', 'DHCP', 'Redirections', 'Maison'];
const etats = new Set(['En ligne', 'Hors ligne', 'Connexion', 'Déconnexion']);
const texte = (v, repli = '—') => typeof v === 'string' && v.trim() ? v
  : typeof v === 'boolean' ? (v ? 'Oui' : 'Non')
    : typeof v === 'number' && Number.isFinite(v) ? new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(v) : repli;
const valeur = (v, unite = '') => v == null || typeof v === 'object' ? '—' : `${v}${unite}`;
const nombre = (v, unite = '') => typeof v === 'number' && Number.isFinite(v) ? `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(v)}${unite}` : '—';
const temps = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0
  ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(v * 1000)) : '—';
const debit = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0
  ? `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(v >= 1_000_000 ? v / 1_000_000 : v >= 1_000 ? v / 1_000 : v)} ${v >= 1_000_000 ? 'Mo/s' : v >= 1_000 ? 'Ko/s' : 'o/s'}` : '—';
const cellule = (cle, v) => cle === 'date' ? temps(v)
  : cle === 'descendant' || cle === 'montant' ? debit(v)
    : cle === 'vitesse' ? nombre(v, ' Mbit/s')
    : texte(v);

function icone() {
  return svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    svg('path', { d: 'M12 4.5c.9 0 1.7.5 2.3 1.4l4.5 6.5c.7 1 .1 2.4-1.1 2.4H6.3c-1.2 0-1.8-1.4-1.1-2.4l4.5-6.5c.6-.9 1.4-1.4 2.3-1.4zM4.5 17.5h15M9 20h.01M12 20h.01M15 20h.01' }));
}

function ligne(libelle, contenu) {
  return el('div', { classe: 'freebox-ligne' }, el('dt', { texte: libelle }), el('dd', { texte: contenu }));
}

function listeTableau(titre, elements, colonnes, vide) {
  const section = el('section', { classe: 'freebox-section' }, el('h2', { texte: titre }));
  if (!Array.isArray(elements) || !elements.length) {
    section.append(el('p', { classe: 'freebox-vide', role: 'status', texte: vide }));
    return section;
  }
  const table = el('table', {},
    el('thead', {}, el('tr', {}, ...colonnes.map(([, libelle]) => el('th', { scope: 'col', texte: libelle })))),
    el('tbody', {}, ...elements.map((item) => el('tr', {}, ...colonnes.map(([cle]) => el('td', { texte: cellule(cle, item?.[cle]) }))))));
  section.append(el('div', { classe: 'freebox-tableau', role: 'region', 'aria-label': titre, tabindex: '0' }, table));
  return section;
}

function apercu(resume, detail, appareil) {
  const mesures = Array.isArray(resume?.mesures) ? resume.mesures : [];
  const systeme = resume?.systeme ?? detail?.systeme ?? {};
  const fibre = resume?.fibre ?? detail?.fibre ?? {};
  const carte = el('section', { classe: 'freebox-section' }, el('h2', { texte: 'État et connexion' }));
  const details = el('dl', { classe: 'freebox-mesures' });
  details.append(
    ligne('État', etats.has(mesures.find((m) => m.libelle === 'État')?.valeur) ? mesures.find((m) => m.libelle === 'État').valeur : texte(appareil?.etat, 'Indisponible')),
    ligne('Débit descendant', debit(mesures.find((m) => m.libelle === 'Débit ↓')?.valeur)),
    ligne('Débit montant', debit(mesures.find((m) => m.libelle === 'Débit ↑')?.valeur)),
    ligne('Fibre', texte(fibre.etat ?? fibre.etatFibre)),
    ligne('Fabricant / modèle', [systeme.fabricant, systeme.modele].filter(Boolean).join(' · ') || texte(appareil?.nom)),
    ligne('Micrologiciel', texte(systeme.firmware)),
    ligne('Durée de fonctionnement', typeof systeme.duree === 'number' ? `${Math.floor(systeme.duree / 86400)} j` : '—'),
  );
  carte.append(details);
  const mesuresServeur = Array.isArray(resume?.sections) ? resume.sections.flatMap((s) => s.mesures ?? []) : [];
  const thermiques = mesuresServeur.filter((m) => /temp|cpu|disque/i.test(m.libelle ?? ''));
  if (thermiques.length) carte.append(el('dl', { classe: 'freebox-mesures' },
    ...thermiques.map((m) => ligne(m.libelle, valeur(m.valeur, m.unite ? ' ' + m.unite : '')))));
  const bornes = Array.isArray(resume?.bornes) ? resume.bornes : [];
  const reseau = el('section', { classe: 'freebox-section' }, el('h2', { texte: 'Points d’accès Wi-Fi' }));
  if (!bornes.length) reseau.append(el('p', { classe: 'freebox-vide', role: 'status', texte: 'Aucun point d’accès Wi-Fi disponible.' }));
  else reseau.append(...bornes.map((b) => el('p', { classe: 'freebox-resume', texte: `Borne ${valeur(b.numero)} · bande ${texte(b.bande)} GHz · ${valeur(b.total)} appareil(s)` })));
  return el('div', { classe: 'freebox-grille' }, carte, reseau,
    listeTableau('Ports Ethernet', resume?.ports, [['numero', 'Port'], ['lien', 'Lien'], ['vitesse', 'Vitesse']], 'Aucune information de port disponible.'),
    listeTableau('Appels récents', Array.isArray(resume?.appels) ? resume.appels : detail?.appels,
      [['type', 'Type'], ['nom', 'Contact'], ['date', 'Date']], 'Aucun appel récent disponible.'));
}

function wifi(resume) {
  const bornes = Array.isArray(resume?.bornes) ? resume.bornes : [];
  const contenu = el('div', { classe: 'freebox-grille' });
  if (!bornes.length) contenu.append(el('p', { classe: 'freebox-vide', role: 'status', texte: 'Les points d’accès Wi-Fi ne sont pas accessibles avec les droits actuels.' }));
  for (const borne of bornes) {
    contenu.append(el('section', { classe: 'freebox-section' },
      el('h2', { texte: `Borne ${valeur(borne.numero)} · ${texte(borne.bande)} GHz` }),
      el('p', { classe: 'freebox-resume', texte: `${valeur(borne.total)} appareil(s) associé(s)` }),
      listeTableau('Appareils associés', borne.stations, [['nom', 'Nom'], ['signal', 'Signal'], ['descendant', 'Émis'], ['montant', 'Reçu']], 'Aucun appareil associé détecté.')));
  }
  return contenu;
}

function maison(detail) {
  const m = detail?.maison ?? {};
  const contenu = el('div', { classe: 'freebox-grille' },
    el('section', { classe: 'freebox-section' }, el('h2', { texte: 'Alarme' }),
      el('p', { classe: 'freebox-etat', texte: texte(m.alarme, 'État non disponible') })),
    listeTableau('Capteurs', Array.isArray(m.capteurs) ? m.capteurs.flatMap((c) => (c.mesures ?? []).map((x) => ({ nom: c.nom, mesure: x.libelle, valeur: valeur(x.valeur) }))) : [],
      [['nom', 'Capteur'], ['mesure', 'Mesure'], ['valeur', 'Valeur']], 'Aucun capteur accessible.'));
  if ((detail?.droits ?? []).includes('home')) contenu.prepend(el('p', { classe: 'freebox-vide', role: 'status', texte: 'La Freebox n’a pas accordé le droit de lecture Maison.' }));
  return contenu;
}

function renduSection(nom, donnees) {
  if (nom === 'Aperçu') return apercu(donnees.resume, donnees.details, donnees.appareil);
  if (nom === 'Wi-Fi') return wifi(donnees.resume);
  if (nom === 'Appels') return listeTableau('Journal des appels', donnees.details?.appels,
    [['type', 'Type'], ['nom', 'Contact'], ['numero', 'Numéro'], ['date', 'Date']], 'Aucun appel accessible.');
  if (nom === 'DHCP') return el('div', { classe: 'freebox-grille' },
    el('section', { classe: 'freebox-section' }, el('h2', { texte: 'Plage DHCP' }), el('dl', { classe: 'freebox-mesures' },
      ligne('Service', donnees.details?.dhcp?.actif === true ? 'Actif' : donnees.details?.dhcp?.actif === false ? 'Désactivé' : '—'),
      ligne('Début', texte(donnees.details?.dhcp?.debut)), ligne('Fin', texte(donnees.details?.dhcp?.fin)))),
    listeTableau('Baux attribués', donnees.details?.dhcp?.baux?.map((b) => ({ ...b, type: b.fixe ? 'Réservé' : 'Dynamique', restant: nombre(b.restant, ' s') })),
      [['ip', 'Adresse IP locale'], ['type', 'Type'], ['restant', 'Bail restant']], 'Aucun bail DHCP accessible.'));
  if (nom === 'Redirections') return listeTableau('Redirections de ports', donnees.details?.redirections?.map((r) => ({
    protocole: r.protocole, port: r.debut === r.fin || r.fin == null ? r.debut : `${r.debut}–${r.fin}`,
    destination: `${r.destination}:${r.local}`, active: r.active === true ? 'Active' : r.active === false ? 'Désactivée' : '—',
  })), [['protocole', 'Protocole'], ['port', 'Port externe'], ['destination', 'Destination locale'], ['active', 'État']], 'Aucune redirection accessible.');
  return maison(donnees.details);
}

export async function ouvrirFreebox({ autorise = () => document.body.classList.contains('session-ouverte') } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('freebox')) return document.querySelector('.freebox-fenetre[open]');
  if (!document.querySelector('link[href="/app/modules/freebox/freebox.css"]'))
    document.head.append(el('link', { rel: 'stylesheet', href: '/app/modules/freebox/freebox.css' }));

  const dialogue = el('dialog', { classe: 'freebox-fenetre', 'aria-label': 'Freebox', closedby: 'any' });
  const titre = el('h1', { texte: 'Freebox', autofocus: true, tabindex: '-1' });
  const barre = el('header', { classe: 'freebox-entete' },
    el('button', { type: 'button', classe: 'freebox-fermer', 'aria-label': 'Fermer Freebox', onclick: () => dialogue.close() }, '×'),
    el('span', { classe: 'freebox-icone' }, icone()), titre,
    el('button', { type: 'button', classe: 'freebox-actualiser', onclick: () => void actualiser(true) }, 'Actualiser'));
  const navigation = el('nav', { classe: 'freebox-onglets', role: 'tablist', 'aria-label': 'Sections Freebox' });
  const contenu = el('main', { classe: 'freebox-contenu', id: 'freebox-contenu', role: 'tabpanel', tabindex: '0', 'aria-live': 'polite', 'aria-busy': 'true' },
    el('p', { classe: 'freebox-vide', role: 'status', texte: 'Lecture des informations de la Freebox…' }));
  const statut = el('p', { classe: 'freebox-statut', role: 'status', 'aria-live': 'polite', hidden: true });
  dialogue.append(barre, navigation, contenu, statut); document.body.append(dialogue);
  let donnees = {}, selection = 'Aperçu', revision = 0;
  const boutons = new Map();
  function onglet(nom) {
    selection = nom;
    contenu.setAttribute('aria-labelledby', `freebox-tab-${SECTIONS.indexOf(nom)}`);
    for (const [libelle, bouton] of boutons) {
      const actif = libelle === nom;
      bouton.setAttribute('aria-selected', String(actif)); bouton.tabIndex = actif ? 0 : -1;
    }
    contenu.replaceChildren(renduSection(nom, donnees)); contenu.setAttribute('aria-busy', 'false');
  }
  for (const [index, nom] of SECTIONS.entries()) {
    const bouton = el('button', { type: 'button', role: 'tab', id: `freebox-tab-${index}`, 'aria-controls': 'freebox-contenu', 'aria-selected': 'false', tabindex: '-1', texte: nom });
    bouton.addEventListener('click', () => onglet(nom));
    bouton.addEventListener('keydown', (event) => {
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const i = SECTIONS.indexOf(nom);
      const prochain = event.key === 'Home' ? SECTIONS[0] : event.key === 'End' ? SECTIONS.at(-1)
        : SECTIONS[(i + (event.key === 'ArrowRight' ? 1 : SECTIONS.length - 1)) % SECTIONS.length];
      boutons.get(prochain).focus(); onglet(prochain);
    });
    boutons.set(nom, bouton); navigation.append(bouton);
  }
  async function actualiser(annonce = false) {
    const generation = ++revision;
    contenu.setAttribute('aria-busy', 'true');
    const routes = [
      ['resume', '/admin/api/prive/serveur/freebox'],
      ['details', '/admin/api/prive/freebox/details'],
      ['appareil', '/admin/api/prive/appareil/freebox'],
    ];
    const resultats = await Promise.allSettled(routes.map(([, route]) => jsonGet(route)));
    if (!dialogue.isConnected || generation !== revision) return;
    donnees = Object.fromEntries(resultats.flatMap((resultat, i) => resultat.status === 'fulfilled'
      ? [[routes[i][0], routes[i][0] === 'resume' ? { ...resultat.value, ...resultat.value.complements } : resultat.value]] : []));
    const erreurs = resultats.filter((r) => r.status === 'rejected').length;
    statut.hidden = !erreurs;
    statut.textContent = erreurs === routes.length ? 'La Freebox est indisponible. Vérifiez sa connexion et les droits accordés.'
      : erreurs ? 'Certaines informations ne sont pas disponibles avec les droits actuels.' : '';
    onglet(selection);
    if (annonce && !erreurs) { statut.hidden = false; statut.textContent = 'Informations actualisées.'; }
  }
  equiperFenetre(dialogue, barre, { id: 'freebox', titre: 'Freebox', privee: true });
  dialogue.addEventListener('close', () => { revision++; dialogue.remove(); }, { once: true });
  dialogue.showModal();
  void actualiser();
  return dialogue;
}
