// Réglages > Conteneurs et Réglages > Appareils et services.
// Refonte du 8/12/2026 (proposition A validée par le propriétaire) : une phrase dit ce qu’on regarde, les points à vérifier
// et les nouveaux conteneurs passent en tête, puis tous les conteneurs suivis, sans index alphabétique.
// Iportail lit Docker sans jamais le modifier : aucune commande de démarrage, d’arrêt ni de mise à jour ici.
import { el, GUIDE_LECTURE_DOCKER } from '/app/dom.js';
import { api } from '/app/connexion.js';
import { dureeDepuis } from '/app/releve.js';
import { entreesReglages } from '/app/entrees-reglages.js';
import { correspondRecherche } from './reglages-modele.js';
import { groupe, segmente } from './composants-ios.js';

const INTROS = {
  conteneurs: 'Les programmes qui tournent sur votre serveur. Iportail les surveille sans pouvoir les modifier.',
  appareils: 'Le matériel et les services en ligne suivis par Iportail : adresse, clé d’accès et affichage.',
};
const ARRETES = new Set(['exited', 'dead', 'created', 'restarting', 'paused']);
// Seule la valeur « disponible » allume la pastille : « inconnu » ou « épinglée » ne sont jamais présentés comme une mise à jour.
const MAJ = { disponible: 'Nouvelle version publiée', 'a-jour': 'À jour', epinglee: 'Version figée', inconnu: 'Impossible à vérifier' };

// Raison pour laquelle un conteneur suivi mérite un coup d’œil, d’après le résumé Docker (null : rien à signaler).
export function aVerifier(resume, libelleEtat) {
  if (!resume) return null;
  if (resume.sante === 'defaillant') return { code: 'defaillant', texte: 'Signale une panne' };
  if (ARRETES.has(resume.etat)) return { code: resume.etat, texte: libelleEtat(resume.etat) };
  if (resume.maj === 'disponible') return { code: 'maj', texte: 'Mise à jour publiée' };
  return null;
}

export function sectionConteneurs(o, section) {
  const { ctx, ligne, recherches } = o;
  const estDocker = section === 'conteneurs';
  const m = ctx.modele();
  const statut = el('p', { classe: 'ios-pied', role: 'status' });
  const annoncer = (texte, erreur) => { statut.textContent = texte; statut.classList.toggle('rouge', Boolean(erreur)); };
  const ouverte = o.ouverte();
  const entree = ouverte && entreesReglages(m)[section].flatMap(([, entrees]) => entrees).find(({ id }) => id === ouverte);
  if (entree) return fiche(o, entree, statut);

  const intro = el('p', { classe: 'reg-intro', texte: INTROS[section] });
  const zone = el('div', { classe: 'reg-conteneurs' });
  const filtres = el('div', { classe: 'reg-filtres' });
  const resultats = el('p', { classe: 'ios-visuellement-cache', role: 'status' });
  const materiels = el('div');
  const nomsDetectes = { freebox: 'Freebox', synology: 'Synology', imprimante: 'Imprimante HP', xbox: 'Xbox', appletv: 'Apple TV' };
  let annonces = [], suggestionsDocker = [], erreurSuggestions = false, decouverte = [], ignores = 0, resumes = new Map();
  function dessinerMateriels(valeur) {
    const connus = new Set(Object.values(m.widgets).map(w => w.config?.appareil));
    const choix = annonces.filter(id => Object.hasOwn(nomsDetectes, id) && !connus.has(id) && correspondRecherche(valeur, nomsDetectes[id]));
    materiels.replaceChildren(...(choix.length ? [groupe('Nouvel appareil détecté', choix.map(id => ligne({
      titre: nomsDetectes[id], pict: 'reseau', couleur: 'bleu', valeur: 'Ajouter', sousTitre: 'Appareil du réseau local',
      onclick: () => {
        const erreur = ctx.ajouterAppareilDetecte(id);
        statut.textContent = erreur || nomsDetectes[id] + ' ajouté sur une page privée.';
        dessiner(valeur);
      },
    })))] : []));
  }
  // Docker pas encore relié (le serveur répond par la démonstration) : les étapes et ce qu’Iportail fera ou ne fera jamais.
  // Relais de lecture resté sur une autre image (#741) : une ligne vers le même guide.
  const docker = el('div');
  if (estDocker) o.etatsDocker().then((r) => {
    if (!r.ok || !docker.isConnected) return;
    if (r.donnees?.demo === true) docker.replaceChildren(...premiereInstallation(o));
    else if (r.donnees?.proxyPerime === true) docker.replaceChildren(groupe('Docker', [lienGuide(o, 'Relais de lecture Docker à mettre à jour')],
      'Le relais de lecture tourne sur une autre version qu’Iportail : mettez-le à jour avec la même image.'));
  });
  if (!estDocker && o.privees()) api('prive/appareils-detectes').then(r => {
    if (!r.ok || !materiels.isConnected) return;
    annonces = r.donnees.appareils || []; dessinerMateriels(recherches.appareils);
    // Sans redessiner la liste (le focus y est) : retirer seulement le message « Aucun élément » devenu faux.
    if (materiels.childElementCount) zone.querySelector(':scope > .ios-pied')?.remove();
  });
  // Redessine en rendant le focus à la même commande (les lignes sont recréées).
  function redessiner(repli) {
    const actif = zone.contains(document.activeElement) ? document.activeElement.dataset.destination : null;
    dessiner(recherches[section]);
    if (actif) (zone.querySelector(`[data-destination="${CSS.escape(actif)}"]`) ?? repli?.() ?? champ.querySelector('input')).focus({ preventScroll: true });
  }
  if (estDocker) o.resume().then((r) => {
    if (!r.ok || !Array.isArray(r.donnees?.elements) || !zone.isConnected) return;
    resumes = new Map(r.donnees.elements.map((e) => [e.nom, e]));
    redessiner();
  });
  async function chargerSuggestions(source) {
    const r = await api('prive/suggestions-docker');
    if (!zone.isConnected || !o.privees()) return;
    suggestionsDocker = r.ok && Array.isArray(r.donnees?.suggestions) ? r.donnees.suggestions : [];
    erreurSuggestions = !r.ok && r.statut !== 404 && r.statut !== 401;
    redessiner(() => source && zone.querySelector('[data-destination^="suggestion-docker-"]'));
  }
  // Découverte : conteneurs en marche sans widget, proposés par le serveur (qui exclut déjà ceux ignorés).
  async function chargerDecouverte(apres) {
    const r = await api('prive/decouverte-conteneurs');
    if (!zone.isConnected || !o.privees()) return;
    decouverte = r.ok && Array.isArray(r.donnees?.propositions) ? r.donnees.propositions : [];
    ignores = r.ok && Number.isSafeInteger(r.donnees?.refuses) ? r.donnees.refuses : 0;
    if (apres) { dessiner(recherches[section]); apres(); } else redessiner();
  }
  const actionDecouverte = (action, corps) => api('prive/decouverte-conteneurs/' + action, { method: 'POST', corps });
  async function ignorerConteneur(nom) {
    const rang = decouverte.findIndex((p) => p.nom === nom);
    const r = await actionDecouverte('refuser', { nom });
    annoncer(r.ok ? '« ' + nom + ' » ignoré. Il ne sera plus proposé.' : 'Impossible d’ignorer « ' + nom + ' ».', !r.ok);
    if (!r.ok) return;
    decouverte = decouverte.filter((p) => p.nom !== nom); ignores += 1;
    dessiner(recherches[section]);
    // Le bouton disparaît avec la ligne : le focus passe à la proposition suivante, ou au champ de recherche.
    const boutons = [...zone.querySelectorAll('[data-decouverte-ajouter]')];
    (boutons[Math.min(rang, boutons.length - 1)] ?? champ.querySelector('input')).focus({ preventScroll: true });
  }
  async function ajouterDecouvert(proposition, source) {
    const r = await actionDecouverte('accepter', { nom: proposition.nom });
    if (r.ok) return confirmerDocker({ id: proposition.nom, nom: proposition.nom }, source);
    annoncer('« ' + proposition.nom + ' » n’est plus disponible.', true);
    void chargerDecouverte(() => champ.querySelector('input').focus({ preventScroll: true }));
  }
  function confirmerDocker(suggestion, source) {
    const { id, groupe: famille, nom } = suggestion;
    o.confirmerAction({
      titre: `Ajouter « ${nom} » ?`, description: [famille, famille && id, 'Widget sur une page privée.'].filter(Boolean).join(' · '),
      libelle: 'Ajouter le widget', source, action() {
        if (!zone.isConnected || famille && !o.privees()) return;
        const erreur = famille ? ctx.ajouterConteneurSuggere(suggestion) : ctx.ajouterConteneurDetecte(id);
        annoncer(erreur || '« ' + nom + ' » ajouté sur une page privée.', erreur);
        if (erreur) return;
        dessiner(recherches[section]);
        const widget = ctx.widgetDuConteneur(id)?.[0];
        const prochaine = widget && zone.querySelector(`[data-destination="conteneur-${CSS.escape(widget)}"]`);
        (prochaine || champ.querySelector('input')).focus({ preventScroll: true });
      },
    });
  }

  // Nouveaux sur le serveur : services reconnus par leurs étiquettes, puis conteneurs sans widget (noms du serveur : texte brut).
  function nouveaux(valeur) {
    if (!estDocker || !o.privees()) return [];
    const suivis = new Set(Object.values(ctx.modele().widgets).filter((w) =>
      w.type === 'prive-conteneur' || w.type === 'prive-catalogue').map((w) => w.config?.conteneur));
    const etiquetes = new Set(suggestionsDocker.map(({ id }) => id));
    const suggestions = suggestionsDocker.filter(({ id, groupe: famille, nom }) => !suivis.has(id) && correspondRecherche(valeur, id, famille, nom))
      .map((suggestion) => ligne({ titre: suggestion.nom, sousTitre: suggestion.groupe + ' · ' + suggestion.id, pict: 'dock', couleur: 'bleu',
        valeur: 'Examiner', chevron: true, destination: 'suggestion-docker-' + suggestion.id,
        onclick: ({ currentTarget }) => confirmerDocker(suggestion, currentTarget) }));
    if (!suggestions.length && erreurSuggestions) suggestions.push(ligne({ titre: 'Suggestions Docker indisponibles', valeur: 'Réessayer',
      destination: 'suggestion-docker-reessayer', onclick: ({ currentTarget }) => void chargerSuggestions(currentTarget) }));
    const detectes = decouverte.filter(({ nom }) => !etiquetes.has(nom) && !suivis.has(nom) && correspondRecherche(valeur, nom)).map(({ nom, service }) => {
      const actions = el('span', { classe: 'ios-actions-ligne' },
        el('button', { type: 'button', classe: 'ios-action-ligne', 'data-decouverte-ajouter': nom, 'aria-label': 'Ajouter ' + nom + ' à l’accueil',
          texte: 'Ajouter', onclick: ({ currentTarget }) => void ajouterDecouvert({ nom }, currentTarget) }),
        el('button', { type: 'button', classe: 'ios-action-ligne discret', 'aria-label': 'Ignorer ' + nom,
          texte: 'Ignorer', onclick: () => void ignorerConteneur(nom) }));
      return ligne({ icone: o.iconeService({ w: { config: {} }, source: service, nom }), pict: 'dock', couleur: 'gris', titre: nom,
        sousTitre: 'Tourne sans widget', controle: actions, destination: 'docker-detecte-' + nom });
    });
    const reafficher = ignores ? [ligne({ pict: 'dock', couleur: 'gris', titre: 'Réafficher les conteneurs ignorés',
      valeur: String(ignores), destination: 'docker-reafficher', onclick: async () => {
        const r = await actionDecouverte('reinitialiser', {});
        annoncer(r.ok ? 'Les conteneurs ignorés sont de nouveau proposés.' : 'Impossible de réafficher les conteneurs ignorés.', !r.ok);
        if (r.ok) void chargerDecouverte(() => champ.querySelector('input').focus({ preventScroll: true }));
      } })] : [];
    return [...suggestions, ...detectes, ...reafficher];
  }

  function dessiner(valeur) {
    recherches[section] = valeur;
    const pastilles = [];
    const suivis = entreesReglages(ctx.modele())[section].flatMap(([, entrees]) => entrees)
      .filter(({ nom, w, source }) => correspondRecherche(valeur, nom, w.label, o.nomService(source)))
      .toSorted((a, b) => a.w.label.localeCompare(b.w.label, 'fr', { numeric: true }));
    const rendreLigne = (item, raison) => {
      const { id, nom, w, source } = item;
      const etat = raison ? el('span', { classe: 'ios-etat', 'data-etat': raison.code, texte: raison.texte }) : o.indicateur(item);
      if (!raison) pastilles.push(etat);
      const detail = estDocker ? (nom !== w.label ? nom : source ? o.nomService(source) : 'Conteneur') : source ? `Service ${o.nomService(source)}` : null;
      return ligne({ icone: o.iconeService(item), pict: 'dock', couleur: 'bleu', titre: w.label, sousTitre: detail,
        controle: etat, chevron: true, destination: (raison ? 'verifier-' : 'conteneur-') + id, onclick: () => o.ouvrir(id) });
    };
    resultats.textContent = valeur.trim() ? `${suivis.length} résultat${suivis.length === 1 ? '' : 's'}` : '';
    if (!estDocker) {
      dessinerMateriels(valeur);
      // Appareils : la liste alphabétique avec son index reste inchangée.
      zone.replaceChildren(suivis.length ? o.listeAlphabetique(suivis, (item) => item.w.label, (item) => rendreLigne(item))
        : !materiels.childElementCount ? el('p', { classe: 'ios-pied', texte: 'Aucun élément ne correspond.' }) : '');
      o.chargerEtats(pastilles);
      return;
    }
    const verifier = suivis.map((item) => [item, aVerifier(resumes.get(item.suiviDocker), o.libelleEtat)]).filter(([, raison]) => raison);
    const propositions = nouveaux(valeur);
    const nombres = { tous: suivis.length, verifier: verifier.length, nouveaux: propositions.filter((l) => l.dataset.destination !== 'docker-reafficher').length };
    const filtre = recherches.filtre ?? 'tous';
    const focusFiltre = filtres.contains(document.activeElement) ? [...filtres.querySelectorAll('button')].indexOf(document.activeElement) : -1;
    filtres.replaceChildren(segmente('Afficher', [['tous', `Tous (${nombres.tous})`], ['verifier', `À vérifier (${nombres.verifier})`],
      ['nouveaux', `Nouveaux (${nombres.nouveaux})`]], filtre, (v) => {
      recherches.filtre = v; dessiner(recherches[section]);
      filtres.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    }, { classe: 'reg-filtre' }));
    if (focusFiltre >= 0) filtres.querySelectorAll('button')[focusFiltre]?.focus({ preventScroll: true });
    const vide = (texte) => groupe(null, [el('p', { classe: 'ios-pied', texte })]);
    const groupeVerifier = verifier.length ? groupe('À vérifier', verifier.map(([item, raison]) => rendreLigne(item, raison)),
      verifier.some(([, r]) => r.code === 'maj') ? 'Une mise à jour se fait depuis votre outil habituel : Iportail ne modifie jamais un conteneur.' : null)
      : filtre === 'verifier' ? vide('Rien à vérifier : tout tourne normalement.') : null;
    const groupeNouveaux = propositions.length ? groupe('Nouveaux sur le serveur', propositions,
      nombres.nouveaux ? 'Ces conteneurs tournent sans widget. Rien n’est ajouté sans votre accord.' : null)
      : filtre === 'nouveaux' ? vide('Aucun nouveau conteneur sur le serveur.') : null;
    const tous = suivis.length ? groupe(`Sur votre accueil (${suivis.length})`, suivis.map((item) => rendreLigne(item)))
      : groupeVerifier || groupeNouveaux ? null : vide(valeur.trim() ? 'Aucun conteneur ne correspond.' : 'Aucun conteneur suivi pour l’instant.');
    tous?.classList.add('reg-tous');
    zone.replaceChildren(...(filtre === 'verifier' ? [groupeVerifier] : filtre === 'nouveaux' ? [groupeNouveaux]
      : [groupeVerifier || groupeNouveaux ? el('div', { classe: 'reg-haut' }, groupeVerifier, groupeNouveaux) : null, tous]).filter(Boolean));
    o.chargerEtats(pastilles);
  }
  const champ = o.rechercheDetail(estDocker ? 'Rechercher un conteneur' : 'Rechercher un appareil ou un service', recherches[section], dessiner, zone);
  dessiner(recherches[section]);
  if (estDocker && o.privees()) { void chargerSuggestions(); void chargerDecouverte(); }
  return [intro, docker, el('div', { classe: 'reg-outils' }, estDocker ? filtres : null, champ), resultats, materiels, zone, statut];
}

function lienGuide(o, titre) {
  return el('a', { classe: 'ios-ligne avec-icone lien-guide-docker', href: GUIDE_LECTURE_DOCKER, target: '_blank',
    rel: 'noopener noreferrer', 'aria-label': titre + '. Voir le guide (nouvel onglet)' },
  o.pictogramme('dock', 'gris'), el('span', { classe: 'ios-texte' }, el('span', { classe: 'ios-titre', texte: titre })),
  el('span', { classe: 'ios-valeur', texte: 'Voir le guide' }));
}

// Première installation : ce qui manque, en trois étapes, et la promesse de lecture seule.
function premiereInstallation(o) {
  const etapes = el('ol', { classe: 'reg-etapes' }, [
    'Ajoutez le relais de lecture à votre fichier Compose (le guide donne le texte à copier).',
    'Redémarrez Iportail.',
    'Revenez ici : vos conteneurs apparaissent et vous choisissez ceux à afficher.',
  ].map((texte) => el('li', { texte })));
  const promesse = (titre, valeur) => o.ligne({ titre, valeur });
  return [groupe('Iportail ne voit pas encore vos conteneurs', [el('div', { classe: 'ios-ligne reg-etapes-ligne' }, etapes),
    lienGuide(o, 'Lecture de Docker non configurée')],
  'Le relais lit Docker pour Iportail : il ne lui donne jamais l’accès complet.'),
  groupe('Ce que fait Iportail', [promesse('Voir ce qui tourne et ce qui est arrêté', 'Oui'),
    promesse('Signaler une nouvelle version', 'Oui'), promesse('Démarrer, arrêter ou mettre à jour', 'Jamais')])];
}

function fiche(o, entree, statut) {
  const { ctx, ligne, champLigne } = o;
  const { id, nom, w, source, docker, suiviDocker } = entree;
  const etat = o.indicateur(entree);
  o.chargerEtats([etat]);
  const entete = el('section', { classe: 'ios-hero ios-hero-conteneur', 'aria-label': 'État du service' },
    o.iconeService(entree) ?? o.pictogramme('dock', 'bleu'),
    el('h3', { texte: w.label }), nom !== w.label ? el('p', { texte: nom }) : null, etat);
  const lab = el('input', { type: 'text', maxlength: 60, value: w.label, required: true,
    onchange: async () => {
      const label = () => ctx.modele().widgets[id]?.label ?? w.label;
      if (lab.value.trim() === label()) { lab.value = label(); return; }
      lab.readOnly = true;
      await o.enregistrer(id, lab.value, statut);
      lab.value = label();
      if (lab.isConnected) {
        o.racine.querySelector('.ios-titre-barre').textContent = lab.value;
        entete.querySelector('h3').textContent = lab.value;
      }
      lab.readOnly = false;
    }, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); lab.blur(); lab.focus(); } } });
  const retrait = ligne({ titre: 'Retirer le widget', rouge: true, onclick: () =>
    o.confirmerRetrait(lab.value, docker || suiviDocker ? 'Le widget sera retiré de l’accueil. Le conteneur continue de tourner.'
      : 'Le widget sera retiré de l’accueil.', async () => {
      if (await o.enregistrer(id, null, statut)) o.retour();
    }) });
  return [entete, suiviDocker ? etatConteneur(o, suiviDocker) : null,
    groupe('Sur l’accueil', [champLigne('Nom affiché', lab), retrait], 'Le nom est enregistré dès que vous quittez le champ.'),
    o.accesDuService(source),
    docker ? null : groupe('Service', [ligne({ titre: o.nomService(source) })]), statut];
}

// État lu dans Docker : depuis quand, quelle image, et si une version plus récente est publiée (sans jamais l’installer).
function etatConteneur(o, nom) {
  const valeur = (titre) => { const v = el('span', { classe: 'ios-valeur', texte: '…' }); return [o.ligne({ titre, controle: v }), v]; };
  const [lDepuis, depuis] = valeur('En marche depuis'), [lImage, image] = valeur('Image'), [lMaj, maj] = valeur('Mise à jour');
  const bloc = groupe('Dans Docker', [lDepuis, lImage, lMaj], 'Iportail lit ces informations sans rien modifier. Une mise à jour se fait depuis votre outil habituel.');
  api('prive/conteneur/' + encodeURIComponent(nom)).then((r) => {
    if (!bloc.isConnected) return;
    const d = r.ok ? r.donnees : null;
    depuis.textContent = d?.etat === 'running' && Number.isFinite(d.demarre) ? dureeDepuis(d.demarre * 1000)
      : d && d.etat !== 'running' ? 'Arrêté' : 'Inconnu';
    image.textContent = typeof d?.image === 'string' && d.image ? d.image : 'Inconnue';
    maj.textContent = Object.hasOwn(MAJ, d?.maj) ? MAJ[d.maj] : 'Pas encore vérifiée';
    maj.dataset.maj = d?.maj ?? '';
  });
  return bloc;
}
