# phase-03-videos — Progress

**Status:** completed
**SIs:** 10/10 completed

> SI-03.1 a SI-03.4 foram implementados em 19/12/2026 (modo contínuo autorizado; linha de base da Fase 02: 144 testes unitários/integração e 52 e2e, `tsc` e lint sem erros após ajustes). Os números desses SIs são os registrados naquela execução; os arquivos de teste citados foram renomeados depois em SI-03.6. SI-03.5 a SI-03.10 são correções de 21/12/2026, com os resultados da execução desse dia.

### SI-03.1 — Infraestrutura, dependências e persistência
- **Status:** completed
- **Tests:** 2/2 passing (migrations.integration-spec.ts) — registro de 19/12/2026; `tsc` passou; `ffprobe` 5.1.9 disponível na imagem; seis serviços saudáveis
- **Observations:**
  - A migration `1797700000000-CreateVideos` foi escrita à mão (SQL com CHECKs), contrariando a rule `typeorm-migrations`; como já tinha sido executada, não foi editada — a divergência com a entidade foi tratada em SI-03.8.

### SI-03.2 — Rascunho, upload direto e conclusão idempotente
- **Status:** completed
- **Tests:** 9/9 passing (video.spec.ts, video.integration-spec.ts — nomes de 19/12/2026), incluindo assinatura no MinIO, limites, troca de usuário e conclusão repetida; `tsc` passou
- **Observations:** none

### SI-03.3 — Processamento assíncrono no worker
- **Status:** completed
- **Tests:** 10/10 passing (video.integration-spec.ts e anteriores) com MinIO, Redis, FFmpeg, JPEG, dimensões e transição para ERROR; `tsc` passou
- **Observations:** none

### SI-03.4 — Streaming, download e thumbnail
- **Status:** completed
- **Tests:** 20 testes do módulo e 1 e2e de vídeo (range.spec.ts, video.spec.ts, video.integration-spec.ts, videos.e2e-spec.ts); demonstração com 2 partes e SHA-256 igual; HTTP 206 e 416
- **Observations:**
  - Verificação final de 19/12/2026 em clone completo do commit `87fafd8`, volumes novos: Jest 164/164 (26 suítes), integrações isoladas 82/82, e2e 53/53, `tsc` e build com saída 0, ESLint com 0 erros e 28 avisos (zerados em 21/12/2026 por um ajuste só de testes, sem regras desativadas).
  - Ensaio no limite (`node demo.mjs --10gb`, registrado em 19/12/2026): `{"status":"READY","parts":150,"bytes":10000000000,"duration":2,"range":206,"invalidRange":416,"identical":true}` — clipe de 2 s com preenchimento MP4, SHA-256 incremental de todas as partes igual ao do download completo.

### SI-03.5 — Renovação das URLs de parte
- **Status:** completed
- **Tests:** 10/10 passing (videos.service.integration-spec.ts, inclui 5 de `renewUploadParts`); 4/4 E2E passing (videos.e2e-spec.ts, inclui o fluxo de `POST /videos/:id/parts`)
- **Observations:**
  - A rota reassina só partes ausentes ou com tamanho diferente do esperado; a última parte pode ser enviada antes das demais.
  - `demo.mjs` passou a reassinar em `403`; execução de 21/12/2026 contra a stack: READY, 2 partes, `renewals: 0`, 206, 416, download idêntico (o caminho de renovação do script não foi exercitado nessa execução, porque nenhuma URL venceu).

### SI-03.6 — Conformidade com as rules do projeto
- **Status:** completed
- **Tests:** 7/7 passing (domain-exception.filter.spec.ts), 10/10 passing (openapi-export.integration-spec.ts), 14/14 passing (create-video.dto.spec.ts), 13/13 passing (byte-range.util.spec.ts), 4/4 E2E passing (videos.e2e-spec.ts)
- **Observations:**
  - `openapi.json` foi regenerado por `npm run openapi:export` no container e copiado com `docker compose cp` (só `src/` e `test/` são montados).
  - O export roda via `ts-node`, sem o plugin CLI do Swagger: as propriedades dos DTOs de requisição (`CreateVideoDto` e os da Fase 02) aparecem vazias no `openapi.json`. Comportamento herdado do upstream; os DTOs de resposta usam `@ApiProperty` explícito.

### SI-03.7 — Storage e fila no ConfigModule
- **Status:** completed
- **Tests:** 12/12 passing (env.validation.integration-spec.ts)
- **Observations:** none

### SI-03.8 — `updated_at`, `Channel.videos` e migration gerada pela CLI
- **Status:** completed
- **Tests:** 3/3 passing (migrations.integration-spec.ts)
- **Observations:**
  - Antes do alinhamento de nomes, `migration:generate --dr` propunha `DROP CONSTRAINT videos_size_check/videos_status_check`, recriar a FK e o índice — ou seja, a migration manual divergia da entidade (e um `synchronize` de teste teria apagado os CHECKs). Depois do alinhamento, a migration gerada contém só `ADD COLUMN updated_at`.
  - `Video` foi incluído nos arrays de entidades de 10 arquivos de teste da Fase 02 (exigência da relação inversa `Channel.videos`).

### SI-03.9 — Resiliência do worker e testes de falha
- **Status:** completed
- **Tests:** 4/4 passing (video-processor.service.integration-spec.ts: expiração isolada por item, clipe real, vídeo inválido, 3 tentativas → PROCESSING_FAILED); 10/10 passing (videos.service.integration-spec.ts, inclui conclusão concorrente e CHANNEL_NOT_FOUND)
- **Observations:**
  - A falha de storage é injetada com `jest.spyOn` em um único método do `VideoStorageService`; PostgreSQL, MinIO, Redis e FFmpeg são reais.
  - Um dos rascunhos do teste de expiração tem o multipart abortado antes da rodada; `NoSuchUpload` nesse caso é tratado como já abortado e o rascunho expira normalmente.

### SI-03.10 — Documentação e Compose
- **Status:** completed
- **Tests:** no tests — `docker compose config -q` válido; `docker compose up -d --build --wait` com os seis serviços saudáveis
- **Observations:**
  - Nesta máquina o Docker esgotou os pools de endereço padrão ("all predefined address pools have been fully subnetted") ao remover o `ipam` fixo; a stack local usa o override opcional `compose.subnet.yaml` via `.env` local (não versionado). Em uma máquina com pools livres, `docker compose up` funciona sem o override.
  - A rede foi recriada; os contêineres foram recriados com `--force-recreate`, preservando os volumes nomeados.

## Verificação de 21/12/2026

Executada no container `nestjs-api` da stack `mba-04-04-streamtube`, após as correções:

| Verificação | Resultado |
|---|---|
| `npx tsc --noEmit` | saída 0 |
| `npm run lint -- --max-warnings=0` | saída 0, sem erros nem avisos |
| `npx jest --runInBand` (unit + integração) | 196/196 em 27 suítes |
| `npm run test:e2e -- --runInBand` | 56/56 em 4 suítes |
| `node demo.mjs` (host, stack reconstruída) | READY, 2 partes, 206, 416, download idêntico |
