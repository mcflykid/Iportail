// Les familles du lot pilote correspondent aux lectures de l’accueil. Les autres widgets restent à la demande.
function sourcePublique(widget) {
  if (widget?.type === 'lecture') return ['lecture'];
  if (widget?.type === 'disques' && ['nexus', 'synology'].includes(widget.config?.source)) {
    return ['disques', widget.config.source];
  }
}

function sourcePrivee(widget, emplacement) {
  if (widget?.type !== 'prive-appareil') return;
  const { appareil, variante } = widget.config ?? {};
  if (appareil === 'synology' && (variante || emplacement.h > 2)) return ['serveur', appareil];
  if (appareil === 'freebox' && variante) return ['serveur', appareil];
  if (['freebox', 'imprimante'].includes(appareil)) return ['service', appareil];
}

function pagesUtiles(disposition, estPrivee, identifier, cacheWidget) {
  if (!disposition || !cacheWidget) return [];
  const pages = [];
  const dejaChoisis = new Set();
  for (const page of disposition.pages) {
    if (Boolean(page.prive) !== estPrivee) continue;
    const lecteurs = [];
    for (const emplacement of page.elements) {
      // La première carte d’une pile est celle qui apparaît à l’ouverture.
      const id = emplacement.type === 'widget' ? emplacement.id
        : emplacement.type === 'pile' ? disposition.piles?.[emplacement.id]?.widgets[0] : null;
      if (!id) continue;
      const source = identifier(disposition.widgets[id], emplacement);
      if (!source) continue;
      const cle = source.join(':');
      if (dejaChoisis.has(cle)) continue;
      let lire;
      try { lire = cacheWidget(...source); } catch { continue; }  // configuration indisponible
      if (!lire) continue;
      dejaChoisis.add(cle);
      lecteurs.push(lire);
      if (lecteurs.length === 2) break;
    }
    if (lecteurs.length) pages.push(lecteurs);
    if (pages.length === 2) break;
  }
  return pages;
}

// Une seule passe au démarrage. Les deux premières pages utiles de chaque portée alternent.
// Le plafond borne le démarrage de nouvelles lectures, sans interrompre une collecte partagée avec une requête.
export async function prechaufferWidgets({ publique, privee, sources, privees, signal }) {
  const publics = pagesUtiles(publique, false, sourcePublique, sources?.cacheWidget);
  const prives = pagesUtiles(privee, true, sourcePrivee, privees?.cacheWidget);
  const lecteurs = [...new Set([publics[0], prives[0], publics[1], prives[1]].flat().filter(Boolean))];
  const echeance = performance.now() + 10_000;
  let index = 0;
  async function relever() {
    while (index < lecteurs.length && !signal?.aborted && performance.now() < echeance) {
      const lire = lecteurs[index++];
      try { await lire(); } catch { /* La lecture normale garde son repli et son délai de reprise. */ }
      // Le cache peut rendre un ancien relevé pendant qu’une collecte se poursuit en arrière-plan.
      await lire.attendre();
    }
  }
  await Promise.all([relever(), relever()]);
}
