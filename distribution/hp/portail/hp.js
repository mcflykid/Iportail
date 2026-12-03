import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { el, jsonGet, svg } from '/app/dom.js';

const nombreFrancais = new Intl.NumberFormat('fr-FR');
const lire = (valeurs, libelle) => valeurs.find((valeur) => valeur.libelle === libelle)?.valeur;
const texte = (valeur, repli = '—') => typeof valeur === 'string' && valeur.trim() ? valeur
  : typeof valeur === 'number' && Number.isFinite(valeur) ? nombreFrancais.format(valeur) : repli;
const pourcentage = (valeur) => typeof valeur === 'number' && Number.isFinite(valeur) && valeur >= 0 && valeur <= 100 ? valeur : null;

function symbole() {
  return svg('svg', { viewBox: '0 0 48 48', 'aria-hidden': 'true' },
    svg('path', { d: 'M13 17V7h22v10M11 34H6V18h36v16h-5M13 28h22v13H13zM34 23h.1' }));
}

function jauge(nom, niveau, classe) {
  const pct = pourcentage(niveau);
  const progression = pct === null
    ? el('div', { classe: 'hp-jauge hp-indisponible', role: 'img', 'aria-label': `${nom} : niveau indisponible` })
    : el('progress', { classe: `hp-jauge ${classe}`, max: '100', value: String(pct), 'aria-label': nom });
  return el('section', { classe: 'hp-encre-carte' },
    el('div', { classe: 'hp-encre-entete' }, el('span', { classe: `hp-encre-puce ${classe}` }),
      el('h2', { texte: nom }), el('strong', { texte: pct === null ? '—' : `${pct} %` })), progression);
}

export async function ouvrirHP({ autorise = () => document.body.classList.contains('session-ouverte'), source } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('hp')) return document.querySelector('.hp-fenetre[open]');
  if (!document.querySelector('link[href="/app/modules/hp/hp.css"]'))
    document.head.append(el('link', { rel: 'stylesheet', href: '/app/modules/hp/hp.css' }));

  const dialogue = el('dialog', { classe: 'hp-fenetre', 'aria-label': 'Imprimante' });
  const statut = el('p', { classe: 'hp-statut', role: 'status', 'aria-live': 'polite', texte: 'Connexion à l’imprimante…' });
  const etat = el('strong', { classe: 'hp-etat-texte', texte: 'État inconnu' });
  const releve = el('span', { classe: 'hp-releve', texte: '' });
  const noir = el('div', { classe: 'hp-encre-emplacement' });
  const couleur = el('div', { classe: 'hp-encre-emplacement' });
  const details = el('dl', { classe: 'hp-details' });
  const panneau = el('main', { classe: 'hp-contenu' },
    el('section', { classe: 'hp-hero' },
      el('div', { classe: 'hp-icone' }, symbole()),
      el('div', { classe: 'hp-identite' }, el('p', { classe: 'hp-sur-titre', texte: 'IMPRIMANTE RÉSEAU' }),
        el('h1', { texte: 'Imprimante' }), el('div', { classe: 'hp-etat' }, el('i', { 'aria-hidden': 'true' }), etat)),
      el('button', { type: 'button', classe: 'hp-actualiser', onclick: () => void actualiser(), 'aria-label': 'Actualiser l’état de l’imprimante' }, 'Actualiser')),
    el('div', { classe: 'hp-encre' }, noir, couleur),
    el('section', { classe: 'hp-detail' }, el('h2', { texte: 'État du périphérique' }), details, releve),
    el('a', { classe: 'hp-dashboard', href: '/admin/api/prive/hp/dashboard', target: '_blank',
      rel: 'noopener noreferrer', texte: 'Ouvrir le tableau de bord' }), statut);
  const entete = el('header', { classe: 'hp-barre' }, el('button', { type: 'button', classe: 'hp-fermer', 'aria-label': 'Fermer l’imprimante', onclick: () => dialogue.close() }, '×'),
    el('span', { classe: 'hp-entete-icone' }, symbole()), el('span', { texte: 'Appareils' }), el('span', { classe: 'hp-separateur', 'aria-hidden': 'true' }, '/'), el('strong', { texte: 'Imprimante' }));
  dialogue.append(entete, panneau);
  document.body.append(dialogue);
  let lecture;
  const detruire = () => { lecture?.abort(); dialogue.remove(); };
  dialogue.addEventListener('close', detruire, { once: true });
  const origine = source ?? document.activeElement;
  equiperFenetre(dialogue, entete, { id: 'hp', titre: 'Imprimante', systeme: 'hp', privee: true,
    autorise, source: origine });
  dialogue.showModal();

  function afficher(valeurs = [], d = {}) {
    const titre = texte(lire(valeurs, 'Modèle'), 'Imprimante');
    panneau.querySelector('h1').textContent = titre;
    entete.querySelector('strong').textContent = titre;
    const niveauNoir = lire(valeurs, 'Encre N.');
    const niveauCouleur = lire(valeurs, 'Encre coul');
    etat.textContent = texte(lire(valeurs, 'État'), 'État inconnu');
    const estEnLigne = texte(lire(valeurs, 'Connexion')) === 'En ligne';
    panneau.querySelector('.hp-etat i').className = estEnLigne ? 'en-ligne' : 'hors-ligne';
    noir.replaceChildren(jauge('Noir', niveauNoir, 'hp-noir'));
    couleur.replaceChildren(jauge('Tricolore', niveauCouleur, 'hp-couleur'));
    const facts = [['Connexion', texte(lire(valeurs, 'Connexion'))], ['Impressions', texte(lire(valeurs, 'Impressions'))],
      ['Papier', texte(lire(valeurs, 'Bac'))], ['Consommables', texte(lire(valeurs, 'Consommables'))]];
    details.replaceChildren(...facts.flatMap(([label, value]) => [el('dt', { texte: label }), el('dd', { texte: value })]));
    releve.textContent = lire(valeurs, 'Dernier relevé') ? `Dernier relevé à ${lire(valeurs, 'Dernier relevé')}` : '';
    statut.textContent = d.demo ? 'Données de démonstration' : d.erreur ? 'Lecture momentanément indisponible' : '';
  }
  async function actualiser() {
    lecture?.abort();
    const requete = new AbortController(); lecture = requete;
    statut.textContent = 'Actualisation…';
    try {
      const [service, appareil] = await Promise.all([
        jsonGet('/admin/api/prive/service/imprimante', { signal: requete.signal }),
        jsonGet('/admin/api/prive/appareil/hp', { signal: requete.signal }),
      ]);
      if (requete.signal.aborted || !dialogue.open || !autorise()) return;
      afficher(Array.isArray(service.valeurs) ? service.valeurs : [], { ...service, appareil });
    } catch {
      if (!requete.signal.aborted && dialogue.open) afficher([], { erreur: true });
    }
  }
  void actualiser();
  return dialogue;
}
