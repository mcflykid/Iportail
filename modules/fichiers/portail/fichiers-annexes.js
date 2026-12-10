// Fichiers : conflits à l'envoi, recherche dans les sous-dossiers et étiquettes (issue #734).
// Fonctions sans état global : tout ce qui vient de la fenêtre est passé en paramètre. Rendu en nœuds texte uniquement.
import { el } from '/app/socle.js';

// Un fichier du même nom existe : remplacer, garder les deux ou annuler. Dialogue natif modal ; le focus initial
// va sur « Annuler » (choix sans risque), Échap vaut annulation. Le navigateur rend le focus à l'élément appelant.
export function demanderConflit(feuilles, nom) {
  return new Promise((resolve) => {
    const d = el('dialog', { classe: 'fi-boite fi-conflit', 'aria-labelledby': 'fi-conflit-titre', 'aria-describedby': 'fi-conflit-texte' });
    const valeur = (v, texte, classe = '') => el('button', { type: 'submit', value: v, classe: 'fi-bouton ' + classe, autofocus: v === 'annuler', texte });
    d.append(el('form', { method: 'dialog' },
      el('h2', { id: 'fi-conflit-titre', texte: 'Ce nom existe déjà' }),
      el('p', { id: 'fi-conflit-texte', texte: '« ' + nom + ' » est déjà dans ce dossier. Que faire du fichier envoyé ?' }),
      el('div', { classe: 'fi-actions fi-actions-conflit' }, valeur('annuler', 'Annuler'), valeur('garder', 'Garder les deux'), valeur('remplacer', 'Remplacer', 'danger'))));
    feuilles.append(d);
    d.addEventListener('close', () => { const v = d.returnValue; d.remove(); resolve(v === 'garder' || v === 'remplacer' ? v : 'annuler'); });
    d.showModal();
  });
}

// Envoi un par un ; sur 409 on demande le choix, puis on renvoie avec « conflit ». Renvoie { faits, ignores, erreur }.
export async function envoyerAvecConflits(liste, { poster, demander, dire, session401 }) {
  let faits = 0, ignores = 0;
  for (const f of liste) {
    const message = () => dire(`Envoi de « ${f.name} » (${faits + ignores + 1}/${liste.length})…`);
    message();
    let r;
    try {
      r = await poster(f);
      if (r.status === 409) {
        const choix = await demander(f.name);
        if (choix === 'annuler') { ignores++; continue; }
        message();
        r = await poster(f, choix);
      }
    } catch { dire('Envoi interrompu.', true); return { faits, ignores, erreur: true }; }
    if (r.status === 401) session401();
    if (!r.ok) {
      let m = ''; try { m = (await r.json()).erreur; } catch { /* corps vide */ }
      dire(`« ${f.name} » : ${m || 'envoi refusé.'}`, true);
      return { faits, ignores, erreur: true };
    }
    faits++;
  }
  return { faits, ignores, erreur: false };
}

export const bilanEnvoi = ({ faits, ignores }) => (faits === 1 ? 'Fichier envoyé.' : faits + ' fichiers envoyés.') + (ignores ? ` ${ignores} non envoyé${ignores > 1 ? 's' : ''}.` : '');

const RAISONS = { resultats: 'Résultats limités aux premiers trouvés.', duree: 'Recherche interrompue : trop longue.',
  dossiers: 'Recherche limitée : trop de dossiers.', entrees: 'Recherche limitée : trop d’éléments.' };
// Recherche récursive côté serveur : une seule requête vivante (la précédente est annulée), 300 ms après la frappe.
// `lire()` donne { actif, chemin, q } ; `appeler(q, signal)` interroge le serveur.
export function creerRechercheProfonde({ lire, appeler, dire, redessiner }) {
  let enCours = null, minuterie = 0, resultats = [];
  return {
    resultats: () => resultats,
    lancer() {
      clearTimeout(minuterie);
      enCours?.abort();
      enCours = null;
      resultats = [];
      if (!lire().actif) return;
      dire('Recherche…');
      minuterie = setTimeout(async () => {
        const ctrl = enCours = new AbortController();
        const { chemin, q } = lire();
        const r = await appeler(chemin, q, ctrl.signal);
        if (ctrl.signal.aborted || enCours !== ctrl) return;
        enCours = null;
        if (!r.ok) { dire(r.donnees?.erreur ?? 'Recherche indisponible.', true); return; }
        resultats = r.donnees.resultats;
        dire(RAISONS[r.donnees.tronque] ?? '', Boolean(r.donnees.tronque));
        redessiner();
      }, 300);
    },
  };
}

// Choix d'une étiquette : une pastille par couleur (liste du serveur) et « Aucune ». `valeur()` renvoie la couleur ou null.
export function groupeEtiquettes(couleurs, initial) {
  let choix = initial ?? null;
  const groupe = el('div', { classe: 'fi-couleurs', role: 'group', 'aria-label': 'Étiquette' });
  const maj = () => groupe.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.couleur === String(choix))));
  const choisir = (c) => { choix = c; maj(); };
  groupe.append(el('button', { type: 'button', classe: 'fi-bouton fi-etiquette-aucune', 'data-couleur': 'null', onclick: () => choisir(null) }, el('span', { texte: 'Aucune' })),
    ...couleurs.map(([c, nom, classe]) => el('button', { type: 'button', classe: 'fi-couleur ' + classe, 'aria-label': nom, title: nom, 'data-couleur': c, onclick: () => choisir(c) })));
  maj();
  return { groupe, valeur: () => choix };
}

// Pastilles de filtre : seulement les étiquettes présentes dans le dossier ouvert.
export function pastillesFiltre(presentes, actif, surChoix) {
  return presentes.map(([c, nom, classe]) => el('button', { type: 'button', classe: 'fi-bouton fi-filtre', 'aria-pressed': String(actif === c), onclick: () => surChoix(c) },
    el('span', { classe: 'fi-pastille ' + classe, 'aria-hidden': 'true' }), el('span', { texte: nom })));
}
