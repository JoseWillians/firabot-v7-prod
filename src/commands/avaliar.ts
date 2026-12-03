import { Command } from '../interfaces/Command.js'
import { startBetaSurvey } from '../flows/betaSurveyFlow.js'

const avaliarCommand: Command = {
  name: 'avaliar',
  description: 'Inicia a avaliação rápida do atendimento e encerra a conversa',
  execute: async (sock, msg) => {
    const userJid = msg.key?.remoteJid
    if (!userJid) return
    const userName = msg.pushName || 'Aluno(a)'
    await startBetaSurvey(sock, userJid, userName, 'main', 'command')
  }
}

export default avaliarCommand
