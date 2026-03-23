# Task: shopping-item-actions
**Feature:** Item operations on named lists
**Goal:** Implement all item-level endpoints for a resolved list: add items, update item, remove item by ID, remove by text (with ambiguity detection), check, uncheck, and clear checked items.
**Branch:** feature/shopping-item-actions

## Context

Once the multi-list schema exists (shopping-multi-list), items must be managed within a specific list. The skill drives all item operations through the list-scoped endpoints defined in `api-definitions.md`. The current `PATCH /shopping/:id` and `DELETE /shopping/:id` routes were single-list; this task replaces them with list-scoped equivalents and adds the new text-based and bulk operations.

## Acceptance Criteria

### Add items
- [ ] `POST /shopping-lists/:listId/items` accepts `{ items: [{ text, note?, price? }], actor, idempotencyKey? }`
- [ ] Inserts all items atomically (use a transaction); records `added_by_sender_id` and `added_by_sender_name` from `actor`
- [ ] Returns `201` with `{ added: [...items], listSummary: { listId, uncheckedCount, checkedCount } }`
- [ ] Returns `404 list_not_found` for unknown `listId`

### Update item
- [ ] `PATCH /shopping-lists/:listId/items/:itemId` accepts `{ text?, note?, price?, actor }`
- [ ] Partial update: only supplied non-null fields are changed; `updated_at` is always refreshed
- [ ] Returns `200` with `{ updated: { id, text, checked, note, price } }`
- [ ] Returns `404 item_not_found` for unknown `itemId` on that list

### Remove item by ID
- [ ] `DELETE /shopping-lists/:listId/items/:itemId` deletes the item
- [ ] Returns `200` with `{ removed: { id, text }, listSummary: { listId, uncheckedCount, checkedCount } }`
- [ ] Returns `404 item_not_found` for unknown item

### Remove item by text
- [ ] `POST /shopping-lists/:listId/items/remove-by-text` accepts `{ text, actor, idempotencyKey? }`
- [ ] Case-insensitive exact match first; if no exact match, case-insensitive substring match
- [ ] Returns `200` with `{ removed: { id, text } }` on unique match
- [ ] Returns `409 ambiguous_item` with `{ error, matches: [{ id, text }] }` when more than one item matches
- [ ] Returns `404 item_not_found` when no match

### Check item
- [ ] `POST /shopping-lists/:listId/items/check` accepts `{ itemId?, text?, actor, idempotencyKey? }` (one of `itemId` or `text` required)
- [ ] Sets `checked = 1`, `checked_at = datetime('now')`, `updated_at = datetime('now')`
- [ ] Text-based check applies same ambiguity rules as remove-by-text
- [ ] Returns `200` with `{ updated: { id, text, checked: true, checkedAt } }`
- [ ] Returns `404 item_not_found` or `409 ambiguous_item` as appropriate

### Uncheck item
- [ ] `POST /shopping-lists/:listId/items/uncheck` accepts `{ itemId?, text?, actor, idempotencyKey? }`
- [ ] Sets `checked = 0`, `checked_at = NULL`, `updated_at = datetime('now')`
- [ ] Returns `200` with `{ updated: { id, text, checked: false, checkedAt: null } }`
- [ ] Returns `404 item_not_found` or `409 ambiguous_item` as appropriate

### Clear checked
- [ ] `POST /shopping-lists/:listId/clear-checked` accepts `{ actor, idempotencyKey? }`
- [ ] Deletes all items in the list where `checked = 1`
- [ ] Returns `200` with `{ clearedCount, listSummary: { listId, uncheckedCount, checkedCount } }`
- [ ] Returns `404 list_not_found` for unknown list

### General
- [ ] All endpoints return `404 list_not_found` when `:listId` does not exist
- [ ] All endpoints have Fastify schemas
- [ ] All prepared statements are at module top-level
- [ ] The static sub-path routes (`/items/remove-by-text`, `/items/check`, `/items/uncheck`, `clear-checked`) are registered before the parametric routes (`/items/:itemId`) so Fastify does not treat the static segment as a parameter

## Scope

**In scope:**
- All item-level endpoints listed above
- Ambiguity detection for text-based operations
- `listSummary` counts returned with mutating operations

**Out of scope:**
- List CRUD (covered by shopping-multi-list)
- List resolution (covered by shopping-list-management)
- Idempotency key deduplication (accept field, do not enforce replay prevention)
- Sorting or filtering items beyond unchecked-first ordering

## Dependencies

- Depends on: shopping-multi-list
- Blocks: none

## Notes

- Item `id` generation: use `'item_' || lower(hex(randomblob(8)))` in SQL or generate in JS before insert; be consistent with the list ID scheme chosen in shopping-multi-list
- `addedBy` in the response should be `{ senderId, senderName }` sourced from the stored columns, not the live request
- Text match for check/uncheck/remove-by-text must only search unchecked items for check, only checked items for uncheck, and all items for remove-by-text — document any edge case decisions
