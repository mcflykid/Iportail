import { workshopState } from './workshop-state.mjs';
import { nozzleMaterials, rememberNozzle } from './workshop-nozzle-state.mjs';
import { $, formatText, locale, set, tr } from './workshop-ui.mjs';

const materials = nozzleMaterials;

/** La date de pose est un jour civil : elle se lit en UTC pour ne jamais glisser d’un jour. */
const installedOn = iso => new Date(iso).toLocaleDateString(locale, {timeZone:'UTC'});

/** Lie la fiche « Buse montée » de la fenêtre Entretien ; elle reste locale et n’envoie rien à l’imprimante. */
export function bindNozzle(request, showPanel) {
  const form = $('maintenance-nozzle-form'), dialog = $('maintenance-dialog');
  let current = null, busy = false;

  /** La date n’a de sens que si la buse n’est pas d’origine. */
  function syncDate() {
    form.elements.installed.disabled = form.elements.origin.checked;
    if (form.elements.origin.checked) form.elements.installed.value = '';
  }

  /** Résume la buse indiquée sur une ligne, ou invite à la renseigner. */
  function render(nozzle) {
    current = nozzle;
    rememberNozzle(nozzle);
    set('maintenance-nozzle-text', nozzle
      ? [tr(materials[nozzle.material]), `${nozzle.diameter.toLocaleString(locale, {maximumFractionDigits:2})} mm`,
        nozzle.installed === 'origin' ? tr('posée depuis la mise en service')
          : formatText('posée le {0}', installedOn(nozzle.installed))].join(' · ')
      : tr('Aucune buse indiquée.'));
    set('maintenance-nozzle-edit', tr(nozzle ? 'Modifier la buse' : 'Indiquer la buse'));
  }

  /** Lit ou enregistre la fiche de la cible, sans appliquer une réponse arrivée après un changement d’imprimante. */
  async function load(printerKey, data) {
    if (busy) return false;
    busy = true;
    try {
      const result = await request('/nozzle', {
        printerKey,
        ...(data ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)} : {}),
      });
      if (printerKey !== workshopState.selectedPrinter || !dialog.open) return false;
      render(result.nozzle);
      return true;
    } catch (error) {
      set('maintenance-state', error.message);
      return false;
    } finally {
      busy = false;
    }
  }

  form.elements.origin.onchange = syncDate;
  $('maintenance-nozzle-edit').onclick = () => {
    form.elements.material.value = current?.material ?? 'brass';
    form.elements.diameter.value = current?.diameter ?? 0.4;
    form.elements.origin.checked = current?.installed === 'origin';
    form.elements.installed.value = current && current.installed !== 'origin' ? current.installed : '';
    syncDate();
    showPanel(form);
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const {material, diameter, origin, installed} = form.elements;
    if (await load(workshopState.selectedPrinter, {material:material.value, diameter:Number(diameter.value),
      installed:origin.checked ? 'origin' : installed.value})) showPanel(null);
  };
  return {
    /** Relit la fiche à l’ouverture de la fenêtre. */
    open: printerKey => load(printerKey),
  };
}
