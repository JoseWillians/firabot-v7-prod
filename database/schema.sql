-- =========================================================
-- Schema do banco de dados do FiraBot v7
-- Projeto: Bot de WhatsApp para atendimento acadêmico IFMA
-- Banco sugerido: MySQL 8+
-- =========================================================

-- O banco ativo é criado pelo MySQL Compose a partir de MYSQL_DATABASE.
-- Este arquivo deve ser aplicado dentro do banco selecionado, sem fixar nome
-- próprio, para manter schema, migrations e aplicação no mesmo destino.

-- Helper idempotente para reaplicar o schema em bancos locais já existentes.
-- MySQL não aceita CREATE INDEX IF NOT EXISTS em todas as versões 8.x.
DELIMITER //
DROP PROCEDURE IF EXISTS add_index_if_missing//
CREATE PROCEDURE add_index_if_missing(
  IN p_table_name VARCHAR(64),
  IN p_index_name VARCHAR(64),
  IN p_create_sql TEXT
)
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM information_schema.statistics
     WHERE table_schema = DATABASE()
       AND table_name = p_table_name
       AND index_name = p_index_name
  ) THEN
    SET @index_sql = p_create_sql;
    PREPARE stmt FROM @index_sql;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END//
DROP PROCEDURE IF EXISTS add_column_if_missing//
CREATE PROCEDURE add_column_if_missing(
  IN p_table_name VARCHAR(64),
  IN p_column_name VARCHAR(64),
  IN p_alter_sql TEXT
)
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = p_table_name
       AND column_name = p_column_name
  ) THEN
    SET @column_sql = p_alter_sql;
    PREPARE stmt FROM @column_sql;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END//
DELIMITER ;

-- =========================================================
-- 1. TABELA DE USUÁRIOS
-- Guarda os usuários que já conversaram com o bot.
-- phone_number é único para evitar duplicidade de cadastro.
-- =========================================================
CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    phone_number VARCHAR(255) UNIQUE NOT NULL,
    whatsapp_jid VARCHAR(191),
    phone_e164 VARCHAR(20),
    full_name VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CALL add_index_if_missing('users', 'idx_users_whatsapp_jid', 'CREATE INDEX idx_users_whatsapp_jid ON users (whatsapp_jid)');
CALL add_index_if_missing('users', 'idx_users_phone_e164', 'CREATE INDEX idx_users_phone_e164 ON users (phone_e164)');

-- =========================================================
-- 2. TABELA DE ESTADOS DO USUÁRIO
-- Controla em qual menu/fluxo cada usuário está.
-- Isso evita que uma opção de submenu seja interpretada como opção do menu principal.
-- Estados esperados inicialmente: main, docs, curso, suporte, encerrado.
-- =========================================================
CREATE TABLE IF NOT EXISTS user_states (
    user_id INT PRIMARY KEY,
    state VARCHAR(50) NOT NULL DEFAULT 'main',
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_user_states_user
      FOREIGN KEY (user_id) REFERENCES users(id)
      ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Índice auxiliar para consultas por estado e expiração por TTL, útil em debug/relatórios e limpeza.
CALL add_index_if_missing('user_states', 'idx_user_states_state', 'CREATE INDEX idx_user_states_state ON user_states (state)');
CALL add_index_if_missing('user_states', 'idx_user_states_updated_at', 'CREATE INDEX idx_user_states_updated_at ON user_states (updated_at)');

-- =========================================================
-- 3. TABELA DE LOGS
-- Registra interações, erros e eventos importantes do bot.
-- A coluna message mantém compatibilidade com versões anteriores.
-- Os campos estruturados ajudam auditoria sem salvar conteúdo sensível completo.
-- =========================================================
CREATE TABLE IF NOT EXISTS logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    -- Campo legado mantido para compatibilidade. Novos registros não guardam
    -- a mensagem integral; use message_preview para diagnóstico minimizado.
    message TEXT NULL,
    message_preview VARCHAR(255),
    state VARCHAR(50),
    state_before VARCHAR(50),
    state_after VARCHAR(50),
    event_type VARCHAR(50) DEFAULT 'MESSAGE_RECEIVED',
    command VARCHAR(100),
    menu VARCHAR(100),
    document_id VARCHAR(100),
    success TINYINT(1),
    error_message VARCHAR(255),
    result_code SMALLINT UNSIGNED,
    correlation_id VARCHAR(191),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_logs_user
      FOREIGN KEY (user_id) REFERENCES users(id)
      ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Registro das migrations aplicadas em bancos já existentes. O schema base
-- continua idempotente, enquanto mudanças incrementais ganham rastreabilidade.
CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(191) PRIMARY KEY,
    checksum CHAR(64) NOT NULL,
    applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Índices para facilitar auditoria e consultas recentes.
CALL add_index_if_missing('logs', 'idx_logs_user_id', 'CREATE INDEX idx_logs_user_id ON logs (user_id)');
CALL add_index_if_missing('logs', 'idx_logs_created_at', 'CREATE INDEX idx_logs_created_at ON logs (created_at)');
CALL add_index_if_missing('logs', 'idx_logs_event_type', 'CREATE INDEX idx_logs_event_type ON logs (event_type)');
CALL add_index_if_missing('logs', 'idx_logs_success', 'CREATE INDEX idx_logs_success ON logs (success)');
CALL add_index_if_missing('logs', 'idx_logs_result_code', 'CREATE INDEX idx_logs_result_code ON logs (result_code)');
CALL add_index_if_missing('logs', 'idx_logs_correlation_id', 'CREATE INDEX idx_logs_correlation_id ON logs (correlation_id)');

-- =========================================================
-- 4. TABELA DINÂMICA DE DOCUMENTOS
-- Permite montar menus de documentos a partir do banco,
-- evitando deixar tudo fixo dentro do messageHandler.
-- =========================================================
CREATE TABLE IF NOT EXISTS docs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    path VARCHAR(255) NOT NULL,
    summary TEXT,
    category_code VARCHAR(50),
    category_label VARCHAR(100),
    sort_order INT,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_docs_path (path),
    INDEX idx_docs_is_active (is_active),
    INDEX idx_docs_category_active_sort (category_code, is_active, sort_order, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =========================================================
-- 5. DOCUMENTOS INICIAIS
-- O ON DUPLICATE KEY evita duplicar registros caso o script seja executado novamente.
-- Atenção: os arquivos PDF precisam existir nesses caminhos dentro do projeto/container.
-- A categoria CAE fica preparada para cadastro futuro, sem registros iniciais.
-- =========================================================
INSERT INTO docs (id, name, path, summary, category_code, category_label, sort_order, is_active) VALUES
(1, 'Requerimento Acadêmico', './documentos/drca/requerimento-academico.pdf', 'Use este requerimento para solicitar serviços acadêmicos gerais junto à DRCA, como ajustes, declarações ou outros procedimentos administrativos.', 'drca', 'DRCA', 1, 1),
(2, 'Requerimento Diploma Técnico', './documentos/drca/requerimento-diploma-tecnico.pdf', 'Use este formulário para solicitar emissão ou encaminhamento relacionado ao diploma de curso técnico.', 'drca', 'DRCA', 2, 1),
(3, 'Requerimento Superior', './documentos/drca/requerimento-superior.pdf', 'Use este requerimento para solicitações acadêmicas de cursos superiores, como aproveitamento, declarações ou demandas de registro acadêmico.', 'drca', 'DRCA', 3, 1),
(4, 'Termo de Desistência', './documentos/drca/termo-de-desistencia.pdf', 'Use este termo quando o estudante desejar formalizar a desistência do curso ou de vínculo acadêmico, conforme orientação institucional.', 'drca', 'DRCA', 4, 1),
(101, 'PPC - Engenharia de Computação 2022', './documentos/ppc/superior/eng_comp/ppc.eng_.comp_2022_.pdf', 'Este PPC apresenta a organização curricular, carga horária, perfil do egresso e regras acadêmicas do curso de Engenharia de Computação para as turmas vinculadas a essa matriz.', 'ppc_eng_comp', 'PPC - Engenharia de Computação', 1, 1),
(102, 'PPC - Engenharia de Computação 2024', './documentos/ppc/superior/eng_comp/ppc.eng_.comp_2024_.pdf', 'Este PPC descreve a matriz mais recente de Engenharia de Computação, com componentes curriculares, objetivos do curso e orientações acadêmicas para as turmas da nova estrutura.', 'ppc_eng_comp', 'PPC - Engenharia de Computação', 2, 1),
(201, 'PPC - Bacharelado em Administração 2022', './documentos/ppc/superior/bach_adm/ppc_adm_2022.pdf', 'Este PPC reúne as diretrizes do curso de Administração, incluindo matriz curricular, competências esperadas, carga horária e normas do percurso formativo.', 'ppc_bach_adm', 'PPC - Bacharelado em Administração', 1, 1),
(202, 'PPC - Bacharelado em Administração 2023', './documentos/ppc/superior/bach_adm/ppc_adm_2023.pdf', 'Este PPC apresenta a atualização do curso de Administração, servindo como referência para disciplinas, perfil profissional e organização acadêmica da matriz vigente.', 'ppc_bach_adm', 'PPC - Bacharelado em Administração', 2, 1),
(301, 'PPC - Licenciatura em Física 2019', './documentos/ppc/superior/lic_fis/ppc_fis_2019.pdf', 'Este PPC orienta a formação do licenciando em Física, detalhando disciplinas, estágios, práticas pedagógicas e requisitos da matriz de 2019.', 'ppc_lic_fis', 'PPC - Licenciatura em Física', 1, 1),
(302, 'PPC - Licenciatura em Física 2023', './documentos/ppc/superior/lic_fis/ppc_fis_2023.pdf', 'Este PPC apresenta a matriz atualizada da Licenciatura em Física, com foco na formação docente, componentes curriculares e atividades acadêmicas obrigatórias.', 'ppc_lic_fis', 'PPC - Licenciatura em Física', 2, 1),
(401, 'PPC - Tecnologia em Construção de Edifícios', './documentos/ppc/superior/grad_tce/ppc_tce.pdf', 'Este PPC descreve a estrutura do curso de Tecnologia em Construção de Edifícios, incluindo matriz curricular, competências profissionais e orientações para integralização.', 'ppc_grad_tce', 'PPC - Tecnologia em Construção de Edifícios', 1, 1),
(501, 'PPC - Engenharia Civil 2022', './documentos/ppc/superior/eng_civil/ppc_eng_civil_2022.pdf', 'Este PPC apresenta a organização acadêmica de Engenharia Civil, com matriz curricular, perfil do egresso, carga horária e requisitos do curso.', 'ppc_eng_civil', 'PPC - Engenharia Civil', 1, 1),
(601, 'PPC - Administração (PROEJA)', './documentos/ppc/medio/adm_proeja/ppcAdmProeja.pdf', 'Este PPC apresenta a organização curricular e as diretrizes do curso Técnico em Administração na modalidade PROEJA.', 'ppc_medio_adm_proeja', 'PPC - Administração (PROEJA)', 1, 1),
(602, 'PPC - Técnico em Edificações', './documentos/ppc/medio/tec_edific/PPEDI.pdf', 'Este PPC detalha a matriz curricular, carga horária e perfil profissional do curso Técnico em Edificações.', 'ppc_medio_edificacoes', 'PPC - Técnico em Edificações', 1, 1),
(603, 'PPC - Técnico em Eletroeletrônica', './documentos/ppc/medio/tec_eletroeletronica/PPCELETROE.pdf', 'Este PPC apresenta os componentes curriculares, objetivos e regras do curso Técnico em Eletroeletrônica.', 'ppc_medio_eletroeletronica', 'PPC - Técnico em Eletroeletrônica', 1, 1),
(604, 'PPC - Técnico em Eletromecânica', './documentos/ppc/medio/tec_eletromecanica/ppc.pdf', 'Este PPC reúne a estrutura formativa e a matriz curricular do curso Técnico em Eletromecânica.', 'ppc_medio_eletromecanica', 'PPC - Técnico em Eletromecânica', 1, 1),
(605, 'PPC - Técnico em Informática', './documentos/ppc/medio/tec_informatica/ppcTecInfor.pdf', 'Este PPC descreve a organização acadêmica, disciplinas e perfil do egresso do curso Técnico em Informática.', 'ppc_medio_informatica', 'PPC - Técnico em Informática', 1, 1),
(606, 'PPC - Técnico em Logística', './documentos/ppc/medio/tec_logistica/PPC_LOGISTICA.pdf', 'Este PPC apresenta a matriz curricular e orientações acadêmicas do curso Técnico em Logística.', 'ppc_medio_logistica', 'PPC - Técnico em Logística', 1, 1)
ON DUPLICATE KEY UPDATE
    name = VALUES(name),
    path = VALUES(path),
    summary = VALUES(summary),
    category_code = VALUES(category_code),
    category_label = VALUES(category_label),
    sort_order = VALUES(sort_order),
    is_active = VALUES(is_active),
    updated_at = CURRENT_TIMESTAMP;

-- =========================================================
-- 6. LINKS IMPORTANTES ADMINISTRÁVEIS
-- Conteúdo simples exibível pelo painel e preparado para futura leitura pelo bot.
-- Não armazena credenciais nem HTML livre.
-- =========================================================
CREATE TABLE IF NOT EXISTS important_links (
    id INT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(180) NOT NULL,
    url VARCHAR(500) NOT NULL,
    scope VARCHAR(80) NOT NULL DEFAULT 'Global',
    sector_code VARCHAR(50),
    sector_label VARCHAR(100),
    sort_order INT,
    source VARCHAR(180),
    content_owner VARCHAR(120),
    reviewed_at TIMESTAMP NULL,
    expires_at TIMESTAMP NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_important_links_url (url),
    INDEX idx_important_links_active_sort (is_active, sort_order, id),
    INDEX idx_important_links_sector_active_sort (sector_code, is_active, sort_order, id),
    INDEX idx_important_links_expires_at (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO important_links (id, title, url, scope, sector_code, sector_label, sort_order, is_active) VALUES
(1, 'SUAP IFMA', 'https://suap.ifma.edu.br/accounts/login/?next=/', 'Global', NULL, 'Global', 1, 1),
(2, 'Campus Santa Inês', 'https://santaines.ifma.edu.br/', 'Global', NULL, 'Global', 2, 1)
ON DUPLICATE KEY UPDATE
    title = VALUES(title),
    scope = VALUES(scope),
    sector_code = VALUES(sector_code),
    sector_label = VALUES(sector_label),
    sort_order = VALUES(sort_order),
    is_active = VALUES(is_active),
    updated_at = CURRENT_TIMESTAMP;

-- =========================================================
-- 7. EDITAIS ADMINISTRÁVEIS
-- Cadastro curado de editais enquanto a sincronização automática não existe.
-- =========================================================
CREATE TABLE IF NOT EXISTS notices (
    id INT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    url VARCHAR(500),
    status VARCHAR(80) NOT NULL,
    source VARCHAR(180) NOT NULL,
    sector_code VARCHAR(50),
    sector_label VARCHAR(100),
    sort_order INT,
    content_owner VARCHAR(120),
    reviewed_at TIMESTAMP NULL,
    expires_at TIMESTAMP NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_notices_url (url),
    INDEX idx_notices_active_sort (is_active, sort_order, id),
    INDEX idx_notices_sector_active_sort (sector_code, is_active, sort_order, id),
    INDEX idx_notices_expires_at (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO notices (id, title, url, status, source, sector_code, sector_label, sort_order, is_active) VALUES
(1, 'Editais disponíveis no campus', 'https://processoseletivo.ifma.edu.br/', 'Ativo', 'Site oficial do campus', NULL, 'Global', 1, 1),
(2, 'Sincronização automática de editais', NULL, 'Futuro', 'Roadmap', NULL, 'Global', 2, 0)
ON DUPLICATE KEY UPDATE
    title = VALUES(title),
    status = VALUES(status),
    source = VALUES(source),
    sector_code = VALUES(sector_code),
    sector_label = VALUES(sector_label),
    sort_order = VALUES(sort_order),
    is_active = VALUES(is_active),
    updated_at = CURRENT_TIMESTAMP;

-- =========================================================
-- 8. BASE DO PAINEL ADMINISTRATIVO
-- Estrutura inicial para RBAC por setor. O painel tem prioridade antes da IA
-- e deve permitir que cada administrador gerencie apenas sua área.
-- =========================================================
CREATE TABLE IF NOT EXISTS sectors (
    id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(50) UNIQUE NOT NULL,
    name VARCHAR(100) NOT NULL,
    description VARCHAR(255),
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_roles (
    id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(50) UNIQUE NOT NULL,
    name VARCHAR(100) NOT NULL,
    description VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    email VARCHAR(180) UNIQUE NOT NULL,
    enrollment_code VARCHAR(50) UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role_id INT NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_admin_users_role
      FOREIGN KEY (role_id) REFERENCES admin_roles(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Compatibilidade para bancos criados antes do login por matrícula.
CALL add_column_if_missing(
  'admin_users',
  'enrollment_code',
  'ALTER TABLE admin_users ADD COLUMN enrollment_code VARCHAR(50) UNIQUE AFTER email'
);

CREATE TABLE IF NOT EXISTS admin_user_sectors (
    admin_user_id INT NOT NULL,
    sector_id INT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (admin_user_id, sector_id),
    CONSTRAINT fk_admin_user_sectors_user
      FOREIGN KEY (admin_user_id) REFERENCES admin_users(id)
      ON DELETE CASCADE,
    CONSTRAINT fk_admin_user_sectors_sector
      FOREIGN KEY (sector_id) REFERENCES sectors(id)
      ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    admin_user_id INT,
    action VARCHAR(100) NOT NULL,
    entity_type VARCHAR(100),
    entity_id VARCHAR(100),
    details JSON,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_admin_audit_logs_user
      FOREIGN KEY (admin_user_id) REFERENCES admin_users(id)
      ON DELETE SET NULL,
    INDEX idx_admin_audit_created_at (created_at),
    INDEX idx_admin_audit_action (action)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =========================================================
-- 9. FILA DE SUPORTE SETORIAL
-- Guarda solicitações abertas pelo fluxo "7 - Suporte".
-- A mensagem é salva como preview operacional para reduzir exposição de dados
-- pessoais no painel enquanto a política de retenção final não é definida.
-- =========================================================
CREATE TABLE IF NOT EXISTS support_tickets (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT,
    sector_code VARCHAR(50) NOT NULL DEFAULT 'suporte',
    sector_label VARCHAR(100) NOT NULL DEFAULT 'Suporte',
    status VARCHAR(40) NOT NULL DEFAULT 'novo',
    message_preview VARCHAR(500) NOT NULL,
    internal_note VARCHAR(500),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    resolved_at TIMESTAMP NULL,
    expires_at TIMESTAMP NULL,
    CONSTRAINT fk_support_tickets_user
      FOREIGN KEY (user_id) REFERENCES users(id)
      ON DELETE SET NULL,
    INDEX idx_support_tickets_status_created (status, created_at),
    INDEX idx_support_tickets_sector_status (sector_code, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =========================================================
-- 10. ALERTAS OPERACIONAIS DO BOT
-- Registra desconexões, erros críticos e sessão encerrada (401)
-- para exibição no painel administrativo e trilha de auditoria.
-- =========================================================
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

CALL add_index_if_missing('support_tickets', 'idx_support_tickets_expires_at', 'CREATE INDEX idx_support_tickets_expires_at ON support_tickets (expires_at)');

INSERT INTO sectors (code, name, description, is_active) VALUES
('drca', 'DRCA', 'Documentos e informações de registro e controle acadêmico.', 1),
('cae', 'CAE', 'Atendimento estudantil e documentos da assistência estudantil.', 1),
('biblioteca', 'Biblioteca', 'Links, documentos e informações da biblioteca.', 1)
ON DUPLICATE KEY UPDATE
    name = VALUES(name),
    description = VALUES(description),
    is_active = VALUES(is_active),
    updated_at = CURRENT_TIMESTAMP;

INSERT INTO admin_roles (code, name, description) VALUES
('admin_principal', 'Administrador Principal', 'Acesso total ao painel, operação do bot e todos os setores.'),
('admin_setor', 'Administrador Setorial', 'Acesso restrito aos setores vinculados ao usuário.')
ON DUPLICATE KEY UPDATE
    name = VALUES(name),
    description = VALUES(description);

DROP PROCEDURE IF EXISTS add_index_if_missing;
DROP PROCEDURE IF EXISTS add_column_if_missing;
