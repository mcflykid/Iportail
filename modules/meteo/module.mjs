// Le registre privé ouvre et ferme la surveillance selon l’état du module.
export function creerModule({ demarrerVigilance } = {}) {
  let arreter;
  function suspendre() { arreter?.(); arreter = undefined; }
  return { demarrer() { arreter ??= demarrerVigilance?.(); }, suspendre, arreter: suspendre };
}
