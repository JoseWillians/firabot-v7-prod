-- Migration 008: tabela operational_alerts para registrar quedas, erros críticos
-- e status da sessão WhatsApp para exibição no Painel Administrativo e alertas.

CREATE TABLE IF NOT EXISTS operational_alerts (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    event_type VARCHAR(60) NOT NULL,
    severity VARCHAR(20) NOT NULL DEFAULT 'error',
    whatsapp_status VARCHAR(30) NULL,
    status_code SMALLINT UNSIGNED NULL,
    message VARCHAR(500) NOT NULL,
    reason_detail VARCHAR(1000) NULL,
    email_sent TINYINT(1) NOT NULL DEFAULT 0,
    resolved_at TIMESTAMP NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_operational_alerts_created_at (created_at),
    INDEX idx_operational_alerts_resolved_created (resolved_at, created_at),
    INDEX idx_operational_alerts_event_created (event_type, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
