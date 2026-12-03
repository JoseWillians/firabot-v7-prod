-- Migration 009: atualiza caminhos dos PPCs do Ensino Superior para ./documentos/ppc/superior/
-- e cadastra os 6 PPCs do Ensino Médio / Técnico em ./documentos/ppc/medio/.

UPDATE docs SET path = './documentos/ppc/superior/eng_comp/ppc.eng_.comp_2022_.pdf', updated_at = CURRENT_TIMESTAMP WHERE id = 101;
UPDATE docs SET path = './documentos/ppc/superior/eng_comp/ppc.eng_.comp_2024_.pdf', updated_at = CURRENT_TIMESTAMP WHERE id = 102;
UPDATE docs SET path = './documentos/ppc/superior/bach_adm/ppc_adm_2022.pdf', updated_at = CURRENT_TIMESTAMP WHERE id = 201;
UPDATE docs SET path = './documentos/ppc/superior/bach_adm/ppc_adm_2023.pdf', updated_at = CURRENT_TIMESTAMP WHERE id = 202;
UPDATE docs SET path = './documentos/ppc/superior/lic_fis/ppc_fis_2019.pdf', updated_at = CURRENT_TIMESTAMP WHERE id = 301;
UPDATE docs SET path = './documentos/ppc/superior/lic_fis/ppc_fis_2023.pdf', updated_at = CURRENT_TIMESTAMP WHERE id = 302;
UPDATE docs SET path = './documentos/ppc/superior/grad_tce/ppc_tce.pdf', updated_at = CURRENT_TIMESTAMP WHERE id = 401;
UPDATE docs SET path = './documentos/ppc/superior/eng_civil/ppc_eng_civil_2022.pdf', updated_at = CURRENT_TIMESTAMP WHERE id = 501;

INSERT INTO docs (id, name, path, summary, category_code, category_label, sort_order, is_active) VALUES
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
