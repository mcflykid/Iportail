// Un signal par instance et par activation. Les lectures qui se terminent après le retrait sont périmées.
const lectures = new WeakMap();

export function signalLectureModule(instance) {
  if (!lectures.has(instance)) lectures.set(instance, new AbortController());
  return lectures.get(instance).signal;
}

export function retirerLecturesModule(instance) {
  const controle = lectures.get(instance);
  if (!controle) return;
  lectures.delete(instance);
  controle.abort();
}
