import { el } from '/app/dom.js';
import { api } from '/app/connexion.js';

const TYPES = { visite:'Ouverture du portail', connexion:'Connexion réussie', refus:'Connexion refusée',
  blocage:'Tentative limitée', deconnexion:'Déconnexion' };
const dates = new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'medium',timeZone:'Europe/Paris'});
const pays = new Intl.DisplayNames(['fr'],{type:'region'});
function lieu(ligne) {
  if (ligne.origine === 'local') return 'Réseau local';
  return [ligne.ville,ligne.region,ligne.pays && pays.of(ligne.pays)].filter(Boolean).join(', ') || 'Localisation inconnue';
}

export function journalConnexions() {
  const choix = (titre, options, valeur) => el('label', {}, titre, el('select', {},
    options.map(([id, nom]) => el('option', {value:id,texte:nom,selected:id === valeur}))));
  const periode = choix('Période', [['1','24 heures'],['7','7 jours'],['30','30 jours']],'7');
  const type = choix('Événement', [['','Tous'],...Object.entries(TYPES)],'');
  const champ = el('input',{type:'search',maxlength:80,placeholder:'IP, compte, ville ou navigateur', 'aria-label':'Rechercher dans le journal'});
  const filtres = el('form',{classe:'journal-filtres'},periode,type,champ,el('button',{type:'submit',texte:'Rechercher'}));
  const sessions = el('p',{classe:'ios-pied'});
  const bilan = el('p',{role:'status',classe:'ios-pied'});
  const liste = el('ol',{classe:'journal-lignes'});
  const suivants = el('button',{type:'button',texte:'Afficher les événements précédents',hidden:true,onclick:()=>charger(true)});
  const cadre = el('section',{classe:'journal-prive','aria-label':'Journal des connexions'},sessions,filtres,bilan,liste,suivants,
    el('p',{classe:'ios-pied',texte:'Heure de Paris. Historique limité à 30 jours et 5 000 lignes. Le matériel est estimé d’après le navigateur. La localisation correspond à celle de la connexion Internet.'}));
  let demande = 0, curseur = 0, filtresAppliques;
  async function charger(suite = false) {
    const id = ++demande;
    if (!suite) filtresAppliques = {jours:periode.querySelector('select').value,type:type.querySelector('select').value,q:champ.value.trim()};
    const params = new URLSearchParams(filtresAppliques);
    if (suite) params.set('avant',String(curseur));
    else { liste.replaceChildren(); curseur = 0; }
    suivants.hidden = true;
    bilan.textContent = 'Chargement…';
    const r = await api('prive/journal-connexions?' + params);
    if (id !== demande || !cadre.isConnected) return;
    if (!r.ok) { liste.replaceChildren(); bilan.textContent = r.statut === 401 ? 'Reconnectez-vous pour consulter le journal.' : 'Journal indisponible.'; return; }
    const { lignes,totaux,sessionsOuvertes } = r.donnees;
    sessions.textContent = sessionsOuvertes === 1 ? '1 session administrateur ouverte' : sessionsOuvertes + ' sessions administrateur ouvertes';
    const effectif = Object.values(totaux).reduce((s,n)=>s+n,0);
    bilan.textContent = effectif ? Object.entries(TYPES).filter(([k])=>totaux[k]).map(([k,lib])=>lib+' · '+totaux[k]).join('　') : 'Aucun événement pour cette recherche.';
    for (const l of lignes) {
      const details = el('dl',{classe:'journal-infos'});
      for (const [libelle,valeur] of [['Compte',l.compte || (l.evenement === 'visite' ? 'Visiteur anonyme' : 'Non authentifié')],['Entrée',l.entree || 'Administration'],['Adresse IP',l.ip || 'Inconnue'],['Matériel déclaré',l.appareil],['Système',l.systeme],
        ['Navigateur',l.navigateur],['Localisation',lieu(l)]]) details.append(el('div',{},el('dt',{texte:libelle}),el('dd',{texte:valeur})));
      liste.append(el('li',{},el('details',{},el('summary',{},el('span',{},el('strong',{texte:TYPES[l.evenement]}),
        el('time',{datetime:new Date(l.date).toISOString(),texte:dates.format(l.date)})),
        el('span',{texte:[l.compte || (l.evenement === 'visite' ? 'Visiteur anonyme' : ''),l.ip || 'IP inconnue',l.navigateur,l.nombre>1?'× '+l.nombre:''].filter(Boolean).join(' · ')})),details)));
    }
    if (lignes.length) curseur = lignes.at(-1).id;
    suivants.hidden = !r.donnees.suite;
  }
  filtres.addEventListener('submit', e=>{e.preventDefault();void charger();});
  filtres.addEventListener('change', e=>{if(e.target.matches('select')) void charger();});
  void charger();
  return cadre;
}
