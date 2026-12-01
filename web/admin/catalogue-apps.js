// App Store de Réglages : découverte, fiches et administration des modules de l’image.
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

export function creerCatalogue({ ligne, groupe, segmente, rafraichir, ouvrirPlacement, fermerReglages, modele, changerModules }) {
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
  function fiche(id, { racine, placee }) {
    const e = trouver(id);
    const statut = el('p', { classe: 'ios-pied cat-statut', tabindex: '-1', role: 'status', 'aria-live': 'polite' });
    if (message) { statut.textContent = message.texte; statut.classList.toggle('rouge', !message.ok); }
    if (!e) return [el('p', { classe: 'ios-pied', texte: etat === 'chargement' || etat === 'attente' ? 'Chargement du catalogue…' : 'Cette app n’est plus dans le catalogue.' }), statut];
    const occupe = Boolean(e.operation) || enCours !== null;
    const bouton = (texte, operation, succes) => el('button', { type: 'button', classe: 'cat-bouton',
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
      el('h3', { texte: e.nom }), e.sousTitre ? el('p', { texte: e.sousTitre }) : null,
      el('p', { texte: `${e.categorie} · ${libelleEtat(e)}` }), capsule);
    const texte = (t) => el('div', { classe: 'ios-ligne cat-texte' }, el('span', { texte: t }));
    const blocs = [entete, statut];
    if (e.motif) blocs.push(groupe('Indisponible', [texte(e.motif.texte)], e.motif.code === 'serveur' ? 'Le serveur a retiré cette app. Elle ne peut être rétablie que par son administrateur.' : null));
    if (e.redemarrageRequis) blocs.push(groupe('En attente de redémarrage', [texte('Cette app est activée dans le catalogue, mais le serveur ne l’a pas chargée au démarrage. Elle sera disponible après son prochain redémarrage ; son état sera alors reconfirmé ici.')]));
    blocs.push(groupe('Rôle', [texte(e.description || 'Aucune description.')]));
    blocs.push(groupe('Informations', [
      ligne({ titre: 'Portée', valeur: e.portee === 'publique' ? 'Publique' : e.sessionReelle ? 'Privée · session requise' : 'Privée' }),
      ligne({ titre: 'Origine', valeur: e.origine === 'integre' ? 'Intégrée à l’image' : 'Distribuée avec iPortail' }),
      ligne({ titre: 'Compatibilité', valeur: e.iportailMin ? `Iportail ${e.iportailMin} ou ultérieur` : 'Version livrée d’Iportail' }),
      ligne({ titre: 'Version', valeur: version(e) }),
      ligne({ titre: 'Taille du code', valeur: Number.isFinite(e.taille)
        ? new Intl.NumberFormat('fr', { maximumFractionDigits: 1 }).format(e.taille / 1000) + ' ko' : 'Non renseignée' }),
    ]));
    if (e.nouveautes?.length) blocs.push(groupe('Nouveautés', e.nouveautes.map(texte)));
    blocs.push(groupe('Données et accès réseau', [
      ligne({ titre: 'Emplacement', valeur: e.emplacementDonnees || 'Non renseigné', classe: 'cat-info' }),
      texte(e.donnees?.length ? 'Données utilisées : ' + e.donnees.join(', ') : 'Données utilisées : non renseignées.'),
      texte(e.accesReseau?.length ? 'Accès réseau : ' + e.accesReseau.join(', ') : 'Accès réseau : non renseigné.'),
    ]));
    if (e.prerequis.length) blocs.push(groupe('Prérequis à configurer', e.prerequis.map(texte), 'Le catalogue ne modifie aucune configuration : ces éléments restent à régler dans l’app ou sur le serveur.'));
    if (e.widgets.length) blocs.push(groupe('Widgets associés', e.widgets.map(texte), 'Les widgets lisent des sources partagées du portail. Désactiver l’app retire seulement leur lien vers elle.'));
    if (e.dependances.length) blocs.push(groupe('Dépend de', e.dependances.map((d) => ligne({ titre: trouver(d)?.nom ?? d, valeur: trouver(d) ? libelleEtat(trouver(d)) : 'Inconnue' }))));
    if (e.dependants.length) blocs.push(groupe('Utilisée par', e.dependants.map((d) => ligne({ titre: trouver(d)?.nom ?? d, valeur: 'Active' })),
      `Désactivez d’abord ${dependantsTexte(e.dependants)} pour désactiver cette app.`));
    if (e.installee || placee) {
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

  return { charger, fiche, ligneApp, controles, trouver, miseEnAvant, choisirCategorie, nouvelles,
    etat: () => etat, apps: () => apps, vue: () => vue, categorie: () => categorie };
}
