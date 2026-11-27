// Page de service après connexion. La gestion courante reste dans Réglages.
import { el } from '/app/dom.js';
import { api, setCsrf } from '/app/connexion.js';

const racine = document.getElementById('racine');
const message = (type, texte, details = []) => el('div', { classe: 'msg ' + type, role: type === 'erreur' ? 'alert' : 'status' }, texte,
  details.length ? el('ul', { classe: 'details' }, details.map((d) => el('li', { texte: d }))) : null);

function ecran(...noeuds) { racine.replaceChildren(el('h1', { texte: 'Administration Iportail' }), ...noeuds); }

// Page de service (éditeur JSON). La gestion du quotidien se fait sur le portail lui-même :
// icône Réglages dans le dock.
async function menu() {
  ecran(el('div', { classe: 'carte' },
    el('p', { texte: 'Vous êtes connecté.' }),
    el('p', { classe: 'muet', texte: 'La gestion du portail se fait sur le portail lui-même : cliquez sur l’icône Réglages dans le dock.' }),
    el('div', { classe: 'ligne' },
      el('a', { href: '/', texte: 'Ouvrir le portail' }),
      el('button', { type: 'button', classe: 'discret', texte: 'Éditeur JSON avancé', onclick: editeurJson }),
      el('button', { type: 'button', classe: 'discret', texte: 'Se déconnecter', onclick: async () => { await api('deconnexion', { method: 'POST', corps: {} }); setCsrf(null); demarrer(); } }))));
}

async function editeurJson() {
  const r = await api('disposition');
  if (!r.ok) return demarrer();
  // Variable locale (module strict) : sa déclaration globale avait disparu, ce qui cassait l'éditeur (ReferenceError).
  let disposition = r.donnees;
  const zoneTexte = el('textarea', { spellcheck: 'false', 'aria-label': 'Disposition (JSON)' });
  zoneTexte.value = JSON.stringify(disposition, null, 2);
  const zone = el('div');
  const enregistrer = el('button', { type: 'button', texte: 'Enregistrer', onclick: async () => {
    zone.replaceChildren(); let corps;
    try { corps = JSON.parse(zoneTexte.value); } catch { return zone.replaceChildren(message('erreur', 'Ce n’est pas du JSON valide.')); }
    enregistrer.disabled = true;
    const rep = await api('disposition', { method: 'PUT', corps });
    enregistrer.disabled = false;
    if (rep.ok) { disposition = rep.donnees; zoneTexte.value = JSON.stringify(disposition, null, 2); zone.replaceChildren(message('ok', `Enregistré (révision ${disposition.rev}).`)); }
    else zone.replaceChildren(message('erreur', rep.donnees?.erreur || 'Refusé.', rep.donnees?.details || []));
  } });
  ecran(el('p', { classe: 'muet', texte: 'Mode avancé : disposition en JSON. Chaque enregistrement est validé et sauvegardé (20 versions conservées).' }),
    el('div', { classe: 'carte' }, zoneTexte,
      el('div', { classe: 'ligne' }, enregistrer,
        el('button', { type: 'button', classe: 'discret', texte: 'Retour', onclick: menu }),
        el('button', { type: 'button', classe: 'discret', texte: 'Se déconnecter', onclick: async () => { await api('deconnexion', { method: 'POST', corps: {} }); setCsrf(null); demarrer(); } })),
      zone));
}

async function demarrer() {
  const r = await api('etat');
  if (!r.ok) return ecran(message('erreur', 'Service indisponible.'));
  setCsrf(r.donnees.csrf);
  if (!r.donnees.connecte || !new URLSearchParams(location.search).has('avance')) {
    location.replace('/');
    return;
  }
  return menu();
}
demarrer();
