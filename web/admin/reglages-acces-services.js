import { el } from '/app/dom.js';
import { api, exigerMotDePasse, masquerSiConfirme } from '/app/connexion.js';
import { imageIconeApp } from '/app/icones-apps.js';
import { groupe, interrupteur, rangee } from './composants-ios.js';
import { aideAdresseService } from './aide-adresse-service.js';
import { ETATS_ACCES, pastilleEtat } from './reglages-commandes.js';

export function creerAccesServices({ ctx, racine, ligne, cacheServices }) {
  // Depuis le 26 novembre 2026 (revue de sécurité), le serveur refuse qu'une adresse change de serveur sans ressaisir les clés
  // du service dans la même demande : sinon l'ancienne clé partirait vers le nouveau serveur. La feuille de l'adresse propose donc
  // aussi ces clés, obligatoires seulement quand le serveur (schéma, hôte ou port) change.
  const origineDe = (v) => { try { return new URL(v).origin; } catch { return null; } };
  function modifierAcces(service, champ, actualiser, tous = []) {
    const titre = el('h1', { id: 'ios-acces-titre', texte: champ.libelle });
    const feuille = el('dialog', { classe: 'ios-feuille-actions ios-feuille-acces', 'aria-labelledby': titre.id });
    const erreur = el('p', { classe: 'ios-acces-erreur', role: 'alert' });
    const saisie = champ.choix
      ? el('select', { autofocus: true, required: true, 'aria-labelledby': titre.id },
        el('option', { value: '', texte: 'Choisir une valeur' }),
        champ.choix.map(([id, libelle]) => el('option', { value: id, texte: libelle })))
      : el('input', { type: champ.secret ? 'password' : champ.id === 'url' ? 'url' : 'text',
        autofocus: true, required: true, autocomplete: champ.secret ? 'new-password' : 'off',
        spellcheck: 'false', autocapitalize: 'off', maxlength: champ.longueurMax ?? (champ.id === 'url' ? 200 : undefined),
        ...(champ.id === 'certificat' ? { pattern: '(?:[A-Fa-f0-9]{64}|(?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2})', name: champ.id } : {}),
        'aria-labelledby': titre.id });
    if (!champ.secret) saisie.value = champ.valeur || '';
    const annuler = el('button', { type: 'button', texte: 'Annuler', onclick: () => feuille.close() });
    const enregistrer = el('button', { type: 'submit', texte: 'Enregistrer' });
    const effacer = el('button', { type: 'button', classe: 'rouge ios-acces-effacer', texte: 'Effacer',
      disabled: champ.etat !== 'coffre', // raison-78: acces-hors-coffre
      title: champ.etat !== 'coffre' ? 'Seules les valeurs du coffre peuvent être effacées ici.' : null,
      onclick: () => envoyer({ supprimer: [champ.id] }) });
    const cles = champ.id === 'url' ? tous.filter((c) => c.secret && !c.facultatif && c.etat !== 'absent').map((c) => ({ c,
      saisie: el('input', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', autocapitalize: 'off',
        'aria-label': c.libelle + ' (à ressaisir si le serveur change)', placeholder: c.libelle }) })) : [];
    const blocCles = cles.length ? el('div', { classe: 'ios-acces-cles' },
      el('p', { classe: 'ios-pied', texte: 'Si le serveur change, ressaisissez aussi :' }), ...cles.map(({ saisie: s }) => s)) : null;
    // Modifier ou effacer une clé demande le mot de passe administrateur (26/11/2026, sauf fenêtre de 15 min #869) ; jamais gardé.
    const mdpAdmin = champ.secret || cles.length ? el('input', { type: 'password', autocomplete: 'current-password', maxlength: 200,
      'aria-label': 'Mot de passe administrateur', placeholder: 'Mot de passe administrateur' }) : null;
    const aide = champ.aide ? el('p', { classe: 'ios-pied', id: titre.id + '-aide', texte: champ.aide }) : null;
    if (aide) saisie.setAttribute('aria-describedby', aide.id);
    void masquerSiConfirme(mdpAdmin);
    const commandes = el('fieldset', { classe: 'ios-acces-commandes' }, aide, champ.id === 'url' ? aideAdresseService({ variableOrigines: champ.variableOrigines, avecCles: cles.length > 0 }) : null, saisie, blocCles, mdpAdmin, erreur,
      el('div', { classe: 'ios-acces-boutons' }, annuler, enregistrer), effacer);
    feuille.append(titre, el('form', { onsubmit: (e) => {
      e.preventDefault();
      if (!saisie.value.trim()) return;
      const champs = { [champ.id]: saisie.value };
      if (cles.length && origineDe(saisie.value.trim()) !== origineDe(champ.valeur || '')) {
        const manque = cles.find(({ saisie: s }) => !s.value.trim());
        if (manque) { erreur.textContent = 'Le serveur change : ressaisissez « ' + manque.c.libelle + ' ».'; manque.saisie.focus(); return; }
        for (const { c, saisie: s } of cles) champs[c.id] = s.value;
      }
      void envoyer({ champs });
    } }, commandes));
    async function envoyer(corps) {
      if (commandes.disabled) return;
      commandes.disabled = true; // raison-78: acces-en-cours
      erreur.textContent = '';
      // La valeur saisie ne reste pas à l’écran pendant la requête, même si elle est refusée.
      saisie.value = '';
      for (const { saisie: s } of cles) s.value = '';
      if (mdpAdmin) { corps = { ...corps, motDePasse: mdpAdmin.value }; mdpAdmin.value = ''; }
      const rep = await api('prive/acces/' + service, { method: 'POST', corps }); if (!feuille.open) return;
      if (rep.ok && Array.isArray(rep.donnees?.champs)) {
        feuille.close();
        actualiser(rep.donnees.champs, champ.id);
        return;
      }
      // Le serveur dit pourquoi il refuse (format, serveur changé…) : on l'affiche au lieu d'un message vague (26/11/2026).
      const redemande = rep.donnees?.motDePasseRequis === true && exigerMotDePasse(mdpAdmin, mdpAdmin, false);
      erreur.textContent = redemande ? 'Les 15 minutes sont écoulées : ressaisissez la valeur et le mot de passe administrateur.' : rep.statut === 429 ? 'Trop de tentatives. Réessayez dans un quart d’heure.' : rep.donnees?.erreur || 'Impossible de modifier cet accès.';
      commandes.disabled = false; saisie.focus();
    }
    feuille.addEventListener('cancel', (e) => {
      e.stopPropagation();
      if (commandes.disabled) e.preventDefault();
    });
    feuille.addEventListener('close', () => {
      saisie.value = '';
      for (const { saisie: s } of cles) s.value = '';
      feuille.remove();
    }, { once: true });
    racine.append(feuille);
    feuille.showModal();
  }

  function accesDuService(service) {
    const zone = el('div');
    if (!service) return zone;
    const droits = el('div');
    // « Tester la connexion » (26/11/2026) : lit la route existante du service et dit tout de suite si l'accès marche,
    // sans aller vérifier sur l'accueil. Lancé aussi automatiquement après chaque enregistrement.
    const resultatTest = el('p', { classe: 'ios-pied', role: 'status' });
    async function tester() {
      resultatTest.textContent = 'Test en cours…';
      resultatTest.classList.remove('rouge');
      const rep = await api(service === 'enedis' ? 'prive/enedis' : 'prive/service/' + encodeURIComponent(service));
      if (!resultatTest.isConnected) return;
      const ok = rep.ok && rep.donnees && rep.donnees.demo !== true && !rep.donnees.alerte;
      resultatTest.textContent = ok ? 'Connexion réussie.' : rep.ok && rep.donnees?.demo ? 'Pas encore configuré (données de démonstration).'
        : rep.donnees?.erreur === 'consentement' ? 'Connexion à MyElectricalData réussie, mais Enedis refuse l’accès au compteur : consentement à donner sur le site MyElectricalData.'
        : rep.donnees?.erreur === 'connexion' ? 'Client ID ou Client Secret refusés par MyElectricalData.'
        : rep.ok && rep.donnees?.alerte === 'consentement' ? 'Accès refusé : consentement ou clé à renouveler.' : 'Service injoignable ou clé refusée.';
      resultatTest.classList.toggle('rouge', !ok);
    }
    // Informations non secrètes (adresse, hôte, identifiant…) masquées par défaut, révélées par un interrupteur
    // (demande du propriétaire, 26/11/2026). Les clés ne sont jamais envoyées au navigateur : rien à révéler ici.
    // « Afficher les informations » montre tout, clés comprises (choix du propriétaire, 26/11/2026 : « je suis déjà en admin ») ;
    // les clés du coffre sont demandées au serveur seulement à ce moment-là, puis oubliées quand on masque ou quitte l'onglet.
    let reveler = false, cles = {};
    const afficherChamps = (champs, focus) => {
      const appareilSuivi = champ => service === 'airvpn' && champ.id === 'appareil';
      const visibles = champs.filter(champ => !appareilSuivi(champ) &&
        (champ.secret ? champ.revelable !== false && champ.etat !== 'absent' : champ.valeur));
      const texte = (champ) => {
        if (appareilSuivi(champ)) return champ.valeur;
        if (champ.secret) return champ.etat !== 'absent' ? (reveler ? cles[champ.id] ?? '(fichier secret du serveur)' : '••••••••') : null;
        return champ.valeur ? (reveler ? champ.choix?.find(([id]) => id === champ.valeur)?.[1] ?? champ.valeur : '••••••••') : null;
      };
      const boutons = champs.map((champ) => ligne({
        titre: champ.libelle, valeur: appareilSuivi(champ) && champ.etat === 'absent' ? 'Par défaut' : ETATS_ACCES[champ.etat], sousTitre: texte(champ),
        chevron: true, onclick: () => modifierAcces(service, champ, afficherChamps, champs),
      }));
      const masquer = () => { reveler = false; cles = {}; if (zone.isConnected) afficherChamps(champs); };
      if (visibles.length) boutons.unshift(rangee({ titre: 'Afficher les informations',
        controle: interrupteur(reveler, async (v) => {
          if (!v) { masquer(); zone.querySelector('[role="switch"]')?.focus({ preventScroll: true }); return; }
          const rep = await api('prive/acces/' + service + '/reveler', { method: 'POST', corps: {} });
          cles = rep.ok && rep.donnees?.valeurs && typeof rep.donnees.valeurs === 'object' ? rep.donnees.valeurs : {};
          reveler = true; afficherChamps(champs); zone.querySelector('[role="switch"]')?.focus({ preventScroll: true });
          // Tout se masque de nouveau dès qu'on quitte l'onglet ou l'app (comme un écran verrouillé).
          document.addEventListener('visibilitychange', function remasquer() {
            if (!document.hidden) return;
            document.removeEventListener('visibilitychange', remasquer);
            if (reveler) masquer();
          });
        }) }));
      const test = champs.length && service !== 'airvpn' && service !== 'cloudflared'
        ? groupe(null, [ligne({ titre: 'Tester la connexion', onclick: () => void tester() })], resultatTest) : null;
      zone.replaceChildren(...(champs.length ? [groupe('Connexion au service', boutons, 'Adresse et clé d’accès servent aux chiffres du widget. Elles sont rangées dans le coffre du serveur ; modifier ou effacer une clé demande le mot de passe administrateur.'), ...(test ? [test] : [])] : []), droits);
      if (test && focus && !champs.find(c => c.id === focus)?.cablage) void tester();
      if (focus) boutons[champs.findIndex(({ id }) => id === focus) + (visibles.length ? 1 : 0)]?.focus({ preventScroll: true });
    };
    async function charger() {
      zone.replaceChildren(el('p', { classe: 'ios-pied', role: 'status', texte: 'Chargement des accès…' }));
      const rep = await api('prive/acces');
      if (!zone.isConnected) return;
      if (!rep.ok) {
        zone.replaceChildren(groupe(null, [ligne({ titre: 'Réessayer', onclick: charger })],
          el('p', { classe: 'ios-pied rouge', role: 'alert', texte: 'Impossible de lire les accès.' })));
        return;
      }
      const services = rep.donnees?.services ?? {};
      afficherChamps(Object.hasOwn(services, service) ? services[service] : []);
      if (service !== 'freebox') return;
      const repDroits = await api('prive/freebox/droits');
      if (!droits.isConnected || !repDroits.ok || !repDroits.donnees?.droits?.length) return;
      const noms = { calls: 'Journal des appels', settings: 'Réglages de la Freebox',
        home: 'Alarme et maison connectée', player: 'Gestion du Player' };
      droits.replaceChildren(groupe('Droits Freebox OS', repDroits.donnees.droits
        .filter((id) => Object.hasOwn(noms, id)).map((id) => ligne({ titre: noms[id], valeur: 'Droit à accorder' })),
      'Freebox OS → Paramètres → Gestion des accès → Applications'));
    }
    void charger();
    return zone;
  }

  const nomService = (id) => ({
    beszel: 'Beszel Hub', beszelagent: 'Beszel Agent', cloudflared: 'Tunnel Cloudflare', homeassistant: 'Home Assistant',
    crossseed: 'Cross-seed', plex: 'Plex', kavita: 'Kavita', qbittorrent: 'qBittorrent',
    freebox: 'Freebox', synology: 'Synology', appletv: 'Apple TV', playstation: 'PlayStation', xbox: 'Xbox',
    imprimante: 'Imprimante', netgear: 'Netgear', tautulli: 'Tautulli', gluetun: 'Gluetun',
    prowlarr: 'Prowlarr', sonarr: 'Sonarr', radarr: 'Radarr', seerr: 'Seerr', posterizarr: 'Posterizarr',
    filebrowser: 'File Browser', dockhand: 'Dockhand', nexus: 'Serveur',
  })[id] ?? id ?? '';

  function iconeService({ w, source, nom }) {
    const apps = ctx.modele().apps;
    const ressources = ctx.ressources().icones ?? [];
    const alias = { homeassistant: 'home-assistant', portail: 'portail', playstation: 'playstation', imprimante: 'hp' };
    const ids = [source, nom].filter(Boolean);
    const image = ids.map((id) => Object.hasOwn(apps, id) ? apps[id].icone : null).find(Boolean);
    const fichier = ids.map((id) => ressources.find((f) => f.slice(0, f.lastIndexOf('.')) === (alias[id] || id))).find(Boolean);
    const chemin = w.config.icone || image || (fichier ? '/assets/icons/' + fichier : null);
    return chemin ? imageIconeApp(chemin, { classe: 'ios-pict photo' }, { id: w.config.icone ? undefined : source || nom }) : null;
  }

  const lireDiagnostic = () => cacheServices.diagnostic ??= api('prive/diagnostic');
  function indicateur({ suivi, suiviDocker }) {
    const etat = suiviDocker && ctx.conteneursInfos().find(({ nom }) => nom === suiviDocker)?.etat;
    const pastille = pastilleEtat(etat || '', Boolean(suiviDocker));
    if (suiviDocker) pastille.dataset.suiviDocker = suiviDocker;
    if (suivi) pastille.dataset.suivi = suivi;
    return pastille;
  }

  function chargerEtatsConteneurs(pastilles) {
    const maj = (pastille, etat, docker) => {
      const nouvelle = pastilleEtat(etat, docker);
      pastille.dataset.etat = etat;
      pastille.textContent = nouvelle.textContent;
    };
    if (pastilles.some((p) => p.dataset.suiviDocker)) {
      cacheServices.etatsDocker ??= api('prive/conteneurs');
      cacheServices.etatsDocker.then((rep) => {
        if (!rep.ok) return;
        const etats = new Map(rep.donnees.elements.map(({ nom, etat }) => [nom, etat]));
        for (const p of pastilles.filter((p) => p.dataset.suiviDocker)) {
          const etat = etats.get(p.dataset.suiviDocker);
          if (etat) maj(p, etat, true);
          if (etat && rep.donnees.demo) p.textContent += ' · Démo';
        }
      });
    }
    if (pastilles.some((p) => p.dataset.suivi && !p.dataset.suiviDocker)) {
      lireDiagnostic().then((rep) => {
        for (const p of pastilles.filter((p) => p.dataset.suivi && !p.dataset.suiviDocker)) {
          const etat = rep.donnees?.sources?.[p.dataset.suivi];
          if (etat) maj(p, etat, false);
        }
      });
    }
  }

  return { accesDuService, nomService, iconeService, indicateur, chargerEtatsConteneurs };
}
