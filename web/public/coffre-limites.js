// Le navigateur, l’API et l’outil du conteneur acceptent la même enveloppe.
export const LIMITE_CLAIR_COFFRE = 16 * 1024 ** 2;
export const LIMITE_ARCHIVE_COFFRE = Math.ceil(LIMITE_CLAIR_COFFRE / 3) * 4 + 256;
