-- Migration 010: corrige acentuação UTF-8 (utf8mb4) nos registros de PPCs inseridos antes
-- do ajuste --default-character-set=utf8mb4 no cliente mysql de migração.

SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

UPDATE docs SET
  name = 'PPC - Engenharia de Computação 2022',
  summary = 'Este PPC apresenta a organização curricular, carga horária, perfil do egresso e regras acadêmicas do curso de Engenharia de Computação para as turmas vinculadas a essa matriz.',
  category_label = 'PPC - Engenharia de Computação',
  updated_at = CURRENT_TIMESTAMP
WHERE id = 101;

UPDATE docs SET
  name = 'PPC - Engenharia de Computação 2024',
  summary = 'Este PPC descreve a matriz mais recente de Engenharia de Computação, com componentes curriculares, objetivos do curso e orientações acadêmicas para as turmas da nova estrutura.',
  category_label = 'PPC - Engenharia de Computação',
  updated_at = CURRENT_TIMESTAMP
WHERE id = 102;

UPDATE docs SET
  name = 'PPC - Bacharelado em Administração 2022',
  summary = 'Este PPC reúne as diretrizes do curso de Administração, incluindo matriz curricular, competências esperadas, carga horária e normas do percurso formativo.',
  category_label = 'PPC - Bacharelado em Administração',
  updated_at = CURRENT_TIMESTAMP
WHERE id = 201;

UPDATE docs SET
  name = 'PPC - Bacharelado em Administração 2023',
  summary = 'Este PPC apresenta a atualização do curso de Administração, servindo como referência para disciplinas, perfil profissional e organização acadêmica da matriz vigente.',
  category_label = 'PPC - Bacharelado em Administração',
  updated_at = CURRENT_TIMESTAMP
WHERE id = 202;

UPDATE docs SET
  name = 'PPC - Licenciatura em Física 2019',
  summary = 'Este PPC orienta a formação do licenciando em Física, detalhando disciplinas, estágios, práticas pedagógicas e requisitos da matriz de 2019.',
  category_label = 'PPC - Licenciatura em Física',
  updated_at = CURRENT_TIMESTAMP
WHERE id = 301;

UPDATE docs SET
  name = 'PPC - Licenciatura em Física 2023',
  summary = 'Este PPC apresenta a matriz atualizada da Licenciatura em Física, com foco na formação docente, componentes curriculares e atividades acadêmicas obrigatórias.',
  category_label = 'PPC - Licenciatura em Física',
  updated_at = CURRENT_TIMESTAMP
WHERE id = 302;

UPDATE docs SET
  name = 'PPC - Tecnologia em Construção de Edifícios',
  summary = 'Este PPC descreve a estrutura do curso de Tecnologia em Construção de Edifícios, incluindo matriz curricular, competências profissionais e orientações para integralização.',
  category_label = 'PPC - Tecnologia em Construção de Edifícios',
  updated_at = CURRENT_TIMESTAMP
WHERE id = 401;

UPDATE docs SET
  name = 'PPC - Engenharia Civil 2022',
  summary = 'Este PPC apresenta a organização acadêmica de Engenharia Civil, com matriz curricular, perfil do egresso, carga horária e requisitos do curso.',
  category_label = 'PPC - Engenharia Civil',
  updated_at = CURRENT_TIMESTAMP
WHERE id = 501;

UPDATE docs SET
  name = 'PPC - Administração (PROEJA)',
  summary = 'Este PPC apresenta a organização curricular e as diretrizes do curso Técnico em Administração na modalidade PROEJA.',
  category_label = 'PPC - Administração (PROEJA)',
  updated_at = CURRENT_TIMESTAMP
WHERE id = 601;

UPDATE docs SET
  name = 'PPC - Técnico em Edificações',
  summary = 'Este PPC detalha a matriz curricular, carga horária e perfil profissional do curso Técnico em Edificações.',
  category_label = 'PPC - Técnico em Edificações',
  updated_at = CURRENT_TIMESTAMP
WHERE id = 602;

UPDATE docs SET
  name = 'PPC - Técnico em Eletroeletrônica',
  summary = 'Este PPC apresenta os componentes curriculares, objetivos e regras do curso Técnico em Eletroeletrônica.',
  category_label = 'PPC - Técnico em Eletroeletrônica',
  updated_at = CURRENT_TIMESTAMP
WHERE id = 603;

UPDATE docs SET
  name = 'PPC - Técnico em Eletromecânica',
  summary = 'Este PPC reúne a estrutura formativa e a matriz curricular do curso Técnico em Eletromecânica.',
  category_label = 'PPC - Técnico em Eletromecânica',
  updated_at = CURRENT_TIMESTAMP
WHERE id = 604;

UPDATE docs SET
  name = 'PPC - Técnico em Informática',
  summary = 'Este PPC descreve a organização acadêmica, disciplinas e perfil do egresso do curso Técnico em Informática.',
  category_label = 'PPC - Técnico em Informática',
  updated_at = CURRENT_TIMESTAMP
WHERE id = 605;

UPDATE docs SET
  name = 'PPC - Técnico em Logística',
  summary = 'Este PPC apresenta a matriz curricular e orientações acadêmicas do curso Técnico em Logística.',
  category_label = 'PPC - Técnico em Logística',
  updated_at = CURRENT_TIMESTAMP
WHERE id = 606;
