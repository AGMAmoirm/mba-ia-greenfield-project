# Fase 03 · Vídeos

[Escopo](context.md) · [Validação](validation.md) · [Referências](library-refs.md)

## Step Implementations

### SI-03.1 · Infraestrutura e persistência
- TD-01/02/05. Criar migration reversível, entidade e relação com Channel. Adicionar MinIO, Redis, binários e dependências ao Compose. Separar o banco de testes.
- Aceite por migration, inspeção do schema, conectividade dos serviços e compilação.

### SI-03.2 · Rascunho e envio
- TD-02/05. Criar o registro e a sessão, assinar partes, validar a lista retornada pelo storage e fechar o upload com idempotência.
- Aceite por testes de fronteira, autorização, upload real e repetição.

### SI-03.3 · Processamento
- TD-01/03/05. Consumir eventos em processo próprio e publicar metadados e thumbnail. Restringir tempo e concorrência, limpar temporários e limitar tentativas.
- Aceite por processamento de um vídeo válido e falha de um objeto inválido na fila real.

### SI-03.4 · Reprodução e entrega
- TD-04. Servir vídeo completo, trecho ou anexo e thumbnail. Documentar execução, testes e operação.
- Aceite por Supertest e fluxo HTTP real com 206, 416 e comparação de bytes. Executar a suíte completa em clone limpo.

## Technical Specifications

### Data Model
videos.id é UUID único e compõe a URL. channel_id referencia channels.id. title, size e object_key identificam o conteúdo. upload_id indica multipart aberto. status inicia em DRAFT. duration, metadata JSONB e thumbnail_key são preenchidos em READY. error indica falha terminal. created_at orienta expiração. Índice por status para a varredura do worker.

### API Contracts

| Método e rota | Entrada e saída |
|---|---|
| POST /videos | title e size em bytes → 201 com id, status, partSize e urls ordenadas |
| POST /videos/:id/complete | sem corpo → 200 com status atual, inclusive se repetido |
| GET /videos/:id | estado e links, sem chaves internas |
| GET /videos/:id/stream | arquivo 200 ou intervalo simples 206 |
| GET /videos/:id/download | arquivo com attachment |
| GET /videos/:id/thumbnail | imagem JPEG |

### Authorization Matrix

JWT obrigatório para iniciar, finalizar e consultar estado. O canal é derivado do titular. Consulta e conclusão limitadas ao dono. Leitura pública por UUID somente em READY. O worker usa rede privada e não expõe rotas.

### Error Catalog

400 entrada inválida ou partes incompletas, 401 token ausente ou inválido, 404 inexistente, alheio ou indisponível ao público, 416 range inválido, 503 armazenamento indisponível. Falha terminal de processamento registrada sem detalhes internos.

### Events/Messages

Fila videos, nome process, payload {videoId}, jobId igual ao UUID. A linha PROCESSING funciona como outbox. O publicador repete a varredura e BullMQ deduplica. Três tentativas com espera exponencial. O worker só grava resultado se o estado ainda for PROCESSING. A imagem é sobrescrita na mesma chave em reentrega.

## Dependency Map

Fase 02 → SI-03.1 → SI-03.2 → SI-03.3 → SI-03.4. A API publica intenção pelo PostgreSQL e o worker faz a ponte com Redis.

## Deliverables

Compose, migration, módulo NestJS, worker, testes, documentação de execução e [progresso](progress.md).
