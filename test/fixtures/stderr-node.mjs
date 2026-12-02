// Node 22 annonce le chargement de node:sqlite sur stderr avant les messages de l’import.
export function stderrSansAvertissementSqlite({ pid, stderr }) {
  const avertissement = `(node:${pid}) ExperimentalWarning: SQLite is an experimental feature and might change at any time\n`
    + '(Use `node --trace-warnings ...` to show where the warning was created)\n';
  return stderr.startsWith(avertissement) ? stderr.slice(avertissement.length) : stderr;
}
