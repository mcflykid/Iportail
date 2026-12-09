// Certains Safari ignorent closedby. Seul un geste entièrement sur le voile ferme la fenêtre.
export function fermerAuClicExterieur(dialogue) {
  dialogue.setAttribute('closedby', 'any');
  if ('closedBy' in HTMLDialogElement.prototype) return;

  const horsFenetre = ({ clientX, clientY }) => {
    const { left, right, top, bottom } = dialogue.getBoundingClientRect();
    return clientX < left || clientX > right || clientY < top || clientY > bottom;
  };
  let appuiExterieur = null;
  dialogue.addEventListener('pointerdown', (e) => {
    appuiExterieur = e.isPrimary && e.button === 0 && horsFenetre(e) ? e.pointerId : null;
  });
  dialogue.addEventListener('pointercancel', () => { appuiExterieur = null; });
  dialogue.addEventListener('pointerup', (e) => {
    const fermer = e.pointerId === appuiExterieur && horsFenetre(e);
    appuiExterieur = null;
    if (fermer) dialogue.close();
  });
}

// Injecté par le serveur pour les seules ressources d’icônes livrées.
const empreintesIcones = new Map(/* empreintes-icones */ []);
export function urlIcone(chemin) {
  const version = empreintesIcones.get(chemin);
  return version ? chemin + '?v=' + version : chemin;
}

// Petits outils DOM. Règle du projet : jamais d'innerHTML avec des données.
export function el(tag, attrs = {}, ...enfants) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'classe') n.className = v;
    else if (k === 'texte') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : String(tag === 'img' && k === 'src' ? urlIcone(v) : v));
  }
  n.append(...enfants.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return n;
}

// Images servies par identifiant opaque (avatars, miniatures d'articles) : un identifiant expiré répond 404.
// On le retient pour la durée de la page afin de ne pas le redemander à chaque rafraîchissement ; l'appelant garde
// son repli (initiale, fond neutre) quand la fonction renvoie null (#878).
const imagesAbsentes = new Set();
export function imageSiDisponible(url, attrs = {}, { auEchec } = {}) {
  if (imagesAbsentes.has(url)) return null;
  const n = el('img', { alt: '', decoding: 'async', ...attrs, src: url });
  n.addEventListener('error', () => {
    if (imagesAbsentes.size >= 500) imagesAbsentes.delete(imagesAbsentes.values().next().value);
    imagesAbsentes.add(url);
    if (auEchec) auEchec(n);
    else n.remove();
  }, { once: true });
  return n;
}

const NS = 'http://www.w3.org/2000/svg';
export function svg(tag, attrs = {}, ...enfants) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'texte') n.textContent = v;
    else if (v != null && v !== false) n.setAttribute(k, String(v));
  }
  n.append(...enfants.flat().filter(Boolean));
  return n;
}

// Un lien n'est utilisé que s'il est en http(s) (le serveur le vérifie déjà : double sécurité).
export function lienSur(v) {
  try { const u = new URL(v); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null; } catch { return null; }
}

// Les widgets d’une page et du panneau Aujourd’hui ont des minuteurs indépendants.
const minuteursPage = new Set();
let groupeCourant = minuteursPage;
function dansGroupe(groupe, action) {
  const avant = groupeCourant;
  groupeCourant = groupe;
  try { return action(); } finally { groupeCourant = avant; }
}
function arreter(groupe) {
  for (const action of groupe) action();
  groupe.clear();
}
export function creerGroupeMinuteurs() {
  const groupe = new Set();
  return { construire: (action) => dansGroupe(groupe, action), arreter: () => arreter(groupe) };
}
export function auNettoyage(action) { groupeCourant.add(action); }
export function planifier(f, ms, { repete = true } = {}) {
  const groupe = groupeCourant;
  const tick = () => {
    if (repete && document.hidden) return;                  // onglet caché : on n'interroge pas le serveur pour rien
    if (!repete) groupe.delete(annuler);
    dansGroupe(groupe, f);
  };
  const id = repete ? setInterval(tick, ms) : setTimeout(tick, ms);
  const annuler = () => { if (repete) clearInterval(id); else clearTimeout(id); };
  groupe.add(annuler);
  return id;
}
export function arreterMinuteurs() { arreter(minuteursPage); }

let generationSession = 0;
export function invaliderReponsesPrivees() { generationSession++; }

// Un 401 isolé sur une lecture ne prouve pas que la session est finie : un intermédiaire (tunnel, proxy) ou une
// réponse venue d'ailleurs peut le produire. L'état de session est donc relu une fois (les 401 simultanés partagent
// cette relecture) et la lecture est rejouée une seule fois si le serveur confirme la session. Le serveur reste seul
// juge : la session, le verrou, l'origine et le jeton CSRF sont contrôlés à chaque requête comme avant (#826).
// La relecture est bornée : un état qui ne répond pas (tunnel, proxy) vaut « non confirmée » et le 401 d'origine
// est rendu à l'appelant, sans nouvel essai. Repli par minuteur pour les Safari sans AbortSignal.timeout.
const DELAI_CONFIRMATION_MS = 5000;
let confirmationSession = null;
function sessionConfirmee() {
  if (confirmationSession) return confirmationSession;
  let minuteur, signal;
  if (typeof AbortSignal.timeout === 'function') signal = AbortSignal.timeout(DELAI_CONFIRMATION_MS);
  else {
    const abandon = new AbortController();
    minuteur = setTimeout(() => abandon.abort(), DELAI_CONFIRMATION_MS);
    signal = abandon.signal;
  }
  confirmationSession = fetch('/admin/api/etat', { headers: { Accept: 'application/json' }, cache: 'no-store', credentials: 'same-origin', signal })
    .then((r) => (r.ok ? r.json() : null))
    .then((e) => e?.connecte === true && e.sansAuth !== true, () => false)
    .finally(() => { clearTimeout(minuteur); confirmationSession = null; });
  return confirmationSession;
}

export async function lireReponsePortail(chemin, options) {
  const generation = generationSession;
  let r = await fetch(chemin, options);
  const lecture = !options?.method || ['GET', 'HEAD'].includes(String(options.method).toUpperCase());
  if (r.status === 401 && lecture && chemin.startsWith('/admin/') && !chemin.startsWith('/admin/api/etat')
    && await sessionConfirmee()) {
    await r.body?.cancel?.().catch(() => {});
    r = await fetch(chemin, options);
  }
  if (r.status === 423 && generation === generationSession && chemin.startsWith('/admin/')) {
    globalThis.dispatchEvent?.(new Event('session-verrouillee'));
  }
  return r;
}

export async function jsonGet(chemin, { signal } = {}) {
  const r = await lireReponsePortail(chemin, { headers: { Accept: 'application/json' }, cache: 'no-store', credentials: 'same-origin', signal });
  // Session privée expirée ou absente : on prévient la page, qui revient à la vue publique.
  if (r.status === 401 && chemin.startsWith('/admin/')) dispatchEvent(new CustomEvent('session-expiree'));
  // Source que l’installation n’a pas raccordée (la lecture de Docker) : ni panne ni donnée, une étape à faire.
  const nonConfiguree = r.headers?.get('X-Source-Non-Configuree') === 'docker' ? 'docker' : null;
  if (!r.ok) {
    const erreur = Object.assign(new Error('HTTP ' + r.status), { statut: r.status });
    const reessai = r.headers?.get('Retry-After');
    if (reessai) erreur.reessaiMs = /^\d+$/.test(reessai) ? Number(reessai) * 1000 : Math.max(0, Date.parse(reessai) - Date.now());
    // Source en préparation (premier chargement encore en cours côté serveur, #529) : ni panne ni donnée.
    if (r.status === 503 && r.headers?.get('X-Source-Preparation') === '1') erreur.preparation = true;
    if (nonConfiguree) erreur.nonConfiguree = nonConfiguree;
    throw erreur;
  }
  const donnees = await r.json();
  // La démonstration d’une source non raccordée n’est pas montrée comme une vraie donnée : le widget dit l’étape à faire.
  if (nonConfiguree && donnees?.demo === true) throw Object.assign(new Error('Source non configurée'), { nonConfiguree });
  return joindreReleve(donnees, r.headers);
}

export const GUIDE_LECTURE_DOCKER = 'https://github.com/mcflykid/Iportail/blob/main/docs/installation.md#lecture-de-docker';
// Message commun aux widgets : l’étape manquante, puis un lien natif vers le guide (nouvel onglet).
export function messageDockerNonConfiguree(classe) {
  const message = el('div', { classe: 'docker-non-configure', role: 'status' },
    el('span', { texte: 'Lecture de Docker non configurée' }),
    el('a', { href: GUIDE_LECTURE_DOCKER, target: '_blank', rel: 'noopener noreferrer', texte: 'Voir le guide',
      'aria-label': 'Voir le guide de la lecture de Docker (nouvel onglet)' }));
  message.classList.add(classe);
  return message;
}

export function joindreReleve(donnees, entetes) {
  const releve = lireEnteteReleve(entetes);
  if (releve && donnees && typeof donnees === 'object') Object.defineProperty(donnees, RELEVE, { value: releve, configurable: true });
  return donnees;
}

// Âge du relevé servi par une source de widget (en-têtes posés par server/releve.js). Propriété symbole,
// donc invisible pour les widgets qui parcourent ou recopient la donnée. `recu` sert à vieillir l'âge à l'affichage.
export const RELEVE = Symbol('releve');
export function lireEnteteReleve(entetes, maintenant = Date.now()) {
  const enteteAge = entetes?.get?.('X-Releve-Age');
  if (!enteteAge?.trim()) return null;
  const age = Number(enteteAge);
  const cycle = Number(entetes?.get?.('X-Releve-Cycle'));
  if (!Number.isFinite(age) || age < 0 || !(cycle > 0)) return null;
  return { age: age * 1000, cycle: cycle * 1000, echec: entetes.get('X-Releve-Echec') === '1', recu: maintenant,
    ...(entetes.get('X-Releve-Actualisation') === '1' ? { actualisation: true } : {}) };
}

// Convention des widgets : un titre ou un libellé reste sur UNE ligne. La police se réduit (10 px au minimum) jusqu'à ce que le texte tienne.
export function tenirSurUneLigne(noeud, min = 10) {
  const ajuster = () => {
    noeud.style.removeProperty('font-size');
    let px = parseFloat(getComputedStyle(noeud).fontSize) || 14;
    while (noeud.scrollWidth > noeud.clientWidth + 1 && px > min) { px -= 0.5; noeud.style.setProperty('font-size', px + 'px', 'important'); }
  };
  if (typeof ResizeObserver === 'function') {
    let image = null, largeur, texte;
    const programmer = () => {
      if (image !== null) return;
      image = requestAnimationFrame(() => {
        image = null;
        if (!noeud.isConnected || !noeud.clientWidth || (largeur === noeud.clientWidth && texte === noeud.textContent)) return;
        // La police peut changer la hauteur du texte : l’ajustement se fait après les notifications de taille.
        ajuster();
        largeur = noeud.clientWidth;
        texte = noeud.textContent;
      });
    };
    new ResizeObserver(programmer).observe(noeud);
    // Un texte qui arrive plus tard (données chargées) sans changer la largeur du noeud doit aussi être réajusté.
    if (typeof MutationObserver === 'function') new MutationObserver(programmer).observe(noeud, { childList: true, characterData: true, subtree: true });
  } else if (typeof requestAnimationFrame === 'function') requestAnimationFrame(ajuster);
  return noeud;
}

// Icônes monochromes des titres de widgets : une même famille de tracés (trait uniforme, couleur du texte), pour tous les widgets.
const TRACES_ICONES = {
  lampe: ['M12 3a6 6 0 00-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0012 3z', 'M10 19h4'],
  camera: ['M4 7h10a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2V9a2 2 0 012-2z', 'M16 10.5l5-2.5v8l-5-2.5'],
  plex: ['M7 2.5h5.6L19 12l-6.4 9.5H7l6.4-9.5z'], livre: ['M5 4h10a3 3 0 013 3v13H8a3 3 0 01-3-3z', 'M5 17a3 3 0 013-3h10'],
  lecture: ['M7 4l13 8-13 8z'],
  // Freebox Delta : le dôme arrondi posé sur son socle, avec les points de l'afficheur.
  freebox: ['M12 4.5c.9 0 1.7.5 2.3 1.4l4.5 6.5c.7 1 .1 2.4-1.1 2.4H6.3c-1.2 0-1.8-1.4-1.1-2.4l4.5-6.5c.6-.9 1.4-1.4 2.3-1.4z', 'M4.5 17.5h15', 'M9 20h.01M12 20h.01M15 20h.01'],
  disques: ['M4 7c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z', 'M4 7v10c0 1.7 3.6 3 8 3s8-1.3 8-3V7'],
  activite: ['M3 12h4l3-8 4 16 3-8h4'], classement: ['M8 4h8v5a4 4 0 01-8 0z', 'M8 6H5v2a3 3 0 003 3', 'M16 6h3v2a3 3 0 01-3 3', 'M12 13v4', 'M9 20h6'],
  liste: ['M4 6h16M4 12h16M4 18h16'], appareil: ['M3 6h18v10H3z', 'M8 20h8'], sorties: ['M5 5.5h14a1.5 1.5 0 011.5 1.5v13a1.5 1.5 0 01-1.5 1.5h-14A1.5 1.5 0 013.5 20V7A1.5 1.5 0 015 5.5z', 'M3.5 10h17', 'M8 3v5M16 3v5', 'M8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01M16 17h.01'],
};
export function iconeMono(cle) {
  return svg('svg', { viewBox: '0 0 24 24', class: 'ctr-icone ctr-icone-defaut icone-mono' + (cle === 'plex' ? ' icone-plex' : ''), 'aria-hidden': 'true' },
    (TRACES_ICONES[cle] || TRACES_ICONES.liste).map((tr) => svg('path', { d: tr })));
}

// Sur écran tactile, la feuille montre le pouce de défilement pendant le geste.
if (typeof document !== 'undefined') {
  const feuilles = '.carte, #panneau, .ios-fenetre, .choix-ios-dialogue, .recherche-rapide, .meteo-detail';
  const durees = new WeakMap();
  document.addEventListener('scroll', (e) => {
    const feuille = e.target.closest?.(feuilles);
    if (!feuille || feuille.classList.contains('stats-grand') || !matchMedia('(hover: none)').matches) return;
    feuille.classList.add('defilement-en-cours');
    clearTimeout(durees.get(feuille));
    durees.set(feuille, setTimeout(() => feuille.classList.remove('defilement-en-cours'), 450));
  }, { capture: true, passive: true });
}

// Convention commune « pas de données » (26/11/2026) : un widget qui n'a encore jamais reçu ses données et dont la source
// ne répond pas affiche « Indisponible » au centre de la carte (style .sans-donnees dans style.css) au lieu de rester vide.
// Une fois des données reçues, une panne passagère garde les dernières valeurs (classe hors-ligne), comme avant.
export function sansDonnees(noeud, panne, texte = 'Indisponible') {
  if (!panne) {
    noeud.dataset.donneesRecues = '';
    noeud.classList.remove('sans-donnees');
    noeud.querySelector(':scope > .widget-indisponible')?.remove();
    return;
  }
  if ('donneesRecues' in noeud.dataset) return;
  noeud.classList.add('sans-donnees');
  if (!noeud.querySelector(':scope > .widget-indisponible')) noeud.append(el('p', { classe: 'widget-indisponible', texte }));
}
