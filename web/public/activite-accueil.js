import { surveillerSource } from './rafraichissement.js';

const libelles = { lecture: 'En cours de lecture', pause: 'En pause' };

export function lireActivitePlex(donnees) {
  if (donnees?.demo || !Array.isArray(donnees?.lectures)) return null;
  const flux = donnees.lectures.find((l) => l && Object.hasOwn(libelles, l.etat) && typeof l.titre === 'string' && l.titre.trim());
  if (!flux) return null;
  const { progression, restant } = flux;
  return {
    titre: flux.titre.trim().slice(0, 160),
    etat: libelles[flux.etat],
    progression: Number.isFinite(progression) && progression >= 0 && progression <= 100 ? Math.round(progression) : null,
    restant: Number.isSafeInteger(restant) && restant >= 0 ? restant : null,
  };
}

export function installerActiviteAccueil(capsule, pages, annonce) {
  const bouton = capsule.querySelector('summary');
  const etat = capsule.querySelector('.activite-etat');
  const titre = capsule.querySelector('.activite-titre');
  const avancement = capsule.querySelector('.activite-avancement');
  let arreter;
  let lecturePresente = false;

  function effacer(terminaison = '') {
    if (capsule.contains(document.activeElement)) pages.focus({ preventScroll: true });
    capsule.open = false;
    capsule.hidden = true;
    etat.textContent = titre.textContent = avancement.textContent = '';
    annonce.textContent = terminaison;
    lecturePresente = false;
  }

  capsule.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !capsule.open) return;
    event.preventDefault();
    event.stopPropagation();
    capsule.open = false;
    bouton.focus({ preventScroll: true });
  });

  return function actualiser(autorise) {
    if (!autorise) {
      arreter?.();
      arreter = undefined;
      effacer();
      return;
    }
    if (arreter) return;
    const desabonner = surveillerSource(capsule, '/admin/api/prive/lecture', async (lire) => {
      try {
        const donnees = await lire();
        if (arreter !== desabonner) return;
        const lecture = lireActivitePlex(donnees);
        if (!lecture) {
          if (lecturePresente) effacer(donnees?.lectures?.length === 0 && !donnees.demo ? 'Activité Plex terminée.' : '');
          return;
        }
        if (!lecturePresente) annonce.textContent = '';
        lecturePresente = true;
        etat.textContent = lecture.etat;
        titre.textContent = lecture.titre;
        avancement.textContent = [
          lecture.progression === null ? '' : `${lecture.progression} %`,
          lecture.restant === null ? '' : `${lecture.restant} min restantes`,
        ].filter(Boolean).join(' · ');
        avancement.hidden = !avancement.textContent;
        capsule.hidden = false;
      } catch {
        if (arreter === desabonner && lecturePresente) effacer();
      }
    }, { global: true });
    arreter = desabonner;
  };
}
