import { $, date, formatText, message, set, tr } from './workshop-ui.mjs';
import { errorSheet, openErrorSheet, safeErrorSource } from './workshop-error-catalogue.mjs';

/**
 * Alerte d’erreur machine (#557) : le code lu dans un rapport de l’imprimante reste affiché
 * au-dessus de chaque section jusqu’à sa fermeture, comme la fenêtre de l’atelier officiel.
 * Fermer l’alerte l’oublie dans Cloud Page seulement : rien n’est envoyé à Anycubic.
 */
export function createMachineError(request) {
  let shown = '';
  let dismissed = '';
  let current = null;
  const identity = (error) => `${error.code}|${error.at}`;

  $('machine-error-sheet').onclick = () => {
    if (current) openErrorSheet({ reason_code: current.code, help_url: current.help_url });
  };
  $('machine-error-dismiss').onclick = async () => {
    if (!current) return;
    const button = $('machine-error-dismiss');
    const error = current;
    button.disabled = true;
    try {
      await request('/machine-error/dismiss', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: error.code }),
        timeoutMs: 15000,
      });
      // Un relevé parti avant la fermeture ne doit pas faire réapparaître la même alerte.
      dismissed = identity(error);
      render(null);
    } catch (e) {
      message(e.message, true);
    } finally {
      button.disabled = false;
    }
  };

  /** Affiche l’alerte de l’état reçu, ou la masque ; le texte n’est réécrit que pour une nouvelle alerte. */
  function render(error) {
    const valid = error && Number.isInteger(error.code) && identity(error) !== dismissed;
    current = valid ? error : null;
    $('machine-error').hidden = !valid;
    if (!valid) {
      shown = '';
      return;
    }
    if (identity(error) === shown) return;
    shown = identity(error);
    const sheet = errorSheet(String(error.code));
    set('machine-error-title', formatText('Erreur machine {0}', error.code));
    // Sans fiche, le texte anglais de Slicer Next joint par le serveur, comme l’atelier officiel.
    const machineText = !sheet?.title && typeof error.text === 'string' ? error.text.trim() : '';
    set(
      'machine-error-text',
      sheet?.title
        ? tr(sheet.title)
        : machineText || tr('Ce code n’est pas encore documenté dans l’atelier.'),
    );
    if (machineText) $('machine-error-text').lang = 'en';
    else $('machine-error-text').removeAttribute('lang');
    set(
      'machine-error-time',
      formatText('Signalée par l’imprimante le {0}.', date(error.at)) +
        (error.report ? ` ${formatText('Rapport : {0}.', error.report)}` : ''),
    );
    $('machine-error-sheet').hidden = !sheet;
    const help = $('machine-error-help');
    const url = sheet ? '' : safeErrorSource(error.help_url);
    help.hidden = !url;
    if (url) help.href = url;
    else help.removeAttribute('href');
  }

  return { render };
}
