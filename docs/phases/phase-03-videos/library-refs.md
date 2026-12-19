# Library refs · Fase 03

Consulta ao MCP Context7 em 19/12/2026 com resolve-library-id e query-docs. As referências de ramo principal descrevem a família da API. A compilação do lockfile e o ensaio contra os serviços confirmam a compatibilidade local.

| Biblioteca | Context7 e fonte | Contrato adotado |
|---|---|---|
| BullMQ 5.81.5 | /taskforcesh/bullmq [retry](https://github.com/taskforcesh/bullmq/blob/v5.81.5/docs/gitbook/guide/retrying-failing-jobs.md) | Queue.add com jobId e attempts, Worker com backoff exponencial |
| @aws-sdk/client-s3 e @aws-sdk/s3-request-presigner 3.1194.0 | /aws/aws-sdk-js-v3 [assinatura](https://github.com/aws/aws-sdk-js-v3/blob/main/packages/s3-request-presigner/src/getSignedUrl.ts) | getSignedUrl para UploadPartCommand, expiresIn em segundos, endpoint externo distinto do cliente de leitura |
| NestJS 11.1.16 | /nestjs/docs.nestjs.com [TypeORM](https://github.com/nestjs/docs.nestjs.com/blob/master/content/techniques/database.md) | TypeOrmModule.forFeature e InjectRepository |
| TypeORM 0.3.28 | /typeorm/typeorm [DataSource](https://github.com/typeorm/typeorm/blob/0.3.28/docs/docs/data-source/4-data-source-api.md) | migrations na inicialização, destroy no encerramento |
| FFmpeg e ffprobe do Debian bookworm | /websites/ffmpeg_documentation [CLI](https://ffmpeg.org/ffmpeg-all.html) | JSON para duração e streams, um frame para JPEG |
