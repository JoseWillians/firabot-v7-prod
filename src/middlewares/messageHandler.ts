import { WASocket, proto } from 'baileys'
import { processCommand } from '../handlers/commandHandler.js'
import { processMenuOption } from '../handlers/menuOptionHandler.js'
import { config } from '../config.js'
import {
  cancelPendingFollowUp,
  sendEndFlow,
  sendMainMenu,
  sendStartFlow,
  sendUnknownMessage
} from '../flows/conversationFlow.js'
import { processMainOption } from '../flows/mainMenuFlow.js'
import { handleSupportMessage } from '../flows/supportFlow.js'
import { handleBetaSurveyAnswer, startBetaSurvey } from '../flows/betaSurveyFlow.js'
import {
  cancelSurveyInactivityTimer,
  clearSurveyDraft,
  isSurveyState,
  scheduleSurveyInactivityTimer
} from '../services/betaSurveyService.js'
import { canSafelyRouteNumericInput, getCurrentUserStateResult, updateUserState } from '../services/userStateService.js'
import { botLog, debugLog, errorLog, registerUserLog, runWithLogContext } from '../services/logService.js'
import { canRespondToUser } from '../services/spamGuardService.js'
import { extractMessageText } from '../services/messageTextService.js'
import { isNumericOption } from '../services/menuService.js'
import { shouldCaptureSupportMessage } from '../services/menuRoutingService.js'
import { shouldProcessMessageId } from '../services/messageBatchService.js'
import { detectConversationIntent } from '../services/conversationIntentService.js'
import { getConversationQueueKey, getMessageJidCandidates } from '../services/userIdentityService.js'
import { upsertUserIdentity } from '../functions/database.js'
import { ConversationQueueFullError, runInConversationQueue } from '../services/messageQueueService.js'
import {
  getMessageTimestamp,
  isGreetingOrStartMessage,
  isMessageFromBeforeStart,
  isPrefixedCommand
} from '../services/messageGuardService.js'

export interface MessageHandlerOptions {
  startedAt: number
  ignoreGroups?: boolean
  messageDedupTtlMs?: number
  surveyInactivityMs?: number
}

export interface MessageHandlerDependencies {
  now: () => number
  shouldProcessId: typeof shouldProcessMessageId
  canRespond: typeof canRespondToUser
  upsertIdentity: typeof upsertUserIdentity
  getUserState: typeof getCurrentUserStateResult
  updateState: typeof updateUserState
  handleCommand: typeof processCommand
  handleMenuOption: typeof processMenuOption
  handleMainOption: typeof processMainOption
  handleSupport: typeof handleSupportMessage
  startSurvey: typeof startBetaSurvey
  handleSurveyAnswer: typeof handleBetaSurveyAnswer
  cancelFollowUp: typeof cancelPendingFollowUp
  cancelSurveyTimer: typeof cancelSurveyInactivityTimer
  scheduleSurveyTimer: typeof scheduleSurveyInactivityTimer
  sendEnd: typeof sendEndFlow
  sendMain: typeof sendMainMenu
  sendStart: typeof sendStartFlow
  sendUnknown: typeof sendUnknownMessage
  writeBotLog: typeof botLog
  writeDebugLog: typeof debugLog
  writeErrorLog: typeof errorLog
  writeUserLog: typeof registerUserLog
  withLogContext: typeof runWithLogContext
}

export { sendMainMenu }

const defaultDependencies: MessageHandlerDependencies = {
  now: () => Date.now(),
  shouldProcessId: shouldProcessMessageId,
  canRespond: canRespondToUser,
  upsertIdentity: upsertUserIdentity,
  getUserState: getCurrentUserStateResult,
  updateState: updateUserState,
  handleCommand: processCommand,
  handleMenuOption: processMenuOption,
  handleMainOption: processMainOption,
  handleSupport: handleSupportMessage,
  startSurvey: startBetaSurvey,
  handleSurveyAnswer: handleBetaSurveyAnswer,
  cancelFollowUp: cancelPendingFollowUp,
  cancelSurveyTimer: cancelSurveyInactivityTimer,
  scheduleSurveyTimer: scheduleSurveyInactivityTimer,
  sendEnd: sendEndFlow,
  sendMain: sendMainMenu,
  sendStart: sendStartFlow,
  sendUnknown: sendUnknownMessage,
  writeBotLog: botLog,
  writeDebugLog: debugLog,
  writeErrorLog: errorLog,
  writeUserLog: registerUserLog,
  withLogContext: runWithLogContext
}

export const messageHandler = async (
  sock: WASocket,
  m: { messages: proto.IWebMessageInfo[] },
  options: MessageHandlerOptions,
  dependencyOverrides: Partial<MessageHandlerDependencies> = {}
) => {
  const dependencies = { ...defaultDependencies, ...dependencyOverrides }

  // Enfileirar o lote inteiro antes de aguardar I/O preserva a ordem entre upserts.
  await Promise.all(
    m.messages.map(async (msg) => {
      const processingStartedAt = Date.now()
      let processingSucceeded = true
      try {
        await runInConversationQueue(getConversationQueueKey(msg), async () => {
          await dependencies.withLogContext(msg.key?.id || undefined, async () => {
            await handleMessage(sock, msg, options, dependencies)
          })
        })
      } catch (error) {
        processingSucceeded = false
        const overloaded = error instanceof ConversationQueueFullError
        await dependencies.withLogContext(msg.key?.id || undefined, async () => {
          dependencies.writeErrorLog(
            overloaded ? 'RATE_LIMITED' : 'UNKNOWN_ERROR',
            overloaded
              ? 'Fila de conversa atingiu o limite de espera'
              : 'Erro isolado ao processar item do lote de mensagens',
            overloaded ? new Error('Fila de conversa temporariamente cheia') : error,
            {
              user: msg.key?.remoteJid || undefined,
              resultCode: overloaded ? 429 : 500
            }
          )
        })
      } finally {
        dependencies.writeBotLog('MESSAGE_PROCESSED', 'Ciclo de mensagem concluído', {
          durationMs: Math.max(0, Date.now() - processingStartedAt),
          success: processingSucceeded
        })
      }
    })
  )
}

async function handleMessage(
  sock: WASocket,
  msg: proto.IWebMessageInfo,
  options: MessageHandlerOptions,
  dependencies: MessageHandlerDependencies
) {
  const remoteJid = msg.key?.remoteJid
  if (!remoteJid) return

  if (!msg.message || remoteJid === 'status@broadcast') return

  if (msg.key?.fromMe) {
    dependencies.writeDebugLog('Mensagem ignorada por ter sido enviada pelo próprio bot', {
      eventType: 'MESSAGE_IGNORED_SELF'
    })
    return
  }

  const ignoreGroups = options.ignoreGroups ?? config.ignoreGroups
  if (ignoreGroups && remoteJid.endsWith('@g.us')) {
    dependencies.writeDebugLog('Mensagem de grupo ignorada pela configuração atual', {
      eventType: 'MESSAGE_IGNORED_GROUP',
      user: remoteJid
    })
    return
  }

  const timestamp = getMessageTimestamp(msg)
  if (isMessageFromBeforeStart(timestamp, options.startedAt)) {
    dependencies.writeDebugLog('Mensagem antiga ignorada', {
      eventType: 'MESSAGE_IGNORED_OLD',
      user: remoteJid,
      timestamp,
      startedAt: options.startedAt
    })
    return
  }

  const messageDedupTtlMs = options.messageDedupTtlMs ?? config.messageDedupTtlMs
  if (!dependencies.shouldProcessId(msg.key?.id || undefined, dependencies.now(), messageDedupTtlMs)) {
    dependencies.writeDebugLog('Mensagem duplicada ignorada', {
      eventType: 'MESSAGE_IGNORED_DUPLICATE',
      user: remoteJid,
      correlationId: msg.key?.id || undefined,
      resultCode: 409
    })
    return
  }

  const userJid = remoteJid
  const userName = msg.pushName || 'Aluno(a)'
  const body = extractMessageText(msg.message)

  if (!body) return
  dependencies.cancelFollowUp(userJid)
  dependencies.cancelSurveyTimer(userJid)

  try {
    await dependencies.upsertIdentity(userJid, userName, getMessageJidCandidates(msg))
  } catch (error) {
    dependencies.writeErrorLog('DATABASE_ERROR', 'Não foi possível enriquecer a identidade do usuário', error, {
      user: userJid,
      resultCode: 503
    })
  }

  const stateLookup = await dependencies.getUserState(userJid)
  const currentState = stateLookup.state
  dependencies.writeBotLog('MESSAGE_RECEIVED', 'Mensagem recebida', {
    user: userJid,
    messageLength: body.length,
    isCommand: isPrefixedCommand(body),
    stateBefore: currentState,
    correlationId: msg.key?.id || undefined
  })

  if (isPrefixedCommand(body)) {
    await dependencies.handleCommand(sock, msg, body, userJid, userName, currentState)
    return
  }

  const scheduleInactivityIfActive = () => {
    const inactivityMs = options.surveyInactivityMs ?? config.surveyInactivityMs
    if (inactivityMs <= 0) return
    dependencies.scheduleSurveyTimer(userJid, inactivityMs, async () => {
      await runInConversationQueue(getConversationQueueKey(msg), async () => {
        const latest = await dependencies.getUserState(userJid)
        if (latest.state === 'encerrado' || isSurveyState(latest.state)) return
        await dependencies.startSurvey(sock, userJid, userName, latest.state, 'inactivity_3m')
      })
    })
  }

  if (body.trim().toLowerCase() === 'encerrar') {
    if (currentState === 'encerrado' || isSurveyState(currentState)) {
      await dependencies.sendEnd(sock, userJid, userName, currentState)
    } else {
      await dependencies.startSurvey(sock, userJid, userName, currentState, 'encerrar')
    }
    return
  }

  if (!dependencies.canRespond(`${userJid}:${body.toLowerCase()}`)) {
    dependencies.writeDebugLog('Resposta ignorada por proteção anti-spam', {
      eventType: 'RATE_LIMITED',
      user: userJid,
      messageLength: body.length
    })
    return
  }

  if (isGreetingOrStartMessage(body)) {
    clearSurveyDraft(userJid)
    await dependencies.sendStart(sock, userJid, userName, `Início: ${body}`)
    scheduleInactivityIfActive()
    return
  }

  const intent = detectConversationIntent(body)
  if (intent === 'end') {
    if (currentState === 'encerrado' || isSurveyState(currentState)) {
      await dependencies.sendEnd(sock, userJid, userName, currentState)
    } else {
      await dependencies.startSurvey(sock, userJid, userName, currentState, 'encerrar')
    }
    return
  }

  if (isSurveyState(currentState)) {
    await dependencies.handleSurveyAnswer(sock, userJid, userName, body, currentState)
    return
  }

  if (intent === 'main') {
    await dependencies.sendMain(sock, userJid)
    const stateAfter = await dependencies.updateState(userJid, 'main')
    await dependencies.writeUserLog(
      userJid,
      userName,
      'Retorno ao menu principal por intenção',
      currentState,
      'USER_STATE_CHANGED',
      {
        stateBefore: currentState,
        stateAfter,
        menu: 'menu principal',
        success: true
      }
    )
    scheduleInactivityIfActive()
    return
  }

  const mainOptionByIntent = { documents: '2', course: '3', support: '7' } as const
  if (intent && intent in mainOptionByIntent) {
    await dependencies.handleMainOption(
      sock,
      userJid,
      userName,
      mainOptionByIntent[intent as keyof typeof mainOptionByIntent],
      currentState
    )
    scheduleInactivityIfActive()
    return
  }

  if (stateLookup.requiresMenuConfirmation) {
    await sock.sendMessage(userJid, {
      text: 'Vamos confirmar seu atendimento após a retomada. Escolha novamente no menu a seguir.'
    })
    await dependencies.sendMain(sock, userJid)
    await dependencies.updateState(userJid, 'main')
    scheduleInactivityIfActive()
    return
  }

  if (isNumericOption(body) && !canSafelyRouteNumericInput(stateLookup)) {
    await sock.sendMessage(userJid, {
      text: 'Não consegui recuperar o andamento do seu atendimento agora. Tente novamente em alguns instantes ou envie menu para reiniciar. Código de referência: 503.'
    })
    dependencies.writeBotLog('DATABASE_UNAVAILABLE', 'Opção numérica bloqueada sem estado confiável', {
      user: userJid,
      stateBefore: currentState,
      stateSource: stateLookup.source,
      resultCode: 503,
      correlationId: msg.key?.id || undefined
    })
    await dependencies.writeUserLog(
      userJid,
      userName,
      'Opção numérica bloqueada por indisponibilidade do estado',
      currentState,
      'DATABASE_UNAVAILABLE',
      {
        stateBefore: currentState,
        success: false,
        resultCode: 503,
        errorMessage: 'Estado indisponível para roteamento numérico'
      }
    )
    return
  }

  if (shouldCaptureSupportMessage(currentState, body)) {
    await dependencies.handleSupport(sock, userJid, userName, body, currentState)
    scheduleInactivityIfActive()
    return
  }

  if (isNumericOption(body)) {
    await dependencies.handleMenuOption(sock, userJid, userName, body, currentState)
    scheduleInactivityIfActive()
    return
  }

  await dependencies.sendUnknown(sock, userJid, currentState)
  await dependencies.writeUserLog(
    userJid,
    userName,
    `Mensagem não compreendida (${body.length} caracteres)`,
    currentState,
    'INVALID_OPTION',
    { stateBefore: currentState, success: false }
  )
  if (currentState !== 'encerrado') {
    scheduleInactivityIfActive()
  }
}
