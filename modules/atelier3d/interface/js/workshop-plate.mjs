import { workshopState } from './workshop-state.mjs';
import { $, formatText, locale, set, tr } from './workshop-ui.mjs';

/** Libellés des plaques, alignés sur les codes du serveur. */
const types = {'textured-pei':'PEI texturée', 'smooth-pei':'PEI lisse', other:'Autre'};

/** La date de pose est un jour civil : elle se lit en UTC pour ne jamais glisser d’un jour. */
const installedOn = iso => new Date(iso).toLocaleDateString(locale, {timeZone:'UTC'});

/** Lie la fiche « Plateau monté » de la fenêtre Entretien ; elle reste locale et n’envoie rien à l’imprimante. */
export function bindPlate(request, showPanel) {
  const form = $('maintenance-plate-form'), dialog = $('maintenance-dialog');
  let current = null, busy = false;

  /** La date n’a de sens que si la plaque n’est pas d’origine. */
  function syncDate() {
    form.elements.installed.disabled = form.elements.origin.checked;
    if (form.elements.origin.checked) form.elements.installed.value = '';
  }

  /** Résume la plaque indiquée sur une ligne, ou invite à la renseigner. */
  function render(plate) {
    current = plate;
    set('maintenance-plate-text', plate
      ? [tr(types[plate.type]), plate.installed === 'origin' ? tr('d’origine, depuis la mise en service')
        : formatText('posée le {0}', installedOn(plate.installed))].join(' · ')
      : tr('Aucun plateau indiqué.'));
    set('maintenance-plate-edit', tr(plate ? 'Modifier le plateau' : 'Indiquer le plateau'));
  }

  /** Lit ou enregistre la fiche de la cible, sans appliquer une réponse arrivée après un changement d’imprimante. */
  async function load(printerKey, data) {
    if (busy) return false;
    busy = true;
    try {
      const result = await request('/plate', {
        printerKey,
        ...(data ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)} : {}),
      });
      if (printerKey !== workshopState.selectedPrinter || !dialog.open) return false;
      render(result.plate);
      return true;
    } catch (error) {
      set('maintenance-state', error.message);
      return false;
    } finally {
      busy = false;
    }
  }

  form.elements.origin.onchange = syncDate;
  $('maintenance-plate-edit').onclick = () => {
    form.elements.type.value = current?.type ?? 'textured-pei';
    form.elements.origin.checked = current?.installed === 'origin';
    form.elements.installed.value = current && current.installed !== 'origin' ? current.installed : '';
    syncDate();
    showPanel(form);
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const {type, origin, installed} = form.elements;
    if (await load(workshopState.selectedPrinter, {type:type.value, installed:origin.checked ? 'origin' : installed.value})) showPanel(null);
  };
  return {
    /** Relit la fiche à l’ouverture de la fenêtre. */
    open: printerKey => load(printerKey),
  };
}
