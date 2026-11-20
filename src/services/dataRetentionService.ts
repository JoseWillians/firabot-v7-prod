import { config } from '../config.js'
import { deleteExpiredLogs, deleteExpiredSupportTickets, resetExpiredUserStates } from '../functions/database.js'

export interface DataRetentionCleanupOptions {
  now?: Date
  supportTicketRetentionDays?: number
  logRetentionDays?: number
  userStateTtlMinutes?: number
  deleteSupportTickets?: typeof deleteExpiredSupportTickets
  deleteLogs?: typeof deleteExpiredLogs
  resetUserStates?: typeof resetExpiredUserStates
}

export interface DataRetentionCleanupResult {
  supportTicketsDeleted: number
  logsDeleted: number
  userStatesReset: number
}

export function computeRetentionCutoffDate(ttlMinutes: number, now = new Date()): Date {
  if (!Number.isFinite(ttlMinutes) || ttlMinutes <= 0) return new Date(now.getTime())
  return new Date(now.getTime() - ttlMinutes * 60 * 1000)
}

/**
 * Executa as rotinas de retenção e expiração de estado de forma controlada (opt-in).
 * Cada dimensão só opera quando sua respectiva variável de política é maior que zero.
 */
export async function runDataRetentionCleanup(
  options: DataRetentionCleanupOptions = {}
): Promise<DataRetentionCleanupResult> {
  const now = options.now ?? new Date()
  const supportDays = options.supportTicketRetentionDays ?? config.supportTicketRetentionDays
  const logDays = options.logRetentionDays ?? config.logRetentionDays
  const stateTtlMinutes = options.userStateTtlMinutes ?? config.userStateTtlMinutes

  const deleteSupportFn = options.deleteSupportTickets ?? deleteExpiredSupportTickets
  const deleteLogsFn = options.deleteLogs ?? deleteExpiredLogs
  const resetStatesFn = options.resetUserStates ?? resetExpiredUserStates

  const supportTicketsDeleted = Number.isSafeInteger(supportDays) && supportDays > 0 ? await deleteSupportFn(now) : 0
  const logsDeleted = Number.isSafeInteger(logDays) && logDays > 0 ? await deleteLogsFn(logDays, now) : 0
  const userStatesReset =
    Number.isSafeInteger(stateTtlMinutes) && stateTtlMinutes > 0 ? await resetStatesFn(stateTtlMinutes, now) : 0

  return {
    supportTicketsDeleted,
    logsDeleted,
    userStatesReset
  }
}
