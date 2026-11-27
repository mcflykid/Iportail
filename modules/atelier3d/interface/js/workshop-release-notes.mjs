import { $, formatText, set, tr } from './workshop-ui.mjs';

const WIKI_ORIGIN = 'https://wiki.anycubic.com/';

/** Affiche une note de version dans le bloc `prefix-*` : texte, ou phrase de repli, et source en bas. */
export function fillNotes(prefix, note, locale, timeZone) {
  const text = typeof note?.text === 'string' ? note.text : '';
  $(`${prefix}-text`).hidden = !text;
  $(`${prefix}-empty`).hidden = !!text;
  set(`${prefix}-text`, text);
  const required = document.getElementById(`${prefix}-required`);
  if (required) required.hidden = note?.required !== true;
  const credit = $(`${prefix}-credit`);
  credit.replaceChildren();
  credit.hidden = !text;
  if (!text) return;
  if (note.source === 'cloud' || !note.source) {
    // La date du cloud est un jour de publication : l’heure de minuit n’apporte rien.
    const published = Number.isFinite(note.published)
      ? ' · ' + formatText('Publiée le {0}', new Date(note.published * 1000).toLocaleDateString(locale, { timeZone }))
      : '';
    credit.append(tr('Texte fourni par Anycubic') + published);
    return;
  }
  // Une adresse reçue du serveur n’est rendue en lien que si elle pointe vers le wiki officiel.
  const official = typeof note.source_url === 'string' && note.source_url.startsWith(WIKI_ORIGIN);
  const date = Number.isFinite(note.source_date)
    ? new Date(note.source_date * 1000).toLocaleDateString(locale, { timeZone })
    : null;
  credit.append(
    date
      ? formatText('Source : wiki Anycubic, page mise à jour le {0}.', date)
      : tr('Source : wiki Anycubic.'),
    ' ',
  );
  if (official) {
    const link = document.createElement('a');
    link.href = note.source_url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = note.source_url;
    credit.append(link, ' ');
  }
  credit.append(tr('Texte d’origine, en anglais.'));
}

/** Associe la note de la version proposée à l’obligation du relevé courant. */
export function proposedNote(action, printer) {
  if (action === 'firmware') {
    return { ...printer?.firmware_notes, required: printer?.firmware_update_required };
  }
  if (action === 'ace-firmware') {
    const ace = printer?.ace_updates?.[0];
    return { ...ace?.notes, required: ace?.firmware_update_required };
  }
  return null;
}
