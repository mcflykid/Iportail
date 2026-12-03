PRAGMA journal_mode = WAL;
PRAGMA wal_autocheckpoint = 0;
PRAGMA wal_checkpoint(TRUNCATE);
INSERT INTO mesures VALUES (1735689600000, '{"cpu":42}');
