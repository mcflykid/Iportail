// Le canal IPC hérité traverse le changement de compte, même sans CAP_KILL.
export const ARRET_ENFANT = 'arret-enfant';

export function relayerArret() {
  if (!process.channel) return;
  const relayer = (message) => {
    if (message !== ARRET_ENFANT) return;
    process.off('message', relayer);
    // Le signal émis par l’enfant lui-même déclenche sa fermeture habituelle.
    process.kill(process.pid, 'SIGTERM');
  };
  process.on('message', relayer);
  process.channel.unref();
}
