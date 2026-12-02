import { getActiveImportantLinks } from '../functions/database.js'
import { errorLog } from './logService.js'

const defaultLibraryMessage = '📚 *Biblioteca*: https://santaines.ifma.edu.br/biblioteca/'
const defaultRuMessage = '🍴 *RU* _(Indisponível no momento)_\nAlmoço das 11:30 às 13:30.'

export class LibraryUnavailableError extends Error {
  constructor() {
    super('Informações da Biblioteca temporariamente indisponíveis')
    this.name = 'LibraryUnavailableError'
  }
}

export class RuUnavailableError extends Error {
  constructor() {
    super('Informações do RU temporariamente indisponíveis')
    this.name = 'RuUnavailableError'
  }
}

export interface InstitutionalInfoOptions {
  useDatabase?: boolean
  listLinks?: typeof getActiveImportantLinks
}

export async function formatLibraryMessage(options: InstitutionalInfoOptions = {}): Promise<string> {
  if (options.useDatabase === false) {
    return defaultLibraryMessage
  }

  try {
    const links = await (options.listLinks ?? getActiveImportantLinks)({ throwOnError: true })
    const libraryItems = links.filter((link) => (link.sector_code || '').trim().toLowerCase() === 'biblioteca')

    if (!libraryItems.length) {
      return defaultLibraryMessage
    }

    const itemsText = libraryItems.map((item, index) => `${index + 1}. ${item.title}\n   ${item.url}`).join('\n\n')

    return `📚 *Biblioteca*\n\n${itemsText}`
  } catch {
    errorLog(
      'DATABASE_ERROR',
      'Erro ao carregar informações ativas da Biblioteca',
      new Error('Consulta da Biblioteca indisponível'),
      { resultCode: 503 }
    )
    throw new LibraryUnavailableError()
  }
}

export async function formatRuMessage(options: InstitutionalInfoOptions = {}): Promise<string> {
  if (options.useDatabase === false) {
    return defaultRuMessage
  }

  try {
    const links = await (options.listLinks ?? getActiveImportantLinks)({ throwOnError: true })
    const ruItems = links.filter((link) => (link.sector_code || '').trim().toLowerCase() === 'ru')

    if (!ruItems.length) {
      return defaultRuMessage
    }

    const itemsText = ruItems.map((item, index) => `${index + 1}. ${item.title}\n   ${item.url}`).join('\n\n')

    return `🍴 *RU*\n\n${itemsText}`
  } catch {
    errorLog('DATABASE_ERROR', 'Erro ao carregar informações ativas do RU', new Error('Consulta do RU indisponível'), {
      resultCode: 503
    })
    throw new RuUnavailableError()
  }
}
