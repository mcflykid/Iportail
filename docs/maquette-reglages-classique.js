// Régénérer avec : node outils/generer-maquette-reglages.mjs > docs/maquette-reglages-classique.js
(() => {
  const cleRecherche = (texte) => String(texte).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr');

  function correspondRecherche(recherche, ...textes) {
    const mots = cleRecherche(recherche).match(/[\p{L}\p{N}]+/gu) ?? [];
    const contenu = cleRecherche(textes.join(' '));
    return mots.every((mot) => contenu.includes(mot));
  }

  function correspondApp(nom, recherche, lettre) {
    const nomNormalise = cleRecherche(nom).trim();
    const initiale = /^\d/.test(nomNormalise) ? '#' : nomNormalise.charAt(0).toUpperCase();
    return (!lettre || initiale === lettre) && correspondRecherche(recherche, nom);
  }

  function monterMaquette(page) {
    const parId = (id) => page.getElementById(id);
    const panneaux = [...page.querySelectorAll('article[data-panneau]')];
    const rubriques = [...page.querySelectorAll('[data-rubrique]')];
    let origineFiche;
    function afficher(id, focus) {
      const cible = parId(id);
      for (const panneau of panneaux) panneau.hidden = panneau !== cible;
      for (const rubrique of rubriques) {
        const active = rubrique.dataset.vers === cible.dataset.panneau;
        rubrique.classList.toggle('choisie', active);
        if (active) rubrique.setAttribute('aria-current', 'page');
        else rubrique.removeAttribute('aria-current');
      }
      (focus ?? cible.querySelector('h2')).focus();
    }

    for (const bouton of page.querySelectorAll('[data-vers]')) {
      bouton.addEventListener('click', () => {
        const cible = parId(bouton.dataset.vers);
        const retour = cible.querySelector('[data-retour]');
        if (retour) {
          const panneau = bouton.closest('article');
          origineFiche = { bouton, id: panneau.id };
          retour.setAttribute('aria-label', 'Retour à ' + panneau.querySelector('h2').textContent);
        }
        afficher(cible.id);
      });
    }
    for (const retour of page.querySelectorAll('[data-retour]')) {
      retour.addEventListener('click', () => {
        afficher(origineFiche?.id ?? retour.dataset.retour, origineFiche?.bouton);
      });
    }

    const rechercheRubriques = parId('recherche-rubriques');
    rechercheRubriques.addEventListener('input', () => {
      const texte = cleRecherche(rechercheRubriques.value).trim();
      for (const rubrique of rubriques) {
        rubrique.hidden = !cleRecherche(rubrique.textContent).includes(texte);
      }
    });

    const recherche = parId('recherche-apps');
    const lettres = [...page.querySelectorAll('[data-lettre]')];
    const apps = [...page.querySelectorAll('[data-app]')];
    const raccourcis = [...page.querySelectorAll('[data-raccourci]')];
    const groupeRaccourcis = parId('groupe-raccourcis');
    let lettre = '';
    function filtrerApps() {
      let trouve = false;
      for (const app of apps) {
        const visible = correspondApp(app.dataset.app, recherche.value, lettre);
        app.closest('[data-ligne-app]').hidden = !visible;
        trouve ||= visible;
      }
      let raccourciTrouve = false;
      for (const raccourci of raccourcis) {
        const fiche = parId(raccourci.dataset.vers);
        const emplacement = fiche.querySelector('[data-emplacement]')?.textContent;
        const visible = correspondRecherche(recherche.value, raccourci.textContent, emplacement);
        raccourci.hidden = !visible;
        raccourciTrouve ||= visible;
      }
      groupeRaccourcis.hidden = !raccourciTrouve;
      parId('resultats-apps').textContent = trouve || raccourciTrouve ? '' : 'Aucune app ne correspond à la recherche.';
    }
    recherche.addEventListener('input', filtrerApps);
    for (const bouton of lettres) {
      bouton.addEventListener('click', () => {
        lettre = bouton.dataset.lettre;
        for (const choix of lettres) choix.setAttribute('aria-pressed', String(choix === bouton));
        filtrerApps();
      });
    }

    for (const bouton of page.querySelectorAll('[data-confirmer]')) {
      bouton.addEventListener('click', () => {
        const feuille = parId(bouton.dataset.confirmer);
        feuille.returnValue = '';
        bouton.focus();
        feuille.showModal();
      });
    }
    for (const feuille of page.querySelectorAll('dialog[data-resultat]')) {
      feuille.addEventListener('close', () => {
        parId(feuille.dataset.resultat).textContent = feuille.returnValue === 'confirmer' ? 'Action confirmée dans la maquette.' : '';
      });
    }

    const theme = parId('theme');
    theme.addEventListener('click', () => {
      theme.setAttribute('aria-pressed', String(page.body.classList.toggle('sombre')));
    });
  }

  monterMaquette(document);
})();
