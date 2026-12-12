import { SOURCE_ENERGIE_MAISON } from '/app/maison-energie.js';
import { libelleTaille, trierTailles } from '/app/formats-widgets.js';
import { moduleDisponible, widgetsDeGalerie, variantesDeclarees } from '/app/modules-apps.js';
import { construireAvecSourcesReelles, surveillerSource } from '/app/rafraichissement.js';
import { lireCsrf } from '/app/connexion.js';
import { fabriquerWidget } from '/app/widgets.js';
import { titreWidget, NOMS_SERVEURS, VARIANTES_WIDGETS, VILLES_DEFAUT, widgetPropose } from '/app/widgets-variantes.js';
import { FORMATS_SERVICES, formatsAppareil } from '/app/services-modele.js';
import { couleurDuGroupe, descriptionWidget, iconeGalerie, nomGroupe } from './galerie-widgets.js';
import { identifiantUnique as idUnique } from './apps-modele.js';
import { creerGroupeMinuteurs, el, svg } from '/app/dom.js';
import { pageReelle } from '/app/affichage.js';
import { ICONES_APPS, ICONES_SYSTEME, imageIconeApp } from '/app/icones-apps.js';
import { TAILLES_AUTORISEES, NOMS_TYPES, TAILLES, estInfoServeur, ETATS_SOURCE_GALERIE, slug,
    serviceDuConteneur, taillesConteneur, APPAREILS_RICHES, listeTailles } from './editeur-formats.js';

export function creerGalerie({ F, cfg, panneau, feuille, pageEstPrivee, widgetExigePrive, dejaPlace, placer, commencerGlisser, ouvrir, bouton,
    etat }) {
  // ---------- Ajouter : la galerie de widgets avec recherche, comme celle d'iPadOS ----------
  // Plus d'onglet « Apps » ni de barre de catégories (Tout, Serveur, Médias…) depuis le 25 novembre 2026, à la demande du
  // propriétaire : une app s'ajoute depuis la bibliothèque d'apps (glisser sur une page), comme sur iPadOS.
  let rechercheAjout = '', groupeAjout = '', arreterEnergie;
  // Chaque service, appareil ou conteneur a sa propre entrée dans la galerie (demande du propriétaire, 25 novembre 2026 : « tout séparer »).
  const iconeGroupe = (groupe, id) => iconeGalerie(groupe, id, slug(groupe), { fichiers: etat.ressources.icones, systeme: ICONES_SYSTEME, apps: ICONES_APPS });
  const configParDefaut = (t) => t === 'meteo' ? { ville: 'Paris', lat: 48.8566, lon: 2.3522 }
    : t === 'prive-conteneur' ? { conteneur: etat.conteneursConnus[0] || 'portail' }
    : t.startsWith('prive-stats-') ? { fenetre: '24h' } : {};
  const configurationVariante = (type, variante) => ({
    ...configParDefaut(type), variante,
    ...(type === 'horloge' && variante === 'mondiale' ? { fuseaux: [...VILLES_DEFAUT] } : {}),
    ...(type === 'disques' ? { source: variante } : {}),
  });
  function panneauAjouter() {
    if (arreterEnergie) {
      panneau.removeEventListener('close', arreterEnergie);
      arreterEnergie();
    }
    let consommationDisponible = false;
    const propose = (type) => type !== 'prive-consommation' || consommationDisponible;
    let arreterApercuActif = () => {};
    // Chaque galerie reçoit un numéro ; nettoyer ou rouvrir en invalide les précédents. Un défilement animé encore en cours
    // dans une galerie quittée ne doit plus toucher à l'aperçu de la suivante (#685).
    let generationGalerie = 0;
    const nettoyerGalerie = () => {
      generationGalerie++;
      panneau.removeEventListener('close', nettoyerGalerie);
      arreterApercuActif();
      arreterApercuActif = () => {};
      if (etat.nettoyerApercuGalerie === nettoyerGalerie) etat.nettoyerApercuGalerie = () => {};
    };
    const q = () => rechercheAjout.trim().toLowerCase();
    const filtre = (nom) => !q() || String(nom).toLowerCase().includes(q());
    const info = el('p', { classe: 'ajout-info', role: 'status' });
    const retour = (t) => { info.textContent = t; };
    const zone = el('div', { classe: 'ajout-zone', id: 'ajout-zone', role: 'region' });

    // Tous les widgets sont proposés, même depuis une page publique : un widget privé (serveur, conteneur, maison…) est alors posé sur la
    // première page privée qui existe (demande du propriétaire, 25 novembre 2026 : « le maximum de widgets possible »).
    const ajouterWidget = (k, w1, h1, cible) => {
      const courante = cible?.page ?? Math.min(pageReelle(), F().pages.length - 1);
      let page = cible?.page, pos = cible;
      if (widgetExigePrive(F().widgets[k]) && !pageEstPrivee(courante)) {
        page = F().pages.findIndex((p) => p.prive === true);
        pos = undefined;
        if (page < 0) {
          info.classList.add('avertissement');
          retour('Ce widget est privé : créez d’abord une page privée (Modifier les pages).');
          return false;
        }
      }
      const ajoute = placer('widget', k, w1, h1, page, pos);
      info.classList.toggle('avertissement', !ajoute);
      retour(ajoute ? (page !== undefined && page !== courante ? `Ajouté à la page privée ${page + 1}.` : 'Ajouté à la page.') : 'Ce widget ne tient pas sur la page choisie.');
      return ajoute;
    };

    const nomAppareil = (id) => (APPAREILS_RICHES.find(([sid]) => sid === id) ?? [])[1] ?? null;
    // Le groupe « Serveur » est réparti par appareil (demande du propriétaire, 26/11/2026) : chaque appareil a son entrée.
    const APPAREIL_DU_TYPE = {
      'prive-stats-cpu': 'Serveur', 'prive-stats-memoire': 'Serveur', 'prive-stats-reseau': 'Serveur', 'prive-stats-disques': 'Serveur',
      'prive-stats-temperatures': 'Serveur', 'prive-stats-temperature-cpu': 'Serveur', 'prive-conteneurs-sante': 'Conteneurs',
      'prive-stats-freebox': 'Freebox',
    };
    const groupeWidget = (type, nom, config = {}) => Object.hasOwn(APPAREIL_DU_TYPE, type) ? APPAREIL_DU_TYPE[type]
      : type === 'prive-machines' ? (NOMS_SERVEURS[config.machine] ?? 'Machines')
      : Object.hasOwn(FORMATS_SERVICES, config.service) ? nomGroupe(config.service)
      : type === 'prive-appareil' ? (NOMS_SERVEURS[config.appareil] ?? nomAppareil(config.appareil) ?? 'Appareils')
      : type === 'horloge' ? 'Horloge' : type === 'meteo' ? 'Météo' : type === 'sorties' ? 'Calendrier' : type === 'disques' ? 'Disques'
      : type === 'media-livres' ? 'Kavita' : ['lecture', 'media-recents', 'media-classement', 'media-historique', 'prive-lectures'].includes(type) ? 'Plex'
      : type === 'prive-conteneur' && config.conteneur ? nomGroupe(config.service || config.conteneur)
      : ['prive-lumieres', 'prive-consommation', 'prive-activite', 'prive-camera'].includes(type) ? 'Maison' : type === 'prive-conteneurs' ? 'Conteneurs'
      : estInfoServeur(type) ? 'Serveur' : nom || 'Autres';
    // Détail d'une « app » : un aperçu par (widget, taille), comme la galerie d'iPadOS. On balaie les tailles d'un widget (points sous l'aperçu),
    // puis on passe au widget suivant. Titre, description, tailles, puis « Ajouter le widget » de la couleur de l'app.
    // `hote` : conteneur de la colonne de droite en grand écran (sans bouton retour ni titre d'app, la liste de gauche les remplace).
    function galerie(groupe, liste, hote = zone) {
      nettoyerGalerie();
      etat.nettoyerApercuGalerie = nettoyerGalerie;
      panneau.addEventListener('close', nettoyerGalerie, { once: true });
      const generation = generationGalerie, vivante = () => generation === generationGalerie;
      const lateral = hote !== zone;
      const vues = liste.flatMap((e, i) => trierTailles(e.tailles).map((t) => ({ e, i, t })));
      let index = vues.findIndex(({ t }) => t === liste[0].tailles[0]);
      const piste = el('div', { classe: 'galerie-piste', tabindex: '0', role: 'group', 'aria-roledescription': 'carrousel', 'aria-label': 'Widgets ' + groupe });
      const slides = vues.map(({ e }, k) => {
        const apercu = el('div', { classe: 'galerie-widget-apercu', 'aria-hidden': 'true', inert: true });
        const indisponible = el('p', { classe: 'galerie-etat-source', role: 'status', hidden: true });
        const slide = el('div', { classe: 'galerie-slide', role: 'group', 'aria-roledescription': 'aperçu',
          'aria-label': `${e.nom} · ${libelleTaille(...vues[k].t)} · ${k + 1} sur ${vues.length}`, 'aria-hidden': String(k !== index) },
        el('h3', { classe: 'galerie-nom', texte: e.nom }),
        el('p', { classe: 'galerie-description', texte: e.config?.appareil === 'enedis' ? (VARIANTES_WIDGETS['prive-appareil'][e.config.variante]?.description ?? 'Votre consommation électrique (compteur Linky) : hier, le mois, en kWh et en euros.') : descriptionWidget(e.type) }),
        el('div', { classe: 'galerie-scene' }, apercu), indisponible,
        // Le cadenas posé sur ces widgets en modification n'est pas évident : la galerie dit la règle en toutes lettres (#876).
        widgetExigePrive(e) ? el('p', { classe: 'galerie-prive', texte: 'Visible seulement une fois connecté' }) : null);
        piste.append(slide);
        return { slide, apercu, indisponible };
      });
      const points = el('div', { classe: 'galerie-points', role: 'group', 'aria-label': 'Aperçus de ce widget' }), legende = el('p', { classe: 'muet galerie-legende', role: 'status' });
      let apercuActif;
      function rendreApercu(k) {
        if (!vivante()) return;
        const { e, t: [w, h] } = vues[k], cadre = slides[k].apercu;
        if (apercuActif?.k === k) return;
        arreterApercuActif();
        const controle = new AbortController();
        apercuActif = { k, minuteurs: creerGroupeMinuteurs() };
        arreterApercuActif = () => {
          if (apercuActif?.k !== k) return;
          controle.abort();
          apercuActif.minuteurs.arreter();
          cadre.replaceChildren();
          apercuActif = undefined;
        };
        cadre.style.setProperty('--largeur-apercu', (84 * w - 12) + 'px');
        cadre.style.setProperty('--hauteur-apercu', (84 * h - 12) + 'px');
        const grande = matchMedia('(min-width: 761px)').matches;   // grande feuille : aperçus plus grands
        cadre.style.setProperty('--zoom-apercu', String(grande ? (h >= 6 ? 0.72 : h >= 4 ? 0.9 : w === 2 ? 1.15 : 0.95) : w === 2 ? 0.9 : h >= 4 ? 0.60 : 0.66));
        const actif = apercuActif, { indisponible } = slides[k];
        const sources = new Map();
        // Sans aucune source disponible, l’aperçu nomme la cause la plus utile à l’administrateur (#685).
        const signaler = (chemin, etat) => {
          if (apercuActif !== actif) return;
          sources.set(chemin, etat);
          const etats = new Set(sources.values());
          const sansSource = !etats.has('disponible');
          cadre.classList.toggle('galerie-source-absente', sansSource);
          indisponible.hidden = !sansSource;
          if (sansSource) indisponible.textContent = ETATS_SOURCE_GALERIE[['privee', 'non_configuree', 'panne'].find((e) => etats.has(e))];
        };
        cadre.classList.remove('galerie-source-absente');
        indisponible.hidden = true;
        const csrf = lireCsrf();
        const format = { w, h, signal: controle.signal, pagePrivee: pageEstPrivee(pageReelle()) || widgetExigePrive(e),
          sourcesPrivees: Boolean(csrf) && csrf !== 'essai' };
        const contenu = actif.minuteurs.construire(() => construireAvecSourcesReelles(
          () => fabriquerWidget({ type: e.type, label: e.nom, config: e.config }, format), signaler));
        cadre.replaceChildren(...(contenu ? [contenu] : []));
      }
      let prochain = null;
      const aller = (k) => {
        k = Math.max(0, Math.min(vues.length - 1, k));
        if (k === (prochain ?? index)) return;
        prochain = k;
        piste.scrollTo({ left: slides[k].slide.offsetLeft - slides[0].slide.offsetLeft,
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      };
      const voisins = (delta) => aller((prochain ?? index) + delta);
      const fleches = vues.length > 1 ? [-1, 1].map((delta) => {
        const changer = () => {
          if (liste.length === 1) { voisins(delta); return; }
          const suivant = liste[vues[prochain ?? index].i + delta];
          if (suivant) aller(vues.findIndex(({ e, t }) => e === suivant && t === suivant.tailles[0]));
        };
        const f = bouton('', changer, delta < 0 ? 'galerie-fleche-g' : 'galerie-fleche-d');
        f.append(svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: delta < 0 ? 'm14 7-5 5 5 5' : 'm10 7 5 5-5 5' })));
        f.setAttribute('aria-label', (liste.length > 1 ? 'Widget' : 'Aperçu') + (delta < 0 ? ' précédent' : ' suivant'));
        return f;
      }) : [];
      const ajouter = bouton('Ajouter le widget', () => { const { e, t } = vues[index]; e.action(...t); }, 'principal');
      ajouter.classList.add('galerie-deposer');
      let groupePoints;
      function majVue() {
        if (!vivante()) return;
        const { e, i, t } = vues[index];
        ajouter.style.setProperty('--couleur-ajout', couleurDuGroupe(e.groupe));
        rendreApercu(index);
        slides.forEach(({ slide }, k) => slide.setAttribute('aria-hidden', String(k !== index)));
        legende.textContent = `${e.nom} · ${libelleTaille(...t)} · ${t[0]} × ${t[1]} cases`;
        if (groupePoints !== i) {
          groupePoints = i;
          const tailles = vues.flatMap(({ i: j, t }, k) => j === i ? [{ t, k }] : []);
          points.replaceChildren(...(tailles.length < 2 ? [] : tailles.map(({ t, k }) =>
            el('button', { type: 'button', 'data-rang': k, 'aria-label': 'Taille ' + libelleTaille(...t), onclick: () => aller(k) }))));
        }
        for (const point of points.children) point.setAttribute('aria-current', String(Number(point.dataset.rang) === index));
        const active = document.activeElement;
        const tailleSeule = liste.length === 1;
        fleches.forEach((f, rang) => {
          f.disabled = tailleSeule ? index === (rang ? vues.length - 1 : 0) : i === (rang ? liste.length - 1 : 0);
        });
        if (fleches.includes(active) && active.disabled) fleches.find((f) => !f.disabled)?.focus();
      }
      let attente = 0;
      piste.addEventListener('scroll', () => {
        cancelAnimationFrame(attente);
        attente = requestAnimationFrame(() => {
          const n = Math.round(piste.scrollLeft / Math.max(1, piste.clientWidth));
          if (n === prochain) prochain = null;
          if (n !== index && n >= 0 && n < vues.length) { index = n; majVue(); }
        });
      });
      piste.addEventListener('keydown', (ev) => {
        if (ev.target !== piste || !['ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
        ev.preventDefault(); voisins(ev.key === 'ArrowLeft' ? -1 : 1);
      });
      let glissement;
      piste.addEventListener('pointerdown', (ev) => {
        prochain = null;
        if (ev.pointerType !== 'mouse' || !ev.isPrimary || ev.button !== 0) return;
        glissement = { id: ev.pointerId, x: ev.clientX };
        piste.setPointerCapture(ev.pointerId);
      });
      piste.addEventListener('pointerup', (ev) => {
        if (glissement?.id !== ev.pointerId) return;
        const delta = ev.clientX - glissement.x;
        glissement = null;
        if (Math.abs(delta) >= 24) voisins(delta < 0 ? 1 : -1);
      });
      piste.addEventListener('lostpointercapture', () => { glissement = null; });
      majVue();
      ajouter.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 || !ev.isPrimary) return;
        const { e } = vues[index], [w, h] = vues[index].t;
        commencerGlisser(slides[index].apercu, {
          kind: 'galerie', type: 'widget', id: idUnique('apercu-depot', F().widgets), w, h, prive: widgetExigePrive(e),
          soulever: () => feuille.fermer(true),
          deposer: (cible) => e.action(w, h, cible),
        }, ev);
      });
      const retourBtn = Object.assign(bouton('‹', () => {
        dessiner();
        // Le focus revient sur la ligne du groupe qu'on vient de quitter, pas sur la première de la liste.
        const lignes = [...zone.querySelectorAll('.galerie-ligne')];
        (lignes.find((l) => l.getAttribute('aria-label')?.startsWith(groupe + ' : ')) ?? zone.querySelector('button'))?.focus();
      }, 'ajout-retour'), { title: 'Retour aux widgets', ariaLabel: 'Retour aux widgets' });
      hote.replaceChildren(...(lateral ? [] : [retourBtn]),
        el('div', { classe: 'galerie-carrousel' }, piste, ...fleches), points, legende,
        ajouter);
      piste.scrollLeft = index * piste.clientWidth;
      if (!lateral) piste.focus({ preventScroll: true });
    }
    const widgetsOnglet = () => {
      // Les widgets déjà configurés restent plaçables sous leur propre ID; Conteneurs et Machines se clonent depuis leur type ci-dessous.
      const libres = Object.entries(F().widgets).filter(([k, w]) => !['prive-conteneurs', 'prive-machines'].includes(w.type) && listeTailles(w).length
        && !dejaPlace('widget', k) && filtre(w.label));
      // Le type générique « Conteneur » n'est plus proposé : chaque conteneur a déjà son entrée (ci-dessous), et ce modèle sans nom
      // tombait dans la première app de la liste (une variante « Conteneur » en trop dans Agregarr, signalé le 25 novembre 2026).
      // « Activité des appareils » (Maison, variante 4) n'est pas proposée (décision propriétaire, 26/11/2026).
      const types = Object.keys(TAILLES).filter((t) => !['prive-appareil', 'prive-catalogue', 'prive-conteneur', 'prive-activite'].includes(t) && (t !== 'musique' || moduleDisponible(t)));
      // Horloge numérique retirée de la galerie : elle faisait double emploi avec l'horloge par défaut (26/11/2026).
      const VARIANTES_MASQUEES = new Set(['horloge:analogique', 'horloge:analogique-sombre', 'horloge:numerique', 'horloge:ville', 'disques:synology']);
      // Home Assistant n'a plus de widget (demande du propriétaire, 25 novembre 2026) ; son conteneur reste dans le widget Conteneurs.
      const sansWidget = etat.conteneursConnus.filter((n) => !/^home-?assistant\d*$/i.test(n) && filtre(n));
      // Toutes les possibilités, rangées par « app » (service) comme dans la galerie de widgets d'iPadOS : liste d'apps, puis carrousel de ses widgets.
      const entrees = [];
      // Un widget retiré de l'accueil reste proposé sous son nom : le modèle générique de même réglage ferait une « variante »
      // identique (Disques, signalé le 8 décembre 2026). Le premier venu, celui de l'utilisateur, l'emporte.
      const vus = new Set();
      const ajoutE = (groupe, nom, type, tailles, action, config = configParDefaut(type)) => {
        nom = titreWidget({ type, label: nom, config }).texte;
        const formats = tailles.filter(([w]) => w <= cfg().cols);
        if (!propose(type) || !formats.length || !(filtre(nom) || filtre(groupe))) return;
        // « app » ne change pas l'aperçu ; pour Disques, seule la baie compte (la variante la répète).
        const { app, ...reglages } = type === 'disques' ? { source: config.variante ?? config.source ?? 'nexus' } : config;
        const cle = JSON.stringify([type, Object.entries(reglages).sort()]);
        if (!vus.has(cle)) { vus.add(cle); entrees.push({ groupe, nom, type, tailles: formats, action, config }); }
      };
      for (const [k, w] of libres) ajoutE(groupeWidget(w.type, w.label, w.config), w.label, w.type, listeTailles(w), (w1, h1, cible) => { const ok = ajouterWidget(k, w1, h1, cible); if (ok && !cible) panneauAjouter(); return ok; }, w.config);
      const modules = new Map(widgetsDeGalerie().map(m => [m.id, m]));
      for (const t of new Set([...types, ...modules.keys()])) {
        const declare = modules.get(t);
        const variantes = declare ? variantesDeclarees(t).map(v => ({ nom: v.nom, tailles: v.tailles,
          config: v.id ? { variante: v.id } : {} })) : VARIANTES_WIDGETS[t] ? Object.entries(VARIANTES_WIDGETS[t]).filter(([v]) => !VARIANTES_MASQUEES.has(t + ':' + v)).map(([v, modele]) =>
          { return { ...modele, config: configurationVariante(t, v) }; })
          : [];
        if (t === 'actualites') variantes.unshift({ nom: NOMS_TYPES.actualites, tailles: TAILLES_AUTORISEES.actualites, config: {} });
        if (t === 'horloge') variantes.unshift({ nom: NOMS_TYPES.horloge, tailles: TAILLES_AUTORISEES.horloge, config: { style: 'analogique' } });
        if (!variantes.length) variantes.push({ nom: NOMS_TYPES[t], tailles: TAILLES_AUTORISEES[t], config: configParDefaut(t) });
        for (const { nom: n, tailles, config } of variantes) {
          ajoutE(declare?.nom ?? groupeWidget(t, NOMS_TYPES[t], config), n, t, tailles, (w, h, cible) => {
            const k = idUnique(slug(n), F().widgets);
            F().widgets[k] = { type: t, label: n, config: structuredClone(config) };
            const ok = ajouterWidget(k, w, h, cible);
            if (!ok) delete F().widgets[k];
            return ok;
          }, config);
        }
      }
      // Appareils déjà reliés au portail (box, NAS, imprimante, consoles, Apple TV) : un widget riche (valeurs, état), jamais de nom de conteneur à saisir.
      for (const [sid, nom] of APPAREILS_RICHES) {
        // L’électricité n’a que des variantes. La Freebox et le Synology gardent aussi leur carte standard.
        const variantes = Object.entries(VARIANTES_WIDGETS['prive-appareil'] ?? {}).filter(([, v]) => v.appareil === sid);
        const modeles = variantes.map(([v, m]) => ({ nomW: m.nom, tailles: m.tailles, config: { appareil: sid, variante: v } }));
        if (!variantes.length || sid !== 'enedis') modeles.push({ nomW: nom, tailles: formatsAppareil(sid), config: { appareil: sid } });
        for (const { nomW, tailles, config } of modeles) {
          const varianteAppareil = config.variante && sid !== 'enedis';
          ajoutE(NOMS_SERVEURS[sid] ?? nom, nomW, 'prive-appareil', tailles, (w, h, cible) => {
            const k = idUnique('app-' + sid, F().widgets);
            F().widgets[k] = { type: 'prive-appareil', label: sid === 'enedis' ? nom : nomW, config: structuredClone(config) };
            const ok = ajouterWidget(k, w, h, cible);
            if (!ok) delete F().widgets[k]; else if (!cible && !varianteAppareil) panneauAjouter();
            return ok;
          }, config);
        }
      }
      for (const n of sansWidget) {
        const service = serviceDuConteneur(n);
        const config = { conteneur: n, ...(service ? { service } : {}) };
        const nomConteneur = nomGroupe(service || n);
        ajoutE(nomConteneur, nomConteneur, 'prive-conteneur', taillesConteneur(service, n), (w, h, cible) => {
          const k = idUnique('ctr-' + slug(n), F().widgets);
          F().widgets[k] = { type: 'prive-conteneur', label: nomConteneur, config };
          const ok = ajouterWidget(k, w, h, cible);
          if (!ok) delete F().widgets[k]; else if (!cible) panneauAjouter();
          return ok;
        }, config);
      }
      const parGroupe = new Map();
      for (const e of entrees) { if (!parGroupe.has(e.groupe)) parGroupe.set(e.groupe, []); parGroupe.get(e.groupe).push(e); }
      const groupes = [...parGroupe].sort(([a], [b]) => a.localeCompare(b, 'fr'));
      if (!q()) {
        const suggestions = entrees.filter((e) => ['meteo', 'horloge', 'actualites'].includes(e.type) && !e.config.variante);
        if (suggestions.length) groupes.unshift(['Suggestions', suggestions]);
      }
      // Grande feuille : liste d'apps à gauche, détail du widget à droite (comme la galerie d'iPadOS sur grand écran).
      const lateral = matchMedia('(min-width: 761px)').matches && groupes.length > 0;
      const detail = el('div', { classe: 'galerie-detail' });
      if (lateral && !groupes.some(([g]) => g === groupeAjout)) groupeAjout = groupes[0][0];
      const lignes = groupes.map(([groupe, liste]) => {
        const service = liste.find(({ config }) => config.service)?.config.service;
        const id = service ?? slug(groupe);
        const ligne = el('button', { type: 'button', classe: 'galerie-ligne', 'aria-label': `${groupe} : ${liste.length} ${liste.length > 1 ? 'widgets' : 'widget'}`,
          'aria-current': lateral ? String(groupe === groupeAjout) : null,
          onclick: () => {
            if (!lateral) { galerie(groupe, liste); return; }
            groupeAjout = groupe;
            ligne.parentElement.querySelectorAll('.galerie-ligne').forEach((n) => n.setAttribute('aria-current', String(n === ligne)));
            galerie(groupe, liste, detail);
          } },
          imageIconeApp(iconeGroupe(groupe, id), { classe: 'galerie-icone' }, { id }),
          el('span', { classe: 'galerie-texte' }, el('b', { texte: groupe }), el('small', { texte: liste.length + (liste.length > 1 ? ' widgets' : ' widget') })),
          el('span', { classe: 'galerie-fleche', 'aria-hidden': 'true', texte: '›' }));
        return ligne;
      });
      if (!lignes.length) return [el('p', { classe: 'muet', texte: q() ? 'Aucun widget ne correspond.' : 'Rien à ajouter pour le moment.' })];
      const colonne = el('div', { classe: 'galerie-liste', role: 'list' }, lignes);
      if (!lateral) return [colonne];
      colonne.classList.add('galerie-liste-laterale');
      const choisi = groupes.find(([g]) => g === groupeAjout);
      galerie(choisi[0], choisi[1], detail);
      return [el('div', { classe: 'galerie-large' }, colonne, detail)];
    };
    const dessiner = () => {
      nettoyerGalerie();
      zone.setAttribute('aria-label', 'Widgets');
      zone.replaceChildren(...widgetsOnglet().filter(Boolean));
    };
    const recherche = el('input', { type: 'search', classe: 'ajout-recherche', placeholder: 'Rechercher', 'aria-label': 'Rechercher', value: rechercheAjout });
    recherche.addEventListener('input', () => { rechercheAjout = recherche.value; dessiner(); });
    // La feuille s'ouvre avant le dessin : l'ouverture invalide les galeries déjà construites (numéro de génération),
    // et celle de la première app, dessinée trop tôt, perdait son aperçu et le suivi de ses tailles (#876).
    etat.feuilleGrande = true;
    ouvrir('Ajouter', recherche, info, zone);
    dessiner();
    arreterEnergie = surveillerSource(zone, SOURCE_ENERGIE_MAISON, async (lire) => {
      const disponible = widgetPropose('prive-consommation', await lire().catch(() => null));
      if (!zone.isConnected || consommationDisponible === disponible) return;
      consommationDisponible = disponible;
      dessiner();
    }, { global: true });
    panneau.addEventListener('close', arreterEnergie, { once: true });
  }

  return { panneauAjouter };
}
