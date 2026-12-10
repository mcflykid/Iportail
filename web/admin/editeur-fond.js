import { FONDS_LIVRES, FOND_ARDOISE, estFondPrive, fondLivre } from '/app/fonds-livres.js';
import { el } from '/app/dom.js';
import { $, peindreApercuFond, peintureFond, pageReelle } from '/app/affichage.js';
import { api } from '/app/connexion.js';
import { clone } from './editeur-formats.js';

function decomposerCouleur(hex) {
  const [r, g, b] = hex.slice(1).match(/../g).map((v) => parseInt(v, 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min, l = (max + min) / 2;
  if (!delta) return [0, 0, Math.round(l * 100)];
  const angle = max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return [Math.round((angle * 60 + 360) % 360), Math.round(delta / (1 - Math.abs(2 * l - 1)) * 100), Math.round(l * 100)];
}

function composerCouleur(h, s, l) {
  const saturation = s / 100, luminosite = l / 100;
  const a = saturation * Math.min(luminosite, 1 - luminosite);
  return '#' + [0, 8, 4].map((n) => {
    const k = (n + h / 30) % 12;
    const composante = luminosite - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(255 * composante).toString(16).padStart(2, '0');
  }).join('');
}

export function creerEditeurFond({ F, dialogueFond, redessiner, etat }) {
  // ---------- Fond d’écran ----------
  // Bulle d'information du premier passage, comme sur iPadOS (« Ajouter des widgets en modes portrait et paysage »).
  // Elle n'apparaît qu'une fois : le navigateur retient qu'elle a été lue (clé locale, sans effet si le stockage est bloqué).
  const CLE_BULLE_FOND = 'portail.bulle-fond-vue';
  function bulleModesDuFond(dialogue, contenu, retourFocus) {
    try { if (localStorage.getItem(CLE_BULLE_FOND)) return; } catch { /* stockage bloqué : la bulle s'affiche à chaque fois */ }
    const fermer = () => {
      try { localStorage.setItem(CLE_BULLE_FOND, '1'); } catch { /* stockage bloqué : tant pis, la bulle reviendra */ }
      bulle.remove(); contenu.inert = false; retourFocus.focus({ preventScroll: true });
    };
    const ok = el('button', { type: 'button', classe: 'fond-pilule fond-bulle-ok', texte: 'Continuer', onclick: fermer });
    const bulle = el('div', { classe: 'fond-bulle', role: 'alertdialog', 'aria-labelledby': 'fond-bulle-titre', 'aria-describedby': 'fond-bulle-texte' },
      el('h3', { id: 'fond-bulle-titre', texte: 'Ajouter des widgets en modes portrait et paysage' }),
      el('p', { id: 'fond-bulle-texte', texte: 'Le même fond d’écran sert en portrait et en paysage : l’image est recadrée selon l’écran. Les widgets se réorganisent aussi selon la largeur de l’écran.' }),
      ok);
    bulle.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fermer(); } });
    contenu.inert = true;
    dialogue.append(bulle);
    ok.focus({ preventScroll: true });
  }

  function panneauFond() {
    if (dialogueFond.isConnected || etat.terminaisonEnCours || etat.deconnexionEnCours || !F().pages.length) return;
    const r = F().reglages;
    const initial = r.fond;
    // Galerie : le catalogue livré, plus le fond actuel s'il n'en fait pas partie (image importée ou ancienne disposition).
    const actuel = initial.mode === 'image' && (initial.chemin || initial.repli) && !fondLivre(initial.chemin || initial.repli) && !estFondPrive(initial.chemin || initial.repli)
      ? { id: 'actuel', nom: 'Fond actuel', chemin: initial.chemin || initial.repli, repli: initial.repli || initial.chemin,
        miniature: initial.chemin || initial.repli, x: initial.x ?? 50, y: initial.y ?? 50 } : null;
    const livres = actuel ? [actuel, ...FONDS_LIVRES] : FONDS_LIVRES;
    const typeInitial = initial.mode === 'image' ? 'paire' : initial.mode;   // plus de photo envoyée : seules les images du portail sont proposées
    let type = typeInitial, flou = initial.flou, luminosite = r.luminosite;
    const defaut = fondLivre(FOND_ARDOISE);
    const paire = type === 'paire' ? { ...initial } : { chemin: defaut.chemin, repli: defaut.repli, x: defaut.x, y: defaut.y };
    let couleur = initial.couleur || '#38617b', baseDegrade = couleur;
    let couleurFin = initial.couleurFin || '#152735';
    let enCours = false;
    let teinte = decomposerCouleur(couleur)[0];
    let degradeInitialise = initial.mode === 'degrade';
    const page = F().pages[pageReelle()];
    const apercu = etat.miniature(page && !page.prive ? page : F().pages.find((p) => !p.prive) || F().pages[0], initial);
    apercu.classList.add('fond-apercu');
    const couche = apercu.querySelector('.mini-fond');
    const zone = el('div', { classe: 'fond-scene' }, apercu);
    const zoneOptions = el('div', { classe: 'fond-options' });
    const retour = el('p', { classe: 'fond-retour', role: 'status' });
    const annuler = el('button', { type: 'button', classe: 'fond-pilule', autofocus: true, texte: 'Annuler',
      onclick: () => dialogueFond.close() });
    const ok = el('button', { type: 'button', classe: 'fond-pilule fond-ok', texte: 'OK', onclick: confirmer });
    const types = [
      ['paire', 'Paire', 'fond'], ['couleur', 'Couleur', 'couleur'], ['degrade', 'Dégradé', 'degrade'],
    ];
    const radios = types.map(([id, texte, dessin]) => {
      const input = el('input', { type: 'radio', name: 'choix-fond', value: id, checked: id === type });
      input.addEventListener('change', () => {
        type = id;
        if (type === 'degrade' && !degradeInitialise) {
          degradeInitialise = true;
          baseDegrade = couleur;
          const [h, s, l] = decomposerCouleur(couleur);
          couleurFin = composerCouleur(h, s, Math.max(4, l - 24));
        }
        retour.textContent = '';
        options();
        actualiser(true);
      });
      return el('label', { classe: 'fond-choix' }, input, el('span', { classe: 'fond-rond' }, etat.icone(dessin)), el('span', { texte }));
    });
    const bascule = el('button', { type: 'button', classe: 'fond-choix fond-interrupteur', role: 'switch', 'aria-checked': !!flou,
      onclick: () => { flou = flou ? 0 : initial.flou || 100; actualiser(); } },
    el('span', { classe: 'fond-rond' }, etat.icone('flou')), el('span', { texte: 'Flou' }));
    const rang = el('div', { classe: 'fond-commandes' },
      el('div', { classe: 'fond-choix-groupe', role: 'radiogroup', 'aria-label': 'Type de fond d’écran' }, radios), bascule);
    const luminositeImage = curseur('Luminosité du fond', .3, 1.3, .02, luminosite, (v) => { luminosite = v; actualiser(); });
    const panneau = el('div', { classe: 'fond-composition' }, zone,
      el('div', { classe: 'fond-pied' }, retour, rang, zoneOptions, luminositeImage));
    dialogueFond.replaceChildren(el('header', { classe: 'fond-en-tete' },
      annuler, el('h2', { id: 'titre-dialogue-fond', texte: 'Modifier le fond d’écran' }), ok), panneau);

    function cadrer() {
      const ecran = $('ecran');
      const largeur = ecran.clientWidth, hauteur = ecran.clientHeight;
      apercu.style.setProperty('--largeur-mini', largeur + 'px');
      apercu.style.setProperty('--hauteur-mini', hauteur + 'px');
      apercu.style.setProperty('--ratio-mini', `${largeur} / ${hauteur}`);
      const ratio = largeur / hauteur;
      apercu.style.width = Math.min(zone.clientWidth, zone.clientHeight * ratio, largeur * .78) + 'px';
    }

    function choix() {
      if (type === 'couleur') return { mode: 'couleur', couleur, flou };
      if (type === 'degrade') return { mode: 'degrade', couleur: baseDegrade, couleurFin, flou };
      const image = paire;
      return { mode: 'image', chemin: image.chemin || '',
        repli: image.repli || (fondLivre(image.chemin)?.repli ?? image.chemin) || '',
        x: image.x, y: image.y, flou };
    }

    let animation;
    function actualiser(fondu = false) {
      const sombre = document.body.classList.contains('sombre');
      peindreApercuFond(couche, choix(), { sombre, luminosite });
      bascule.setAttribute('aria-checked', String(!!flou));
      ok.disabled = enCours;
      if (fondu && !matchMedia('(prefers-reduced-motion: reduce)').matches && !document.body.classList.contains('reduire-animations')) {
        animation?.cancel();
        animation = couche.animate([{ opacity: .35 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
      }
    }

    function curseur(nom, min, max, step, valeur, modifier) {
      const input = el('input', { type: 'range', min, max, step, value: valeur });
      input.addEventListener('input', () => modifier(input.valueAsNumber));
      return el('label', { classe: 'fond-curseur' }, el('span', { texte: nom }), input);
    }

    function echantillon(nom, fond, actif, action) {
      const bouton = el('button', { type: 'button', classe: 'fond-echantillon', 'aria-label': nom, 'aria-pressed': actif, onclick: action });
      bouton.style.backgroundImage = peintureFond(fond);
      return bouton;
    }

    function actualiserEchantillons(liste, actif) {
      [...liste.children].forEach((bouton, i) => bouton.setAttribute('aria-pressed', String(i === actif)));
    }

    // Images du portail : seules les images fournies sont proposées. Les miniatures sont légères et chargées à la demande :
    // l'image pleine taille n'est demandée que pour l'aperçu du fond choisi.
    const correspond = (fond) => (paire.chemin || paire.repli) === fond.chemin;
    function optionsImages() {
      const galerie = el('div', { classe: 'fond-galerie fond-galerie-images', role: 'group', 'aria-label': 'Fonds d’écran proposés' });
      livres.forEach((fond, i) => {
        const bouton = el('button', { type: 'button', classe: 'fond-vignette', 'aria-pressed': String(correspond(fond)), onclick: () => {
          if (!correspond(fond)) Object.assign(paire, { chemin: fond.chemin, repli: fond.repli, x: fond.x, y: fond.y });
          [...galerie.children].forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
          retour.textContent = '';
          actualiser(true);
        } },
        el('span', { classe: 'fond-vignette-image', 'aria-hidden': 'true' },
          el('img', { src: fond.miniature, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' })),
        el('span', { classe: 'fond-vignette-nom', texte: fond.nom }));
        galerie.append(bouton);
      });
      zoneOptions.append(galerie);
    }

    function optionsCouleur() {
      const palette = ['#38617b', '#526f56', '#825466', '#9a7150', '#5a5180', '#34343a'];
      const liste = el('div', { classe: 'fond-galerie' });
      const [h, s, l] = decomposerCouleur(couleur);
      const valeurs = [teinte || h, s, l];
      const curseurs = el('div', { classe: 'fond-curseurs' }, ['Teinte', 'Saturation', 'Luminosité de la couleur'].map((nom, i) =>
        curseur(nom, 0, i === 0 ? 360 : 100, 1, valeurs[i], (v) => {
          valeurs[i] = v;
          teinte = valeurs[0];
          couleur = composerCouleur(...valeurs);
          actualiserEchantillons(liste, palette.indexOf(couleur));
          actualiser();
        })));
      palette.forEach((hex, i) => liste.append(echantillon(['Bleu', 'Vert', 'Rose', 'Ocre', 'Violet', 'Gris'][i],
        { mode: 'couleur', couleur: hex }, couleur === hex, () => {
          couleur = hex;
          valeurs.splice(0, 3, ...decomposerCouleur(hex));
          teinte = valeurs[0];
          curseurs.querySelectorAll('input').forEach((n, k) => { n.value = valeurs[k]; });
          actualiserEchantillons(liste, i);
          actualiser(true);
        })));
      zoneOptions.append(liste, curseurs);
    }

    function optionsDegrade() {
      const liste = el('div', { classe: 'fond-galerie' });
      const second = el('input', { type: 'color', value: couleurFin, 'aria-label': 'Deuxième couleur' });
      const premier = el('input', { type: 'color', value: baseDegrade, 'aria-label': 'Première couleur' });
      function variantes() {
        const [h, s, l] = decomposerCouleur(baseDegrade);
        const couleurs = [[0, 0, 26], [0, 8, -24], [30, 12, 4], [90, 4, 0], [180, -6, -4], [285, 8, 9]]
          .map(([a, b, c]) => composerCouleur((h + a) % 360, Math.max(0, Math.min(100, s + b)), Math.max(4, Math.min(96, l + c))));
        liste.replaceChildren(...couleurs.map((hex, i) => echantillon(`Dégradé ${i + 1}`,
          { mode: 'degrade', couleur: baseDegrade, couleurFin: hex }, hex === couleurFin, () => {
            second.value = couleurFin = hex;
            actualiserEchantillons(liste, i);
            actualiser(true);
          })));
      }
      premier.addEventListener('input', () => { baseDegrade = premier.value; variantes(); actualiser(); });
      second.addEventListener('input', () => { couleurFin = second.value; actualiserEchantillons(liste, -1); actualiser(); });
      variantes();
      zoneOptions.append(liste, el('div', { classe: 'fond-couleurs' },
        el('label', {}, 'Première couleur', premier), el('label', {}, 'Deuxième couleur', second)));
    }

    function options() {
      zoneOptions.replaceChildren();
      if (type === 'couleur') optionsCouleur();
      else if (type === 'degrade') optionsDegrade();
      else optionsImages();
    }

    async function confirmer() {
      if (ok.disabled) return;
      enCours = true;
      annuler.disabled = ok.disabled = true;
      zoneOptions.inert = rang.inert = luminositeImage.inert = true;
      retour.textContent = 'Enregistrement…';
      try {
        const reglages = { fond: choix(), luminosite };
        const rep = await api('disposition', { method: 'PUT', corps: { ...etat.enregistree, reglages: { ...etat.enregistree.reglages, ...reglages } } });
        if (!rep.ok) throw new Error(rep.donnees?.erreur || 'Enregistrement impossible. Réessayez.');
        const disposition = rep.donnees;
        if (etat.quitte) return;
        etat.enregistree = clone(disposition);
        F().rev = etat.enregistree.rev;
        const { fond, flouFond } = disposition.reglages;
        Object.assign(F().reglages, { fond, flouFond, luminosite: disposition.reglages.luminosite });
        redessiner();
        dialogueFond.close();
      } catch (e) {
        retour.textContent = e.message || 'Enregistrement impossible. Réessayez.';
      } finally {
        enCours = false;
        annuler.disabled = zoneOptions.inert = rang.inert = luminositeImage.inert = false;
        if (dialogueFond.open) actualiser();
      }
    }

    dialogueFond.oncancel = (e) => {
      if (enCours) e.preventDefault();
    };
    const taille = new ResizeObserver(cadrer);
    const theme = new MutationObserver(() => actualiser());
    dialogueFond.addEventListener('close', () => {
      taille.disconnect();
      theme.disconnect();
      animation?.cancel();
      dialogueFond.remove();
      if (etat.fenetre.estOuverte()) etat.fenetre.rafraichir();
      etat.personnaliser.focus({ preventScroll: true });
    }, { once: true });
    document.body.append(dialogueFond);
    options();
    actualiser();
    dialogueFond.showModal();
    cadrer();
    bulleModesDuFond(dialogueFond, panneau, annuler);
    taille.observe(zone);
    theme.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  return { panneauFond };
}
