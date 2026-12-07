import { choisirOuvertureApps, equiperFenetre, lireOuvertureApps } from '/app/fenetres.js';
import { rendreLecture } from '/app/widget-lecture.js';
import { scenarios } from './scenarios.mjs';

const element = (id) => document.getElementById(id);
const etat = element('etat');
const mode = element('mode');
const capsule = element('activite');
const bouton = capsule.querySelector('summary');
const lanceur = element('ouvrir-plex');

function rendre() {
  const scenario = scenarios[etat.value];
  const [lecture] = scenario.lectures;
  if (!lecture && capsule.contains(document.activeElement)) etat.focus({ preventScroll: true });
  capsule.hidden = !lecture;
  if (!lecture) capsule.open = false;

  element('libelle').textContent = lecture ? scenario.annonce : '';
  element('titre').textContent = lecture?.titre ?? '';
  element('avancement').textContent = lecture ? `${lecture.progression} % · ${lecture.restant} min restantes` : '';
  element('annonce').textContent = lecture ? '' : scenario.annonce;
  document.querySelector('#widget .lec-corps').replaceChildren(...rendreLecture(scenario, 'moyen'));
}

capsule.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !capsule.open) return;
  event.preventDefault();
  event.stopPropagation();
  capsule.open = false;
  bouton.focus({ preventScroll: true });
});

lanceur.addEventListener('click', () => {
  const [lecture] = scenarios[etat.value].lectures;
  if (!lecture) return;
  const fenetre = document.createElement('dialog');
  fenetre.id = 'fenetre-plex';
  fenetre.setAttribute('aria-labelledby', 'titre-plex');

  const barre = document.createElement('header');
  const titre = document.createElement('h1');
  titre.id = 'titre-plex';
  titre.textContent = 'Plex';
  barre.append(titre);
  const description = document.createElement('p');
  description.textContent = lecture.titre;
  const retour = document.createElement('button');
  retour.id = 'retour-plex';
  retour.type = 'button';
  retour.textContent = 'Retour à l’accueil';
  retour.autofocus = true;
  fenetre.append(barre, description, retour);
  document.body.append(fenetre);
  fenetre.addEventListener('close', () => fenetre.remove(), { once: true });
  const commandes = equiperFenetre(fenetre, barre, { id: 'prototype-plex', titre: 'Plex', conserver: false, source: lanceur });
  retour.addEventListener('click', commandes.fermer);
});

mode.value = lireOuvertureApps();
mode.addEventListener('change', () => void choisirOuvertureApps(mode.value));
etat.addEventListener('change', rendre);
rendre();
