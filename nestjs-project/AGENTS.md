# Backend no Codex

Aplique as instruções de [CLAUDE.md](CLAUDE.md) deste diretório em conjunto com as da raiz. Use auth como referência para controllers, casos de uso, repositórios e testes. Consulte .claude/skills/testing-guide-nestjs-project, typeorm e nestjs-best-practices na raiz conforme a tarefa.

Execute comandos Node no serviço nestjs-api com docker compose -p mba-04-04-streamtube exec -T nestjs-api. Use db e mailpit na rede do Compose. Para validar o backend execute npm test -- --runInBand, npm run test:integration, npm run test:e2e -- --runInBand, npx tsc --noEmit e npm run lint. Confira o diff após o lint automático.

## Fase 03 · Vídeos

A partir de nestjs-project, docker compose up -d --build --wait inicia a API em 8404, db, mailpit, minio, redis e worker. O endpoint assinado 127.0.0.1:9404 destina-se apenas ao cliente externo. Dentro da rede use minio:9000. O build instala as dependências e compila o código. Refaça o build após alterações para atualizar os processos em dist.

Em src/videos, VideosController oferece com JWT POST /videos, POST /videos/:id/parts (reassina as partes pendentes de um DRAFT do dono), POST /videos/:id/complete e GET /videos/:id. VideoDeliveryController expõe sem autenticação GET /videos/:id/stream, /download e /thumbnail em READY, delegando a VideoDeliveryService. VideosService usa os repositórios de Video e Channel. VideoStorageService assina partes e verifica o objeto. worker.ts inicia VideoProcessorService, que varre PROCESSING, publica jobs process na fila BullMQ definida por VIDEO_QUEUE_NAME, consome com FFmpeg e expira rascunhos com mais de 24 horas. S3 e Redis são configurados por storage.config.ts e queue.config.ts, validados por Joi. As migrações 1797700000000 (cria videos) e 1797895352545 (updated_at, gerada pela CLI) definem a tabela. Execute testes em série em streamtube_test. demo.mjs é um script de demonstração executado no host, que percorre o fluxo completo pela API e pelo MinIO; não é um container da arquitetura. Detalhes em nestjs-project/CLAUDE.md, seção Phase 03.
