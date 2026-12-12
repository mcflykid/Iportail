import { el, equiperFenetre, lireCsrf, lireReponsePortail, restaurerFenetre } from '/app/socle.js';
import { bilanEnvoi, demanderConflit, envoyerAvecConflits } from './fichiers-annexes.js';
import { EXT_IMAGE, EXT_TEXTE, octets } from './fichiers-modele.js';

export const CHEMIN = 'prive/fichiers/';

export function creerTransfertsFichiers(etat, {
  fenetre, feuilles, parent, autorise, boite, bouton, dire, rafraichir, retenirRecent, definirVerifierBrouillon, api, url,
}) {
  let apercuOuvert = null;
  // Éditeur de texte : ouvre le fichier, enregistre avec contrôle de version (refus si le fichier a changé ailleurs).
  async function modifierTexte(e, rel) {
    if (restaurerFenetre('fichiers-editeur') || feuilles.querySelector('.fi-editeur')) return;
    const rep = await lireReponsePortail(url('contenu', { chemin: rel, telecharger: '1' }), { credentials: 'same-origin' }).catch(() => null);
    if (!rep?.ok) { dire('Ouverture impossible.', true); return; }
    const original = await rep.text();
    if (!fenetre.open || !autorise() || feuilles.querySelector('.fi-editeur')) return;
    let version = e.modifie, propre = original;
    const zoneTexte = el('textarea', { classe: 'fi-texte-edition', spellcheck: 'false', 'aria-label': 'Contenu de ' + e.nom, wrap: 'off' });
    zoneTexte.value = original;
    const etat = el('span', { classe: 'fi-editeur-etat', role: 'status' });
    const d = el('dialog', { classe: 'fi-editeur', 'aria-label': 'Modifier ' + e.nom });
    const majEtat = () => { const modifie = zoneTexte.value !== propre; etat.textContent = modifie ? 'Modifications non enregistrées' : 'Enregistré'; d.classList.toggle('modifie', modifie); };
    const enregistrer = async () => {
      etat.textContent = 'Enregistrement…';
      const r = await api(CHEMIN + 'ecrire', { method: 'POST', corps: { chemin: rel, contenu: zoneTexte.value, modifie: version } });
      if (!r.ok) { etat.textContent = r.donnees?.erreur ?? 'Enregistrement impossible.'; d.classList.add('erreur'); return false; }
      d.classList.remove('erreur'); propre = zoneTexte.value; version = r.donnees.modifie; majEtat(); return true;
    };
    let abandonConfirme = false;
    const avantFermer = async (minimiser) => {
      if (minimiser || zoneTexte.value === propre) return true;
      abandonConfirme = await boite('Abandonner les modifications ?',
        el('p', { texte: '« ' + e.nom + ' » contient des modifications non enregistrées.' }), { valider: 'Abandonner', danger: true });
      return abandonConfirme;
    };
    // L’accueil ferme l’éditeur puis Fichiers, avant que l’événement close de l’éditeur ait pu s’exécuter.
    definirVerifierBrouillon((minimiser) => (!d.open && abandonConfirme) || avantFermer(minimiser));
    zoneTexte.addEventListener('input', majEtat);
    d.addEventListener('keydown', (ev) => { if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); enregistrer(); } });
    const barreEditeur = el('header', {}, terminer(d), el('h2', { texte: e.nom, title: e.nom }));
    d.append(barreEditeur, zoneTexte,
      el('footer', {}, etat, el('button', { type: 'button', classe: 'fi-bouton fi-valider', onclick: enregistrer, texte: 'Enregistrer' })));
    d.addEventListener('close', async () => {
      definirVerifierBrouillon(undefined);
      d.remove();
      if (fenetre.open && autorise()) await rafraichir();
    }, { once: true });
    feuilles.append(d);
    equiperFenetre(d, barreEditeur, { id: 'fichiers-editeur', titre: 'Éditeur de texte', privee: true, parent, autorise, avantFermer });
    majEtat(); zoneTexte.focus();
  }
  // « Terminé » visible en permanence : en plein écran, les commandes de fenêtre sont masquées et l'aperçu n'avait plus de sortie au toucher.
  const terminer = (d) => bouton('Terminé', () => d.querySelector('[data-commande="fermer"]')?.click(), 'fi-terminer');
  const telecharger = (rel) => { const a = el('a', { href: url('contenu', { chemin: rel, telecharger: '1' }), download: '' }); document.body.append(a); a.click(); a.remove(); };

  // Aperçu : images et textes dans la fenêtre ; le reste (PDF, audio, vidéo) s'ouvre dans un onglet ou se télécharge.
  async function apercu(e, rel) {
    if (restaurerFenetre('fichiers-apercu') || apercuOuvert?.open) return;
    retenirRecent(e, rel);
    const d = el('dialog', { classe: 'fi-apercu', 'aria-label': 'Aperçu de ' + e.nom, closedby: 'any' });
    let corps;
    if (EXT_IMAGE.test(e.nom)) corps = el('img', { src: url('contenu', { chemin: rel }), alt: e.nom });
    else if (EXT_TEXTE.test(e.nom) && e.taille <= 512 * 1024) {
      corps = el('pre', { texte: 'Chargement…' });
      lireReponsePortail(url('contenu', { chemin: rel }), { credentials: 'same-origin' }).then((r) => (r.ok ? r.text() : Promise.reject())).then((t) => { corps.textContent = t; }).catch(() => { corps.textContent = 'Aperçu indisponible.'; });
    } else corps = el('p', { classe: 'fi-vide', texte: 'Pas d’aperçu pour ce type de fichier.' });
    const ouvrir = /\.(pdf|mp3|mp4)$/i.test(e.nom) ? el('a', { classe: 'fi-bouton', href: url('contenu', { chemin: rel }), target: '_blank', rel: 'noopener noreferrer', texte: 'Ouvrir dans un onglet' }) : null;
    const barreApercu = el('header', {}, terminer(d), el('h2', { texte: e.nom }));
    d.append(barreApercu, el('div', { classe: 'fi-apercu-corps' }, corps),
      el('footer', {}, el('span', { texte: octets(e.taille) }), ouvrir, bouton('Télécharger', () => telecharger(rel))));
    d.addEventListener('close', () => { d.remove(); if (apercuOuvert === d) apercuOuvert = null; });
    feuilles.append(d); apercuOuvert = d;
    equiperFenetre(d, barreApercu, { id: 'fichiers-apercu', titre: 'Aperçu de fichier', privee: true, parent, autorise });
  }

  // Envoi : un fichier à la fois, corps binaire. Sans choix, le serveur refuse d'écraser (409) : on demande alors quoi faire.
  async function envoyer(fichiers) {
    const liste3 = [...fichiers];
    if (!liste3.length || typeof etat.destination !== 'string') return;
    const dossier = etat.chemin;
    const bilan = await envoyerAvecConflits(liste3, { dire, demander: (nom) => demanderConflit(feuilles, nom),
      session401: () => dispatchEvent(new CustomEvent('session-expiree')),
      poster: (f, conflit) => lireReponsePortail(url('envoi', { dossier, nom: f.name, ...(conflit ? { conflit } : {}) }), { method: 'POST', credentials: 'same-origin',
        headers: { 'X-CSRF': lireCsrf() ?? '', 'Content-Type': 'application/octet-stream' }, body: f }) });
    await rafraichir();
    if (!bilan.erreur) dire(bilanEnvoi(bilan));
  }
  return { modifierTexte, telecharger, apercu, envoyer };
}
