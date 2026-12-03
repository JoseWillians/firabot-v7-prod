import assert from 'node:assert/strict'
import { rememberDocumentMenu } from '../dist/services/documentMenuSnapshotService.js'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  isGreetingOrStartMessage,
  isMessageFromBeforeStart,
  isPrefixedCommand
} from '../dist/services/messageGuardService.js'
import { getMenuRouteForOption, shouldCaptureSupportMessage } from '../dist/services/menuRoutingService.js'
import {
  canSafelyRouteNumericInput,
  isStateExpiredWithTtl,
  normalizeUserState
} from '../dist/services/userStateService.js'
import {
  getAdminCommandDenial,
  getValidAdminNumbers,
  isAdminMessageAuthorized,
  isAdminNumberAuthorized,
  normalizeAdminNumber,
  resolveAdminAuthorization
} from '../dist/services/adminAuthService.js'
import { botLog, maskPhone, resolveEventResultCode } from '../dist/services/logService.js'
import { BotResultCode } from '../dist/types/resultCode.js'
import { formatCourseMenu, formatMainMenu, formatMenu } from '../dist/services/menuService.js'
import {
  formatDocumentSuccessMessage,
  resolveSafeDocumentPath,
  sendDocument
} from '../dist/services/documentService.js'
import { extractMessageText } from '../dist/services/messageTextService.js'
import { docsCategoryMenu } from '../dist/menus/docsMenu.js'
import { getPpcCategoryCodeByState } from '../dist/menus/courseMenu.js'
import { formatOpenNoticesMessage, openNotices } from '../dist/menus/noticesMenu.js'
import { formatContextualFollowUpMessage, getRemainingMenuOptions } from '../dist/services/followUpMenuService.js'
import { cancelPendingFollowUp, sendFollowUp, sendUnknownMessage } from '../dist/flows/conversationFlow.js'
import { formatSupportAcknowledgement, formatSupportPrompt, sanitizeSupportMessage } from '../dist/flows/supportFlow.js'
import { detectConversationIntent } from '../dist/services/conversationIntentService.js'
import {
  getConversationQueueKey,
  getMessageJidCandidates,
  getPhoneE164FromJids
} from '../dist/services/userIdentityService.js'
import {
  clearProcessedMessageIds,
  processMessageBatch,
  shouldProcessMessageId
} from '../dist/services/messageBatchService.js'
import { prepareLogMessageStorage } from '../dist/functions/database.js'
import { formatStatusMessage } from '../dist/commands/status.js'
import pingCommand from '../dist/commands/ping.js'
import ifmaCommand from '../dist/commands/ifma.js'
import oiCommand from '../dist/commands/oi.js'
import {
  createReconnectScheduler,
  getDisconnectStatusCode,
  getReconnectDecision
} from '../dist/services/connectionPolicyService.js'
import { processCommand } from '../dist/handlers/commandHandler.js'
import { processMenuOption } from '../dist/handlers/menuOptionHandler.js'
import { messageHandler } from '../dist/middlewares/messageHandler.js'
import { processMainOption } from '../dist/flows/mainMenuFlow.js'
import { processCaeDocsOption, processDocsCategoryOption, processDrcaDocsOption } from '../dist/flows/documentsFlow.js'
import { processCourseSelectionOption, processPpcDocumentOption } from '../dist/flows/courseFlow.js'
import { sendDocumentWithTracking } from '../dist/flows/documentSendFlow.js'
import { runConnectionLifecycleTests } from './connection-lifecycle.mjs'

function runTest(name, testFn) {
  const result = testFn()
  if (result && typeof result.then === 'function') {
    throw new Error(`Teste assíncrono chamado sem await: ${name}`)
  }
  console.log(`ok - ${name}`)
}

async function runAsyncTest(name, testFn) {
  await testFn()
  console.log(`ok - ${name}`)
}

async function runOptionalAsyncTest(name, testFn) {
  const result = await testFn()
  console.log(`${result === 'skip' ? 'skip' : 'ok'} - ${name}`)
}

function createFakeSocket() {
  const messages = []
  return {
    messages,
    sock: {
      async sendMessage(jid, content) {
        messages.push({ jid, content })
      }
    }
  }
}

async function withTemporaryDocumentSandbox(testFn) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'firabot-document-service-'))
  const documentsDir = path.join(root, 'documents')
  const outsideDir = path.join(root, 'outside')
  await Promise.all([mkdir(documentsDir, { recursive: true }), mkdir(outsideDir, { recursive: true })])

  try {
    return await testFn({ root, documentsDir, outsideDir })
  } finally {
    const relativeToTemp = path.relative(path.resolve(os.tmpdir()), path.resolve(root))
    if (relativeToTemp.startsWith('..') || path.isAbsolute(relativeToTemp)) {
      throw new Error(`Sandbox temporário fora do diretório permitido: ${root}`)
    }
    await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}

async function withMutedConsole(testFn) {
  const originalLog = console.log
  const originalError = console.error
  console.log = () => {}
  console.error = () => {}

  try {
    return await testFn()
  } finally {
    console.log = originalLog
    console.error = originalError
  }
}

async function withCapturedConsole(testFn) {
  const originalLog = console.log
  const originalError = console.error
  const outputs = []
  console.log = (value) => outputs.push(String(value))
  console.error = (value) => outputs.push(String(value))

  try {
    return { result: await testFn(), output: outputs.join('\n') }
  } finally {
    console.log = originalLog
    console.error = originalError
  }
}

function createCommandDependencies(overrides = {}) {
  const events = []
  return {
    events,
    dependencies: {
      commandRegistry: new Map(),
      ensureCommandsReady: async () => {},
      sendEnd: async (...args) => events.push({ type: 'end', args }),
      sendStart: async (...args) => events.push({ type: 'start', args }),
      startSurvey: async (...args) => events.push({ type: 'start-survey', args }),
      authorizeAdmin: async () => ({
        authorized: true,
        source: 'message',
        lidMappingAttempted: false,
        databaseLookupAttempted: false
      }),
      getAdminDenial: () => ({
        adminsConfigured: true,
        code: BotResultCode.FORBIDDEN,
        message: 'negado 403'
      }),
      writeTechnicalLog: (...args) => events.push({ type: 'technical-log', args }),
      writeUserLog: async (...args) => events.push({ type: 'user-log', args }),
      resolveJidDomain: () => 's.whatsapp.net',
      ...overrides
    }
  }
}

function createMessage(overrides = {}) {
  return {
    key: {
      id: 'message-test',
      remoteJid: 'user@s.whatsapp.net',
      fromMe: false
    },
    message: { conversation: 'texto desconhecido' },
    messageTimestamp: 200,
    pushName: 'Aluno',
    ...overrides
  }
}

function createMessageDependencies(overrides = {}) {
  const events = []
  return {
    events,
    dependencies: {
      now: () => 1_000,
      shouldProcessId: () => true,
      canRespond: () => true,
      upsertIdentity: async (...args) => events.push({ type: 'upsert', args }),
      getUserState: async () => ({ state: 'main', source: 'database', databaseAvailable: true }),
      updateState: async (_jid, state) => {
        events.push({ type: 'update-state', state })
        return state
      },
      handleCommand: async (...args) => events.push({ type: 'command', args }),
      handleMenuOption: async (...args) => events.push({ type: 'menu-option', args }),
      handleMainOption: async (...args) => events.push({ type: 'main-option', args }),
      handleSupport: async (...args) => events.push({ type: 'support', args }),
      startSurvey: async (...args) => events.push({ type: 'start-survey', args }),
      handleSurveyAnswer: async (...args) => events.push({ type: 'survey-answer', args }),
      cancelFollowUp: (...args) => events.push({ type: 'cancel-follow-up', args }),
      cancelSurveyTimer: (...args) => events.push({ type: 'cancel-survey-timer', args }),
      scheduleSurveyTimer: (...args) => events.push({ type: 'schedule-survey-timer', args }),
      sendEnd: async (...args) => events.push({ type: 'end', args }),
      sendMain: async (...args) => events.push({ type: 'main', args }),
      sendStart: async (...args) => events.push({ type: 'start', args }),
      sendUnknown: async (...args) => events.push({ type: 'unknown', args }),
      writeBotLog: (...args) => events.push({ type: 'bot-log', args }),
      writeDebugLog: (...args) => events.push({ type: 'debug-log', args }),
      writeErrorLog: (...args) => events.push({ type: 'error-log', args }),
      writeUserLog: async (...args) => events.push({ type: 'user-log', args }),
      withLogContext: (_correlationId, callback) => callback(),
      ...overrides
    }
  }
}

function createMenuDependencies(overrides = {}) {
  const events = []
  const record =
    (type) =>
    async (...args) =>
      events.push({ type, args })
  return {
    events,
    dependencies: {
      sendMain: record('main'),
      sendUnknown: record('unknown'),
      updateState: async (_jid, state) => {
        events.push({ type: 'update-state', state })
        return state
      },
      writeBotLog: (...args) => events.push({ type: 'bot-log', args }),
      writeUserLog: record('user-log'),
      handleDocsCategory: record('docs'),
      handleDrcaDocs: record('docs-drca'),
      handleCaeDocs: record('docs-cae'),
      handleCourseLevel: record('course-level'),
      handleCourseSelection: record('course'),
      handlePpcDocument: record('ppc'),
      handleMainOption: record('main-option'),
      ...overrides
    }
  }
}

function createMainFlowDependencies(overrides = {}) {
  const events = []
  return {
    events,
    dependencies: {
      formatLibrary: async () => '📚 *Biblioteca*: https://santaines.ifma.edu.br/biblioteca/',
      formatLinks: async () => 'LINKS DINÂMICOS',
      formatNotices: async () => 'EDITAIS DINÂMICOS',
      formatRu: async () => '🍴 *RU*: Almoço das 11:30 às 13:30.',
      sendFollowUp: async (...args) => events.push({ type: 'follow-up', args }),
      setState: async (_jid, state) => {
        events.push({ type: 'set-state', state })
        return state
      },
      openSupport: async (...args) => events.push({ type: 'support', args }),
      writeBotLog: (...args) => events.push({ type: 'bot-log', args }),
      writeUserLog: async (...args) => events.push({ type: 'user-log', args }),
      ...overrides
    }
  }
}

function createDocumentsFlowDependencies(overrides = {}) {
  const events = []
  const drcaDocument = {
    key: '1',
    label: 'Documento DRCA de teste',
    path: './documentos/drca/teste.pdf',
    summary: 'Resumo DRCA de teste'
  }
  const caeDocument = {
    key: '1',
    label: 'Documento CAE de teste',
    path: './documentos/cae/teste.pdf',
    summary: 'Resumo CAE de teste'
  }

  return {
    events,
    drcaDocument,
    caeDocument,
    dependencies: {
      listDocuments: async (category) => (category === 'cae' ? [caeDocument] : [drcaDocument]),
      setState: async (_jid, state) => {
        events.push({ type: 'set-state', state })
        return state
      },
      writeUserLog: async (...args) => events.push({ type: 'user-log', args }),
      sendTracked: async (...args) => events.push({ type: 'send-tracked', args }),
      ...overrides
    }
  }
}

function createCourseFlowDependencies(overrides = {}) {
  const events = []
  const ppcDocument = {
    key: '1',
    label: 'PPC de teste',
    path: './documentos/ppc/teste.pdf',
    summary: 'Resumo PPC de teste'
  }

  return {
    events,
    ppcDocument,
    dependencies: {
      setState: async (_jid, state) => {
        events.push({ type: 'set-state', state })
        return state
      },
      writeUserLog: async (...args) => events.push({ type: 'user-log', args }),
      listPpcs: async () => [ppcDocument],
      sendTracked: async (...args) => events.push({ type: 'send-tracked', args }),
      ...overrides
    }
  }
}

function createDocumentSendFlowDependencies(sendResult, overrides = {}) {
  const events = []
  return {
    events,
    dependencies: {
      sendFile: async (...args) => {
        events.push({ type: 'send-file', args })
        return sendResult
      },
      sendFollowUp: async (...args) => events.push({ type: 'follow-up', args }),
      writeBotLog: (...args) => events.push({ type: 'bot-log', args }),
      writeUserLog: async (...args) => events.push({ type: 'user-log', args }),
      ...overrides
    }
  }
}

runTest('decide reconexão apenas quando a sessão não foi encerrada', () => {
  const loggedOutError = { output: { statusCode: 401 } }
  const transientError = { output: { statusCode: 408 } }

  assert.equal(getDisconnectStatusCode(loggedOutError), 401)
  assert.equal(getDisconnectStatusCode({ output: { statusCode: '401' } }), undefined)
  assert.deepEqual(getReconnectDecision(loggedOutError, 401), {
    reason: 401,
    shouldReconnect: false,
    runtimeStatus: 'logged_out'
  })
  assert.deepEqual(getReconnectDecision(transientError, 401), {
    reason: 408,
    shouldReconnect: true,
    runtimeStatus: 'disconnected'
  })
  assert.deepEqual(getReconnectDecision(undefined, 401), {
    reason: undefined,
    shouldReconnect: true,
    runtimeStatus: 'disconnected'
  })
})

runTest('agendador mantém timer único e permite cancelar reconexão pendente', () => {
  const scheduled = []
  const cleared = []
  const scheduler = createReconnectScheduler({
    delayMs: 5_000,
    reconnect: async () => {},
    onReconnectError: () => {},
    setTimer: (callback, delayMs) => {
      const handle = { callback, delayMs }
      scheduled.push(handle)
      return handle
    },
    clearTimer: (handle) => cleared.push(handle)
  })

  scheduler.schedule()
  scheduler.schedule()
  assert.equal(scheduled.length, 1)
  assert.equal(scheduler.hasPending(), true)

  scheduler.cancel()
  assert.deepEqual(cleared, [scheduled[0]])
  assert.equal(scheduler.hasPending(), false)
})

await runAsyncTest('comandos ping, ifma e oi enviam respostas ao remetente', async () => {
  const ping = createFakeSocket()
  const ifma = createFakeSocket()
  const oi = createFakeSocket()
  const msg = { key: { remoteJid: 'user@s.whatsapp.net' } }

  await pingCommand.execute(ping.sock, msg)
  await ifmaCommand.execute(ifma.sock, msg)
  await oiCommand.execute(oi.sock, msg)

  assert.deepEqual(ping.messages, [
    {
      jid: 'user@s.whatsapp.net',
      content: { text: 'O Firabot está ativo!' }
    }
  ])
  assert.equal(ifma.messages.length, 1)
  assert.equal(ifma.messages[0].jid, 'user@s.whatsapp.net')
  assert.match(ifma.messages[0].content.text, /INFORMAÇÕES IFMA/)
  assert.match(ifma.messages[0].content.text, /Calendário Acadêmico/)
  assert.equal(oi.messages[0].jid, 'user@s.whatsapp.net')
  assert.match(oi.messages[0].content.text, /ASSISTENTE IFMA/)
})

await runAsyncTest('dispatcher encaminha encerramento e aliases de início sem consultar comandos', async () => {
  const { sock } = createFakeSocket()
  let commandLookups = 0
  const fixture = createCommandDependencies({
    ensureCommandsReady: async () => {
      commandLookups += 1
    }
  })
  const msg = { key: { remoteJid: 'user@s.whatsapp.net' } }

  await processCommand(sock, msg, '!encerrar', 'user@s.whatsapp.net', 'Aluno', 'docs', fixture.dependencies)
  await processCommand(sock, msg, '!menu', 'user@s.whatsapp.net', 'Aluno', 'main', fixture.dependencies)

  assert.deepEqual(
    fixture.events.map((event) => event.type),
    ['start-survey', 'start']
  )
  assert.equal(fixture.events[1].args[3], 'Início: !menu')
  assert.equal(commandLookups, 0)
})

await runAsyncTest('dispatcher executa comando público com argumentos e registra sucesso', async () => {
  const { sock } = createFakeSocket()
  const receivedArgs = []
  const fixture = createCommandDependencies({
    commandRegistry: new Map([
      [
        'eco',
        {
          name: 'eco',
          description: 'Eco de teste',
          execute: async (_sock, _msg, args) => receivedArgs.push(...args)
        }
      ]
    ])
  })

  await processCommand(
    sock,
    { key: { remoteJid: 'user@s.whatsapp.net' } },
    '!eco um dois',
    'user@s.whatsapp.net',
    'Aluno',
    'main',
    fixture.dependencies
  )

  assert.deepEqual(receivedArgs, ['um', 'dois'])
  assert.equal(fixture.events.at(-1).type, 'user-log')
})

await runAsyncTest('dispatcher bloqueia comando administrativo com 403 ou 503', async () => {
  for (const denial of [
    { adminsConfigured: true, code: BotResultCode.FORBIDDEN, message: 'negado 403' },
    { adminsConfigured: false, code: BotResultCode.SERVICE_UNAVAILABLE, message: 'indisponível 503' }
  ]) {
    const { sock, messages } = createFakeSocket()
    let executions = 0
    const fixture = createCommandDependencies({
      commandRegistry: new Map([
        [
          'restrito',
          {
            name: 'restrito',
            description: 'Restrito de teste',
            adminOnly: true,
            execute: async () => {
              executions += 1
            }
          }
        ]
      ]),
      authorizeAdmin: async () => ({
        authorized: false,
        source: 'none',
        lidMappingAttempted: true,
        databaseLookupAttempted: true
      }),
      getAdminDenial: () => denial
    })

    await processCommand(
      sock,
      { key: { remoteJid: 'user@lid' } },
      '!restrito',
      'user@lid',
      'Aluno',
      'main',
      fixture.dependencies
    )

    assert.equal(executions, 0)
    assert.equal(messages[0].content.text, denial.message)
    assert.equal(
      fixture.events.some((event) => event.type === 'technical-log'),
      true
    )
    assert.equal(
      fixture.events.some((event) => event.type === 'user-log'),
      true
    )
  }
})

await runAsyncTest('dispatcher autoriza comando administrativo e rejeita comando desconhecido', async () => {
  const authorized = createCommandDependencies({
    commandRegistry: new Map([
      [
        'restrito',
        {
          name: 'restrito',
          description: 'Restrito de teste',
          adminOnly: true,
          execute: async () => authorized.events.push({ type: 'execute' })
        }
      ]
    ])
  })
  const authorizedSocket = createFakeSocket()

  await processCommand(
    authorizedSocket.sock,
    { key: { remoteJid: 'admin@s.whatsapp.net' } },
    '!restrito',
    'admin@s.whatsapp.net',
    'Admin',
    'main',
    authorized.dependencies
  )

  assert.deepEqual(
    authorized.events.map((event) => event.type),
    ['execute', 'technical-log', 'user-log']
  )

  const unknown = createCommandDependencies()
  const unknownSocket = createFakeSocket()
  await processCommand(
    unknownSocket.sock,
    { key: { remoteJid: 'user@s.whatsapp.net' } },
    '!',
    'user@s.whatsapp.net',
    'Aluno',
    'main',
    unknown.dependencies
  )

  assert.match(unknownSocket.messages[0].content.text, /404/)
  assert.equal(unknown.events.at(-1).type, 'user-log')
})

await runAsyncTest('message handler permite grupo quando a opção da chamada libera', async () => {
  const fixture = createMessageDependencies()
  const { sock } = createFakeSocket()
  const groupMessage = createMessage({
    key: { id: 'group-allowed', remoteJid: 'group@g.us', fromMe: false }
  })

  await messageHandler(
    sock,
    { messages: [groupMessage] },
    {
      startedAt: 100,
      ignoreGroups: false,
      messageDedupTtlMs: 10_000
    },
    fixture.dependencies
  )

  assert.equal(
    fixture.events.some((event) => event.type === 'upsert'),
    true
  )
  assert.equal(
    fixture.events.some((event) => event.type === 'unknown'),
    true
  )
})

await runAsyncTest(
  'message handler ignora remetente próprio, grupo bloqueado, mensagem antiga e duplicada',
  async () => {
    const scenarios = [
      {
        message: createMessage({ key: { id: 'self', remoteJid: 'user@s.whatsapp.net', fromMe: true } }),
        options: { startedAt: 100, ignoreGroups: false },
        eventType: 'MESSAGE_IGNORED_SELF'
      },
      {
        message: createMessage({ key: { id: 'group', remoteJid: 'group@g.us', fromMe: false } }),
        options: { startedAt: 100, ignoreGroups: true },
        eventType: 'MESSAGE_IGNORED_GROUP'
      },
      {
        message: createMessage({
          key: { id: 'old', remoteJid: 'user@s.whatsapp.net', fromMe: false },
          messageTimestamp: 1
        }),
        options: { startedAt: 100, ignoreGroups: false },
        eventType: 'MESSAGE_IGNORED_OLD'
      }
    ]

    for (const scenario of scenarios) {
      const fixture = createMessageDependencies()
      const { sock } = createFakeSocket()
      await messageHandler(sock, { messages: [scenario.message] }, scenario.options, fixture.dependencies)

      const debugEvent = fixture.events.find((event) => event.type === 'debug-log')
      assert.equal(debugEvent.args[1].eventType, scenario.eventType)
      assert.equal(
        fixture.events.some((event) => event.type === 'upsert'),
        false
      )
    }

    const duplicate = createMessageDependencies({ shouldProcessId: () => false })
    await messageHandler(
      createFakeSocket().sock,
      { messages: [createMessage()] },
      {
        startedAt: 100,
        ignoreGroups: false
      },
      duplicate.dependencies
    )
    assert.equal(
      duplicate.events.find((event) => event.type === 'debug-log').args[1].eventType,
      'MESSAGE_IGNORED_DUPLICATE'
    )
    assert.equal(
      duplicate.events.some((event) => event.type === 'upsert'),
      false
    )
  }
)

await runAsyncTest('message handler continua após falha de identidade e isola falha entre itens do lote', async () => {
  let stateCalls = 0
  const fixture = createMessageDependencies({
    upsertIdentity: async () => {
      throw new Error('falha controlada de identidade')
    },
    getUserState: async () => {
      stateCalls += 1
      if (stateCalls === 1) throw new Error('falha controlada de estado')
      return { state: 'main', source: 'database', databaseAvailable: true }
    }
  })

  await messageHandler(
    createFakeSocket().sock,
    {
      messages: [
        createMessage({ key: { id: 'state-error', remoteJid: 'first@s.whatsapp.net', fromMe: false } }),
        createMessage({ key: { id: 'state-ok', remoteJid: 'second@s.whatsapp.net', fromMe: false } })
      ]
    },
    { startedAt: 100, ignoreGroups: false },
    fixture.dependencies
  )

  assert.equal(fixture.events.filter((event) => event.type === 'error-log').length, 3)
  assert.equal(
    fixture.events.some((event) => event.type === 'unknown'),
    true
  )
})

await runAsyncTest('message handler roteia comandos, conversa, suporte, números e fallback', async () => {
  const scenarios = [
    { body: '!ping', expected: 'command' },
    { body: 'encerrar', expected: 'start-survey' },
    { body: 'oi', expected: 'start' },
    { body: 'terminar conversa', expected: 'start-survey' },
    { body: '2', state: 'avaliacao_1', expected: 'survey-answer' },
    { body: 'voltar ao menu', expected: 'main' },
    { body: 'documentos', expected: 'main-option', option: '2' },
    { body: 'ppc', expected: 'main-option', option: '3' },
    { body: 'suporte', expected: 'main-option', option: '7' },
    { body: 'protocolo 123', state: 'suporte', expected: 'support' },
    { body: '2', state: 'docs', expected: 'menu-option' },
    { body: 'não reconhecida', expected: 'unknown' }
  ]

  for (const [index, scenario] of scenarios.entries()) {
    const fixture = createMessageDependencies({
      getUserState: async () => ({
        state: scenario.state || 'main',
        source: 'database',
        databaseAvailable: true
      })
    })
    const { sock } = createFakeSocket()
    await messageHandler(
      sock,
      {
        messages: [
          createMessage({
            key: { id: `route-${index}`, remoteJid: 'user@s.whatsapp.net', fromMe: false },
            message: { conversation: scenario.body }
          })
        ]
      },
      { startedAt: 100, ignoreGroups: false },
      fixture.dependencies
    )

    const routeEvent = fixture.events.find((event) => event.type === scenario.expected)
    assert.ok(routeEvent, `rota ausente para ${scenario.body}`)
    if (scenario.option) assert.equal(routeEvent.args[3], scenario.option)
    const metricsEvent = fixture.events.find(
      (event) => event.type === 'bot-log' && event.args[0] === 'MESSAGE_PROCESSED'
    )
    assert.equal(typeof metricsEvent?.args[2]?.durationMs, 'number')
    assert.equal(metricsEvent?.args[2]?.success, true)
  }

  const limited = createMessageDependencies({ canRespond: () => false })
  await messageHandler(
    createFakeSocket().sock,
    {
      messages: [createMessage({ message: { conversation: 'texto limitado' } })]
    },
    { startedAt: 100, ignoreGroups: false },
    limited.dependencies
  )
  assert.equal(limited.events.find((event) => event.type === 'debug-log').args[1].eventType, 'RATE_LIMITED')
})

await runAsyncTest('message handler bloqueia número quando o estado do banco não é confiável', async () => {
  const fixture = createMessageDependencies({
    getUserState: async () => ({ state: 'main', source: 'default', databaseAvailable: false })
  })
  const { sock, messages } = createFakeSocket()

  await messageHandler(
    sock,
    {
      messages: [createMessage({ message: { conversation: '2' } })]
    },
    { startedAt: 100, ignoreGroups: false },
    fixture.dependencies
  )

  assert.match(messages[0].content.text, /503/)
  assert.equal(
    fixture.events.some((event) => event.type === 'menu-option'),
    false
  )
  assert.equal(fixture.events.filter((event) => event.type === 'user-log').length, 1)
})

await runAsyncTest('menu option handler cobre retorno, estado informativo e todas as rotas numéricas', async () => {
  const { sock } = createFakeSocket()
  const back = createMenuDependencies()
  await processMenuOption(sock, 'user@s.whatsapp.net', 'Aluno', '0', 'docs', back.dependencies)
  assert.deepEqual(
    back.events.map((event) => event.type),
    ['main', 'update-state', 'bot-log', 'user-log']
  )

  const informational = createMenuDependencies()
  await processMenuOption(sock, 'user@s.whatsapp.net', 'Aluno', '9', 'biblioteca', informational.dependencies)
  assert.deepEqual(
    informational.events.map((event) => event.type),
    ['unknown', 'user-log']
  )

  const routes = [
    { state: 'docs', expected: 'docs' },
    { state: 'docs_drca', expected: 'docs-drca' },
    { state: 'docs_cae', expected: 'docs-cae' },
    { state: 'curso', expected: 'course-level' },
    { state: 'curso_superior', expected: 'course' },
    { state: 'curso_medio', expected: 'course' },
    { state: 'curso_eng_comp', expected: 'ppc' },
    { state: 'main', expected: 'main-option' }
  ]

  for (const route of routes) {
    const fixture = createMenuDependencies()
    await processMenuOption(sock, 'user@s.whatsapp.net', 'Aluno', '1', route.state, fixture.dependencies)
    assert.deepEqual(
      fixture.events.map((event) => event.type),
      [route.expected]
    )
  }
})

await runAsyncTest('fluxo principal permite isolar suporte e estado sem acessar socket real', async () => {
  const fixture = createMainFlowDependencies()
  const forbiddenSocket = {
    async sendMessage() {
      throw new Error('o socket não deveria ser usado diretamente nesta rota')
    }
  }

  await processMainOption(forbiddenSocket, 'user@s.whatsapp.net', 'Aluno', '7', 'main', fixture.dependencies)

  assert.deepEqual(
    fixture.events.map((event) => event.type),
    ['support', 'set-state']
  )
  assert.equal(fixture.events[1].state, 'suporte')
})

await runAsyncTest('fluxo principal cobre opções 1 a 7 com menus e transições esperadas', async () => {
  const scenarios = [
    { option: '1', state: 'biblioteca', text: /Biblioteca/, events: ['follow-up', 'set-state', 'user-log'] },
    { option: '2', state: 'docs', text: /DOCUMENTOS/, events: ['set-state', 'bot-log', 'user-log'] },
    { option: '3', state: 'curso', text: /PPC DO CURSO/, events: ['set-state', 'bot-log', 'user-log'] },
    { option: '4', state: 'links', text: /LINKS DINÂMICOS/, events: ['follow-up', 'set-state', 'user-log'] },
    { option: '5', state: 'editais', text: /EDITAIS DINÂMICOS/, events: ['follow-up', 'set-state', 'user-log'] },
    { option: '6', state: 'ru', text: /RU/, events: ['follow-up', 'set-state', 'user-log'] },
    { option: '7', state: 'suporte', events: ['support', 'set-state'] }
  ]

  for (const scenario of scenarios) {
    const fixture = createMainFlowDependencies()
    const { sock, messages } = createFakeSocket()

    await processMainOption(sock, 'user@s.whatsapp.net', 'Aluno', scenario.option, 'main', fixture.dependencies)

    assert.deepEqual(
      fixture.events.map((event) => event.type),
      scenario.events
    )
    assert.equal(fixture.events.find((event) => event.type === 'set-state').state, scenario.state)
    if (scenario.text) assert.match(messages[0].content.text, scenario.text)

    const followUp = fixture.events.find((event) => event.type === 'follow-up')
    if (['4', '5'].includes(scenario.option)) assert.equal(followUp.args[2], 0)
  }
})

await runAsyncTest('fluxo principal rejeita opção inválida e não altera estado', async () => {
  const fixture = createMainFlowDependencies()
  const { sock, messages } = createFakeSocket()

  await processMainOption(sock, 'user@s.whatsapp.net', 'Aluno', '9', 'main', fixture.dependencies)

  assert.match(messages[0].content.text, /1 - Biblioteca/)
  assert.deepEqual(
    fixture.events.map((event) => event.type),
    ['user-log']
  )
  assert.equal(fixture.events[0].args[4], 'INVALID_OPTION')
})

await runAsyncTest('fluxo principal propaga falha de conteúdo sem registrar sucesso ou estado', async () => {
  const fixture = createMainFlowDependencies({
    formatLinks: async () => {
      throw new Error('falha controlada de links')
    }
  })

  await assert.rejects(
    processMainOption(createFakeSocket().sock, 'user@s.whatsapp.net', 'Aluno', '4', 'main', fixture.dependencies),
    /falha controlada de links/
  )
  assert.deepEqual(fixture.events, [])
})

await runAsyncTest('fluxo de categorias abre DRCA, CAE disponível e CAE vazio', async () => {
  const scenarios = [
    { option: '1', expectedState: 'docs_drca', expectedText: /Documento DRCA de teste/ },
    { option: '2', expectedState: 'docs_cae', expectedText: /Documento CAE de teste/ },
    { option: '2', expectedState: 'docs_cae', emptyCae: true, expectedText: /Ainda não há documentos da CAE/ }
  ]

  for (const scenario of scenarios) {
    const fixture = createDocumentsFlowDependencies(
      scenario.emptyCae
        ? {
            listDocuments: async () => []
          }
        : {}
    )
    const { sock, messages } = createFakeSocket()

    await processDocsCategoryOption(sock, 'user@s.whatsapp.net', 'Aluno', scenario.option, 'docs', fixture.dependencies)

    assert.match(messages[0].content.text, scenario.expectedText)
    assert.deepEqual(
      fixture.events.map((event) => event.type),
      ['set-state', 'user-log']
    )
    assert.equal(fixture.events[0].state, scenario.expectedState)
  }
})

await runAsyncTest('fluxo de categorias rejeita opção inválida com menu real', async () => {
  const fixture = createDocumentsFlowDependencies()
  const { sock, messages } = createFakeSocket()

  await processDocsCategoryOption(sock, 'user@s.whatsapp.net', 'Aluno', '9', 'docs', fixture.dependencies)

  assert.match(messages[0].content.text, /1 - Documentos DRCA/)
  assert.deepEqual(
    fixture.events.map((event) => event.type),
    ['user-log']
  )
  assert.equal(fixture.events[0].args[4], 'INVALID_OPTION')
})

await runAsyncTest('fluxos DRCA e CAE encaminham documento válido com opções irmãs', async () => {
  for (const route of [
    { process: processDrcaDocsOption, state: 'docs_drca', menu: 'documentos', documentType: 'drca' },
    { process: processCaeDocsOption, state: 'docs_cae', menu: 'documentos cae', documentType: 'cae' }
  ]) {
    const fixture = createDocumentsFlowDependencies()

    rememberDocumentMenu('user@s.whatsapp.net', route.state, [
      route.documentType === 'cae' ? fixture.caeDocument : fixture.drcaDocument
    ])
    await route.process(createFakeSocket().sock, 'user@s.whatsapp.net', 'Aluno', '1', route.state, fixture.dependencies)

    assert.deepEqual(
      fixture.events.map((event) => event.type),
      ['send-tracked']
    )
    const args = fixture.events[0].args
    assert.equal(args[6], route.menu)
    assert.equal(
      args[9][0].label,
      route.documentType === 'cae' ? fixture.caeDocument.label : fixture.drcaDocument.label
    )
  }
})

await runAsyncTest('fluxos DRCA e CAE orientam opção ausente com lista ou fallback vazio', async () => {
  const drca = createDocumentsFlowDependencies()
  const drcaSocket = createFakeSocket()
  await processDrcaDocsOption(drcaSocket.sock, 'user@s.whatsapp.net', 'Aluno', '9', 'docs_drca', drca.dependencies)
  assert.match(drcaSocket.messages[0].content.text, /Documento DRCA de teste/)
  assert.deepEqual(
    drca.events.map((event) => event.type),
    ['user-log']
  )

  const cae = createDocumentsFlowDependencies()
  const caeSocket = createFakeSocket()
  await processCaeDocsOption(caeSocket.sock, 'user@s.whatsapp.net', 'Aluno', '9', 'docs_cae', cae.dependencies)
  assert.match(caeSocket.messages[0].content.text, /Documento CAE de teste/)
  assert.deepEqual(
    cae.events.map((event) => event.type),
    ['user-log']
  )

  const emptyCae = createDocumentsFlowDependencies({ listDocuments: async () => [] })
  const emptyCaeSocket = createFakeSocket()
  await processCaeDocsOption(
    emptyCaeSocket.sock,
    'user@s.whatsapp.net',
    'Aluno',
    '9',
    'docs_cae',
    emptyCae.dependencies
  )
  assert.match(emptyCaeSocket.messages[0].content.text, /Ainda não há documentos da CAE/)
  assert.deepEqual(
    emptyCae.events.map((event) => event.type),
    ['user-log']
  )
})

await runAsyncTest('fluxo documental propaga falha de consulta sem registrar sucesso', async () => {
  const fixture = createDocumentsFlowDependencies({
    listDocuments: async () => {
      throw new Error('falha controlada de documentos')
    }
  })

  await assert.rejects(
    processDrcaDocsOption(
      createFakeSocket().sock,
      'user@s.whatsapp.net',
      'Aluno',
      '1',
      'docs_drca',
      fixture.dependencies
    ),
    /falha controlada de documentos/
  )
  assert.deepEqual(fixture.events, [])
})

await runAsyncTest('seleção de curso cobre Ensino Superior, Ensino Médio e opção inválida', async () => {
  const superiorStates = ['curso_eng_comp', 'curso_bach_adm', 'curso_lic_fis', 'curso_grad_tce', 'curso_eng_civil']

  for (const [index, expectedState] of superiorStates.entries()) {
    const fixture = createCourseFlowDependencies()
    const { sock, messages } = createFakeSocket()
    await processCourseSelectionOption(
      sock,
      'user@s.whatsapp.net',
      'Aluno',
      String(index + 1),
      'curso_superior',
      fixture.dependencies
    )

    assert.match(messages[0].content.text, /PPC/)
    assert.deepEqual(
      fixture.events.map((event) => event.type),
      ['set-state', 'user-log']
    )
    assert.equal(fixture.events[0].state, expectedState)
  }

  const medioStates = [
    'curso_medio_adm_proeja',
    'curso_medio_edificacoes',
    'curso_medio_eletroeletronica',
    'curso_medio_eletromecanica',
    'curso_medio_informatica',
    'curso_medio_logistica'
  ]

  for (const [index, expectedState] of medioStates.entries()) {
    const fixture = createCourseFlowDependencies()
    const { sock, messages } = createFakeSocket()
    await processCourseSelectionOption(
      sock,
      'user@s.whatsapp.net',
      'Aluno',
      String(index + 1),
      'curso_medio',
      fixture.dependencies
    )

    assert.match(messages[0].content.text, /PPC/)
    assert.equal(fixture.events[0].state, expectedState)
  }

  const invalid = createCourseFlowDependencies()
  const invalidSocket = createFakeSocket()
  await processCourseSelectionOption(
    invalidSocket.sock,
    'user@s.whatsapp.net',
    'Aluno',
    '9',
    'curso_superior',
    invalid.dependencies
  )
  assert.match(invalidSocket.messages[0].content.text, /1 - Engenharia de Computação/)
  assert.deepEqual(
    invalid.events.map((event) => event.type),
    ['user-log']
  )
})

await runAsyncTest('fluxo PPC encaminha documento válido e rejeita opção ausente', async () => {
  const valid = createCourseFlowDependencies()
  rememberDocumentMenu('user@s.whatsapp.net', 'curso_eng_comp', [valid.ppcDocument])
  await processPpcDocumentOption(
    createFakeSocket().sock,
    'user@s.whatsapp.net',
    'Aluno',
    '1',
    'curso_eng_comp',
    valid.dependencies
  )
  assert.deepEqual(
    valid.events.map((event) => event.type),
    ['send-tracked']
  )
  assert.equal(valid.events[0].args[6], 'curso')
  assert.deepEqual(valid.events[0].args[9], [valid.ppcDocument])

  const invalid = createCourseFlowDependencies()
  const invalidSocket = createFakeSocket()
  await processPpcDocumentOption(
    invalidSocket.sock,
    'user@s.whatsapp.net',
    'Aluno',
    '9',
    'curso_eng_civil',
    invalid.dependencies
  )
  assert.match(invalidSocket.messages[0].content.text, /PPC de Engenharia Civil/)
  assert.deepEqual(
    invalid.events.map((event) => event.type),
    ['user-log']
  )
})

await runAsyncTest('fluxo PPC propaga falha de busca sem envio ou log falso', async () => {
  const fixture = createCourseFlowDependencies({
    listPpcs: async () => {
      throw new Error('falha controlada de PPC')
    }
  })

  await assert.rejects(
    processPpcDocumentOption(
      createFakeSocket().sock,
      'user@s.whatsapp.net',
      'Aluno',
      '1',
      'curso_eng_comp',
      fixture.dependencies
    ),
    /falha controlada de PPC/
  )
  assert.deepEqual(fixture.events, [])
})

await runAsyncTest('envio rastreado registra sucesso uma vez e mantém continuidade contextual', async () => {
  const document = {
    key: 'doc-1',
    label: 'Documento de teste',
    path: '../fora-da-pasta.pdf',
    summary: 'Resumo público do documento.'
  }
  const siblingOptions = [
    { key: '1', label: 'Documento de teste' },
    { key: '2', label: 'Outro documento' }
  ]
  const fixture = createDocumentSendFlowDependencies({
    success: true,
    code: BotResultCode.OK,
    absolutePath: 'C:\\documentos\\teste.pdf'
  })
  const { sock, messages } = createFakeSocket()

  await sendDocumentWithTracking(
    sock,
    'user@s.whatsapp.net',
    'Aluno',
    '1',
    'docs_drca',
    document,
    'documentos',
    'Documento solicitado',
    'Documento enviado',
    siblingOptions,
    fixture.dependencies
  )

  assert.deepEqual(
    fixture.events.map((event) => event.type),
    ['user-log', 'send-file', 'follow-up', 'bot-log', 'user-log']
  )
  assert.equal(fixture.events[0].args[4], 'DOCUMENT_REQUESTED')
  assert.equal(fixture.events.at(-1).args[4], 'DOCUMENT_SENT')
  assert.equal(fixture.events.filter((event) => event.type === 'send-file').length, 1)
  assert.deepEqual(fixture.events[2].args[2], siblingOptions)
  assert.equal(fixture.events[2].args[3], '1')
  assert.equal(messages.length, 2)
  assert.match(messages[0].content.text, /Um momento/)
  assert.match(messages[1].content.text, /Resumo público do documento/)

  const technicalContext = fixture.events[3].args[2]
  assert.equal('path' in technicalContext, false)
  assert.equal('summary' in technicalContext, false)
  assert.equal('absolutePath' in technicalContext, false)
})

await runAsyncTest('envio rastreado registra falha canônica sem sucesso falso ou erro bruto', async () => {
  const fixture = createDocumentSendFlowDependencies({
    success: false,
    code: BotResultCode.NOT_FOUND,
    absolutePath: 'C:\\segredo\\arquivo.pdf',
    errorMessage: 'ENOENT C:\\segredo\\arquivo.pdf token=nao-persistir'
  })
  const { sock, messages } = createFakeSocket()

  await sendDocumentWithTracking(
    sock,
    'user@s.whatsapp.net',
    'Aluno',
    '9',
    'docs_drca',
    { key: 'doc-9', label: 'Documento ausente', path: '../ausente.pdf' },
    'documentos',
    'Documento solicitado',
    'Documento enviado',
    undefined,
    fixture.dependencies
  )

  assert.deepEqual(
    fixture.events.map((event) => event.type),
    ['user-log', 'send-file', 'user-log', 'follow-up']
  )
  assert.equal(fixture.events[0].args[4], 'DOCUMENT_REQUESTED')
  assert.equal(fixture.events[2].args[4], 'DOCUMENT_ERROR')
  assert.equal(
    fixture.events.some((event) => event.type === 'bot-log'),
    false
  )
  assert.equal(
    fixture.events.some((event) => event.args?.[4] === 'DOCUMENT_SENT'),
    false
  )
  assert.deepEqual(fixture.events[3].args[2], [])
  assert.equal(fixture.events[3].args[3], '9')
  assert.equal(messages.length, 1)

  const persistedDetails = fixture.events[2].args[5]
  assert.equal('errorMessage' in persistedDetails, false)
  assert.doesNotMatch(JSON.stringify(persistedDetails), /segredo|token|arquivo\.pdf/i)
})

await runAsyncTest('envio rastreado propaga exceção não normalizada sem follow-up ou sucesso falso', async () => {
  const fixture = createDocumentSendFlowDependencies(undefined, {
    sendFile: async (...args) => {
      fixture.events.push({ type: 'send-file', args })
      throw new Error('falha controlada do provider')
    }
  })

  await assert.rejects(
    sendDocumentWithTracking(
      createFakeSocket().sock,
      'user@s.whatsapp.net',
      'Aluno',
      '1',
      'docs_drca',
      { key: 'doc-1', label: 'Documento', path: '../fora.pdf' },
      'documentos',
      'Documento solicitado',
      'Documento enviado',
      [],
      fixture.dependencies
    ),
    /falha controlada do provider/
  )

  assert.deepEqual(
    fixture.events.map((event) => event.type),
    ['user-log', 'send-file']
  )
})

await runAsyncTest('processa todas as mensagens de um upsert na ordem recebida', async () => {
  const processed = []
  const messages = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

  await processMessageBatch(messages, async (message) => {
    processed.push(message.id)
  })

  assert.deepEqual(processed, ['a', 'b', 'c'])
})

await runAsyncTest('isola erro de uma mensagem sem perder o restante do lote', async () => {
  const processed = []
  const errors = []

  await processMessageBatch(
    [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    async (message) => {
      if (message.id === 'b') throw new Error('falha controlada')
      processed.push(message.id)
    },
    async (error, message) => {
      errors.push({ error: error.message, id: message.id })
    }
  )

  assert.deepEqual(processed, ['a', 'c'])
  assert.deepEqual(errors, [{ error: 'falha controlada', id: 'b' }])
})

runTest('bloqueia ID duplicado durante a janela de deduplicação', () => {
  clearProcessedMessageIds()

  assert.equal(shouldProcessMessageId('message-1', 1_000, 10_000), true)
  assert.equal(shouldProcessMessageId('message-1', 2_000, 10_000), false)
  assert.equal(shouldProcessMessageId('message-1', 11_001, 10_000), true)
})

runTest('persiste apenas preview minimizado nos logs de atendimento', () => {
  const content = `  ${'mensagem sensível '.repeat(30)}  `
  const stored = prepareLogMessageStorage(content)

  assert.equal(stored.legacyMessage, '')
  assert.equal(stored.messagePreview.length, 255)
  assert.equal(stored.messagePreview.startsWith('mensagem sensível'), true)
})

runTest('aceita mensagens sem ID e remove IDs expirados do cache', () => {
  clearProcessedMessageIds()

  assert.equal(shouldProcessMessageId(undefined, 1_000, 10_000), true)
  assert.equal(shouldProcessMessageId('expired', 1_000, 10_000), true)
  assert.equal(shouldProcessMessageId('current', 20_000, 10_000), true)
  assert.equal(shouldProcessMessageId('expired', 20_001, 10_000), true)
})

runTest('detecta saudações e mensagens de início sem prefixo', () => {
  assert.equal(isGreetingOrStartMessage('oi'), true)
  assert.equal(isGreetingOrStartMessage('Olá!'), true)
  assert.equal(isGreetingOrStartMessage('bom dia'), true)
  assert.equal(isGreetingOrStartMessage('menu'), true)
  assert.equal(isGreetingOrStartMessage('qual é o horário?'), false)
})

runTest('detecta comandos com prefixo', () => {
  assert.equal(isPrefixedCommand('!ping'), true)
  assert.equal(isPrefixedCommand('!help'), true)
  assert.equal(isPrefixedCommand('ping'), false)
})

runTest('extrai texto de mensagens comuns e captions', () => {
  assert.equal(extractMessageText({ conversation: 'oi' }), 'oi')
  assert.equal(extractMessageText({ extendedTextMessage: { text: 'menu' } }), 'menu')
  assert.equal(extractMessageText({ imageMessage: { caption: 'documento' } }), 'documento')
})

runTest('identifica mensagens anteriores ao início do bot', () => {
  assert.equal(isMessageFromBeforeStart(99, 100), true)
  assert.equal(isMessageFromBeforeStart(100, 100), false)
  assert.equal(isMessageFromBeforeStart(101, 100), false)
})

runTest('mantém docs roteando para seleção de setor', () => {
  assert.equal(getMenuRouteForOption('docs', '1'), 'docs')
  assert.equal(getMenuRouteForOption('docs', '2'), 'docs')
  assert.equal(getMenuRouteForOption('docs', '3'), 'docs')
})

runTest('mantém docs_drca e docs_cae no roteamento certo', () => {
  assert.equal(getMenuRouteForOption('docs_drca', '1'), 'docs_drca')
  assert.equal(getMenuRouteForOption('docs_drca', '3'), 'docs_drca')
  assert.equal(getMenuRouteForOption('docs_cae', '1'), 'docs_cae')
  assert.equal(getMenuRouteForOption('docs_cae', '2'), 'docs_cae')
})

runTest('mantém curso roteando para seleção de curso', () => {
  assert.equal(getMenuRouteForOption('curso', '1'), 'curso')
  assert.equal(getMenuRouteForOption('curso', '2'), 'curso')
  assert.equal(getMenuRouteForOption('curso', '4'), 'curso')
})

runTest('captura mensagem numérica no suporte sem confundir com menu', () => {
  assert.equal(shouldCaptureSupportMessage('suporte', '123456'), true)
  assert.equal(shouldCaptureSupportMessage('suporte', 'protocolo 123'), true)
  assert.equal(shouldCaptureSupportMessage('suporte', '0'), false)
  assert.equal(shouldCaptureSupportMessage('main', '123456'), false)
})

runTest('mantém estados de PPC por curso no roteamento certo', () => {
  assert.equal(getMenuRouteForOption('curso_eng_comp', '1'), 'curso_eng_comp')
  assert.equal(getMenuRouteForOption('curso_eng_comp', '2'), 'curso_eng_comp')
  assert.equal(getMenuRouteForOption('curso_bach_adm', '1'), 'curso_bach_adm')
  assert.equal(getMenuRouteForOption('curso_lic_fis', '2'), 'curso_lic_fis')
  assert.equal(getMenuRouteForOption('curso_grad_tce', '1'), 'curso_grad_tce')
  assert.equal(getMenuRouteForOption('curso_eng_civil', '1'), 'curso_eng_civil')
})

runTest('volta para o menu principal com zero em qualquer submenu', () => {
  assert.equal(getMenuRouteForOption('docs', '0'), 'main')
  assert.equal(getMenuRouteForOption('curso', '0'), 'main')
})

runTest('menu principal segue o novo modelo numerado sem opção zero', () => {
  const menu = formatMainMenu()
  assert.match(menu, /1 - Biblioteca/)
  assert.match(menu, /5 - Editais Abertos/)
  assert.match(menu, /6 - RU/)
  assert.match(menu, /7 - Suporte/)
  assert.doesNotMatch(menu, /0 - Voltar/)
})

runTest('menu de PPC lista cursos com documentos cadastrados', () => {
  const menu = formatCourseMenu()
  assert.match(menu, /1 - Ensino Superior/)
  assert.match(menu, /2 - Ensino Médio \/ Técnico/)
  assert.match(menu, /0 - Voltar ao Menu Principal/)
})

runTest('menu de documentos por setor lista DRCA e CAE', () => {
  const menu = formatMenu(docsCategoryMenu)
  assert.match(menu, /1 - Documentos DRCA/)
  assert.match(menu, /2 - Documentos CAE/)
  assert.match(menu, /0 - Voltar ao Menu Principal/)
})

runTest('normaliza novos estados informativos', () => {
  assert.equal(normalizeUserState('docs'), 'docs')
  assert.equal(normalizeUserState('biblioteca'), 'biblioteca')
  assert.equal(normalizeUserState('docs_drca'), 'docs_drca')
  assert.equal(normalizeUserState('docs_cae'), 'docs_cae')
  assert.equal(normalizeUserState('curso'), 'curso')
  assert.equal(normalizeUserState('curso_eng_comp'), 'curso_eng_comp')
  assert.equal(normalizeUserState('curso_bach_adm'), 'curso_bach_adm')
  assert.equal(normalizeUserState('curso_lic_fis'), 'curso_lic_fis')
  assert.equal(normalizeUserState('curso_grad_tce'), 'curso_grad_tce')
  assert.equal(normalizeUserState('curso_eng_civil'), 'curso_eng_civil')
  assert.equal(normalizeUserState('links'), 'links')
  assert.equal(normalizeUserState('editais'), 'editais')
  assert.equal(normalizeUserState('ru'), 'ru')
  assert.equal(normalizeUserState('suporte'), 'suporte')
  assert.equal(normalizeUserState('suporte_confirmacao'), 'suporte_confirmacao')
  assert.equal(normalizeUserState('encerrado'), 'encerrado')
})

runTest('usa main como fallback para estado inválido', () => {
  assert.equal(normalizeUserState('estado-invalido'), 'main')
})

runTest('bloqueia opção numérica quando o estado não é confiável', () => {
  assert.equal(canSafelyRouteNumericInput({ state: 'main', source: 'database', databaseAvailable: true }), true)
  assert.equal(canSafelyRouteNumericInput({ state: 'docs', source: 'memory', databaseAvailable: false }), true)
  assert.equal(canSafelyRouteNumericInput({ state: 'main', source: 'default', databaseAvailable: false }), false)
})

runTest('detecta expiração de estado por TTL configurado', () => {
  const now = new Date('2026-05-17T12:00:00Z')

  assert.equal(isStateExpiredWithTtl(new Date('2026-05-17T10:59:00Z'), 60, now), true)
  assert.equal(isStateExpiredWithTtl(new Date('2026-05-17T11:30:00Z'), 60, now), false)
  assert.equal(isStateExpiredWithTtl(new Date('2026-05-16T12:00:00Z'), 0, now), false)
})

runTest('normaliza e autoriza números administrativos', () => {
  assert.equal(normalizeAdminNumber('+55 (98) 99999-9999@s.whatsapp.net'), '5598999999999')
  assert.equal(normalizeAdminNumber('5598999999999:12@s.whatsapp.net'), '5598999999999')
  assert.equal(isAdminNumberAuthorized('5598999999999@s.whatsapp.net', ['5598999999999']), true)
  assert.equal(isAdminNumberAuthorized('5598888888888@s.whatsapp.net', ['5598999999999']), false)
  assert.equal(isAdminNumberAuthorized('5598999999999@lid', ['5598999999999']), false)
})

runTest('descarta ADMIN_NUMBERS fora do formato E.164 plausível', () => {
  assert.deepEqual(
    getValidAdminNumbers([
      '123',
      '5598999999999',
      '+55 (98) 99999-9999',
      'abc5598999999999xyz',
      '5598999999999@g.us',
      '0000000000'
    ]),
    ['5598999999999']
  )
  assert.deepEqual(getValidAdminNumbers(['abc5598999999999xyz']), [])
  assert.deepEqual(getValidAdminNumbers(['5598999999999@g.us']), [])
  assert.deepEqual(getValidAdminNumbers(['0000000000']), [])
  assert.equal(isAdminNumberAuthorized('123@s.whatsapp.net', ['123']), false)
})

runTest('diferencia negação administrativa 403 de configuração ausente 503', () => {
  assert.equal(getAdminCommandDenial(['5598999999999']).code, BotResultCode.FORBIDDEN)
  assert.match(getAdminCommandDenial(['5598999999999']).message, /403/)
  assert.equal(getAdminCommandDenial(['123', 'inválido']).code, BotResultCode.SERVICE_UNAVAILABLE)
  assert.match(getAdminCommandDenial(['123', 'inválido']).message, /503/)
})

runTest('status não informa contagens zero quando o banco está indisponível', () => {
  const text = formatStatusMessage({
    runtime: {
      startedAt: new Date('2026-09-09T12:00:00Z'),
      whatsapp: 'connected',
      database: 'unavailable'
    },
    databaseOk: false,
    documentsHealth: null,
    environment: 'test',
    debug: false,
    botName: 'Firabot v7'
  })

  assert.match(text, /Banco: unavailable.*503/s)
  assert.match(text, /Documentos ativos no banco: indisponível/)
  assert.match(text, /Status dos documentos: indisponível/)
  assert.doesNotMatch(text, /Documentos ativos no banco: 0/)
})

await runAsyncTest('resolve administrador por mapeamento LID do socket', async () => {
  const sock = {
    signalRepository: {
      lidMapping: {
        async getPNForLID(lid) {
          assert.equal(lid, '123456789012345@lid')
          return '5598999999999:7@s.whatsapp.net'
        }
      }
    }
  }
  const result = await resolveAdminAuthorization(sock, { key: { remoteJid: '123456789012345@lid' } }, ['5598999999999'])
  assert.deepEqual(result, {
    authorized: true,
    source: 'lid_mapping',
    lidMappingAttempted: true,
    databaseLookupAttempted: false
  })
})

await runAsyncTest('resolve administrador pela identidade persistida quando o mapa LID está vazio', async () => {
  const sock = {
    signalRepository: {
      lidMapping: {
        async getPNForLID() {
          return undefined
        }
      }
    }
  }
  const result = await resolveAdminAuthorization(
    sock,
    { key: { remoteJid: '123456789012345@lid' } },
    ['5598999999999'],
    async () => '5598999999999'
  )
  assert.deepEqual(result, {
    authorized: true,
    source: 'database',
    lidMappingAttempted: true,
    databaseLookupAttempted: true
  })
})

runTest('autoriza administrador por PN alternativo quando a conversa usa LID', () => {
  const message = {
    key: {
      remoteJid: '123456789012345@lid',
      remoteJidAlt: '5598999999999@s.whatsapp.net'
    }
  }

  assert.deepEqual(getMessageJidCandidates(message), ['123456789012345@lid', '5598999999999@s.whatsapp.net'])
  assert.equal(getPhoneE164FromJids(getMessageJidCandidates(message)), '5598999999999')
  assert.equal(getConversationQueueKey(message), '5598999999999@s.whatsapp.net')
  assert.equal(
    getConversationQueueKey({ key: { remoteJid: '5598999999999@s.whatsapp.net' } }),
    '5598999999999@s.whatsapp.net'
  )
  assert.equal(
    getConversationQueueKey({
      key: { remoteJid: '120363000000000000@g.us', participant: '5598999999999@s.whatsapp.net' }
    }),
    '120363000000000000@g.us'
  )
  assert.equal(isAdminMessageAuthorized(message, ['5598999999999']), true)
})

runTest('reconhece apenas intenções conversacionais fechadas', () => {
  assert.equal(detectConversationIntent('quero documentos'), 'documents')
  assert.equal(detectConversationIntent('quero documento'), 'documents')
  assert.equal(detectConversationIntent('PPC'), 'course')
  assert.equal(detectConversationIntent('falar com suporte'), 'support')
  assert.equal(detectConversationIntent('voltar'), 'main')
  assert.equal(detectConversationIntent('sair'), 'end')
  assert.equal(detectConversationIntent('minha matrícula é 123'), null)
})

runTest('mascara telefone em logs técnicos', () => {
  assert.equal(maskPhone('5599999999999'), '5599****99')
})

runTest('mapeia eventos para códigos operacionais consistentes', () => {
  assert.equal(resolveEventResultCode('DOCUMENT_SENT'), BotResultCode.OK)
  assert.equal(resolveEventResultCode('INVALID_OPTION'), BotResultCode.BAD_REQUEST)
  assert.equal(resolveEventResultCode('COMMAND_DENIED'), BotResultCode.FORBIDDEN)
  assert.equal(resolveEventResultCode('COMMAND_UNKNOWN'), BotResultCode.NOT_FOUND)
  assert.equal(resolveEventResultCode('RATE_LIMITED'), BotResultCode.TOO_MANY_REQUESTS)
  assert.equal(resolveEventResultCode('DATABASE_UNAVAILABLE'), BotResultCode.SERVICE_UNAVAILABLE)
})

runTest('log técnico inclui código e correlação no envelope', () => {
  const originalLog = console.log
  const outputs = []
  console.log = (value) => outputs.push(String(value))

  try {
    botLog('MESSAGE_RECEIVED', 'Teste de envelope', { correlationId: 'message-123' })
  } finally {
    console.log = originalLog
  }

  const payload = JSON.parse(outputs[0])
  assert.equal(payload.code, 200)
  assert.equal(payload.correlationId, 'message-123')
  assert.equal(payload.service, 'firabot')
})

runTest('sanitiza conteúdo sensível em logs técnicos', () => {
  const originalLog = console.log
  const outputs = []
  console.log = (value) => outputs.push(String(value))

  try {
    botLog('MESSAGE_RECEIVED', 'Teste de sanitização', {
      user: '5599999999999@s.whatsapp.net',
      body: 'meu cpf é 00000000000',
      password: 'senha-secreta',
      token: 'token-secreto'
    })
  } finally {
    console.log = originalLog
  }

  const payload = outputs.join('\n')
  assert.match(payload, /5599\*\*\*\*99/)
  assert.match(payload, /\[USER_CONTENT_REDACTED:/)
  assert.doesNotMatch(payload, /00000000000/)
  assert.doesNotMatch(payload, /senha-secreta/)
  assert.doesNotMatch(payload, /token-secreto/)
})

runTest('sanitiza dados sensíveis dentro de objetos aninhados', () => {
  const originalLog = console.log
  const outputs = []
  console.log = (value) => outputs.push(String(value))

  try {
    botLog('MESSAGE_RECEIVED', 'Teste aninhado', {
      details: {
        token: 'token-aninhado',
        body: 'conteúdo privado',
        nested: { password: 'senha-aninhada' }
      }
    })
  } finally {
    console.log = originalLog
  }

  const payload = outputs.join('\n')
  assert.doesNotMatch(payload, /token-aninhado/)
  assert.doesNotMatch(payload, /conteúdo privado/)
  assert.doesNotMatch(payload, /senha-aninhada/)
})

runTest('mensagem de sucesso de documento inclui resumo quando disponível', () => {
  const message = formatDocumentSuccessMessage({
    key: '1',
    label: 'Documento de teste',
    path: './documentos/teste.pdf',
    summary: 'Serve para orientar o estudante sobre este documento.'
  })

  assert.match(message, /Documento enviado com sucesso\./)
  assert.match(message, /Resumo: Serve para orientar/)
})

runTest('protege resolução de documentos contra path traversal', () => {
  assert.equal(resolveSafeDocumentPath('drca/requerimento-academico.pdf').isInsideDocumentsDir, true)
  assert.equal(resolveSafeDocumentPath('./documentos/drca/requerimento-academico.pdf').isInsideDocumentsDir, true)
  assert.equal(resolveSafeDocumentPath('../.env').isInsideDocumentsDir, false)
  assert.equal(resolveSafeDocumentPath(path.resolve('package.json')).isInsideDocumentsDir, false)
})

await runAsyncTest('envia PDF da base permitida com payload e metadados corretos', async () => {
  await withTemporaryDocumentSandbox(async ({ documentsDir }) => {
    const filePath = path.join(documentsDir, 'documento.pdf')
    const fileContent = Buffer.from('%PDF-1.4\nfixture firabot')
    await writeFile(filePath, fileContent)
    const { sock, messages } = createFakeSocket()

    const result = await sendDocument(
      sock,
      'user@s.whatsapp.net',
      {
        key: 'doc-ok',
        label: 'Documento Seguro',
        path: './documentos/documento.pdf'
      },
      { documentsBasePath: documentsDir }
    )

    assert.equal(result.success, true)
    assert.equal(result.code, BotResultCode.OK)
    assert.equal(result.absolutePath, filePath)
    assert.equal(messages.length, 1)
    assert.deepEqual(messages[0].content.document, fileContent)
    assert.equal(messages[0].content.mimetype, 'application/pdf')
    assert.equal(messages[0].content.fileName, 'Documento Seguro.pdf')
  })
})

await runAsyncTest('retorna 404 para arquivo ausente dentro da base permitida', async () => {
  await withTemporaryDocumentSandbox(async ({ documentsDir }) => {
    const { sock, messages } = createFakeSocket()
    const result = await withMutedConsole(() =>
      sendDocument(
        sock,
        'user@s.whatsapp.net',
        {
          key: 'doc-missing',
          label: 'Documento ausente',
          path: path.join(documentsDir, 'ausente.pdf')
        },
        { documentsBasePath: documentsDir }
      )
    )

    assert.equal(result.success, false)
    assert.equal(result.code, BotResultCode.NOT_FOUND)
    assert.equal(messages.length, 1)
    assert.match(messages[0].content.text, /Código de referência: 404/)
    assert.equal('document' in messages[0].content, false)
  })
})

await runAsyncTest('retorna 413 sem enviar binário acima do limite configurado', async () => {
  await withTemporaryDocumentSandbox(async ({ documentsDir }) => {
    const filePath = path.join(documentsDir, 'grande.pdf')
    await writeFile(filePath, Buffer.alloc(16, 1))
    const { sock, messages } = createFakeSocket()
    const result = await withMutedConsole(() =>
      sendDocument(
        sock,
        'user@s.whatsapp.net',
        {
          key: 'doc-large',
          label: 'Documento grande',
          path: filePath
        },
        { documentsBasePath: documentsDir, maxSizeBytes: 8 }
      )
    )

    assert.equal(result.success, false)
    assert.equal(result.code, BotResultCode.PAYLOAD_TOO_LARGE)
    assert.equal(messages.length, 1)
    assert.match(messages[0].content.text, /Código de referência: 413/)
    assert.equal('document' in messages[0].content, false)
  })
})

await runAsyncTest('normaliza falha do provider como 500 e orienta o usuário', async () => {
  await withTemporaryDocumentSandbox(async ({ documentsDir }) => {
    const filePath = path.join(documentsDir, 'provider.pdf')
    await writeFile(filePath, Buffer.from('%PDF-1.4\nprovider'))
    const messages = []
    const sock = {
      async sendMessage(jid, content) {
        messages.push({ jid, content })
        if (content.document) throw new Error('detalhe interno do provider')
      }
    }

    const { result, output } = await withCapturedConsole(() =>
      sendDocument(
        sock,
        'user@s.whatsapp.net',
        {
          key: 'doc-provider',
          label: 'Documento provider',
          path: filePath
        },
        { documentsBasePath: documentsDir }
      )
    )

    assert.equal(result.success, false)
    assert.equal(result.code, BotResultCode.INTERNAL_ERROR)
    assert.equal(result.errorMessage, 'Erro ao enviar documento')
    assert.equal(messages.filter((message) => message.content.document).length, 1)
    assert.equal(messages.filter((message) => message.content.text).length, 1)
    assert.match(messages.at(-1).content.text, /Código de referência: 500/)
    assert.equal(output.includes(filePath), false)
    assert.doesNotMatch(output, /detalhe interno do provider/)
  })
})

await runAsyncTest('rejeita limite de tamanho inválido sem enviar binário', async () => {
  await withTemporaryDocumentSandbox(async ({ documentsDir }) => {
    const filePath = path.join(documentsDir, 'limite-invalido.pdf')
    await writeFile(filePath, Buffer.from('%PDF-1.4\nlimite inválido'))
    const { sock, messages } = createFakeSocket()
    const result = await withMutedConsole(() =>
      sendDocument(
        sock,
        'user@s.whatsapp.net',
        {
          key: 'doc-invalid-limit',
          label: 'Documento com limite inválido',
          path: filePath
        },
        { documentsBasePath: documentsDir, maxSizeBytes: Number.NaN }
      )
    )

    assert.equal(result.success, false)
    assert.equal(result.code, BotResultCode.INTERNAL_ERROR)
    assert.equal(messages.length, 1)
    assert.equal('document' in messages[0].content, false)
  })
})

await runAsyncTest('mantém retorno 500 quando o provider também rejeita a orientação', async () => {
  await withTemporaryDocumentSandbox(async ({ documentsDir }) => {
    const filePath = path.join(documentsDir, 'provider-duplo.pdf')
    await writeFile(filePath, Buffer.from('%PDF-1.4\nprovider duplo'))
    let attempts = 0
    const sock = {
      async sendMessage() {
        attempts += 1
        throw new Error('provider indisponível')
      }
    }

    const result = await withMutedConsole(() =>
      sendDocument(
        sock,
        'user@s.whatsapp.net',
        {
          key: 'doc-provider-double',
          label: 'Documento provider duplo',
          path: filePath
        },
        { documentsBasePath: documentsDir }
      )
    )

    assert.equal(result.success, false)
    assert.equal(result.code, BotResultCode.INTERNAL_ERROR)
    assert.equal(attempts, 2)
  })
})

await runAsyncTest('bloqueia arquivo real fora da base temporária', async () => {
  await withTemporaryDocumentSandbox(async ({ documentsDir, outsideDir }) => {
    const outsidePath = path.join(outsideDir, 'fora.pdf')
    await writeFile(outsidePath, Buffer.from('%PDF-1.4\nfora'))
    const { sock, messages } = createFakeSocket()
    const { result, output } = await withCapturedConsole(() =>
      sendDocument(
        sock,
        'user@s.whatsapp.net',
        {
          key: 'doc-outside',
          label: 'Documento externo',
          path: outsidePath
        },
        { documentsBasePath: documentsDir }
      )
    )

    assert.equal(result.success, false)
    assert.equal(result.code, BotResultCode.FORBIDDEN)
    assert.equal(messages.length, 1)
    assert.equal('document' in messages[0].content, false)
    assert.equal(output.includes(outsidePath), false)
  })
})

await runOptionalAsyncTest('bloqueia link interno que aponta para fora da base', async () => {
  return withTemporaryDocumentSandbox(async ({ documentsDir, outsideDir }) => {
    const outsidePath = path.join(outsideDir, 'link-fora.pdf')
    const linkedDir = path.join(documentsDir, 'link-externo')
    await writeFile(outsidePath, Buffer.from('%PDF-1.4\nlink externo'))

    try {
      await symlink(outsideDir, linkedDir, process.platform === 'win32' ? 'junction' : 'dir')
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error?.code)) return 'skip'
      throw error
    }

    const { sock, messages } = createFakeSocket()
    const result = await withMutedConsole(() =>
      sendDocument(
        sock,
        'user@s.whatsapp.net',
        {
          key: 'doc-link',
          label: 'Documento por link',
          path: path.join(linkedDir, path.basename(outsidePath))
        },
        { documentsBasePath: documentsDir }
      )
    )

    assert.equal(result.success, false)
    assert.equal(result.code, BotResultCode.FORBIDDEN)
    assert.equal(messages.length, 1)
    assert.equal('document' in messages[0].content, false)
  })
})

await runAsyncTest('não envia documento com caminho fora de DOCUMENTS_DIR', async () => {
  const { sock, messages } = createFakeSocket()
  const originalLog = console.log
  const originalError = console.error
  console.log = () => {}
  console.error = () => {}

  let result
  try {
    result = await sendDocument(sock, 'user@s.whatsapp.net', {
      key: 'x',
      label: 'Arquivo proibido',
      path: '../.env'
    })
  } finally {
    console.log = originalLog
    console.error = originalError
  }

  assert.equal(result.success, false)
  assert.equal(result.code, BotResultCode.FORBIDDEN)
  assert.match(result.errorMessage, /fora da pasta permitida/)
  assert.equal(messages.length, 1)
  assert.match(messages[0].content.text, /caminho do arquivo está inválido/)
})

runTest('follow-up contextual mostra opções restantes do mesmo menu', () => {
  const options = [
    { key: '1', label: 'Requerimento Acadêmico' },
    { key: '2', label: 'Requerimento Diploma Técnico' },
    { key: '3', label: 'Requerimento Superior' },
    { key: '4', label: 'Termo de Desistência' }
  ]

  const remainingOptions = getRemainingMenuOptions(options, '1')
  const message = formatContextualFollowUpMessage(options, '1')

  assert.deepEqual(
    remainingOptions.map((option) => option.key),
    ['2', '3', '4']
  )
  assert.doesNotMatch(message, /1 - Requerimento Acadêmico/)
  assert.match(message, /2 - Requerimento Diploma Técnico/)
  assert.match(message, /3 - Requerimento Superior/)
  assert.match(message, /4 - Termo de Desistência/)
  assert.match(message, /0 - Voltar ao Menu Principal/)
  assert.match(message, /encerrar - Terminar conversa/)
})

runTest('mapeia categorias de PPC para carregamento dinâmico futuro', () => {
  assert.equal(getPpcCategoryCodeByState('curso_eng_comp'), 'ppc_eng_comp')
  assert.equal(getPpcCategoryCodeByState('curso_bach_adm'), 'ppc_bach_adm')
  assert.equal(getPpcCategoryCodeByState('curso_lic_fis'), 'ppc_lic_fis')
  assert.equal(getPpcCategoryCodeByState('curso_grad_tce'), 'ppc_grad_tce')
  assert.equal(getPpcCategoryCodeByState('curso_eng_civil'), 'ppc_eng_civil')
})

runTest('mensagens do suporte orientam envio e confirmação', () => {
  assert.match(formatSupportPrompt(), /Descreva sua dúvida ou solicitação/)
  assert.match(formatSupportPrompt(), /não envie senha/i)
  assert.match(formatSupportAcknowledgement(), /Sua mensagem foi registrada/)
  assert.doesNotMatch(sanitizeSupportMessage('senha: segredo e token=abc123'), /segredo|abc123/)
})

await runAsyncTest('cancela follow-up pendente quando chega nova interação', async () => {
  const { sock, messages } = createFakeSocket()
  void sendFollowUp(sock, 'cancelamento@s.whatsapp.net', 20)
  cancelPendingFollowUp('cancelamento@s.whatsapp.net')
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(messages.length, 0)
})

await runAsyncTest('lista editais do banco ou fallback local do IFMA', async () => {
  const message = await formatOpenNoticesMessage({ useDatabase: false })

  assert.equal(openNotices.length, 10)
  assert.match(message, /Editais IFMA/)
  assert.match(message, /1\./)
  assert.match(message, /Fonte: https:\/\/portal\.ifma\.edu\.br\/concursos-e-seletivos\//)
})

await runAsyncTest('socket fake captura mensagem de fallback sem WhatsApp real', async () => {
  const { sock, messages } = createFakeSocket()
  await sendUnknownMessage(sock, 'user@s.whatsapp.net', 'main')

  assert.equal(messages.length, 1)
  assert.equal(messages[0].jid, 'user@s.whatsapp.net')
  assert.match(messages[0].content.text, /Não entendi essa mensagem/)
  assert.match(messages[0].content.text, /1 - Biblioteca/)
})

await runAsyncTest('message handler solicita confirmação de menu após retomada de cold start', async () => {
  const fixture = createMessageDependencies({
    getUserState: async () => ({
      state: 'main',
      source: 'database',
      databaseAvailable: true,
      requiresMenuConfirmation: true
    })
  })
  const { sock, messages } = createFakeSocket()

  await messageHandler(
    sock,
    {
      messages: [createMessage({ message: { conversation: '2' } })]
    },
    { startedAt: 100, ignoreGroups: false },
    fixture.dependencies
  )

  assert.equal(messages.length, 1)
  assert.match(messages[0].content.text, /Vamos confirmar seu atendimento após a retomada/)
  assert.equal(
    fixture.events.some((event) => event.type === 'main'),
    true
  )
  assert.equal(
    fixture.events.some((event) => event.type === 'update-state' && event.state === 'main'),
    true
  )
  assert.equal(
    fixture.events.some((event) => event.type === 'menu-option'),
    false
  )
})

await runAsyncTest(
  'serviços separados de catálogo e entrega de documentos funcionam de forma desacoplada',
  async () => {
    const catalogMod = await import('../dist/services/documentCatalogService.js')
    const deliveryMod = await import('../dist/services/documentDeliveryService.js')

    const docs = await catalogMod.getAvailableDocuments('drca', async () => [
      { name: 'Requerimento Superior', path: './documentos/drca/requerimento-superior.pdf' }
    ])
    assert.equal(docs.length, 1)
    assert.equal(docs[0].key, '1')
    assert.match(docs[0].summary, /solicitações acadêmicas de cursos superiores/)

    const health = await catalogMod.checkDocumentsHealth(async () => [
      { name: 'Arquivo Ausente', path: './documentos/drca/nao-existe-em-disco.pdf' }
    ])
    assert.equal(health.ok, true)
    assert.equal(health.totalActive, 1)
    assert.equal(health.missing, 1)

    const successMsg = deliveryMod.formatDocumentSuccessMessage(docs[0])
    assert.match(successMsg, /Documento enviado com sucesso/)
    assert.match(successMsg, /Resumo:/)
  }
)

await runAsyncTest(
  'logger técnico independente, anti-spam e status operacional funcionam sem dependências circulares',
  async () => {
    const { technicalErrorLog } = await import('../dist/services/technicalLogger.js')
    const { canRespondToUser, clearSpamGuard } = await import('../dist/services/spamGuardService.js')
    const { getRuntimeStatus, setDatabaseStatus, setRuntimeStartedAt, setWhatsAppStatus } =
      await import('../dist/services/runtimeStatusService.js')
    const { getMessageTimestamp } = await import('../dist/services/messageGuardService.js')

    assert.equal(getMessageTimestamp({ messageTimestamp: '345' }), 345)
    assert.equal(getMessageTimestamp({ messageTimestamp: { toNumber: () => 678 } }), 678)
    assert.equal(getMessageTimestamp({}), 0)

    clearSpamGuard()
    assert.equal(canRespondToUser('user@s.whatsapp.net:oi', 10_000), true)
    assert.equal(canRespondToUser('user@s.whatsapp.net:oi', 10_100), false)
    assert.equal(canRespondToUser('user@s.whatsapp.net:oi', 20_000), true)
    clearSpamGuard()

    const customDate = new Date('2026-09-23T12:00:00.000Z')
    setRuntimeStartedAt(customDate)
    setWhatsAppStatus('connected')
    setDatabaseStatus('connected')
    const status = getRuntimeStatus()
    assert.equal(status.startedAt.toISOString(), customDate.toISOString())
    assert.equal(status.whatsapp, 'connected')
    assert.equal(status.database, 'connected')

    const { output } = await withCapturedConsole(async () => {
      const err = Object.assign(new Error('falha com password=segredo_super_critico'), { code: 'ECONNREFUSED' })
      technicalErrorLog('DATABASE_ERROR', 'Teste logger técnico', err, BotResultCode.SERVICE_UNAVAILABLE, {
        component: 'db'
      })
      technicalErrorLog('UNKNOWN_ERROR', 'Teste erro primitivo', 'erro-string', BotResultCode.INTERNAL_ERROR)
    })
    assert.doesNotMatch(output, /segredo_super_critico/)
    assert.match(output, /password=\[REDACTED\]/)
    assert.match(output, /ECONNREFUSED/)
  }
)

await runAsyncTest(
  'serviço de retenção respeita políticas opt-in e calcula janelas de expiração com segurança',
  async () => {
    const { computeRetentionCutoffDate, runDataRetentionCleanup } =
      await import('../dist/services/dataRetentionService.js')

    const baseNow = new Date('2026-11-19T12:00:00.000Z')
    const cutoff7Days = computeRetentionCutoffDate(7 * 24 * 60, baseNow)
    assert.equal(cutoff7Days.toISOString(), '2026-11-12T12:00:00.000Z')

    let calls = 0
    const disabledResult = await runDataRetentionCleanup({
      now: baseNow,
      supportTicketRetentionDays: 0,
      logRetentionDays: 0,
      userStateTtlMinutes: 0,
      deleteSupportTickets: async () => {
        calls += 1
        return 5
      },
      deleteLogs: async () => {
        calls += 1
        return 10
      },
      resetUserStates: async () => {
        calls += 1
        return 3
      }
    })

    assert.equal(calls, 0)
    assert.deepEqual(disabledResult, {
      supportTicketsDeleted: 0,
      logsDeleted: 0,
      userStatesReset: 0
    })

    const observed = {}
    const activeResult = await runDataRetentionCleanup({
      now: baseNow,
      supportTicketRetentionDays: 30,
      logRetentionDays: 15,
      userStateTtlMinutes: 60,
      deleteSupportTickets: async (nowArg) => {
        observed.supportNow = nowArg
        return 2
      },
      deleteLogs: async (daysArg, nowArg) => {
        observed.logDays = daysArg
        observed.logNow = nowArg
        return 8
      },
      resetUserStates: async (ttlArg, nowArg) => {
        observed.stateTtl = ttlArg
        observed.stateNow = nowArg
        return 4
      }
    })

    assert.deepEqual(activeResult, {
      supportTicketsDeleted: 2,
      logsDeleted: 8,
      userStatesReset: 4
    })
    assert.equal(observed.supportNow.toISOString(), baseNow.toISOString())
    assert.equal(observed.logDays, 15)
    assert.equal(observed.stateTtl, 60)
  }
)

await runAsyncTest('serviço de log em arquivo rotativo grava JSONL e rotaciona ao atingir limite', async () => {
  const { appendRotatingJsonLog } = await import('../dist/services/fileLogService.js')
  const { readFile } = await import('node:fs/promises')
  const root = await mkdtemp(path.join(os.tmpdir(), 'firabot-file-log-'))
  try {
    const logPath = path.join(root, 'bot-events.jsonl')
    await appendRotatingJsonLog(logPath, { eventType: 'BOT_STARTED', message: 'A'.repeat(120) }, 150)
    await appendRotatingJsonLog(logPath, { eventType: 'BOT_LOGGED_OUT', message: 'B'.repeat(120) }, 150)

    const current = await readFile(logPath, 'utf8')
    const rotated = await readFile(`${logPath}.1`, 'utf8')
    assert.match(current, /BOT_LOGGED_OUT/)
    assert.match(rotated, /BOT_STARTED/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

await runAsyncTest(
  'serviço de alertas operacionais persiste no banco, envia email com cooldown e isola falhas',
  async () => {
    const { notifyOperationalAlert, resetAlertCooldowns, sanitizeAlertText } =
      await import('../dist/services/operationalAlertService.js')

    assert.equal(sanitizeAlertText('erro com password=segredo token:abc123').includes('segredo'), false)
    assert.equal(sanitizeAlertText('erro com password=segredo token:abc123').includes('abc123'), false)

    resetAlertCooldowns()
    const saved = []
    const sentEmails = []

    const deps = {
      emailTo: ['jwillians@acad.ifma.edu.br'],
      smtpConfigured: true,
      cooldownMinutes: 15,
      saveAlert: async (record) => {
        saved.push(record)
      },
      sendMail: async (mail) => {
        sentEmails.push(mail)
      }
    }

    await notifyOperationalAlert(
      {
        eventType: 'BOT_RECONNECTING',
        severity: 'warning',
        whatsappStatus: 'disconnected',
        statusCode: 428,
        message: 'WhatsApp desconectado',
        reasonDetail: 'Connection Closed'
      },
      deps
    )
    await notifyOperationalAlert(
      {
        eventType: 'BOT_RECONNECTING',
        severity: 'warning',
        whatsappStatus: 'disconnected',
        statusCode: 428,
        message: 'WhatsApp desconectado',
        reasonDetail: 'Connection Closed'
      },
      deps
    )

    assert.equal(saved.length, 2)
    assert.equal(sentEmails.length, 1)
    assert.equal(sentEmails[0].to, 'jwillians@acad.ifma.edu.br')
    assert.match(sentEmails[0].subject, /BOT_RECONNECTING/)

    await notifyOperationalAlert(
      {
        eventType: 'BOT_LOGGED_OUT',
        severity: 'critical',
        whatsappStatus: 'logged_out',
        statusCode: 401,
        message: 'Sessão encerrada no WhatsApp',
        reasonDetail: 'Stream Errored (401)'
      },
      deps
    )
    assert.equal(sentEmails.length, 2)
    assert.match(sentEmails[1].text, /401/)

    await notifyOperationalAlert(
      {
        eventType: 'FATAL_ERROR',
        severity: 'critical',
        statusCode: 500,
        message: 'Erro fatal'
      },
      {
        ...deps,
        saveAlert: async () => {
          throw new Error('DB down')
        },
        sendMail: async () => {
          throw new Error('SMTP down')
        }
      }
    )
  }
)

await runAsyncTest(
  'questionário beta conduz 5 perguntas uma a uma, salva JSON formatado e encerra ao final',
  async () => {
    const { handleBetaSurveyAnswer, startBetaSurvey } = await import('../dist/flows/betaSurveyFlow.js')
    const { resetSurveyStateForTests, scheduleSurveyInactivityTimer, stopPendingSurveyTimers } =
      await import('../dist/services/betaSurveyService.js')
    const { processCourseLevelOption } = await import('../dist/flows/courseFlow.js')
    const { readFile } = await import('node:fs/promises')

    resetSurveyStateForTests()
    const root = await mkdtemp(path.join(os.tmpdir(), 'firabot-survey-'))
    try {
      const resultsFile = path.join(root, 'avaliacoes-beta.json')
      const { sock, messages } = createFakeSocket()
      let currentState = 'main'
      let ended = 0

      const deps = {
        resultsFilePath: resultsFile,
        setState: async (_jid, next) => {
          currentState = next
          return next
        },
        writeBotLog: () => {},
        writeErrorLog: () => {},
        writeUserLog: async () => {},
        sendEnd: async () => {
          ended += 1
          currentState = 'encerrado'
        }
      }

      await startBetaSurvey(sock, 'beta@s.whatsapp.net', 'Testador', 'main', 'encerrar', deps)
      assert.equal(currentState, 'avaliacao_1')
      assert.match(messages.at(-1).content.text, /Avaliação rápida \(1\/5\)/)

      // Entrada inválida mantém na pergunta 1/5
      await handleBetaSurveyAnswer(sock, 'beta@s.whatsapp.net', 'Testador', '9', currentState, deps)
      assert.equal(currentState, 'avaliacao_1')
      assert.match(messages.at(-1).content.text, /responda digitando \*1\*, \*2\* ou \*3\*/i)

      // Responde 1..4 uma a uma
      await handleBetaSurveyAnswer(sock, 'beta@s.whatsapp.net', 'Testador', '1', currentState, deps)
      assert.equal(currentState, 'avaliacao_2')
      assert.match(messages.at(-1).content.text, /Avaliação rápida \(2\/5\)/)

      await handleBetaSurveyAnswer(sock, 'beta@s.whatsapp.net', 'Testador', '1', currentState, deps)
      assert.equal(currentState, 'avaliacao_3')
      assert.match(messages.at(-1).content.text, /Avaliação rápida \(3\/5\)/)

      await handleBetaSurveyAnswer(sock, 'beta@s.whatsapp.net', 'Testador', '2', currentState, deps)
      assert.equal(currentState, 'avaliacao_4')
      assert.match(messages.at(-1).content.text, /Avaliação rápida \(4\/5\)/)

      await handleBetaSurveyAnswer(sock, 'beta@s.whatsapp.net', 'Testador', '1', currentState, deps)
      assert.equal(currentState, 'avaliacao_5')
      assert.match(messages.at(-1).content.text, /Avaliação rápida \(5\/5\)/)

      // Responde pergunta 5 e encerra
      await handleBetaSurveyAnswer(
        sock,
        'beta@s.whatsapp.net',
        'Testador',
        'Ficou ótimo com Ensino Médio!',
        currentState,
        deps
      )
      assert.equal(currentState, 'encerrado')
      assert.equal(ended, 1)

      const savedJson = JSON.parse(await readFile(resultsFile, 'utf8'))
      assert.equal(savedJson.length, 1)
      assert.equal(savedJson[0].trigger, 'encerrar')
      assert.equal(savedJson[0].answers.facilidadeNavegacao.label, 'Muito fácil')
      assert.equal(savedJson[0].answers.velocidadeEntrega.code, '2')
      assert.equal(savedJson[0].sugestao, 'Ficou ótimo com Ensino Médio!')

      // Disparo por inatividade (simulado com delay curto)
      let inactivityFired = false
      scheduleSurveyInactivityTimer('inativo@s.whatsapp.net', 15, async () => {
        inactivityFired = true
      })
      await new Promise((resolve) => setTimeout(resolve, 45))
      assert.equal(inactivityFired, true)
      await stopPendingSurveyTimers()
      resetSurveyStateForTests()

      // Nível de ensino PPC (Superior / Médio)
      const levelFixture = createCourseFlowDependencies()
      const levelSock = createFakeSocket()
      await processCourseLevelOption(
        levelSock.sock,
        'u@s.whatsapp.net',
        'Aluno',
        '2',
        'curso',
        levelFixture.dependencies
      )
      assert.equal(levelFixture.events[0].state, 'curso_medio')
      assert.match(levelSock.messages[0].content.text, /Técnico em Informática/)
      assert.match(levelSock.messages[0].content.text, /9 - Voltar ao Menu Anterior/)
      assert.match(levelSock.messages[0].content.text, /0 - Voltar ao Menu Principal/)

      // Voltar ao menu anterior (opção 9)
      const { getPreviousMenuState } = await import('../dist/services/menuRoutingService.js')
      assert.equal(getPreviousMenuState('docs_drca'), 'docs')
      assert.equal(getPreviousMenuState('curso_medio'), 'curso')
      assert.equal(getPreviousMenuState('curso_eng_comp'), 'curso_superior')
      assert.equal(getPreviousMenuState('curso_medio_informatica'), 'curso_medio')
      assert.equal(getPreviousMenuState('main'), null)

      const backPrevFixture = createMenuDependencies()
      const backPrevSock = createFakeSocket()
      await processMenuOption(
        backPrevSock.sock,
        'u@s.whatsapp.net',
        'Aluno',
        '9',
        'curso_medio_informatica',
        backPrevFixture.dependencies
      )
      assert.match(backPrevSock.messages[0].content.text, /Técnico em Informática/)
      assert.equal(backPrevFixture.events.find((e) => e.type === 'update-state').state, 'curso_medio')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)

await import('./beta-metrics.mjs')
await import('./catalog-policy.mjs')
await import('./editorial-catalog-policy.mjs')
await runConnectionLifecycleTests(runAsyncTest)
await import('./recovery-regressions.mjs')
await import('./followup-stop.mjs')
await import('./ifma-notices-sync.mjs')
console.log('Todos os testes passaram.')
