// Catalogue d’apps dans Réglages > Apps : liste, fiche et actions (installer, activer, désactiver, ouvrir).
// Le serveur reste la source de vérité : l’écran n’annonce un résultat qu’après la réponse confirmée de l’opération.
import { el } from '/app/dom.js';
import { api } from '/app/connexion.js';
import { APPS_SOURCES } from '/app/apps-sources-modele.js';
import { correspondRecherche } from './reglages-modele.js';

export const PREFIXE_FICHE = 'module:';

// Marques reconnaissables : fichiers d’icônes déjà livrés avec iPortail. Les autres apps reçoivent un pictogramme de leur famille.
const ICONES = {
  freebox: '/assets/icons-v2/apps/freebox.png', synology: '/assets/icons-v2/apps/synology.png', hp: '/assets/icons-v2/apps/hp.png',
  playstation: '/assets/icons-v2/playstation.svg', xbox: '/assets/icons-v2/xbox.svg', appletv: '/assets/icons-v2/appletv.svg',
  fichiers: '/assets/icons-v2/systeme/fichiers.png', maison: '/assets/icons-v2/systeme/maison.png',
};
const COULEURS = { Appareils: 'bleu', Maison: 'orange', Information: 'cyan', Utilitaires: 'gris', Autres: 'gris' };
const CHEMIN_DEFAUT = ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'];

export const ETATS = {
  disponible: 'Disponible', active: 'Installée', desactivee: 'Désactivée', indisponible: 'Indisponible',
};
export function libelleEtat(e) {
  if (e.operation) return { installation: 'Installation en cours…', activation: 'Activation en cours…', desactivation: 'Désactivation en cours…' }[e.operation];
  if (e.statut === 'active') return e.redemarrageRequis ? 'En attente de redémarrage' : 'Installée · active';
  if (e.statut === 'desactivee') return 'Installée · désactivée';
  if (e.statut === 'indisponible') return 'Indisponible';
  return 'Disponible';
}

// Filtre commun à la liste et aux tests : « Tout » ou « Installées », puis la recherche texte.
export function filtrerCatalogue(apps, { vue = 'tout', recherche = '' } = {}) {
  return apps.filter((a) => (vue === 'tout' || a.statut === 'active' || a.statut === 'desactivee')
    && correspondRecherche(recherche, a.nom, a.categorie, a.description, libelleEtat(a)));
}

export function creerCatalogue({ ligne, groupe, segmente, rafraichir, ouvrirPlacement, fermerReglages, modele, changerModules }) {
  let apps = [], etat = 'attente', vue = 'tout', recherche = '', message = null, enCours = null;

  async function charger() {
    etat = 'chargement';
    const r = await api('prive/catalogue-apps');
    if (r.ok && Array.isArray(r.donnees?.apps)) { apps = r.donnees.apps; etat = 'ok'; } else etat = r.statut === 401 ? 'session' : 'erreur';
    return etat;
  }

  const trouver = (id) => apps.find((a) => a.id === id);
  const modulesActifs = () => apps.filter((a) => a.statut === 'active' && !a.redemarrageRequis).map((a) => a.id);

  function icone(e, classe = 'ios-pict photo') {
    const m = modele();
    const placee = m.apps?.[e.id]?.icone;
    const image = ICONES[e.id] ?? placee;
    if (image) return el('img', { classe, src: image, alt: '' });
    const noeud = el('span', { classe: 'ios-pict', 'data-c': COULEURS[e.categorie] ?? 'gris' });
    const tracer = (d) => { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); return p; };
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    s.append(...(APPS_SOURCES[e.id]?.chemins ?? CHEMIN_DEFAUT).map(tracer));
    noeud.append(s);
    return noeud;
  }

  // Lance l’opération côté serveur. Le résultat affiché vient de la réponse, jamais d’une hypothèse locale.
  async function operer(id, operation, libelleSucces) {
    if (enCours) return;
    enCours = id; message = null;
    const e = trouver(id);
    if (e) e.operation = { installer: 'installation', activer: 'activation', desactiver: 'desactivation' }[operation];
    rafraichir();
    const r = await api(`prive/catalogue-apps/${encodeURIComponent(id)}/${operation}`, { method: 'POST', corps: {} });
    enCours = null;
    if (e) e.operation = null;
    if (r.ok && r.donnees?.app) {
      apps = apps.map((a) => (a.id === id ? r.donnees.app : a));
      message = { ok: true, texte: r.donnees.redemarrageRequis ? `L’app ${r.donnees.app.nom} : choix enregistré, appliqué au prochain redémarrage du serveur.`
        : r.donnees.inchange ? `L’app ${r.donnees.app.nom} était déjà dans cet état.` : libelleSucces(r.donnees.app) };
    } else {
      message = { ok: false, texte: r.donnees?.erreur ?? (r.statut === 401 ? 'Session expirée : reconnectez-vous.' : 'Le serveur n’a pas répondu. Aucune modification n’est confirmée.') };
    }
    await charger();       // relit l’état réel (dépendances, attente de redémarrage)
    changerModules(modulesActifs());
    rafraichir();
  }

  function confirmerDesactivation(e, racine, lancer) {
    const titre = el('h1', { id: 'cat-desactiver-titre', texte: `Désactiver « ${e.nom} » ?` });
    const consequences = [
      'L’app disparaît de la recherche, de l’accueil et de la bibliothèque, et ses routes privées sont fermées.',
      'Réglages et données sont conservés : l’app revient telle quelle à la réactivation.',
      ...(e.widgets.length ? ['Les widgets (' + e.widgets.join(', ') + ') gardent leurs mesures ; seul leur lien vers l’app est retiré.'] : []),
    ];
    const feuille = el('dialog', { classe: 'ios-feuille-actions', 'aria-labelledby': titre.id }, titre,
      el('ul', { classe: 'cat-consequences' }, consequences.map((t) => el('li', { texte: t }))),
      el('form', { method: 'dialog' },
        el('button', { type: 'submit', value: 'oui', classe: 'rouge', texte: 'Désactiver' }),
        el('button', { type: 'submit', value: 'non', autofocus: true, texte: 'Annuler' })));
    racine.append(feuille);
    feuille.addEventListener('close', () => { const oui = feuille.returnValue === 'oui'; feuille.remove(); if (oui) lancer(); }, { once: true });
    feuille.showModal();
  }

  const dependantsTexte = (ids) => ids.map((id) => trouver(id)?.nom ?? id).join(', ');

  // ---------- liste ----------
  function ligneApp(e, ouvrir) {
    return ligne({ icone: icone(e), titre: e.nom, sousTitre: `${e.categorie} · ${libelleEtat(e)}`, chevron: true,
      destination: 'app-' + e.id, onclick: () => ouvrir(PREFIXE_FICHE + e.id), classe: 'cat-ligne' });
  }
  function controles(zone, redessiner) {
    const choix = segmente('Afficher', [['tout', 'Tout'], ['installees', 'Installées']], vue, (v) => { vue = v; redessiner(); }, { classe: 'cat-segmente' });
    return choix;
  }

  // ---------- fiche ----------
  function fiche(id, { racine, placee }) {
    const e = trouver(id);
    const statut = el('p', { classe: 'ios-pied cat-statut', role: 'status', 'aria-live': 'polite' });
    if (message) { statut.textContent = message.texte; statut.classList.toggle('rouge', !message.ok); }
    if (!e) return [el('p', { classe: 'ios-pied', texte: etat === 'chargement' || etat === 'attente' ? 'Chargement du catalogue…' : 'Cette app n’est plus dans le catalogue.' }), statut];
    const occupe = Boolean(e.operation) || enCours !== null;
    const bouton = (texte, operation, succes, { principal = true } = {}) => el('button', { type: 'button', classe: 'cat-bouton' + (principal ? '' : ' secondaire'),
      disabled: occupe, 'aria-busy': e.operation ? 'true' : null, 'data-action': operation, texte: e.operation ? libelleEtat(e) : texte,
      onclick: () => operer(id, operation, succes) });
    // L’ouverture passe par le gestionnaire commun de l’accueil (mêmes contrôles d’accès) ; Réglages se ferme d’abord.
    const ouvrirApp = async () => {
      await fermerReglages();
      dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: e.id } }));
    };
    const capsule = e.operation ? el('span', { classe: 'cat-bouton', tabindex: '-1', 'aria-busy': 'true', role: 'status', texte: libelleEtat(e) })
      : e.actions.includes('installer') ? bouton('Installer', 'installer', (a) => `L’app ${a.nom} est installée et active.`)
        : e.actions.includes('activer') ? bouton('Activer', 'activer', (a) => `L’app ${a.nom} est de nouveau active.`)
          : e.actions.includes('ouvrir') && !e.redemarrageRequis ? el('button', { type: 'button', classe: 'cat-bouton', 'data-action': 'ouvrir', texte: 'Ouvrir',
            onclick: ouvrirApp })
            : null;
    const entete = el('section', { classe: 'ios-hero ios-hero-conteneur cat-hero', 'aria-label': 'Fiche de l’app' }, icone(e, 'ios-pict photo'),
      el('h3', { texte: e.nom }), el('p', { texte: `${e.categorie} · ${libelleEtat(e)}` }), capsule);
    const texte = (t) => el('div', { classe: 'ios-ligne cat-texte' }, el('span', { texte: t }));
    const blocs = [entete, statut];
    if (e.motif) blocs.push(groupe('Indisponible', [texte(e.motif.texte)], e.motif.code === 'serveur' ? 'Le serveur a retiré cette app. Elle ne peut être rétablie que par son administrateur.' : null));
    if (e.redemarrageRequis) blocs.push(groupe('En attente de redémarrage', [texte('Cette app est activée dans le catalogue, mais le serveur ne l’a pas chargée au démarrage. Elle sera disponible après son prochain redémarrage ; son état sera alors reconfirmé ici.')]));
    blocs.push(groupe('Rôle', [texte(e.description || 'Aucune description.')]));
    blocs.push(groupe('Informations', [
      ligne({ titre: 'Portée', valeur: e.portee === 'publique' ? 'Publique' : e.sessionReelle ? 'Privée · session requise' : 'Privée' }),
      ligne({ titre: 'Origine', valeur: e.origine === 'integre' ? 'Intégrée à l’image' : 'Distribuée avec iPortail' }),
      ligne({ titre: 'Compatibilité', valeur: e.motif?.code === 'incompatible' ? e.motif.texte : 'Compatible avec cette version' }),
      ...(e.version ? [ligne({ titre: 'Version', valeur: e.version })] : []),
    ]));
    if (e.prerequis.length) blocs.push(groupe('Prérequis à configurer', e.prerequis.map(texte), 'Le catalogue ne modifie aucune configuration : ces éléments restent à régler dans l’app ou sur le serveur.'));
    if (e.widgets.length) blocs.push(groupe('Widgets associés', e.widgets.map(texte), 'Les widgets lisent des sources partagées du portail. Désactiver l’app retire seulement leur lien vers elle.'));
    if (e.dependances.length) blocs.push(groupe('Dépend de', e.dependances.map((d) => ligne({ titre: trouver(d)?.nom ?? d, valeur: trouver(d) ? libelleEtat(trouver(d)) : 'Inconnue' }))));
    if (e.dependants.length) blocs.push(groupe('Utilisée par', e.dependants.map((d) => ligne({ titre: trouver(d)?.nom ?? d, valeur: 'Active' })),
      `Désactivez d’abord ${dependantsTexte(e.dependants)} pour désactiver cette app.`));
    if (e.statut === 'active' || e.statut === 'desactivee') {
      blocs.push(groupe('Affichage', [placee
        ? ligne({ titre: 'Raccourcis', sousTitre: 'Accueil, Dock et bibliothèque', chevron: true, destination: 'placement', onclick: () => ouvrirPlacement(id) })
        : ligne({ titre: 'Raccourcis', valeur: 'Bibliothèque d’apps' })],
      'Placer un raccourci est un réglage distinct : il n’installe ni n’active l’app.'));
    }
    const actions = [];
    if (e.actions.includes('desactiver')) actions.push(ligne({ titre: 'Désactiver', rouge: true, desactive: occupe,
      onclick: () => confirmerDesactivation(e, racine, () => operer(id, 'desactiver', (a) => `L’app ${a.nom} est désactivée. Réglages et données conservés.`)) }));
    if (actions.length) blocs.push(groupe(null, actions, e.indispensable ? null : 'Une app désactivée conserve ses réglages et ses données.'));
    return blocs;
  }

  return { charger, fiche, ligneApp, controles, trouver, icone, etat: () => etat, apps: () => apps, vue: () => vue, recherche: (v) => { if (v !== undefined) recherche = v; return recherche; },
    message: () => message, effacerMessage: () => { message = null; } };
}
