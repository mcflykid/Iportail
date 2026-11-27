import { $, formatText, message, tr } from './workshop-ui.mjs';

/**
 * Relance de la connexion au compte Anycubic (#53) : le bouton n’apparaît que si le serveur
 * signale une connexion refusée ou coupée. Seul le compte est concerné : aucun ordre n’est envoyé à l’imprimante.
 */
export function createAccountReconnect(request, refresh) {
  const buttons = () => document.querySelectorAll('[data-account-reconnect]');
  const form = document.getElementById('account-config-form');
  const accountState = document.getElementById('account-config-state');
  const submit = document.getElementById('account-config-submit');

  /** Affiche le bouton tant que le compte est déconnecté ; la bannière n’en porte un que si elle est visible. */
  function render(snapshot) {
    const offer = snapshot.ok !== true && snapshot.account_reconnect === true;
    $('account-row').hidden = !offer;
    $('message-reconnect').hidden = !offer || $('message').hidden;
    if (accountState) {
      accountState.textContent = snapshot.account_configured === true
        ? tr('Un compte est associé à cet atelier.')
        : tr('Aucun compte associé.');
      accountState.dataset.configured = String(snapshot.account_configured === true);
    }
  }

  async function reconnect() {
    buttons().forEach((button) => (button.disabled = true));
    message(tr('Reconnexion du compte Anycubic en cours…'));
    try {
      await request('/account/reconnect', { method: 'POST', timeoutMs: 60000 });
      message(tr('Réussi : compte Anycubic reconnecté. Les données reviennent dans quelques secondes.'), false, true);
      await refresh();
    } catch (error) {
      message(formatText('Échec : {0}', error.message), true);
    } finally {
      buttons().forEach((button) => (button.disabled = false));
    }
  }

  buttons().forEach((button) => (button.onclick = reconnect));
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    submit.disabled = true;
    const email = form.elements.email.value;
    const password = form.elements.password.value;
    message(tr('Vérification du compte Anycubic…'));
    try {
      const session = await fetch('/admin/api/etat', {
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
      if (!session.ok) throw new Error(tr('Session du portail indisponible. Reconnectez-vous au portail.'));
      const etat = await session.json();
      if (typeof etat.csrf !== 'string' || !etat.csrf) {
        throw new Error(tr('Session du portail indisponible. Reconnectez-vous au portail.'));
      }
      await request('/account/configure', {
        method: 'POST',
        timeoutMs: 60000,
        headers: { 'Content-Type': 'application/json', 'X-CSRF': etat.csrf },
        body: JSON.stringify({ email, password }),
      });
      form.elements.password.value = '';
      form.elements.email.value = '';
      message(tr('Compte Anycubic associé. Les premières données arrivent dans quelques secondes.'), false, true);
      await refresh();
    } catch (error) {
      message(formatText('Échec : {0}', error.message), true);
    } finally {
      form.elements.password.value = '';
      submit.disabled = false;
    }
  });
  return { render };
}
