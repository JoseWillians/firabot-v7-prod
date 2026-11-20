import { closeDatabasePool } from '../dist/functions/database.js'
import { config } from '../dist/config.js'
import { runDataRetentionCleanup } from '../dist/services/dataRetentionService.js'

if (!process.argv.includes('--confirm')) {
  console.error(JSON.stringify({ eventType: 'DATA_RETENTION_REJECTED', code: 400, message: 'Use --confirm.' }))
  process.exitCode = 1
} else if (config.supportTicketRetentionDays <= 0 && config.logRetentionDays <= 0 && config.userStateTtlMinutes <= 0) {
  console.error(
    JSON.stringify({
      eventType: 'DATA_RETENTION_DISABLED',
      code: 409,
      message: 'Nenhuma política de retenção ou expiração de estado está ativa.'
    })
  )
  process.exitCode = 1
} else {
  try {
    const summary = await runDataRetentionCleanup()
    console.log(JSON.stringify({ eventType: 'DATA_RETENTION_COMPLETED', code: 200, ...summary }))
  } finally {
    await closeDatabasePool()
  }
}
