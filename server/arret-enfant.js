// Le canal IPC hérité traverse le changement de compte, même sans CAP_KILL.
export const ARRET_ENFANT = 'arret-enfant';
const demandeIPC = new AbortController();

export function relayerArret() {
  if (!process.channel) return;
  const relayer = (message) => {
    if (message !== ARRET_ENFANT) return;
    process.off('message', relayer);
    demandeIPC.abort();
  };
  process.on('message', relayer);
  process.channel.unref();
}

export function ecouterArret(arreter) {
  const fermer = () => { void arreter(); };
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, fermer);
  // Le lanceur peut recevoir la demande pendant le démarrage, avant que le service sache se fermer.
  if (demandeIPC.signal.aborted) fermer();
  else demandeIPC.signal.addEventListener('abort', fermer, { once: true });
}
