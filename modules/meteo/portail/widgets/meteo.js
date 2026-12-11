import { el, RELEVE, surveillerSource, svg, temperature as enTemperature, tenirSurUneLigne } from '/app/socle.js';
import { ouvrirDetailMeteo, texteVigilance } from '../meteo-detail.js';
import { cielHoraire, libelleHeure } from '../meteo-heures.js';
import { cielMeteo as ciel, libelleMeteo as LIBELLES } from '../meteo-modele.js';
import { iconeMeteo } from '../icone-meteo.js';

export function monter(noeud, w, it) {
  const nom = tenirSurUneLigne(el('span', { classe: 'm-ville-nom', texte: w.config.ville || '' }), 9);
  const fleche = svg('svg', { viewBox: '0 0 24 24', class: 'm-fleche', 'aria-hidden': 'true' }, svg('path', { d: 'M3 11l18 -8l-8 18l-2 -8z' }));
  const temp = el('div', { classe: 'm-temp', texte: '–' }), ico = el('div', { classe: 'm-ico' }), cond = el('div', { classe: 'm-cond' }), maxmin = el('div', { classe: 'm-maxmin' });
  const prevision = el('div', { classe: 'm-heures' });
  const gauche = el('div', { classe: 'm-gauche' }, el('div', { classe: 'm-ville' }, nom, fleche), temp, el('div', { classe: 'm-bas' }, ico, cond, maxmin));
  // Petit : le temps actuel. Moyen (4×2) : + les prochaines heures. Grand (4×4) : + les prévisions sur 5 jours, avec barres de températures.
  const variante = w.config.variante;
  const haut = variante ? variante === 'jours' : it.w >= 4 && it.h >= 4;
  const avecHeures = variante ? variante === 'heures' : it.w >= 4;
  const joursEl = haut ? el('div', { classe: 'm-jours' }) : null;
  const corps = el('div', { classe: 'm-corps' },
    ...(haut ? [el('div', { classe: 'm-tete' }, gauche, avecHeures ? prevision : null), joursEl] : [gauche, avecHeures ? prevision : null]));
  noeud.classList.add('meteo');
  noeud.classList.toggle('large', it.w >= 4);
  noeud.classList.toggle('haut', haut);
  noeud.append(corps);
  if (variante) noeud.dataset.variante = variante;
  const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
  let derniere = null;
  // Un clic ouvre le détail, comme l'app Météo d'iOS (inactif pendant la modification de l'écran d'accueil).
  noeud.setAttribute('role', 'button'); noeud.setAttribute('tabindex', '0'); noeud.classList.add('cliquable');
  const ouvrir = () => { if (derniere && !document.body.classList.contains('edition')) ouvrirDetailMeteo(derniere, { iconeMeteo, libelle: LIBELLES, ciel, depuis: noeud }); };
  noeud.addEventListener('click', ouvrir);
  // En modification, la touche reste à l’éditeur, qui ouvre les réglages du widget.
  noeud.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !document.body.classList.contains('edition')) { e.preventDefault(); ouvrir(); } });
  async function maj(lire) {
    try {
      const m = it.apercu ? exempleMeteo(w.config.ville) : await lire();
      derniere = m;
      const alerte = m.vigilance?.[0];
      const texte = alerte ? texteVigilance(alerte) : '';
      nom.textContent = m.ville; nom.title = m.ville;
      if (!Number.isFinite(m.temperature)) {
        cond.textContent = 'Prévisions indisponibles';
        for (const champ of [temp, ico, maxmin, prevision, joursEl]) champ?.replaceChildren();
        noeud.setAttribute('aria-label', `${m.ville} · ${texte}`);
        return;
      }
      noeud.dataset.ciel = ciel(m.code, m.jour); noeud.classList.toggle('nuit', !m.jour);
      ico.replaceChildren(iconeMeteo(m.code, m.jour));
      cond.textContent = LIBELLES(m.code);
      temp.textContent = nf.format(enTemperature(m.temperature)) + '°';
      maxmin.textContent = m.max == null || m.min == null ? '' : `Max ${enTemperature(m.max)}° · Min ${enTemperature(m.min)}°`;
      prevision.replaceChildren(...(m.heures || []).slice(0, it.w >= 6 ? 6 : 4).map((h, i) => el('div', { classe: 'm-heure' }, el('span', { classe: 'm-h', texte: libelleHeure(h, i) }), el('div', { classe: 'm-h-ico' }, iconeMeteo(...cielHoraire(m, h, i))), el('b', { texte: enTemperature(h.temperature) + '°' }))));
      if (joursEl) {
        const jours = (Array.isArray(m.jours) ? m.jours : []).slice(0, 5);
        const bas = jours.length ? Math.min(...jours.map((j) => j.min)) : 0, hautT = jours.length ? Math.max(...jours.map((j) => j.max)) : 1, etendue = Math.max(1, hautT - bas);
        joursEl.replaceChildren(...jours.map((j, i) => {
          const barre = el('i', { classe: 'm-jour-barre' });
          barre.style.setProperty('--g', ((j.min - bas) / etendue * 100).toFixed(1) + '%'); barre.style.setProperty('--d', ((hautT - j.max) / etendue * 100).toFixed(1) + '%');
          const actuel = m.dateJour === undefined ? i === 0 : m.dateJour === j.date;
          const nomJour = actuel ? 'Auj.' : new Date(j.date + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '');
          return el('div', { classe: 'm-jour' }, el('span', { classe: 'm-jour-nom', texte: nomJour }), el('span', { classe: 'm-jour-ico' }, iconeMeteo(j.code, true)),
            el('span', { classe: 'm-jour-min', texte: nf.format(enTemperature(j.min)) + '°' }), el('span', { classe: 'm-jour-piste' }, barre), el('span', { classe: 'm-jour-max', texte: nf.format(enTemperature(j.max)) + '°' }));
        }));
      }
      noeud.setAttribute('aria-label', `${m.ville} : ${LIBELLES(m.code)}, ${nf.format(enTemperature(m.temperature))} degrés${texte ? ' · ' + texte : ''}`);
    } catch {
      derniere = null;
      noeud.removeAttribute('aria-label');
      cond.textContent = 'Indisponible'; temp.textContent = '';
    }
  }
  if (it.apercu) void maj();
  else surveillerSource(noeud, '/api/meteo', maj, {
    lireReleve: (valeur) => valeur?.[RELEVE] ?? { etat: 'inconnu' },
  });
}

function exempleMeteo(ville) {
  const date = new Date();
  return {
    ville, temperature: 19, code: 2, jour: true, min: 14, max: 21,
    heures: [19, 20, 21, 20].map((temperature, i) => ({ h: 13 + i, code: i < 2 ? 2 : 0, temperature })),
    jours: [2, 0, 3, 61, 2].map((code, i) => ({
      date: new Date(date.getTime() + i * 86_400_000).toISOString().slice(0, 10), code, min: 14 - i, max: 21 - i,
    })),
  };
}
