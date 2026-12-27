-- Post-migration SQL for MySQL. Adds the FULLTEXT index that powers keyword
-- retrieval (MATCH ... AGAINST), replacing the Postgres tsvector + GIN index.
-- Idempotent: guarded against re-runs via information_schema.

SET @exists := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE()
    AND table_name = 'chunks'
    AND index_name = 'chunks_text_ft'
);
SET @ddl := IF(@exists = 0,
  'ALTER TABLE `chunks` ADD FULLTEXT INDEX `chunks_text_ft` (`text`)',
  'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
