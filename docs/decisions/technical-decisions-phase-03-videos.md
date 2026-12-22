---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-19
scope_description: "Upload, processamento e entrega dos vídeos da Fase 03"
---

# Technical Decisions — StreamTube · Fase 03

_Subprojects in scope:_

- `nestjs-project/` — API, worker e infraestrutura da [Fase 03](../project-plan.md). O contrato de canais e autenticação vem da [Fase 02](technical-decisions-phase-02-auth.md).
- `next-frontend/` — sem alterações nesta fase de backend.

## TD-01: Fila de processamento

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** A conclusão do upload não pode ficar à espera do FFmpeg. A queda do broker após a gravação no banco não pode perder a solicitação.

**Options:**

### Option A: BullMQ e Redis

Um publicador lê eventos pendentes no PostgreSQL e envia um job por vídeo. O worker reconhece repetições pelo identificador e estado.

- **Pros:** Permite controlar concorrência, atrasos e [retentativas](https://docs.bullmq.io/guide/retrying-failing-jobs) independentemente das requisições.
- **Cons:** Exige Redis, persistência e reconciliação do envio.

### Option B: Fila no PostgreSQL

Consumidores reservam linhas com SKIP LOCKED. O banco também controla a expiração das reservas.

- **Pros:** A inserção do job participa da transação do vídeo.
- **Cons:** A equipe implementa recuperação de reservas vencidas, atraso e monitoramento.

**Recommendation:** A, com outbox transacional e identificador determinístico. O Redis isola o consumo e o registro no PostgreSQL permite recuperar despachos interrompidos.

**Decision:** Option A. Recomendação aprovada em 19/12/2026.

---

## TD-02: Armazenamento e upload direto

**Scope:** Backend

**Capability:** Transversal — covers: Serviço de armazenamento de arquivos (vídeos e thumbnails) · Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance · Pré-cadastro automático do vídeo como rascunho ao iniciar o upload

**Context:** O canal vem do usuário autenticado. O objeto original e a imagem devem ficar privados no MinIO, compatível com S3.

**Options:**

### Option A: Multipart pré-assinado

A API cria um rascunho e inicia um [multipart](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html). O cliente envia partes de 64 MiB direto ao storage, exceto a última, que pode ser menor. Somente a API pode concluir.

- **Pros:** Uma interrupção exige repetir só as partes pendentes. O processo NestJS não recebe o corpo do vídeo.
- **Cons:** É preciso assinar o endereço acessível ao cliente, validar partes no storage e abortar uploads abandonados.

### Option B: Proxy em fluxo

A API encaminha blocos ao MinIO com controle de pressão. O cliente mantém uma conexão com a API até o fim.

- **Pros:** Um único domínio exposto simplifica a configuração do cliente.
- **Cons:** O backend absorve todo o tráfego e mantém conexões longas.

**Recommendation:** A. Limitar a 10.000.000.000 bytes, conferir proprietário, números, tamanhos e ETags no storage antes de concluir e verificar o tamanho efetivo depois. Chaves por canal e UUID evitam colisões de nomes.

**Decision:** Option A. Recomendação aprovada em 19/12/2026.

**Revisão 21/12/2026 — validade das URLs de parte.** A implementação original assinava todas as partes com `expiresIn` de 3600 s e não oferecia renovação: um envio de 10 GB precisaria de cerca de 22 Mbit/s para terminar dentro de uma hora. Opções consideradas: (a) assinar com validade maior (até 7 dias no SigV4) — simples, mas amplia a janela de uso de uma URL vazada e não resolve envios mais longos; (b) assinar parte a parte sob demanda — exige uma chamada por parte; (c) **reassinar sob demanda apenas as partes pendentes** — o cliente chama `POST /videos/{id}/parts` quando uma URL é recusada (403) e continua o mesmo multipart. Escolhida (c): mantém a validade curta (configurável por `S3_PART_URL_EXPIRES_SECONDS`, padrão 3600 s), preserva as partes já enviadas (o storage lista as partes e só reassina as ausentes ou com tamanho divergente) e fica restrita ao dono e ao estado `DRAFT`. O rascunho continua expirando em 24 h (TD-05). Evidência: `nestjs-project/src/videos/videos.service.ts` (`renewUploadParts`), `videos.service.integration-spec.ts` e `test/videos.e2e-spec.ts`.

---

## TD-03: Execução do worker

**Scope:** Backend

**Capability:** Transversal — covers: Processamento automático do vídeo após upload (extração de duração e metadados) · Geração automática de thumbnail a partir de um frame do vídeo

**Context:** Processar arquivos grandes concorre com as requisições por CPU, disco e memória.

**Options:**

### Option A: Container dedicado

Baixar para diretório temporário isolado. Extrair JSON com [ffprobe](https://ffmpeg.org/ffprobe.html) e um JPEG com [FFmpeg](https://ffmpeg.org/ffmpeg.html), usando argumentos separados e timeout.

- **Pros:** A concorrência pode começar em um vídeo por worker. Arquivos locais permitem busca de frames.
- **Cons:** Exige espaço para o maior vídeo, limite de execução e limpeza mesmo após falhas.

### Option B: Consumidor no processo HTTP

O próprio NestJS abre um consumidor e cria subprocessos para os binários.

- **Pros:** Simplifica a implantação inicial.
- **Cons:** A API e o processamento disputam recursos e reiniciam juntos.

**Recommendation:** A. Validar stream de vídeo e duração e gravar a imagem antes de publicar o resultado. A imagem usa chave estável para permitir reexecução.

**Decision:** Option A. Recomendação aprovada em 19/12/2026.

---

## TD-04: Identidade, reprodução e download

**Scope:** Backend

**Capability:** Transversal — covers: URL única por vídeo, sem conflito com outros vídeos · Reprodução via streaming (sem necessidade de download completo) · Download do vídeo pelo usuário

**Context:** Uma URL compartilhada deve sobreviver à expiração da autorização temporária de acesso ao objeto.

**Options:**

### Option A: URL pública estável e proxy Range

Resolver UUID único no PostgreSQL e encaminhar [Range ao S3](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html). Repassar o fluxo com 206 e Content-Range, 200 para objeto integral e 416 para intervalo impossível. No download usar attachment.

- **Pros:** O endereço é estável e os testes verificam diretamente os cabeçalhos da API.
- **Cons:** A banda de reprodução passa pela API. Desconexões exigem cancelar a leitura da origem.

### Option B: Redirecionamento assinado

A rota emite uma URL temporária. O storage responde diretamente ao player.

- **Pros:** Reduz a banda consumida no backend.
- **Cons:** O cliente precisa seguir o redirecionamento e renovar a autorização em reproduções longas.

**Recommendation:** A para esta fase. Usar UUID com restrição única, sem expor a chave interna. Entregar apenas vídeos prontos e preservar o tipo real do arquivo.

**Decision:** Option A. Recomendação aprovada em 19/12/2026.

---

## TD-05: Estados e falhas

**Scope:** Backend

**Capability:** Transversal — covers: Pré-cadastro automático do vídeo como rascunho ao iniciar o upload · Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** O cliente precisa distinguir um arquivo incompleto de uma falha de processamento e poder repetir a conclusão com segurança.

**Options:**

### Option A: Estado persistido

Salvar DRAFT na abertura. Após conferir o objeto, fazer a transição condicional para PROCESSING e gravar o evento na mesma transação. Finalizar em READY ou ERROR.

- **Pros:** O estado sobrevive ao descarte do job e consultas não dependem do Redis.
- **Cons:** Exige escrita condicional e recuperação se o processo cair após concluir o multipart.

### Option B: Derivar estado da fila

A API busca a situação diretamente no broker e cruza com o objeto salvo.

- **Pros:** Poucas colunas de controle.
- **Cons:** A remoção de jobs elimina a distinção entre erro e processamento pendente.

**Recommendation:** A. Reconciliar conclusão interrompida por consulta ao objeto. Arquivo inválido encerra em ERROR. Falhas transitórias admitem três tentativas com espera crescente. Um evento repetido não altera READY.

**Decision:** Option A. Recomendação aprovada em 19/12/2026.
