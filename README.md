# 🤖 FIRABOT V7 — Chatbot de Atendimento Acadêmico via WhatsApp

<div align="center">

![Versão](https://img.shields.io/badge/vers%C3%A3o-7.0.0-green?style=for-the-badge)
![Node.js](https://img.shields.io/badge/Node.js-22_LTS-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Baileys](https://img.shields.io/badge/Baileys-WhatsApp_Socket-25D366?style=for-the-badge&logo=whatsapp&logoColor=white)
![MySQL](https://img.shields.io/badge/MySQL-8.0_utf8mb4-4479A1?style=for-the-badge&logo=mysql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white)

<p align="center">
  <b>Assistente virtual automatizado e resiliente para a comunidade discente e servidores do IFMA Campus Santa Inês.</b><br/>
  Conexão nativa com a API do WhatsApp via Baileys, menus numéricos com máquina de estados e distribuição segura de PDFs acadêmicos.
</p>

</div>

---

## 🏛️ Visão Geral

O **FiraBot v7** é a solução oficial de autoatendimento via WhatsApp desenvolvida para o **Instituto Federal do Maranhão (IFMA) - Campus Santa Inês**. Construído em TypeScript moderno e executado sobre o Node.js 22 LTS, o bot foi projetado para suportar alto volume de mensagens com máxima tolerância a falhas, dispensando soluções proprietárias pagas e garantindo total soberania de dados para a instituição.

O sistema opera com uma **máquina de estados finitos** baseada em menus numéricos (Biblioteca, Documentos DRCA/CAE, Matrizes Curriculares PPC, Editais e Abertura de Suporte), integrando-se a um banco de dados **MySQL 8 (utf8mb4)** para controle de navegação, desduplicação de eventos, sincronização automática de editais do portal institucional e preservação de logs mascarados para auditoria.

---

## ✨ Principais Funcionalidades

### 🎓 Atendimento Acadêmico & Menus Guiados
- **Menu Principal Unificado:** Acesso rápido às áreas essenciais:
  - `1 - Biblioteca`: Horários, normas e links de consulta ao acervo.
  - `2 - Documentos`: Formulários e requerimentos do DRCA e da Coordenadoria de Assuntos Estudantis (CAE).
  - `3 - PPC do Curso`: Projetos Pedagógicos dos cursos superiores e técnicos em subpastas organizadas.
  - `4 - Links Importantes`: Atalhos diretos para Login SUAP, Portal do Aluno e sistemas acadêmicos.
  - `5 - Editais Abertos`: Sincronização periódica dos últimos 10 editais atualizados no portal do campus.
  - `6 - Restaurante Universitário (RU)`: Orientações de acesso e cardápios.
  - `7 - Suporte & Atendimento Humano`: Triagem estruturada com captura de matrícula e descrição de solicitação.
- **Continuidade Contextual:** Navegação com preservação de histórico, opções claras de retorno (`0 - Voltar`) e cancelamento (`encerrar`).
- **Validade Temporal:** Estados de navegação expiram com segurança após inatividade (`USER_STATE_TTL_MINUTES`), evitando respostas fora de contexto.

### 📑 Distribuição Inteligente de Documentos em PDF
- **Resolução Dinâmica de Arquivos:** Mapeamento em banco relacional (`docs`) associando nomes apresentáveis em português à estrutura física de PDFs no servidor.
- **Sanitização de Nomes:** Nomes de arquivos físicos no disco são normalizados sem acentos para evitar falhas de codificação entre Windows, Docker e WhatsApp, enquanto o texto exibido ao aluno mantém formatação impecável.
- **Limites de Tamanho e Segurança:** Validação de paths contra *Path Traversal* e barreira estrita de tamanho (`DOCUMENT_MAX_SIZE_MB`).

### 🛡️ Resiliência & Tolerância a Falhas
- **Anti-Spam & Desduplicação de Mensagens:** Janela configurável (`SPAM_WINDOW_MS`) e cache de retenção de identificadores (`MESSAGE_DEDUP_TTL_MS`) que ignoram reentregas repetidas do Baileys.
- **Filtro de Backlog Antigo:** Ignora mensagens recebidas enquanto o bot esteve desligado (`IGNORE_OLD_MESSAGES` e `MESSAGE_START_GRACE_SECONDS`).
- **Reconexão Inteligente por Geração:** Recuperação progressiva de socket em quedas de rede com backoff exponencial seguro.
- **Encerramento Gracioso (Graceful Shutdown):** Em sinais `SIGINT` ou `SIGTERM`, o bot interrompe novas entradas, drena a fila de envios pendentes e fecha ordenadamente o pool MySQL em até 15 segundos.
- **Resiliência a Quedas do Banco (503):** Se o banco oscilar, o bot orienta amigavelmente o aluno com código de serviço temporariamente indisponível, sem enviar documentos errados ou travar o processo.

### 🔒 Segurança de Dados & Governança
- **Mascaramento Rigoroso de Logs:** O log técnico do console mascara números de telefone e expurga campos sensíveis como tokens, senhas, payloads completos de mensagem e QR Codes.
- **Separação de Privilégios no Banco:** O usuário de execução do bot (`firabot_app`) possui privilégios estritos apenas de `SELECT`, `INSERT`, `UPDATE` e `DELETE`. A criação ou alteração de tabelas é delegada exclusivamente ao usuário migrador (`firabot_migrator`).
- **Códigos Operacionais Semânticos:** Eventos são registrados com códigos inspirados no protocolo HTTP (`200` sucesso, `204` ignorado, `403` negado, `413` arquivo grande, `429` rate limit, `503` banco fora).

---

## 🏗️ Arquitetura & Estrutura de Pastas

```bash
firabot-v7/
├── auth/                         # Sessão persistente do Baileys (Credenciais locais)
├── database/                     # Governança de banco de dados
│   ├── migrations/               # Migrações versionadas numeradas (001 a 006)
│   ├── backups/                  # Diretório local para dumps gerados
│   └── schema.sql                # Esquema relacional inicial
├── documentos/                   # Repositório físico de arquivos PDF
│   ├── cae/                      # Formulários da Assistência Estudantil
│   ├── drca/                     # Requerimentos acadêmicos e diplomas
│   └── ppc/                      # Matrizes curriculares por curso
├── src/                          # Código-fonte oficial em TypeScript
│   ├── commands/                 # Comandos com prefixo (!ping, !status, !help)
│   ├── functions/                # Adaptadores de banco de dados e utilitários
│   ├── menus/                    # Definições declarativas dos fluxos de menu
│   ├── middlewares/              # Orquestrador de mensagens e desduplicação
│   ├── services/                 # Regras de negócio, catálogo de PDFs e logs
│   ├── connection.ts             # Gerenciamento de socket WhatsApp via Baileys
│   └── index.ts                  # Ponto de entrada e tratamento de encerramento
├── tests/                        # Suíte de testes com node:assert e mocks
├── .env.example                  # Modelo oficial de variáveis de ambiente
├── docker-compose.yml            # Orquestração do MySQL local e provisionador
├── Dockerfile                    # Contêiner de produção Node.js Alpine
├── package.json                  # Scripts de execução, testes e cobertura
└── tsconfig.json                 # Configurações do TypeScript 5.6
```

---

## 🚀 Como Executar o Projeto

### 1. Pré-requisitos
- [Node.js](https://nodejs.org/) (versão 22.13 LTS recomendada)
- [Docker Desktop](https://www.docker.com/) para executar a instância MySQL local
- Smartphone com WhatsApp para leitura do QR Code inicial

---

### 2. Configurando o Banco de Dados MySQL via Docker

1. Crie o arquivo `.env` a partir do modelo:
   ```powershell
   Copy-Item .env.example .env
   ```

2. Configure senhas seguras no `.env` para `FIRABOT_APP_DB_PASSWORD`, `FIRABOT_MIGRATION_DB_PASSWORD` e `MYSQL_ROOT_PASSWORD`.

3. Inicialize o contêiner MySQL e execute o provisionador de permissões:
   ```bash
   docker compose up -d mysql
   docker compose run --rm db-provision
   ```

---

### 3. Migrações e Integridade do Banco

Para aplicar as migrações estruturadas no banco de dados local com backup automático prévio:

```bash
# Gera backup do banco local
npm run db:backup

# Executa as migrações pendentes em database/migrations/
npm run db:migrate
```

---

### 4. Executando o Chatbot

Instale as dependências e inicie o bot em modo desenvolvimento:

```bash
npm install
npm run dev
```

Ao iniciar pela primeira vez, um **QR Code** será impresso no terminal. Abra o WhatsApp no smartphone, acesse **Aparelhos Conectados > Conectar um Aparelho** e faça a leitura para estabelecer a sessão.

---

### 5. Validação, Testes e Cobertura de Código

```bash
# Executa compilação TypeScript e suíte completa de testes
npm test

# Executa os testes sem recompilar (rápido)
npm run test:no-build

# Gera relatório de cobertura de testes com medição V8
npm run test:coverage

# Validação estrita de CI (Lint + Typecheck + Testes)
npm run ci:local
```

---

## 🛠️ Comandos Administrativos no WhatsApp

Os comandos a seguir são aceitos pelo bot apenas quando enviados por números autorizados cadastrados na variável `ADMIN_NUMBERS` do `.env`:

| Comando | Descrição |
|---|---|
| `!ping` | Retorna `pong` e o tempo de resposta do processo |
| `!status` | Diagnóstico completo: estado da conexão Baileys, saúde do MySQL, tempo de atividade e auditoria de PDFs presentes/ausentes no disco |
| `!help` | Lista os comandos técnicos disponíveis para o operador |
| `!ifma` | Exibe resumo informativo institucional do campus |
| `!encerrar` | Encerra o fluxo e reinicia o estado da conversa |

---

## 🛠️ Stack Tecnológica

| Camada | Tecnologia |
|---|---|
| **Runtime & Ambiente** | Node.js 22 LTS (Engine oficial) |
| **Linguagem Principal** | TypeScript 5.6 com checagem estrita |
| **Conexão com WhatsApp** | `@whiskeysockets/baileys` (Socket WebSocket nativo) |
| **Banco de Dados** | MySQL 8.0 com codificação `utf8mb4` e collation `utf8mb4_unicode_ci` |
| **Driver de Banco** | `mysql2/promise` com Connection Pooling resiliente |
| **Containerização** | Docker & Docker Compose com serviço `db-provision` |
| **Testes Automatizados** | Runner nativo `node:test` e asserções estritas com `node:assert` |
| **Cobertura de Código** | V8 / c8 integrado via `npm run test:coverage` |

---

## 📄 Licença

Este projeto é desenvolvido para fins institucionais e acadêmicos por [Jose Willians](https://github.com/JoseWillians) para o Instituto Federal do Maranhão (IFMA).  
Todos os direitos reservados.
