// Classement des widgets pour les Réglages : « Conteneurs » (Docker, ou services liés à un conteneur) et
// « Appareils et services » (matériel et services sans conteneur). Un appareil ne figure jamais dans Conteneurs.
import { serviceSansDocker } from './services-modele.js';

export function entreesReglages(m) {
  const docker = new Map(), appareils = [], lies = [], services = [];
  for (const [id, w] of Object.entries(m.widgets)) {
    const c = w.config;
    if (w.type === 'prive-conteneur' && !serviceSansDocker(c.service)) {
      if (!docker.has(c.conteneur)) docker.set(c.conteneur, { id, w, nom: c.conteneur, source: c.service, docker: true, suiviDocker: c.conteneur });
    } else if (w.type === 'prive-appareil' || w.type === 'prive-conteneur') {
      const source = c.appareil || c.machine || c.service;
      const suivi = w.type === 'prive-appareil' && c.variante && ['synology', 'freebox'].includes(source) ? 'serveur-' + source : source === 'netgear' ? 'appareil-netgear' : 'service-' + source;
      appareils.push({ id, w, nom: w.label, source, suivi });
    } else if (w.type === 'prive-catalogue') {
      const conteneur = serviceSansDocker(c.service) ? undefined : c.conteneur;
      (conteneur ? lies : services).push({ id, w, nom: w.label, source: c.service, suivi: 'service-' + c.service, suiviDocker: conteneur });
    }
  }
  const tries = (entrees) => entrees.toSorted((a, b) => a.w.label.localeCompare(b.w.label, 'fr', { numeric: true }));
  // Un appareil n'apparaît qu'une fois (signalé le 26/11/2026 : « 2 fois la Freebox », un widget Débits et un widget Freebox) :
  // on garde de préférence un widget posé sur une page, puis le premier rencontré. Ses accès sont les mêmes.
  const places = new Set(m.pages.flatMap((p) => p.elements.filter((e) => e.type === 'widget').map((e) => e.id)));
  const parSource = new Map();
  for (const a of appareils) {
    const deja = parSource.get(a.source);
    if (!deja || (!places.has(deja.id) && places.has(a.id))) parSource.set(a.source, a);
  }
  return {
    conteneurs: [['Conteneurs Docker', tries([...docker.values()])], ['Services du catalogue', tries(lies)]],
    appareils: [['Appareils et hôtes', tries([...parSource.values()])], ['Services du catalogue', tries(services)]],
  };
}
