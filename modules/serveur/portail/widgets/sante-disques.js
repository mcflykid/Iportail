// Widget « Santé des disques » (#753), variante « smart » du widget Disques. Il résume : l'état le plus grave d'abord,
// puis, en format moyen, une ligne par disque. Le détail (raisons, attributs) reste dans l'app Serveur, rubrique Santé.
// Rendu par nœuds texte uniquement ; la réponse de /admin/api/prive/smart est relue par lireSmart.
import { el, iconeMono, vivant } from '/app/socle.js';
import { ETAT_SMART, lireSmart, phraseSmart, resume } from '../smart-modele.js';

const TONS = { ok: 'ok', attention: 'attention', critique: 'erreur', inconnu: 'inconnu', veille: 'inconnu' };
const COURT = { ok: 'Bon état', attention: 'À surveiller', critique: 'Panne probable', inconnu: 'Illisible', veille: 'En veille' };
export const APERCU_SANTE_DISQUES = Object.freeze({ disponible: true, releve: 0, disques: [
  { nom: 'sda', etat: 'ok', temperature: 34, modele: 'Disque 1' }, { nom: 'sdb', etat: 'ok', temperature: 36, modele: 'Disque 2' },
  { nom: 'nvme0', etat: 'ok', temperature: 41, modele: 'SSD NVMe' }] });

export function dessinerSanteDisques(noeud, reponse, { petit = false } = {}) {
  const s = lireSmart(reponse);
  const n = resume(s);
  const ton = s.disponible && n.total ? TONS[n.pire] : 'inconnu';
  const corps = noeud.querySelector(':scope > .sante-disques-corps') ?? noeud.appendChild(el('div', { classe: 'sante-disques-corps' }));
  noeud.dataset.ton = ton;
  const etat = el('p', { classe: 'sante-disques-etat', 'data-ton': ton },
    el('i', { 'aria-hidden': 'true' }),
    // Petit format : le nombre de disques en défaut s'il y en a, sinon la part en bon état.
    petit && s.disponible && n.total ? el('strong', { texte: n.critique || n.attention ? String(n.critique || n.attention) : `${n.ok} / ${n.total}` }) : null,
    el('span', { texte: petit && s.disponible && n.total ? (n.critique ? 'en panne probable' : n.attention ? 'à surveiller' : 'en bon état')
      : phraseSmart(s) }));
  if (petit || !s.disponible || !n.total) {
    // replaceChildren écrirait « null » : seuls les nœuds présents sont passés.
    corps.replaceChildren(...[etat, !s.disponible && !petit ? el('small', { classe: 'sante-disques-aide', texte: 'Option à activer : compose.smart.yaml' }) : null].filter(Boolean));
    return;
  }
  const lignes = s.disques.slice(0, 4).map((d) => el('li', { 'data-ton': TONS[d.etat],
    'aria-label': `${d.nom} : ${ETAT_SMART[d.etat]}${d.temperature === null ? '' : ', ' + d.temperature + ' °C'}` },
  el('i', { 'aria-hidden': 'true' }),
  el('b', { texte: d.nom, 'aria-hidden': 'true' }),
  el('span', { classe: 'sante-disques-temp', texte: d.temperature === null ? '—' : d.temperature + ' °C', 'aria-hidden': 'true' }),
  el('span', { classe: 'sante-disques-libelle', texte: COURT[d.etat], 'aria-hidden': 'true' })));
  const reste = s.disques.length - lignes.length;
  corps.replaceChildren(...[etat, el('ul', { classe: 'sante-disques-liste' }, lignes),
    reste > 0 ? el('small', { classe: 'sante-disques-aide', texte: '+ ' + reste + ' dans l’app Serveur' }) : null].filter(Boolean));
}

export function monter(noeud, w, it) {
  const petit = it.w === 2;
  noeud.classList.add('sante-disques');
  if (petit) noeud.classList.add('petit');
  noeud.append(el('header', {}, el('h3', {}, iconeMono('disques'), el('span', { texte: w.label }))));
  if (it.apercu) dessinerSanteDisques(noeud, APERCU_SANTE_DISQUES, { petit });
  else vivant(noeud, '/admin/api/prive/smart', (d) => dessinerSanteDisques(noeud, d, { petit }));
}
