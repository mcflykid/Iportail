import { $, formatText, message, tr } from './workshop-ui.mjs';

/**
 * Relance de la connexion au compte Anycubic (#53) : le bouton n’apparaît que si le serveur
 * signale une connexion refusée ou coupée. Seul le compte est concerné : aucun ordre n’est envoyé à l’imprimante.
 */
export function createAccountReconnect(request, refresh) {
  const buttons = () => document.querySelectorAll('[data-account-reconnect]');

  /** Affiche le bouton tant que le compte est déconnecté ; la bannière n’en porte un que si elle est visible. */
  function render(snapshot) {
    const offer = snapshot.ok !== true && snapshot.account_reconnect === true;
    $('account-row').hidden = !offer;
    $('message-reconnect').hidden = !offer || $('message').hidden;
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
  return { render };
}
