import { MenuDefinition, UserState } from '../menus/types.js'
import { mainMenu } from '../menus/mainMenu.js'
import { docsCategoryMenu } from '../menus/docsMenu.js'
import {
  courseLevelMenu,
  engineeringComputerPpcMenu,
  formatPpcMenuDefinition,
  medioCourseMenu,
  superiorCourseMenu
} from '../menus/courseMenu.js'

/**
 * Renderiza menus declarativos em texto de WhatsApp.
 * Manter a formatação aqui evita repetir strings grandes no handler e facilita
 * trocar labels/opções sem mexer na lógica de navegação.
 */
export function formatMenu(menu: MenuDefinition): string {
  const options = menu.options.map((option) => `${option.key} - ${option.label}`).join('\n')
  return `${menu.title}\n\n${menu.prompt}\n\n${options}${menu.footer ? `\n\n${menu.footer}` : ''}`
}

export function formatMainMenu() {
  return formatMenu(mainMenu)
}

export function formatCourseMenu() {
  return formatMenu(courseLevelMenu)
}

export function formatSuperiorCourseMenu() {
  return formatMenu(superiorCourseMenu)
}

export function formatMedioCourseMenu() {
  return formatMenu(medioCourseMenu)
}

export function formatEngineeringComputerPpcMenu() {
  return formatMenu(engineeringComputerPpcMenu)
}

export function formatPpcMenuByState(state: UserState) {
  const menu = formatPpcMenuDefinition(state)
  return menu ? formatMenu(menu) : undefined
}

export function renderParentMenuByState(state: UserState): string | undefined {
  if (state === 'docs') return formatMenu(docsCategoryMenu)
  if (state === 'curso') return formatCourseMenu()
  if (state === 'curso_superior') return formatSuperiorCourseMenu()
  if (state === 'curso_medio') return formatMedioCourseMenu()
  if (state === 'main') return formatMainMenu()
  return undefined
}

export function getMenuNameByState(state: UserState) {
  const names: Record<UserState, string> = {
    main: 'menu principal',
    biblioteca: 'menu da biblioteca',
    docs: 'menu de documentos',
    docs_drca: 'menu de documentos DRCA',
    docs_cae: 'menu de documentos CAE',
    curso: 'menu de nível de ensino (PPC)',
    curso_superior: 'menu de cursos superiores',
    curso_medio: 'menu de cursos técnicos / ensino médio',
    curso_eng_comp: 'menu de PPC de Engenharia de Computação',
    curso_bach_adm: 'menu de PPC de Administração',
    curso_lic_fis: 'menu de PPC de Licenciatura em Física',
    curso_grad_tce: 'menu de PPC de Tecnologia em Construção de Edifícios',
    curso_eng_civil: 'menu de PPC de Engenharia Civil',
    curso_medio_adm_proeja: 'menu de PPC de Administração (PROEJA)',
    curso_medio_edificacoes: 'menu de PPC de Técnico em Edificações',
    curso_medio_eletroeletronica: 'menu de PPC de Técnico em Eletroeletrônica',
    curso_medio_eletromecanica: 'menu de PPC de Técnico em Eletromecânica',
    curso_medio_informatica: 'menu de PPC de Técnico em Informática',
    curso_medio_logistica: 'menu de PPC de Técnico em Logística',
    links: 'menu de links importantes',
    editais: 'menu de editais abertos',
    ru: 'menu do RU',
    suporte: 'fluxo de suporte',
    suporte_confirmacao: 'confirmação de suporte',
    avaliacao_1: 'avaliação beta (1/5)',
    avaliacao_2: 'avaliação beta (2/5)',
    avaliacao_3: 'avaliação beta (3/5)',
    avaliacao_4: 'avaliação beta (4/5)',
    avaliacao_5: 'avaliação beta (5/5)',
    encerrado: 'atendimento encerrado'
  }

  return names[state]
}

export function isNumericOption(text: string) {
  return /^[0-9]+$/.test(text)
}
