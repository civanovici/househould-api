# Task: shopping-capabilities
**Feature:** Capabilities discovery endpoint
**Goal:** Implement `GET /shopping-lists/capabilities` so the skill can discover which optional backend features are available without hardcoding assumptions.
**Branch:** feature/shopping-capabilities

## Context

`api-definitions.md` section 13 defines an optional capabilities endpoint that publishes feature flags. The skill can use it to decide whether to attempt promotion, multi-list operations, idempotency, etc. It is low-risk and self-contained, making it a good final task once the core feature set is in place.

## Acceptance Criteria

- [ ] `GET /shopping-lists/capabilities` returns `200` with the following JSON (all boolean fields):
  ```json
  {
    "visibilities": ["shared", "private"],
    "supportsMultipleLists": true,
    "supportsDefaultLists": true,
    "supportsNotes": true,
    "supportsPrices": true,
    "supportsPromotion": true,
    "supportsIdempotency": false,
    "supportsAmbiguityResponses": true
  }
  ```
- [ ] `supportsIdempotency` is `false` until idempotency key deduplication is actually enforced (it is accepted but not enforced in prior tasks)
- [ ] The endpoint is protected by the auth hook (no `security: []` override)
- [ ] The endpoint has a Fastify schema with a response shape that matches the above
- [ ] The route is registered before `/:listId` in route order so `capabilities` is not treated as a list ID

## Scope

**In scope:**
- The single `GET /shopping-lists/capabilities` endpoint
- Static response (no DB queries needed)

**Out of scope:**
- Dynamic feature detection
- Versioning or content negotiation
- Any change to other endpoints

## Dependencies

- Depends on: shopping-multi-list (must exist for the route file to be in place)
- Blocks: none

## Notes

- This is the simplest task in the set — a single route returning a hardcoded object
- If idempotency deduplication is added later, update `supportsIdempotency` to `true` at that time
