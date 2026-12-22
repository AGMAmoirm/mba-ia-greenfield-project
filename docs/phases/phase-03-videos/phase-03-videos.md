---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-19T17:36:28-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-21T20:34:38-03:00"
  docs/phases/phase-02-auth/phase-02-auth.md: "2026-12-19T17:36:42-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

[Contexto](context.md) · [Validação](validation.md) · [Library refs](library-refs.md) · [Progresso](progress.md) · [Decisões](../../decisions/technical-decisions-phase-03-videos.md)

## Objective

Permitir que o dono de um canal envie vídeos de até 10 GB sem que os bytes passem pela API, processe-os automaticamente em um worker separado (duração, metadados e thumbnail) e os entregue por uma URL única com streaming por `Range` e download — com o estado de cada vídeo (`DRAFT → PROCESSING → READY | ERROR`) persistido no PostgreSQL.

> **Histórico.** O plano original (19/12/2026) tinha quatro SIs em 57 linhas. Em 21/12/2026 ele foi reescrito no formato de `phase-02-auth.md`, **derivado do código existente** (SI-03.1 a SI-03.4 descrevem o que foi entregue naquela data) e acrescido dos SIs de correção SI-03.5 a SI-03.10, no mesmo padrão dos SIs SI-02.14–18 da Fase 02. Os caminhos de arquivo citados são os atuais; a renomeação dos arquivos originais está registrada em SI-03.6.

---

## Step Implementations

### SI-03.1 — Infraestrutura, dependências e persistência

**Description:** Fixar as bibliotecas de storage e fila, acrescentar MinIO, Redis e o worker ao Compose, instalar FFmpeg na imagem, isolar o ambiente de testes e criar a tabela `videos` ligada ao canal.

**Technical actions:**

- Instalar `@aws-sdk/client-s3@3.1194.0`, `@aws-sdk/s3-request-presigner@3.1194.0` e `bullmq@5.81.5` (versões exatas, ver [library-refs.md](library-refs.md))
- `nestjs-project/Dockerfile.dev` — instalar `ffmpeg` (inclui `ffprobe`), `curl` e `procps`; `npm ci` e `npm run build` na imagem
- `nestjs-project/compose.yaml` — serviços `minio` (healthcheck `/minio/health/live`, porta `127.0.0.1:9404`), `redis` (AOF, `noeviction`), `worker` (`node dist/videos/worker.js`, `init: true`, `restart: unless-stopped`); `nestjs-api` aplica as migrations em `streamtube_test` e `streamtube` antes de subir; `S3_PUBLIC_ENDPOINT` configurável
- `nestjs-project/init-test.sql` — cria o banco `streamtube_test`; `test/setup.cjs` — isola banco, bucket (`streamtube-test`), fila (`videos-test`) e endpoint de assinatura nos testes
- `src/videos/entities/video.entity.ts` — entidade `Video` (ver Data Model) com `@ManyToOne(() => Channel)` e `ON DELETE CASCADE`
- `src/database/migrations/1797700000000-CreateVideos.ts` — tabela `videos`, CHECKs de tamanho e status, índice `videos_status`; reversível
- `src/videos/videos.module.ts` — `TypeOrmModule.forFeature([Video, Channel])`, registrado em `AppModule`

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/database/migrations.integration-spec.ts` | Integration | Aplica todas as migrations e cria `videos`; reverte `videos` antes das tabelas de tokens |

**Dependencies:** Fase 02 concluída

**Acceptance criteria:**

- `docker compose up -d --build --wait` sobe `nestjs-api`, `worker`, `db`, `redis`, `minio` e `mailpit` saudáveis
- `npm run migration:run` cria `videos` com FK para `channels(id)` e `ON DELETE CASCADE`; `migration:revert` remove a tabela
- Inserir `size = 0`, `size > 10000000000` ou `status` fora do conjunto viola os CHECKs
- Os testes nunca tocam o banco, o bucket ou a fila de desenvolvimento

---

### SI-03.2 — Rascunho, upload direto e conclusão idempotente

**Description:** Criar o vídeo como `DRAFT` ao iniciar o upload, abrir o multipart e devolver URLs pré-assinadas por parte; concluir com verificação no storage e transição condicional para `PROCESSING`.

**Technical actions:**

- `src/videos/video-storage.service.ts` — `VideoStorageService`: dois `S3Client` (rede interna e endpoint público só para assinar), criação idempotente do bucket em `onModuleInit`, `createMultipartUpload`, `signUploadParts`, `listUploadedParts` (paginado), `completeMultipartUpload` (confere quantidade, números, ETags e tamanhos; trata `NoSuchUpload` como conclusão anterior e confere o tamanho com `HeadObject`), `abortMultipartUpload`, `getObject`, `putThumbnail`
- `src/videos/dto/create-video.dto.ts` — `CreateVideoDto { title, size }` (título não vazio, até 180; `size` inteiro de 1 a 10.000.000.000)
- `src/videos/videos.service.ts` — `createDraft` (canal do titular, chave `{channelId}/{videoId}/original`, compensação com abort se a gravação falhar), `completeUpload` (`UPDATE ... WHERE status = 'DRAFT'` → `PROCESSING`, `upload_id = null`), `getStatus` (dono; links só em READY), `findOwned` (mesmo 404 para inexistente e alheio)
- `src/videos/videos.controller.ts` — `POST /videos` (201), `POST /videos/:id/complete` (200), `GET /videos/:id` (throttle 120/min)

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/dto/create-video.dto.spec.ts` | Unit | Limites de `size` (1, 64 MiB, 64 MiB+1, 10 GB; rejeita 0, negativo, fração, 10 GB+1, string) e de `title`; aritmética de partes (150 partes para 10 GB) |
| `src/videos/videos.service.integration-spec.ts` | Integration | Rascunho com uma URL por parte; dono obrigatório; partes incompletas → `INVALID_PARTS`; parte com tamanho errado; conclusão perdida reconciliada; repetição segura |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- `POST /videos` com JWT retorna 201 com `id`, `status: DRAFT`, `partSize: 67108864`, `expiresIn` e `urls` ordenadas; nenhuma parte do arquivo passa pela API
- `POST /videos` com `size` acima de 10.000.000.000 retorna 400
- `POST /videos/:id/complete` antes de todas as partes retorna 400 `INVALID_PARTS`; depois, 200 com `PROCESSING`; repetir retorna o estado atual
- Usuário que não é o dono recebe 404 `VIDEO_NOT_FOUND` em consulta e conclusão

---

### SI-03.3 — Processamento assíncrono no worker

**Description:** Publicar os vídeos `PROCESSING` na fila BullMQ a partir do PostgreSQL (outbox) e consumi-los em um container separado com ffprobe/ffmpeg.

**Technical actions:**

- `src/videos/video-processor.service.ts` — `VideoProcessorService`: `start()` cria `Queue`/`Worker` (concorrência 1) só no worker; a cada 1,5 s `dispatchPending()` publica `process` com `jobId = videoId`, 3 tentativas, backoff exponencial de 1 s; `processJob()` baixa o original para diretório temporário (timeout de 30 min), chama `probeAndCaptureThumbnail`, grava `{objectKey}.jpg` e faz `UPDATE ... WHERE status = 'PROCESSING'` para READY ou ERROR; limpa o diretório em `finally`
- `src/videos/media-probe.ts` — ffprobe (JSON: duração, codec, largura, altura, formato) e ffmpeg (1 frame, 480 px), whitelist de protocolo `file` e de formatos, timeout de 120 s com `SIGKILL`; arquivo não decodificável → `InvalidMediaError` (terminal)
- `src/videos/worker.ts` — `NestFactory.createApplicationContext(AppModule)`, `start()`, encerramento em SIGTERM/SIGINT
- Expiração: `expireAbandonedDrafts()` aborta o multipart e marca `ERROR/UPLOAD_EXPIRED` em rascunhos com mais de 24 h (lotes de 20)

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/video-processor.service.integration-spec.ts` | Integration | Clipe H.264 real → READY com duração, 320×180, `video/mp4` e JPEG no MinIO; arquivo inválido → `ERROR/INVALID_VIDEO` sem retentativa |

**Dependencies:** SI-03.2

**Acceptance criteria:**

- Um vídeo válido concluído chega a READY com `duration > 0`, `metadata` e `thumbnail_key`
- Um arquivo que não é vídeo termina em `ERROR` com `INVALID_VIDEO`, sem novas tentativas
- Um job reentregue não altera um vídeo que já está READY
- A API HTTP não consome jobs (só o container `worker` chama `start()`)

---

### SI-03.4 — Streaming, download e thumbnail

**Description:** Entregar vídeos READY por UUID: thumbnail, download como anexo e streaming com HTTP Range.

**Technical actions:**

- `src/videos/byte-range.util.ts` — `parseByteRange`: um intervalo por vez (`a-b`, `a-`, `-n`); múltiplos intervalos, outras unidades e intervalos impossíveis → `null`
- `src/videos/video-delivery.service.ts` — `getThumbnail`, `getDownload` (`attachment`), `getStream` (sem Range → objeto inteiro; com Range → `GetObject` com Range e `Content-Range`); erro de storage → 503
- `src/videos/video-delivery.controller.ts` — `@Public()`, throttle 600/min; `Accept-Ranges: bytes`; 206 quando há `Content-Range`
- `nestjs-project/demo.mjs` — script de demonstração no host: cadastro, confirmação no Mailpit, upload em duas partes direto ao MinIO, espera READY, confere JPEG, 206, 416 e SHA-256 do download; `--10gb` ensaia o limite

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/byte-range.util.spec.ts` | Unit | Intervalos válidos, sufixo, fim aberto, limite ao tamanho; rejeição de `-0`, múltiplos, invertidos e unidade inválida |
| `test/videos.e2e-spec.ts` | E2E | 401 sem token, 400 acima de 10 GB, 404 para estranho e antes de READY, upload real, READY, thumbnail JPEG, 200 com `Content-Length`, 206 com `Content-Range`, 416 com `bytes */total`, download idêntico |

**Dependencies:** SI-03.3

**Acceptance criteria:**

- `GET /videos/:id/stream` sem Range retorna 200 com o arquivo inteiro; com `bytes=1-8` retorna 206, `Content-Range: bytes 1-8/{size}` e 8 bytes; com intervalo impossível retorna 416 e `Content-Range: bytes */{size}`
- `GET /videos/:id/download` retorna os bytes originais com `Content-Disposition: attachment`
- Antes de READY as três rotas públicas retornam 404

---

### SI-03.5 — Renovação das URLs de parte (correção, 21/12/2026)

**Description:** As URLs de parte venciam em 3600 s sem renovação; um upload de 10 GB abaixo de ~22 Mbit/s não terminava. Acrescentar uma rota para reassinar apenas as partes pendentes (revisão de TD-02).

**Technical actions:**

- `src/config/storage.config.ts` — `partUrlExpiresInSeconds` (`S3_PART_URL_EXPIRES_SECONDS`, padrão 3600, Joi: 60 a 604800)
- `VideoStorageService.findPendingPartNumbers` — lista as partes armazenadas e devolve as ausentes ou com tamanho diferente do esperado
- `VideosService.renewUploadParts` — dono (`findOwned`) e `DRAFT` com `upload_id`; senão 409 `VIDEO_NOT_DRAFT`
- `VideosController` — `POST /videos/:id/parts` (200, throttle 30/min)
- `src/videos/dto/video-response.dto.ts` — `RenewUploadPartsResponseDto { id, status, partSize, expiresIn, totalParts, parts[{ partNumber, url }] }`; `POST /videos` passa a informar `expiresIn`
- `demo.mjs` — em `403` no PUT, chama `/parts` e repete a parte

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/videos.service.integration-spec.ts` | Integration | Só a parte pendente é reassinada (parte 2 já enviada); URL renovada aceita o upload; lista vazia quando completo; parte com tamanho errado volta a pendente; estranho → 404; fora de DRAFT → 409 |
| `test/videos.e2e-spec.ts` | E2E | `POST /videos/:id/parts`: 401, 404 para estranho, 400 UUID inválido, 200 com a parte 1, lista vazia após o PUT, 409 após concluir |

**Dependencies:** SI-03.2

**Acceptance criteria:**

- O dono de um DRAFT obtém novas URLs apenas para as partes pendentes; as partes já enviadas permanecem no mesmo multipart
- Fora de DRAFT a rota responde 409 `VIDEO_NOT_DRAFT`; para outro usuário, 404 `VIDEO_NOT_FOUND`

---

### SI-03.6 — Conformidade com as rules do projeto (correção, 21/12/2026)

**Description:** Ajustar o módulo às rules `nestjs-controllers`, `nestjs-dtos`, `nestjs-layer-separation`, `nestjs-services` e `nestjs-common-conventions`.

**Technical actions:**

- Renomear: `video.controller.ts` → `videos.controller.ts` (`VideosController`), `video.service.ts` → `videos.service.ts` (`VideosService`), `storage.ts` (classe `Storage`, homônima do global DOM) → `video-storage.service.ts` (`VideoStorageService`), `processor.ts` → `video-processor.service.ts` (`VideoProcessorService`, provider injetável), `delivery.controller.ts` → `video-delivery.controller.ts`, `video.entity.ts` → `entities/video.entity.ts`, `range.spec.ts`/`video.spec.ts` → `byte-range.util.spec.ts`/`dto/create-video.dto.spec.ts`
- Mover o DTO `Draft` do service para `dto/create-video.dto.ts` (`CreateVideoDto`); DTOs de resposta com `@ApiProperty`
- Criar `VideoDeliveryService`: o controller de entrega não injeta mais `Repository` nem decide regra de negócio
- `src/videos/exceptions/video.exceptions.ts` — exceções de domínio nomeadas; novo `CHANNEL_NOT_FOUND` para usuário sem canal (antes recebia `VIDEO_NOT_FOUND`)
- `DomainException` aceita cabeçalhos de resposta; `DomainExceptionFilter` os aplica (416 com `Content-Range` sem `try/catch` no controller)
- `Logger` do Nest no lugar de `console.error`; constantes em `videos.constants.ts`; nome da fila por configuração (não mais por `DB_NAME`)
- Decorators `@ApiTags`, `@ApiOperation`, `@ApiResponse` (sucesso e cada erro com `ApiErrorEnvelope`), `@ApiBearerAuth` só nas rotas protegidas; `npm run openapi:export` atualiza `nestjs-project/openapi.json`

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/common/filters/domain-exception.filter.spec.ts` | Unit | Cabeçalhos da exceção aplicados (416 + `Content-Range`) |
| `src/openapi-export.integration-spec.ts` | Integration | As sete rotas de vídeo documentadas com `summary`; `access-token` só nas protegidas; stream com 200/206/404/416 |
| `test/videos.e2e-spec.ts` | E2E | `CHANNEL_NOT_FOUND` para JWT sem canal; corpo `INVALID_RANGE` no 416 |

**Dependencies:** SI-03.4, SI-03.5

**Acceptance criteria:**

- Nenhum controller de vídeo injeta repositório ou contém `try/catch`
- `openapi.json` contém `/videos`, `/videos/{id}`, `/videos/{id}/parts`, `/videos/{id}/complete`, `/videos/{id}/stream`, `/videos/{id}/thumbnail` e `/videos/{id}/download`

---

### SI-03.7 — Storage e fila no ConfigModule (correção, 21/12/2026)

**Description:** `S3_*` e `REDIS_HOST` eram lidos de `process.env` com `!`, fora do `ConfigModule`; sem `S3_ENDPOINT` o SDK apontaria para a AWS real.

**Technical actions:**

- `src/config/storage.config.ts` (`registerAs('storage')`) e `src/config/queue.config.ts` (`registerAs('queue')`), carregados em `AppModule` e injetados com `@Inject(xxxConfig.KEY)`
- `src/config/env.validation.ts` — `S3_ENDPOINT` (URI http/https), `S3_BUCKET`, `S3_USER`, `S3_PASSWORD` e `REDIS_HOST` obrigatórios; padrões para `S3_REGION`, `S3_PART_URL_EXPIRES_SECONDS`, `REDIS_PORT`, `VIDEO_QUEUE_NAME`
- `.env.example` documenta as variáveis; `compose.yaml` as define para API e worker

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/config/env.validation.integration-spec.ts` | Integration | Rejeita ausência de cada variável obrigatória e `S3_ENDPOINT` sem esquema; aplica os padrões; rejeita validade < 60 s |

**Dependencies:** SI-03.6

**Acceptance criteria:**

- A aplicação não inicia sem `S3_ENDPOINT`, `S3_BUCKET`, `S3_USER`, `S3_PASSWORD` ou `REDIS_HOST`

---

### SI-03.8 — `updated_at`, `Channel.videos` e migration gerada pela CLI (correção, 21/12/2026)

**Description:** A rule `nestjs-entities` exige `@UpdateDateColumn` e os dois lados da relação; a rule `typeorm-migrations` proíbe migration escrita à mão.

**Technical actions:**

- `Video.updated_at` (`@UpdateDateColumn`, `timestamptz`) e `Channel.videos` (`@OneToMany`)
- Alinhar a entidade aos nomes criados pela migration manual já executada (`videos_status`, `videos_channel_id_fkey`, `videos_size_check`, `videos_status_check`) — antes disso o `migration:generate --dryrun` propunha apagar os CHECKs e recriar FK e índice
- `npm run migration:generate -- src/database/migrations/AddVideoUpdatedAt` → `1797895352545-AddVideoUpdatedAt.ts` (somente `ADD COLUMN updated_at`)
- A migration manual `1797700000000-CreateVideos` não é editada (rule de imutabilidade: já foi executada)
- Incluir `Video` nos arrays de entidades dos testes que montam `DataSource` (exigido pela relação inversa)

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/database/migrations.integration-spec.ts` | Integration | 4 migrations; `created_at` e `updated_at`; nomes dos CHECKs e da FK; reverte `updated_at`, depois `videos`, depois tokens |

**Dependencies:** SI-03.6

**Acceptance criteria:**

- `migration:generate --dryrun` após a migration nova não encontra diferenças entre entidades e schema

---

### SI-03.9 — Resiliência do worker e testes de falha (correção, 21/12/2026)

**Description:** Uma falha em `abort` interrompia toda a rodada de expiração, para sempre; faltavam testes de expiração, de retentativa até `PROCESSING_FAILED` e de conclusão concorrente.

**Technical actions:**

- `expireAbandonedDrafts` com `try/catch` por item: falha de um rascunho é registrada no log e repetida na próxima rodada; `NoSuchUpload` conta como já abortado; retorna `{ expired, failed }`
- `processJob` decide a última tentativa por `job.opts.attempts` (não por número fixo)

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/video-processor.service.integration-spec.ts` | Integration | Expiração: rascunho saudável e já abortado expiram, o que falha continua DRAFT e expira na rodada seguinte, rascunho novo intocado; falha de storage persistente → 3 leituras e `ERROR/PROCESSING_FAILED` |
| `src/videos/videos.service.integration-spec.ts` | Integration | Duas conclusões simultâneas retornam `PROCESSING` e a linha muda uma vez; `CHANNEL_NOT_FOUND` |

**Dependencies:** SI-03.3, SI-03.6

**Acceptance criteria:**

- Uma falha de storage em um rascunho não impede a expiração dos demais
- Uma falha de infraestrutura persistente termina em `ERROR/PROCESSING_FAILED` após 3 tentativas

---

### SI-03.10 — Documentação e Compose (correção, 21/12/2026)

**Description:** Restaurar as seções do upstream apagadas e acrescentar a Fase 03; remover a sub-rede fixa; parametrizar as credenciais de desenvolvimento do MinIO.

**Technical actions:**

- `nestjs-project/CLAUDE.md` e `CLAUDE.md` raiz — texto do upstream restaurado, com notas factuais da Fase 03 e seção "Phase 03 — Videos"; `README.md` raiz — README do upstream restaurado e atualizado (arquitetura, portas, endpoints, roteiro do avaliador)
- `demo.mjs` descrito de forma única como script de demonstração no host, fora do C4 (`docs/diagrams/software-arch.mermaid` volta a ter o container Frontend)
- `compose.yaml` — sem `ipam` fixo; `compose.subnet.yaml` opcional (`STREAMTUBE_SUBNET` sem padrão); `MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD` com padrão de desenvolvimento; comentários sobre `dist` × `src` montado e sobre as migrations do banco de testes na subida da API

**Tests:** no tests — `docker compose config -q` e `docker compose up -d --build --wait`

**Dependencies:** SI-03.5 a SI-03.9

**Acceptance criteria:**

- Toda rota, arquivo e comando citado no `CLAUDE.md` existe no código

---

## Technical Specifications

### Data Model

#### Video

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | uuid | PK, `uuid_generate_v4()` | Identificador público da URL (`/videos/{id}/...`) |
| channel_id | uuid | not null, FK → channels.id `ON DELETE CASCADE` (`videos_channel_id_fkey`) | Canal do titular do JWT |
| title | text | not null | `trim()` na criação; até 180 caracteres (DTO) |
| size | bigint | not null, CHECK `1..10000000000` (`videos_size_check`) | Tamanho declarado; o `pg` devolve string |
| status | text | not null, default `'DRAFT'`, CHECK em `DRAFT, PROCESSING, READY, ERROR` (`videos_status_check`) | Ciclo de vida (TD-05) |
| object_key | text | unique, not null | `{channelId}/{videoId}/original`; nunca exposto |
| upload_id | text | nullable | Multipart aberto; `null` após concluir ou expirar |
| thumbnail_key | text | nullable | `{object_key}.jpg` em READY |
| duration | double precision | nullable | Segundos (ffprobe) |
| metadata | jsonb | nullable | `codec_name`, `width`, `height`, `format`, `mime` |
| error | text | nullable | `UPLOAD_EXPIRED`, `INVALID_VIDEO` ou `PROCESSING_FAILED` |
| created_at | timestamptz | not null, `now()` | Ordena a varredura e a expiração de 24 h |
| updated_at | timestamptz | not null, `now()`, `@UpdateDateColumn` | SI-03.8 |

**Relations:** Video → Channel (many-to-one, `ON DELETE CASCADE`); Channel → Video (one-to-many, `Channel.videos`)
**Indexes:** `videos_status (status)` — varredura do worker; `videos_object_key_key (object_key)` — unique

---

### API Contracts

Envelope de erro de todas as rotas: `{ statusCode, error, message }` (`ApiErrorEnvelope`, herdado da Fase 02).

#### POST /videos (SI-03.2, SI-03.5)

**Request headers:** `Authorization: Bearer <access_token>`, `Content-Type: application/json`

**Request body:**
- title: string, required — não vazio, até 180 caracteres
- size: integer, required — 1 a 10.000.000.000 bytes

**Response 201:**
- id: string (uuid)
- status: `"DRAFT"`
- partSize: number — 67108864
- expiresIn: number — validade das URLs em segundos
- urls: string[] — URL de PUT pré-assinada por parte, em ordem (índice 0 = parte 1)

**Error responses:** 400 `VALIDATION_ERROR` · 401 · 404 `CHANNEL_NOT_FOUND` · 503 `STORAGE_UNAVAILABLE`

---

#### PUT {url pré-assinada} (cliente → MinIO, SI-03.2)

Corpo: bytes da parte `n` (64 MiB; a última leva o restante). Resposta do storage: 200 com `ETag`. URL vencida ou adulterada: 403 do storage → usar `POST /videos/{id}/parts`.

---

#### POST /videos/{id}/parts (SI-03.5)

**Request headers:** `Authorization: Bearer <access_token>` — sem corpo

**Response 200:**
- id: string (uuid)
- status: `"DRAFT"`
- partSize: number
- expiresIn: number
- totalParts: number
- parts: `{ partNumber: number, url: string }[]` — só as partes pendentes; vazio quando todas foram enviadas

**Error responses:** 400 (UUID inválido) · 401 · 404 `VIDEO_NOT_FOUND` · 409 `VIDEO_NOT_DRAFT` · 503 `STORAGE_UNAVAILABLE`

---

#### POST /videos/{id}/complete (SI-03.2)

**Request headers:** `Authorization: Bearer <access_token>` — sem corpo

**Response 200:** o mesmo corpo de `GET /videos/{id}` (normalmente `status: "PROCESSING"`); idempotente

**Error responses:** 400 `INVALID_PARTS` · 400 `SIZE_MISMATCH` · 400 (UUID inválido) · 401 · 404 `VIDEO_NOT_FOUND` · 503 `STORAGE_UNAVAILABLE`

---

#### GET /videos/{id} (SI-03.2)

**Request headers:** `Authorization: Bearer <access_token>`

**Response 200:**
- id, title, status, size (number), duration (number | null), metadata (object | null), error (string | null)
- stream, thumbnail, download: links relativos — somente em READY

**Error responses:** 400 (UUID inválido) · 401 · 404 `VIDEO_NOT_FOUND`

---

#### GET /videos/{id}/stream (SI-03.4)

**Request headers:** `Range` opcional — `bytes=a-b`, `bytes=a-` ou `bytes=-n`

**Response 200:** arquivo inteiro, `Accept-Ranges: bytes`, `Content-Type` do `metadata.mime`
**Response 206:** `Content-Range: bytes a-b/total`, `Content-Length: b-a+1`

**Error responses:** 404 `VIDEO_NOT_FOUND` (inexistente ou não READY) · 416 `INVALID_RANGE` com `Content-Range: bytes */total` · 503 `STORAGE_UNAVAILABLE`

---

#### GET /videos/{id}/download e GET /videos/{id}/thumbnail (SI-03.4)

**Response 200:** original com `Content-Disposition: attachment; filename="{id}"` / JPEG (`image/jpeg`)

**Error responses:** 404 `VIDEO_NOT_FOUND` · 503 `STORAGE_UNAVAILABLE`

#### Validation Rules — CreateVideoDto

| Field | Rule | Error message |
|-------|------|---------------|
| title | string não vazia | title must not be blank |
| title | até 180 caracteres | title must be shorter than or equal to 180 characters |
| size | inteiro | size must be an integer number |
| size | ≥ 1 | size must not be less than 1 |
| size | ≤ 10.000.000.000 | size must not be greater than 10000000000 |

---

### Authorization Matrix

| Endpoint | Public | Authenticated | Notes |
|----------|--------|---------------|-------|
| POST /videos | | ✓ | O canal é derivado do JWT (`sub` → `channels.user_id`) |
| POST /videos/:id/parts | | ✓ (dono) | Somente DRAFT |
| POST /videos/:id/complete | | ✓ (dono) | |
| GET /videos/:id | | ✓ (dono) | Vídeo alheio = 404 (não revela existência) |
| GET /videos/:id/stream | ✓ | | Somente READY; quem conhece o UUID pode assistir |
| GET /videos/:id/download | ✓ | | Somente READY |
| GET /videos/:id/thumbnail | ✓ | | Somente READY |
| PUT {url pré-assinada} | — | — | Autorizado pela assinatura SigV4 (validade `expiresIn`) |
| worker | — | — | Sem rotas; só rede interna |

---

### Error Catalog

| Code | HTTP | Message | Trigger |
|------|------|---------|---------|
| VALIDATION_ERROR | 400 | (lista de campos) | Corpo inválido em `POST /videos` |
| INVALID_PARTS | 400 | Uploaded parts are missing or have unexpected numbers or sizes | `complete` com partes faltando, fora de ordem ou de tamanho errado |
| SIZE_MISMATCH | 400 | Stored object size differs from the declared size | Objeto final diferente de `size` |
| CHANNEL_NOT_FOUND | 404 | The authenticated user has no channel to own videos | `POST /videos` de usuário sem canal |
| VIDEO_NOT_FOUND | 404 | Video not found | Vídeo inexistente, de outro canal ou (rotas públicas) não READY |
| VIDEO_NOT_DRAFT | 409 | Upload parts can only be signed while the video is a DRAFT | `POST /videos/:id/parts` fora de DRAFT |
| INVALID_RANGE | 416 | Requested range not satisfiable | `Range` impossível, múltiplo ou de outra unidade |
| STORAGE_UNAVAILABLE | 503 | Object storage is unavailable, retry the operation | Falha de rede/S3 ao assinar, concluir ou ler |

Códigos terminais persistidos em `videos.error` (não são respostas HTTP): `UPLOAD_EXPIRED` (rascunho > 24 h), `INVALID_VIDEO` (ffprobe/ffmpeg não decodificam), `PROCESSING_FAILED` (3 tentativas com falha de infraestrutura).

---

### Events/Messages

#### process

**Payload:**

```json
{ "videoId": "uuid" }
```

**Producer:** `VideoProcessorService.dispatchPending` no container `worker`, a partir das linhas `status = 'PROCESSING'` gravadas por `VideosService.completeUpload` (outbox, per `phase-03-videos/TD-01`)
**Consumer:** `VideoProcessorService.processJob` (BullMQ `Worker`, concorrência 1, per `phase-03-videos/TD-03`)
**Queue:** `VIDEO_QUEUE_NAME` (`videos`; `videos-test` nos testes) no Redis `redis:6379`
**Trigger:** conclusão do upload (DRAFT → PROCESSING); a varredura repete a cada 1,5 s enquanto a linha estiver PROCESSING
**Options:** `jobId = videoId` (deduplicação), `attempts: 3`, `backoff: exponential 1000 ms`, `removeOnComplete`/`removeOnFail`
**Delivery semantics:** at-least-once (per `phase-03-videos/TD-01`); o efeito é idempotente porque toda escrita é `UPDATE ... WHERE status = 'PROCESSING'` e a thumbnail usa chave estável

---

## Dependency Map

```
Fase 02 (auth, channels)
└── SI-03.1 (infra, entidade, migration)
    └── SI-03.2 (rascunho, upload direto, conclusão)
        ├── SI-03.3 (worker)
        │   └── SI-03.4 (entrega)
        └── SI-03.5 (renovação das URLs)

SI-03.4 + SI-03.5
└── SI-03.6 (rules: camadas, DTOs, exceções, Swagger)
    ├── SI-03.7 (ConfigModule/Joi)
    ├── SI-03.8 (updated_at, Channel.videos, migration gerada)
    └── SI-03.9 (resiliência e testes de falha)  ← também SI-03.3

SI-03.5 … SI-03.9
└── SI-03.10 (documentação e Compose)
```

Linearized implementation order: SI-03.1 → SI-03.2 → SI-03.3 → SI-03.4 (19/12/2026) → SI-03.5 → SI-03.6 → SI-03.7, SI-03.8, SI-03.9 → SI-03.10 (21/12/2026)

## Deliverables

- [x] Object storage (MinIO, S3) com bucket criado na subida e chaves privadas por canal/vídeo
- [x] Fila BullMQ/Redis e worker em container separado, subindo com `docker compose up -d --build --wait`
- [x] Upload de até 10 GB direto ao storage (multipart pré-assinado), sem passar pela API
- [x] Pré-cadastro como `DRAFT` ao iniciar o upload
- [x] Renovação das URLs das partes pendentes (`POST /videos/:id/parts`)
- [x] Conclusão idempotente com verificação de partes, ETags e tamanho
- [x] Processamento automático: duração, metadados e thumbnail (ffprobe/ffmpeg)
- [x] Ciclo `DRAFT → PROCESSING → READY | ERROR` persistido, com expiração de rascunhos e retentativas
- [x] URL única por UUID; streaming com Range (200/206/416); download como anexo
- [x] Migrations `CreateVideos` e `AddVideoUpdatedAt`; entidade ligada ao canal nos dois lados
- [x] Controllers documentados no OpenAPI e `openapi.json` exportado
- [x] All SI tests pass (`docker compose exec -T nestjs-api npm test -- --runInBand`)
- [x] E2E tests pass (`docker compose exec -T nestjs-api npm run test:e2e -- --runInBand`)
- [x] Type/compilation check passes (`docker compose exec -T nestjs-api npx tsc --noEmit`)
- [x] Lint passes (`docker compose exec -T nestjs-api npm run lint -- --max-warnings=0`)
