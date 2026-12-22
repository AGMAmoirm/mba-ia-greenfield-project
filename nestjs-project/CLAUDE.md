# CLAUDE.md

## Environment Startup Verification

**Default behavior:** starting the environment means starting **only infrastructure services** (database, mail, etc.) — **never** start the NestJS application server unless the user explicitly asks to run/serve the project (e.g., "rode o projeto", "suba o servidor", "run the app").

After starting infrastructure, always confirm the containers are up before proceeding:

```bash
docker compose ps   # all services must show status "running"
```

Then verify each infrastructure service is actually ready to accept connections — not just running:

- **PostgreSQL:** `docker compose exec db pg_isready -U streamtube` — expect `accepting connections`
- **Redis (Phase 03):** `docker compose exec redis redis-cli ping` — expect `PONG`
- **MinIO (Phase 03):** `docker compose ps minio` — expect `healthy` (the healthcheck calls `/minio/health/live`)

> **Phase 03 note.** Since Phase 03, `compose.yaml` also defines `nestjs-api` (runs migrations on `streamtube_test` and `streamtube`, then the compiled `dist/main.js`) and `worker` (`dist/videos/worker.js`). `docker compose up -d --build --wait` therefore starts the compiled API and worker together with the infrastructure — this is what the evaluator runs. The rule above still applies to the **dev server** (`start:dev`): never start it unless explicitly asked.

Only start the NestJS dev server (`npm run start:dev`) when the user **explicitly** asks to run the application — never as part of "start the environment".

## Development Environment

This project runs inside Docker. Always use the container for development:

```bash
# Start containers
docker compose up -d

# Install dependencies (first time only)
docker compose exec nestjs-api npm install

# Run the dev server (watch mode)
docker compose exec nestjs-api npm run start:dev
```

Services:
- `nestjs-api` — NestJS API, port `3000` in the network, published on the host as `127.0.0.1:${API_PORT:-8404}`
- `db` — PostgreSQL 17, port `5432`, database `streamtube`, user/password `streamtube` (Jest uses `streamtube_test`, created by `init-test.sql`)
- `mailpit` — SMTP `1025`, Web UI published as `127.0.0.1:${MAIL_PORT_HTTP:-8405}`
- `minio` — S3-compatible storage, `minio:9000` in the network, published as `127.0.0.1:${STORAGE_PORT:-9404}` (Phase 03)
- `redis` — BullMQ backend, `redis:6379` in the network only (Phase 03)
- `worker` — video worker (BullMQ consumer + FFmpeg), no ports (Phase 03)

The API and worker run the compiled `dist/` baked into the image by `Dockerfile.dev`; `src/` and `test/` are bind-mounted only so Jest, `tsc`, lint and `migration:generate` see the working tree. After changing code, rebuild with `docker compose up -d --build --wait`. Because the compiled API already listens on port 3000 inside `nestjs-api`, a `start:dev` in the same container needs another `PORT`.

All verification and teardown commands run on the **host machine**:

```bash
# Verify NestJS is running (expect 200 + "Hello World!")
curl http://127.0.0.1:8404

# Verify PostgreSQL is ready (runs inside the db container)
docker compose exec db pg_isready -U streamtube

# Check container logs
docker compose logs nestjs-api
docker compose logs db

# Tear down the entire environment
docker compose down
```

## Commands

**Strict rule:** every `npm`, `npx`, `node`, `tsc`, and test command runs **inside the container**, never on the host. Running on the host causes env-var divergence (`DB_HOST` resolves to `localhost` instead of the Compose service), uses a different Node version, and produces results that do not reflect what runs in CI/prod.

### Container-only commands (always prefix with `docker compose exec nestjs-api`)

```bash
npm run start:dev                        # Dev server with hot-reload
npm run build                            # Compile to dist/
npm run start:prod                       # Run compiled build

npm test                                 # Unit + integration tests
npm run test:watch                       # Unit tests in watch mode
npm run test:cov                         # Coverage report
npm run test:e2e                         # End-to-end tests (always with --runInBand)

npx tsc --noEmit                         # Type-check (required before declaring a task done)
npm run lint                             # ESLint with auto-fix
npm run format                           # Prettier formatting
```

### Host-only commands (Docker / connectivity probes)

```bash
docker compose ps
docker compose logs nestjs-api
docker compose exec db pg_isready -U streamtube
curl http://127.0.0.1:8404
```

### Test execution

Integration and e2e suites share a single test database. They **must** be run with `--runInBand`:

```bash
docker compose exec nestjs-api npm test -- --runInBand
docker compose exec nestjs-api npm run test:e2e -- --runInBand
```

Parallel execution causes FK violations, deadlocks, and cross-suite contamination because suites truncate or seed shared tables concurrently.

During active development, run only the tests related to the file being changed (`npm test -- path/to/file.spec.ts`). Before declaring a task done, run the full suite — see the global `CLAUDE.md` → "Definition of Done (Technical)".

## Long-running Processes

Commands that never exit (dev server, watch modes) must be run in background in the Bash tool — otherwise the agent blocks indefinitely waiting for the process to return.

This applies to: `start:dev`, `start:prod`, `test:watch`, and any other persistent process.

## Test Type Selection

Choose the suffix by what the test really does, not by where the code under test lives. The suffix is a contract that drives Jest config (`testRegex`, parallelism), CI steps, and reader expectations.

| Suffix                  | Purpose                                                              | DB / external I/O | Location                     |
|-------------------------|----------------------------------------------------------------------|-------------------|------------------------------|
| `*.spec.ts`             | **Unit** — pure logic, all collaborators mocked                      | Forbidden         | Next to the source file      |
| `*.integration-spec.ts` | **Integration** — exercises real DB, real repositories, real modules | Required          | Next to the source file      |
| `*.e2e-spec.ts`         | **End-to-end** — full HTTP cycle via `supertest`                     | Required          | `nestjs-project/test/`       |

A test that constructs a `TypeOrmModule.forRoot`, opens a connection, or hits the `db` service **must** be `*.integration-spec.ts`, never `*.spec.ts`. A test that boots the full Nest application and makes HTTP calls **must** be `*.e2e-spec.ts`.

Conventions for **how to write** each kind of test (mocking patterns, AAA structure, override strategies for global guards, etc.) live in `.claude/rules/nestjs-testing.md` and load when you edit a test file.

## Jest Configuration

These settings are required in `package.json` (jest config) and `test/jest-e2e.json` for the project's tests to work correctly:

- `setupFiles: ["<rootDir>/../test/setup.cjs"]` — loads `dotenv/config` (without it `.env` is not loaded inside the Jest process and `DB_HOST`, `JWT_SECRET`, etc. fall back to undefined or to the host's `localhost`, breaking container-to-container DNS) and, since Phase 03, isolates tests: database `streamtube_test`, bucket `streamtube-test`, queue `videos-test` and the in-network S3 endpoint for presigned URLs.
- `testRegex: '.*\\.(spec|integration-spec)\\.ts$'` — covers both unit (`*.spec.ts`) and integration (`*.integration-spec.ts`) suffixes.

Do not add new test-file suffixes; if a new test type is needed, update the regex deliberately.

## Environment File Conventions

`.env` is parsed by both Docker Compose and `dotenv` — values containing shell-special characters (`<`, `>`, `|`, `&`, spaces) **must be quoted** or rewritten:

```dotenv
# Wrong — the unquoted angle brackets are shell redirection syntax and break parsing
MAIL_FROM=StreamTube <noreply@streamtube.local>

# Right — quote the value
MAIL_FROM="StreamTube <noreply@streamtube.local>"
```

Whenever possible, prefer storing only the bare address in `.env` and composing display names in code (e.g., in `mail.config.ts`) so the file stays shell-safe.

## Build Assets

`tsc` (and therefore `nest build`) only emits compiled `.ts` files to `dist/`. Any non-TypeScript runtime asset — Handlebars templates (`.hbs`), JSON fixtures, static config files, etc. — must be declared in `nest-cli.json` under `compilerOptions.assets` (with `watchAssets: true` for dev). Without that, the file exists in `src/` but is missing in `dist/` and runtime fails only after build.

## Architecture

NestJS with standard module structure. Source lives in `src/`, compiled output in `dist/`.

- Each domain feature gets its own module (e.g., `UsersModule`, `VideosModule`) registered in `AppModule`
- Controllers handle HTTP routing; Services hold business logic; both are scoped to their module

## Code Conventions

- **TypeScript:** `nodenext` module resolution, `ES2023` target, `strictNullChecks` on, `noImplicitAny` off
- **Decorators:** `emitDecoratorMetadata` + `experimentalDecorators` enabled — required for NestJS DI
- **Prettier:** single quotes, trailing commas everywhere
- **ESLint:** `no-explicit-any` allowed; `no-floating-promises` and `no-unsafe-argument` are warnings

## REST Conventions

This is a RESTful API. All endpoints must follow standard REST conventions — correct HTTP methods, proper status codes, plural resource nouns, and consistent URL structure. Details are enforced via rules on controller files.

## Phase 03 — Videos (upload, processing, delivery)

Plan and progress: `docs/phases/phase-03-videos/`. Decisions: `docs/decisions/technical-decisions-phase-03-videos.md`.

### Module `src/videos/`

| File | Responsibility |
|------|----------------|
| `videos.controller.ts` (`VideosController`) | JWT-protected: `POST /videos`, `POST /videos/:id/parts`, `POST /videos/:id/complete`, `GET /videos/:id` |
| `video-delivery.controller.ts` (`VideoDeliveryController`) | `@Public()`: `GET /videos/:id/stream` (Range → 200/206/416), `/download`, `/thumbnail` — READY only |
| `videos.service.ts` (`VideosService`) | Draft creation, part re-signing, idempotent completion (DRAFT → PROCESSING), owner-only status |
| `video-delivery.service.ts` (`VideoDeliveryService`) | READY lookup, Range resolution (`byte-range.util.ts`), storage reads |
| `video-storage.service.ts` (`VideoStorageService`) | S3 adapter: multipart, presigning with the public endpoint, part verification, objects |
| `video-processor.service.ts` (`VideoProcessorService`) | Worker side: outbox dispatch to BullMQ, consumer (ffprobe/ffmpeg via `media-probe.ts`), draft expiration |
| `worker.ts` | Entry point of the `worker` container (`node dist/videos/worker.js`) |
| `entities/video.entity.ts`, `dto/*.dto.ts`, `exceptions/video.exceptions.ts`, `videos.constants.ts` | Model, API contracts, domain errors, limits and job contract |

Migrations: `1797700000000-CreateVideos` (table `videos`, FK to `channels` with `ON DELETE CASCADE`) and `1797895352545-AddVideoUpdatedAt` (generated by `migration:generate`).

### Flow

1. `POST /videos {title, size}` → DRAFT row + S3 multipart; returns `partSize` (64 MiB), `expiresIn` and one presigned PUT URL per part. The client uploads straight to MinIO; the API never receives the bytes.
2. If URLs expire before the upload ends, `POST /videos/:id/parts` (owner, DRAFT) returns fresh URLs only for the parts not yet stored with the expected size.
3. `POST /videos/:id/complete` checks parts/ETags/sizes, completes the upload, checks the object size and moves DRAFT → PROCESSING with a conditional update. The PROCESSING row is the outbox entry; repeating the call is safe.
4. The worker scans PROCESSING rows every 1.5 s and publishes job `process` (`{videoId}`, `jobId = videoId`, 3 attempts, exponential backoff) to the BullMQ queue `VIDEO_QUEUE_NAME`. The consumer downloads the original, runs ffprobe/ffmpeg, uploads `{objectKey}.jpg` and writes READY or ERROR (`INVALID_VIDEO`, `PROCESSING_FAILED`). DRAFTs older than 24 h become ERROR `UPLOAD_EXPIRED` (multipart aborted; one failing item does not block the others).

### Configuration

`src/config/storage.config.ts` (`S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_USER`, `S3_PASSWORD`, `S3_PART_URL_EXPIRES_SECONDS`) and `src/config/queue.config.ts` (`REDIS_HOST`, `REDIS_PORT`, `VIDEO_QUEUE_NAME`), validated by Joi in `env.validation.ts`. Inside the network use `minio:9000` and `redis`; `S3_PUBLIC_ENDPOINT` (`http://127.0.0.1:9404`) is only for URLs signed for the external client — the host is part of the signature.

### Demo client

`demo.mjs` is a host-side **demonstration/rehearsal script** (not an application container): it registers and confirms an account, uploads a generated MP4 in parts straight to MinIO (re-signing via `/parts` if a URL is refused), waits for READY and checks thumbnail, Range and the SHA-256 of the download. `node demo.mjs --10gb` rehearses the 10 GB limit.

### OpenAPI

Controllers carry `@nestjs/swagger` decorators; regenerate the contract with `docker compose exec nestjs-api npm run openapi:export` and copy it out (`docker compose cp nestjs-api:/home/node/app/openapi.json ./openapi.json`), since only `src/` and `test/` are mounted. The export runs through `ts-node`, so request DTO properties inferred by the Swagger CLI plugin (Phase 02 DTOs and `CreateVideoDto`) appear empty in `openapi.json`; response DTOs use explicit `@ApiProperty`.

