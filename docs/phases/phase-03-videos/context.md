---
phase: 3
slug: videos
---
# Fase 03 · Upload e processamento

## Scope

O [plano](../../project-plan.md) atribui ao backend nove capacidades. A Fase 02 fornece canais, usuários, JWT e cadastro confirmado. O criador inicia um rascunho e envia as partes ao MinIO. Ao concluir, o sistema verifica o upload, processa o vídeo em segundo plano e libera reprodução, download e thumbnail. Sem frontend, edição, transcodificação ou catálogo nesta fase.

## Decisions Index

[Decisões aprovadas](../../decisions/technical-decisions-phase-03-videos.md)

| TD | Capacidade | Aplicação |
|---|---|---|
| 01 | Fila | BullMQ, Redis e registro de envio pendente no banco |
| 02 | Storage, 10 GB e rascunho | Multipart direto e chaves privadas |
| 03 | Metadados e thumbnail | FFmpeg e ffprobe no worker |
| 04 | URL única, streaming e download | UUID, HTTP Range e attachment |
| 05 | Processamento | DRAFT → PROCESSING → READY ou ERROR |

## Inherited Conventions

Seguir nestjs-project/src/auth, CurrentUser.sub, guard JWT global, Public, DomainException e ValidationPipe. Channel.user_id identifica o único canal do criador. TypeORM usa migrations versionadas e synchronize desabilitado na API. Respeitar docker compose com DNS dos serviços na comunicação interna. O navegador exige endereço externo próprio para a assinatura.

## Testing Requirements

Em nestjs-project, testar limites e intervalos em unidades, persistência e mensageria com serviços reais e HTTP via Supertest. Repetir os testes em banco exclusivo, conferir isolamento de canais e processamento de arquivo inválido. Confirmar build, tsc e lint. A Fase 02 passou após correções de migrations, ambiente e tipagem.
