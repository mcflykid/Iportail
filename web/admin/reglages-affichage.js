import { PALIERS_ZOOM, appliquerZoomEcran, controleTailleTexte, memoriserAccessibilite, optionAccessibilite,
    raccourcisTouche, zoomEcran } from '/app/accessibilite.js';
import { coordonneesMeteo, sombreMaintenant } from '/app/heure-apparence.js';
import { el } from '/app/dom.js';
import { groupe, interrupteur } from './composants-ios.js';
import { apercuFond, curseur, choixVisuels } from './reglages-commandes.js';

export function creerReglagesAffichage({ ctx, racine, ligne, champLigne, pastilleAppareil, avecPastille, modifier, basculeAccessibilite, reglagesIcones,
    afficher }) {
  return {
    accessibilite() {
      const a = ctx.modele().reglages.accessibilite;
      // Vision (anciennement « Affichage et taille du texte ») : aperçu, taille et graisse du texte.
      const exemple = el('div', { classe: 'ios-apercu-texte' }, el('strong', { texte: 'Page d’accueil' }), el('p', { texte: 'Les titres et les libellés suivent la taille de texte choisie.' }));
      const maj = () => { exemple.style.setProperty('--texte-apercu', (a.tailleTexte ?? 100) / 100); exemple.classList.toggle('gras', a.gras); };
      maj();
      // Mouvement (anciennement « Animation ») : un aperçu montre l’effet du réglage.
      const point = el('span', { classe: 'ios-mouvement-pastille', 'aria-hidden': 'true' });
      const apercu = el('div', { classe: 'ios-mouvement-apercu' }, point,
        el('button', { type: 'button', texte: 'Jouer l’aperçu', onclick: () => {
          point.getAnimations().forEach((animation) => animation.cancel());
          if (optionAccessibilite(a, 'animations')) {
            point.animate([{ opacity: .15 }, { opacity: 1 }], { duration: 260 });
            return;
          }
          point.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(88px)' }, { transform: 'translateX(0)' }], { duration: 540 });
        } }));
      return [
        groupe('Vision', [exemple, controleTailleTexte(a.tailleTexte, (v) => { a.tailleTexte = v; maj(); modifier(); }),
          champLigne('Texte en gras', interrupteur(a.gras, (v) => { a.gras = v; maj(); modifier(); })),
          basculeAccessibilite('Réduire la transparence', a, 'transparenceReduite'),
          basculeAccessibilite('Contraste renforcé', a, 'contraste'),
          basculeAccessibilite('Repères I et O sur les interrupteurs', a, 'etiquettesIO')],
          'Repères : un I sur un interrupteur allumé, un O sur un interrupteur éteint.'),
        // Zoom de l’écran : réglage local à cet appareil (stocké dans le navigateur, jamais dans la disposition).
        groupe('Zoom de l’écran', PALIERS_ZOOM.map(([id, nom]) => ligne({ titre: nom, coche: zoomEcran() === id,
          onclick: () => { memoriserAccessibilite('zoomEcran', id); appliquerZoomEcran(); afficher(); } })),
        'Agrandit ou réduit tout le portail, sur cet appareil seulement.'),
        groupe('Mouvement', [apercu, basculeAccessibilite('Réduire les animations', a, 'animations')],
          'Réduit les transitions et le mouvement des icônes.'),
        // Raccourcis à une touche (WCAG 2.1.4) : réglage de cet appareil, clé commune avec l'app Notifications.
        avecPastille(groupe('Clavier', [champLigne('Raccourcis à une touche', interrupteur(raccourcisTouche(), (v) => {
          memoriserAccessibilite('raccourcisTouche', v); afficher();
        }))], 'N : notifications. C : Centre de contrôle. V : verrouiller.'),
        pastilleAppareil()),
      ];
    },
    apparence() {
      const r = ctx.modele().reglages;
      const apercu = (classe) => apercuFond(r, classe, el('span', { classe: 'ios-heure-apercu', texte: '09:41' }));
      const horaire = r.apparenceAuto ??= { mode: 'systeme', debut: '20:00', fin: '07:00' };
      const automatique = r.apparence === 'automatique';
      const choisir = (mode, focus) => {
        r.apparence = mode;
        modifier();
        afficher();
        racine.querySelector(focus)?.focus({ preventScroll: true });
      };
      const auto = interrupteur(automatique, (v) => {
        const sombre = sombreMaintenant(r.apparence, horaire, coordonneesMeteo(ctx.modele()), matchMedia('(prefers-color-scheme: dark)').matches);
        choisir(v ? 'automatique' : sombre ? 'sombre' : 'clair', '[aria-label="Automatique"]');
      });
      auto.setAttribute('aria-label', 'Automatique');
      // En mode automatique, les radios restent disponibles pour forcer l’une des deux apparences.
      const choix = choixVisuels('Choisir une apparence',
        [['clair', 'Claire', apercu('ios-mode-clair')], ['sombre', 'Sombre', apercu('ios-mode-sombre')]],
        r.apparence, (v) => choisir(v, '.ios-choix-apparence input:checked'), true);
      // Programme de l’apparence automatique (anciennement une sous-page) : en retrait sous « Automatique », comme Réglages Système.
      const programme = [['systeme', 'Système'], ['soleil', 'Sombre jusqu’au lever du soleil'], ['horaires', 'Programme personnalisé']]
        .map(([v, nom]) => ligne({ titre: nom, coche: horaire.mode === v, classe: 'retrait', destination: 'programme-' + v, onclick: () => {
          horaire.mode = v; modifier(); afficher();
          racine.querySelector(`[data-destination="programme-${v}"]`)?.focus({ preventScroll: true });
        } }));
      const heure = (cle, label) => {
        const input = el('input', { type: 'time', value: horaire[cle], required: true, 'aria-label': label });
        input.addEventListener('change', () => {
          const autre = cle === 'debut' ? 'fin' : 'debut';
          if (!input.value || input.value === horaire[autre]) {
            input.setCustomValidity('Choisissez une heure différente de l’autre horaire.');
            input.reportValidity();
            input.value = horaire[cle];
            input.setCustomValidity('');
            return;
          }
          horaire[cle] = input.value; modifier();
        });
        const ligneHeure = champLigne(label, input);
        ligneHeure.classList.add('retrait');
        return ligneHeure;
      };
      // Verre (anciennement une sous-page) : aperçu et curseur sur place.
      const verre = apercuFond(r, 'ios-verre-apercu', el('span', { texte: 'Serveur' }));
      const montrerVerre = (v) => verre.style.setProperty('--verre-apercu', v / 100);
      montrerVerre(r.intensiteVerre ?? 15);
      return [
        groupe('Apparence', [choix, champLigne('Automatique', auto),
          ...(automatique ? [...programme, ...(horaire.mode === 'horaires' ? [heure('debut', 'Sombre à'), heure('fin', 'Claire à')] : [])] : [])],
        'Le mode Automatique peut suivre l’appareil, le lever et le coucher du soleil ou vos horaires.',
        { nomChoix: 'Programme de l’apparence automatique' }),   // les options du programme forment leur propre radiogroup (#563)
        groupe('Verre', [verre, curseur('Intensité du verre', 0, 100, r.intensiteVerre ?? 15, ['◇', '◆'], (v) => {
          r.intensiteVerre = v; montrerVerre(v); modifier();
        })]),
        // Style des icônes : déplacé depuis Écran d’accueil, comme dans Réglages Système (décision du propriétaire).
        reglagesIcones(r),
      ];
    },
  };
}
