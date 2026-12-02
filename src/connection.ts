import makeWASocket, { DisconnectReason, fetchLatestWaWebVersion, useMultiFileAuthState, type WASocket } from 'baileys'
import qrcode from 'qrcode-terminal'
import { messageHandler } from './middlewares/messageHandler.js'
import { config } from './config.js'
import { resolveOpenOperationalAlerts } from './functions/database.js'
import { botLog, errorLog } from './services/logService.js'
import { createConnectionLifecycle } from './services/connectionLifecycleService.js'
import { notifyOperationalAlert, sanitizeAlertText } from './services/operationalAlertService.js'
import { setWhatsAppStatus } from './services/runtimeStatusService.js'

const lifecycle = createConnectionLifecycle(
  {
    reconnectDelayMs: config.reconnectDelayMs,
    loggedOutReason: DisconnectReason.loggedOut
  },
  {
    prepare: async () => {
      const { state, saveCreds } = await useMultiFileAuthState('auth')
      const { version } = await fetchLatestWaWebVersion()

      return {
        createSocket: () =>
          makeWASocket({
            auth: state,
            version,
            printQRInTerminal: false,
            // Evita sincronizar historico completo; startedAt protege contra backlog.
            syncFullHistory: false,
            browser: ['Firabot', 'Chrome', '1.0.0']
          }) as WASocket,
        saveCreds
      }
    },
    handleMessage: async (socket, event, context) => {
      await messageHandler(socket, event, context)
    },
    setStatus: (status) => {
      // Importado aqui para manter o lifecycle independente do runtime global.
      setWhatsAppStatus(status)
    },
    onEvent: (event, context) => {
      switch (event) {
        case 'BOT_STARTED':
          botLog(event, 'Estabelecendo ponte com o WhatsApp.')
          break
        case 'BOT_CONNECTED':
          botLog(event, `${config.botName} está online e pronto.`)
          void resolveOpenOperationalAlerts()
          break
        case 'BOT_RECONNECTING':
          botLog(event, 'WhatsApp desconectado. Reagendando reconexão.', context)
          void notifyOperationalAlert({
            eventType: 'BOT_RECONNECTING',
            severity: 'warning',
            whatsappStatus: 'disconnected',
            statusCode: typeof context?.reason === 'number' ? context.reason : undefined,
            message: 'WhatsApp desconectado. Reagendando reconexão automática.',
            reasonDetail: context?.reasonDetail ? String(context.reasonDetail) : undefined
          })
          break
        case 'BOT_LOGGED_OUT':
          botLog(event, 'Sessão encerrada no WhatsApp. Leia um novo QR Code para reconectar.', context)
          void notifyOperationalAlert({
            eventType: 'BOT_LOGGED_OUT',
            severity: 'critical',
            whatsappStatus: 'logged_out',
            statusCode: typeof context?.reason === 'number' ? context.reason : 401,
            message: 'Sessão encerrada no WhatsApp (401). Leia um novo QR Code para reconectar.',
            reasonDetail: context?.reasonDetail ? String(context.reasonDetail) : undefined
          })
          break
      }
    },
    onError: (message, error) => {
      errorLog('UNKNOWN_ERROR', message, error)
      void notifyOperationalAlert({
        eventType: 'CONNECTION_ERROR',
        severity: 'error',
        whatsappStatus: 'disconnected',
        statusCode: 500,
        message,
        reasonDetail: sanitizeAlertText(error)
      })
    },
    showQr: (qr) => {
      botLog('BOT_STARTED', 'Novo QR Code gerado. Aguardando leitura.')
      qrcode.generate(qr, { small: true })
    }
  }
)

/** Inicializa a conexão. Falhas transitórias são registradas pelo lifecycle e reagendadas. */
export const startBot = () => lifecycle.start()

/** Interrompe novas entradas, drena mensagens/credenciais e encerra o socket. */
export const stopBot = () => lifecycle.stop()
