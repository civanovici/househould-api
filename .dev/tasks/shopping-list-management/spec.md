# Task: shopping-list-management
**Feature:** List resolution and promotion
**Goal:** Implement the `POST /shopping-lists/resolve` endpoint for default/named list resolution and the `POST /shopping-lists/:listId/promote` endpoint for promoting a private list to shared.
**Branch:** feature/shopping-list-management

## Context

The shopping-list skill relies on the backend to resolve which list a chat command should target, rather than having the skill invent list IDs locally. This task adds two endpoints that implement the resolution rules from `api-definitions.md`: a resolve endpoint that accepts actor metadata plus optional visibility and hint, and a promote endpoint that converts a private list to shared. Both endpoints are required by the skill's operating model.

## Acceptance Criteria

### Resolve endpoint
- [ ] `POST /shopping-lists/resolve` accepts body: `{ visibility, listHint, actor: { channel, senderId, senderName? } }`
- [ ] Resolution order: (1) match by `listHint` against `id`, then `slug`, then `title` (case-insensitive); (2) if no hint, find the list where `visibility` matches and `is_default = 1` (for private lists, additionally match `owner_sender_id = actor.senderId`); (3) if no default exists, return the first matching list
- [ ] Returns `200` with `{ list: { id, slug, title, visibility, isDefault, owner }, resolution: { mode, matchedBy } }`
- [ ] Returns `404` with `{ error: 'list_not_found', message: '...' }` when no list can be resolved
- [ ] Returns `409` with `{ error: 'ambiguous_list', message: '...', matches: [...] }` when more than one list matches a non-default hint and none is marked default
- [ ] Has a Fastify schema

### Promote endpoint
- [ ] `POST /shopping-lists/:listId/promote` accepts body: `{ targetVisibility, title?, slug?, makeDefault?, actor, idempotencyKey? }`
- [ ] Promotes the list by setting `visibility = targetVisibility`; optionally updates `title` and `slug` from request body if provided
- [ ] Clears `owner_sender_id` and `owner_sender_name` when promoting to `shared`
- [ ] If `makeDefault` is `true`, sets `is_default = 1` and clears it on other lists of the same visibility
- [ ] Returns `200` with `{ sourceList: { id, visibility: 'private' }, list: { id, slug, title, visibility, isDefault, owner } }`
- [ ] Returns `404` with `{ error: 'list_not_found', message: '...' }` for unknown list IDs
- [ ] Has a Fastify schema
- [ ] All prepared statements are at module top-level

## Scope

**In scope:**
- `POST /shopping-lists/resolve`
- `POST /shopping-lists/:listId/promote`
- Resolution logic (visibility + hint + actor + default-list fallback)
- Ambiguity detection for hint-based resolution

**Out of scope:**
- Item-level operations
- Default-list reassignment beyond what `makeDefault` triggers
- Archiving
- Idempotency key deduplication (accept the field, store it, do not enforce replay prevention)

## Dependencies

- Depends on: shopping-multi-list
- Blocks: none (shopping-item-actions can proceed in parallel once shopping-multi-list is done)

## Notes

- The `/resolve` endpoint must be registered before `/:listId` in route order so Fastify does not treat `resolve` as a `listId` path parameter
- Private list resolution must scope to the actor's `senderId` — one actor's private default should never resolve for a different actor
- The `resolution.mode` field in the response should be one of: `default`, `hint`, `named`
