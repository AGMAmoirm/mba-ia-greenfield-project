# StreamTube — Plataforma de Compartilhamento de Vídeos

Projeto da disciplina **Desenvolvimento de Aplicações de IA** do MBA de Engenharia de Software com IA da [Full Cycle](https://fullcycle.com.br).

Este é um projeto greenfield desenvolvido para demonstrar como construir uma aplicação do zero utilizando IA de forma adequada no processo de desenvolvimento.

## Professor

<a href="https://github.com/argentinaluiz">
    <img src="https://avatars.githubusercontent.com/u/4926329?v=4?s=100" width="100px;" alt=""/>
    <br />
    <sub>
        <b>Luiz Carlos</b>
    </sub>
</a>

---

## Quadro Branco

- [Quadro Branco](./whiteboard.png)

---

## 🎨 Design System (Figma)

- [FC Tube.fig](./FC%20Tube.fig) — arquivo-fonte do **design system** do projeto no Figma.
- [FC Tube sem padrão.fig](./FC%20Tube%20sem%20padrao.fig) — arquivo-fonte puro, sem tokens, cores, tipografia e espaçamento.

Contém os fundamentos visuais do StreamTube — tokens (cores, tipografia, espaçamento, raios), componentes e as telas da plataforma. É a referência de design para a implementação do frontend: os componentes em `next-frontend/components/ui` (shadcn) e os tokens em `next-frontend/app/globals.css` derivam deste arquivo. Abra-o no Figma (`Arquivo → Importar`) para consultar especificações e estados visuais.

---

## 📋 Pré-requisitos

- Docker e Docker Compose
- Node.js v25+ (para rodar os testes E2E do Playwright no host)
- npm

## 🏗️ Arquitetura

O projeto é um monorepo baseado em containers Docker. Cada subprojeto sobe sua própria stack via `docker compose`.

- **Frontend** (Next.js 16, App Router + React Server Components) — interface da plataforma. Segue o **modelo BFF**: o navegador nunca chama a API NestJS diretamente; todo tráfego passa por Route Handlers same-origin em `app/api/**`, que fazem proxy server-side para a API.
- **API** (NestJS 11) — regras de negócio, autenticação (JWT + refresh token rotation), envio de e-mails e acesso ao banco.
- **Database** (PostgreSQL 17) — usuários, canais e tokens de autenticação.
- **Email Service** (Mailpit) — captura os e-mails transacionais (confirmação de conta e recuperação de senha) em uma UI local.
- **Video Worker** (FFmpeg) — container `worker` que consome a fila, extrai duração/metadados com ffprobe e gera a thumbnail com ffmpeg *(Fase 03)*.
- **Object Storage** (S3/MinIO) — arquivos de vídeo e thumbnails; o cliente envia as partes direto ao MinIO por URLs pré-assinadas *(Fase 03)*.
- **Message Queue** (BullMQ sobre Redis) — fila de processamento de vídeos *(Fase 03)*.

O diagrama de arquitetura completo (C4) está em `docs/diagrams/software-arch.mermaid`.

## 🚀 Como rodar

Os dois subprojetos têm stacks Docker **separadas**. Suba primeiro o backend, rode as migrations e depois o frontend.

### 1. Backend (NestJS + PostgreSQL + Mailpit + MinIO + Redis + worker)

> **Fase 03:** o `compose.yaml` deste fork constrói a imagem (instala as dependências e compila), aplica as migrations nos bancos `streamtube_test` e `streamtube` e sobe a API compilada e o worker. Os passos manuais da Fase 02 (`npm install`, `migration:run`, `start:dev`) não são mais necessários para rodar o projeto.

```bash
cd nestjs-project

# Sobe API, worker, PostgreSQL, Redis, MinIO e Mailpit (com build e espera pelos healthchecks)
docker compose up -d --build --wait
docker compose ps
```

Serviços disponíveis (portas publicadas só em 127.0.0.1):

| Serviço | URL / Porta |
|---------|-------------|
| API NestJS | http://127.0.0.1:8404 (`API_PORT`) |
| PostgreSQL | só na rede do Compose (`db:5432`, db/user/senha: `streamtube`) |
| Mailpit (UI de e-mails) | http://127.0.0.1:8405 (`MAIL_PORT_HTTP`) |
| MinIO (S3) | http://127.0.0.1:9404 (`STORAGE_PORT`) — endereço usado nas URLs pré-assinadas |
| Redis | só na rede do Compose (`redis:6379`) |
| Swagger (opcional) | http://127.0.0.1:8404/api/docs — habilite com `SWAGGER_ENABLED=true` |

Ao alterar `STORAGE_PORT`, ajuste `S3_PUBLIC_ENDPOINT` para o endereço exato que o cliente usará (o host faz parte da assinatura). O Docker escolhe a sub-rede; se precisar fixá-la (VPN, faixa ocupada), use o override opcional: `STREAMTUBE_SUBNET=10.204.4.0/24 docker compose -f compose.yaml -f compose.subnet.yaml up -d --build --wait`.

### 2. Frontend (Next.js)

```bash
cd next-frontend

# Garanta que o .env.local existe (veja .env.example)
# API_URL aponta para o backend; SESSION_PASSWORD protege a sessão (iron-session)

docker compose up -d
docker compose exec next-frontend npm install        # apenas na primeira vez
docker compose exec -d next-frontend npm run dev
```

A aplicação ficará disponível em **http://localhost:3001**.

> As stacks são separadas, então o frontend acessa o backend via `host.docker.internal:3000` (configurado em `next-frontend/.env.local` e no `extra_hosts` do compose). Neste fork a API é publicada em `127.0.0.1:8404`; ajuste `API_URL` do frontend se for usá-lo. O frontend não tem telas de vídeo na Fase 03.

## 🧪 Testes

### Backend (Jest)

```bash
cd nestjs-project
docker compose exec -T nestjs-api npm test -- --runInBand              # unitários + integração
docker compose exec -T nestjs-api npm run test:e2e -- --runInBand      # end-to-end (HTTP via supertest)
docker compose exec -T nestjs-api npx tsc --noEmit
docker compose exec -T nestjs-api npm run lint -- --max-warnings=0
docker compose exec nestjs-api npm run test:cov       # cobertura
```

Sufixos: `*.spec.ts` (unitário), `*.integration-spec.ts` (integração com banco real), `*.e2e-spec.ts` (end-to-end). Testes de integração/e2e rodam com `--runInBand`.

### Frontend (Vitest + Playwright)

```bash
cd next-frontend
docker compose exec next-frontend npm test            # unitários + integração (Vitest + MSW)
npx playwright test                                   # end-to-end (no host, com dev server em MSW_ENABLED=true)
```

Sufixos: `*.test.ts(x)` (unitário), `*.integration.test.ts(x)` (Route Handlers com MSW), `*.e2e-spec.ts` (Playwright). MSW intercepta as chamadas à API NestJS — os testes nunca batem no backend real.

## ✅ Funcionalidades implementadas

**Fase 01 — Configuração base** e **Fase 02 — Autenticação** estão concluídas (backend + frontend). **Fase 03 — Upload e Processamento de Vídeos** está concluída no backend (ver seção abaixo).

### Autenticação (Fase 02)

Fluxo completo de **cadastro → confirmação por e-mail → login → recuperação de senha**, com canal criado automaticamente para cada usuário (a partir do prefixo do e-mail).

Endpoints da API (`nestjs-project`):

| Método & Rota | Descrição |
|---------------|-----------|
| `POST /auth/register` | Cadastro de usuário (cria usuário + canal) |
| `GET /auth/confirm-email?token=` | Confirmação de conta via link do e-mail |
| `POST /auth/resend-confirmation` | Reenvio do e-mail de confirmação |
| `POST /auth/login` | Login (retorna access + refresh token) |
| `POST /auth/refresh` | Rotação de refresh token (com family + grace period) |
| `POST /auth/logout` | Revoga os refresh tokens da sessão |
| `POST /auth/forgot-password` | Solicita e-mail de recuperação de senha |
| `POST /auth/reset-password` | Redefine a senha via token |
| `GET /auth/me` | Dados do usuário autenticado (protegido por JWT) |

Telas e Route Handlers BFF (`next-frontend`):

- `/(auth)/signup`, `/(auth)/login`, `/(auth)/forgot-password` — formulários com React Hook Form + Zod e validação inline.
- `app/api/auth/{signup,login,logout,forgot-password}` — proxy same-origin para a API.

Segurança: senhas com **Argon2**, **JWT** com `JwtAuthGuard` global (opt-out via `@Public()`), **rotação de refresh token** com detecção de reuso, **rate limiting** (`ThrottlerGuard`) nos endpoints de auth, e sessão no navegador via **iron-session** (cookies HTTP-only).

### Upload e processamento de vídeos (Fase 03)

Upload de até 10 GB sem passar pela API (multipart S3 com URLs pré-assinadas), pré-cadastro como rascunho, processamento automático no worker (duração, metadados e thumbnail), URL única por UUID, streaming com `Range` (206/416) e download. O vídeo pertence ao canal do titular do JWT.

| Método & Rota | Auth | Descrição |
|---------------|------|-----------|
| `POST /videos` | JWT | `{"title","size"}` → 201 com `id`, `DRAFT`, `partSize` (64 MiB), `expiresIn` e uma URL pré-assinada por parte |
| `PUT` em cada URL | — | Envia a parte direto ao MinIO (a última parte leva o restante) |
| `POST /videos/{id}/parts` | JWT (dono) | Reassina **só as partes pendentes** de um `DRAFT` quando as URLs vencem; 409 `VIDEO_NOT_DRAFT` fora de DRAFT |
| `POST /videos/{id}/complete` | JWT (dono) | Confere partes, ETags e tamanho, conclui o upload e passa a `PROCESSING`; repetir é seguro |
| `GET /videos/{id}` | JWT (dono) | `DRAFT`, `PROCESSING`, `READY` (com links) ou `ERROR` (`UPLOAD_EXPIRED`, `INVALID_VIDEO`, `PROCESSING_FAILED`) |
| `GET /videos/{id}/stream` | público | Em READY: 200 sem `Range`, 206 com um intervalo, 416 com `Content-Range: bytes */total` |
| `GET /videos/{id}/thumbnail` | público | JPEG em READY |
| `GET /videos/{id}/download` | público | Original como anexo em READY |

O contrato completo está em [`nestjs-project/openapi.json`](nestjs-project/openapi.json) e as decisões em [`technical-decisions-phase-03-videos.md`](docs/decisions/technical-decisions-phase-03-videos.md).

#### Roteiro do avaliador (Fase 03)

Na pasta `nestjs-project`, com Docker e Compose v2 (e Node 22+ no host para o script de demonstração):

```sh
docker compose up -d --build --wait
node demo.mjs            # fluxo completo: cadastro, upload em 2 partes direto ao MinIO, worker, Range, download (SHA-256)
docker compose exec -T nestjs-api npm test -- --runInBand
docker compose exec -T nestjs-api npm run test:e2e -- --runInBand
docker compose exec -T nestjs-api npx tsc --noEmit
docker compose exec -T nestjs-api npm run lint -- --max-warnings=0
```

[`demo.mjs`](nestjs-project/demo.mjs) é um **script de demonstração/ensaio** executado no host (não é um container da arquitetura). `node demo.mjs --10gb` ensaia o limite: 10.000.000.000 bytes em 150 partes geradas uma por vez (reserve ao menos 30 GB livres); verifica transporte e integridade no limite com um clipe curto. O Jest usa o banco `streamtube_test`, o bucket `streamtube-test` e a fila `videos-test`; o Mailpit é compartilhado e os testes de e-mail esvaziam a caixa de desenvolvimento. Use `docker compose logs worker` para diagnóstico e `docker compose down` (sem `-v`) para parar preservando volumes.

#### Trabalho com IA

O fluxo da Fase 03 foi conduzido pelo workflow do projeto (research → plan-context → plan-validate → plan-resolve → plan-build → implement), executado com o Codex seguindo [AGENTS.md](AGENTS.md) e os contratos originais em `.claude/`. Artefatos: [Decisões](docs/decisions/technical-decisions-phase-03-videos.md) · [Contexto](docs/phases/phase-03-videos/context.md) · [Validação](docs/phases/phase-03-videos/validation.md) · [Library refs](docs/phases/phase-03-videos/library-refs.md) · [Plano](docs/phases/phase-03-videos/phase-03-videos.md) · [Progresso](docs/phases/phase-03-videos/progress.md).

## 🛠️ Estrutura do Projeto

```
green-field-ia-project/
├── docs/
│   ├── project-plan.md                  # Planejamento geral do projeto
│   ├── phases/                          # Planos e implementação por fase
│   │   ├── phase-01-configuracao-base/
│   │   ├── phase-02-auth/               # Auth (backend)
│   │   ├── phase-02-auth-frontend/      # Auth (frontend)
│   │   └── phase-03-videos/             # Upload e processamento de vídeos (backend)
│   └── diagrams/
│       └── software-arch.mermaid        # Diagrama de arquitetura (C4)
├── nestjs-project/                      # Backend API (NestJS 11)
│   ├── src/
│   │   ├── auth/                        # Cadastro, login, JWT, refresh, reset de senha
│   │   ├── users/                       # Entidade e serviço de usuários
│   │   ├── channels/                    # Canal 1:1 por usuário (nickname do e-mail)
│   │   ├── mail/                        # Envio de e-mails (templates Handlebars)
│   │   ├── videos/                      # Upload multipart, entrega (Range) e worker BullMQ/FFmpeg
│   │   ├── common/                      # Filtros, pipes e exceptions de domínio
│   │   ├── config/                      # Configs namespaced (Joi)
│   │   └── database/                    # data-source, migrations e seeds
│   ├── test/                            # Testes e2e
│   ├── compose.yaml                     # Docker Compose (API, worker, PostgreSQL, Redis, MinIO, Mailpit)
│   ├── compose.subnet.yaml              # Override opcional para fixar a sub-rede
│   ├── demo.mjs                         # Script de demonstração da Fase 03 (host)
│   └── Dockerfile.dev
├── next-frontend/                       # Frontend (Next.js 16, App Router)
│   ├── app/                             # Rotas, layouts, páginas e Route Handlers BFF
│   ├── components/                      # Componentes de auth, UI (shadcn) e ícones
│   ├── lib/                             # env, api (openapi-fetch), auth/session
│   ├── mocks/                           # MSW (handlers + server)
│   ├── tests/                           # E2E (Playwright)
│   ├── compose.yaml                     # Docker Compose (dev server)
│   └── Dockerfile.dev
├── CLAUDE.md                            # Instruções para IA
├── FC Tube.fig                          # Design system do projeto (Figma)
├── whiteboard.png                       # Quadro branco do projeto
└── README.md
```

## 📚 Fases do Projeto

| Fase | Descrição | Status |
|------|-----------|--------|
| **01** | Configuração Base do Projeto | ✅ Concluída |
| **02** | Cadastro, Login e Gerenciamento de Conta | ✅ Concluída |
| **03** | Upload e Processamento de Vídeos | ✅ Concluída (backend) |
| **04** | Gerenciamento de Vídeos e Canal | ⏳ Planejada |
| **05** | Página de Visualização do Vídeo | ⏳ Planejada |
| **06** | Interações Sociais (Likes, Comentários, Inscrições) | ⏳ Planejada |
| **07** | Página Inicial, Busca e Finalização | ⏳ Planejada |

Detalhes completos em `docs/project-plan.md`.

## 📖 Stack Tecnológica

| Camada | Tecnologia |
|--------|------------|
| Frontend | Next.js 16, React 19, TypeScript, Tailwind CSS 4, shadcn/ui, React Hook Form + Zod, iron-session, openapi-fetch |
| Backend | NestJS 11, TypeScript, TypeORM, JWT, Argon2, Mailer (Handlebars), AWS SDK v3 (S3), BullMQ |
| Storage e fila | MinIO (S3), Redis 7 |
| Processamento de vídeo | FFmpeg / ffprobe (container `worker`) |
| Banco de Dados | PostgreSQL 17 |
| E-mail (dev) | Mailpit |
| Containerização | Docker, Docker Compose |
| Testes | Jest, Supertest (backend); Vitest, MSW, Playwright (frontend) |
| Qualidade | ESLint, Prettier |
</content>
