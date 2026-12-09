// Réglages > Compte et sécurité, et Coffre et transfert (refonte du 8/12/2026, variante iPadOS).
// Le « Contrôle de sécurité » dit d’un coup d’œil ce qui va et ce qui manque, avec l’action pour corriger.
import { el } from '/app/dom.js';
import { api } from '/app/connexion.js';
import { LIMITE_ARCHIVE_COFFRE } from '/app/coffre-limites.js';
import { groupe, rangee } from './composants-ios.js';

const etat = (valeur, texte) => el('span', { classe: 'ios-etat', 'data-etat': valeur, texte });

// État du compte, partagé par la carte Administrateur (pastille rouge) et la page Compte et sécurité.
// Lu une fois par ouverture de Réglages, relu après la création de nouveaux codes.
export function creerEtatCompte(apresChargement) {
  let donnees = null, enCours = null, indisponible = false;
  const charger = () => (enCours ??= Promise.all([api('etat'), api('journal-acces')]).then(([e, j]) => {
    donnees = e.ok && j.ok ? { exige2fa: e.donnees.exige2fa === true, sansAuth: e.donnees.sansAuth === true, secours: j.donnees.secoursRestants } : null;
    indisponible = !donnees;
    enCours = null;
    apresChargement();
    return donnees;
  }));
  return {
    lire: () => donnees, charger, indisponible: () => indisponible,
    oublier() { donnees = null; indisponible = false; },
    // Un seul point peut manquer aujourd’hui : plus aucun code de secours alors que la double authentification est exigée.
    points: () => (donnees?.exige2fa && donnees.secours === 0 ? 1 : 0),
  };
}

// Feuille « Créer de nouveaux codes de secours » : mot de passe et code à 6 chiffres, puis les codes affichés une seule fois.
export function ouvrirNouveauxCodes({ racine, source, apres }) {
  if (racine.querySelector('dialog[open]')) return;
  const mdp = el('input', { type: 'password', autocomplete: 'current-password', required: true, maxlength: '200', autofocus: true, enterkeyhint: 'next' });
  const code = el('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', required: true, pattern: '[0-9]{6}', maxlength: '6', enterkeyhint: 'done' });
  const erreur = el('p', { classe: 'secours-erreur', role: 'alert' });
  const valider = el('button', { type: 'submit', classe: 'plein', texte: 'Créer les codes' });
  const champ = (texte, entree) => el('label', { classe: 'secours-champ' }, el('span', { texte }), entree);
  const corps = el('form', { classe: 'secours-formulaire' },
    champ('Mot de passe', mdp), champ('Code à 6 chiffres de votre application', code), erreur,
    valider, el('button', { type: 'button', texte: 'Annuler', onclick: () => feuille.close() }));
  const titre = el('h1', { id: 'secours-titre', texte: 'Nouveaux codes de secours' });
  const description = el('p', { id: 'secours-description', texte: 'Les anciens codes cesseront de fonctionner. Chaque nouveau code remplace le code du téléphone une seule fois, si vous le perdez.' });
  const feuille = el('dialog', { classe: 'ios-feuille-actions feuille-secours', 'aria-labelledby': titre.id, 'aria-describedby': description.id }, titre, description, corps);
  corps.addEventListener('submit', async (e) => {
    e.preventDefault();
    valider.disabled = true; erreur.textContent = '';
    const r = await api('prive/securite/codes-secours', { method: 'POST', corps: { motDePasse: mdp.value, codeTotp: code.value.trim() } });
    mdp.value = ''; code.value = ''; valider.disabled = false;
    if (!feuille.open) return;
    if (!r.ok) {
      erreur.textContent = r.statut === 429 ? 'Trop d’essais. Réessayez dans un quart d’heure.'
        : r.statut === 401 ? 'Votre session a expiré. Reconnectez-vous.' : r.donnees?.erreur || 'Création impossible. Réessayez.';
      mdp.focus();
      return;
    }
    montrerCodes(r.donnees.secours);
  });
  function montrerCodes(codes) {
    const liste = el('ol', { classe: 'secours-codes', 'aria-label': 'Nouveaux codes de secours' }, codes.map((c) => el('li', { texte: c })));
    const copie = el('p', { classe: 'secours-copie', role: 'status' });
    const copier = el('button', { type: 'button', texte: 'Copier les codes', onclick: async () => {
      try { await navigator.clipboard.writeText(codes.join('\n')); copie.textContent = 'Codes copiés.'; }
      catch { getSelection()?.selectAllChildren(liste); copie.textContent = 'Codes sélectionnés : copiez-les avec le menu ou le clavier.'; }
    } });
    const termine = el('button', { type: 'button', classe: 'plein', texte: 'J’ai noté les codes', onclick: () => feuille.close() });
    description.textContent = 'Notez-les maintenant et gardez-les à l’abri : ils ne seront plus jamais affichés. Les anciens codes ne fonctionnent plus.';
    corps.replaceWith(el('div', { classe: 'secours-resultat' }, liste, copie, copier, termine));
    // Échap ne fait pas disparaître des codes qu’on ne reverra jamais : seul « J’ai noté les codes » ferme la feuille.
    feuille.addEventListener('cancel', (e) => { e.preventDefault(); termine.focus(); });
    termine.setAttribute('aria-describedby', description.id);
    termine.focus();
  }
  feuille.addEventListener('close', () => {
    feuille.remove();                       // les codes affichés disparaissent avec la feuille
    if (source?.isConnected) source.focus({ preventScroll: true });
    apres();
  }, { once: true });
  racine.append(feuille);
  feuille.showModal();
}

// Contrôle de sécurité, en tête de Compte et sécurité : une ligne par vérification, avec ✓ ou l’action qui corrige.
export function controleSecurite({ etatCompte, ligne, aller, creerCodes }) {
  const d = etatCompte.lire();
  const sessions = el('span', { classe: 'ios-valeur', texte: '…' });
  api('prive/securite/sessions').then((r) => {
    sessions.textContent = r.ok ? `${r.donnees.sessions.length} appareil${r.donnees.sessions.length > 1 ? 's' : ''}` : 'Indisponible';
  });
  // Un échec de lecture se dit, avec de quoi réessayer, au lieu d’une vérification qui ne finit jamais.
  if (!d) return groupe('Contrôle de sécurité', [etatCompte.indisponible()
    ? ligne({ titre: 'Vérification impossible', valeur: 'Réessayer', accent: true, onclick: () => { void etatCompte.charger(); } })
    : el('p', { classe: 'ios-pied indicateur-chargement', role: 'status', texte: 'Vérification en cours…' })]);
  const lignes = [
    ligne({ titre: 'Mot de passe', sousTitre: d.sansAuth ? 'Désactivé sur ce poste local' : 'Demandé à chaque connexion',
      controle: d.sansAuth ? etat('attention', 'Désactivé') : etat('ok', 'Actif') }),
    ligne({ titre: 'Double authentification', sousTitre: 'Un code du téléphone en plus du mot de passe',
      controle: d.exige2fa ? etat('ok', 'Activée') : etat('inconnu', 'Non demandée') }),
  ];
  if (d.exige2fa) {
    const aucun = d.secours === 0;
    lignes.push(ligne({ titre: 'Codes de secours', sousTitre: aucun ? 'Aucun code restant' : `${d.secours} code${d.secours > 1 ? 's' : ''} restant${d.secours > 1 ? 's' : ''}`,
      controle: aucun ? el('button', { type: 'button', classe: 'secours-creer', texte: 'Créer', 'aria-label': 'Créer de nouveaux codes de secours', onclick: (e) => creerCodes(e.currentTarget) })
        : etat(d.secours <= 2 ? 'attention' : 'ok', d.secours <= 2 ? 'Bientôt épuisés' : 'Prêts') }));
  }
  lignes.push(ligne({ titre: 'Sessions ouvertes', controle: sessions, chevron: true, destination: 'sessions', onclick: () => aller('sessions') }),
    ligne({ titre: 'Sauvegarde du coffre', sousTitre: 'Vos secrets dans un fichier chiffré', chevron: true, destination: 'coffre', onclick: () => aller('coffre') }));
  return groupe('Contrôle de sécurité', lignes, 'Chaque ligne se corrige d’ici. Un point à vérifier apparaît aussi sur la carte Administrateur.');
}

// Coffre et transfert : l’explication d’abord, puis deux blocs séparés, Sauvegarder et Restaurer.
// Chaque opération redemande le mot de passe actuel et la phrase de passe de l’archive (mêmes appels serveur qu’avant).
export function sectionCoffre({ racine, champLigne }) {
  const champs = () => ({
    actuel: el('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Requis' }),
    phrase: el('input', { type: 'password', autocomplete: 'off', placeholder: '12 caractères minimum' }),
  });
  const sauver = champs(), restaurer = champs();
  const fichier = el('input', { type: 'file', accept: '.ipcoffre' });
  const nomFichier = el('p', { classe: 'ios-pied coffre-nom-fichier', id: 'coffre-nom-fichier', hidden: true });
  fichier.setAttribute('aria-describedby', nomFichier.id);
  const bilanSauver = el('p', { classe: 'ios-pied coffre-bilan', role: 'status', tabindex: '-1' });
  const bilanRestaurer = el('p', { classe: 'ios-pied coffre-bilan', role: 'status', tabindex: '-1' });
  let selection;
  let enCours = false;
  const exporter = rangee({ titre: 'Créer une sauvegarde', accent: true, onclick: () => agir('exporter') });
  const apercu = rangee({ titre: 'Vérifier le fichier', accent: true, onclick: () => agir('apercu') });
  const importer = rangee({ titre: 'Restaurer le coffre', accent: true, onclick: () => agir('importer') });
  const confirmation = el('input', { type: 'checkbox' });
  const origines = el('div', { classe: 'ios-pied', hidden: true });
  const reinitialiserApercu = () => {
    selection = undefined;
    confirmation.checked = false;
    origines.hidden = true;
    origines.replaceChildren();
  };
  const nombreValeurs = (nombre) => nombre + (nombre > 1 ? ' valeurs' : ' valeur');
  const actualiser = () => {
    exporter.disabled = enCours; // raison-78: coffre-en-cours
    apercu.disabled = enCours || !fichier.files.length; // raison-78: coffre-fichier-requis
    const attendApprobation = Boolean(selection?.originesAApprouver?.length) && !confirmation.checked;
    importer.disabled = enCours || !selection || attendApprobation; // raison-78: coffre-apercu-requis
  };
  confirmation.addEventListener('change', actualiser);
  fichier.addEventListener('change', () => {
    reinitialiserApercu();
    nomFichier.textContent = fichier.files[0]?.name ?? '';
    nomFichier.hidden = !nomFichier.textContent;
    bilanRestaurer.textContent = '';
    actualiser();
  });
  async function agir(action) {
    if (enCours || (action === 'importer' && importer.disabled)) return;
    const { actuel, phrase } = action === 'exporter' ? sauver : restaurer;
    const bilan = action === 'exporter' ? bilanSauver : bilanRestaurer;
    const motDePasse = actuel.value;
    const saisie = phrase.value;
    if (!motDePasse || [...saisie].length < 12) {
      bilan.textContent = !motDePasse ? 'Saisissez le mot de passe actuel.' : 'Saisissez une phrase de 12 caractères ou plus.';
      (!motDePasse ? actuel : phrase).focus();
      return;
    }
    const choisi = fichier.files[0];
    if (action !== 'exporter' && (!choisi || choisi.size > LIMITE_ARCHIVE_COFFRE)) {
      const taille = new Intl.NumberFormat('fr', { maximumFractionDigits: 1 }).format(LIMITE_ARCHIVE_COFFRE / 1e6);
      bilan.textContent = `Choisissez un fichier de coffre de moins de ${taille} Mo.`;
      fichier.focus();
      return;
    }
    const focusAvant = document.activeElement;
    enCours = true;
    actualiser();
    fichier.disabled = true; // raison-78: coffre-en-cours
    actuel.value = ''; phrase.value = '';
    bilan.textContent = 'Traitement en cours…';
    try {
      const corps = { motDePasse, phrase: saisie };
      if (action !== 'exporter') corps.archive = await choisi.text();
      if (action === 'importer') {
        corps.empreinte = selection.empreinte;
        corps.originesApprouvees = confirmation.checked;
      }
      reinitialiserApercu();
      const r = await api('prive/coffre/' + action, { method: 'POST', corps });
      if (!r.ok) {
        bilan.textContent = r.donnees?.erreur || (r.statut === 429 ? 'Trop de tentatives. Réessayez plus tard.' : 'Opération impossible.');
        return;
      }
      if (action === 'exporter') {
        const adresse = URL.createObjectURL(new Blob([r.donnees.archive], { type: 'application/json' }));
        const lien = el('a', { href: adresse, download: 'iportail-coffre-' + new Date().toISOString().slice(0, 10) + '.ipcoffre' });
        document.body.append(lien); lien.click(); lien.remove();
        setTimeout(() => URL.revokeObjectURL(adresse), 10_000);
        const omissions = r.donnees.omissionsConnecteurs;
        const livres = nombreValeurs(r.donnees.nombre) + ' dans le fichier. Conservez la phrase de passe séparément.';
        bilan.textContent = omissions ? livres + ` Connecteurs laissés sur cette installation : ${omissions.definitions} définition(s), ${omissions.acces} accès.` : livres;
      } else if (action === 'apercu') {
        const { ajouts, identiques, conflits, conserves, originesAApprouver } = r.donnees;
        if (!conflits.length) {
          selection = r.donnees;
          origines.hidden = !originesAApprouver?.length;
          if (!origines.hidden) origines.replaceChildren(
            el('p', { texte: 'Origines à approuver pour la restauration' }),
            el('ul', {}, ...originesAApprouver.map(({ variable, origine }) => el('li', { texte: variable + ' · ' + origine }))),
            el('label', { classe: 'ios-ligne' }, confirmation, ' J’autorise Iportail à utiliser ces origines.'),
          );
        }
        bilan.textContent = [
          ajouts.length + ' à restaurer' + (ajouts.length ? ' (' + ajouts.join(', ') + ')' : ''),
          identiques.length + ' déjà présentes',
          conserves?.length ? 'Le compte administrateur de cette installation est conservé' : '',
          conflits.length ? 'Import bloqué. Conflits (' + conflits.join(', ') + ')' : '',
        ].filter(Boolean).join('. ') + '.';
      } else {
        const { ajouts } = r.donnees;
        const resultat = ajouts === 0 ? 'Toutes les valeurs étaient déjà présentes.' :
          nombreValeurs(ajouts) + ' importée' + (ajouts > 1 ? 's' : '') + '.';
        bilan.textContent = 'Restauration terminée. ' + resultat + ' Vous pouvez vérifier le fichier à nouveau. Redémarrez Iportail si une intégration le demande.';
      }
    } catch { bilan.textContent = 'Opération impossible.'; }
    finally {
      enCours = false;
      fichier.disabled = false;
      actualiser();
      if (bilan.isConnected && (document.activeElement === focusAvant || !racine.contains(document.activeElement))) bilan.focus();
    }
  }
  actualiser();
  const blocSauver = groupe('Sauvegarder', [champLigne('Mot de passe actuel', sauver.actuel), champLigne('Phrase de passe du fichier', sauver.phrase), exporter],
    el('div', {}, el('p', { classe: 'ios-pied', texte: 'Crée un fichier chiffré à garder en lieu sûr (clé USB, autre ordinateur). Il ne s’ouvre qu’avec la phrase de passe choisie : notez-la, personne ne pourra la retrouver.' }), bilanSauver));
  const blocRestaurer = groupe('Restaurer', [champLigne('Fichier de sauvegarde', fichier), nomFichier, champLigne('Mot de passe actuel', restaurer.actuel),
    champLigne('Phrase de passe du fichier', restaurer.phrase), apercu, origines, importer],
  el('div', {}, el('p', { classe: 'ios-pied', texte: 'Remet en place les secrets d’une sauvegarde, par exemple sur un nouveau serveur. Iportail montre d’abord ce qui va changer.' }), bilanRestaurer));
  for (const bloc of [blocSauver, blocRestaurer]) bloc.classList.add('coffre-transfert');
  const blocs = el('div', { classe: 'coffre-blocs', hidden: true }, blocSauver, blocRestaurer);
  const indisponible = el('p', { classe: 'ios-pied', role: 'status', hidden: true, texte: 'Le coffre demande une session protégée par un mot de passe.' });
  api('etat').then((r) => {
    // Échec de lecture : un message plutôt qu’une page vide.
    if (!r.ok) indisponible.textContent = 'Le coffre ne répond pas pour l’instant. Rouvrez Réglages pour réessayer.';
    else blocs.hidden = r.donnees.sansAuth || !r.donnees.connecte;
    indisponible.hidden = !blocs.hidden;
  });
  return [blocs, indisponible];
}
