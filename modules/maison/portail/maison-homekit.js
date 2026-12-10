// Feuille « Apple Maison » : présenter une caméra à l'app Maison d'Apple (HomeKit).
// Le code d'ajout n'est montré qu'après le mot de passe, pendant la fenêtre d'appairage, puis effacé.
import { el, svg } from '/app/dom.js';
import { api, exigerMotDePasse, masquerSiConfirme } from '/app/connexion.js';
import { ouvrirFeuilleMaison } from './maison-feuille.js';

const heure = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const ALERTES = {
  'adresse-absente': 'Le réseau réservé à Apple Maison est introuvable dans le conteneur. Vérifiez HOMEKIT_ADRESSE et le réseau macvlan.',
  'route-homekit': 'Le réseau réservé à Apple Maison sert de route par défaut : le portail risque de ne plus joindre le NAS. Vérifiez la configuration réseau.',
};
const GUIDE_HOMEKIT = 'https://github.com/mcflykid/Iportail/blob/main/docs/debutant.md#utiliser-homekit-avec-un-service-sur-le-même-serveur';
const GUIDE_CAMERAS = 'https://github.com/mcflykid/Iportail/blob/main/docs/apple-maison.md#ce-quil-faut';
// Lien natif vers le guide pas à pas (nouvel onglet) sous un message qui demande une action sur le serveur.
const lienGuide = (href, libelle) => el('a', { classe: 'maison-homekit-guide', href, target: '_blank', rel: 'noopener noreferrer',
  texte: 'Voir le guide pas à pas', 'aria-label': libelle + ' (nouvel onglet)' });
const ESPACE = 4; // marge blanche réglementaire autour du code QR, en modules

export const lireHomekit = () => api('prive/maison/homekit');

export function libelleEtatHomekit(camera) {
  if (!camera.active) return 'Masquée dans Apple Maison';
  if (!camera.appareils) return 'Pas encore ajoutée';
  return camera.appareils === 1 ? 'Ajoutée · 1 appareil Apple' : `Ajoutée · ${camera.appareils} appareils Apple`;
}

export function dessinQr(lignes) {
  const taille = lignes.length + ESPACE * 2;
  const traces = lignes.flatMap((ligne, y) => [...ligne].flatMap((c, x) => c === '1' ? [`M${x + ESPACE} ${y + ESPACE}h1v1h-1z`] : []));
  return svg('svg', { viewBox: `0 0 ${taille} ${taille}`, class: 'maison-homekit-qr', role: 'img',
    'aria-label': 'Code QR à scanner avec l’app Maison', 'shape-rendering': 'crispEdges' },
  svg('rect', { width: taille, height: taille, fill: '#fff' }),
  svg('path', { d: traces.join(''), fill: '#000' }));
}

function vueCamera(camera, appliquer) {
  const bascule = el('input', { type: 'checkbox', role: 'switch', switch: '', classe: 'ios-switch', checked: camera.active,
    'aria-describedby': `homekit-etat-${camera.id}` });
  const etat = el('span', { id: `homekit-etat-${camera.id}`, classe: 'maison-feuille-secondaire', texte: libelleEtatHomekit(camera) });
  const message = el('p', { classe: 'maison-feuille-note', role: 'status' });
  const zoneCode = el('div', { classe: 'maison-homekit-code', hidden: true });
  const motDePasse = el('input', { type: 'password', autocomplete: 'current-password', required: true,
    id: `homekit-mdp-${camera.id}`, 'aria-describedby': `homekit-demande-${camera.id}` });
  const demande = el('p', { id: `homekit-demande-${camera.id}`, classe: 'maison-feuille-note' });
  const valider = el('button', { type: 'submit', classe: 'maison-enregistrer' });
  const annuler = el('button', { type: 'button', classe: 'maison-action', texte: 'Annuler' });
  const ligneMotDePasse = el('label', { classe: 'maison-feuille-ligne', for: motDePasse.id }, el('span', { texte: 'Mot de passe' }), motDePasse);
  const formulaire = el('form', { classe: 'maison-feuille-groupe maison-homekit-confirmation', hidden: true }, ligneMotDePasse,
    demande, el('div', { classe: 'maison-feuille-actions' }, annuler, valider));
  const ajouter = el('button', { type: 'button', classe: 'maison-action', texte: 'Ajouter à Apple Maison…', hidden: !camera.active });
  const retirer = el('button', { type: 'button', classe: 'maison-action maison-supprimer', texte: 'Retirer de tous les appareils Apple…',
    hidden: !camera.appareils });
  const actions = el('div', { classe: 'maison-feuille-actions', hidden: !camera.active && !camera.appareils }, retirer, ajouter);
  let action = null, expiration;

  function effacerCode() {
    clearTimeout(expiration);
    zoneCode.replaceChildren();
    zoneCode.hidden = true;
  }
  function demander(nouvelle, bouton) {
    action = nouvelle;
    const ajout = nouvelle === 'appairer';
    demande.textContent = ajout
      ? 'Confirmez votre mot de passe pour afficher le code d’ajout, valable 10 minutes.'
      : 'La caméra disparaîtra de l’app Maison sur tous les appareils et devra être ajoutée à nouveau.';
    valider.textContent = ajout ? 'Afficher le code' : 'Retirer';
    valider.classList.toggle('maison-homekit-danger', !ajout);
    formulaire.hidden = false;
    formulaire.dataset.retour = bouton === retirer ? 'retirer' : 'ajouter';
    motDePasse.value = '';
    message.textContent = '';
    exigerMotDePasse(motDePasse, ligneMotDePasse);
    motDePasse.focus();
    // Retrait : pas de mot de passe dans les 15 minutes qui suivent une saisie (#869) ; le code d’ajout l’exige toujours.
    if (!ajout) void masquerSiConfirme(motDePasse, ligneMotDePasse).then((masque) => { if (masque && action === 'revoquer') valider.focus(); });
  }
  function fermerDemande() {
    formulaire.hidden = true;
    motDePasse.value = '';
    action = null;
    const bouton = formulaire.dataset.retour === 'retirer' ? retirer : ajouter;
    (bouton.hidden ? bascule : bouton).focus();
  }
  ajouter.addEventListener('click', () => demander('appairer', ajouter));
  retirer.addEventListener('click', () => demander('revoquer', retirer));
  annuler.addEventListener('click', fermerDemande);
  formulaire.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!action || valider.disabled) return;
    const choix = action;
    valider.disabled = motDePasse.disabled = true;
    const r = await api(`prive/maison/homekit/${encodeURIComponent(camera.id)}/${choix}`, { method: 'POST', corps: { motDePasse: motDePasse.value } });
    valider.disabled = motDePasse.disabled = false;
    motDePasse.value = '';
    if (!r.ok) {
      const redemande = r.donnees?.motDePasseRequis === true && exigerMotDePasse(motDePasse, ligneMotDePasse);
      message.textContent = redemande ? 'Les 15 minutes sont écoulées : saisissez votre mot de passe.' : r.statut === 400 ? 'Mot de passe incorrect.' : r.statut === 429 ? 'Trop d’essais. Réessayez dans quelques minutes.'
        : 'Apple Maison ne répond pas. Réessayez.';
      motDePasse.focus();
      return;
    }
    formulaire.hidden = true;
    action = null;
    if (choix === 'revoquer') {
      effacerCode();
      appliquer(r.donnees);
      message.textContent = 'Caméra retirée de tous les appareils Apple.';
      bascule.focus();
      return;
    }
    const { code, qr, expire } = r.donnees;
    const chiffres = el('p', { classe: 'maison-homekit-chiffres', texte: code, tabindex: -1,
      'aria-label': 'Code d’ajout ' + code.replaceAll('-', '').split('').join(' ') });
    zoneCode.replaceChildren(
      dessinQr(qr),
      el('div', { classe: 'maison-homekit-texte' }, chiffres,
        el('p', { classe: 'maison-feuille-note', texte: `Valable jusqu’à ${heure.format(new Date(expire))}.` }),
        el('ol', { classe: 'maison-homekit-etapes' },
          el('li', { texte: 'Sur l’iPhone ou l’iPad, ouvrez Maison, puis Ajouter un accessoire.' }),
          el('li', { texte: 'Scannez ce code, ou choisissez Autres options et saisissez les 8 chiffres.' }),
          el('li', { texte: 'Si une ancienne caméra de cette pièce figure encore dans Maison, supprimez-la d’abord.' }))));
    zoneCode.hidden = false;
    clearTimeout(expiration);
    expiration = setTimeout(() => {
      const focus = zoneCode.contains(document.activeElement);
      effacerCode();
      message.textContent = 'Le code d’ajout a expiré.';
      if (focus) (ajouter.hidden ? bascule : ajouter).focus();
    }, Math.max(0, expire - Date.now()));
    message.textContent = '';
    chiffres.focus();
  });

  bascule.addEventListener('change', async () => {
    const actif = bascule.checked;
    bascule.disabled = true;
    message.textContent = actif ? 'Préparation…' : 'Retrait…';
    const r = await api(`prive/maison/homekit/${encodeURIComponent(camera.id)}`, { method: 'POST', corps: { actif } });
    bascule.disabled = false;
    if (!r.ok) {
      bascule.checked = !actif;
      message.textContent = 'Impossible de modifier ce réglage.';
      return;
    }
    if (!actif) effacerCode();
    appliquer(r.donnees);
    message.textContent = actif ? 'La caméra peut être ajoutée à Apple Maison.' : 'La caméra est masquée dans Apple Maison.';
  });

  return {
    id: camera.id,
    noeud: el('section', { classe: 'maison-homekit-camera', 'aria-labelledby': `homekit-titre-${camera.id}` },
      el('h2', { id: `homekit-titre-${camera.id}`, texte: camera.nom }),
      el('div', { classe: 'maison-feuille-groupe' },
        el('label', { classe: 'maison-feuille-ligne' }, el('span', { texte: 'Afficher dans Apple Maison' }), bascule),
        el('div', { classe: 'maison-feuille-ligne' }, el('span', { texte: 'État' }), etat),
        actions),
      formulaire, zoneCode, message),
    actualiser(suivante) {
      camera = suivante;
      bascule.checked = camera.active;
      etat.textContent = libelleEtatHomekit(camera);
      ajouter.hidden = !camera.active;
      retirer.hidden = !camera.appareils;
      actions.hidden = ajouter.hidden && retirer.hidden;
      if (!camera.active) { formulaire.hidden = true; effacerCode(); }
    },
    detruire: effacerCode,
  };
}

export function ouvrirFeuilleHomekit(feuilles, { etat, retour = document.activeElement, cameraInitiale = null }) {
  if (feuilles.querySelector('.maison-feuille[open]')) return;
  const titre = el('h1', { id: 'maison-homekit-titre', texte: 'Apple Maison' });
  const terminer = el('button', { type: 'submit', classe: 'maison-action', autofocus: true, texte: 'Terminé' });
  const barre = el('header', { classe: 'maison-feuille-entete' }, titre, el('form', { method: 'dialog' }, terminer));
  const vues = new Map();
  const appliquer = (donnees) => {
    for (const camera of donnees?.cameras ?? []) vues.get(camera.id)?.actualiser(camera);
  };
  const liste = (etat.cameras ?? []).filter((c) => cameraInitiale === null || c.id === cameraInitiale);
  for (const camera of liste) vues.set(camera.id, vueCamera(camera, appliquer));
  const contenu = el('div', { classe: 'maison-feuille-corps' },
    el('p', { classe: 'maison-feuille-note', texte: 'L’image et le son des caméras choisies apparaissent dans l’app Maison de vos appareils Apple, sur le réseau de la maison.' }),
    ...(ALERTES[etat.alerteReseau] ? [el('p', { classe: 'maison-feuille-note maison-homekit-alerte', texte: ALERTES[etat.alerteReseau] }),
      lienGuide(GUIDE_HOMEKIT, 'Voir le guide pas à pas du réseau d’Apple Maison')] : []),
    ...(liste.length ? [...vues.values()].map((v) => v.noeud)
      : [el('p', { classe: 'maison-feuille-note', texte: 'Aucune caméra RTSP n’est configurée : déclarez-en une avec CAMERA_<NOM>_RTSP (coffre ou environnement), puis relancez Iportail.' }),
        lienGuide(GUIDE_CAMERAS, 'Voir le guide pas à pas pour ajouter une caméra')]));
  const feuille = el('dialog', { classe: 'maison-feuille maison-homekit', 'aria-labelledby': titre.id }, barre, contenu);
  feuille.addEventListener('close', () => {
    for (const vue of vues.values()) vue.detruire();
    feuille.remove();
    if (retour?.isConnected) retour.focus();
  }, { once: true });
  ouvrirFeuilleMaison(feuilles, feuille);
  return feuille;
}
