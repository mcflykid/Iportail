import { node, tr } from './workshop-ui.mjs';

/** Une scène de connexion masquée reprend au même point à son retour. */
function followSceneMotion() {
  const syncMotion = () => {
    document.documentElement.dataset.loginMotion = document.hidden ? 'paused' : 'running';
  };
  syncMotion();
  document.addEventListener('visibilitychange', syncMotion);
}

/** Préserve le POST serveur et les gestionnaires de mots de passe en ajoutant un retour accessible. */
export function initializeLogin() {
  const form = document.querySelector('.login-card form');
  if (!form?.elements.password || document.querySelector('.security-card')) return;
  followSceneMotion();
  const password = form.elements.password;
  const toggle = document.getElementById('password-visibility');
  const submit = form.querySelector('[type=submit]');
  const status = document.getElementById('login-status');
  toggle.disabled = false;
  toggle.addEventListener('click', () => {
    const visible = password.type === 'password';
    password.type = visible ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(visible));
    toggle.textContent = tr(visible ? 'Masquer' : 'Afficher');
  });
  form.addEventListener('submit', event => {
    if (form.getAttribute('aria-busy') === 'true') { event.preventDefault(); return; }
    form.setAttribute('aria-busy', 'true');
    submit.disabled = true;
    status.textContent = tr('Vérification de la connexion…');
    submit.querySelector('span').textContent = tr('Connexion en cours…');
  });
  window.addEventListener('pageshow', () => {
    form.removeAttribute('aria-busy');
    submit.disabled = false;
    status.textContent = '';
    submit.querySelector('span').textContent = tr('Se connecter');
  });
  const error = document.querySelector('.login-error');
  if (error) { error.setAttribute('role', 'alert'); error.tabIndex = -1; error.focus(); }
}

/**
 * Pages de sécurité rendues par le serveur (code temporaire, connexion à deux facteurs) : range leur
 * contenu dans la carte de la maquette #548 sans rien retirer (mêmes champs, mêmes noms, même formulaire).
 * Sans ce module, la page reste utilisable telle quelle.
 */
export function initializeSecurity() {
  const card = document.querySelector('.security-card');
  const content = card?.querySelector('.login-content');
  if (!content) return;
  const stage = content.querySelector('input[name="stage"]')?.value;
  if (stage === 'totp') codeStep(card, content);
  else settings(card, content, stage);
}

/** Pied de carte, comme ceux de l’atelier. */
function cardFooter(card, child) {
  const footer = node('footer');
  footer.append(child);
  card.append(footer);
}

/** Étape du code temporaire : même carte que la connexion, « Recommencer la connexion » dans le pied. */
function codeStep(card, content) {
  followSceneMotion();
  const restart = content.querySelector('a[href^="/login"]');
  if (!restart) return;
  restart.classList.add('atelier-control');
  restart.closest('p')?.remove();
  cardFooter(card, restart);
}

/** Phases du réglage : titre de page, carte avec l’état, lignes « libellé · valeur », bouton dans le pied. */
function settings(card, content, stage) {
  const title = content.querySelector('h1');
  if (title) {
    title.classList.add('security-title');
    card.before(title);
  }
  // Le bandeau porte déjà « Retour à l’atelier ».
  content.querySelector('a[href="/imprimante.html"]')?.closest('p')?.remove();
  const enabled = stage === 'disable' || content.querySelector('li code');
  const [heading, state, kind] = stage === 'activate'
    ? ['Activer le facteur', 'En attente du premier code', 'paused']
    : enabled ? ['Facteur temporaire', 'Activé', 'enabled']
      : stage === 'prepare' ? ['Facteur temporaire', 'Désactivé', 'disabled'] : ['Facteur temporaire', null, null];
  const header = card.querySelector('.login-header');
  header.classList.replace('login-header', 'security-card-header');
  header.replaceChildren(node('h2', tr(heading)));
  if (state) {
    const badge = node('span', tr(state), 'security-state');
    badge.dataset.state = kind;
    header.append(badge);
  }
  const form = content.querySelector('form');
  if (!form) return;
  const list = node('div', null, 'security-list');
  const key = content.querySelector('p > code');
  if (key) {
    // « Clé manuelle » devient une ligne de la liste, la clé reste dans son élément <code>.
    const paragraph = key.parentElement;
    const label = [...paragraph.childNodes].filter(item => item.nodeType === Node.TEXT_NODE)
      .map(item => item.textContent).join('').trim();
    const row = node('div', null, 'security-row');
    key.classList.add('security-key');
    row.append(node('span', label), key);
    paragraph.remove();
    list.append(row);
  }
  for (const label of form.querySelectorAll('label[for]')) {
    const control = document.getElementById(label.htmlFor);
    const row = node('div', null, 'security-row');
    row.append(label);
    if (control) row.append(control);
    list.append(row);
  }
  const submit = form.querySelector('button[type="submit"]');
  form.prepend(list);
  const qr = content.querySelector('img');
  if (qr) {
    const intro = qr.previousElementSibling?.tagName === 'P' ? qr.previousElementSibling : null;
    const side = node('div');
    const block = node('div', null, 'security-qr');
    content.insertBefore(block, qr);
    if (intro) side.append(intro);
    side.append(form);
    block.append(qr, side);
  }
  if (submit) {
    // Le bouton reste lié au formulaire par son attribut form ; Entrée envoie toujours le formulaire.
    form.id = 'security-form';
    submit.setAttribute('form', form.id);
    cardFooter(card, submit);
  }
}

initializeLogin();
initializeSecurity();
