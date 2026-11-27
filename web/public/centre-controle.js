// Centre de contrôle « Serveur » façon iPadOS : un panneau de tuiles de verre ouvert depuis la barre d'état
// (bouton) ou par un glissement vers le bas depuis le coin supérieur droit.
// Réservé à la session administrateur : tout passe par /admin/api/ (jamais par l'écoute publique) et les données ne quittent pas ce panneau.
// Seules des routes déjà existantes sont utilisées.
import { el, svg } from './dom.js';
import { api } from './connexion.js';
import { formaterHeure } from './region.js';

const INTERVALLE = 10_000;      // actualisation tant que le panneau est ouvert
const SEUIL_GLISSE = 60;        // distance (px) du glissement vers le bas depuis le coin
const COIN = { largeur: 0.35, hauteur: 64 };   // zone de départ : tiers droit de l'écran, bandeau du haut

const DESSINS = {
  reglage: ['M4 7h9', 'M17 7h3', 'M4 17h3', 'M11 17h9', 'M15 4v6', 'M9 14v6'],
  serveur: ['M4 5h16v6H4z', 'M4 13h16v6H4z', 'M8 8h.01', 'M8 16h.01'],
  vpn: ['M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z', 'M9 12l2 2 4-4'],
  prive: ['M5 11h14v9H5z', 'M8 11V8a4 4 0 0 1 8 0v3'],
  lune: ['M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z'],
  cloche: ['M10 5a2 2 0 1 1 4 0c2.4.8 4 3.1 4 6v3c0 1.3.7 2.4 2 3H4c1.3-.6 2-1.7 2-3v-3c0-2.9 1.6-5.2 4-6m-1 12v1a3 3 0 0 0 6 0v-1'],
};
const icone = (cle) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'cc-icone' }, DESSINS[cle].map((d) => svg('path', { d })));

// ---------- Mise en forme des données (fonctions pures, testées) ----------
// « Ne pas déranger » = le silence programmé des notifications (réglage alertesPortail.silence, le même que Réglages > Notifications).
// Retirée le 25/11/2026, remise le 26/11/2026 à la demande du propriétaire.
export function etatSilence(disposition) {
  const s = disposition?.reglages?.alertesPortail?.silence;
  if (!s || typeof s !== 'object') return null;
  const debut = s.debut ?? '22:00', fin = s.fin ?? '07:00';
  const maintenant = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Paris' }).format(new Date());
  const dans = debut < fin ? maintenant >= debut && maintenant < fin : maintenant >= debut || maintenant < fin;
  return { actif: s.actif === true, debut, fin, enCours: s.actif === true && dans };
}
const nombre = (v) => (Number.isFinite(v) ? v : null);
const mesure = (donnees, libelle) => nombre((donnees?.mesures ?? []).find((m) => m.libelle === libelle)?.valeur);

export function debitLisible(kos) {
  if (!Number.isFinite(kos)) return '—';
  return kos >= 1000 ? (kos / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Mo/s' : Math.round(kos).toLocaleString('fr-FR') + ' Ko/s';
}

// Processeur, mémoire (en %) et dernier débit connu du réseau. Une valeur absente reste nulle : la tuile affiche alors « — ».
export function resumeServeur(serveur, reseau) {
  const dernier = Array.isArray(reseau?.points) ? reseau.points.filter((p) => Array.isArray(p?.valeurs)).at(-1) : null;
  return {
    cpu: mesure(serveur, 'Processeur'), ram: mesure(serveur, 'RAM'),
    recu: nombre(dernier?.valeurs?.[0]), emis: nombre(dernier?.valeurs?.[1]),
    demo: Boolean(serveur?.demo),
  };
}

// VPN Gluetun : on n'affiche JAMAIS l'adresse IP, seulement l'état et le pays.
export function resumeVpn(service) {
  if (!service || !Array.isArray(service.valeurs)) return { etat: 'inconnu', lieu: '' };
  const valeur = (nom) => service.valeurs.find((v) => v.libelle === nom)?.valeur;
  const connecte = valeur('IP publique') && valeur('IP publique') !== '—';
  const pays = valeur('Pays');
  return { etat: connecte ? 'securise' : 'coupe', lieu: connecte && typeof pays === 'string' && pays !== '—' ? pays : '' };
}

// ---------- Panneau ----------
export function installerCentreControle({ lireDisposition, surDisposition, lirePrivees, basculerPrivees, ouvrirReglages, autorise,
  ouvrirNotifications = () => false, lireNonLues = () => 0 }) {
  let dialogue = null, minuterie = null, session = false, versionChargement = 0, nonLues = 0;
  const bouton = el('button', { id: 'bouton-centre-controle', type: 'button', hidden: true, 'aria-label': 'Centre de contrôle du serveur',
    'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
  svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, DESSINS.reglage.map((d) => svg('path', { d }))));
  document.getElementById('ecran').append(bouton);

  const fermer = () => { if (dialogue?.open) dialogue.close(); };
  const arreter = () => { clearInterval(minuterie); minuterie = null; versionChargement++; };

  function ouvrir() {
    if (dialogue || !session || !autorise()) return false;
    const etat = { serveur: undefined, vpn: undefined, maj: null, message: '' };
    const zone = el('div', { classe: 'cc-grille' });
    const entete = el('header', { classe: 'cc-entete' },
      el('div', {}, el('h1', { id: 'cc-titre', texte: 'Serveur' }), el('p', { classe: 'cc-maj', role: 'status' })),
      el('button', { type: 'button', classe: 'cc-fermer', 'aria-label': 'Fermer le Centre de contrôle', texte: '×', onclick: fermer }));
    dialogue = el('dialog', { id: 'centre-controle', 'aria-labelledby': 'cc-titre', closedby: 'any' }, el('div', { classe: 'cc-panneau' }, entete, zone,
      el('p', { classe: 'cc-message', role: 'status' })));
    const instance = dialogue;
    instance.addEventListener('close', () => {
      arreter(); bouton.setAttribute('aria-expanded', 'false');
      if (dialogue === instance) dialogue = null;
      instance.remove();
      bouton.focus({ preventScroll: true });
    }, { once: true });

    const message = (texte) => { instance.querySelector('.cc-message').textContent = texte; };
    // Les tuiles à bascule : même gabarit, état dans aria-pressed.
    const tuileBascule = ({ cle, titre, sousTitre, dessin, actif, action }) => {
      const b = el('button', { type: 'button', classe: 'cc-tuile cc-bascule', 'data-tuile': cle, 'aria-pressed': String(actif),
        onclick: async () => {
          if (b.disabled) return;
          b.disabled = true; message('');
          try { await action(); } catch { message('Action impossible pour le moment.'); }
          b.disabled = false;
          dessiner();
        } },
      el('span', { classe: 'cc-pastille' }, icone(dessin)),
      el('span', { classe: 'cc-textes' }, el('strong', { texte: titre }), el('small', { texte: sousTitre })));
      return b;
    };

    function dessiner() {
      if (!instance.isConnected) return;
      const s = resumeServeur(etat.serveur?.donnees, etat.serveur?.reseau);
      const pourcent = (v) => (v === null ? '—' : Math.round(v) + ' %');
      const mesureServeur = (libelle, valeur) => el('li', {}, el('small', { texte: libelle }), el('b', { texte: valeur }));
      const tuileServeur = el('section', { classe: 'cc-tuile cc-large', 'data-tuile': 'serveur', 'aria-label': 'Serveur' },
        el('span', { classe: 'cc-pastille' }, icone('serveur')),
        el('div', { classe: 'cc-corps' },
          el('strong', { texte: 'Serveur' }),
          etat.serveur === undefined ? el('small', { texte: 'Chargement…' })
            : etat.serveur === null ? el('small', { texte: 'Indisponible' })
              : el('ul', { classe: 'cc-mesures' }, mesureServeur('Processeur', pourcent(s.cpu)), mesureServeur('Mémoire', pourcent(s.ram)),
                mesureServeur('Réception', s.recu === null ? '—' : debitLisible(s.recu)))));
      const v = resumeVpn(etat.vpn);
      const tuileVpn = el('section', { classe: 'cc-tuile', 'data-tuile': 'vpn', 'data-etat': etat.vpn === undefined ? 'attente' : v.etat, 'aria-label': 'VPN' },
        el('span', { classe: 'cc-pastille' }, icone('vpn')),
        el('span', { classe: 'cc-textes' }, el('strong', { texte: 'VPN' }), el('small', {
          texte: etat.vpn === undefined ? 'Chargement…' : etat.vpn === null ? 'Indisponible'
            : v.etat === 'securise' ? 'Sécurisé' + (v.lieu ? ' · ' + v.lieu : '') : 'Coupé' })));
      const privees = lirePrivees();
      const tuilePrivees = tuileBascule({ cle: 'privees', titre: 'Pages privées', sousTitre: privees ? 'Affichées' : 'Masquées', dessin: 'prive', actif: privees,
        action: async () => { await basculerPrivees(!lirePrivees()); } });
      const tuileReglages = el('button', { type: 'button', classe: 'cc-tuile', 'data-tuile': 'reglages', onclick: () => { fermer(); ouvrirReglages(); } },
        el('span', { classe: 'cc-pastille' }, icone('reglage')),
        el('span', { classe: 'cc-textes' }, el('strong', { texte: 'Réglages' }), el('small', { texte: 'Ouvrir' })));
      // Notifications : même gabarit que Réglages, sur la même ligne (décision du propriétaire, 25 novembre 2026 ; la cloche de la
      // barre d'état est retirée). On ferme d'abord ce panneau : deux fenêtres modales ne s'empilent pas.
      const tuileNotifications = el('button', { type: 'button', classe: 'cc-tuile', 'data-tuile': 'notifications',
        onclick: () => { fermer(); ouvrirNotifications(); } },
        el('span', { classe: 'cc-pastille' }, icone('cloche'), nonLues ? el('span', { classe: 'cc-compte', 'aria-hidden': 'true', texte: nonLues > 99 ? '99+' : String(nonLues) }) : null),
        el('span', { classe: 'cc-textes' }, el('strong', { texte: 'Notifications' }),
          el('small', { texte: nonLues ? nonLues + ' non lue' + (nonLues > 1 ? 's' : '') : 'Aucune nouvelle' })));
      const silence = etatSilence(lireDisposition());
      const tuileSilence = silence ? tuileBascule({ cle: 'silence', titre: 'Ne pas déranger', dessin: 'lune', actif: silence.actif,
        sousTitre: silence.actif ? (silence.enCours ? 'Actif jusqu’à ' + silence.fin : 'Programmé ' + silence.debut + ' – ' + silence.fin) : 'Désactivé',
        action: basculerSilence }) : null;
      zone.replaceChildren(...[tuileServeur, tuileVpn, tuilePrivees, tuileReglages, tuileNotifications, tuileSilence].filter(Boolean));   // « Ne pas déranger » et « Conteneurs » retirés (demande du propriétaire, 25 novembre 2026)
      instance.querySelector('.cc-maj').textContent = etat.maj ? 'Mis à jour à ' + formaterHeure(etat.maj) + (s.demo ? ' · démonstration' : '') : '';
    }

    async function basculerSilence() {
      // Relecture de la disposition (révision à jour), puis écriture : le serveur valide tout.
      const lecture = await api('disposition');
      const reglage = lecture.donnees?.reglages?.alertesPortail?.silence;
      if (!lecture.ok || !reglage) throw new Error('lecture');
      const d = lecture.donnees;
      const ecriture = await api('disposition', { method: 'PUT', corps: { ...d,
        reglages: { ...d.reglages, alertesPortail: { ...d.reglages.alertesPortail, silence: { ...reglage, actif: !reglage.actif } } } } });
      if (!ecriture.ok) { message(ecriture.statut === 409 ? 'La disposition a changé. Réessayez.' : 'Impossible de modifier « Ne pas déranger ».'); return; }
      surDisposition(ecriture.donnees);
    }

    async function charger() {
      const version = ++versionChargement;
      const [serveur, reseau, vpn] = await Promise.all([
        api('prive/serveur/nexus'), api('prive/supervision/reseau?fenetre=24h'), api('prive/service/gluetun'),
      ]);
      if (version !== versionChargement || !instance.isConnected) return;   // une réponse tardive ne touche pas un panneau fermé
      etat.serveur = serveur.ok ? { donnees: serveur.donnees, reseau: reseau.ok ? reseau.donnees : null } : null;
      etat.vpn = vpn.ok ? vpn.donnees : null;
      etat.maj = new Date();
      // Pendant une bascule en cours, on ne redessine pas sous le doigt.
      if (!zone.querySelector('.cc-bascule:disabled')) dessiner();
    }

    instance.addEventListener('cc-redessiner', () => { if (!zone.querySelector('.cc-bascule:disabled')) dessiner(); });
    document.body.append(instance);
    bouton.setAttribute('aria-expanded', 'true');
    dessiner();
    instance.showModal();
    void charger();
    minuterie = setInterval(() => { if (!document.hidden) void charger(); }, INTERVALLE);
    return true;
  }

  // Glissement vers le bas depuis le coin supérieur droit (tactile), comme le Centre de contrôle d'iPadOS.
  const evenements = new AbortController();
  let depart = null;
  const ecran = document.getElementById('ecran');
  ecran.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    depart = session && e.touches.length === 1 && t.clientY < COIN.hauteur && t.clientX > innerWidth * (1 - COIN.largeur)
      ? { x: t.clientX, y: t.clientY } : null;
  }, { passive: true, signal: evenements.signal });
  ecran.addEventListener('touchend', (e) => {
    if (depart) {
      const t = e.changedTouches[0];
      if (t.clientY - depart.y > SEUIL_GLISSE && Math.abs(t.clientX - depart.x) < 80) ouvrir();
    }
    depart = null;
  }, { passive: true, signal: evenements.signal });
  ecran.addEventListener('touchcancel', () => { depart = null; }, { passive: true, signal: evenements.signal });
  bouton.addEventListener('click', () => { if (!ouvrir()) fermer(); });

  // Pastille du bouton de la barre d'état : le nombre de notifications non lues (comme l'ancienne cloche).
  function compte(n) {
    nonLues = session ? Math.max(0, Number(n) || 0) : 0;
    bouton.querySelector('.badge-notifications')?.remove();
    if (nonLues) bouton.append(el('span', { classe: 'badge-notifications', 'aria-hidden': 'true', texte: nonLues > 99 ? '99+' : String(nonLues) }));
    bouton.setAttribute('aria-label', 'Centre de contrôle du serveur' + (nonLues ? `, ${nonLues} notification${nonLues > 1 ? 's' : ''} non lue${nonLues > 1 ? 's' : ''}` : ''));
    if (dialogue?.open) dialogue.dispatchEvent(new Event('cc-redessiner'));
  }

  return {
    ouvrir, fermer, compte,
    actualiser(active) {
      session = active;
      bouton.hidden = !active;
      if (!active) { fermer(); depart = null; }
      compte(active ? lireNonLues() : 0);
    },
    supprimer() { fermer(); evenements.abort(); bouton.remove(); },
  };
}
