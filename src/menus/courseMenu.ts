import { MenuDefinition, UserState } from './types.js'

export type CourseLevel = 'superior' | 'medio'

export interface CourseDefinition {
  key: string
  level: CourseLevel
  label: string
  state: UserState
  menuTitle: string
  categoryCode: string
}

export interface PpcDocumentDefinition {
  key: string
  label: string
  path: string
  summary: string
}

export const courseLevelMenu: MenuDefinition = {
  title: '🎓 *PPC DO CURSO*',
  prompt: 'Escolha o nível de ensino:',
  options: [
    { key: '1', label: 'Ensino Superior' },
    { key: '2', label: 'Ensino Médio / Técnico' }
  ],
  footer: '0 - Voltar ao Menu Principal'
}

export const courses: CourseDefinition[] = [
  {
    key: '1',
    level: 'superior',
    label: 'Engenharia de Computação',
    state: 'curso_eng_comp',
    menuTitle: '🎓 *Engenharia de Computação - IFMA*',
    categoryCode: 'ppc_eng_comp'
  },
  {
    key: '2',
    level: 'superior',
    label: 'Bacharelado em Administração',
    state: 'curso_bach_adm',
    menuTitle: '🎓 *Bacharelado em Administração - IFMA*',
    categoryCode: 'ppc_bach_adm'
  },
  {
    key: '3',
    level: 'superior',
    label: 'Licenciatura em Física',
    state: 'curso_lic_fis',
    menuTitle: '🎓 *Licenciatura em Física - IFMA*',
    categoryCode: 'ppc_lic_fis'
  },
  {
    key: '4',
    level: 'superior',
    label: 'Tecnologia em Construção de Edifícios',
    state: 'curso_grad_tce',
    menuTitle: '🎓 *Tecnologia em Construção de Edifícios - IFMA*',
    categoryCode: 'ppc_grad_tce'
  },
  {
    key: '5',
    level: 'superior',
    label: 'Engenharia Civil',
    state: 'curso_eng_civil',
    menuTitle: '🎓 *Engenharia Civil - IFMA*',
    categoryCode: 'ppc_eng_civil'
  },
  {
    key: '1',
    level: 'medio',
    label: 'Administração (PROEJA)',
    state: 'curso_medio_adm_proeja',
    menuTitle: '🎓 *Administração (PROEJA) - IFMA*',
    categoryCode: 'ppc_medio_adm_proeja'
  },
  {
    key: '2',
    level: 'medio',
    label: 'Técnico em Edificações',
    state: 'curso_medio_edificacoes',
    menuTitle: '🎓 *Técnico em Edificações - IFMA*',
    categoryCode: 'ppc_medio_edificacoes'
  },
  {
    key: '3',
    level: 'medio',
    label: 'Técnico em Eletroeletrônica',
    state: 'curso_medio_eletroeletronica',
    menuTitle: '🎓 *Técnico em Eletroeletrônica - IFMA*',
    categoryCode: 'ppc_medio_eletroeletronica'
  },
  {
    key: '4',
    level: 'medio',
    label: 'Técnico em Eletromecânica',
    state: 'curso_medio_eletromecanica',
    menuTitle: '🎓 *Técnico em Eletromecânica - IFMA*',
    categoryCode: 'ppc_medio_eletromecanica'
  },
  {
    key: '5',
    level: 'medio',
    label: 'Técnico em Informática',
    state: 'curso_medio_informatica',
    menuTitle: '🎓 *Técnico em Informática - IFMA*',
    categoryCode: 'ppc_medio_informatica'
  },
  {
    key: '6',
    level: 'medio',
    label: 'Técnico em Logística',
    state: 'curso_medio_logistica',
    menuTitle: '🎓 *Técnico em Logística - IFMA*',
    categoryCode: 'ppc_medio_logistica'
  }
]

export const ppcDocumentsByCourseState: Partial<Record<UserState, PpcDocumentDefinition[]>> = {
  curso_eng_comp: [
    {
      key: '1',
      label: 'PPC - Engenharia de Computação 2022',
      path: './documentos/ppc/superior/eng_comp/ppc.eng_.comp_2022_.pdf',
      summary:
        'Este PPC apresenta a organização curricular, carga horária, perfil do egresso e regras acadêmicas do curso de Engenharia de Computação para as turmas vinculadas a essa matriz.'
    },
    {
      key: '2',
      label: 'PPC - Engenharia de Computação 2024',
      path: './documentos/ppc/superior/eng_comp/ppc.eng_.comp_2024_.pdf',
      summary:
        'Este PPC descreve a matriz mais recente de Engenharia de Computação, com componentes curriculares, objetivos do curso e orientações acadêmicas para as turmas da nova estrutura.'
    }
  ],
  curso_bach_adm: [
    {
      key: '1',
      label: 'PPC - Bacharelado em Administração 2022',
      path: './documentos/ppc/superior/bach_adm/ppc_adm_2022.pdf',
      summary:
        'Este PPC reúne as diretrizes do curso de Administração, incluindo matriz curricular, competências esperadas, carga horária e normas do percurso formativo.'
    },
    {
      key: '2',
      label: 'PPC - Bacharelado em Administração 2023',
      path: './documentos/ppc/superior/bach_adm/ppc_adm_2023.pdf',
      summary:
        'Este PPC apresenta a atualização do curso de Administração, servindo como referência para disciplinas, perfil profissional e organização acadêmica da matriz vigente.'
    }
  ],
  curso_lic_fis: [
    {
      key: '1',
      label: 'PPC - Licenciatura em Física 2019',
      path: './documentos/ppc/superior/lic_fis/ppc_fis_2019.pdf',
      summary:
        'Este PPC orienta a formação do licenciando em Física, detalhando disciplinas, estágios, práticas pedagógicas e requisitos da matriz de 2019.'
    },
    {
      key: '2',
      label: 'PPC - Licenciatura em Física 2023',
      path: './documentos/ppc/superior/lic_fis/ppc_fis_2023.pdf',
      summary:
        'Este PPC apresenta a matriz atualizada da Licenciatura em Física, com foco na formação docente, componentes curriculares e atividades acadêmicas obrigatórias.'
    }
  ],
  curso_grad_tce: [
    {
      key: '1',
      label: 'PPC - Tecnologia em Construção de Edifícios',
      path: './documentos/ppc/superior/grad_tce/ppc_tce.pdf',
      summary:
        'Este PPC descreve a estrutura do curso de Tecnologia em Construção de Edifícios, incluindo matriz curricular, competências profissionais e orientações para integralização.'
    }
  ],
  curso_eng_civil: [
    {
      key: '1',
      label: 'PPC - Engenharia Civil 2022',
      path: './documentos/ppc/superior/eng_civil/ppc_eng_civil_2022.pdf',
      summary:
        'Este PPC apresenta a organização acadêmica de Engenharia Civil, com matriz curricular, perfil do egresso, carga horária e requisitos do curso.'
    }
  ],
  curso_medio_adm_proeja: [
    {
      key: '1',
      label: 'PPC - Administração (PROEJA)',
      path: './documentos/ppc/medio/adm_proeja/ppcAdmProeja.pdf',
      summary:
        'Este PPC apresenta a organização curricular e as diretrizes do curso Técnico em Administração na modalidade PROEJA.'
    }
  ],
  curso_medio_edificacoes: [
    {
      key: '1',
      label: 'PPC - Técnico em Edificações',
      path: './documentos/ppc/medio/tec_edific/PPEDI.pdf',
      summary:
        'Este PPC detalha a matriz curricular, carga horária e perfil profissional do curso Técnico em Edificações.'
    }
  ],
  curso_medio_eletroeletronica: [
    {
      key: '1',
      label: 'PPC - Técnico em Eletroeletrônica',
      path: './documentos/ppc/medio/tec_eletroeletronica/PPCELETROE.pdf',
      summary:
        'Este PPC apresenta os componentes curriculares, objetivos e regras do curso Técnico em Eletroeletrônica.'
    }
  ],
  curso_medio_eletromecanica: [
    {
      key: '1',
      label: 'PPC - Técnico em Eletromecânica',
      path: './documentos/ppc/medio/tec_eletromecanica/ppc.pdf',
      summary: 'Este PPC reúne a estrutura formativa e a matriz curricular do curso Técnico em Eletromecânica.'
    }
  ],
  curso_medio_informatica: [
    {
      key: '1',
      label: 'PPC - Técnico em Informática',
      path: './documentos/ppc/medio/tec_informatica/ppcTecInfor.pdf',
      summary:
        'Este PPC descreve a organização acadêmica, disciplinas e perfil do egresso do curso Técnico em Informática.'
    }
  ],
  curso_medio_logistica: [
    {
      key: '1',
      label: 'PPC - Técnico em Logística',
      path: './documentos/ppc/medio/tec_logistica/PPC_LOGISTICA.pdf',
      summary: 'Este PPC apresenta a matriz curricular e orientações acadêmicas do curso Técnico em Logística.'
    }
  ]
}

export const superiorCourseMenu: MenuDefinition = {
  title: '🎓 *PPC - ENSINO SUPERIOR*',
  prompt: 'Escolha o curso superior:',
  options: courses.filter((course) => course.level === 'superior').map(({ key, label }) => ({ key, label })),
  footer: '9 - Voltar ao Menu Anterior\n0 - Voltar ao Menu Principal'
}

export const medioCourseMenu: MenuDefinition = {
  title: '🎓 *PPC - ENSINO MÉDIO / TÉCNICO*',
  prompt: 'Escolha o curso técnico:',
  options: courses.filter((course) => course.level === 'medio').map(({ key, label }) => ({ key, label })),
  footer: '9 - Voltar ao Menu Anterior\n0 - Voltar ao Menu Principal'
}

export const courseMenu: MenuDefinition = courseLevelMenu

export function createPpcMenu(course: CourseDefinition, documents: PpcDocumentDefinition[]): MenuDefinition {
  return {
    title: course.menuTitle,
    prompt: 'Escolha o PPC disponível:',
    options: documents.map(({ key, label }) => ({ key, label })),
    footer: '9 - Voltar ao Menu Anterior\n0 - Voltar ao Menu Principal'
  }
}

export const engineeringComputerPpcMenu: MenuDefinition = createPpcMenu(
  courses[0],
  ppcDocumentsByCourseState.curso_eng_comp || []
)

export function findCourseByOption(option: string, level: CourseLevel = 'superior') {
  return courses.find((course) => course.level === level && course.key === option)
}

export function findCourseByState(state: UserState) {
  return courses.find((course) => course.state === state)
}

export function getPpcCategoryCodeByState(state: UserState) {
  return findCourseByState(state)?.categoryCode
}

export function getPpcDocumentsByState(state: UserState) {
  return ppcDocumentsByCourseState[state] || []
}

export function findPpcDocumentByOption(state: UserState, option: string) {
  return getPpcDocumentsByState(state).find((document) => document.key === option)
}

export function formatPpcMenuDefinition(state: UserState): MenuDefinition | undefined {
  const course = findCourseByState(state)
  if (!course) return undefined

  return createPpcMenu(course, getPpcDocumentsByState(state))
}
