# Backend no Codex

Aplique as instruções de [CLAUDE.md](CLAUDE.md) deste diretório em conjunto com as da raiz. Use auth como referência para controllers, casos de uso, repositórios e testes. Consulte .claude/skills/testing-guide-nestjs-project, typeorm e nestjs-best-practices na raiz conforme a tarefa.

Execute comandos Node no serviço nestjs-api com docker compose -p mba-04-04-streamtube exec -T nestjs-api. Use db e mailpit na rede do Compose. Para validar o backend execute npm test -- --runInBand, npm run test:integration, npm run test:e2e -- --runInBand, npx tsc --noEmit e npm run lint. Confira o diff após o lint automático.

## Fase 03 · Vídeos

A partir de nestjs-project, docker compose up -d --build --wait inicia a API em 8404, db, mailpit, minio, redis e worker. O endpoint assinado 127.0.0.1:9404 destina-se apenas ao cliente externo. Dentro da rede use minio:9000. O build instala as dependências e compila o código. Refaça o build após alterações para atualizar os processos em dist.

Em src/videos, VideoController oferece POST /videos, POST /videos/:id/complete e GET /videos/:id com JWT. DeliveryController expõe GET /videos/:id/stream, /download e /thumbnail em READY. VideoService usa os repositórios de Video e Channel. Storage assina partes e verifica o objeto. worker.ts inicia Processor, que varre PROCESSING, publica jobs process na fila BullMQ videos e consome com FFmpeg. A migração 1797700000000 cria videos. Execute testes em série em streamtube_test. O cliente externo demo.mjs é uma sonda de conectividade no host, independente da aplicação.
