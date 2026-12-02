// Le garde-fou maintient la boucle active pendant l’attente des minuteurs unref() du serveur.
export async function attendreAvant(operation, delai, message) {
  let minuteur;
  const limite = new Promise((_, rejeter) => {
    minuteur = setTimeout(() => rejeter(new Error(message)), delai);
  });
  try {
    return await Promise.race([operation, limite]);
  } finally {
    clearTimeout(minuteur);
  }
}
