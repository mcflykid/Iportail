// App Store de Réglages : découverte, fiches et administration des modules de l’image.
// Le serveur reste la source de vérité : l’écran n’annonce un résultat qu’après la réponse confirmée de l’opération.
import { el } from '/app/dom.js';
import { api } from '/app/connexion.js';
import { APPS_SOURCES } from '/app/apps-sources-modele.js';
import { iconeSysteme } from '/app/affichage.js';
import { ICONES_SYSTEME } from '/app/icones-apps.js';
import { correspondRecherche } from './reglages-modele.js';

export const PREFIXE_FICHE = 'module:';

const COULEURS = { Appareils: 'bleu', Maison: 'orange', Information: 'cyan', Utilitaires: 'gris', Autres: 'gris' };
const CHEMIN_DEFAUT = ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'];

const VUES = [
  ['decouvrir', 'Découvrir'], ['categories', 'Catégories'], ['recherche', 'Recherche'],
  ['installees', 'Installées'], ['nouveautes', 'Nouveautés'],
];
const ETATS_OPERATION = {
  installer: 'installation', activer: 'activation', desactiver: 'desactivation',
  desinstaller: 'desinstallation', 'supprimer-donnees': 'effacement',
};
const PROGRESSION = {
  installation: 'Installation en cours…', activation: 'Activation en cours…', desactivation: 'Désactivation en cours…',
  desinstallation: 'Désinstallation en cours…', effacement: 'Suppression des données en cours…',
};
export function libelleEtat(e) {
  if (e.operation) return PROGRESSION[e.operation] ?? 'Opération en cours…';
  if (e.statut === 'active') return e.redemarrageRequis ? 'En attente de redémarrage' : 'Installée · active';
  if (e.statut === 'desactivee') return 'Installée · désactivée';
  if (e.statut === 'indisponible') return 'Indisponible';
  return 'Disponible';
}

export function filtrerCatalogue(apps, { vue = 'decouvrir', recherche = '', categorie = '' } = {}) {
  return apps.filter((a) =>
    (vue !== 'installees' || (a.installee ?? ['active', 'desactivee'].includes(a.statut)))
    && (!categorie || a.categorie === categorie)
    && correspondRecherche(recherche, a.nom, a.sousTitre, a.categorie, a.description, libelleEtat(a)));
}

// Options de présentation : l’App Store dit « Obtenir » (vocabulaire des boutiques d’apps), n’affiche pas les raccourcis,
// qui se règlent dans Réglages, et ne propose pas de s’ouvrir lui-même (`ouvrable`). Les opérations et leurs contrôles restent les mêmes partout.
export function creerCatalogue({ ligne, groupe, segmente, rafraichir, ouvrirPlacement, fermerReglages, modele, changerModules,
  libelleInstaller = 'Installer', raccourcis = true, ouvrable = () => true }) {
  let apps = [], etat = 'attente', vue = 'decouvrir', categorie = '', message = null, enCours = null;

  async function charger() {
    etat = 'chargement';
    const r = await api('prive/catalogue-apps');
    if (r.ok && Array.isArray(r.donnees?.apps)) { apps = r.donnees.apps; etat = 'ok'; } else etat = r.statut === 401 ? 'session' : 'erreur';
    return etat;
  }

  const trouver = (id) => apps.find((a) => a.id === id);
  const modulesActifs = () => apps.filter((a) => a.statut === 'active' && !a.redemarrageRequis).map((a) => a.id);

  function icone(e, classe = 'ios-pict photo') {
    if (Object.hasOwn(ICONES_SYSTEME, e.id) || APPS_SOURCES[e.id]?.icone) {
      const tuile = iconeSysteme(e.id, { dansDock: true }).querySelector('.tuile');
      tuile.classList.add('ios-pict', 'cat-icone-native');
      return tuile;
    }
    const image = modele().apps?.[e.id]?.icone;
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
    if (e) e.operation = ETATS_OPERATION[operation];
    rafraichir();
    const r = await api(`prive/catalogue-apps/${encodeURIComponent(id)}/${operation}`, { method: 'POST', corps: operation === 'supprimer-donnees' ? { confirmer: true } : {} });
    if (e) e.operation = null;
    if (r.ok && r.donnees?.app) {
      apps = apps.map((a) => (a.id === id ? r.donnees.app : a));
      message = { ok: true, texte: r.donnees.redemarrageRequis ? `L’app ${r.donnees.app.nom} : choix enregistré, appliqué au prochain redémarrage du serveur.`
        : r.donnees.inchange ? `L’app ${r.donnees.app.nom} était déjà dans cet état.` : libelleSucces(r.donnees.app) };
    } else {
      message = { ok: false, texte: r.donnees?.erreur ?? (r.statut === 401 ? 'Session expirée : reconnectez-vous.' : 'Le serveur n’a pas répondu. Aucune modification n’est confirmée.') };
    }
    if (await charger() === 'ok' || r.ok) changerModules(modulesActifs());
    enCours = null;
    rafraichir();
  }

  function confirmer(e, racine, libelle, consequences, source, lancer) {
    const titre = el('h2', { id: 'cat-confirmation-titre', texte: `${libelle} « ${e.nom} » ?` });
    const feuille = el('dialog', { classe: 'ios-feuille-actions cat-confirmation', 'aria-labelledby': titre.id,
      'aria-describedby': 'cat-confirmation-consequences' }, titre,
      el('ul', { classe: 'cat-consequences', id: 'cat-confirmation-consequences' }, consequences.map((t) => el('li', { texte: t }))),
      el('form', { method: 'dialog' },
        el('button', { type: 'submit', value: 'non', autofocus: true, texte: 'Annuler' }),
        el('button', { type: 'submit', value: 'oui', classe: 'rouge', texte: libelle })));
    racine.append(feuille);
    feuille.addEventListener('close', () => {
      const oui = feuille.returnValue === 'oui';
      feuille.remove();
      source.focus({ preventScroll: true });
      if (oui) lancer();
    }, { once: true });
    feuille.showModal();
  }

  const dependantsTexte = (ids) => ids.map((id) => trouver(id)?.nom ?? id).join(', ');

  // Action principale d’une app (pastille de la fiche et des cartes) : décrite ici une seule fois.
  // null quand aucune action n’est possible (indisponible, en attente de redémarrage, opération en cours).
  function actionPrincipale(e) {
    if (!e || e.operation) return null;
    // L’ouverture passe par le gestionnaire commun de l’accueil (mêmes contrôles d’accès) ; Réglages se ferme d’abord.
    if (e.actions.includes('installer')) return { operation: 'installer', texte: libelleInstaller,
      lancer: () => operer(e.id, 'installer', (a) => `L’app ${a.nom} est installée et active.`) };
    if (e.actions.includes('activer')) return { operation: 'activer', texte: 'Activer',
      lancer: () => operer(e.id, 'activer', (a) => `L’app ${a.nom} est de nouveau active.`) };
    if (e.actions.includes('ouvrir') && !e.redemarrageRequis && ouvrable(e)) return { operation: 'ouvrir', texte: 'Ouvrir',
      lancer: async () => {
        await fermerReglages();
        dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: e.id } }));
      } };
    return null;
  }

  // Changement de rubrique sans passer par le segmenté (barre latérale de l’App Store).
  function choisirVue(v, cat = '') {
    if (!VUES.some(([id]) => id === v)) return;
    vue = v;
    categorie = v === 'categories' ? cat : '';
  }

  // ---------- liste ----------
  function ligneApp(e, ouvrir, sousTitre = e.sousTitre) {
    return ligne({ icone: icone(e), titre: e.nom, sousTitre: sousTitre || e.categorie, valeur: libelleEtat(e), chevron: true,
      destination: 'app-' + e.id, onclick: () => ouvrir(PREFIXE_FICHE + e.id, 'app-' + e.id), classe: 'cat-ligne' });
  }

  function controles(changer) {
    const commandes = segmente('Rubriques de l’App Store', VUES, vue, (v) => {
      vue = v;
      categorie = '';
      changer(v);
    }, { classe: 'cat-segmente' });
    [...commandes.children].forEach((bouton, index) => { bouton.dataset.vueCatalogue = VUES[index][0]; });
    return commandes;
  }

  function miseEnAvant(entrees, ouvrir) {
    const app = entrees.find((e) => e.aLaUne && e.statut !== 'indisponible');
    if (!app) return null;
    return el('section', { classe: 'cat-vedette', 'aria-label': 'À découvrir' }, el('div', {},
      el('h3', { texte: app.nom }),
      el('p', { texte: app.sousTitre || app.description }),
      el('button', { type: 'button', classe: 'cat-bouton', 'data-destination': 'vedette-' + app.id, texte: 'Voir la fiche',
        onclick: () => ouvrir(PREFIXE_FICHE + app.id, 'vedette-' + app.id) })), icone(app));
  }

  function choisirCategorie(entrees, changer) {
    const noms = [...new Set(entrees.map((e) => e.categorie))].sort((a, b) => a.localeCompare(b, 'fr'));
    return el('label', { classe: 'cat-categories' }, el('span', { texte: 'Catégorie' }),
      el('select', { 'aria-label': 'Catégorie', 'data-destination': 'categorie-module', onchange: (e) => { categorie = e.target.value; changer(); } },
        [['', 'Toutes les catégories'], ...noms.map((nom) => [nom, nom])].map(([value, texte]) =>
          el('option', { value, texte, selected: value === categorie }))));
  }

  function version(e) {
    return e.version ?? (e.versionImage ? `Iportail ${e.versionImage}` : 'Non renseignée');
  }

  function nouvelles(entrees, ouvrir) {
    const ordonnees = [...entrees].sort((a, b) => Number(Boolean(b.nouveautes?.length)) - Number(Boolean(a.nouveautes?.length))
      || a.nom.localeCompare(b.nom, 'fr'));
    return [el('p', { classe: 'ios-pied cat-intro', texte: 'Les nouvelles versions des apps arrivent avec les mises à jour d’Iportail.' }),
      groupe('Versions livrées', ordonnees.flatMap((e) => [ligneApp(e, ouvrir, version(e)),
        ...(e.nouveautes ?? []).map((note) => el('p', { classe: 'cat-note', texte: note }))]))];
  }

  // ---------- fiche ----------
  function fiche(id, { racine, placee, compacte = false }) {
    const e = trouver(id);
    const statut = el('p', { classe: 'ios-pied cat-statut', tabindex: '-1', role: 'status', 'aria-live': 'polite' });
    if (message) { statut.textContent = message.texte; statut.classList.toggle('rouge', !message.ok); }
    if (!e) return [el('p', { classe: 'ios-pied', texte: etat === 'chargement' || etat === 'attente' ? 'Chargement du catalogue…' : 'Cette app n’est plus dans le catalogue.' }), statut];
    const occupe = Boolean(e.operation) || enCours !== null;
    const principale = actionPrincipale(e);
    const capsule = e.operation ? el('span', { classe: 'cat-bouton', tabindex: '-1', 'aria-busy': 'true', role: 'status', texte: libelleEtat(e) })
      : principale ? el('button', { type: 'button', classe: 'cat-bouton', 'data-action': principale.operation, texte: principale.texte,
        disabled: principale.operation !== 'ouvrir' && occupe, onclick: principale.lancer })
        : null;
    const entete = el('section', { classe: 'ios-hero ios-hero-conteneur cat-hero', 'aria-label': 'Fiche de l’app' }, icone(e, 'ios-pict photo'),
      el('h3', { texte: e.nom }), e.sousTitre ? el('p', { texte: e.sousTitre }) : null,
      el('p', { texte: `${e.categorie} · ${libelleEtat(e)}` }), capsule);
    const texte = (t) => el('div', { classe: 'ios-ligne cat-texte' }, el('span', { texte: t }));
    const blocs = [entete, statut];
    if (e.motif) blocs.push(groupe('Indisponible', [texte(e.motif.texte)], e.motif.code === 'serveur' ? 'Le serveur a retiré cette app. Elle ne peut être rétablie que par son administrateur.' : null));
    if (e.redemarrageRequis) blocs.push(groupe('En attente de redémarrage', [texte('Cette app est activée dans le catalogue, mais le serveur ne l’a pas chargée au démarrage. Elle sera disponible après son prochain redémarrage ; son état sera alors reconfirmé ici.')]));
    blocs.push(groupe('Rôle', [texte(e.description || 'Aucune description.')]));
    const compatibilite = ligne({ titre: 'Compatibilité', valeur: e.iportailMin ? `Iportail ${e.iportailMin} ou ultérieur` : 'Version livrée d’Iportail' });
    const emplacement = ligne({ titre: 'Emplacement', valeur: e.emplacementDonnees || 'Non renseigné', classe: 'cat-info' });
    const taille = Number.isFinite(e.taille) && e.taille >= 0
      ? new Intl.NumberFormat('fr', { maximumFractionDigits: 1 }).format(e.taille / 1000) + ' ko' : null;
    const informations = [
      ligne({ titre: 'Portée', valeur: e.portee === 'publique' ? 'Publique' : e.sessionReelle ? 'Privée · session requise' : 'Privée' }),
      ligne({ titre: 'Origine', valeur: e.origine === 'integre' ? 'Intégrée à l’image' : 'Distribuée avec iPortail' }),
      ligne({ titre: 'Version', valeur: version(e) }),
      taille || !compacte ? ligne({ titre: 'Taille du code', valeur: taille ?? 'Non renseignée' }) : null,
    ].filter(Boolean);
    const notes = (e.nouveautes ?? []).map(texte);
    const donnees = [
      texte(e.donnees?.length ? 'Données utilisées : ' + e.donnees.join(', ') : 'Données utilisées : non renseignées.'),
      texte(e.accesReseau?.length ? 'Accès réseau : ' + e.accesReseau.join(', ') : 'Accès réseau : non renseigné.'),
    ];
    const prerequis = e.prerequis.length ? groupe('Prérequis à configurer', e.prerequis.map(texte),
      'Le catalogue ne modifie aucune configuration : ces éléments restent à régler dans l’app ou sur le serveur.') : null;
    const dependances = e.dependances.length ? groupe('Dépend de', e.dependances.map((d) =>
      ligne({ titre: trouver(d)?.nom ?? d, valeur: trouver(d) ? libelleEtat(trouver(d)) : 'Inconnue' }))) : null;
    const dependants = e.dependants.length ? groupe('Utilisée par', e.dependants.map((d) =>
      ligne({ titre: trouver(d)?.nom ?? d, valeur: 'Active' })),
      `Désactivez d’abord ${dependantsTexte(e.dependants)} pour désactiver cette app.`) : null;
    if (compacte) {
      const repli = (libelle, ...contenus) => el('details', { classe: 'cat-fiche-detail', name: 'cat-fiche-detail' },
        el('summary', { texte: libelle }), ...contenus);
      blocs.push(groupe('Compatibilité, widgets et données', [
        compatibilite,
        ligne({ titre: 'Widgets', valeur: e.widgets.length ? e.widgets.join(', ') : 'Aucun widget associé' }),
        emplacement,
      ]));
      if (notes.length) blocs.push(repli('Notes de version', el('div', { classe: 'ios-liste' }, notes)));
      blocs.push(repli('Informations complémentaires', groupe('Informations', informations),
        groupe('Données et accès réseau', donnees), prerequis, dependances, dependants));
    } else {
      informations.splice(2, 0, compatibilite);
      blocs.push(groupe('Informations', informations));
      if (notes.length) blocs.push(groupe('Nouveautés', notes));
      blocs.push(groupe('Données et accès réseau', [emplacement, ...donnees]));
      if (prerequis) blocs.push(prerequis);
      if (e.widgets.length) blocs.push(groupe('Widgets associés', e.widgets.map(texte),
        'Les widgets lisent des sources partagées du portail. Désactiver l’app retire seulement leur lien vers elle.'));
      if (dependances) blocs.push(dependances);
      if (dependants) blocs.push(dependants);
    }
    if (raccourcis && (e.installee || placee)) {
      blocs.push(groupe('Affichage', [placee
        ? ligne({ titre: 'Raccourcis', sousTitre: 'Accueil, Dock et bibliothèque', chevron: true, destination: 'placement', onclick: () => ouvrirPlacement(id) })
        : ligne({ titre: 'Raccourcis', valeur: 'Bibliothèque d’apps' })],
      'Placer un raccourci est un réglage distinct : il n’installe ni n’active l’app.'));
    }
    const actions = [];
    function ajouterAction(operation, libelle, consequences, succes) {
      if (!e.actions.includes(operation)) return;
      actions.push(ligne({ titre: libelle, rouge: true, desactive: occupe, destination: operation,
        onclick: (event) => confirmer(e, racine, libelle, consequences, event.currentTarget, () => operer(id, operation, succes)) }));
    }
    ajouterAction('desactiver', 'Désactiver', [
      'L’app disparaît de la recherche, de l’accueil et de la bibliothèque. Ses routes privées sont fermées.',
      'Réglages et données sont conservés.',
      ...(e.widgets.length ? ['Les widgets qui utilisent des sources partagées gardent leurs mesures.'] : []),
    ], (a) => `L’app ${a.nom} est désactivée. Réglages et données conservés.`);
    ajouterAction('desinstaller', 'Désinstaller', [
      'L’app est retirée du portail. Ses réglages et données sont conservés pour une réinstallation.',
    ], (a) => `L’app ${a.nom} est désinstallée. Réglages et données conservés.`);
    ajouterAction('supprimer-donnees', 'Supprimer les données', [
      'Le fichier de réglages de cette app sera définitivement supprimé.',
    ], (a) => `Les réglages de ${a.nom} ont été supprimés.`);
    if (actions.length) blocs.push(groupe('Gestion de l’app', actions));
    return blocs;
  }

  return { charger, fiche, ligneApp, controles, trouver, miseEnAvant, choisirCategorie, nouvelles, actionPrincipale, choisirVue, icone,
    etat: () => etat, apps: () => apps, vue: () => vue, categorie: () => categorie, enCours: () => enCours !== null, message: () => message };
}
