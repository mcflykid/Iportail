import { el } from './dom.js';
import { reglerCurseur } from './maison-modele.js';

export const temperatureLumiere = (v) => Number.isFinite(Number(v)) ? Math.round(Number(v)) + ' K' : '—';

export function curseurLumiere({ min, max, pas = 1, valeur, legende, unite = '', action,
  formater = (v) => `${v}${unite}` }) {
  const sortie = el('output', { texte: formater(valeur) });
  const entete = el('span', { classe: 'maison-reglage-entete' }, el('span', { texte: legende }), sortie);
  const input = el('input', { type: 'range', min, max, step: pas, value: valeur, 'aria-label': legende,
    classe: legende === 'Teinte' ? 'maison-curseur-teinte' : legende === 'Blanc' ? 'maison-curseur-blanc' : 'maison-curseur-luminosite' });
  const maj = () => { sortie.textContent = formater(Number(input.value)); };
  input.addEventListener('input', maj);
  input.addEventListener('change', () => action(reglerCurseur(input.value, min, max), (ancienne) => {
    input.value = ancienne;
    maj();
  }));
  return el('label', { classe: 'maison-reglage' }, entete, input);
}
