import type { WASocket } from 'baileys'
import { config } from '../config.js'
import { UserState } from '../menus/types.js'
import {
  BETA_SURVEY_QUESTIONS,
  beginSurveyDraft,
  cancelSurveyInactivityTimer,
  clearSurveyDraft,
  formatSurveyQuestion,
  getSurveyDraft,
  getSurveyStateForStep,
  getSurveyStepFromState,
  parseSurveyChoice,
  saveBetaSurveyResponse,
  type SurveyTrigger
} from '../services/betaSurveyService.js'
import { botLog, errorLog, registerUserLog } from '../services/logService.js'
import { updateUserState } from '../services/userStateService.js'
import { sendEndFlow } from './conversationFlow.js'

export interface BetaSurveyFlowDependencies {
  setState: typeof updateUserState
  writeBotLog: typeof botLog
  writeErrorLog: typeof errorLog
  writeUserLog: typeof registerUserLog
  saveResponse: typeof saveBetaSurveyResponse
  sendEnd: typeof sendEndFlow
  resultsFilePath: string
}

const defaultDependencies: BetaSurveyFlowDependencies = {
  setState: updateUserState,
  writeBotLog: botLog,
  writeErrorLog: errorLog,
  writeUserLog: registerUserLog,
  saveResponse: saveBetaSurveyResponse,
  sendEnd: sendEndFlow,
  resultsFilePath: config.surveyResultsFilePath
}

export async function startBetaSurvey(
  sock: WASocket,
  userJid: string,
  userName: string,
  currentState: UserState,
  trigger: SurveyTrigger,
  dependencyOverrides: Partial<BetaSurveyFlowDependencies> = {}
) {
  const dependencies = { ...defaultDependencies, ...dependencyOverrides }
  cancelSurveyInactivityTimer(userJid)
  beginSurveyDraft(userJid, trigger)

  const intro =
    trigger === 'inactivity_3m'
      ? '⏱️ Como não recebemos novas mensagens nos últimos minutos, estamos encerrando este atendimento.\n\nAntes de finalizar, responda rapidinho a nossa pesquisa de testes:'
      : '📝 Antes de encerrar, responda rapidinho a nossa pesquisa de testes (5 perguntas curtas, uma por vez):'

  await sock.sendMessage(userJid, { text: `${intro}\n\n${formatSurveyQuestion(1)}` })
  const stateAfter = await dependencies.setState(userJid, 'avaliacao_1')
  dependencies.writeBotLog('USER_STATE_CHANGED', 'Questionário beta iniciado', {
    user: userJid,
    stateBefore: currentState,
    stateAfter,
    trigger
  })
  await dependencies.writeUserLog(
    userJid,
    userName,
    `Questionário beta iniciado (${trigger})`,
    currentState,
    'MENU_OPENED',
    {
      stateBefore: currentState,
      stateAfter,
      menu: 'avaliação beta',
      success: true
    }
  )
}

export async function handleBetaSurveyAnswer(
  sock: WASocket,
  userJid: string,
  userName: string,
  body: string,
  currentState: UserState,
  dependencyOverrides: Partial<BetaSurveyFlowDependencies> = {}
) {
  const dependencies = { ...defaultDependencies, ...dependencyOverrides }
  const step = getSurveyStepFromState(currentState)
  if (!step) return

  const draft = getSurveyDraft(userJid) ?? beginSurveyDraft(userJid, 'encerrar')

  if (step === 1 || step === 2 || step === 3 || step === 4) {
    const choice = parseSurveyChoice(step, body)
    if (!choice) {
      await sock.sendMessage(userJid, {
        text: `Por favor, responda digitando *1*, *2* ou *3*:\n\n${formatSurveyQuestion(step)}`
      })
      await dependencies.writeUserLog(
        userJid,
        userName,
        `Resposta inválida na avaliação (${step}/5)`,
        currentState,
        'INVALID_OPTION',
        {
          menu: `avaliação beta ${step}/5`,
          success: false
        }
      )
      return
    }

    const questionDef = BETA_SURVEY_QUESTIONS[step - 1]
    if (questionDef.key !== 'sugestao') {
      draft.answers[questionDef.key] = choice
    }

    const nextStep = (step + 1) as 2 | 3 | 4 | 5
    const nextState = getSurveyStateForStep(nextStep)
    await sock.sendMessage(userJid, { text: formatSurveyQuestion(nextStep) })
    await dependencies.setState(userJid, nextState)
    await dependencies.writeUserLog(
      userJid,
      userName,
      `Avaliação (${step}/5): ${choice.code}`,
      currentState,
      'MENU_OPTION_SELECTED',
      {
        stateBefore: currentState,
        stateAfter: nextState,
        menu: `avaliação beta ${step}/5`,
        success: true
      }
    )
    return
  }

  const trimmed = body.trim()
  const sugestao = trimmed.toLowerCase() === 'pular' || !trimmed ? null : trimmed.slice(0, 1000)

  try {
    await dependencies.saveResponse(dependencies.resultsFilePath, {
      trigger: draft.trigger,
      answers: draft.answers,
      sugestao
    })
  } catch (error) {
    dependencies.writeErrorLog('UNKNOWN_ERROR', 'Falha ao salvar resposta do questionário beta em JSON', error)
  } finally {
    clearSurveyDraft(userJid)
  }

  await sock.sendMessage(userJid, {
    text: '✅ Obrigado pelo feedback! Sua resposta ajuda muito a melhorar o FiraBot para o campus.'
  })
  await dependencies.sendEnd(sock, userJid, userName, currentState)
}
