---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-19T17:36:28-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-21T20:34:38-03:00"
  docs/decisions/technical-decisions-phase-02-auth.md: "2026-12-19T17:36:42-03:00"
---

# phase-03-videos — Context

> Primeira versão gerada pelo `plan-context` em 19/12/2026 (Codex, fluxo manual de `AGENTS.md`). Reformatada em 21/12/2026 no formato de `phase-02-auth/context.md` e atualizada com a revisão de TD-02 (renovação das URLs de parte); o conteúdo de escopo e decisões é o mesmo do documento de decisões.

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities** (de [`docs/project-plan.md`](../../project-plan.md), Fase 03)

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** telas de vídeo no Next.js, edição/exclusão de vídeos e gestão do canal (Fase 04), página de visualização (Fase 05), transcodificação/HLS, catálogo e busca.

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando e URLs únicas geradas.

**Affected subprojects:** `nestjs-project/` (módulo `videos`, `compose.yaml` com `minio`, `redis` e `worker`).

**Deferred subprojects:** `next-frontend/` — o enunciado da Fase 03 declara a interface de vídeo fora do escopo.

**Sequencing notes:** depende da Fase 02 (usuário confirmado, JWT global, canal 1:1 por usuário).

**Neighbors (for boundary detection only):** Fase 02 (prior), Fase 04 — Gerenciamento de Vídeos e Canal (next).

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | technical-decisions-phase-03-videos.md | Backend | Fila de processamento | decided | A (BullMQ + Redis, outbox na linha PROCESSING) | bullmq@5.81.5 |
| phase-03-videos/TD-02 | technical-decisions-phase-03-videos.md | Backend | Armazenamento e upload direto | decided | A (multipart pré-assinado; revisão 21/12: reassinatura das partes pendentes) | @aws-sdk/client-s3@3.1194.0, @aws-sdk/s3-request-presigner@3.1194.0 |
| phase-03-videos/TD-03 | technical-decisions-phase-03-videos.md | Backend | Execução do worker | decided | A (container dedicado com ffprobe/ffmpeg) | ffmpeg (Debian bookworm, via apt) |
| phase-03-videos/TD-04 | technical-decisions-phase-03-videos.md | Backend | Identidade, reprodução e download | decided | A (UUID estável + proxy Range na API) | — |
| phase-03-videos/TD-05 | technical-decisions-phase-03-videos.md | Backend | Estados e falhas | decided | A (estado persistido DRAFT → PROCESSING → READY/ERROR) | — |

_Source files:_

- `docs/decisions/technical-decisions-phase-03-videos.md`

## Capability Coverage

| Capability | Covered by |
|------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-02 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-02, phase-03-videos/TD-05 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-03, phase-03-videos/TD-05 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-03 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-04 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-04 |
| Download do vídeo pelo usuário | phase-03-videos/TD-04 |

## Decisions Detail

### phase-03-videos/TD-01

A API não publica no Redis. Ao concluir o upload grava `status = PROCESSING` (atualização condicional) e essa linha é o registro durável do trabalho pendente (outbox). O worker varre as linhas PROCESSING e publica o job `process` com `jobId = videoId`, de modo que varreduras repetidas são deduplicadas pelo BullMQ. Três tentativas com backoff exponencial para falhas de infraestrutura.

### phase-03-videos/TD-02

`POST /videos` cria o rascunho, abre um multipart no MinIO e devolve uma URL pré-assinada por parte de 64 MiB (última parte com o restante). O arquivo nunca passa pela API. Limite de 10.000.000.000 bytes. Antes de concluir, o servidor confere números, ETags e tamanhos das partes e, depois, o tamanho do objeto. Chave `{channelId}/{videoId}/original`. **Revisão 21/12/2026:** as URLs valem `S3_PART_URL_EXPIRES_SECONDS` (padrão 3600 s); `POST /videos/{id}/parts` reassina apenas as partes pendentes, só para o dono e só em DRAFT.

### phase-03-videos/TD-03

Container `worker` separado da API, mesma imagem (`Dockerfile.dev` instala `ffmpeg`). Baixa o original para um diretório temporário, extrai duração/metadados com ffprobe (JSON) e um JPEG de 480 px com ffmpeg, com whitelist de protocolo/formato, timeout e `SIGKILL`. Concorrência 1 por worker. A thumbnail usa chave estável (`{objectKey}.jpg`), o que torna a reexecução idempotente.

### phase-03-videos/TD-04

O UUID do vídeo é a chave primária e o identificador público. `GET /videos/{id}/stream` resolve o vídeo READY e repassa o `Range` ao S3: 200 sem Range, 206 com `Content-Range`, 416 para intervalo impossível. `download` usa `Content-Disposition: attachment`. A chave interna do storage não é exposta.

### phase-03-videos/TD-05

Estados persistidos `DRAFT → PROCESSING → READY | ERROR`. `ERROR` guarda o código (`UPLOAD_EXPIRED`, `INVALID_VIDEO`, `PROCESSING_FAILED`). Concluir é idempotente (a conclusão que chegou ao S3 mas não ao banco é reconciliada por `HeadObject`). Rascunhos com mais de 24 h são expirados e o multipart é abortado. Um evento repetido não altera READY.

## Inherited Decisions Detail

- phase-02-auth/TD-02 e TD-09: guard JWT global (`APP_GUARD`), opt-out por `@Public()`; o titular é `JwtPayload.sub`.
- phase-02-auth/TD-06 e TD-07: `ValidationPipe` global com class-validator e `DomainExceptionFilter` com envelope `{ statusCode, error, message }`.
- phase-02-auth/TD-08: `ThrottlerGuard` global (10 req/min por rota e IP), sobrescrito por `@Throttle` onde necessário.
- phase-02-auth/TD-10: cada usuário tem exatamente um canal (`channels.user_id` único) — o vídeo pertence ao canal do titular do JWT.

## Inherited Conventions

- Config com `registerAs` por domínio em `src/config/` e validação Joi em `env.validation.ts` _(from phase 01)_ — a Fase 03 acrescenta `storage.config.ts` e `queue.config.ts`.
- `TypeOrmModule.forRootAsync` com `autoLoadEntities: true` e `synchronize: false`; migrations versionadas geradas pela CLI _(from phase 01, rule `typeorm-migrations.md`)_.
- Comunicação entre containers pelo nome do serviço do Compose (`db`, `minio`, `redis`), nunca `localhost` _(CLAUDE.md)_. O endereço público do MinIO (`S3_PUBLIC_ENDPOINT`) só é usado para assinar URLs do cliente externo.
- Controllers finos documentados com `@nestjs/swagger`; regras de negócio nos services; exceções de domínio _(rules `nestjs-controllers.md`, `nestjs-layer-separation.md`, `nestjs-services.md`)_.

## Inherited Deferred Capabilities

_No inherited deferred capabilities._

## Non-UI / Deferred Capabilities

| Capability | Status | Rationale | TD refs |
|------------|--------|-----------|---------|
| Telas de upload e reprodução no Next.js | deferred | O enunciado da Fase 03 declara a interface de vídeo fora do escopo. | — |

## Testing Requirements

Conforme `testing-guide-nestjs-project`: unitários para regras puras (limites de tamanho e de partes, parser de `Range`, filtro de exceções); integração com PostgreSQL, MinIO, Redis e FFmpeg reais do Compose (multipart, reassinatura, conclusão concorrente, processamento válido/inválido, retentativas, expiração de rascunhos); e2e via Supertest para autorização, códigos HTTP e cabeçalhos de Range. Testes em série (`--runInBand`) no banco `streamtube_test`, bucket `streamtube-test` e fila `videos-test`. DoD: suíte completa, `npx tsc --noEmit` e `npm run lint`.
