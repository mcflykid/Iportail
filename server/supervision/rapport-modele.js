// Contenu des images de bilan (Serveur, Synology) : ce qui est montré, avec quels critères.
// Aucun dessin ici : le moteur PNG (rapport-png.js) ne fait que mettre ce modèle en page.
// Chaque appareil ne montre que ses propres relevés, et une case sans donnée n’est pas créée.

// Processeur : alerte à partir de 85 °C (marge sous ~100 °C), fin d’alerte sous 80 °C.
// Ce critère unique sert aux images de bilan comme aux alertes du portail.
export const SEUIL_PROCESSEUR = 85;
export const RETOUR_PROCESSEUR = 80;
const SEUIL_DISQUE = 55;
const PAS = 300_000, HEURE = 3_600_000, JOUR = 24 * HEURE;
const forme = (d) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: d });

export const num = (v, min = 0, max = 1e15) => Number.isFinite(v) && v >= min && v <= max ? v : null;
export const pct = (v) => v === null ? '—' : forme(1).format(v) + ' %';
const degres = (v) => forme(0).format(v) + ' °C';
const pluriel = (n, un, plusieurs = un + 's') => n + ' ' + (n > 1 ? plusieurs : un);

export function texteSain(valeur, repli = 'indisponible', max = 80) {
  if (typeof valeur !== 'string') return repli;
  const t = valeur.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.includes('://') || /\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(t) || /(?:^|\s)(?:\/|~\/)/.test(t) || t.includes('@')) return repli;
  return [...t].slice(0, max).join('');
}

const PARIS_HEURE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function heureParis(date) {
  if (!Number.isFinite(date)) return 'heure inconnue';
  const [h, m] = PARIS_HEURE.format(new Date(date)).split(':');
  return h + ' h' + (m === '00' ? '' : ' ' + m);
}
function jourParis(date) {
  if (!Number.isFinite(date)) return 'date indisponible';
  return new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(date));
}

// Un seul critère par mesure, appliqué à la couleur comme à la liste « À surveiller ».
export function niveauVolume(p) { return p === null ? null : p >= 90 ? 'alerte' : p >= 80 ? 'attention' : 'ok'; }
// Température : au-dessus du seuil maintenant (alerte), pic au-dessus du seuil sur 24 h ou proche du seuil (attention).
export function niveauTemperature({ actuelle, pic, seuil }) {
  if (actuelle !== null && actuelle >= seuil) return 'alerte';
  if ((pic?.v ?? -Infinity) >= seuil || (actuelle !== null && actuelle >= seuil - 3)) return 'attention';
  return actuelle === null ? null : 'ok';
}
export const COULEUR_NIVEAU = { alerte: 'rouge', attention: 'ambre', ok: 'vert' };
function alerteTemperature(nom, mesure) {
  const { actuelle, pic, seuil } = mesure, niveau = niveauTemperature(mesure);
  if (niveau === 'alerte') return { niveau, texte: `${nom} · ${degres(actuelle)}, au-dessus du seuil de ${seuil} °C` };
  if (niveau !== 'attention') return null;
  if ((pic?.v ?? -Infinity) >= seuil) {
    return { niveau, texte: `${nom} · pic à ${degres(pic.v)} à ${heureParis(pic.date)}, au-dessus du seuil de ${seuil} °C` };
  }
  return { niveau, texte: `${nom} · ${degres(actuelle)}, proche du seuil de ${seuil} °C` };
}

// Relevés d’une clé : dernière valeur, pic daté et série complète (null pour les trous).
function mesure(hist, cle, { min = -40, max = 150, repli = null } = {}) {
  const valeurs = hist.map((r) => num(r?.[cle], min, max));
  let pic = null;
  valeurs.forEach((v, i) => { if (v !== null && (pic === null || v > pic.v)) pic = { v, i, date: hist[i]?.date }; });
  const derniere = valeurs.findLast((v) => v !== null);
  return { valeurs, pic, actuelle: derniere ?? repli };
}

// Axe du temps : les dernières 24 h, ou seulement la période couverte quand les relevés commencent plus tard.
function axeTemps(hist, fin, presente) {
  const dates = hist.map((r) => num(r?.date));
  const premier = hist.findIndex((r, i) => dates[i] !== null && presente(i));
  if (!Number.isFinite(fin) || premier < 0) return null;
  let debut = fin - JOUR, depuis = null;
  if (dates[premier] - debut > HEURE) { debut = dates[premier]; depuis = heureParis(debut); }
  const duree = Math.max(PAS, fin - debut);
  const pas = [1, 2, 3, 4, 6].find((h) => duree / (h * HEURE) <= 5) ?? 6;
  const ticks = [];
  for (let t = fin; t >= debut; t -= pas * HEURE) ticks.unshift({ t: (t - debut) / duree, label: heureParis(t) });
  return { depuis, ticks, positions: dates.map((d) => d === null || d < debut ? null : (d - debut) / duree) };
}

function courbe(hist, fin, { titre, series, ...reste }) {
  const axe = axeTemps(hist, fin, (i) => series.some((s) => s.valeurs[i] !== null));
  if (!axe) return null;
  return { titre: titre + (axe.depuis ? ' · depuis ' + axe.depuis : ' · 24 h'), series, ...axe, ...reste };
}

const periode = (c) => c?.depuis ? 'depuis ' + c.depuis : 'sur 24 h';

// Plus chaud et plus froid de plusieurs sondes, relevé par relevé.
function extremes(hist, lignes) {
  const parReleve = hist.map((_, i) => lignes.map((l) => l.valeurs[i]).filter((v) => v !== null));
  return [parReleve.map((v) => v.length ? Math.max(...v) : null), parReleve.map((v) => v.length ? Math.min(...v) : null)];
}

function lignesDisques(hist, disques) {
  return disques.map((d) => {
    const m = mesure(hist, d.cle, { repli: d.temperature });
    const ok = m.valeurs.filter((v) => v !== null);
    const lecture = { actuelle: m.actuelle, pic: m.pic, seuil: d.seuil };
    return { ...d, ...m, min: ok.length ? Math.min(...ok) : null, max: ok.length ? Math.max(...ok) : null,
      couleur: COULEUR_NIVEAU[niveauTemperature(lecture)] ?? 'gris', alerte: alerteTemperature(d.nom, lecture) };
  });
}

function entete(data, machine, surveiller) {
  const NOM_MOMENT = { matin: 'Bilan du matin', soir: 'Bilan du soir' };
  const heureBilan = Number.isInteger(data.heureBilan) && data.heureBilan >= 0 && data.heureBilan <= 23 ? data.heureBilan : 21;
  const heure = typeof data.heure === 'string' && /^\d{2}:\d{2}$/.test(data.heure) ? ' · ' + data.heure : '';
  surveiller.sort((a, b) => (a.niveau === 'alerte' ? 0 : 1) - (b.niveau === 'alerte' ? 0 : 1));
  const niveau = surveiller.some((i) => i.niveau === 'alerte') ? 'alerte' : surveiller.length ? 'attention' : 'ok';
  return {
    machine, niveau, surveiller,
    sousTitre: (NOM_MOMENT[data.moment] ?? 'Bilan de ' + String(heureBilan).padStart(2, '0') + ' h') + ' · ' + jourParis(data.date) + heure,
    pastille: niveau === 'ok' ? 'Tout est normal' : pluriel(surveiller.length, 'point') + ' à surveiller',
  };
}

function disquesServeur(data) {
  return (data.disques || []).slice(0, 20).map((d, i) => ({
    nom: texteSain(String(d.dev || d.nom || ''), 'Disque ' + (i + 1), 14),
    modele: d.nom && d.nom !== d.dev ? texteSain(String(d.nom), '', 36) : '',
    cle: /^[a-z0-9._-]{1,32}$/i.test(d.dev || '') ? 't_' + d.dev : '', temperature: num(d.temperature, -40, 150),
    seuil: num(d.seuil, 0, 100) ?? SEUIL_DISQUE,
  }));
}

function modeleServeur(data, hist, fin) {
  const dernier = hist.findLast(Boolean) ?? {};
  const surveiller = [], tuiles = [];
  const disques = lignesDisques(hist, disquesServeur(data));

  const manque = num(dernier.raidDegrades, 0, 128);
  if (manque > 0) surveiller.push({ niveau: 'alerte', texte: 'RAID dégradé · ' + pluriel(manque, 'membre manquant', 'membres manquants') });
  const cpuTemp = { ...mesure(hist, 'temperature'), seuil: SEUIL_PROCESSEUR };
  const alerteCpu = alerteTemperature('Processeur', cpuTemp);
  if (alerteCpu) surveiller.push(alerteCpu);
  for (const d of disques) if (d.alerte) surveiller.push(d.alerte);

  const volumes = (data.volumes || []).slice(0, 8).map((v, i) => ({ nom: texteSain(String(v.nom || ''), 'Volume ' + (i + 1), 32), p: num(v.pourcentage, 0, 100) }))
    .filter((v) => v.p !== null);
  if (!volumes.length && num(dernier.volume, 0, 100) !== null) volumes.push({ nom: 'Volume', p: dernier.volume });
  for (const v of volumes) {
    const niveau = niveauVolume(v.p);
    if (niveau !== 'ok') surveiller.push({ niveau, texte: 'Volume ' + v.nom + ' · ' + pct(v.p) + ' occupé' });
  }
  const enDefaut = num(data.docker?.enDefaut, 0, 200), actifs = num(data.docker?.actifs, 0, 200);
  if (enDefaut > 0) surveiller.push({ niveau: 'alerte', texte: pluriel(enDefaut, 'conteneur') + ' en défaut' });
  const alertes = num(data.alertes, 1, 1000);
  if (alertes !== null) surveiller.push({ niveau: 'attention', texte: pluriel(alertes, 'alerte active', 'alertes actives') + ' dans le portail' });

  if (cpuTemp.actuelle !== null) {
    tuiles.push({ titre: 'Température processeur', valeur: degres(cpuTemp.actuelle), couleur: COULEUR_NIVEAU[niveauTemperature(cpuTemp)],
      sous: 'seuil ' + SEUIL_PROCESSEUR + ' °C · pic ' + degres(cpuTemp.pic.v), visuel: { type: 'spark', values: cpuTemp.valeurs, min: 20, max: 100 } });
  }
  const plein = volumes.reduce((a, v) => (a && a.p >= v.p ? a : v), null);
  if (plein) {
    tuiles.push({ titre: 'Stockage', valeur: pct(plein.p), couleur: COULEUR_NIVEAU[niveauVolume(plein.p)],
      sous: volumes.length > 1 ? 'le plus rempli · ' + plein.nom : 'occupation actuelle', visuel: { type: 'barre', value: plein.p / 100 } });
  }
  if (manque !== null) {
    const attendus = Number.isInteger(data.raid?.attendus) && data.raid.attendus > 0 && data.raid.attendus <= 24 && manque <= data.raid.attendus
      ? data.raid.attendus : null;
    tuiles.push({ titre: 'RAID', valeur: manque ? 'Dégradé' : 'Sain', couleur: manque ? 'rouge' : 'vert',
      sous: attendus ? (attendus - manque) + '/' + attendus + ' membres' : manque ? pluriel(manque, 'membre manquant', 'membres manquants') : 'aucun membre manquant',
      visuel: attendus && { type: 'carres', colors: Array.from({ length: attendus }, (_, i) => i < attendus - manque ? 'vert' : 'rouge') } });
  }
  if (actifs !== null) {
    tuiles.push({ titre: 'Conteneurs', valeur: pluriel(actifs, 'en cours', 'en cours'), couleur: enDefaut ? 'rouge' : 'vert',
      sous: enDefaut ? pluriel(enDefaut, 'en défaut', 'en défaut') : 'aucun en défaut' });
  }
  const plex = data.plex;
  if (plex && num(plex.lectures, 0, 10_000) !== null) {
    const minutes = num(plex.minutes, 0, 1440), spectateurs = num(plex.spectateurs, 0, 1000);
    tuiles.push({ titre: 'Plex · 24 h', valeur: pluriel(plex.lectures, 'lecture'), couleur: 'ambre',
      sous: [spectateurs === null ? '' : pluriel(spectateurs, 'spectateur'),
        minutes === null ? '' : Math.floor(minutes / 60) + ' h ' + String(Math.floor(minutes) % 60).padStart(2, '0')].filter(Boolean).join(' · ') });
  }

  const [chaud, froid] = extremes(hist, disques);
  const picDisque = disques.filter((d) => d.pic).sort((a, b) => b.pic.v - a.pic.v)[0];
  const cpu = mesure(hist, 'cpu', { min: 0, max: 100 }), memoire = mesure(hist, 'memoire', { min: 0, max: 100 });
  const moyenne = (v) => { const ok = v.filter((x) => x !== null); return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null; };
  const courbes = [
    courbe(hist, fin, { titre: 'Températures des disques', min: 20, max: 70, seuil: picDisque?.seuil ?? SEUIL_DISQUE,
      series: [{ valeurs: chaud, couleur: 'bleu', nom: 'plus chaud' }, { valeurs: froid, couleur: 'menthe', nom: 'plus froid' }],
      pic: picDisque && { i: picDisque.pic.i, v: picDisque.pic.v, texte: 'Pic ' + degres(picDisque.pic.v) + ' · ' + picDisque.nom + ' · ' + heureParis(picDisque.pic.date) } }),
    courbe(hist, fin, { titre: 'Processeur et mémoire', min: 0, max: 100, aire: true,
      series: [{ valeurs: cpu.valeurs, couleur: 'bleu', nom: 'processeur · moyenne ' + pct(moyenne(cpu.valeurs)) },
        { valeurs: memoire.valeurs, couleur: 'violet', nom: 'mémoire · ' + pct(memoire.actuelle) }],
      pic: cpu.pic && { i: cpu.pic.i, v: cpu.pic.v, texte: 'Pic ' + pct(cpu.pic.v) + ' · ' + heureParis(cpu.pic.date) } }),
  ].filter(Boolean);
  return { ...entete(data, 'Serveur', surveiller), accent: 'ardoise', tuiles, courbes,
    disques: { titre: 'Disques · plage ' + periode(courbes[0]), lignes: disques }, sources: 'Sources · supervision · SMART' + (plex ? ' · Plex' : '') };
}

function modeleSynology(data, hist, fin) {
  const dernier = hist.findLast(Boolean) ?? {};
  const surveiller = [], tuiles = [];
  const baies = lignesDisques(hist, (data.nasDisques || []).slice(0, 8).map((d, i) => ({
    nom: texteSain(String(d.nom || ''), 'Baie ' + (i + 1), 14), modele: texteSain(String(d.modele || ''), '', 36),
    cle: /^nas_t_[1-8]$/.test(d.cle || '') ? d.cle : 'nas_t_' + (i + 1), temperature: num(d.temperature, -40, 150), seuil: num(d.seuil, 0, 100) ?? SEUIL_DISQUE,
  })));
  const raid = num(data.nasRaid, 0, 1);
  if (raid === 1) surveiller.push({ niveau: 'alerte', texte: 'Groupe de stockage dégradé' });
  for (const b of baies) if (b.alerte) surveiller.push(b.alerte);
  const volume = num(dernier.nas_volume, 0, 100), niveau = niveauVolume(volume);
  if (niveau && niveau !== 'ok') surveiller.push({ niveau, texte: 'Volume · ' + pct(volume) + ' occupé' });
  if (data.smb === false) surveiller.push({ niveau: 'attention', texte: 'Partages SMB · le NAS ne répond pas' });
  if (data.dsmDisponible === true) surveiller.push({ niveau: 'attention', texte: 'Mise à jour DSM disponible' });

  if (raid !== null || baies.length) {
    tuiles.push({ titre: 'Groupe de stockage', valeur: raid === 1 ? 'Dégradé' : raid === 0 ? 'Sain' : pluriel(baies.length, 'baie'),
      couleur: raid === 1 ? 'rouge' : raid === 0 ? 'vert' : 'blanc', sous: pluriel(baies.length, 'baie suivie', 'baies suivies'),
      visuel: baies.length ? { type: 'carres', colors: baies.map((b) => b.couleur) } : null });
  }
  if (volume !== null) tuiles.push({ titre: 'Volume', valeur: pct(volume), couleur: COULEUR_NIVEAU[niveau], sous: 'occupation actuelle', visuel: { type: 'barre', value: volume / 100 } });
  if (typeof data.smb === 'boolean') {
    tuiles.push({ titre: 'Partages SMB', valeur: data.smb ? 'En ligne' : 'Muets', couleur: data.smb ? 'vert' : 'ambre', sous: 'réponse du NAS' });
  }
  if (typeof data.dsmDisponible === 'boolean') {
    tuiles.push({ titre: 'DSM', valeur: data.dsmDisponible ? 'Mise à jour' : 'À jour', couleur: data.dsmDisponible ? 'ambre' : 'vert',
      sous: data.dsmDisponible ? 'une version est disponible' : 'aucune mise à jour' });
  }
  const [chaud, froid] = extremes(hist, baies);
  const pic = baies.filter((b) => b.pic).sort((a, b) => b.pic.v - a.pic.v)[0];
  const courbes = [courbe(hist, fin, { titre: 'Températures des baies', min: 20, max: 70, seuil: pic?.seuil ?? SEUIL_DISQUE,
    series: [{ valeurs: chaud, couleur: 'bleu', nom: 'plus chaude' }, { valeurs: froid, couleur: 'menthe', nom: 'plus froide' }],
    pic: pic && { i: pic.pic.i, v: pic.pic.v, texte: 'Pic ' + degres(pic.pic.v) + ' · ' + pic.nom + ' · ' + heureParis(pic.pic.date) } })].filter(Boolean);
  return { ...entete(data, 'Synology', surveiller), accent: 'synology', tuiles, courbes,
    disques: { titre: 'Baies · plage ' + periode(courbes[0]), lignes: baies }, sources: 'Sources · DSM · SMART' };
}

export function modeleBilan(data = {}, variante = 'serveur') {
  const hist = Array.isArray(data.historique) ? data.historique.slice(-288) : [];
  // Fin de l’axe : le dernier relevé ; à défaut, la date du bilan.
  const fin = hist.findLast((r) => num(r?.date) !== null)?.date ?? num(data.date);
  return variante === 'synology' ? modeleSynology(data, hist, fin) : modeleServeur(data, hist, fin);
}
