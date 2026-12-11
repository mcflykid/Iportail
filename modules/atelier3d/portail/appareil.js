import { api, el } from '/app/socle.js';
import { carteMachine, carteVentilation, nombre } from './cartes-suivi.js';
import { ACTIONS_IMPRESSION, MACHINE } from './libelles-atelier.js';
import { motifAxe } from './regles-appareil.js';

export function creerAppareil({ sessionAtelier, autorise, charger, nomImprimante, consignes, boutonsCommande,
  indiquerOperation, ouvrirConfirmation, preparerImpression, ouvrirConsigne }) {
  const bouton = (texte, attributs) => el('button', { type: 'button', texte, ...attributs });
  const ouvrir = bouton('Appareil', { 'aria-haspopup': 'dialog' });
  const retour = bouton('Retour', { autofocus: true });
  const relire = bouton('Actualiser');
  const identite = el('p'), mesures = el('div'), ventilation = el('div');
  const message = el('p', { role: 'status' }), observation = el('p');
  const pas = el('select', {}, ...[1, 15, 50].map(n => el('option', { value: String(n), texte: n + ' mm' })));
  const regles = [];
  let dernier = null, ouverture = 0;
  const raccourcis = Object.entries(consignes).map(([id, c]) => {
    const commande = bouton(c.famille.titre, { 'aria-haspopup': 'dialog' });
    commande.addEventListener('click', () => ouvrirConsigne(c, commande));
    return [id, commande];
  });
  const tache = Object.keys(boutonsCommande).map(action => {
    const commande = bouton(ACTIONS_IMPRESSION[action].bouton, { 'aria-haspopup': 'dialog' });
    commande.addEventListener('click', () => {
      const id = ouverture;
      void preparerImpression(action, commande, message, () => dialogue.open && ouverture === id);
    });
    return [action, commande];
  });
  function creerAxe(action, texte, parametres) {
    const b = bouton(texte, { 'aria-haspopup': 'dialog' });
    const choix = () => action === 'deplacer' ? { ...parametres, pas: Number(pas.value) } : parametres;
    regles.push({ b, action, choix });
    b.addEventListener('click', async () => {
      const cible = dernier?.imprimante, id = ouverture, options = choix();
      const valide = () => dialogue.open && autorise() && sessionAtelier.visible && cible && cible === dernier?.imprimante &&
        id === ouverture && !motifAxe(dernier, action, options);
      if (!valide() || sessionAtelier.operationEnCours) return;
      indiquerOperation(true);
      message.textContent = 'Vérification de la machine…';
      let r;
      try { r = await api('prive/atelier3d/commandes/' + action + '/preparer', { method: 'POST', corps: options }); }
      catch { r = null; }
      finally { indiquerOperation(false); }
      if (!valide()) return;
      const plan = r?.donnees;
      if (!r?.ok || plan?.imprimante !== cible || !/^[a-f0-9]{32}$/.test(plan.jeton ?? '')) {
        message.textContent = 'Préparation refusée. Actualisez l’état de la machine.';
        return;
      }
      const effet = texte + (action === 'deplacer' ? ' de ' + options.pas + ' mm' : '');
      message.textContent = '';
      ouvrirConfirmation({ action, imprimante: cible, jeton: plan.jeton, contexteActif: valide, retour: message },
        { question: effet + ' ?', cible: nomImprimante(cible), bouton: 'Confirmer',
          avertissement: action === 'liberer-moteurs' ? 'Les axes ne seront plus maintenus.' : 'Vérifiez que le plateau et les axes sont dégagés.' }, b);
    });
    return b;
  }
  const axe = (lettre, sens) => creerAxe('deplacer', lettre.toUpperCase() + (sens > 0 ? ' +' : ' −'), { axe: lettre, sens });
  const lectureIA = bouton('Lire les réglages IA');
  const reglagesIA = el('p', { role: 'status' });
  const raisons = el('p');
  const axes = el('section', { classe: 'atelier3d-carte' }, el('h3', { texte: 'Axes' }), el('label', {}, 'Pas ', pas),
    el('div', { classe: 'atelier3d-pave' }, axe('y', 1), axe('x', -1), axe('x', 1), axe('y', -1)),
    el('div', { classe: 'atelier3d-actions' }, axe('z', 1), axe('z', -1)), raisons,
    el('div', { classe: 'atelier3d-actions' }, ...['xy', 'z', 'xyz'].map(a => creerAxe('origine', 'Origine ' + a.toUpperCase(), { axe: a })),
      creerAxe('liberer-moteurs', 'Libérer les moteurs', {})), observation);
  const dialogue = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-appareil', 'aria-label': 'Appareil' },
    el('header', {}, retour, el('h2', { texte: 'Appareil' }), relire), identite,
    el('div', { classe: 'atelier3d-appareil-grille' },
      el('div', {}, mesures, ventilation, el('div', { classe: 'atelier3d-actions' }, ...raccourcis.map(([, b]) => b))),
      el('div', {}, axes, el('section', { classe: 'atelier3d-carte' }, el('h3', { texte: 'Calibrations et détection IA' }),
        lectureIA, reglagesIA, el('p', { texte: 'La calibration et la modification des réglages IA attendent la qualification de ce micrologiciel.' })))),
    el('div', { classe: 'atelier3d-actions' }, ...tache.map(([, b]) => b)), message);
  function afficher(etat) {
    if (dialogue.open && dernier?.imprimante !== etat?.imprimante) dialogue.close();
    dernier = etat;
    if (!dialogue.open) return;
    const m = etat?.machine ?? {}, age = m.statut?.age_s;
    identite.textContent = [nomImprimante(etat.imprimante), MACHINE[m.statut?.valeur] ?? 'État inconnu',
      Number.isFinite(age) ? 'Relevé il y a ' + age + ' s' : 'Âge inconnu',
      Number.isFinite(m.progression_pct?.valeur) && nombre(m.progression_pct.valeur, ' %')].filter(Boolean).join(' · ');
    mesures.replaceChildren(carteMachine(m, 'Températures', [], 'atelier3d-appareil-temperatures'));
    const ventilateurs = carteVentilation(m, null, 'atelier3d-appareil-ventilation');
    ventilation.replaceChildren(...[ventilateurs].filter(Boolean));
    const ia = etat.appareil?.ia;
    lectureIA.disabled = !etat.commandes_actives || !etat.appareil?.lecture_ia;
    if (ia) {
      const valeurs = [['Amas', ia.amas], ['Objets', ia.objets]].map(([titre, v]) =>
        titre + ' · ' + (v.active ? 'activé, sensibilité ' + ['faible', 'moyenne', 'forte'][v.sensibilite] : 'désactivé'));
      if (ia.amas.active && ia.amas.reaction) valeurs.push(ia.amas.reaction === 'pause' ? 'Mettre en pause' : 'Notifier');
      reglagesIA.textContent = valeurs.join(' · ');
    } else {
      reglagesIA.textContent = lectureIA.disabled ? 'Lecture indisponible sur cette machine ou dans cet état.' : 'Aucun réglage IA récent.';
    }
    const motifs = new Set();
    for (const { b, action, choix } of regles) {
      const motif = motifAxe(etat, action, choix());
      b.disabled = Boolean(motif);
      b.title = motif || b.textContent;
      if (motif) motifs.add(motif);
    }
    raisons.textContent = [...motifs].join(' ');
    observation.textContent = { repos_retabli: 'Machine de nouveau au repos. Le résultat de la commande précédente reste inconnu.',
      observe: 'Fin de la commande confirmée par la machine.', echec: 'Échec signalé par la machine.',
      incertain: 'Envoi incertain. Vérifiez la machine.', attente: 'En attente du rapport de la machine.' }[etat.appareil?.resultat] ?? '';
    for (const [action, b] of tache) b.hidden = !etat.commandes_actives || boutonsCommande[action].hidden;
    for (const [, b] of raccourcis) b.disabled = !etat.commandes_actives;
  }
  lectureIA.addEventListener('click', async () => {
    if (!autorise() || !dialogue.open || lectureIA.disabled) return;
    const id = ouverture, cible = dernier.imprimante;
    lectureIA.disabled = true;
    const r = await api('prive/atelier3d/appareil/lire-ia', { method: 'POST', corps: { imprimante: cible } });
    if (!dialogue.open || ouverture !== id || dernier?.imprimante !== cible) return;
    await charger();
    if (dialogue.open && ouverture === id && !dernier?.appareil?.ia)
      message.textContent = r.ok ? 'Consultation demandée. En attente des réglages de la machine.' : 'Lecture des réglages IA refusée.';
  });
  retour.addEventListener('click', () => dialogue.close());
  relire.addEventListener('click', async () => {
    if (!autorise() || !dialogue.open || relire.disabled) return;
    relire.disabled = true;
    try {
      if (dernier?.commandes_actives) {
        const cible = dernier.imprimante;
        const rep = await api('prive/atelier3d/appareil/actualiser', { method: 'POST', corps: { imprimante: cible } });
        if (dialogue.open && dernier?.imprimante === cible && !rep.ok) message.textContent = 'Sonde indisponible. Lecture des derniers relevés.';
      }
      if (dialogue.open) await charger();
    } finally { relire.disabled = false; }
  });
  pas.addEventListener('change', () => afficher(dernier));
  ouvrir.addEventListener('click', () => {
    if (!dernier?.imprimante || !autorise() || dialogue.open) return;
    ouvrir.focus(); dialogue.showModal(); afficher(dernier);
  });
  dialogue.addEventListener('close', () => { ouverture++; message.textContent = ''; if (ouvrir.isConnected) ouvrir.focus({ preventScroll: true }); });
  return { ouvrir, dialogue, afficher };
}
