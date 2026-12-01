// Centre de contrôle façon iPadOS : une grille de tuiles de verre de plusieurs tailles, ouverte depuis la barre d'état
// (bouton) ou par un glissement vers le bas depuis le coin supérieur droit. Plein écran sur iPad, panneau sur bureau
// (maquette validée par le propriétaire le 1er décembre 2026, docs/superpowers/specs/2026-12-01-centre-controle-design.md).
// Réservé à la session administrateur : tout passe par /admin/api/ (jamais par l'écoute publique) et les données ne quittent pas ce panneau.
// Seules des routes déjà existantes sont utilisées ; aucune adresse IP n'est rendue.
import { el, svg } from './dom.js';
import { api } from './connexion.js';
import { formaterHeure } from './region.js';

const INTERVALLE = 10_000;      // actualisation tant que le panneau est ouvert
const SEUIL_GLISSE = 60;        // distance (px) du glissement vers le bas depuis le coin
const COIN = { largeur: 0.35, hauteur: 64 };   // zone de départ : tiers droit de l'écran, bandeau du haut

const DESSINS = {
  reglage: ['M4 7h9', 'M17 7h3', 'M4 17h3', 'M11 17h9', 'M15 4v6', 'M9 14v6'],
  vpn: ['M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z', 'M9 12l2 2 4-4'],
  box: ['M3 9h18v9H3z', 'M7 13.5h.01', 'M11 13.5h6', 'M8 9 6.5 5', 'M16 9l1.5-4'],
  wifi: ['M2.5 9a14 14 0 0 1 19 0', 'M5.5 12.5a9.5 9.5 0 0 1 13 0', 'M8.7 15.8a4.8 4.8 0 0 1 6.6 0', 'M12 19.3h.01'],
  internet: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M3 12h18', 'M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z'],
  theme: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 3v18'],
  lune: ['M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z'],
  cloche: ['M10 5a2 2 0 1 1 4 0c2.4.8 4 3.1 4 6v3c0 1.3.7 2.4 2 3H4c1.3-.6 2-1.7 2-3v-3c0-2.9 1.6-5.2 4-6m-1 12v1a3 3 0 0 0 6 0v-1'],
  fermer: ['M6 6l12 12', 'M18 6 6 18'],
};
// Moitié pleine du pictogramme Thème : l'état se lit aussi sans couleur.
const PLEINS = { theme: 'M12 3a9 9 0 0 0 0 18z' };
const icone = (cle) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'cc-icone' },
  [...DESSINS[cle].map((d) => svg('path', { d })), ...(PLEINS[cle] ? [svg('path', { d: PLEINS[cle], class: 'cc-plein' })] : [])]);

// ---------- Mise en forme des données (fonctions pures, testées) ----------
// « Ne pas déranger » = le silence programmé des notifications (réglage alertesPortail.silence, le même que Réglages > Notifications).
export function etatSilence(disposition) {
  const s = disposition?.reglages?.alertesPortail?.silence;
  if (!s || typeof s !== 'object') return null;
  const debut = s.debut ?? '22:00', fin = s.fin ?? '07:00';
  const maintenant = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Paris' }).format(new Date());
  const dans = debut < fin ? maintenant >= debut && maintenant < fin : maintenant >= debut || maintenant < fin;
  return { actif: s.actif === true, debut, fin, enCours: s.actif === true && dans };
}
const nombre = (v) => (Number.isFinite(v) ? v : null);

export function debitOctets(o) {
  if (!Number.isFinite(o) || o < 0) return '—';
  const f = (v, u) => v.toLocaleString('fr-FR', { maximumFractionDigits: v < 10 ? 1 : 0 }) + ' ' + u;
  return o >= 1e6 ? f(o / 1e6, 'Mo/s') : o >= 1e3 ? f(o / 1e3, 'Ko/s') : f(o, 'o/s');
}

// VPN Gluetun : on n'affiche JAMAIS l'adresse IP, seulement l'état et le pays.
export function resumeVpn(service) {
  if (!service || !Array.isArray(service.valeurs)) return { etat: 'inconnu', lieu: '' };
  const valeur = (nom) => service.valeurs.find((v) => v.libelle === nom)?.valeur;
  const connecte = valeur('IP publique') && valeur('IP publique') !== '—';
  const pays = valeur('Pays');
  return { etat: connecte ? 'securise' : 'coupe', lieu: connecte && typeof pays === 'string' && pays !== '—' ? pays : '' };
}

// Carte « serveur/freebox » : état de la connexion, appareils associés au Wi-Fi (toutes bornes) et débit descendant (o/s).
const ETATS_FREEBOX = { 'En ligne': 'en-ligne', 'Hors ligne': 'hors-ligne', Connexion: 'connexion', 'Déconnexion': 'hors-ligne' };
export function resumeFreebox(carte) {
  const libelle = typeof carte?.etatConnexion === 'string' && Object.hasOwn(ETATS_FREEBOX, carte.etatConnexion) ? carte.etatConnexion : '';
  const bornes = Array.isArray(carte?.complements?.bornes) ? carte.complements.bornes : [];
  const totaux = bornes.map((b) => b?.total).filter((t) => Number.isSafeInteger(t) && t >= 0);
  const debit = nombre((Array.isArray(carte?.mesures) ? carte.mesures : []).find((m) => m?.libelle === 'Débit ↓')?.valeur);
  return { etat: libelle ? ETATS_FREEBOX[libelle] : 'inconnu', libelle, appareilsWifi: totaux.length ? totaux.reduce((a, b) => a + b, 0) : null,
    debit: debit !== null && debit >= 0 ? debit : null };
}

// Ordre fixe de la grille (maquette validée). Une tuile dont le module est désactivé disparaît ; les autres se resserrent.
// La tuile Notifications reste jusqu'à l'arrivée des gestes (PR suivante) : c'est encore le seul accès au centre de notifications.
export function tuilesActives(moduleDisponible) {
  const ronds = [moduleDisponible('airvpn') && 'vpn', ...(moduleDisponible('freebox') ? ['freebox', 'wifi', 'internet'] : [])].filter(Boolean);
  return [
    ronds.length ? { cle: 'reseau', taille: '2x2', ronds } : null,
    { cle: 'theme', taille: '1x1' }, { cle: 'silence', taille: '2x1' }, { cle: 'reglages', taille: '1x1' },
    { cle: 'notifications', taille: '2x1' },
  ].filter(Boolean);
}

// Thème : bascule entre clair et sombre. « Automatique » passe à l'inverse de ce qui est affiché maintenant.
export function basculeTheme(apparence, sombreAffiche) {
  if (apparence === 'clair') return 'sombre';
  if (apparence === 'sombre') return 'clair';
  return sombreAffiche ? 'clair' : 'sombre';
}

// ---------- Panneau ----------
export function installerCentreControle({ lireDisposition, surDisposition, ouvrirReglages, autorise,
  ouvrirNotifications = () => false, lireNonLues = () => 0, moduleDisponible = () => true,
  sombreAffiche = () => document.body.classList.contains('sombre') }) {
  let dialogue = null, minuterie = null, session = false, versionChargement = 0, nonLues = 0;
  const bouton = el('button', { id: 'bouton-centre-controle', type: 'button', hidden: true, 'aria-label': 'Centre de contrôle',
    'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
  svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, DESSINS.reglage.map((d) => svg('path', { d }))));
  document.getElementById('ecran').append(bouton);

  const fermer = () => { if (dialogue?.open) dialogue.close(); };
  const arreter = () => { clearInterval(minuterie); minuterie = null; versionChargement++; };

  function ouvrir() {
    if (dialogue || !session || !autorise()) return false;
    const etat = { vpn: undefined, freebox: undefined, maj: null };
    const zone = el('div', { classe: 'cc-grille' });
    const pied = el('div', { classe: 'cc-pied' },
      el('button', { type: 'button', classe: 'cc-fermer', 'aria-label': 'Fermer le Centre de contrôle', onclick: fermer }, icone('fermer')),
      el('p', { classe: 'cc-maj', role: 'status' }));
    dialogue = el('dialog', { id: 'centre-controle', 'aria-label': 'Centre de contrôle', closedby: 'any' },
      el('div', { classe: 'cc-panneau' }, zone, pied, el('p', { classe: 'cc-message', role: 'status' })));
    const instance = dialogue;
    instance.addEventListener('close', () => {
      arreter(); bouton.setAttribute('aria-expanded', 'false');
      if (dialogue === instance) dialogue = null;
      instance.remove();
      bouton.focus({ preventScroll: true });
    }, { once: true });
    // Toucher hors du panneau = fermer. Safari (iPad compris) ignore closedby, et en plein écran le dialogue couvre tout
    // l'écran : le toucher tombe alors sur le dialogue lui-même, jamais sur son fond. On ferme donc dans les deux cas.
    instance.addEventListener('click', (e) => {
      if (e.target !== instance) return;
      const cadre = instance.querySelector('.cc-panneau').getBoundingClientRect();
      const dedans = e.clientX >= cadre.left && e.clientX <= cadre.right && e.clientY >= cadre.top && e.clientY <= cadre.bottom;
      if (!dedans) fermer();
    });

    const message = (texte) => { instance.querySelector('.cc-message').textContent = texte; };
    const textes = (titre, sousTitre) => el('span', { classe: 'cc-textes' }, el('strong', { texte: titre }), el('small', { texte: sousTitre }));
    // Tuiles à bascule : même gabarit, état dans aria-pressed et écrit en toutes lettres.
    const tuileBascule = ({ cle, taille, titre, sousTitre, dessin, actif, action, etiquette }) => {
      const b = el('button', { type: 'button', classe: `cc-tuile cc-${taille} cc-bascule`, 'data-tuile': cle, 'aria-pressed': String(actif),
        'aria-label': etiquette ?? `${titre}, ${sousTitre.toLowerCase()}`,
        onclick: async () => {
          if (b.disabled) return;
          b.disabled = true; b.querySelector('small').textContent = 'Envoi…'; message('');
          try { await action(); } catch { message('Action impossible pour le moment. Réessayez.'); }
          b.disabled = false;
          dessiner();
        } },
      el('span', { classe: 'cc-pastille' }, icone(dessin)), textes(titre, sousTitre));
      return b;
    };
    const tuileLien = ({ cle, taille, titre, sousTitre, dessin, etiquette, action, badge }) => el('button', { type: 'button',
      classe: `cc-tuile cc-${taille}`, 'data-tuile': cle, 'aria-label': etiquette ?? titre, onclick: () => { fermer(); action(); } },
    el('span', { classe: 'cc-pastille' }, icone(dessin), badge ?? null), textes(titre, sousTitre));

    const ouvrirApp = (id) => () => dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id } }));
    function rond({ cle, app, nom, texte, ton, dessin }) {
      return el('button', { type: 'button', classe: 'cc-rond-cellule', 'data-rond': cle, 'data-ton': ton,
        'aria-label': `${nom}, ${texte.toLowerCase()}. Ouvrir ${app === 'airvpn' ? 'AirVPN' : 'Freebox'}`, onclick: () => { fermer(); ouvrirApp(app)(); } },
      el('span', { classe: 'cc-rond' }, icone(dessin)), el('strong', { texte: nom }), el('small', { texte }));
    }
    function tuileReseau(ronds) {
      const attente = (v) => (v === undefined ? 'Chargement…' : v === null ? 'Injoignable' : null);
      const v = resumeVpn(etat.vpn), f = resumeFreebox(etat.freebox);
      const cellules = {
        vpn: () => rond({ cle: 'vpn', app: 'airvpn', nom: 'AirVPN', dessin: 'vpn',
          texte: attente(etat.vpn) ?? (v.etat === 'securise' ? 'Sécurisé' : 'Coupé'),
          ton: etat.vpn ? (v.etat === 'securise' ? 'ok' : 'alerte') : 'neutre' }),
        freebox: () => rond({ cle: 'freebox', app: 'freebox', nom: 'Freebox', dessin: 'box',
          texte: attente(etat.freebox) ?? (f.libelle || 'État inconnu'),
          ton: etat.freebox ? ({ 'en-ligne': 'ok', 'hors-ligne': 'alerte' }[f.etat] ?? 'neutre') : 'neutre' }),
        wifi: () => rond({ cle: 'wifi', app: 'freebox', nom: 'Wi-Fi', dessin: 'wifi',
          texte: attente(etat.freebox) ?? (f.appareilsWifi === null ? '—' : f.appareilsWifi + ' appareil' + (f.appareilsWifi > 1 ? 's' : '')),
          ton: etat.freebox && f.appareilsWifi !== null ? 'ok' : 'neutre' }),
        internet: () => rond({ cle: 'internet', app: 'freebox', nom: 'Internet', dessin: 'internet',
          texte: attente(etat.freebox) ?? debitOctets(f.debit), ton: 'neutre' }),
      };
      return el('section', { classe: 'cc-tuile cc-2x2 cc-reseau', 'data-tuile': 'reseau', 'aria-label': 'Réseau' },
        ...ronds.map((cle) => cellules[cle]()));
    }

    function dessiner() {
      if (!instance.isConnected) return;
      const d = lireDisposition();
      const tuiles = tuilesActives(moduleDisponible).map(({ cle, taille, ronds }) => {
        if (cle === 'reseau') return tuileReseau(ronds);
        if (cle === 'theme') {
          const sombre = sombreAffiche();
          const auto = !['clair', 'sombre'].includes(d?.reglages?.apparence);
          return tuileBascule({ cle, taille, titre: 'Thème', dessin: 'theme', actif: sombre,
            sousTitre: (sombre ? 'Sombre' : 'Clair') + (auto ? ' · auto' : ''),
            etiquette: `Thème ${sombre ? 'sombre' : 'clair'}${auto ? ', automatique' : ''}. Passer en ${sombre ? 'clair' : 'sombre'}`,
            action: () => ecrireReglages((r) => ({ ...r, apparence: basculeTheme(r.apparence, sombreAffiche()) }), 'le thème') });
        }
        if (cle === 'silence') {
          const s = etatSilence(d);
          if (!s) return null;
          return tuileBascule({ cle, taille, titre: 'Ne pas déranger', dessin: 'lune', actif: s.actif,
            sousTitre: s.actif ? (s.enCours ? 'Jusqu’à ' + s.fin : 'Programmé ' + s.debut + ' – ' + s.fin) : 'Désactivé',
            action: () => ecrireReglages((r) => {
              const silence = r?.alertesPortail?.silence;
              if (!silence) throw new Error('lecture');
              return { ...r, alertesPortail: { ...r.alertesPortail, silence: { ...silence, actif: !silence.actif } } };
            }, '« Ne pas déranger »') });
        }
        if (cle === 'reglages') return tuileLien({ cle, taille, titre: 'Réglages', sousTitre: 'Ouvrir', dessin: 'reglage', etiquette: 'Ouvrir Réglages', action: ouvrirReglages });
        // Notifications : on ferme d'abord ce panneau, deux fenêtres modales ne s'empilent pas.
        return tuileLien({ cle, taille, titre: 'Notifications', dessin: 'cloche', action: ouvrirNotifications,
          sousTitre: nonLues ? nonLues + ' non lue' + (nonLues > 1 ? 's' : '') : 'Aucune nouvelle',
          etiquette: 'Notifications, ' + (nonLues ? nonLues + ' non lue' + (nonLues > 1 ? 's' : '') : 'aucune nouvelle'),
          badge: nonLues ? el('span', { classe: 'cc-compte', 'aria-hidden': 'true', texte: nonLues > 99 ? '99+' : String(nonLues) }) : null });
      });
      zone.replaceChildren(...tuiles.filter(Boolean));
      instance.querySelector('.cc-maj').textContent = etat.maj ? 'Mis à jour à ' + formaterHeure(etat.maj) : '';
    }

    // Relecture de la disposition (révision à jour), puis écriture : le serveur valide tout (session, origine, CSRF).
    async function ecrireReglages(modifier, nom) {
      const lecture = await api('disposition');
      if (!lecture.ok || !lecture.donnees?.reglages) throw new Error('lecture');
      const d = lecture.donnees;
      const ecriture = await api('disposition', { method: 'PUT', corps: { ...d, reglages: modifier(d.reglages) } });
      if (!ecriture.ok) { message(ecriture.statut === 409 ? 'La disposition a changé. Réessayez.' : `Impossible de modifier ${nom}.`); return; }
      surDisposition(ecriture.donnees);
    }

    async function charger() {
      const version = ++versionChargement;
      const reseau = tuilesActives(moduleDisponible).find((t) => t.cle === 'reseau')?.ronds ?? [];
      const [vpn, freebox] = await Promise.all([
        reseau.includes('vpn') ? api('prive/service/gluetun') : null,
        reseau.includes('freebox') ? api('prive/serveur/freebox') : null,
      ]);
      if (version !== versionChargement || !instance.isConnected) return;   // une réponse tardive ne touche pas un panneau fermé
      etat.vpn = vpn?.ok ? vpn.donnees : null;
      etat.freebox = freebox?.ok ? freebox.donnees : null;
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

  // Pastille du bouton de la barre d'état : le nombre de notifications non lues (retirée avec la tuile, à l'étape des gestes).
  function compte(n) {
    nonLues = session ? Math.max(0, Number(n) || 0) : 0;
    bouton.querySelector('.badge-notifications')?.remove();
    if (nonLues) bouton.append(el('span', { classe: 'badge-notifications', 'aria-hidden': 'true', texte: nonLues > 99 ? '99+' : String(nonLues) }));
    bouton.setAttribute('aria-label', 'Centre de contrôle' + (nonLues ? `, ${nonLues} notification${nonLues > 1 ? 's' : ''} non lue${nonLues > 1 ? 's' : ''}` : ''));
    if (dialogue?.open) dialogue.dispatchEvent(new Event('cc-redessiner'));
  }

  return {
    ouvrir, fermer, compte,
    // Un changement de thème ou de disposition venu d'ailleurs se reflète dans le panneau ouvert.
    redessiner() { if (dialogue?.open) dialogue.dispatchEvent(new Event('cc-redessiner')); },
    actualiser(active) {
      session = active;
      bouton.hidden = !active;
      if (!active) { fermer(); depart = null; }
      compte(active ? lireNonLues() : 0);
    },
    supprimer() { fermer(); evenements.abort(); bouton.remove(); },
  };
}
