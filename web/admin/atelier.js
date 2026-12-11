// Atelier des widgets : affiche chaque type de widget dans toutes ses tailles (petit, moyen, grand, énorme) avec des données de
// démonstration (mode d'essai DEV=1), en clair ou en sombre, à l'échelle d'une case réelle. Sert à travailler et contrôler les versions.
import { fabriquerWidget } from '/app/widgets.js';
import { TAILLES_AUTORISEES, NOMS_TYPES } from './editeur.js';
import { libelleTaille } from '/app/formats-widgets.js';
import { FORMATS_SERVICES } from '/app/services-modele.js';
import { creerGroupeMinuteurs, el } from '/app/dom.js';
import { api } from '/app/connexion.js';
import { chargerFeuillesModules } from '/app/feuilles.js';

// Réglages de démonstration par type (sinon aucun réglage).
const CONFIG = {
  horloge: { style: new URLSearchParams(location.search).get('style') === 'numerique' ? 'numerique' : 'analogique', fuseau: 'Europe/Paris' }   /* ?style=numerique montre l'autre style */, meteo: { ville: 'Paris', lat: 48.8566, lon: 2.3522 }, disques: { source: 'nexus' },
  'prive-conteneur': { conteneur: 'plex', service: 'plex' }, 'prive-appareil': { appareil: 'xbox' },
  'prive-catalogue': { service: 'sonarr', conteneur: 'sonarr' },
};
const SERVICES = {
  sonarr: 'Sonarr', radarr: 'Radarr', prowlarr: 'Prowlarr', seerr: 'Seerr',
  gluetun: 'Gluetun', cloudflared: 'Cloudflare', qbittorrent: 'qBittorrent',
};
const ECHELLES = [['Paysage (case 84)', 84], ['Portrait iPad (case 112)', 112], ['Grand écran (case 96)', 96], ['Base (case 72)', 72]];
const GAP = 12;
// Paramètres d'adresse : ?q=texte (filtre), ?case=112 (échelle), ?sombre=1 (thème) : pratique pour ouvrir l'atelier sur un autre appareil.
const parametres = new URLSearchParams(location.search);
let cellule = [72, 84, 96, 112].includes(Number(parametres.get('case'))) ? Number(parametres.get('case')) : 84, sombre = parametres.get('sombre') === '1', filtre = (parametres.get('q') || '').trim().toLowerCase();
if (sombre) document.body.classList.add('sombre');

// Précharge les feuilles déclarées par les interfaces disponibles, à la place des dépendances CSS historiques du socle.
const interfaces = await api('disposition');
if (interfaces.ok) {
  await chargerFeuillesModules(interfaces.donnees?.interfacesModules, document.getElementById('atelier-css')).catch(() => {});
}

const barre = document.getElementById('atelier-barre'), corps = document.getElementById('atelier-corps');
const champ = el('input', { type: 'search', placeholder: 'Filtrer les widgets', 'aria-label': 'Filtrer les widgets', value: filtre });
champ.addEventListener('input', () => { filtre = champ.value.trim().toLowerCase(); dessiner(); });
const boutonsEchelle = ECHELLES.map(([nom, v]) => {
  const b = el('button', { type: 'button', texte: nom, 'aria-pressed': String(v === cellule) });
  b.addEventListener('click', () => { cellule = v; boutonsEchelle.forEach((x, i) => x.setAttribute('aria-pressed', String(ECHELLES[i][1] === v))); dessiner(); });
  return b;
});
const boutonSombre = el('button', { type: 'button', texte: 'Sombre', 'aria-pressed': String(sombre) });
boutonSombre.addEventListener('click', () => { sombre = !sombre; document.body.classList.toggle('sombre', sombre); boutonSombre.setAttribute('aria-pressed', String(sombre)); });
barre.append(el('h1', { texte: 'Atelier des widgets' }), champ, ...boutonsEchelle, boutonSombre);

const minuteurs = creerGroupeMinuteurs();
function dessiner() {
  minuteurs.arreter();
  const types = Object.entries(TAILLES_AUTORISEES).map(([type, tailles]) => ({
    id: type, type, nom: NOMS_TYPES[type] || type, tailles, config: CONFIG[type],
  }));
  for (const [service, nom] of Object.entries(SERVICES)) {
    types.push({ id: service, type: 'prive-conteneur', nom, tailles: FORMATS_SERVICES[service],
      config: { conteneur: service === 'cloudflared' ? 'cloudflare' : service, service } });
  }
  const cartes = minuteurs.construire(() => types.filter(({ id, nom }) => !filtre || nom.toLowerCase().includes(filtre) || id.includes(filtre))
    .map(({ id, type, nom, tailles, config }) =>
      el('section', { classe: 'atelier-type' }, el('h2', { texte: nom + ' · ' + id }),
      el('div', { classe: 'atelier-tailles' }, ...tailles.map(([w, h]) => {
        const it = { w, h, col: 0, lig: 0 };
        const noeud = fabriquerWidget({ type, label: nom, config: { ...config, ...(type.startsWith('prive-stats-') ? { fenetre: '24h' } : {}) } }, it);
        const cadre = el('div', { classe: 'atelier-cadre' });
        // Les widgets sont dessinés pour une case de 72 px et agrandis par « zoom » comme sur l'écran réel.
        cadre.style.width = ((w * 72 + (w - 1) * GAP)) + 'px'; cadre.style.height = ((h * 72 + (h - 1) * GAP)) + 'px';
        cadre.style.zoom = String(Math.max(1, Math.round(cellule / 72 * 100) / 100));
        if (noeud) cadre.append(noeud); else cadre.append(el('p', { texte: 'Indisponible ici' }));
        return el('div', { classe: 'atelier-taille' }, cadre, el('small', { texte: `${libelleTaille(w, h)} · ${w}×${h}` }));
      })))));
  corps.replaceChildren(...cartes);
}
dessiner();
