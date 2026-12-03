// Page publique d'un lien de partage. Lecture seule : uniquement des requêtes GET vers /api/partage/<id>/…
// Le mot de passe (s'il y en a un) part dans un en-tête, jamais dans l'adresse. Affichage par textContent / createElement.
import { el } from './dom.js';

const id = location.pathname.split('/').filter(Boolean).at(-1) ?? '';
const base = '/api/partage/' + encodeURIComponent(id) + '/';
const racine = document.getElementById('partage');
const dateFr = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Paris' });
const octets = (n) => {
  if (!Number.isFinite(n)) return '';
  const u = ['o', 'Ko', 'Mo', 'Go', 'To']; let i = 0, v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (i ? v.toLocaleString('fr-FR', { maximumFractionDigits: v < 10 ? 1 : 0 }) : v) + ' ' + u[i];
};
const url = (action, params = {}) => base + action + (Object.keys(params).length ? '?' + new URLSearchParams(params) : '');
const get = (action, params, entetes) => fetch(url(action, params), { credentials: 'same-origin', headers: entetes });
const carte = (...enfants) => el('section', { classe: 'pt-carte' }, ...enfants);
const montrer = (...noeuds) => racine.replaceChildren(...noeuds);
const message = (texte) => montrer(carte(el('h1', { texte: 'Partage' }), el('p', { classe: 'pt-message', texte })));

async function demarrer() {
  let r;
  try { r = await get('info'); } catch { return message('Connexion impossible. Réessayez dans un instant.'); }
  if (!r.ok) return message('Ce lien est introuvable, a expiré ou n’est plus disponible.');
  const info = await r.json();
  if (info.protege && !info.acces) return demanderMotDePasse(info);
  afficher(info);
}

function demanderMotDePasse(info) {
  const champ = el('input', { type: 'password', autocomplete: 'off', 'aria-label': 'Mot de passe', required: true, maxlength: 256 });
  const retour = el('p', { classe: 'pt-erreur', role: 'alert' });
  const bouton = el('button', { type: 'submit', classe: 'pt-bouton pt-principal', texte: 'Ouvrir' });
  const formulaire = el('form', { classe: 'pt-formulaire', onsubmit: async (e) => {
    e.preventDefault(); bouton.disabled = true; retour.textContent = '';
    try {
      const rep = await get('acces', {}, { 'X-Partage-Mot-De-Passe': encodeURIComponent(champ.value) });
      champ.value = '';
      if (rep.ok) return demarrer();
      retour.textContent = rep.status === 429 ? 'Trop de tentatives. Réessayez plus tard.' : rep.status === 404 ? 'Ce lien n’est plus disponible.' : 'Mot de passe incorrect.';
    } catch { retour.textContent = 'Connexion impossible.'; }
    bouton.disabled = false; champ.focus();
  } }, champ, bouton, retour);
  montrer(carte(el('h1', { texte: 'Partage protégé' }), el('p', { classe: 'pt-message', texte: 'Entrez le mot de passe que vous a donné la personne qui partage.' }), formulaire,
    info.expire ? el('p', { classe: 'pt-petit', texte: 'Ce lien expire le ' + dateFr.format(info.expire) + '.' }) : null));
  champ.focus();
}

function afficher(info) {
  const expire = info.expire ? el('p', { classe: 'pt-petit', texte: 'Ce lien expire le ' + dateFr.format(info.expire) + '.' }) : null;
  if (info.type === 'fichier') {
    // Lien limité en téléchargements : pas d'aperçu, chaque lecture du fichier compte (correction de sécurité du 26/11/2026).
    const image = !info.limite && /\.(png|jpe?g|gif|webp)$/i.test(info.nom);
    return montrer(carte(el('h1', { texte: info.nom, title: info.nom }),
      image ? el('img', { classe: 'pt-apercu', src: url('fichier'), alt: info.nom }) : null,
      el('a', { classe: 'pt-bouton pt-principal', href: url('fichier', { telecharger: '1' }), download: info.nom, texte: 'Télécharger' }), expire));
  }
  navigation(info, expire);
}

// Dossier partagé : navigation dans les sous-dossiers, téléchargement fichier par fichier ou en archive zip.
async function navigation(info, expire, chemin = '') {
  let r;
  try { r = await get('liste', { chemin }); } catch { return message('Connexion impossible.'); }
  if (r.status === 401) return demarrer();
  if (!r.ok) return message('Ce dossier n’est pas disponible.');
  const liste = await r.json();
  const morceaux = chemin ? chemin.split('/') : [];
  const fil = el('nav', { classe: 'pt-fil', 'aria-label': 'Chemin' }, el('button', { type: 'button', texte: info.nom, onclick: () => navigation(info, expire, '') }),
    ...morceaux.flatMap((nom, i) => [el('span', { 'aria-hidden': 'true', texte: '›' }), el('button', { type: 'button', texte: nom, 'aria-current': i === morceaux.length - 1 ? 'page' : null, onclick: () => navigation(info, expire, morceaux.slice(0, i + 1).join('/')) })]));
  const lignes = liste.elements.map((e) => {
    const rel = chemin ? chemin + '/' + e.nom : e.nom;
    if (e.type === 'dossier') return el('li', {}, el('button', { type: 'button', classe: 'pt-nom dossier', onclick: () => navigation(info, expire, rel) }, el('span', { classe: 'pt-icone', 'aria-hidden': 'true', texte: '▸' }), el('span', { classe: 'pt-texte', texte: e.nom, title: e.nom })));
    return el('li', {}, el('a', { classe: 'pt-nom', href: url('fichier', { chemin: rel, telecharger: '1' }), download: e.nom },
      el('span', { classe: 'pt-icone', 'aria-hidden': 'true', texte: '↓' }), el('span', { classe: 'pt-texte', texte: e.nom, title: e.nom }), el('span', { classe: 'pt-taille', texte: octets(e.taille) })));
  });
  montrer(carte(el('h1', { texte: info.nom, title: info.nom }), fil,
    el('a', { classe: 'pt-bouton pt-principal', href: url('zip', { chemin }), download: '', texte: 'Tout télécharger (zip)' }),
    el('ul', { classe: 'pt-liste' }, ...(lignes.length ? lignes : [el('li', { classe: 'pt-message', texte: 'Ce dossier est vide.' })])),
    liste.tronque ? el('p', { classe: 'pt-petit', texte: 'La liste est tronquée : utilisez l’archive zip pour tout récupérer.' }) : null, expire));
}

demarrer();
