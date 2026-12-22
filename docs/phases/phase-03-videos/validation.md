---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-21T20:40:08-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-21T20:34:38-03:00"
issues: []
advisories: []
---

# phase-03-videos — Validation

> Primeira validação em 19/12/2026 (status `clean` após uma iteração com `plan-resolve`). Revalidada em 21/12/2026 contra o `context.md` reformatado e a revisão de TD-02; o achado da revisão (validade das URLs sem renovação) entrou como decisão faltante resolvida abaixo.

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None — UI de vídeo fora do escopo da fase (ver `context.md`, Non-UI / Deferred Capabilities)._

## Resolved Issues

- **Dependency Gap — bibliotecas sem referência (19/12/2026).** A primeira passagem não tinha versões nem APIs confirmadas. Resolvido pelo `plan-resolve`: consulta ao Context7 registrada em [library-refs.md](library-refs.md); BullMQ fixado na série 5 (5.81.5) e AWS SDK v3 em 3.1194.0.
- **Inherited Constraint Conflict — assinatura vinculada ao host (19/12/2026).** A regra do Compose exige nomes de serviço (`minio:9000`), mas a URL pré-assinada é usada pelo cliente fora da rede e o host faz parte da assinatura. Resolvido em TD-02: cliente interno em `minio:9000` e cliente separado só para assinar com `S3_PUBLIC_ENDPOINT`; nos testes, ambos apontam para `minio:9000`.
- **Ambiguity — queda entre storage e banco (19/12/2026).** A conclusão do multipart e a transição no banco não são atômicas. Resolvido em TD-01/TD-05: repetição consulta `HeadObject` após `NoSuchUpload`, atualização condicional no banco e evento mantido na própria linha PROCESSING (outbox).
- **Inherited Constraint Conflict — rate limiting por IP (19/12/2026).** O `ThrottlerGuard` global (10/min) bloquearia uma assinatura por parte. Resolvido: todas as partes assinadas em uma chamada; limites próprios para consulta (120/min) e entrega (600/min).
- **Missing Decision — validade das URLs de parte (21/12/2026).** O plano não definia o que acontece quando as URLs (3600 s) vencem antes do fim de um envio de 10 GB. Resolvido na revisão de TD-02: `POST /videos/{id}/parts` reassina só as partes pendentes (dono, DRAFT), validade configurável por `S3_PART_URL_EXPIRES_SECONDS`.
