-- Migration 007: índice de retenção/TTL em user_states e metadados de auditoria
-- opcionais (created_by, updated_by, deleted_at) nas entidades administráveis.

DELIMITER //
DROP PROCEDURE IF EXISTS migrate_retention_and_governance//
CREATE PROCEDURE migrate_retention_and_governance()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'user_states' AND index_name = 'idx_user_states_updated_at'
  ) THEN
    CREATE INDEX idx_user_states_updated_at ON user_states (updated_at);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'docs' AND column_name = 'created_by'
  ) THEN
    ALTER TABLE docs ADD COLUMN created_by INT NULL AFTER is_active;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'docs' AND column_name = 'updated_by'
  ) THEN
    ALTER TABLE docs ADD COLUMN updated_by INT NULL AFTER created_by;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'docs' AND column_name = 'deleted_at'
  ) THEN
    ALTER TABLE docs ADD COLUMN deleted_at TIMESTAMP NULL AFTER updated_at;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'important_links' AND column_name = 'created_by'
  ) THEN
    ALTER TABLE important_links ADD COLUMN created_by INT NULL AFTER is_active;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'important_links' AND column_name = 'updated_by'
  ) THEN
    ALTER TABLE important_links ADD COLUMN updated_by INT NULL AFTER created_by;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'important_links' AND column_name = 'deleted_at'
  ) THEN
    ALTER TABLE important_links ADD COLUMN deleted_at TIMESTAMP NULL AFTER updated_at;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'notices' AND column_name = 'created_by'
  ) THEN
    ALTER TABLE notices ADD COLUMN created_by INT NULL AFTER is_active;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'notices' AND column_name = 'updated_by'
  ) THEN
    ALTER TABLE notices ADD COLUMN updated_by INT NULL AFTER created_by;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'notices' AND column_name = 'deleted_at'
  ) THEN
    ALTER TABLE notices ADD COLUMN deleted_at TIMESTAMP NULL AFTER updated_at;
  END IF;
END//
DELIMITER ;

CALL migrate_retention_and_governance();
DROP PROCEDURE IF EXISTS migrate_retention_and_governance;
