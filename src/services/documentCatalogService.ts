import * as fs from 'fs'
import * as path from 'path'
import { getActiveDocs } from '../functions/database.js'
import { config } from '../config.js'
import { createDocsMenu } from '../menus/docsMenu.js'
import { formatMenu } from './menuService.js'
import { debugLog, errorLog } from './logService.js'
import { BotResultCode } from '../types/resultCode.js'

export interface ActiveDocument {
  key: string
  label: string
  path: string
  summary?: string
}

export class DocumentCatalogUnavailableError extends Error {
  readonly code = BotResultCode.SERVICE_UNAVAILABLE

  constructor() {
    super('Catálogo de documentos temporariamente indisponível')
    this.name = 'DocumentCatalogUnavailableError'
  }
}

export interface DocumentsHealth {
  ok: boolean
  totalActive: number
  found: number
  missing: number
  missingDocuments: ActiveDocument[]
  errorMessage?: string
}

function resolveDocumentPath(documentPath: string, documentsBasePath = config.documentsBasePath) {
  const basePath = path.resolve(documentsBasePath)
  if (path.isAbsolute(documentPath)) return path.resolve(documentPath)

  const normalizedPath = documentPath.replace(/\\/g, '/')
  const documentsPrefix = /^(?:\.\/)?documentos(?:\/|$)/
  const relativePath = documentsPrefix.test(normalizedPath) ? normalizedPath.replace(documentsPrefix, '') : documentPath

  return path.resolve(basePath, relativePath)
}

export function resolveSafeDocumentPath(documentPath: string, documentsBasePath = config.documentsBasePath) {
  const basePath = path.resolve(documentsBasePath)
  const resolvedPath = resolveDocumentPath(documentPath, documentsBasePath)
  const relativePath = path.relative(basePath, resolvedPath)
  const isInsideDocumentsDir = relativePath === '' || (!relativePath.startsWith('..') && !path.isAbsolute(relativePath))

  return {
    absolutePath: resolvedPath,
    isInsideDocumentsDir
  }
}

export function getDocumentSummary(label: string, documentPath: string) {
  const normalized = `${label} ${documentPath}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

  if (normalized.includes('diploma') && normalized.includes('tecnico')) {
    return 'Use este formulário para solicitar emissão ou encaminhamento relacionado ao diploma de curso técnico.'
  }

  if (normalized.includes('requerimento superior')) {
    return 'Use este requerimento para solicitações acadêmicas de cursos superiores, como aproveitamento, declarações ou demandas de registro acadêmico.'
  }

  if (normalized.includes('termo de desistencia')) {
    return 'Use este termo quando o estudante desejar formalizar a desistência do curso ou de vínculo acadêmico, conforme orientação institucional.'
  }

  if (normalized.includes('requerimento academico')) {
    return 'Use este requerimento para solicitar serviços acadêmicos gerais junto à DRCA, como ajustes, declarações ou outros procedimentos administrativos.'
  }

  if (normalized.includes('ppc')) {
    return 'Este PPC apresenta a estrutura oficial do curso, incluindo matriz curricular, carga horária, perfil do egresso e regras acadêmicas da formação.'
  }

  return 'Este documento ajuda no atendimento acadêmico e deve ser utilizado conforme a orientação do setor responsável.'
}

async function getDocumentsForHealthcheck(
  readActiveDocs: typeof getActiveDocs = getActiveDocs
): Promise<ActiveDocument[]> {
  const docs = await readActiveDocs(undefined, { throwOnError: true })
  return docs.map((doc, index) => ({
    key: String(index + 1),
    label: doc.name,
    path: doc.path,
    summary: doc.summary || getDocumentSummary(doc.name, doc.path)
  }))
}

/**
 * Carrega documentos ativos do banco para montar o menu dinamicamente.
 * O banco é a fonte autoritativa: vazio significa nenhum documento ativo.
 * Uma falha é distinta de vazio e nunca reativa PDFs da lista local.
 */
export async function getAvailableDocuments(
  categoryCode = 'drca',
  readActiveDocs: typeof getActiveDocs = getActiveDocs
): Promise<ActiveDocument[]> {
  try {
    const docs = await readActiveDocs(categoryCode, { throwOnError: true })

    return docs.map((doc, index) => ({
      key: String(index + 1),
      label: doc.name,
      path: doc.path,
      summary: doc.summary || getDocumentSummary(doc.name, doc.path)
    }))
  } catch {
    const unavailable = new DocumentCatalogUnavailableError()
    errorLog('DATABASE_ERROR', unavailable.message, unavailable, { resultCode: unavailable.code })
    throw unavailable
  }
}

export async function formatDocumentsMenu(categoryCode = 'drca', title?: string) {
  const documents = await getAvailableDocuments(categoryCode)
  return formatMenu(createDocsMenu(documents, title))
}

export async function findDocumentByOption(option: string, categoryCode = 'drca'): Promise<ActiveDocument | undefined> {
  const documents = await getAvailableDocuments(categoryCode)
  return documents.find((doc) => doc.key === option)
}

export async function checkDocumentsHealth(
  readActiveDocs: typeof getActiveDocs = getActiveDocs
): Promise<DocumentsHealth> {
  let documents: ActiveDocument[]

  try {
    documents = await getDocumentsForHealthcheck(readActiveDocs)
  } catch (error) {
    errorLog('DATABASE_ERROR', 'Erro ao carregar documentos para healthcheck', error)
    return {
      ok: false,
      totalActive: 0,
      found: 0,
      missing: 0,
      missingDocuments: [],
      errorMessage: error instanceof Error ? error.message : 'Erro ao carregar documentos para healthcheck'
    }
  }

  const missingDocuments = documents.filter((document) => {
    const resolved = resolveSafeDocumentPath(document.path)
    return !resolved.isInsideDocumentsDir || !fs.existsSync(resolved.absolutePath)
  })

  debugLog('Healthcheck de documentos concluído', {
    eventType: missingDocuments.length ? 'DOCUMENT_ERROR' : 'DOCUMENT_HEALTH',
    totalActive: documents.length,
    found: documents.length - missingDocuments.length,
    missing: missingDocuments.length,
    missingDocuments
  })

  return {
    ok: true,
    totalActive: documents.length,
    found: documents.length - missingDocuments.length,
    missing: missingDocuments.length,
    missingDocuments
  }
}
