import { indicatedNozzle, nozzleMaterials } from './workshop-nozzle-state.mjs';
import { workshopState } from './workshop-state.mjs';
import { $, FROZEN_REMAINING, fmt, formatText, node, remainingFrozen, set, tr } from './workshop-ui.mjs';

import { communityFilamentVariants, filamentSwatchAppearance, manufacturerProfiles, officialPlaBasicVariants } from './filament-profiles-data.mjs';

const catalogueVariants = new Map(officialPlaBasicVariants.map(variant => [variant.sku, variant]));
for (const variant of communityFilamentVariants) {
  catalogueVariants.set(variant.sku, {...catalogueVariants.get(variant.sku), ...variant});
}

/** Retrouve le rendu public exact d’une bobine quand sa variante figure au catalogue. */
function spoolCatalogueVariant(spool) {
  const variant = catalogueVariants.get(spool.filament_sku);
  if (spool.spool_loaded === true && spool.rfid === true && variant?.profile === spool.filament_profile)
    return variant;
}

/** Réunit le nom de couleur et la pastille de la même variante publique. */
export function spoolCatalogueColor(spool, className) {
  const variant = spoolCatalogueVariant(spool);
  return variant ? {name: variant.color, swatch: catalogueSwatch(variant, className)} : null;
}

const storageKey = 'cloud-page-custom-filaments';
const scalarFields = ['density', 'flow', 'minNozzle'];
const rangeFields = ['nozzle', 'bed', 'drying', 'hours', 'speed'];

/** Vérifie une fiche locale et réserve la source aux liens HTTPS ordinaires. */
function validateProfile(data) {
  if (!data || typeof data.name !== 'string' || !data.name.trim() || data.name.length > 100 ||
      typeof data.url !== 'string' || data.url.length > 500) throw new TypeError();
  const url = new URL(data.url);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new TypeError();
  const profile = {name: data.name.trim(), url: url.href};
  if (data.type != null) {
    if (typeof data.type !== 'string' || !data.type.trim() || data.type.length > 80) throw new TypeError();
    profile.type = data.type.trim();
  }
  for (const key of scalarFields) {
    if (data[key] == null) continue;
    if (!Number.isFinite(data[key]) || data[key] <= 0) throw new TypeError();
    profile[key] = data[key];
  }
  for (const key of rangeFields) {
    if (data[key] == null) continue;
    const values = data[key];
    if (!Array.isArray(values) || values.length !== 2 ||
        !values.every(value => Number.isFinite(value) && value > 0) || values[0] > values[1]) throw new TypeError();
    profile[key] = values;
  }
  return profile;
}

/** Récupère aussi les fiches personnelles importées avant l’ajout des associations. */
function readCustomProfiles() {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || '[]');
    const profiles = Array.isArray(data) ? data : data.profiles;
    return {
      profiles: profiles.slice(0, 100).map(validateProfile),
      assignments: Array.isArray(data.assignments) ? data.assignments : [],
    };
  } catch {
    return {profiles: [], assignments: []};
  }
}

/** Conserve la palette rapportée par l’ACE comme indice lors d’un changement de bobine. */
function spoolPalette(spool) {
  const colors = Array.isArray(spool.color) ? spool.color : [];
  const hex = [];
  for (let i = 0; i + 2 < colors.length; i += 3) {
    const rgb = colors.slice(i, i + 3);
    if (rgb.every(value => Number.isInteger(value) && value >= 0 && value <= 255))
      hex.push('#' + rgb.map(value => value.toString(16).padStart(2, '0')).join('').toUpperCase());
  }
  return hex;
}

/** Garde les valeurs et leur libellé associés dans les listes descriptives. */
function item(label, value) {
  const pair = node('div'), detail = node('dd');
  // Une valeur peut être un élément (pastille, jauge, badge) : textContent l’aplatirait.
  detail.append(value);
  pair.append(node('dt', tr(label)), detail);
  return pair;
}

/** Pastilles de couleur suivies du code, pour lire la teinte sans déchiffrer l’hexadécimal. */
function colorValue(hex) {
  if (!hex.length) return '—';
  const value = node('span', null, 'filament-colors');
  for (const color of hex) {
    const swatch = node('span', null, 'filament-swatch');
    swatch.style.setProperty('--swatch', color);
    value.append(swatch);
  }
  value.append(node('span', hex.join(' · '), 'muted'));
  return value;
}

const finishLabels = {
  clear: 'Transparent',
  marble: 'Marbré',
  galaxy: 'Pailleté',
  'glow-blue': 'Halo bleu',
  'glow-green': 'Halo vert',
  matte: 'Mat',
  unknown: 'Couleur inconnue',
};

/** Partage l’aspect et l’infobulle entre le catalogue, la fiche et les bobines. */
function catalogueSwatch(variant, className) {
  const {color, approximate, finish, halo} = filamentSwatchAppearance(variant);
  const swatch = node('span', null, className + ' filament-catalogue-chip');
  swatch.dataset.finish = finish;
  if (color) swatch.style.setProperty('--swatch', color);
  if (halo) swatch.style.setProperty('--swatch-halo', halo);
  const source = color ? tr(approximate ? 'Couleur approchée' : 'Couleur officielle') : '';
  const label = finishLabels[finish];
  swatch.title = [source, label && tr(label)].filter(Boolean).join(' · ');
  swatch.setAttribute('role', 'img');
  swatch.setAttribute('aria-label', swatch.title);
  return swatch;
}

/** Restant en pourcentage avec sa jauge ; une jauge faible prend la couleur d’alerte. */
function remainingValue(percent, frozen = false) {
  if (!Number.isFinite(percent)) return '—';
  const value = node('span', null, 'filament-remaining');
  const progress = node('progress');
  progress.max = 100;
  progress.value = Math.max(0, Math.min(100, percent));
  progress.dataset.state = percent <= 20 ? 'due' : 'ok';
  progress.setAttribute('aria-hidden', 'true');
  value.append(node('span', fmt(percent, ' %')), progress);
  if (frozen) value.append(node('small', tr(FROZEN_REMAINING), 'filament-remaining-note'));
  return value;
}

/** Dit que la ligne est le matériau CONSEILLÉ par le fabricant, et rappelle la buse indiquée dans l’atelier. */
function nozzleAdvice(profile) {
  const indicated = indicatedNozzle();
  return tr(profile.nozzleMaterial) + ' ' + tr('(conseillé par le fabricant)') +
    (indicated ? ' · ' + formatText('buse indiquée : {0}', tr(nozzleMaterials[indicated.material])) : '');
}

const KEY_FACTS = new Set(['Buse', 'Plateau', 'Vitesse d’impression', 'Débit volumique maximal']);

/** En-tête produit : la fenêtre dit d’abord de quel filament il s’agit, puis d’où vient la bobine. */
function showIdentity(spool, hex, product, variant) {
  const body = $('filament-profile-dialog').querySelector('.filament-profile-body');
  let identity = $('filament-profile-identity');
  if (!identity) {
    identity = node('section', null, 'filament-identity');
    identity.id = 'filament-profile-identity';
    body.prepend(identity);
  }
  const swatch = variant ? catalogueSwatch(variant, 'filament-identity-swatch')
    : node('span', null, 'filament-identity-swatch');
  if (!variant) {
    if (hex[0]) swatch.style.setProperty('--swatch', hex[0]);
    else swatch.dataset.unknown = 'true';
  }
  const text = node('div', null, 'filament-identity-text');
  text.append(node('strong', product));
  if (!spool && variant) text.append(node('span', variant.sku, 'muted'));
  identity.replaceChildren(swatch, text);
  if (spool) {
    const rfid = node('span', tr(spool.rfid === true ? 'RFID reconnu' : spool.rfid === false
      ? 'Configuration manuelle' : 'Inconnu'), 'atelier-count');
    rfid.dataset.state = spool.rfid === true ? 'ok' : 'unknown';
    identity.append(rfid);
  }
}

/** Affiche la bobine lue par l’ACE, puis les valeurs d’impression et de séchage de la fiche. */
function showProfile(spool, title, hex, name, profile, personal, variant = null) {
  set('filament-slot-title', title);
  set('filament-profile-reference', formatText(personal ? 'Fiche personnelle « {0} »' : 'Valeurs du fabricant pour {0}', name));
  $('filament-slot-title').closest('section').hidden = !spool;
  showIdentity(spool, hex, name, variant);
  let catalogueColor = null;
  if (variant) {
    const swatch = catalogueSwatch(variant, 'filament-swatch');
    const code = variant.halo ? null : variant.hex ?? variant.approximateHex;
    const label = swatch.title;
    catalogueColor = node('span', null, 'filament-colors');
    catalogueColor.append(swatch, node('span', label, 'muted'));
    if (code) {
      // L’infobulle générale se ferme quand le pointeur quitte un élément, même si la pastille a le focus.
      const tooltip = node('span', code, 'help-bubble filament-color-tooltip');
      tooltip.id = 'filament-color-tooltip';
      tooltip.setAttribute('role', 'tooltip');
      swatch.removeAttribute('title');
      swatch.setAttribute('aria-describedby', tooltip.id);
      swatch.tabIndex = 0;
      catalogueColor.append(tooltip);
    }
  }
  const reading = $('filament-profile-reading');
  if (spool) {
    const remaining = item('Filament restant', remainingValue(spool.remaining_percent, remainingFrozen([spool])));
    remaining.dataset.wide = 'true';
    reading.replaceChildren(
      item('Matériau', spool.material_type || '—'),
      item('Couleur du filament', catalogueColor ?? colorValue(hex)),
      remaining,
    );
  } else {
    reading.replaceChildren();
  }
  const catalogueEntry = spool ? null : variant;
  const source = $('filament-profile-source');
  source.href = catalogueEntry?.url ?? (catalogueEntry?.productId ? profile.url + '?variant=' + catalogueEntry.productId : profile.url);
  const communitySource = $('filament-profile-community-source');
  const communityUrl = catalogueEntry?.id ? 'https://3dfilamentprofiles.com/filament/details/' + catalogueEntry.id
    : profile.communityVariants?.[hex.join(' · ').toUpperCase()] || profile.profileSource;
  communitySource.hidden = !communityUrl;
  if (communityUrl) communitySource.href = communityUrl;
  else communitySource.removeAttribute('href');
  const datasheet = $('filament-profile-datasheet');
  datasheet.hidden = !profile.datasheet;
  if (profile.datasheet) datasheet.href = profile.datasheet;
  else datasheet.removeAttribute('href');
  source.textContent = tr(personal ? 'Source de la fiche' : 'Fiche fabricant');
  const range = ([min, max], unit) => fmt(min) + '–' + fmt(max, unit);
  // Même présentation pour toutes les fiches : une valeur inconnue garde sa ligne et le dit, sans chiffre inventé.
  // Les lignes « optionnelles » (SKU, masse nominale…) n’existent que pour une variante précise : elles restent masquées.
  const missingText = personal ? 'Non renseigné dans cette fiche' : 'Non publié par le fabricant';
  const fill = (id, values) => {
    const shown = values.filter(([, value, optional]) => !(optional && value == null));
    // Les quatre réglages qu’on recopie dans le slicer passent devant, en tuiles.
    const ranked = [...shown.filter(([label]) => KEY_FACTS.has(label)), ...shown.filter(([label]) => !KEY_FACTS.has(label))];
    $(id).replaceChildren(...ranked.map(([label, value]) => {
      const pair = item(label, value ?? tr(missingText));
      if (value == null) pair.dataset.missing = 'true';
      if (KEY_FACTS.has(label)) pair.dataset.key = 'true';
      return pair;
    }));
    $(id).closest('section').hidden = !shown.length;
  };
  fill('filament-profile-facts', [
    ['Matériau', !spool ? profile.material : null, true],
    ['Buse', profile.nozzle && range(profile.nozzle, ' °C')],
    ['Plateau', profile.bed && range(profile.bed, ' °C')],
    ['Vitesse d’impression', profile.speed && range(profile.speed, ' mm/s')],
    ['Débit volumique maximal', profile.flow == null ? null : fmt(profile.flow, ' mm³/s')],
    ['Type', profile.type],
    ['SKU fabricant', catalogueEntry?.sku, true],
    ['Couleur du filament', spool ? null : catalogueColor, true],
    ['Masse nominale', catalogueEntry?.weight ? fmt(catalogueEntry.weight, ' g') : null, true],
    ['Diamètre minimal de buse', profile.minNozzle == null ? null : fmt(profile.minNozzle, ' mm')],
    ['Matériau de la buse', profile.nozzleMaterial ? nozzleAdvice(profile) : null],
    ['Densité', profile.density == null ? null : new Intl.NumberFormat(document.documentElement.lang,
      {maximumFractionDigits: 3}).format(profile.density) + ' g/cm³'],
  ]);
  // Le wiki et les fiches donnent la durée de séchage en heures : elle rejoint sa température.
  fill('filament-profile-drying', [
    ['Température', profile.drying && range(profile.drying, ' °C')],
    ['Durée', profile.hours && range(profile.hours, ' h')],
  ]);
  const properties = profile.properties ?? {};
  // Les fiches publient jusqu’à deux décimales (18,77 kJ/m²) : on ne les arrondit pas. Sans tolérance publiée, la valeur s’affiche seule.
  const exact = value => new Intl.NumberFormat(document.documentElement.lang, {maximumFractionDigits: 2}).format(value);
  const withTolerance = (value, unit) => value == null ? null
    : Array.isArray(value) ? exact(value[0]) + ' ± ' + exact(value[1]) + tr(unit) : exact(value) + tr(unit);
  const degrees = value => value == null ? null : exact(value) + tr(' °C');
  fill('filament-profile-properties', [
    ['Température de transition vitreuse', degrees(properties.glassTransition)],
    ['Température de fusion', degrees(properties.melting)],
    ['Température de ramollissement Vicat', degrees(properties.vicat)],
    ['Température de fléchissement sous charge (0,45 MPa)', degrees(properties.heatDeflection)],
    ['Résistance à la traction', withTolerance(properties.tensile, ' MPa')],
    ['Allongement à la rupture', withTolerance(properties.elongation, ' %')],
    ['Résistance à la flexion', withTolerance(properties.bending, ' MPa')],
    ['Résistance au choc Izod', withTolerance(properties.impact, ' kJ/m²')],
  ]);
  const orientation = tr('Résistances mesurées sur des pièces imprimées à plat (orientation X-Y).');
  const propertyNote = $('filament-profile-properties').parentElement.querySelector('.filament-band-note');
  propertyNote.textContent = profile.propertiesCondition ? orientation + ' ' + tr(profile.propertiesCondition) : orientation;
  $('filament-profile-dialog').showModal();
}

/** Met en évidence le texte recherché sans interpréter le nom comme du HTML. */
function highlight(text, query) {
  const index = query ? text.toLocaleLowerCase().indexOf(query) : -1;
  if (index < 0) return [text];
  return [text.slice(0, index), node('mark', text.slice(index, index + query.length)), text.slice(index + query.length)];
}

/** Les fiches restent consultables sans avoir chargé la matière dans l’ACE. */
export function bindFilamentCatalogue() {
  const dialog = $('filament-catalogue-dialog');
  const search = $('filament-catalogue-search');
  const list = $('filament-catalogue-list');
  const exportButton = $('filament-profile-export');
  const restoreInput = $('filament-profile-restore');
  exportButton.onclick = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(readCustomProfiles())], {type:'application/json'}));
    const link = node('a');
    link.href = url;
    link.download = 'fiches-filament-personnelles.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  restoreInput.onchange = async () => {
    const file = restoreInput.files[0];
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw new TypeError();
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data?.profiles) || data.profiles.length > 100 ||
          !Array.isArray(data.assignments) || data.assignments.length > 400) throw new TypeError();
      const profiles = data.profiles.map(validateProfile);
      const names = new Set(profiles.map(profile => profile.name));
      if (names.size !== profiles.length) throw new TypeError();
      const assignments = data.assignments.map(({position, signature, name}) => {
        if (typeof position !== 'string' || position.length > 256 ||
            typeof signature !== 'string' || signature.length > 512 || !names.has(name)) throw new TypeError();
        return {position, signature, name};
      });
      if (!dialog.open || restoreInput.files[0] !== file ||
          !window.confirm(tr('Remplacer les fiches personnelles de ce navigateur ?'))) return;
      localStorage.setItem(storageKey, JSON.stringify({profiles, assignments}));
      set('filament-profile-transfer-state', tr('Fiches personnelles restaurées'));
    } catch {
      set('filament-profile-transfer-state', tr('Import impossible. Vérifiez le fichier et le stockage du navigateur.'));
    } finally {
      if (restoreInput.files[0] === file) restoreInput.value = '';
    }
  };
  const render = () => {
    const query = search.value.trim().toLocaleLowerCase();
    const all = [...catalogueVariants.values()];
    const rows = all
      .filter(({profile, color, sku}) => [profile, color, sku].some(value => value.toLocaleLowerCase().includes(query)))
      .sort((left, right) => left.profile.localeCompare(right.profile) || left.color.localeCompare(right.color));
    renderRanges(all, rows);
    const groups = Map.groupBy(rows.filter(variant => !range || variant.profile === range), variant => variant.profile);
    list.replaceChildren(...[...groups].map(([profile, items]) => {
      const group = node('li', null, 'catalogue-group');
      const heading = node('p', null, 'catalogue-group-title');
      heading.append(node('b', profile), node('span', items.length === 1 ? tr('1 référence') : formatText('{0} références', items.length)));
      const entries = node('ul', null, 'catalogue-entries');
      entries.append(...items.map(variant => {
        const entry = node('li');
        const name = variant.profile + ' · ' + variant.color;
        const button = node('button', null, 'catalogue-entry');
        button.type = 'button';
        // Le nom accessible garde la gamme, absente du libellé visible regroupé sous son titre.
        const swatch = catalogueSwatch(variant, 'catalogue-swatch');
        swatch.setAttribute('aria-hidden', 'true');
        button.title = [name, variant.sku, swatch.title].join(' · ');
        button.setAttribute('aria-label', name + ' · ' + variant.sku);
        button.setAttribute('aria-description', swatch.title);
        const label = node('span', null, 'catalogue-name');
        label.append(...highlight(variant.color, query));
        button.append(swatch, label, node('code', variant.sku), node('span', '›', 'catalogue-chevron'));
        button.onclick = () => showProfile(null, '', [], name, manufacturerProfiles[variant.profile], false, variant);
        entry.append(button);
        return entry;
      }));
      group.append(heading, entries);
      return group;
    }));
    set('filament-catalogue-count', formatText('{0} références', rows.length));
    $('filament-catalogue-empty').hidden = rows.length > 0;
  };
  let range = '';
  /** Pastilles de gamme créées ici pour laisser intact le gabarit partagé de la fenêtre. */
  const ranges = node('div', null, 'catalogue-ranges');
  ranges.setAttribute('role', 'group');
  ranges.setAttribute('aria-label', tr('Gamme'));
  const count = node('span', null, 'muted');
  count.id = 'filament-catalogue-count';
  const close = dialog.querySelector('.dialog-close');
  close.before(count);
  close.after(search.closest('label'));
  const empty = node('p', tr('Aucune référence ne correspond à cette recherche.'), 'catalogue-empty');
  empty.id = 'filament-catalogue-empty';
  list.before(ranges);
  list.after(empty);
  function renderRanges(all, rows) {
    const totals = Map.groupBy(rows, variant => variant.profile);
    const names = [...new Set(all.map(variant => variant.profile))].sort((a, b) => a.localeCompare(b));
    ranges.replaceChildren(...[['', rows.length], ...names.map(name => [name, totals.get(name)?.length || 0])].map(([name, total]) => {
      const chip = node('button', name || tr('Toutes'), 'catalogue-range');
      chip.type = 'button';
      chip.setAttribute('aria-pressed', String(range === name));
      chip.append(node('span', String(total)));
      chip.disabled = !total && range !== name;
      chip.onclick = () => { range = name; render(); };
      return chip;
    }));
  }
  search.addEventListener('input', render);
  $('filament-catalogue-open').onclick = () => {
    search.value = '';
    range = '';
    render();
    dialog.showModal();
  };
}

/** Résout aussi les associations personnelles pour proposer la même action depuis les deux fenêtres. */
function profileSelection(spool, {printer, box, slot}) {
  const hex = spoolPalette(spool);
  const position = JSON.stringify([printer, box, slot]);
  // Le restant varie avec l’impression et ne fait donc pas partie de l’identité.
  const signature = JSON.stringify([spool.material_type, hex, spool.rfid, spool.spool_loaded]);
  const reference = spool.filament_profile;
  if (spool.spool_loaded !== false && spool.rfid === true && Object.hasOwn(manufacturerProfiles, reference))
    return {hex, position, signature, name: reference, profile: manufacturerProfiles[reference], personal: false};

  const saved = readCustomProfiles();
  const assignment = saved.assignments.find(entry => entry?.position === position && entry.signature === signature);
  const profile = saved.profiles.find(entry => entry.name === assignment?.name);
  return {hex, position, signature, name: profile?.name, profile, personal: true};
}

/** Un filament abrasif est un filament dont la fiche réclame une buse en acier trempé. */
export const isAbrasive = profile => profile?.nozzleMaterial === 'Acier trempé';

/** Fiche (RFID ou personnelle) d’une bobine de l’ACE, ou undefined sans fiche. */
export function spoolProfile(spool, position) {
  return profileSelection(spool, position).profile;
}

/** Vrai si une bobine abrasive est chargée dans l’un des modules de l’imprimante choisie. */
export function abrasiveSpoolLoaded() {
  const printer = workshopState.selectedPrinter;
  return (workshopState.snapshot?.printer?.boxes ?? []).some(box => (box.spools ?? []).some(spool =>
    spool.spool_loaded === true &&
    isAbrasive(spoolProfile(spool, {printer, box: box.box_id, slot: spool.local_slot ?? spool.slot}))));
}

/** Nom de la fiche associée (RFID ou personnelle), plus précis que le matériau générique ; null sans fiche. */
export function filamentProfileName(spool, position) {
  const {name, profile} = profileSelection(spool, position);
  return profile ? name : null;
}

/** Choisit le libellé selon la disponibilité d’une fiche dans ce navigateur. */
export function filamentProfileAction(spool, position) {
  return tr(profileSelection(spool, position).profile ? 'Fiche filament' : 'Créer sa fiche filament');
}

/** Ouvre la fiche associée à l’emplacement ACE, ou le formulaire d’import si l’identité reste inconnue. */
export function openFilamentProfile(spool, target) {
  const title = formatText('Emplacement {0}', target.displaySlot);
  const material = spool.material_type;
  const {hex, position, signature, name, profile, personal} = profileSelection(spool, target);
  if (profile) return showProfile(spool, title, hex, name, profile, personal, spoolCatalogueVariant(spool));

  const create = $('filament-profile-create'), upload = $('filament-profile-import');
  set('filament-profile-create-slot', material ? title + ' · ' + material : title);
  const swatch = $('filament-profile-create-swatch');
  swatch.hidden = !hex.length;
  if (hex.length) swatch.style.setProperty('--swatch', hex[0]);
  set('filament-profile-import-state', '');
  upload.value = '';
  upload.onchange = async () => {
    const file = upload.files[0];
    if (!file) return;
    const currentImport = upload.onchange;
    try {
      if (file.size > 16384) throw new TypeError();
      const profile = validateProfile(JSON.parse(await file.text()));
      if (!create.open || currentImport !== upload.onchange || upload.files[0] !== file) return;
      const latest = readCustomProfiles();
      const profiles = latest.profiles.filter(entry => entry.name !== profile.name);
      if (profiles.length >= 100) throw new TypeError();
      profiles.push(profile);
      const assignments = latest.assignments.filter(entry => entry?.position !== position);
      assignments.push({position, signature, name: profile.name});
      localStorage.setItem(storageKey, JSON.stringify({profiles, assignments}));
      create.close();
      showProfile(spool, title, hex, profile.name, profile, true);
    } catch {
      if (create.open && currentImport === upload.onchange && upload.files[0] === file)
        set('filament-profile-import-state', tr('Import impossible. Vérifiez le fichier et le stockage du navigateur.'));
    } finally {
      if (upload.files[0] === file) upload.value = '';
    }
  };
  const drop = create.querySelector('.filament-drop');
  drop.ondragover = event => {
    event.preventDefault();
    drop.dataset.over = 'true';
  };
  drop.ondragleave = () => delete drop.dataset.over;
  drop.ondrop = event => {
    event.preventDefault();
    delete drop.dataset.over;
    if (!event.dataTransfer?.files.length) return;
    upload.files = event.dataTransfer.files;
    upload.onchange();
  };
  create.showModal();
}
