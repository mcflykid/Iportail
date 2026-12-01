import { lireCsrf } from '/app/connexion.js';
import { el } from '/app/dom.js';
import { surveillerSource } from '/app/rafraichissement.js';
import { graphiqueStats } from '/app/widgets.js';
import { degres } from './serveur-modele.js';

const PERIODES = [['24h', '24 heures'], ['7j', '7 jours'], ['30j', '30 jours']];
const DATE = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris' });

export function creerVueCapteurs(dialogue) {
  const periode = el('select', { id: 'srv-periode-capteurs', 'data-cle': 'periode-capteurs' },
    PERIODES.map(([value, texte]) => el('option', { value, texte })));
  const capteur = el('select', { id: 'srv-choix-capteur', 'data-cle': 'choix-capteur', disabled: true });
  const controler = (titre, select) => el('label', { for: select.id }, el('span', { texte: titre }), select);
  const annonce = el('p', { classe: 'srv-indisponible', role: 'status' });
  const contenu = el('div', { classe: 'srv-trace-capteur' });
  const noeud = el('div', { classe: 'srv-capteurs' },
    el('div', { classe: 'srv-choix-capteurs' }, controler('Capteur', capteur), controler('Période', periode)), annonce, contenu);
  let arreter, donnees, selection, revision = 0;

  function afficher() {
    contenu.replaceChildren();
    if (!donnees) return;
    if (!donnees.series.length) {
      annonce.textContent = 'Aucun capteur local relevé.';
      return;
    }
    const indice = donnees.series.findIndex(({ id }) => id === selection);
    const serie = donnees.series[indice];
    const points = donnees.points.map(({ date, valeurs }) => ({ date, valeurs: [valeurs[indice]] }));
    const mesures = points.filter(({ valeurs }) => Number.isFinite(valeurs[0]));
    if (!mesures.length) {
      annonce.textContent = 'Aucun relevé pour ce capteur sur cette période.';
      return;
    }
    annonce.textContent = '';
    const dernier = mesures.at(-1);
    const valeurs = mesures.map((point) => point.valeurs[0]);
    const dernierLibelle = periode.value === '24h' ? 'Dernier relevé' : 'Dernière moyenne';
    const resume = el('p', { classe: 'srv-resume-capteur', texte:
      dernierLibelle + ' : ' + degres(dernier.valeurs[0]) + ' · ' + DATE.format(dernier.date) +
      ' · Min. ' + degres(Math.min(...valeurs)) + ' · Max. ' + degres(Math.max(...valeurs)) });
    const nom = capteur.selectedOptions[0]?.text ?? serie.nom;
    contenu.append(resume, graphiqueStats({ points, series: [{ ...serie, nom }] }, nom),
      el('p', { classe: 'srv-reperes-capteur' }, el('span', { texte: DATE.format(points[0].date) }),
        el('span', { texte: DATE.format(points.at(-1).date) })));
  }

  function arreterLecture() {
    revision++;
    arreter?.();
    arreter = undefined;
  }

  function suivre(actif) {
    if (!actif) {
      arreterLecture();
      return;
    }
    if (arreter) return;
    if (lireCsrf() === 'essai') {
      periode.disabled = true;
      annonce.textContent = 'Connectez-vous pour consulter cet historique.';
      return;
    }
    const generation = ++revision;
    const chemin = '/admin/api/prive/supervision/capteurs?fenetre=' + periode.value;
    if (!donnees) annonce.textContent = 'Lecture des températures…';
    arreter = surveillerSource(dialogue, chemin, async (lire) => {
      try {
        const d = await lire();
        if (revision !== generation) return;
        donnees = d;
        const options = d.series.map(({ id, nom }) => {
          const homonymes = d.series.filter((s) => s.nom === nom);
          const numero = homonymes.findIndex((s) => s.id === id) + 1;
          return el('option', { value: id, texte: homonymes.length > 1 ? nom + ' (' + numero + ')' : nom });
        });
        if (options.length !== capteur.options.length || options.some((option, i) =>
          option.value !== capteur.options[i].value || option.text !== capteur.options[i].text)) {
          capteur.replaceChildren(...options);
        }
        capteur.disabled = !options.length;
        if (!d.series.some(({ id }) => id === selection)) selection = d.series[0]?.id;
        capteur.value = selection ?? '';
        afficher();
      } catch {
        if (revision === generation) annonce.textContent = donnees
          ? 'Actualisation impossible. Le dernier historique reste affiché.' : 'Historique des températures indisponible.';
      }
    }, { gererCycle: false });
  }
  periode.addEventListener('change', () => {
    arreterLecture();
    donnees = null;
    afficher();
    suivre(true);
  });
  capteur.addEventListener('change', () => { selection = capteur.value; afficher(); });
  return { noeud, suivre };
}
