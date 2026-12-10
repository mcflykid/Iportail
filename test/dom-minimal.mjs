// DOM réduit au strict nécessaire pour tester sans navigateur le contenu construit par `el` et `svg`.
class Noeud extends EventTarget {
  constructor(balise) { super(); this.tagName = balise.toUpperCase(); this.enfants = []; this.attributs = {}; this.className = ''; this.texte = ''; }
  get children() { return this.enfants.filter((enfant) => enfant.tagName !== '#TEXT'); }
  set textContent(v) { this.texte = String(v); this.enfants = []; }
  get textContent() { return this.texte + this.enfants.map((e) => e.textContent ?? String(e)).join(''); }
  get value() { return this.valeur ?? this.attributs.value ?? this.enfants[0]?.attributs?.value ?? ''; }
  set value(v) { this.valeur = String(v); }
  setAttribute(nom, v) { this.attributs[nom] = String(v); }
  getAttribute(nom) { return this.attributs[nom] ?? null; }
  append(...noeuds) { this.enfants.push(...noeuds.map((n) => typeof n === 'string' ? Object.assign(new Noeud('#text'), { texte: n }) : n)); }
  replaceChildren(...noeuds) { this.enfants = []; this.texte = ''; this.append(...noeuds); }
  // Sélecteurs acceptés : « balise » et « parent > enfant ».
  tous(selecteur) {
    const [parent, enfant] = selecteur.split(' > ');
    return this.enfants.flatMap((n) => [
      ...(enfant ? this.tagName === parent.toUpperCase() && n.tagName === enfant.toUpperCase() ? [n] : []
        : n.tagName === parent.toUpperCase() ? [n] : []),
      ...n.tous(selecteur),
    ]);
  }
}

export function installerDom() {
  globalThis.document = { createElement: (b) => new Noeud(b), createElementNS: (_, b) => new Noeud(b), addEventListener() {} };
}
