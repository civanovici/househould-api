# Async Recipe Extraction Queue With Swagger-First Documentation

## Summary
Replace synchronous `POST /recipes/extract` with a durable async job system stored in SQLite. The route should validate, normalize the source URL, dedupe against existing jobs, enqueue work, and return immediately with a job id. Clients then poll job detail or job list endpoints for progress, pause/failure state, and final output. OpenClaw reads Swagger, so the API contract and schemas must be updated as part of the feature.

## Locked Decisions
- No duplicate jobs for the same normalized URL.
- Duplicate submissions return the existing job.
- Caption selection is dynamic from discovered tracks, not hardcoded languages.
- Remote Whisper host `192.168.0.122` is preferred.
- If Whisper is unavailable, jobs pause and resume only through a dedicated endpoint.
- Successful jobs may either save a recipe or only return extraction output, controlled by `persist`.
- Old sync extraction code/tests are removed.
- Swagger/OpenAPI docs must fully describe the new async behavior.

## API
- `POST /recipes/extract`
  - Input: `url`, optional `sourceType`, optional `persist` boolean default `true`
  - Response: `202 Accepted`
  - Returns: `jobId`, `status`, `progress`, `stage`, `url`, `sourceType`, `persist`
  - Duplicate submissions return the existing job instead of creating another.
- `GET /recipes/extract-jobs/:id`
  - Returns full job state: `status`, `stage`, `progress`, timestamps, `recipeId`, `result`, `error`, `events`
- `GET /recipes/extract-jobs`
  - List endpoint for OpenClaw with filters: `status`, `sourceType`, `agent`, `limit`, `offset`
- `POST /recipes/extract-jobs/resume-paused`
  - Requeues paused Whisper jobs after the remote Whisper host is healthy

## SQLite
Create `recipe_extraction_jobs`:
- `id TEXT PRIMARY KEY`
- `normalized_url TEXT NOT NULL`
- `original_url TEXT NOT NULL`
- `source_type TEXT NOT NULL`
- `persist INTEGER NOT NULL`
- `agent TEXT`
- `status TEXT NOT NULL`
- `stage TEXT NOT NULL`
- `progress INTEGER NOT NULL`
- `attempts INTEGER NOT NULL DEFAULT 0`
- `recipe_id TEXT NULL`
- `result_json TEXT NULL`
- `error_json TEXT NULL`
- `events_json TEXT NOT NULL`
- `pause_reason TEXT NULL`
- `created_at TEXT NOT NULL`
- `started_at TEXT NULL`
- `updated_at TEXT NOT NULL`
- `finished_at TEXT NULL`

Use a unique key on dedupe identity so the same normalized URL and persistence mode do not create duplicates.

## Logging
- Every job stage emits runtime structured logs and durable job events.
- Each log/event includes `jobId`, `reqId` when available, `stage`, `progress`, timestamp, and compact summary fields.
- Worker logs must not depend on a live request context.

## Execution Process
For every task:
1. Write a RED test suite.
2. Run tests and confirm failure for the intended reason.
3. Implement the minimum code to go GREEN.
4. Run targeted tests.
5. Perform a code review against the requirement and best practices.
6. Implement review recommendations/refactor while staying green.
7. Rerun tests.
8. Commit changes.
9. Move to the next task.

## Tasks
1. Save this plan and implement job storage plus enqueue-only route.
2. Add job detail/list endpoints and Swagger schemas.
3. Add worker loop and durable job lifecycle.
4. Implement async website extraction.
5. Move extraction logging to durable job events.
6. Rework caption extraction to dynamic track selection.
7. Rework Whisper with remote health probe, pause, and resume.
8. Integrate OCR fallback into the worker.
9. Remove obsolete sync extraction code and stale tests.
10. Add a curated regression harness using `persist=false`.
