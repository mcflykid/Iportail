import { $, FROZEN_REMAINING, fmt, formatText, locale, measurement, message, mins, node, remainingFrozen, set, timeZone, tr } from './workshop-ui.mjs';
import { bindFilamentCatalogue, filamentProfileAction, filamentProfileName, isAbrasive, openFilamentProfile, spoolCatalogueColor, spoolProfile } from './workshop-filament-profiles.mjs';
import { readIndicatedNozzle } from './workshop-nozzle-state.mjs';
import { workshopState } from './workshop-state.mjs';
import { definition, statusBadge } from './workshop-overview.mjs';

// Le même hexadécimal peut désigner deux produits, par exemple PLA blanc et PLA Marble blanc.
const filamentVariants = new Map([
  ['pla glow:236,236,231', { name: 'Blanc à lueur bleue', band: [0, 174, 239] }],
  ['pla glow:215,217,210', { name: 'Blanc à lueur verte' }],
  ['pla marble:239,240,241', { name: 'Blanc marbre' }],
  ['pla marble:157,72,21', { name: 'Rouge brique' }],
]);

/** Associe une couleur unie au catalogue sans remplacer une palette fournie par l’ACE. */
function filamentVariant(spool) {
  if (typeof spool.material_type !== 'string' || !Array.isArray(spool.color) || spool.color.length !== 3)
    return null;
  return filamentVariants.get(`${spool.material_type.trim().toLowerCase()}:${spool.color.join(',')}`);
}

/** Utilise uniquement les triplets RVB valides reçus avec la bobine. */
export function spoolColors(color) {
  const colors = [];
  if (Array.isArray(color)) {
    for (let offset = 0; offset + 2 < color.length; offset += 3) {
      const rgb = color.slice(offset, offset + 3);
      if (!rgb.every((value) => Number.isInteger(value) && value >= 0 && value <= 255)) break;
      colors.push(`rgb(${rgb.join(',')})`);
    }
  }
  return [...new Set(colors)];
}

function identificationBadge(label, present, detail) {
  const badge = node('span', label, 'ace-origin-badge');
  const status = formatText(present ? '{0} : présent' : '{0} : absent', label);
  badge.dataset.present = String(present);
  badge.setAttribute('role', 'img');
  badge.setAttribute('aria-label', status);
  badge.title = detail ? status + ' · ' + tr(detail) : status;
  badge.prepend(node('span', present ? '✓' : '×'));
  return badge;
}

/** Illustre la bobine avec les couleurs annoncées par l’ACE et un repère pour les bobines RFID. */
function spoolIllustration(color, index, rfid) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 80 84');
  svg.setAttribute('class', 'spool-illustration');
  svg.setAttribute('aria-hidden', 'true');
  const palette = spoolColors(color);
  const banded = palette.length > 1;
  const winding = banded ? `url(#spool-colors-${index})` : palette[0] || 'rgb(150,150,150)';
  const filament = 'M25 10h26c6 0 10 13 10 29S57 68 51 68H25z';
  svg.innerHTML = `
    <defs>
      ${banded ? `<linearGradient id="spool-colors-${index}">
        ${palette.map((rgb, i) => `<stop offset="${i / palette.length}" stop-color="${rgb}"/><stop offset="${(i + 1) / palette.length}" stop-color="${rgb}"/>`).join('')}
      </linearGradient>` : ''}
      <linearGradient id="spool-wind-${index}" x2="0" y2="1">
        <stop stop-color="#fff" stop-opacity=".36"/><stop offset=".40" stop-color="#fff" stop-opacity=".04"/>
        <stop offset=".72" stop-color="#1a1d22" stop-opacity=".10"/><stop offset="1" stop-color="#151719" stop-opacity=".33"/>
      </linearGradient>
      <linearGradient id="spool-rim-${index}" x2="1" y2="1">
        <stop stop-color="#f7f8f8"/><stop offset=".50" stop-color="#e3e5e4"/><stop offset="1" stop-color="#b8c0be"/>
      </linearGradient>
      <pattern id="spool-wire-${index}" width="1.9" height="8" patternUnits="userSpaceOnUse">
        <path d="M0 0v8" stroke="#182325" stroke-opacity=".17" stroke-width=".43"/>
      </pattern>
    </defs>
    <g transform="rotate(12 39 41)">
      <ellipse cx="53" cy="39" rx="11" ry="35" fill="url(#spool-rim-${index})" stroke="#bec5c2" stroke-width=".7"/>
      <path d="${filament}" fill="${winding}"/>
      <path d="${filament}" fill="url(#spool-wind-${index})"/>
      <path d="${filament}" fill="url(#spool-wire-${index})"/>
      <ellipse cx="26" cy="39" rx="13" ry="36" fill="#bfc6c3" stroke="#b0b9b5" stroke-width=".6"/>
      <ellipse cx="24" cy="39" rx="11.7" ry="35.3" fill="url(#spool-rim-${index})" stroke="#fbfcfc" stroke-width=".9"/>
      <path d="M24 12c2.4 0 4.4 4.2 5 9l-3 5-4-2-1-9zm-4 40 4-1 4 5-1 7-4 4-3-6z" fill="#aab4ae" opacity=".68"/>
      ${rfid === true ? '<g class="spool-rfid-mark" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="21.5" cy="18" r="1.35" fill="currentColor" stroke="none"/><path d="M24 15.2a4 4 0 0 1 0 5.6M26.7 12.8a7.5 7.5 0 0 1 0 10.4"/></g>' : ''}
      <ellipse cx="23.3" cy="39" rx="6.3" ry="12.2" fill="#c2cac5"/>
      <ellipse cx="23.5" cy="39" rx="4" ry="8.5" fill="#69746d"/>
      <path d="M17 16c-3.3 11.6-3.4 31.9-.4 44" fill="none" stroke="#fff" stroke-opacity=".65" stroke-width="1.25"/>
    </g>`;
  if (rfid === true) {
    svg.removeAttribute('aria-hidden');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', tr('Identification RFID'));
  }
  return svg;
}

/** Cartes que les onglets des modules commandent, avec le titre qui les nomme. */
const ACE_PANELS = [['ace-module-card', 'ace-model'], ['ace-filament-card', 'ace-filament-title']];

/** Affiche l’ACE et relie les formulaires aux commandes de la machine. */
export function createAce(command, refresh, request) {
  bindFilamentCatalogue();
  let presetsReady = false, dryingPending = false, selectedBoxId = null, selectedPrinter = null;
  // L’emplacement choisi dans la fenêtre bobine reste proposé en passant d’un module à l’autre.
  let spoolInitial, rememberedSlot = null;
  const spoolForm = $('spool-form'), spoolSave = $('spool-save');
  const dryForm = $('dry-form'), presetForm = $('presets-form'), relayButton = $('ace-relay-open');
  const endTime = new Intl.DateTimeFormat(locale, {timeZone, hour: '2-digit', minute: '2-digit'});
  const selector = $('ace-selector');
  /** Un onglet par module : le clic ou les flèches changent de module, comme une liste d’onglets. */
  function chooseBox(id, focus = false) {
    if (dryingPending || id === selectedBoxId) return;
    selectedBoxId = id;
    for (const dialog of ['spool-dialog', 'dry-dialog', 'confirm-dialog', 'filament-profile-dialog', 'filament-profile-create']) if ($(dialog).open) $(dialog).close();
    renderAce(workshopState.snapshot.printer);
    if (focus) selector.querySelector('[aria-selected="true"]')?.focus();
  }
  selector.onclick = (event) => {
    const tab = event.target.closest('[role="tab"]');
    if (tab && !tab.disabled) chooseBox(tab.dataset.box);
  };
  selector.onkeydown = (event) => {
    const tabs = [...selector.querySelectorAll('[role="tab"]')];
    const index = tabs.indexOf(document.activeElement);
    const next = {ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1}[event.key];
    if (index < 0 || next === undefined) return;
    event.preventDefault();
    chooseBox(tabs[(next + tabs.length) % tabs.length].dataset.box, true);
  };
  const lastDryingSettings = new Map();
  /** Conserve le boîtier choisi tant qu’il appartient à la machine sélectionnée. */
  function selectedBox() {
    const boxes = workshopState.snapshot?.printer?.boxes || [];
    if (selectedPrinter !== workshopState.selectedPrinter) {
      selectedPrinter = workshopState.selectedPrinter;
      selectedBoxId = rememberedSlot = null;
    }
    return boxes.find(box => String(box.box_id) === selectedBoxId) || boxes[0] || null;
  }
  /** Renvoie l’identifiant de l’ACE affiché pour cibler les commandes de bobines et de séchage. */
  function boxData() {
    return { box: selectedBox()?.box_id ?? 0 };
  }
  /** Rappelle, avec plusieurs modules, l’emplacement qui sera proposé dans la fenêtre bobine. */
  function updateSlotMemory() {
    const several = (workshopState.snapshot?.printer?.boxes || []).length > 1;
    $('ace-slot-memory').hidden = !several || rememberedSlot === null;
    set('ace-slot-memory', rememberedSlot === null ? '' : formatText('Emplacement {0} gardé en passant d’un module à l’autre', rememberedSlot));
  }
  /** Affiche les bobines et le séchage ; distingue la lecture RFID de la saisie manuelle. */
  function renderAce(p) {
    const box = selectedBox();
    const advice = workshopState.snapshot?.drying_advice?.[box?.box_id];
    const adviceKey = `cloud-page-drying-advice:${workshopState.selectedPrinter}:${box?.box_id}`;
    let until = 0;
    try { until = Number(localStorage.getItem(adviceKey)); } catch {}
    $('ace-drying-advice').hidden = !advice || until > Date.now();
    if (advice) {
      const text = $('ace-drying-advice-text');
      text.replaceChildren(
        node('strong', formatText('Séchage {0} conseillé.', advice.material)),
        ' ' + formatText('Humidité moyenne de {0} sur 15 min avec du {1} chargé, sensible à l’humidité.',
          fmt(advice.humidity, ' %'), advice.material),
      );
      set('ace-drying-prepare', formatText('Préparer {0} · {1} · {2}', advice.material,
        fmt(advice.temperature, ' °C'), fmt(advice.hours, ' h')));
      $('ace-drying-prepare').onclick = () => openDrying(advice);
      $('ace-drying-dismiss').onclick = () => {
        try { localStorage.setItem(adviceKey, String(Date.now() + 86400000)); } catch {}
        $('ace-drying-advice').hidden = true;
      };
    }
    const model = box?.model || tr(box ? 'Module ACE' : 'Aucun module ACE');
    set('ace-model', model);
    const picture = $('ace-illustration');
    picture.hidden = !box;
    if (box) {
      const src = '/imprimante-api/ui/icons/' + ({ 'ACE 2 Pro': 'ace2pro.png', 'ACE Pro': 'ace-pro.svg' }[box.model] || 'ace.svg');
      if (picture.dataset.illustration !== src) {
        picture.dataset.illustration = src;
        picture.onerror = () => {
          picture.onerror = null;
          picture.src = '/imprimante-api/ui/icons/ace.svg';
        };
        picture.src = src;
      }
    }
    const relayKnown = typeof box?.auto_feed === 'boolean';
    relayButton.disabled = !box || !p.printer_online || !relayKnown;
    relayButton.title = tr(!box ? 'Aucun module ACE détecté.' : !p.printer_online ? 'Hors ligne'
      : !relayKnown ? 'État inconnu' : '');
    set('ace-relay-open', tr(box?.auto_feed ? 'Désactiver' : 'Activer'));
    $('go-drying').disabled = $('go-spool').disabled = !box;
    const previous = selectedBoxId;
    selectedBoxId = box ? String(box.box_id) : null;
    if (previous !== null && previous !== selectedBoxId) {
      for (const id of ['spool-dialog', 'dry-dialog', 'confirm-dialog', 'filament-profile-dialog', 'filament-profile-create']) if ($(id).open) $(id).close();
    }
    selector.replaceChildren(...(p.boxes || []).map((entry, index) => {
      const tab = node('button', `ACE ${index + 1} · ${entry.model || tr('Non renseigné')}`);
      const current = String(entry.box_id) === selectedBoxId;
      Object.assign(tab, {type: 'button', tabIndex: current ? 0 : -1, disabled: dryingPending});
      tab.dataset.box = String(entry.box_id);
      tab.id = `ace-tab-${entry.box_id}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(current));
      tab.setAttribute('aria-controls', ACE_PANELS.map(([panel]) => panel).join(' '));
      const state = node('span', tr(!p.printer_online ? 'Hors ligne' : entry.drying?.is_drying ? 'Séchage' : 'Disponible'), 'atelier-status');
      state.classList.toggle('offline', !p.printer_online);
      state.dataset.state = entry.drying?.is_drying ? 'running' : '';
      tab.append(state);
      return tab;
    }));
    selector.hidden = (p.boxes || []).length < 2;
    // Les deux cartes montrent le module choisi : panneaux de l’onglet actif, nommés par lui et par leur titre.
    const activeTab = selector.hidden ? null : selector.querySelector('[aria-selected="true"]');
    for (const [panel, heading] of ACE_PANELS) {
      if (activeTab) $(panel).setAttribute('role', 'tabpanel');
      else $(panel).removeAttribute('role');
      $(panel).setAttribute('aria-labelledby', activeTab ? `${activeTab.id} ${heading}` : heading);
    }
    updateSlotMemory();
    renderDrying(box, p.printer_online);
    const status = $('ace-status');
    status.classList.toggle('offline', !box || !p.printer_online);
    status.dataset.state = box?.drying?.is_drying ? 'running' : '';
    set('ace-status', tr(!box ? 'Aucun module ACE détecté.' : !p.printer_online ? 'Hors ligne' :
      box.drying?.is_drying ? 'Séchage en cours' : 'Disponible'));
    if (!box) {
      $('spools').replaceChildren(node('p', tr('Aucun module ACE détecté.'), 'muted'));
      $('ace-stats').replaceChildren();
      $('ace-drying-bar').hidden = true;
      set('ace-drying-title', tr('Séchage'));
      set('ace-drying-remaining', '');
      set('ace-drying-state', '—');
      set('ace-loaded-count', '—');
      set('ace-spool-summary', '');
      set('ace-relay-state', '—');
      return;
    }
    const spools = box.spools || [];
    const loaded = spools.filter(spool => spool.spool_loaded === true).length;
    const loadedText = formatText(loaded === 1 ? '{0} bobine chargée' : '{0} bobines chargées', loaded);
    set('ace-loaded-count', formatText('{0} sur {1}', loaded, Math.max(spools.length, 4)));
    set('spool-dialog-count', loadedText);
    set('ace-spool-summary', loadedText + ' · ' + tr('RFID ou saisie manuelle'));
    if ($('spool-dialog').open) {
      updateSpoolActions();
      updateSpoolProfile();
    }
    set('ace-relay-state', tr(!relayKnown ? 'Inconnu' : box.auto_feed ? 'Activé' : 'Désactivé'));
    definition('ace-stats', [
      ['Humidité', measurement(box.humidity, ' %', box.measurement_freshness?.humidity)],
      ['Température', measurement(box.temperature, ' °C', box.measurement_freshness?.temperature)],
    ]);
    $('spools').replaceChildren(
      ...spools.map((spool, index) => {
        const row = node('article', null, 'ace-spool-row'),
          copy = node('div', null, 'ace-spool-copy'),
          identification = node('div', null, 'ace-spool-origin'),
          remaining = node('div', null, 'ace-spool-remaining'),
          loadedSpool = spool.spool_loaded !== false,
          edit = node('button', tr(!loadedSpool ? 'Configurer' : spool.rfid === true ? 'Voir' : 'Modifier'), 'atelier-control');
        const slotNumber = spool.display_slot ?? spool.slot;
        const variant = filamentVariant(spool);
        const winding = variant?.band ? [...spool.color, ...variant.band] : spool.color;
        const catalogueColor = spoolCatalogueColor(spool, 'filament-swatch');
        const swatch = catalogueColor?.swatch;
        const visual = swatch ?? (spool.spool_loaded === true
          ? spoolIllustration(winding, `ace-row-${index}`, false)
          : node('span', null, 'ace-spool-empty'));
        if (!swatch) visual.setAttribute('aria-hidden', 'true');
        const title = formatText('Emplacement {0}', slotNumber);
        const target = {
          printer: workshopState.selectedPrinter, box: box.box_id,
          slot: spool.local_slot ?? spool.slot, displaySlot: slotNumber,
        };
        const engaged = Number.isInteger(box.loaded_slot) && box.loaded_slot >= 0 && box.loaded_slot === (spool.local_slot ?? spool.slot) - 1;
        row.dataset.engaged = String(engaged);
        const name = node('div', null, 'ace-spool-name');
        if (!loadedSpool) name.append(node('span', tr('Vide'), 'muted'));
        else {
          // Une fiche associée (« PLA Basic ») est plus précise que le matériau générique (« PLA »).
          const identity = filamentProfileName(spool, target) || spool.material_type || tr('Non renseigné');
          const profile = node('button', identity, 'ace-profile-open');
          profile.type = 'button';
          profile.setAttribute('aria-label', title + ' · ' + identity);
          profile.setAttribute('aria-haspopup', 'dialog');
          profile.onclick = async () => {
            // La fiche rappelle la buse indiquée : on la relit juste avant de l’ouvrir.
            await readIndicatedNozzle(request, target.printer);
            openFilamentProfile(spool, target);
          };
          name.append(profile);
          if (engaged) name.append(node('span', tr('engagée'), 'engaged-spool'));
          const hex = spoolColors(spool.color)[0];
          const colour = catalogueColor?.name ?? (variant ? tr(variant.name) : hex
            ? '#' + spool.color.slice(0, 3).map(value => value.toString(16).padStart(2, '0')).join('').toUpperCase() : '');
          copy.append(name, node('span', [spool.brand || tr('Non renseigné'), colour].filter(Boolean).join(' · '), 'ace-spool-meta'));
        }
        if (!loadedSpool) copy.append(name);
        row.setAttribute('aria-label', title);
        for (const [group, label] of [[copy, 'Filament'], [identification, 'Identification'], [remaining, 'Reste']]) {
          group.setAttribute('role', 'group');
          group.setAttribute('aria-label', tr(label));
        }
        if (loadedSpool) {
          const detail = {
            missing: 'SKU RFID absent',
            unknown: 'SKU RFID inconnu du catalogue',
            ambiguous: 'SKU RFID ambigu',
          }[spool.filament_recognition];
          identification.append(
            identificationBadge('RFID', spool.rfid === true),
            identificationBadge('SKU', spool.filament_recognition === 'exact', detail),
          );
        } else identification.append(node('span', '—', 'muted'));
        if (loadedSpool && Number.isFinite(spool.remaining_percent)) {
          const progress = node('progress');
          progress.max = 100;
          progress.value = spool.remaining_percent;
          progress.dataset.state = spool.remaining_percent <= 15 ? 'low' : '';
          progress.setAttribute('aria-label', title + ' · ' + tr('Filament restant'));
          remaining.append(progress);
        }
        const percent = node('strong', loadedSpool ? fmt(spool.remaining_percent, ' %') : '—');
        if (loadedSpool && remainingFrozen([spool])) percent.title = tr(FROZEN_REMAINING);
        remaining.append(percent);
        edit.type = 'button';
        edit.onclick = () => openSpool(spool.local_slot || spool.slot);
        row.append(node('span', String(slotNumber), 'ace-spool-number'), visual, copy, identification, remaining, edit);
        const shortfall = p.filament_shortfalls?.find(item => item.slot === slotNumber);
        if (shortfall) row.append(node('p', formatText('Emplacement {0} : environ {1} g restants pour {2} g estimés.',
          shortfall.slot, fmt(shortfall.grams), fmt(shortfall.needed)), 'filament-shortfall'));
        return row;
      }),
      // #502 : le Cloud ne met le reste à jour qu’en fin d’impression ; une seule mention pour la liste.
      ...(remainingFrozen(spools) ? [node('p', tr(FROZEN_REMAINING), 'ace-remaining-note')] : []),
    );
    const dry = box.drying || {};
    const drying = typeof dry.is_drying === 'boolean' ? dry.is_drying : null;
    const progressKnown = drying === true && Number.isFinite(dry.total_duration) && dry.total_duration > 0 && Number.isFinite(dry.remaining_time);
    // Ligne « Séchage » : consigne, temps restant et heure de fin quand l’ACE fournit les durées.
    $('ace-drying-bar').hidden = !progressKnown;
    set('ace-drying-title', drying !== true ? tr('Séchage')
      : dry.target_temperature == null ? tr('Séchage en cours') : formatText('Séchage à {0}', fmt(dry.target_temperature, ' °C')));
    set('ace-drying-remaining', progressKnown ? '· ' + formatText('{0} restantes', mins(dry.remaining_time)) + ' · '
      + formatText('fin {0}', endTime.format(Date.now() + dry.remaining_time * 60000)) : '');
    set('ace-drying-state', progressKnown ? '' : tr(drying === true ? 'En cours' : drying === false ? 'Inactif' : 'Inconnu'));
    if (progressKnown) $('ace-drying-bar').value = Math.max(0, Math.min(100, 100 * (1 - dry.remaining_time / dry.total_duration)));
    if (!presetsReady) {
      presetsReady = true;
      $('preset-fields').replaceChildren(
        ...workshopState.snapshot.presets.map((pr, i) => {
          const fs = node('fieldset');
          fs.append(node('legend', formatText('Préréglage {0}', i + 1)));
          for (const [key, label] of [
            ['name', tr('Nom')],
            ['temperature', tr('Température (°C)')],
            ['hours', tr('Durée (heures)')],
            ['humidity_threshold', tr('Seuil d’humidité (%)')],
          ]) {
            const l = node('label', label),
              input = node('input');
            input.name = `${i}-${key}`;
            input.defaultValue = pr[key] ?? '';
            input.type = key === 'name' ? 'text' : 'number';
            input.required = key !== 'humidity_threshold';
            if (key !== 'name') {
              input.min = key === 'temperature' ? 35 : 1;
              input.max = {temperature: 70, hours: 24, humidity_threshold: 100}[key];
            }
            fs.append(l);
            l.append(input);
          }
          return fs;
        }),
      );
      $('dry-presets').replaceChildren(...workshopState.snapshot.presets.map((preset, index) => {
        const card = node('label', null, 'spool-slot-option');
        const radio = node('input');
        radio.type = 'radio';
        radio.name = 'dry-preset';
        radio.value = index;
        radio.onchange = () => {
          dryForm.elements.temperature.value = preset.temperature;
          dryForm.elements.hours.value = preset.hours;
          updateDryFields();
        };
        card.append(radio, node('strong', preset.name), node('small', `${preset.temperature} °C · ${preset.hours} h`));
        return card;
      }));
      updateDryFields();
    }
  }
  $('go-spool').onclick = () => openSpool(rememberedSlot ?? ((selectedBox()?.loaded_slot ?? -1) + 1 || 1));
  /** Associe les valeurs saisies aux préréglages sans émettre de commande. */
  function updateDryFields() {
    const temperature = Number(dryForm.elements.temperature.value), hours = Number(dryForm.elements.hours.value);
    const index = workshopState.snapshot?.presets?.findIndex(preset =>
      Number(preset.temperature) === temperature && Number(preset.hours) === hours);
    $('dry-presets').querySelectorAll('input').forEach((radio, position) => { radio.checked = position === index; });
    const printer = workshopState.snapshot?.printer, box = selectedBox();
    const drying = box?.drying?.is_drying;
    const blocked = !printer?.printer_online || typeof drying !== 'boolean' || dryingPending ||
      box?.drying_observation === 'pending';
    $('dry-start').disabled = blocked || !dryForm.elements.temperature.validity.valid || !dryForm.elements.hours.validity.valid;
    $('dry-stop').disabled = blocked;
    set('dry-start', drying === true ? formatText('Appliquer {0} °C · {1} h', temperature, hours) : tr('Démarrer le séchage'));
  }
  /** Calcule la progression et l’échéance seulement si l’ACE a fourni les durées. */
  function renderDrying(box, online) {
    const dry = box?.drying, active = dry?.is_drying;
    const progress = active === true && Number.isFinite(dry.remaining_time) && Number.isFinite(dry.total_duration) && dry.total_duration > 0;
    statusBadge('drying-state', tr(active === true ? 'Séchage en cours' : active === false
      ? 'Séchage inactif' : 'État du séchage inconnu'), typeof active === 'boolean' ? active : null);
    set('drying-detail', active === true
      ? formatText('Séchage à {0}', fmt(dry.target_temperature, ' °C'))
      : tr(active === false ? 'Aucun séchage en cours' : 'État du séchage inconnu'));
    const confirmation = {
      pending: box?.drying_action === 'stop' ? 'Demande d’arrêt envoyée' : 'Demande de séchage envoyée',
      confirmed: 'État du séchage confirmé par l’ACE',
      unconfirmed: 'État du séchage à vérifier',
    }[box?.drying_observation];
    $('drying-confirmation').hidden = !confirmation;
    set('drying-confirmation', confirmation ? tr(confirmation) : '');
    $('dry-remaining').hidden = $('dry-progress').hidden = !progress;
    if (progress) {
      set('dry-remaining', formatText('{0} restantes', mins(dry.remaining_time)));
      $('dry-progress').value = Math.max(0, Math.min(100, 100 * (1 - dry.remaining_time / dry.total_duration)));
    }
    definition('dry-measurements', [
      ['Température', fmt(box?.temperature, ' °C')],
      ['Humidité', fmt(box?.humidity, ' %')],
      ...(progress ? [['Fin prévue', endTime.format(Date.now() + dry.remaining_time * 60000)]] : []),
    ]);
    $('dry-stop').hidden = active !== true;
    updateDryFields();
    $('dry-edit-presets').disabled = !online;
  }
  /** Retient le dernier réglage accepté séparément pour chaque imprimante et boîtier. */
  async function startDrying(settings, question) {
    const target = workshopState.selectedPrinter, box = boxData();
    const result = await command('dry-start', { ...settings, ...box }, question);
    if (result) lastDryingSettings.set(`${target}:${box.box}`, settings);
  }
  /** Choisit le réglage en cours, le dernier accepté, puis le préréglage du filament chargé. */
  function dryingSettings() {
    const box = selectedBox(), dry = box?.drying;
    const known = lastDryingSettings.get(`${workshopState.selectedPrinter}:${boxData().box}`);
    const reported = {temperature: dry?.target_temperature, hours: Math.ceil(dry?.total_duration / 60)};
    const valid = Number.isInteger(reported.temperature) && reported.temperature >= 35 &&
      reported.temperature <= 70 && reported.hours >= 1 && reported.hours <= 24;
    if (valid && dry?.is_drying) return reported;
    if (known) return known;
    if (valid) return reported;
    const spool = box?.spools?.find((entry) => (entry.local_slot ?? entry.slot) === box.loaded_slot + 1);
    const material = String(spool?.material_type || '').trim().toUpperCase();
    return workshopState.snapshot?.presets?.find((entry) =>
      material && entry.name.toUpperCase().split('/').some((name) => name.trim() === material),
    ) || {
      temperature: Number($('dry-form').elements.temperature.defaultValue),
      hours: Number($('dry-form').elements.hours.defaultValue),
    };
  }
  /** Préremplit la fenêtre en gardant la confirmation de séchage habituelle. */
  function openDrying(settings) {
    dryForm.elements.temperature.value = settings.temperature;
    dryForm.elements.hours.value = settings.hours;
    updateDryFields();
    if (!$('dry-dialog').open) $('dry-dialog').showModal();
    dryForm.elements.temperature.focus({ preventScroll: true });
  }
  $('go-drying').onclick = () => openDrying(dryingSettings());
  relayButton.onclick = () => {
    const enabled = selectedBox()?.auto_feed;
    if (relayButton.disabled || typeof enabled !== 'boolean') return;
    command('auto-feed', { ...boxData(), enabled: !enabled },
      tr('Modifier le relais automatique des bobines ?'));
  };
  /** L’édition des préréglages reste dans la même fenêtre, avec retour du focus. */
  function editPresets(open) {
    presetForm.hidden = !open;
    $('dry-presets').hidden = $('dry-edit-presets').hidden = open;
    if (open) presetForm.querySelector('input')?.focus();
    else $('dry-edit-presets').focus();
  }
  $('dry-edit-presets').onclick = () => editPresets(true);
  $('dry-cancel-presets').onclick = () => { presetForm.reset(); editPresets(false); };
  $('dry-dialog').addEventListener('close', () => {
    presetForm.reset();
    presetForm.hidden = true;
    $('dry-presets').hidden = $('dry-edit-presets').hidden = false;
  });
  $('spool-color').oninput = () => {
    const value = $('spool-color').value;
    set('spool-color-value', value.toUpperCase());
    const color = [1, 3, 5].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16));
    $('spool-dialog-preview').replaceChildren(spoolIllustration(color, 'dialog', false));
  };
  /** Autorise l’enregistrement quand les valeurs manuelles diffèrent de la fiche ouverte. */
  function updateSpoolSave() {
    const {material, color} = spoolForm.elements;
    const rgb = [1, 3, 5].map(offset => Number.parseInt(color.value.slice(offset, offset + 2), 16));
    const variant = filamentVariant({material_type: material.value, color: rgb});
    $('spool-catalog-color').hidden = !variant;
    set('spool-catalog-color', variant ? tr(variant.name) : '');
    spoolSave.disabled = material.disabled || !material.value ||
      (material.value === spoolInitial?.material && color.value === spoolInitial?.color);
    // Un bouton grisé dit toujours pourquoi, juste à côté de lui.
    set('spool-save-reason', !spoolSave.disabled ? '' : tr(material.disabled
      ? 'Les données RFID viennent de la bobine : rien à enregistrer.'
      : 'Modifiez le matériau ou la couleur pour enregistrer.'));
  }
  const saveReason = node('p', null, 'muted');
  saveReason.id = 'spool-save-reason';
  $('spool-cancel').before(saveReason);
  $('spool-cancel').onclick = () => $('spool-dialog').close();
  /** Interdit les actions de filament pendant une impression ou une perte de connexion. */
  function updateSpoolActions() {
    const printer = workshopState.snapshot?.printer;
    const progress = printer?.feed_progress;
    const reason = !printer?.printer_online ? 'Hors ligne'
      : printer.job_in_progress ? 'Indisponible pendant une impression' : '';
    const active = progress?.phase === 'sent' || progress?.phase === 'running';
    const blocked = reason || (printer?.is_busy || active ? 'Imprimante occupée'
      : printer?.is_available !== true ? 'État de l’imprimante inconnu' : '');
    $('feed').disabled = $('retract').disabled = !!blocked;
    $('feed-finish').disabled = !!reason;
    const current = progress && progress.box_id === selectedBox()?.box_id ? progress : null;
    renderFeedProgress(current, printer);
    const retry = !blocked && current?.retry_allowed === true &&
      (current.phase === 'end_unseen' || current.phase === 'no_reaction' || current.error_code != null);
    set('feed', tr(retry && current.action === 'load' && current.slot === Number(spoolForm.elements.slot.value)
      ? 'Réessayer le chargement' : 'Charger'));
    set('retract', tr(retry && current.action === 'unload' ? 'Réessayer le retrait' : 'Retirer'));
    // Sans blocage, la ligne rappelle la règle d’une commande à la fois au lieu de disparaître.
    set('spool-action-state', tr(blocked || 'Une commande à la fois : l’ACE confirme chaque étape avant la suivante.'));
    $('spool-action-state').hidden = false;
    $('spool-action-state').dataset.state = blocked ? 'blocked' : 'hint';
  }
  /** Présente les observations du module, sans déduire la réussite d’un retour au repos. */
  function renderFeedProgress(progress, printer) {
    const phase = {
      sent: 'En attente de réaction',
      running: 'Machine occupée',
      ended: 'Retour au repos observé',
      end_unseen: 'Fin non observée',
      no_reaction: 'Aucune réaction observée',
    }[progress?.phase];
    const status = [];
    const details = [];
    if (phase) {
      status.push(tr(progress.action === 'load' ? 'Chargement du filament' : 'Retrait du filament'));
      if (Number.isInteger(progress.slot)) status.push(formatText('Emplacement {0} du module', progress.slot));
      status.push(tr(phase));
      if (Number.isInteger(progress.error_code)) status.push(formatText('Erreur machine {0}', progress.error_code));
      const reports = progress.reports || [];
      const steps = reports.map(row => row.feed_status?.current_status).filter(Number.isInteger);
      if (steps.length) details.push(formatText('Étapes signalées : {0}', steps.join(' → ')));
      const slot = reports.at(-1)?.loaded_slot;
      if (slot === -1) details.push(tr('Aucun emplacement engagé'));
      else if (Number.isInteger(slot) && slot >= 0 && slot < 4)
        details.push(formatText('Emplacement engagé sur le module : {0}', slot + 1));
      if (printer.printer_online && Number.isFinite(printer.curr_nozzle_temp))
        details.push(formatText('Buse : {0}', measurement(printer.curr_nozzle_temp, ' °C', printer.measurement_freshness?.curr_nozzle_temp)));
      if (Number.isFinite(progress.nozzle_target_left))
        details.push(formatText('Consigne de buse restante : {0}', fmt(progress.nozzle_target_left, ' °C')));
    }
    // Ne pas répéter l’annonce vocale à chaque mesure de température.
    const summary = status.join(' · ');
    if ($('spool-feed-status').textContent !== summary) set('spool-feed-status', summary);
    set('spool-feed-details', details.join(' · '));
    $('spool-feed-details').hidden = !details.length;
  }
  spoolForm.addEventListener('input', event => {
    if (event.target.name !== 'slot') updateSpoolSave();
  });
  spoolForm.onsubmit = async (e) => {
    e.preventDefault();
    if (spoolSave.disabled) return;
    const d = Object.fromEntries(new FormData(e.target));
    if (!d.material) {
      message(tr('Choisissez un matériau compatible avant d’enregistrer cette bobine.'), true);
      return;
    }
    const result = await command(
      'slot',
      { ...d, ...boxData() },
      tr('Enregistrer ce matériau et cette couleur dans l’ACE ?'),
    );
    if (result && spoolForm.elements.slot.value === d.slot) fillSpool(d.slot);
  };
  /** Avertit, sans bloquer, quand un filament abrasif se charge avec une buse indiquée en laiton. */
  async function abrasiveWarning() {
    const selection = selectedSpoolProfile();
    if (!selection || !isAbrasive(spoolProfile(selection.spool, selection.target))) return '';
    const nozzle = await readIndicatedNozzle(request, selection.target.printer);
    return nozzle?.material === 'brass'
      ? tr('Attention : ce filament est abrasif et la buse indiquée est en laiton, qui s’use vite. Vous pouvez quand même continuer.') + ' '
      : '';
  }
  for (const [id, action, extra, question] of [
    ['feed', 'feed', {}, tr('Charger le filament sélectionné ?')],
    ['feed-finish', 'feed', { finish: true }, tr('Terminer le chargement ?')],
    ['retract', 'retract', {}, tr('Retirer le filament sélectionné ?')],
  ])
    $(id).onclick = async () => {
      const data = { ...boxData(), slot: $('spool-form').elements.slot.value, ...extra };
      const warning = action === 'feed' && !extra.finish ? await abrasiveWarning() : '';
      return command(action, data, warning + question);
    };
  dryForm.oninput = updateDryFields;
  dryForm.onsubmit = async (e) => {
    e.preventDefault();
    if ($('dry-start').disabled) return;
    const settings = Object.fromEntries(new FormData(dryForm));
    dryingPending = true;
    updateDryFields();
    try {
      const box = selectedBox();
      const preset = workshopState.snapshot?.presets?.find(entry =>
        Number(entry.temperature) === Number(settings.temperature) && Number(entry.hours) === Number(settings.hours));
      const updating = box?.drying?.is_drying === true;
      await startDrying(settings, {
        title: tr(updating ? 'Modifier le séchage ?' : 'Démarrer le séchage ?'),
        label: tr(updating ? 'Modifier le séchage' : 'Démarrer le séchage'),
        text: formatText('{0} va sécher les bobines à {1} °C pendant {2} h.',
          box?.model || tr('Module ACE'), settings.temperature, settings.hours),
        note: [preset && formatText('Préréglage {0}.', preset.name),
          tr('Le séchage peut être arrêté à tout moment.')].filter(Boolean).join(' '),
      });
    } finally {
      dryingPending = false;
      updateDryFields();
    }
  };
  $('dry-stop').onclick = async () => {
    if ($('dry-stop').disabled) return;
    dryingPending = true;
    updateDryFields();
    try {
      await command('dry-stop', boxData(), tr('Arrêter le séchage du module sélectionné ?'));
    } finally {
      dryingPending = false;
      updateDryFields();
    }
  };
  $('presets-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target),
      presets = Array.from({ length: 4 }, (_, i) =>
        Object.fromEntries(['name', 'temperature', 'hours', 'humidity_threshold'].map((k) => [k, f.get(`${i}-${k}`)])),
      );
    const d = await command('presets', { presets });
    if (d) {
      presetsReady = false;
      await refresh();
      editPresets(false);
    }
  };
  /** Consulte la bobine du dernier relevé au clic, car elle peut changer avec la fenêtre ouverte. */
  function selectedSpoolProfile() {
    const box = selectedBox();
    const slot = Number(spoolForm.elements.slot?.value);
    const spool = box?.spools?.find(entry => (entry.local_slot ?? entry.slot) === slot);
    if (spool?.spool_loaded !== true) return null;
    return {spool, target: {
      printer: workshopState.selectedPrinter, box: box.box_id, slot,
      displaySlot: spool.display_slot ?? spool.slot,
    }};
  }

  /** Le libellé explicite indique si la bobine dispose déjà d’une fiche. */
  function updateSpoolProfile() {
    const selection = selectedSpoolProfile();
    const button = $('spool-profile-open');
    button.hidden = !selection;
    if (selection) button.textContent = filamentProfileAction(selection.spool, selection.target);
  }

  $('spool-profile-open').onclick = async () => {
    const selection = selectedSpoolProfile();
    // La fiche rappelle la buse indiquée : on la relit juste avant de l’ouvrir.
    if (selection) await readIndicatedNozzle(request, selection.target.printer);
    if (selection) openFilamentProfile(selection.spool, selection.target);
  };
  for (const id of ['filament-profile-dialog', 'filament-profile-create'])
    $(id).addEventListener('close', updateSpoolProfile);

  /** Préremplit la fiche du numéro local, y compris un emplacement absent de la télémétrie. */
  function fillSpool(slot) {
    const form = spoolForm,
      data = selectedBox()?.spools?.find((s) => Number(s.local_slot || s.slot) === Number(slot)) || {};
    form.elements.slot.value = String(slot);
    const material = form.elements.material;
    const editable = workshopState.snapshot?.printer?.editable_materials;
    if (Array.isArray(editable) && editable.every(value => typeof value === 'string'))
      material.replaceChildren(...editable.map(value => new Option(value, value)));
    for (const option of [...material.options]) if (option.dataset.detected) option.remove();
    if (data.material_type && ![...material.options].some((o) => o.value === data.material_type)) {
      const option = new Option(data.material_type + tr(' (détecté)'), data.material_type);
      option.dataset.detected = 'true';
      option.disabled = true;
      material.add(option);
    }
    material.value = data.material_type || 'PLA';
    form.elements.color.value =
      '#' +
      (data.color || [150, 150, 150])
        .slice(0, 3)
        .map((v) =>
          Math.max(0, Math.min(255, Number(v) || 0))
            .toString(16)
            .padStart(2, '0'),
        )
        .join('');
    set('spool-color-value', form.elements.color.value.toUpperCase());
    const automatic = data.rfid === true;
    form.elements.material.disabled = automatic;
    form.elements.color.disabled = automatic;
    $('spool-material-edit').hidden = $('spool-color-edit').hidden = automatic;
    $('spool-material-read').hidden = $('spool-color-read').hidden = !automatic;
    set('spool-origin', '· ' + tr(automatic ? 'lu sur la puce' : 'saisie manuelle'));
    updateSpoolProfile();
    set('spool-material-value', data.material_type || '—');
    set('spool-color-read-value', form.elements.color.value.toUpperCase());
    set('spool-remaining', fmt(data.remaining_percent, ' %'));
    $('spool-remaining-progress').hidden = !Number.isFinite(data.remaining_percent);
    $('spool-remaining-progress').value = data.remaining_percent ?? 0;
    $('spool-remaining-progress').dataset.state = data.remaining_percent <= 15 ? 'low' : '';
    $('spool-remaining-note').hidden = !remainingFrozen([data]);
    set('spool-action-title', formatText('Chargement · emplacement {0}', slot));
    rememberedSlot = Number(slot);
    updateSlotMemory();
    set('spool-selected-state', selectedBox()?.loaded_slot === Number(slot) - 1 ? tr('Bobine engagée') : '');
    // La fiche indique la couleur de base, même si la liste représente plusieurs composantes.
    $('spool-dialog-preview').replaceChildren(spoolIllustration(data.color?.slice(0, 3), 'dialog', automatic));
    set('spool-rfid-note', tr(automatic
      ? 'RFID reconnu. Matériau et couleur sont lus sur la bobine.'
      : data.rfid === false
        ? 'Réglage manuel de la bobine. Matériau et couleur modifiables.'
        : 'Statut RFID inconnu. Les champs restent modifiables.'));
    $('spool-rfid-note').hidden = false;
    $('spool-rfid-note').dataset.state = automatic ? 'normal' : data.rfid === false ? 'manual' : 'unknown';
    spoolInitial = { material: material.value, color: form.elements.color.value };
    updateSpoolSave();
    updateSpoolActions();
  }
  /** Ouvre les données du numéro local de bobine et place le focus sur sa sélection. */
  function openSpool(slot) {
    const box = selectedBox();
    $('spool-slot-options').replaceChildren(...[1, 2, 3, 4].map(number => {
      const data = box?.spools?.find(spool => Number(spool.local_slot ?? spool.slot) === number);
      const label = node('label', null, 'spool-slot-option');
      const input = node('input');
      input.type = 'radio';
      input.name = 'slot';
      input.value = String(number);
      const dot = node('span', null, 'spool-slot-dot');
      dot.setAttribute('aria-hidden', 'true');
      dot.style.backgroundColor = spoolColors(data?.color)[0] || 'transparent';
      const title = data?.spool_loaded === false || !data ? tr('vide') : data.material_type || tr('Non renseigné');
      label.append(input, dot, node('span', number + ' · ' + title));
      return label;
    }));
    fillSpool(slot);
    if (!$('spool-dialog').open) $('spool-dialog').showModal();
    spoolForm.querySelector('[name=slot]:checked')?.focus({ preventScroll: true });
  }
  $('spool-slot-options').onchange = (e) => fillSpool(e.target.value);

  return { selectedBox, boxData, renderAce };
}
