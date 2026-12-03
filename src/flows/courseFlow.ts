import { WASocket } from 'baileys'
import { CourseLevel, findCourseByOption } from '../menus/courseMenu.js'
import { UserState } from '../menus/types.js'
import { registerUserLog } from '../services/logService.js'
import {
  formatCourseMenu,
  formatMedioCourseMenu,
  formatSuperiorCourseMenu,
  getMenuNameByState
} from '../services/menuService.js'
import { formatDocumentCatalog, loadDocumentCatalog } from './documentCatalogFlow.js'
import { isDocumentMenuCurrent, rememberDocumentMenu } from '../services/documentMenuSnapshotService.js'
import { updateUserState } from '../services/userStateService.js'
import { getAvailablePpcDocuments } from '../services/courseDocumentService.js'
import { sendDocumentWithTracking } from './documentSendFlow.js'

export interface CourseFlowDependencies {
  setState: typeof updateUserState
  writeUserLog: typeof registerUserLog
  listPpcs: typeof getAvailablePpcDocuments
  sendTracked: typeof sendDocumentWithTracking
}

const defaultDependencies: CourseFlowDependencies = {
  setState: updateUserState,
  writeUserLog: registerUserLog,
  listPpcs: getAvailablePpcDocuments,
  sendTracked: sendDocumentWithTracking
}

export async function processCourseLevelOption(
  sock: WASocket,
  userJid: string,
  userName: string,
  option: string,
  currentState: UserState,
  dependencyOverrides: Partial<CourseFlowDependencies> = {}
) {
  const dependencies = { ...defaultDependencies, ...dependencyOverrides }

  if (option === '1') {
    await sock.sendMessage(userJid, { text: formatSuperiorCourseMenu() })
    const stateAfter = await dependencies.setState(userJid, 'curso_superior')
    await dependencies.writeUserLog(userJid, userName, 'PPC: Ensino Superior', currentState, 'MENU_OPENED', {
      stateBefore: currentState,
      stateAfter,
      menu: 'curso superior',
      success: true
    })
    return
  }

  if (option === '2') {
    await sock.sendMessage(userJid, { text: formatMedioCourseMenu() })
    const stateAfter = await dependencies.setState(userJid, 'curso_medio')
    await dependencies.writeUserLog(userJid, userName, 'PPC: Ensino Médio / Técnico', currentState, 'MENU_OPENED', {
      stateBefore: currentState,
      stateAfter,
      menu: 'curso medio',
      success: true
    })
    return
  }

  await sock.sendMessage(userJid, {
    text: `Não consegui entender essa opção no menu de PPC. Escolha uma opção válida:\n\n${formatCourseMenu()}`
  })
  await dependencies.writeUserLog(
    userJid,
    userName,
    `Opção inválida em nível de PPC: ${option}`,
    currentState,
    'INVALID_OPTION',
    {
      menu: 'curso',
      success: false
    }
  )
}

export async function processCourseSelectionOption(
  sock: WASocket,
  userJid: string,
  userName: string,
  option: string,
  currentState: UserState,
  dependencyOverrides: Partial<CourseFlowDependencies> = {}
) {
  const dependencies = { ...defaultDependencies, ...dependencyOverrides }
  const level: CourseLevel = currentState === 'curso_medio' ? 'medio' : 'superior'
  const course = findCourseByOption(option, level)

  if (course) {
    const documents = await loadDocumentCatalog(sock, userJid, () => dependencies.listPpcs(course.state))
    if (documents === null) return
    await sock.sendMessage(userJid, { text: formatDocumentCatalog(documents, course.label) })
    rememberDocumentMenu(userJid, course.state, documents)
    const stateAfter = await dependencies.setState(userJid, course.state)
    await dependencies.writeUserLog(
      userJid,
      userName,
      `Curso selecionado: ${course.label}`,
      currentState,
      'MENU_OPENED',
      { stateBefore: currentState, stateAfter, menu: getMenuNameByState(stateAfter), success: true }
    )
    return
  }

  const menuText = level === 'medio' ? formatMedioCourseMenu() : formatSuperiorCourseMenu()
  await sock.sendMessage(userJid, {
    text: `Não consegui entender essa opção no menu de cursos. Escolha uma opção válida:\n\n${menuText}`
  })
  await dependencies.writeUserLog(
    userJid,
    userName,
    `Opção inválida em curso: ${option}`,
    currentState,
    'INVALID_OPTION',
    { menu: level === 'medio' ? 'curso medio' : 'curso superior', success: false }
  )
}

export async function processPpcDocumentOption(
  sock: WASocket,
  userJid: string,
  userName: string,
  option: string,
  currentState: UserState,
  dependencyOverrides: Partial<CourseFlowDependencies> = {}
) {
  const dependencies = { ...defaultDependencies, ...dependencyOverrides }
  const documents = await loadDocumentCatalog(sock, userJid, () => dependencies.listPpcs(currentState))
  if (documents === null) return
  const menuText = formatDocumentCatalog(documents, getMenuNameByState(currentState))
  const current = isDocumentMenuCurrent(userJid, currentState, documents)
  const document = current ? documents.find((item) => item.key === option) : undefined

  if (!document) {
    await sock.sendMessage(userJid, {
      text: documents.length
        ? `${current ? 'Não consegui entender essa opção no menu de PPC.' : 'Atualizei a lista de PPCs. Escolha novamente para confirmar o arquivo.'}\n\n${menuText}`
        : menuText
    })
    rememberDocumentMenu(userJid, currentState, documents)
    await dependencies.writeUserLog(
      userJid,
      userName,
      `Opção inválida em PPC: ${option}`,
      currentState,
      'INVALID_OPTION',
      { menu: getMenuNameByState(currentState), success: false }
    )
    return
  }

  await dependencies.sendTracked(
    sock,
    userJid,
    userName,
    option,
    currentState,
    document,
    'curso',
    `PPC solicitado: ${document.label}`,
    `PPC enviado: ${document.label}`,
    documents
  )
}
