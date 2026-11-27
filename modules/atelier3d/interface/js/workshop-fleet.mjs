import { $, node, tr, formatText, date, locale, timeZone } from './workshop-ui.mjs';

/** Heure seule pour un événement du jour, date et heure sinon ; la date complète reste au survol. */
function eventTime(value) {
  const when = new Date(typeof value === 'number' && value > 1e9 && value < 1e11 ? value * 1000 : value),
    day = (d) => d.toLocaleDateString(locale, { timeZone }),
    today = Number.isFinite(when.getTime()) && day(when) === day(new Date());
  const label = node('span', today ? when.toLocaleTimeString(locale, { timeZone }) : date(value), 'fleet-event-time');
  label.title = date(value);
  return label;
}

/** La vue n’active aucune machine et ne permet aucune commande ni sélection implicite. */
export function createFleet(request) {
  let pending = false;
  const labels = {
    online: 'En ligne', offline: 'Hors ligne', stale: 'Données périmées',
    unavailable: 'Cloud indisponible', unmonitored: 'Pas encore suivie', unknown: 'État inconnu',
  };
  return async function loadFleet() {
    if (pending) return;
    pending = true;
    try {
      const data = await request('/fleet');
      const cards = (data.items || []).map((row) => {
        const card = node('article');
        card.className = 'fleet-card';
        // Une ligne du tableau : machine, état, activité, dernière mesure (version longue au survol et pour les lecteurs d’écran).
        const summary = node('div', null, 'fleet-summary');
        const name = node('h4', row.name);
        name.title = row.name;
        const hasAge = Number.isFinite(row.age_seconds);
        const ageLabel = hasAge ? formatText('Dernière mesure il y a {0} s.', row.age_seconds)
          : tr('Aucune mesure fraîche disponible.');
        const age = node('span', null, 'fleet-age');
        age.title = ageLabel;
        age.append(node('span', ageLabel, 'fleet-age-full'));
        const short = node('span', hasAge ? `${row.age_seconds} s` : '—', 'fleet-age-short');
        short.setAttribute('aria-hidden', 'true');
        age.append(short);
        const state = node('span', tr(labels[row.state] || labels.unknown), 'atelier-status');
        state.dataset.state = row.state === 'online' ? 'normal' : row.state === 'offline' ? 'offline' : 'unknown';
        const printing = row.job_in_progress === true;
        const activity = node('span', printing ? tr('Impression en cours') : '—', 'fleet-activity');
        if (!printing) activity.dataset.empty = 'true';
        summary.append(name, state, activity, age);
        card.append(summary);
        if (row.alerts?.length) {
          const alert = node('p', tr('Problème de connexion observé depuis au moins trois minutes.'));
          alert.className = 'fleet-alert';
          card.append(alert);
        }
        return card;
      });
      // En-têtes visuels du tableau ; chaque ligne reste lisible seule (nom, état et âge en toutes lettres).
      const head = node('div', null, 'fleet-head');
      head.setAttribute('aria-hidden', 'true');
      head.append(...['Machine', 'État', 'Activité', 'Dernière mesure'].map((label) => node('span', tr(label))));
      $('fleet-cards').replaceChildren(...(cards.length ? [head, ...cards] : []));
      $('fleet-state').textContent = cards.length ? '' : tr('Aucune imprimante disponible.');
      $('fleet-events-empty').hidden = !!data.events?.length;
      $('fleet-events-empty').textContent = tr('Aucun événement de connexion.');
      const names = new Map((data.items || []).map((row) => [row.key, row.name]));
      $('fleet-events').replaceChildren(...(data.events || []).slice(-8).reverse().map((event) => {
        const item = node('li'), what = node('span', null, 'fleet-event-text');
        item.dataset.transition = ['recovered', 'changed'].includes(event.transition) ? event.transition : 'alert';
        what.append(node('strong', names.get(event.key) || tr('Imprimante')), ' · ',
          node('span', tr(event.transition === 'recovered' ? 'Connexion rétablie' : event.transition === 'changed' ? 'État de connexion modifié' : 'Alerte de connexion'), 'fleet-event-kind'));
        const marker = node('span', null, 'atelier-status fleet-event-marker');
        marker.setAttribute('aria-hidden', 'true');
        item.append(marker, what, node('span', ' · ', 'sr-only'), eventTime(event.time));
        return item;
      }));
    } catch {
      $('fleet-cards').replaceChildren();
      $('fleet-events').replaceChildren();
      $('fleet-state').textContent = tr('Le résumé du parc est temporairement indisponible.');
      $('fleet-events-empty').hidden = false;
      $('fleet-events-empty').textContent = tr('Les événements de connexion sont indisponibles.');
    } finally {
      pending = false;
    }
  };
}
