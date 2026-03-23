# Task: shopping-multi-list
**Feature:** Multi-list data model
**Goal:** Replace the single `shopping_items` table with a `shopping_lists` + `shopping_items` schema that supports multiple named lists with shared/private visibility, actor ownership, and default-list designation.
**Branch:** feature/shopping-multi-list

## Context

The current schema is a flat `shopping_items` table with no list concept. The API contract defined in `references/shopping-list/references/api-definitions.md` requires lists with IDs, slugs, titles, visibility (`shared`/`private`), an `isDefault` flag, and an owner reference for private lists. This task migrates the DB schema and implements the foundational list CRUD endpoints (`/shopping-lists`) that all item-level and resolution tasks depend on.

Item fields also need to change: `name` → `text`, add `note`, `price`, `checked_at`, `added_by_sender_id`, `added_by_sender_name`, `list_id` (foreign key). The existing `quantity` field is dropped (not part of the new spec).

## Acceptance Criteria

### Schema
- [ ] `shopping_lists` table exists with columns: `id` (TEXT PK, e.g. `list_<slug>`), `slug` (TEXT UNIQUE NOT NULL), `title` (TEXT NOT NULL), `visibility` (TEXT NOT NULL, `shared` or `private`), `is_default` (INTEGER DEFAULT 0), `owner_sender_id` (TEXT), `owner_sender_name` (TEXT), `created_at` (TEXT), `updated_at` (TEXT)
- [ ] `shopping_items` table is updated with columns: `id` (TEXT PK), `list_id` (TEXT NOT NULL, FK → `shopping_lists.id`), `text` (TEXT NOT NULL), `checked` (INTEGER DEFAULT 0), `note` (TEXT), `price` (TEXT), `checked_at` (TEXT), `added_by_sender_id` (TEXT), `added_by_sender_name` (TEXT), `created_at` (TEXT), `updated_at` (TEXT)
- [ ] A default shared list with `slug = 'household'`, `title = 'Household'`, `is_default = 1`, `visibility = 'shared'` is seeded on first run if no lists exist
- [ ] Migration handles the case where old `shopping_items` rows exist (either migrate them to the default list, or drop and recreate — document choice)

### Endpoints
- [ ] `GET /shopping-lists` returns `{ lists: [...] }` with `itemCounts.unchecked` and `itemCounts.checked` per list; supports optional query params `actorId`, `visibility`, `includeArchived` (stubbed if archiving not implemented)
- [ ] `POST /shopping-lists` creates a list; request body: `title`, `slug` (optional, derived from title if omitted), `visibility`, `makeDefault`, `actor`, `idempotencyKey`; response: `{ list: { id, slug, title, visibility, isDefault, owner, items: [] } }`
- [ ] `GET /shopping-lists/:listId` returns `{ list: { ...meta, items: [...] } }` with full item objects; supports `includeChecked` query param (default `true`)
- [ ] `PATCH /shopping-lists/:listId` updates `title`, `slug`, and/or `isDefault`; when `isDefault` is set to `true`, clears `is_default` on all other lists of the same visibility+owner; returns `{ list: { ... } }`
- [ ] All list endpoints return `404` with `{ error: 'list_not_found', message: '...' }` for unknown list IDs
- [ ] All list endpoints have Fastify schemas (used for Swagger)
- [ ] All prepared statements are at module top-level

### Backward compatibility
- [ ] The old `GET /shopping`, `POST /shopping`, `PATCH /shopping/:id`, `DELETE /shopping/:id`, `DELETE /shopping/checked` routes are **removed** from `routes/shopping.js` (they are replaced by the new endpoints in this and subsequent tasks)

## Scope

**In scope:**
- `shopping_lists` table and updated `shopping_items` schema
- Default household list seeding
- List CRUD: list, create, get, update-metadata
- Removing old single-list item routes

**Out of scope:**
- List resolution endpoint (`POST /shopping-lists/resolve`) — that is task shopping-list-management
- List promotion — that is task shopping-list-management
- Item operations (`POST .../items`, `PATCH .../items/:id`, `DELETE .../items/:id`) — that is task shopping-item-actions
- Check/uncheck/clear-checked item endpoints — that is task shopping-item-actions
- Idempotency key enforcement (accept and store the field, but deduplication logic is out of scope for this task)

## Dependencies

- Depends on: shopping-extract-plugin
- Blocks: shopping-list-management, shopping-item-actions, shopping-capabilities

## Notes

- IDs should be deterministic and stable: use `list_<slug>` for lists and `item_<ulid-or-uuid>` for items; document the choice
- Use only `db.prepare()` — never `db.exec()` for user data
- Slug uniqueness must be enforced at the DB level (UNIQUE constraint) and return a `400 validation_error` on conflict
- The `visibility` column should be enforced with a CHECK constraint: `CHECK(visibility IN ('shared', 'private'))`
