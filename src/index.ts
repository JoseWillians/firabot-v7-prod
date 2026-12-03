import { startBot, stopBot } from './connection.js'
import { validateConfig } from './config.js'
import { botLog, errorLog } from './services/logService.js'
import { checkDatabaseConnection, closeDatabasePool } from './functions/database.js'
import { setDatabaseStatus, setRuntimeStartedAt } from './services/runtimeStatusService.js'
import { technicalErrorLog } from './services/technicalLogger.js'
import { stopPendingFollowUps } from './flows/conversationFlow.js'
import { stopPendingSurveyTimers } from './services/betaSurveyService.js'
import { startNoticesAutoSync, stopNoticesAutoSync } from './services/ifmaNoticesSyncService.js'
import { createGracefulShutdown } from './services/connectionLifecycleService.js'
import { notifyOperationalAlert, sanitizeAlertText } from './services/operationalAlertService.js'
import { BotResultCode } from './types/resultCode.js'

const shutdown = createGracefulShutdown({
  stopBot,
  stopFollowUps: async () => {
    await Promise.allSettled([stopPendingFollowUps(), stopPendingSurveyTimers(), stopNoticesAutoSync()])
  },
  closeDatabase: closeDatabasePool,
  onError: (error) => {
    try {
      errorLog('UNKNOWN_ERROR', 'Falha durante o encerramento gracioso', error)
    } catch (loggingError) {
      technicalErrorLog(
        'UNKNOWN_ERROR',
        'Falha ao registrar erro de encerramento',
        loggingError,
        BotResultCode.INTERNAL_ERROR
      )
    }
  },
  onTimeout: () => {
    try {
      errorLog(
        'UNKNOWN_ERROR',
        'Prazo de encerramento gracioso excedido; finalizando processo.',
        new Error('graceful shutdown timeout')
      )
    } finally {
      process.exit(1)
    }
  },
  timeoutMs: 15_000
})

async function bootstrap() {
  validateConfig()
  setRuntimeStartedAt()
  botLog('BOT_STARTED', 'Iniciando o Firabot v7.')

  const databaseStatus = await checkDatabaseConnection()
  if (databaseStatus.ok) {
    setDatabaseStatus('connected')
    botLog('DATABASE_CONNECTED', 'Conexão com MySQL validada na inicialização.')
  } else {
    setDatabaseStatus('unavailable')
    errorLog('DATABASE_UNAVAILABLE', databaseStatus.message, new Error(databaseStatus.message))
  }

  void startNoticesAutoSync()
  await startBot()
}

function handleShutdown(signal: NodeJS.Signals) {
  botLog('BOT_DISCONNECTED', `Encerramento solicitado por ${signal}.`)
  void notifyOperationalAlert({
    eventType: 'BOT_DISCONNECTED',
    severity: 'warning',
    whatsappStatus: 'disconnected',
    message: `Processo do bot encerrado por sinal ${signal}.`
  }).finally(() => {
    void shutdown().then(() => {
      process.exitCode = 0
    })
  })
}

let fatalHandling = false
function handleFatalError(origin: 'uncaughtException' | 'unhandledRejection', error: unknown) {
  if (fatalHandling) return
  fatalHandling = true

  try {
    errorLog('UNKNOWN_ERROR', `Erro fatal não tratado (${origin})`, error)
  } catch (loggingError) {
    technicalErrorLog(
      'UNKNOWN_ERROR',
      `Falha ao registrar erro fatal (${origin})`,
      loggingError,
      BotResultCode.INTERNAL_ERROR
    )
  }

  const alertTimeout = new Promise<void>((resolve) => setTimeout(resolve, 3000))
  void Promise.race([
    notifyOperationalAlert({
      eventType: 'FATAL_ERROR',
      severity: 'critical',
      whatsappStatus: 'disconnected',
      statusCode: 500,
      message: `Erro fatal não tratado (${origin}); processo será reiniciado.`,
      reasonDetail: sanitizeAlertText(error)
    }),
    alertTimeout
  ]).finally(() => {
    void shutdown().finally(() => {
      process.exitCode = 1
    })
  })
}

process.once('SIGINT', () => handleShutdown('SIGINT'))
process.once('SIGTERM', () => handleShutdown('SIGTERM'))
process.on('uncaughtException', (error) => handleFatalError('uncaughtException', error))
process.on('unhandledRejection', (reason) => handleFatalError('unhandledRejection', reason))

bootstrap().catch((error) => {
  handleFatalError('unhandledRejection', error)
})
