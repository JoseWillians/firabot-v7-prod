import assert from 'node:assert/strict'
import { formatOpenNoticesMessage, NoticesUnavailableError } from '../dist/menus/noticesMenu.js'
import { formatImportantLinksMessage, ImportantLinksUnavailableError } from '../dist/services/importantLinkService.js'
import {
  formatLibraryMessage,
  formatRuMessage,
  LibraryUnavailableError,
  RuUnavailableError
} from '../dist/services/institutionalInfoService.js'
import { processMainOption } from '../dist/flows/mainMenuFlow.js'

const noticesEmpty = await formatOpenNoticesMessage({ listNotices: async () => [] })
assert.match(noticesEmpty, /Não há editais ativos cadastrados/)
assert.doesNotMatch(noticesEmpty, /Edital Nº 143\/2026/)

const linksEmpty = await formatImportantLinksMessage({ listLinks: async () => [] })
assert.match(linksEmpty, /Não há links ativos cadastrados/)
assert.doesNotMatch(linksEmpty, /SUAP IFMA/)

const libraryDefault = await formatLibraryMessage({ listLinks: async () => [] })
assert.match(libraryDefault, /Biblioteca/)
assert.match(libraryDefault, /santaines\.ifma\.edu\.br\/biblioteca/)

const libraryDynamic = await formatLibraryMessage({
  listLinks: async () => [
    {
      title: 'Acervo Digital Biblioteca',
      url: 'https://santaines.ifma.edu.br/biblioteca/acervo',
      sector_code: 'biblioteca'
    },
    {
      title: 'Link Global Ignorado',
      url: 'https://suap.ifma.edu.br/',
      sector_code: null
    }
  ]
})
assert.match(libraryDynamic, /Acervo Digital Biblioteca/)
assert.doesNotMatch(libraryDynamic, /Link Global Ignorado/)

const ruDefault = await formatRuMessage({ listLinks: async () => [] })
assert.match(ruDefault, /RU/)
assert.match(ruDefault, /11:30 às 13:30/)

const ruDynamic = await formatRuMessage({
  listLinks: async () => [
    {
      title: 'Cardápio Semanal do RU',
      url: 'https://santaines.ifma.edu.br/ru/cardapio',
      sector_code: 'ru'
    }
  ]
})
assert.match(ruDynamic, /Cardápio Semanal do RU/)

await assert.rejects(
  formatOpenNoticesMessage({
    listNotices: async () => {
      throw new Error('db secret')
    }
  }),
  (error) => error.name === 'NoticesUnavailableError'
)
await assert.rejects(
  formatImportantLinksMessage({
    listLinks: async () => {
      throw new Error('db secret')
    }
  }),
  (error) => error.name === 'ImportantLinksUnavailableError'
)
await assert.rejects(
  formatLibraryMessage({
    listLinks: async () => {
      throw new Error('db secret')
    }
  }),
  (error) => error.name === 'LibraryUnavailableError'
)
await assert.rejects(
  formatRuMessage({
    listLinks: async () => {
      throw new Error('db secret')
    }
  }),
  (error) => error.name === 'RuUnavailableError'
)

for (const [option, UnavailableError, formatMethod] of [
  ['1', LibraryUnavailableError, 'formatLibrary'],
  ['4', ImportantLinksUnavailableError, 'formatLinks'],
  ['5', NoticesUnavailableError, 'formatNotices'],
  ['6', RuUnavailableError, 'formatRu']
]) {
  const sent = []
  const states = []
  let followUps = 0
  const unavailable = new UnavailableError()
  await processMainOption(
    {
      async sendMessage(_jid, content) {
        sent.push(content.text)
      }
    },
    `user-${option}`,
    'Teste',
    option,
    'main',
    {
      [formatMethod]: async () => {
        throw unavailable
      },
      async sendFollowUp() {
        followUps++
      },
      async setState(_jid, state) {
        states.push(state)
        return state
      },
      async writeUserLog() {},
      writeBotLog() {},
      async openSupport() {}
    }
  )
  assert.match(sent[0], /503/)
  assert.deepEqual(states, [])
  assert.equal(followUps, 0)
}

console.log('PASS links, biblioteca, RU e editais distinguem vazio, falha e fallback de teste')
