import { groupe, interrupteur, rangee } from '/admin/app/composants-ios.js';
import { el, jsonGet, lireReponsePortail } from '/app/dom.js';
import { api, lireCsrf } from '/app/connexion.js';
import { pastilleChaine } from './actualites.js';

const CHEMIN = 'prive/actualites/';
const URL_API = '/admin/api/' + CHEMIN;
const AJOUT = 'ajout';
const IMPORT_OPML = 'import-opml';
const LIMITE_OPML = 512 * 1024;
const SANS_CATEGORIE = 'Sans catégorie';
const dateCollecte = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
let numeroFeuille = 0;

const champLigne = (libelle, entree) => el('label', { classe: 'ios-ligne champ' },
  el('span', { classe: 'ios-titre', texte: libelle }), entree);
const champNom = (valeur = '') => el('input', { type: 'text', maxlength: 100, value: valeur, required: true });
const action = (titre, onclick) => rangee({ titre, accent: true, onclick });
const erreurGroupe = () => el('p', { classe: 'ios-pied rouge', role: 'alert' });
// Article complet (#872) : explication affichée sous l’interrupteur, selon le contrôle du flux.
function aideLecture(fluxComplet, actif) {
  if (fluxComplet === true) return 'Cette source envoie déjà l’article complet. Aucune page n’est téléchargée.';
  if (fluxComplet === null || fluxComplet === undefined) return 'Le contrôle du flux aura lieu à la prochaine collecte.';
  return actif ? 'Le flux n’envoie qu’un résumé. Iportail lit la page de chaque nouvel article et garde son texte. '
    + 'Si la page ne peut pas être lue, le résumé reste affiché.' : 'Le flux n’envoie qu’un résumé. Seul ce résumé est affiché.';
}
let numeroAide = 0;
const etatsSource = (s) => [s.suspendu && 'Collecte suspendue',
  (!s.visible || s.categorieMasquee) && 'Masqué', s.echec && 'Collecte en échec'].filter(Boolean);

export function gestionActualites({ ouvrirAjout = false, enteteSuivi, surModification = () => {} } = {}) {
  const statut = el('p', { classe: 'ios-pied', role: 'status', texte: 'Chargement…' });
  const corps = el('div');
  const zone = el('div', { classe: 'actualites-reglages' }, corps, statut);
  const pile = [];
  const enCours = new WeakSet();
  let file = Promise.resolve();
  let sources = [], categories = [], edition = false;
  const modeSuivi = Boolean(enteteSuivi);
  const boutonEdition = modeSuivi ? el('button', { type: 'button',
    texte: 'Modifier', hidden: true, onclick: () => {
      void file.then(() => {
        if (!boutonEdition.isConnected || pile.length) return;
        edition = !edition;
        accueil();
      });
    },
  }) : null;
  if (boutonEdition) enteteSuivi.append(boutonEdition);
  const libelleAjout = modeSuivi ? 'Ajouter une chaîne' : 'Ajouter un flux';
  const libelleSuppression = modeSuivi ? 'Ne plus suivre' : 'Supprimer le flux';

  async function actualiser() {
    ({ sources, categories } = await jsonGet(URL_API + 'reglages'));
  }

  // Le serveur exige la visibilité à chaque modification de flux. Les écritures se
  // suivent pour que chacune lise la dernière valeur confirmée avant de l’envoyer.
  function envoyer(chemin, donnees, controle, erreur, enAttente, traiter) {
    if (enCours.has(controle)) return;
    enCours.add(controle);
    controle.setAttribute('aria-disabled', 'true');
    if (controle.type === 'text') controle.readOnly = true;
    erreur.textContent = '';
    statut.textContent = enAttente;
    file = file.then(async () => {
      try {
        const r = await api(CHEMIN + chemin, { method: 'POST', corps: donnees() });
        if (r.statut === 401) dispatchEvent(new CustomEvent('session-expiree'));
        if (!r.ok) {
          erreur.textContent = r.donnees?.erreur || 'Opération impossible. Réessayez.';
          statut.textContent = '';
        }
        await traiter(r);
      } catch {
        erreur.textContent = 'Actualisation impossible. Réessayez.';
        statut.textContent = '';
      } finally {
        enCours.delete(controle);
        controle.removeAttribute('aria-disabled');
        if (controle.type === 'text') controle.readOnly = false;
      }
    });
  }

  function enregistrer(chemin, donnees, controle, erreur, apres, message = 'Enregistré.') {
    envoyer(chemin, donnees, controle, erreur, 'Enregistrement…', async (r) => {
      if (!r.ok) { apres(false); return; }
      let relu = true;
      try { await actualiser(); } catch { relu = false; }
      apres(true, relu);
      surModification();
      statut.textContent = relu ? (typeof message === 'function' ? message(r.donnees) : message)
        : 'Modification enregistrée. La liste n’a pas pu être actualisée.';
    });
  }

  function afficher(contenu, focus) {
    corps.replaceChildren(...[contenu].flat());
    if (focus) queueMicrotask(() => {
      if (corps.contains(focus)) focus.focus();
    });
  }

  function naviguer(action) {
    return (e) => {
      const depart = e.currentTarget;
      void file.then(() => { if (corps.contains(depart)) action(); });
    };
  }

  function ouvrir(titre, construire, origine, { champInitial = false } = {}) {
    pile.push({ titre, construire, origine });
    afficherSousPage({ champInitial });
  }

  function afficherSousPage({ retour, champInitial = false } = {}) {
    if (boutonEdition) boutonEdition.hidden = true;
    const { titre, construire } = pile.at(-1);
    const parent = pile.at(-2)?.titre() || (modeSuivi ? 'Suivi' : 'Abonnements');
    const enTete = el('h2', { classe: 'ios-titre-barre', tabindex: '-1', texte: titre() });
    const contenu = construire(enTete);
    const barre = el('header', { classe: 'ios-barre' },
      el('button', { classe: 'ios-retour sous', type: 'button', 'aria-label': 'Retour à ' + parent,
        title: 'Retour à ' + parent, onclick: naviguer(revenir) }), enTete);
    afficher([barre, contenu], trouverDestination(contenu, retour) ||
      (champInitial && contenu.querySelector('input')) || enTete);
  }

  function trouverDestination(zone, cle) {
    return cle && [...zone.querySelectorAll('[data-destination]')].find((b) => b.dataset.destination === cle);
  }

  function revenir() {
    const { origine } = pile.pop();
    if (pile.length) afficherSousPage({ retour: origine });
    else accueil(origine);
  }

  function accueil(retour) {
    if (modeSuivi) return accueilSuivi(retour);
    const erreur = erreurGroupe();
    const ajout = rangee({ titre: 'Ajouter un flux…', accent: true, chevron: true, destination: AJOUT,
      onclick: naviguer(() => ouvrir(() => 'Ajouter un flux', pageAjout(), AJOUT, { champInitial: true })) });
    const pastilles = new Map();
    const lignes = sources.map((s) => {
      const pastille = el('span', { classe: 'actualites-etat' });
      pastilles.set(s.id, pastille);
      return rangee({ titre: s.titre, valeur: s.categorie || SANS_CATEGORIE, controle: pastille,
        chevron: true, destination: 'flux-' + s.id,
        onclick: naviguer(() => ouvrir(() => sourceCourante(s).titre, pageSource(s), 'flux-' + s.id)) });
    });
    function majPastilles() {
      for (const s of sources) {
        const n = pastilles.get(s.id);
        if (!n) continue;
        const etats = etatsSource(s).join(', ');
        n.hidden = !etats;
        n.title = etats;
        n.setAttribute('aria-label', etats);
        n.setAttribute('role', 'img');
        n.dataset.echec = String(Boolean(s.echec));
      }
    }
    majPastilles();
    const reglages = categories.map((c) => bascule(c.nom, c.visible, (visible, controle) => {
      enregistrer('categories', () => ({ nom: c.nom, visible }), controle, erreur, (ok, relu) => {
        if (ok && !relu) {
          const categorie = categories.find((cat) => cat.nom === c.nom);
          if (categorie) categorie.visible = visible;
          for (const s of sources) if (s.categorie === c.nom) s.categorieMasquee = !visible;
        }
        controle.checked = categories.find((cat) => cat.nom === c.nom)?.visible ?? c.visible;
        majPastilles();
      });
    }));
    const lien = el('a', { classe: 'ios-ligne accent', href: URL_API + 'abonnements.opml',
      download: 'abonnements.opml', texte: 'Exporter les abonnements (OPML)' });
    const page = el('div', {},
      groupe('Abonnements', [ajout, ...lignes], sources.length ? 'Ouvrez un flux pour modifier ses réglages.' : 'Ajoutez un flux RSS ou Atom pour commencer.'),
      groupe('Catégories', reglages.length ? reglages : [rangee({ titre: 'Aucune catégorie' })],
        el('div', {}, el('p', { classe: 'ios-pied', texte: 'Masquer une catégorie retire ses articles de l’app Actualités.' }), erreur)),
      groupe('Fichier OPML', [commandeImportOpml(), lien]));
    afficher(page, retour && (trouverDestination(page, retour) || ajout));
  }

  function accueilSuivi(retour) {
    boutonEdition.textContent = edition ? 'Terminer' : 'Modifier';
    boutonEdition.hidden = false;
    const ajout = rangee({ titre: libelleAjout, accent: true, chevron: true, destination: AJOUT,
      onclick: naviguer(() => ouvrir(() => libelleAjout, pageAjout(), AJOUT, { champInitial: true })) });
    const erreur = erreurGroupe();
    const lignes = sources.map((s, i) => {
      const cle = 'flux-' + s.id;
      const ligne = rangee({ titre: s.titre, valeur: s.categorie || SANS_CATEGORIE, sousTitre: etatsSource(s).join(' · '),
        icone: pastilleChaine(s.titre, s.id), chevron: true, destination: cle,
        onclick: naviguer(() => ouvrir(() => sourceCourante(s).titre, pageSource(s), cle)) });
      if (!edition) return ligne;
      const deplacer = (direction, signe, libelle, disabled) => el('button', { type: 'button', disabled,
        texte: signe, 'aria-label': libelle + ' « ' + s.titre + ' »', 'data-destination': cle + ':' + direction,
        onclick: (e) => {
          const controle = e.currentTarget;
          enregistrer('sources/' + s.id + '/deplacer', () => ({ direction }), controle, erreur, (ok, relu) => {
            if (ok && relu && corps.contains(controle)) accueil(cle + ':' + direction);
          });
        } });
      const retirer = el('button', { type: 'button', texte: '−', 'aria-haspopup': 'dialog',
        'aria-label': 'Ne plus suivre « ' + s.titre + ' »',
        onclick: (e) => retirerSource(e.currentTarget, s, erreur, () => {
          accueil();
          boutonEdition.focus();
        }) });
      return el('div', { classe: 'actualites-edition-chaine' }, ligne,
        el('div', { classe: 'actualites-ordre' }, deplacer(-1, '↑', 'Monter', i === 0),
          deplacer(1, '↓', 'Descendre', i === sources.length - 1), retirer));
    });
    const sujets = categories.map((c) => rangee({ titre: c.nom, valeur: c.visible ? null : 'Masqué', chevron: true,
      icone: pastilleChaine(c.nom), destination: 'sujet-' + c.nom, onclick: naviguer(() => ouvrir(() => c.nom, () => {
        const sujet = categories.find((cat) => cat.nom === c.nom) || c;
        const erreurSujet = erreurGroupe();
        return groupe('Sujet', [bascule('Afficher dans Actualités', sujet.visible, (visible, controle) => {
          enregistrer('categories', () => ({ nom: c.nom, visible }), controle, erreurSujet, (ok, relu) => {
            if (ok && !relu) {
              sujet.visible = visible;
              for (const s of sources) if (s.categorie === c.nom) s.categorieMasquee = !visible;
            }
            controle.checked = categories.find((cat) => cat.nom === c.nom)?.visible ?? sujet.visible;
          });
        })], erreurSujet);
      }, 'sujet-' + c.nom)) }));
    const exportOpml = el('a', { classe: 'ios-ligne accent', href: URL_API + 'abonnements.opml',
      download: 'abonnements.opml', texte: 'Exporter les abonnements (OPML)' });
    const page = el('div', {},
      groupe('Chaînes', [ajout, ...lignes], erreur),
      sujets.length ? groupe('Sujets', sujets) : null,
      groupe('Fichier OPML', [commandeImportOpml(), exportOpml]));
    const cible = retour && trouverDestination(page, retour);
    afficher(page, retour && (cible?.disabled ? trouverDestination(page, retour.split(':')[0]) : cible || ajout));
  }

  function bascule(libelle, initial, changer) {
    const controle = interrupteur(initial, (valeur) => changer(valeur, controle));
    controle.addEventListener('click', (e) => {
      if (enCours.has(controle)) e.preventDefault();
    });
    return rangee({ titre: libelle, controle });
  }

  // Groupe « Lecture » : interrupteur de l’article complet, grisé si le flux envoie déjà tout le texte.
  function groupeLecture(fluxComplet, actif, changer, lignes = []) {
    const id = 'actualites-aide-lecture-' + ++numeroAide;
    const aide = el('p', { id, classe: 'ios-pied', texte: aideLecture(fluxComplet, actif) });
    const ligne = bascule('Récupérer l’article complet', fluxComplet !== true && actif, (valeur, controle) => {
      changer(valeur, controle);
      aide.textContent = aideLecture(fluxComplet, controle.checked);
    });
    const controle = ligne.querySelector('input');
    controle.setAttribute('aria-describedby', id);
    if (fluxComplet === true) {
      controle.disabled = true;
      ligne.classList.add('desactivee');
    }
    const corpsGroupe = el('div', {}, aide);
    return { groupe: groupe('Lecture', [ligne, ...lignes], corpsGroupe), aide, controle, corps: corpsGroupe };
  }

  function pageCategories(categorie, choisir) {
    let valeur = categorie || '';
    return () => {
      const erreur = erreurGroupe();
      const coche = el('span', { classe: 'ios-coche', 'aria-hidden': 'true', texte: '✓' });
      let ligneChoisie;
      // Les flèches activent les lignes radio. Seul le formulaire valide la sélection.
      function selectionner(ligne, nom) {
        if (ligneChoisie === ligne) return;
        if (ligneChoisie) {
          ligneChoisie.setAttribute('aria-checked', 'false');
          ligneChoisie.tabIndex = -1;
        }
        ligneChoisie = ligne;
        valeur = nom;
        ligne.setAttribute('aria-checked', 'true');
        ligne.removeAttribute('tabindex');
        ligne.append(coche);
      }
      const options = [[SANS_CATEGORIE, ''], ...categories.map(({ nom }) => [nom, nom])];
      const lignes = options.map(([titre, nom]) => {
        const ligne = rangee({ titre, coche: false, onclick: () => selectionner(ligne, nom) });
        if (nom === valeur) selectionner(ligne, nom);
        return ligne;
      });
      lignes.push(rangee({ titre: 'Nouvelle catégorie…', accent: true, chevron: true, destination: 'nouvelle',
        onclick: naviguer(() => ouvrir(() => 'Nouvelle catégorie', pageNouvelleCategorie(choisir), 'nouvelle', { champInitial: true })) }));
      return formulaire('Catégories', lignes, 'Choisir', erreur, (bouton) => choisir(valeur, bouton, erreur));
    };
  }

  function pageNouvelleCategorie(choisir) {
    return () => {
      const nom = champNom();
      const erreur = erreurGroupe();
      return formulaire('Nouvelle catégorie', [champLigne('Nom', nom)], 'Choisir', erreur, (bouton) => {
        if (nom.value.trim()) choisir(nom.value.trim(), bouton, erreur);
        else { erreur.textContent = 'Saisissez un nom de catégorie.'; nom.focus(); }
      });
    };
  }

  function ligneCategorie(lire, changer) {
    return rangee({ titre: 'Catégorie', valeur: lire() || SANS_CATEGORIE, chevron: true, destination: 'categorie',
      onclick: naviguer(() => ouvrir(() => 'Catégorie', pageCategories(lire(), changer), 'categorie')) });
  }

  function revenirDuChoix(controle) {
    if (!corps.contains(controle)) return;
    // Le choix d’une nouvelle catégorie revient directement à la fiche du flux.
    while (pile.at(-1).origine !== 'categorie') pile.pop();
    revenir();
  }

  function formulaire(titre, lignes, libelle, erreur, soumettre, aide) {
    const bouton = el('button', { classe: 'ios-ligne accent', type: 'submit', texte: libelle });
    return el('form', { onsubmit: (e) => { e.preventDefault(); soumettre(bouton); } },
      groupe(titre, [...lignes, bouton], aide), erreur);
  }

  function commandeImportOpml() {
    const csrf = lireCsrf();
    if (!csrf || csrf === 'essai') return null;
    return rangee({ titre: 'Importer des abonnements (OPML)', accent: true, chevron: true, destination: IMPORT_OPML,
      onclick: naviguer(() => ouvrir(() => 'Importer un fichier OPML', pageImportOpml, IMPORT_OPML)) });
  }

  function pageImportOpml() {
    const fichier = el('input', { type: 'file', name: 'opml', accept: '.opml,.xml,application/xml,text/xml,text/x-opml',
      required: true, 'aria-describedby': 'actualites-opml-limite' });
    const etiquette = champLigne('Fichier OPML', fichier);
    etiquette.classList.add('actualites-fichier-opml');
    const erreur = erreurGroupe();
    const resultat = el('div');
    const attente = el('p', { classe: 'ios-pied', role: 'status' });
    const limite = el('p', { id: 'actualites-opml-limite', classe: 'ios-pied', texte: '512 Ko maximum.' });
    const selection = formulaire(null, [etiquette], 'Afficher l’aperçu', erreur, lireFichier, limite);
    const verifier = selection.querySelector('button[type="submit"]');
    fichier.addEventListener('change', () => {
      resultat.replaceChildren();
      erreur.textContent = '';
      fichier.removeAttribute('aria-invalid');
    });

    async function lireFichier(bouton) {
      const fichierChoisi = fichier.files[0];
      if (!fichierChoisi || bouton.disabled) return;
      if (fichierChoisi.size > LIMITE_OPML) {
        erreur.textContent = 'Le fichier dépasse 512 Ko.';
        fichier.setAttribute('aria-invalid', 'true');
        fichier.focus();
        return;
      }
      const csrf = lireCsrf();
      if (!csrf || csrf === 'essai') return;
      bouton.disabled = fichier.disabled = true;
      resultat.replaceChildren();
      erreur.textContent = '';
      attente.textContent = 'Lecture du fichier…';
      try {
        const r = await lireReponsePortail(URL_API + IMPORT_OPML + '/apercu', {
          method: 'POST', credentials: 'same-origin', body: fichierChoisi,
          headers: { Accept: 'application/json', 'Content-Type': 'application/xml', 'X-CSRF': csrf },
        });
        if (r.status === 401) { dispatchEvent(new CustomEvent('session-expiree')); return; }
        const donnees = await r.json();
        if (!corps.contains(fichier)) return;
        if (r.ok) dessinerApercu(donnees);
        else erreur.textContent = r.status === 413 ? 'Le fichier dépasse 512 Ko.'
          : donnees.erreur || 'Lecture impossible. Réessayez.';
      } catch {
        erreur.textContent = 'Lecture impossible. Réessayez.';
      } finally {
        bouton.disabled = fichier.disabled = false;
        attente.textContent = '';
      }
    }

    function dessinerApercu({ lot, sources, doublonsDocument }) {
      const nouvelles = sources.filter(({ doublon }) => !doublon).length;
      const pluriel = (n) => n > 1 ? 's' : '';
      const lignes = sources.map(({ titre, categorie, doublon }) => rangee({
        titre, sousTitre: (categorie || SANS_CATEGORIE) + (doublon ? ' · Déjà suivie' : ''),
      }));
      const apercu = groupe('Aperçu des chaînes', lignes, doublonsDocument
        ? `${doublonsDocument} doublon${pluriel(doublonsDocument)} dans le fichier.` : null);
      const erreurImport = erreurGroupe();
      const confirmer = nouvelles ? action(`Importer ${nouvelles} chaîne${pluriel(nouvelles)}`, (e) => {
        const bouton = e.currentTarget;
        if (fichier.disabled) return;
        verifier.disabled = fichier.disabled = true;
        enregistrer(IMPORT_OPML + '/confirmer', () => ({ lot }), bouton, erreurImport, (ok, relu) => {
          verifier.disabled = fichier.disabled = false;
          if (!ok || !corps.contains(bouton)) return;
          revenir();
          if (!relu) void charger({ retour: IMPORT_OPML });
        }, ({ ajoutes }) => ajoutes ? `${ajoutes} chaîne${pluriel(ajoutes)} ajoutée${pluriel(ajoutes)} dans Suivi.`
          : 'Ces chaînes sont déjà suivies.');
      }) : null;
      const information = el('p', { classe: 'ios-pied', texte: nouvelles
        ? 'Les nouvelles chaînes sont masquées. Vous pourrez les activer dans Suivi.'
        : 'Toutes les chaînes du fichier sont déjà suivies.' });
      resultat.replaceChildren(apercu, information, groupe(null, [confirmer, action('Annuler', naviguer(revenir))], erreurImport));
      const titre = apercu.querySelector('h3');
      titre.tabIndex = -1;
      titre.focus();
    }

    return el('div', {}, selection, attente, resultat);
  }

  function pageAjout() {
    let adresse = '', apercu, nom = '', categorie = '', articleComplet = true;
    return () => {
      const url = el('input', { type: 'url', maxlength: 2048, required: true, value: adresse,
        placeholder: 'https://…', autocapitalize: 'none', spellcheck: 'false' });
      const resultat = el('div');
      const erreur = erreurGroupe();
      function dessinerApercu() {
        const titre = champNom(nom);
        titre.addEventListener('input', () => { nom = titre.value; });
        const erreurAjout = erreurGroupe();
        const choix = ligneCategorie(() => categorie, (valeur, controle) => {
          categorie = valeur;
          revenirDuChoix(controle);
        });
        const lecture = groupeLecture(apercu.fluxComplet, articleComplet, (valeur) => { articleComplet = valeur; });
        resultat.replaceChildren(
          groupe('Aperçu', [champLigne('Nom', titre), choix,
            rangee({ titre: 'Adresse du flux', valeur: apercu.url })]),
          lecture.groupe,
          groupe('Derniers articles', apercu.articles.length
            ? apercu.articles.map((a) => rangee({ titre: a.titre, classe: 'actualites-article-apercu' }))
            : [rangee({ titre: 'Aucun article dans ce flux' })]),
          groupe(null, [action('Ajouter', (e) => {
            if (!titre.reportValidity()) return;
            const bouton = e.currentTarget;
            const donnees = { apercu: apercu.id, titre: titre.value, categorie,
              ...(apercu.fluxComplet !== true && { articleComplet }) };
            enregistrer('sources', () => donnees, bouton, erreurAjout, (ok, relu) => {
              if (!ok || !corps.contains(bouton)) return;
              revenir();
              if (!relu) void charger({ retour: AJOUT });
            }, 'Flux ajouté. Les articles arriveront à la prochaine collecte.');
          })], erreurAjout));
        return titre;
      }
      if (apercu) dessinerApercu();
      url.addEventListener('input', () => {
        adresse = url.value;
        apercu = null;
        resultat.replaceChildren();
        erreur.textContent = '';
      });
      const verification = formulaire('Adresse', [champLigne('Adresse du flux ou du site', url)], 'Vérifier', erreur, (bouton) => {
        if (enCours.has(bouton)) return;
        const verifiee = url.value;
        apercu = null;
        resultat.replaceChildren();
        envoyer('apercu', () => ({ url: verifiee }), bouton, erreur, 'Recherche du flux…', (r) => {
          statut.textContent = '';
          if (!r.ok || !corps.contains(url) || url.value !== verifiee) return;
          apercu = r.donnees;
          nom = apercu.titre;
          categorie = '';
          articleComplet = true;
          statut.textContent = 'Flux vérifié.';
          dessinerApercu().focus();
        });
      }, 'Saisissez l’adresse d’un flux RSS ou Atom, ou celle de son site.');
      return el('div', {}, verification, resultat);
    };
  }

  const sourceCourante = (s) => sources.find((source) => source.id === s.id) || s;

  function pageSource(sourceInitiale) {
    return (enTete) => {
      const source = () => sourceCourante(sourceInitiale);
      const s = source();
      const erreur = erreurGroupe();
      function modifier(proprietes, controle, retour = () => {}, erreurAction = erreur) {
        enregistrer('sources/' + s.id, () => ({ visible: source().visible, ...proprietes }),
          controle, erreurAction, (ok, relu) => {
            if (ok && !relu) Object.assign(source(), proprietes);
            retour(source(), ok);
          });
      }
      const titre = champNom(s.titre);
      titre.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); titre.blur(); }
      });
      titre.addEventListener('change', () => {
        const saisie = titre.value;
        modifier({ titre: saisie.trim() || source().titre }, titre, (valeur) => {
          if (titre.value === saisie) titre.value = valeur.titre;
          enTete.textContent = valeur.titre;
        });
      });
      const collecte = s.echec ? 'Échec le ' + dateCollecte.format(s.echec)
        : s.succes ? 'Réussie le ' + dateCollecte.format(s.succes) : 'En attente';
      const erreurLecture = erreurGroupe();
      const verifier = rangee({ titre: s.fluxComplet === null ? 'Vérifier maintenant' : 'Vérifier de nouveau', accent: true,
        destination: 'verifier', onclick: (e) => {
          const bouton = e.currentTarget;
          envoyer('sources/' + s.id + '/verifier', () => ({}), bouton, erreurLecture, 'Vérification du flux…', async (r) => {
            if (!r.ok) return;
            const resultat = r.donnees?.source;
            try { await actualiser(); } catch { if (resultat) Object.assign(source(), resultat); }
            statut.textContent = source().fluxComplet ? 'Vérifié : la source envoie déjà l’article complet.'
              : 'Vérifié : la source n’envoie qu’un résumé.';
            if (corps.contains(bouton)) afficherSousPage({ retour: 'verifier' });
          });
        } });
      const lecture = groupeLecture(s.fluxComplet, s.articleComplet, (articleComplet, controle) =>
        modifier({ articleComplet }, controle, (flux) => { controle.checked = flux.articleComplet; }, erreurLecture), [verifier]);
      lecture.corps.append(erreurLecture);
      const actionSupprimer = rangee({ titre: libelleSuppression, rouge: true,
        onclick: (e) => retirerSource(e.currentTarget, source(), erreurSuppression, revenir) });
      actionSupprimer.setAttribute('aria-haspopup', 'dialog');
      const erreurSuppression = erreurGroupe();
      return el('div', {},
        groupe('Flux', [champLigne('Nom', titre), ligneCategorie(() => source().categorie, (valeur, controle, erreurChoix) => {
          modifier({ categorie: valeur }, controle, (_, ok) => { if (ok) revenirDuChoix(controle); }, erreurChoix);
        }), bascule('Afficher dans Actualités', s.visible,
          (visible, controle) => modifier({ visible }, controle, (flux) => { controle.checked = flux.visible; })),
        bascule('Suspendre la collecte', s.suspendu,
          (suspendu, controle) => modifier({ suspendu }, controle, (flux) => { controle.checked = flux.suspendu; }))],
        s.categorieMasquee ? 'La catégorie de ce flux est masquée.' : null),
        erreur,
        lecture.groupe,
        groupe('Collecte', [rangee({ titre: 'Adresse du flux', valeur: s.url }),
          rangee({ titre: 'Dernière collecte', valeur: collecte })]),
        groupe(null, [actionSupprimer], erreurSuppression));
    };
  }

  function retirerSource(bouton, source, erreur, apres) {
    if (enCours.has(bouton)) return;
    confirmerSuppression(bouton, source.titre, () => {
      enregistrer('sources/' + source.id + '/supprimer', () => ({}), bouton, erreur, (ok, relu) => {
        if (ok && !relu) sources = sources.filter((flux) => flux.id !== source.id);
        if (ok && corps.contains(bouton)) apres();
      }, 'Flux supprimé.');
    });
  }

  function confirmerSuppression(declencheur, nom, supprimer) {
    const id = 'actualites-suppression-' + ++numeroFeuille;
    const annuler = action('Annuler', () => feuille.close());
    annuler.setAttribute('autofocus', '');
    const feuille = el('dialog', { classe: 'actualites-feuille', 'aria-labelledby': id, 'aria-describedby': id + '-aide' },
      el('div', { classe: 'ios-liste' },
        el('h2', { id, classe: 'ios-titre-groupe', texte: 'Supprimer « ' + nom + ' » ?' }),
        el('p', { id: id + '-aide', classe: 'ios-pied', texte: 'Les articles déjà lus restent disponibles pendant 30 jours. Les favoris sont gardés.' }),
        rangee({ titre: libelleSuppression, rouge: true, onclick: () => { feuille.close(); supprimer(); } })),
      el('div', { classe: 'ios-liste' }, annuler));
    feuille.addEventListener('close', () => {
      feuille.remove();
      if (declencheur.isConnected) declencheur.focus({ preventScroll: true });
    }, { once: true });
    declencheur.after(feuille);
    feuille.showModal();
    annuler.focus();
  }

  async function charger({ directement = false, retour } = {}) {
    try {
      await actualiser();
      statut.textContent = '';
      if (directement) ouvrir(() => 'Ajouter un flux', pageAjout(), AJOUT, { champInitial: true });
      else accueil(retour);
    } catch {
      statut.textContent = '';
      const erreur = erreurGroupe();
      const reessayer = action('Réessayer', () => charger({ directement, retour }));
      erreur.textContent = 'Réglages Actualités indisponibles.';
      afficher(groupe(null, [reessayer], erreur), retour && reessayer);
    }
  }

  void charger({ directement: ouvrirAjout });
  return zone;
}
