# StreamTube · Upload e processamento de vídeos

Desafio 04.04 do MBA. A Fase 03 acrescenta ao backend da Fase 02 um fluxo de upload, processamento assíncrono e distribuição HTTP. O cliente usa o canal do titular do JWT. A tela de vídeo está fora do escopo.

## Ensaio em um clone limpo

Execute na raiz com Docker Desktop ou Docker Engine e Compose v2. Para o ensaio externo, use Node 22 ou superior no host. O backend instala as dependências e executa as migrations na inicialização do ambiente.

```sh
cd nestjs-project
docker compose up --build -d --wait
docker compose ps
node demo.mjs
```

O [cliente de demonstração](nestjs-project/demo.mjs) cria uma conta, confirma o e-mail no Mailpit e entra pela API. Gera um MP4 com FFmpeg no container e adiciona blocos de preenchimento do formato MP4. Envia duas partes diretamente ao MinIO e aguarda o worker. Confere JPEG, bytes de um trecho, rejeição de intervalo impossível e SHA-256 do download. A saída inclui a URL que abre o vídeo. Cada execução cria uma conta e um vídeo locais.

Para testar o tamanho máximo execute `node demo.mjs --10gb`. São 10.000.000.000 bytes em 150 partes, geradas uma por vez. Reserve ao menos 30 GB livres para objetos e temporários. Esse ensaio verifica transporte e integridade no limite com um clipe curto. A capacidade de decodificar vídeos longos depende dos codecs, tempo de execução e recursos do worker.

## Testes do avaliador

Ainda em nestjs-project, rode em série. O Jest usa streamtube_test, o bucket streamtube-test e a fila videos-test. O Mailpit é compartilhado e os testes de e-mail esvaziam a caixa de desenvolvimento. Aguarde a conclusão do cadastro da demonstração antes de executar a suíte.

```sh
docker compose exec -T nestjs-api npm test -- --runInBand
docker compose exec -T nestjs-api npm run test:integration
docker compose exec -T nestjs-api npm run test:e2e -- --runInBand
docker compose exec -T nestjs-api npx tsc --noEmit
docker compose exec -T nestjs-api npm run lint
docker compose exec -T nestjs-api npm run build
```

A primeira execução já inclui as integrações. A segunda as repete para testar isolamento. Use `docker compose logs worker` para diagnóstico e `docker compose down` para parar preservando volumes. Suba novamente com o comando inicial. Os exemplos de credenciais são exclusivos da rede de desenvolvimento. As portas são locais. Se a sub-rede 10.204.4.0/24 estiver em uso, configure STREAMTUBE_SUBNET com uma faixa livre. Ao alterar STORAGE_PORT, ajuste S3_PUBLIC_ENDPOINT para o endereço exato que o cliente usará, sem trocar o host após a assinatura.

## Contrato HTTP

API em http://127.0.0.1:8404, Mailpit em http://127.0.0.1:8405 e MinIO em http://127.0.0.1:9404. O [Compose](nestjs-project/compose.yaml) agrupa API, worker, PostgreSQL, Redis, MinIO e Mailpit.

| Requisição | Uso |
|---|---|
| POST /videos | Bearer do criador, JSON `{"title":"Exemplo","size":12345}`. Retorna 201, id, DRAFT, partSize e urls. |
| PUT em cada URL | Envie os bytes da parte correspondente, em blocos de 64 MiB, com a última parte do tamanho restante. Assinatura válida por uma hora. |
| POST /videos/{id}/complete | Mesmo Bearer. O servidor confere partes, ETags e tamanho final. Repetir é seguro. |
| GET /videos/{id} | Mesmo Bearer. Acompanhe PROCESSING, READY ou ERROR. Em READY a resposta contém links relativos. |
| GET /videos/{id}/stream | Público em READY. Aceita um intervalo por vez, inclusive sufixo e fim aberto. Retorna 200, 206 ou 416. |
| GET /videos/{id}/thumbnail | JPEG público em READY. |
| GET /videos/{id}/download | Original como anexo em READY. |

## Arquitetura e limites

- [Controle do upload](nestjs-project/src/videos/video.service.ts) e [armazenamento](nestjs-project/src/videos/storage.ts) mantêm os bytes fora da API durante o envio. A linha em PROCESSING é também um registro durável de trabalho pendente. O UUID é chave primária e identifica a URL.
- [Worker](nestjs-project/src/videos/processor.ts) consulta até 100 pendências por vez, usa o UUID como jobId e executa um job por vez. A atualização condicional protege o resultado de reentregas. Um rascunho abandonado expira após 24 horas. Falhas de infraestrutura admitem três tentativas com espera crescente. Vídeo inválido encerra com INVALID_VIDEO.
- [Distribuição](nestjs-project/src/videos/delivery.controller.ts) usa o Range do storage. A aplicação transmite o original. Não há transcodificação. Para reprodução no navegador, prefira MP4/H.264. A URL pública funciona para quem a conhece quando o vídeo está pronto.
- [Migration](nestjs-project/src/database/migrations/1797700000000-CreateVideos.ts), [testes de integração](nestjs-project/src/videos/video.integration-spec.ts) e [teste HTTP](nestjs-project/test/videos.e2e-spec.ts) registram os vínculos entre persistência, processamento e entrega.

## Trabalho com IA

Codex executou o fluxo manual descrito em [AGENTS.md](AGENTS.md) e [AGENTS do backend](nestjs-project/AGENTS.md), usando os contratos originais em .claude. A pesquisa comparou duas opções por decisão. O responsável aprovou o conjunto A e a execução contínua com testes entre etapas. A dev original estava 41 commits atrás de main. Ela avançou por fast-forward antes das alterações na feature.

[Decisões](docs/decisions/technical-decisions-phase-03-videos.md) · [Contexto](docs/phases/phase-03-videos/context.md) · [Validação](docs/phases/phase-03-videos/validation.md) · [Context7](docs/phases/phase-03-videos/library-refs.md) · [Plano](docs/phases/phase-03-videos/phase-03-videos.md) · [Progresso](docs/phases/phase-03-videos/progress.md)

---

## Créditos

Projeto base do professor Luiz Carlos (Full Cycle). Consulte o [README original e o material das Fases 01 e 02](https://github.com/devfullcycle/mba-ia-greenfield-project/blob/8459b2f3a9c0dcad4bd0f31972761c00c52609a1/README.md). Use o roteiro acima para a Fase 03.
