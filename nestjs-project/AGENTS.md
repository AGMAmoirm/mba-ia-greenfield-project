# Backend no Codex

Aplique as instruções de [CLAUDE.md](CLAUDE.md) deste diretório em conjunto com as da raiz. Use auth como referência para controllers, casos de uso, repositórios e testes. Consulte .claude/skills/testing-guide-nestjs-project, typeorm e nestjs-best-practices na raiz conforme a tarefa.

Execute comandos Node no serviço nestjs-api com docker compose -p mba-04-04-streamtube exec -T nestjs-api. Use db e mailpit na rede do Compose. Para validar o backend execute npm test -- --runInBand, npm run test:integration, npm run test:e2e -- --runInBand, npx tsc --noEmit e npm run lint. Confira o diff após o lint automático.
