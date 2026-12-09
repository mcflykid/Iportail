// Première installation, protégée par le code d’installation existant.
import { el } from '/app/dom.js';
import { api } from '/app/connexion.js';

const racine = document.getElementById('racine');
const message = (type, texte, details = []) => el('div', { classe: 'msg ' + type, role: type === 'erreur' ? 'alert' : 'status' }, texte,
  details.length ? el('ul', { classe: 'details' }, details.map((d) => el('li', { texte: d }))) : null);

function ecran(...noeuds) { racine.replaceChildren(el('h1', { texte: 'Administration Iportail' }), ...noeuds); }

function formulaireInstallation() {
  // Le serveur accepte aussi minuscules, espaces et code sans tiret : la saisie n'est pas reformatée sous le curseur.
  const code = el('input', { id: 'installation-code', type: 'text', autocomplete: 'one-time-code', autocapitalize: 'characters',
    autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'next', maxlength: '12', required: true,
    'aria-describedby': 'installation-code-aide' });
  const nom = el('input', { id: 'installation-nom', type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', minlength: '3', maxlength: '40', required: true });
  const mdp = el('input', { id: 'installation-mdp', type: 'password', autocomplete: 'new-password', minlength: '12', maxlength: '200', required: true });
  const confirmation = el('input', { id: 'installation-mdp-confirmation', type: 'password',
    autocomplete: 'new-password', maxlength: '200', required: true,
    'aria-describedby': 'installation-mdp-erreur' });
  const erreurConfirmation = el('p', { id: 'installation-mdp-erreur', role: 'alert' });
  for (const champ of [mdp, confirmation]) {
    champ.addEventListener('input', () => {
      confirmation.removeAttribute('aria-invalid');
      erreurConfirmation.textContent = '';
    });
  }
  const zone = el('div');
  const bouton = el('button', { type: 'submit', texte: 'Créer le compte' });
  const f = el('form', { classe: 'carte', onsubmit: async (e) => {
    e.preventDefault();
    zone.replaceChildren();
    if (mdp.value !== confirmation.value) {
      confirmation.setAttribute('aria-invalid', 'true');
      erreurConfirmation.textContent = 'Les mots de passe ne correspondent pas';
      confirmation.focus();
      return;
    }
    bouton.disabled = true;
    const codeInstall = code.value;
    const r = await api('installer', { method: 'POST', corps: {
      code: codeInstall, utilisateur: nom.value, motDePasse: mdp.value, confirmationMotDePasse: confirmation.value,
    } });
    mdp.value = '';
    confirmation.value = '';
    if (r.ok) return r.donnees.totp ? etapeDoubleAuth(codeInstall, r.donnees.totp) : terminer();
    zone.replaceChildren(message('erreur', r.statut === 429 ? 'Trop de tentatives. Réessayez plus tard.' : (r.donnees?.erreur || 'Échec.')));
    bouton.disabled = false; code.focus();
  } },
  el('p', { classe: 'muet', texte: 'Étape 1 sur 3' }),
  el('h2', { texte: 'Créer le compte administrateur' }),
  el('div', { id: 'installation-code-aide', classe: 'muet' },
    el('p', {}, 'Sur l’ordinateur qui fait tourner Iportail, ouvrez un terminal dans le dossier de l’installation et lancez ',
      el('code', { texte: 'docker compose logs portail' }), '. Recopiez le code de la ligne « Code d’installation », par exemple ',
      el('code', { texte: 'ABCD-EFGH' }), '.'),
    el('p', { texte: 'Il reste valable 15 minutes. S’il a expiré, une nouvelle tentative en écrit un nouveau dans le journal.' })),
  el('details', { classe: 'muet' }, el('summary', { texte: 'Pas de code dans le journal ?' }),
    el('p', {}, 'Le même code se trouve dans le fichier ', el('code', { texte: 'code-installation' }), ' du dossier de données : ',
      el('code', { texte: 'docker compose exec -u 1000 portail cat /donnees/code-installation' }), '.'),
    el('p', { texte: 'Si vous avez fermé l’assistant avant de valider la double authentification, redémarrez Iportail, puis lisez le nouveau code dans ce fichier.' })),
  el('label', { for: 'installation-code', texte: 'Code d’installation' }), code,
  el('label', { for: 'installation-nom', texte: 'Nom d’utilisateur (3 à 40 caractères)' }), nom,
  el('label', { for: 'installation-mdp', texte: 'Nouveau mot de passe (12 caractères minimum)' }), mdp,
  el('label', { for: confirmation.id, texte: 'Confirmer le mot de passe' }), confirmation, erreurConfirmation,
  el('div', { classe: 'ligne' }, bouton), zone);
  ecran(f);
}

// Étape 2 : l'application d'authentification (ex. Mots de passe d'Apple, Google Authenticator) reçoit la clé, puis on confirme un code.
function etapeDoubleAuth(codeInstall, totp) {
  const cle = totp.secret.match(/.{1,4}/g).join(' ');
  const saisie = el('input', { id: 'installation-totp', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', pattern: '[0-9]{6}', required: true });
  const zone = el('div');
  const bouton = el('button', { type: 'submit', texte: 'Activer' });
  ecran(el('form', { classe: 'carte', onsubmit: async (e) => {
    e.preventDefault(); bouton.disabled = true; zone.replaceChildren();
    const r = await api('installer/confirmer', { method: 'POST', corps: { code: codeInstall, codeTotp: saisie.value } });
    if (r.ok) return etapeCodesSecours(r.donnees.secours);
    zone.replaceChildren(message('erreur', r.donnees?.erreur || 'Échec.')); bouton.disabled = false; saisie.focus();
  } },
  el('p', { classe: 'muet', texte: 'Étape 2 sur 3' }),
  el('h2', { texte: 'Double authentification' }),
  el('p', { classe: 'muet', texte: 'Ajoutez cette clé dans votre application d’authentification (saisie manuelle de la clé, type « basé sur le temps »), puis entrez le code à 6 chiffres qu’elle affiche.' }),
  el('p', { classe: 'cle', texte: cle }),
  el('p', { classe: 'muet' }, el('a', { href: totp.uri, texte: 'Ouvrir dans l’application d’authentification' })),
  el('label', { for: 'installation-totp', texte: 'Code à 6 chiffres' }), saisie, el('div', { classe: 'ligne' }, bouton), zone));
  saisie.focus();
}

function etapeCodesSecours(secours) {
  ecran(el('div', { classe: 'carte' },
    el('p', { classe: 'muet', texte: 'Étape 3 sur 3' }),
    el('h2', { texte: 'Codes de secours' }),
    el('p', { classe: 'muet', texte: 'Notez-les en lieu sûr : chacun ne sert qu’une fois, si vous perdez votre téléphone. Ils ne seront plus affichés.' }),
    el('ul', { classe: 'secours' }, secours.map((c) => el('li', { texte: c }))),
    el('div', { classe: 'ligne' }, el('button', { type: 'button', texte: 'J’ai noté mes codes', onclick: terminer }))));
}

function terminer() {
  ecran(el('p', { texte: 'Le compte administrateur est prêt.' }),
    el('a', { href: '/', texte: 'Ouvrir le portail pour se connecter' }));
}
formulaireInstallation();
