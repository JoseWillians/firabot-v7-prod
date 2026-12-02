import nodemailer from 'nodemailer'
import { config } from '../config.js'
import { saveOperationalAlert, type OperationalAlertRecord } from '../functions/database.js'
import { technicalErrorLog } from './technicalLogger.js'
import { BotResultCode } from '../types/resultCode.js'

export interface OperationalAlertInput {
  eventType: string
  severity: 'info' | 'warning' | 'error' | 'critical'
  whatsappStatus?: string
  statusCode?: number
  message: string
  reasonDetail?: string
}

export interface EmailMessage {
  from: string
  to: string
  subject: string
  text: string
}

export interface OperationalAlertDependencies {
  emailTo?: string[]
  smtpConfigured?: boolean
  cooldownMinutes?: number
  now?: () => number
  saveAlert?: (record: OperationalAlertRecord) => Promise<void>
  sendMail?: (mail: EmailMessage) => Promise<void>
}

const lastEmailSentAtByEvent = new Map<string, number>()
const immediateAlertEvents = new Set(['BOT_LOGGED_OUT', 'FATAL_ERROR'])

export function sanitizeAlertText(value: unknown, maxLength = 1000): string {
  const raw =
    value instanceof Error
      ? `${value.name}: ${value.message}`
      : typeof value === 'string'
        ? value
        : value === undefined || value === null
          ? ''
          : String(value)

  return raw
    .replace(/(password|senha|token|secret|pass|apikey|api_key)\s*[=:]\s*\S+/gi, '$1=[REDACTED]')
    .replace(/bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .trim()
    .slice(0, maxLength)
}

export function resetAlertCooldowns() {
  lastEmailSentAtByEvent.clear()
}

function isSmtpReady() {
  return Boolean(config.smtp.host && config.smtp.user && config.smtp.pass && config.smtp.from)
}

async function sendSmtpEmail(mail: EmailMessage): Promise<void> {
  const transporter = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: {
      user: config.smtp.user,
      pass: config.smtp.pass
    },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 8000
  })

  await transporter.sendMail(mail)
}

function shouldSendEmailForEvent(eventType: string, cooldownMinutes: number, nowMs: number): boolean {
  if (immediateAlertEvents.has(eventType)) return true
  if (cooldownMinutes <= 0) return true

  const lastSent = lastEmailSentAtByEvent.get(eventType) ?? 0
  return nowMs - lastSent >= cooldownMinutes * 60 * 1000
}

/**
 * Registra alerta operacional no MySQL (para o Painel Administrativo) e envia
 * notificação por e-mail quando SMTP e destinatários estiverem configurados.
 * Nunca lança exceção para não interromper o fluxo ou shutdown do bot.
 */
export async function notifyOperationalAlert(
  input: OperationalAlertInput,
  deps: OperationalAlertDependencies = {}
): Promise<void> {
  const emailTo = deps.emailTo ?? config.alertEmailTo
  const smtpConfigured = deps.smtpConfigured ?? isSmtpReady()
  const cooldownMinutes = deps.cooldownMinutes ?? config.alertEmailCooldownMinutes
  const nowFn = deps.now ?? Date.now
  const saveAlertFn = deps.saveAlert ?? saveOperationalAlert
  const sendMailFn = deps.sendMail ?? sendSmtpEmail

  const sanitizedMessage = sanitizeAlertText(input.message, 500) || input.eventType
  const sanitizedReason = input.reasonDetail ? sanitizeAlertText(input.reasonDetail, 1000) : undefined
  const nowMs = nowFn()

  let emailSent = false
  if (emailTo.length > 0 && smtpConfigured && shouldSendEmailForEvent(input.eventType, cooldownMinutes, nowMs)) {
    const timestamp = new Date(nowMs).toISOString()
    const subject = `[${config.botName}] Alerta ${input.severity.toUpperCase()}: ${input.eventType}`
    const text = [
      `Bot: ${config.botName} (${config.campus})`,
      `Ambiente: ${config.environment}`,
      `Evento: ${input.eventType}`,
      `Severidade: ${input.severity}`,
      `Status WhatsApp: ${input.whatsappStatus ?? 'não informado'}`,
      `Código: ${input.statusCode ?? 'N/A'}`,
      `Horário (UTC): ${timestamp}`,
      `Mensagem: ${sanitizedMessage}`,
      ...(sanitizedReason ? [`Detalhe técnico: ${sanitizedReason}`] : []),
      ...(input.eventType === 'BOT_LOGGED_OUT'
        ? ['', 'Ação necessária: acesse o servidor ou Painel Admin e faça novo pareamento por QR Code.']
        : [])
    ].join('\n')

    try {
      await sendMailFn({
        from: config.smtp.from || config.smtp.user || 'firabot@localhost',
        to: emailTo.join(', '),
        subject,
        text
      })
      emailSent = true
      lastEmailSentAtByEvent.set(input.eventType, nowMs)
    } catch (error) {
      technicalErrorLog(
        'ALERT_EMAIL_ERROR',
        'Falha ao enviar e-mail de alerta operacional',
        error,
        BotResultCode.SERVICE_UNAVAILABLE,
        { alertEventType: input.eventType }
      )
    }
  }

  try {
    await saveAlertFn({
      eventType: input.eventType,
      severity: input.severity,
      whatsappStatus: input.whatsappStatus,
      statusCode: input.statusCode,
      message: sanitizedMessage,
      reasonDetail: sanitizedReason,
      emailSent
    })
  } catch (error) {
    technicalErrorLog(
      'DATABASE_ERROR',
      'Falha ao persistir alerta operacional',
      error,
      BotResultCode.SERVICE_UNAVAILABLE,
      { alertEventType: input.eventType }
    )
  }
}
