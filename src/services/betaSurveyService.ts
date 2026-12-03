import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { UserState } from '../menus/types.js'

export type SurveyTrigger = 'encerrar' | 'command' | 'inactivity_3m'
export type SurveyStep = 1 | 2 | 3 | 4 | 5
export type SurveyState = 'avaliacao_1' | 'avaliacao_2' | 'avaliacao_3' | 'avaliacao_4' | 'avaliacao_5'

export interface SurveyChoiceAnswer {
  code: '1' | '2' | '3'
  label: string
}

export interface BetaSurveyAnswers {
  facilidadeNavegacao?: SurveyChoiceAnswer
  clarezaMensagens?: SurveyChoiceAnswer
  velocidadeEntrega?: SurveyChoiceAnswer
  utilidadeDiaADia?: SurveyChoiceAnswer
}

export interface BetaSurveyRecord {
  id: string
  completedAt: string
  trigger: SurveyTrigger
  answers: BetaSurveyAnswers
  sugestao: string | null
}

interface BetaSurveyDraft {
  trigger: SurveyTrigger
  answers: BetaSurveyAnswers
  startedAt: number
}

interface SurveyQuestionDefinition {
  step: SurveyStep
  key: keyof BetaSurveyAnswers | 'sugestao'
  state: SurveyState
  text: string
  options?: Record<'1' | '2' | '3', string>
}

export const BETA_SURVEY_QUESTIONS: SurveyQuestionDefinition[] = [
  {
    step: 1,
    key: 'facilidadeNavegacao',
    state: 'avaliacao_1',
    text:
      '📊 *Avaliação rápida (1/5)*\n' +
      'Foi fácil navegar pelos menus e encontrar a informação ou documento que você queria?\n\n' +
      '1 - Muito fácil\n' +
      '2 - Razoável\n' +
      '3 - Difícil',
    options: {
      '1': 'Muito fácil',
      '2': 'Razoável',
      '3': 'Difícil'
    }
  },
  {
    step: 2,
    key: 'clarezaMensagens',
    state: 'avaliacao_2',
    text:
      '💬 *Avaliação rápida (2/5)*\n' +
      'As mensagens, opções numeradas e instruções (0 - Voltar, encerrar) ficaram claras?\n\n' +
      '1 - Sim, bem claras\n' +
      '2 - Mais ou menos\n' +
      '3 - Confusas',
    options: {
      '1': 'Sim, bem claras',
      '2': 'Mais ou menos',
      '3': 'Confusas'
    }
  },
  {
    step: 3,
    key: 'velocidadeEntrega',
    state: 'avaliacao_3',
    text:
      '⚡ *Avaliação rápida (3/5)*\n' +
      'O bot respondeu rápido e entregou os PDFs/links corretamente?\n\n' +
      '1 - Sim, funcionou perfeitamente\n' +
      '2 - Demorou um pouco, mas funcionou\n' +
      '3 - Falhou ou não recebi o arquivo',
    options: {
      '1': 'Sim, funcionou perfeitamente',
      '2': 'Demorou um pouco, mas funcionou',
      '3': 'Falhou ou não recebi o arquivo'
    }
  },
  {
    step: 4,
    key: 'utilidadeDiaADia',
    state: 'avaliacao_4',
    text:
      '🎓 *Avaliação rápida (4/5)*\n' +
      'Você usaria o FiraBot no dia a dia para tirar dúvidas ou pegar documentos do IFMA?\n\n' +
      '1 - Com certeza\n' +
      '2 - Talvez\n' +
      '3 - Não usaria',
    options: {
      '1': 'Com certeza',
      '2': 'Talvez',
      '3': 'Não usaria'
    }
  },
  {
    step: 5,
    key: 'sugestao',
    state: 'avaliacao_5',
    text:
      '✍️ *Avaliação rápida (5/5)*\n' +
      'Sentiu falta de algum documento, curso ou informação, ou encontrou algum erro?\n\n' +
      '_(Envie sua sugestão em uma mensagem ou digite *pular* para finalizar.)_'
  }
]

const surveyDrafts = new Map<string, BetaSurveyDraft>()
const pendingSurveyTimers = new Map<string, NodeJS.Timeout>()
const activeSurveyTasks = new Set<Promise<void>>()
const pendingFileWrites = new Map<string, Promise<void>>()
let surveysStopped = false

export function isSurveyState(state: UserState): state is SurveyState {
  return state.startsWith('avaliacao_')
}

export function getSurveyStepFromState(state: UserState): SurveyStep | null {
  switch (state) {
    case 'avaliacao_1':
      return 1
    case 'avaliacao_2':
      return 2
    case 'avaliacao_3':
      return 3
    case 'avaliacao_4':
      return 4
    case 'avaliacao_5':
      return 5
    default:
      return null
  }
}

export function getSurveyStateForStep(step: SurveyStep): SurveyState {
  return `avaliacao_${step}` as SurveyState
}

export function formatSurveyQuestion(step: SurveyStep): string {
  return BETA_SURVEY_QUESTIONS[step - 1].text
}

export function parseSurveyChoice(step: 1 | 2 | 3 | 4, input: string): SurveyChoiceAnswer | null {
  const normalized = input.trim()
  if (normalized !== '1' && normalized !== '2' && normalized !== '3') return null
  const question = BETA_SURVEY_QUESTIONS[step - 1]
  const label = question.options?.[normalized]
  if (!label) return null
  return { code: normalized, label }
}

export function beginSurveyDraft(jid: string, trigger: SurveyTrigger): BetaSurveyDraft {
  const draft: BetaSurveyDraft = {
    trigger,
    answers: {},
    startedAt: Date.now()
  }
  surveyDrafts.set(jid, draft)
  return draft
}

export function getSurveyDraft(jid: string): BetaSurveyDraft | undefined {
  return surveyDrafts.get(jid)
}

export function clearSurveyDraft(jid: string): void {
  surveyDrafts.delete(jid)
}

export async function saveBetaSurveyResponse(
  filePath: string,
  input: {
    trigger: SurveyTrigger
    answers: BetaSurveyAnswers
    sugestao: string | null
    completedAt?: string
  }
): Promise<BetaSurveyRecord> {
  const record: BetaSurveyRecord = {
    id: randomUUID(),
    completedAt: input.completedAt ?? new Date().toISOString(),
    trigger: input.trigger,
    answers: { ...input.answers },
    sugestao: input.sugestao
  }

  const previous = pendingFileWrites.get(filePath) ?? Promise.resolve()
  const writeTask = previous
    .catch(() => {})
    .then(async () => {
      await mkdir(dirname(filePath), { recursive: true })
      let existing: BetaSurveyRecord[] = []
      try {
        const raw = await readFile(filePath, 'utf8')
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) existing = parsed as BetaSurveyRecord[]
      } catch {
        // Arquivo ainda não existe ou está vazio; inicia nova lista.
      }
      existing.push(record)
      await writeFile(filePath, `${JSON.stringify(existing, null, 2)}\n`, 'utf8')
    })

  pendingFileWrites.set(filePath, writeTask)
  try {
    await writeTask
  } finally {
    if (pendingFileWrites.get(filePath) === writeTask) {
      pendingFileWrites.delete(filePath)
    }
  }

  return record
}

export function cancelSurveyInactivityTimer(jid: string): boolean {
  const timer = pendingSurveyTimers.get(jid)
  if (!timer) return false
  clearTimeout(timer)
  pendingSurveyTimers.delete(jid)
  return true
}

export function scheduleSurveyInactivityTimer(jid: string, delayMs: number, onTimeout: () => Promise<void>): void {
  if (surveysStopped || delayMs <= 0) return
  cancelSurveyInactivityTimer(jid)

  const timer = setTimeout(() => {
    pendingSurveyTimers.delete(jid)
    if (surveysStopped) return
    const task = Promise.resolve()
      .then(onTimeout)
      .catch(() => {})
    activeSurveyTasks.add(task)
    void task.finally(() => activeSurveyTasks.delete(task))
  }, delayMs)
  timer.unref?.()

  pendingSurveyTimers.set(jid, timer)
}

export async function stopPendingSurveyTimers(): Promise<void> {
  surveysStopped = true
  for (const jid of pendingSurveyTimers.keys()) {
    cancelSurveyInactivityTimer(jid)
  }
  await Promise.allSettled([...activeSurveyTasks])
}

export function resetSurveyStateForTests(): void {
  surveysStopped = false
  for (const jid of pendingSurveyTimers.keys()) {
    cancelSurveyInactivityTimer(jid)
  }
  surveyDrafts.clear()
}
