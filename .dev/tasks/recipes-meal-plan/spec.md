# Task: recipes-meal-plan
**Feature:** Food Recipes API — meal plan generation
**Goal:** Implement `POST /recipes/meal-plan` — generate a meal plan by selecting and scoring stored recipes against optional constraints.
**Branch:** feature/recipes-meal-plan

## Context

The food-recipes skill can generate a meal plan from the saved recipe collection. This task adds the meal-plan endpoint to the existing `routes/recipes.js` plugin. It selects recipes deterministically by scoring them against `preferIngredients`, filtering out `excludeIds`, and shuffling to fill the requested days × mealsPerDay slots.

## Acceptance Criteria

### POST /recipes/meal-plan

- [ ] Accepts body (all fields optional):
  ```json
  {
    "days": 7,
    "mealsPerDay": 1,
    "constraints": {
      "dietary": [],
      "excludeIds": [],
      "preferIngredients": []
    }
  }
  ```
- [ ] `days` defaults to `7`, max `14`
- [ ] `mealsPerDay` defaults to `1`, max `3`
- [ ] `constraints` defaults to `{ dietary: [], excludeIds: [], preferIngredients: [] }`
- [ ] Returns `400` with `{ error: "invalid_request" }` if `days` or `mealsPerDay` is out of range
- [ ] Has a Fastify schema

### Recipe selection logic
- [ ] Loads all stored recipes from the DB
- [ ] Filters out any recipe whose `id` is in `constraints.excludeIds`
- [ ] Scores each remaining recipe: `matchCount` = number of `constraints.preferIngredients` that appear (case-insensitive substring) in the recipe's `ingredients` array
- [ ] Sorts by score descending, then shuffles within equal-score groups (deterministic enough, not cryptographic)
- [ ] Selects the first `days × mealsPerDay` recipes from the sorted list
- [ ] If fewer recipes are available than needed, fills all slots with whatever is available (repeats allowed when pool is exhausted)
- [ ] `constraints.dietary` is accepted but not enforced in this task (field is stored for future use)

### Response
- [ ] Returns `200` with:
  ```json
  {
    "plan": [
      { "day": 1, "meals": [{ "id": "...", "title": "..." }] },
      { "day": 2, "meals": [{ "id": "...", "title": "..." }] }
    ]
  }
  ```
- [ ] `day` is a 1-based integer (not a day name string)
- [ ] `meals` array length equals `mealsPerDay`

### Tests (`tests/recipes-meal-plan.test.js`)
- [ ] Returns `200` with correct structure when recipes exist
- [ ] `plan` has `days` entries, each with `mealsPerDay` meals
- [ ] `excludeIds` correctly removes recipes from the pool
- [ ] `preferIngredients` places matching recipes earlier in the plan
- [ ] Empty recipe collection returns `200` with `plan` of empty `meals` arrays
- [ ] Fewer recipes than slots: plan is filled with available recipes (repeats)
- [ ] Out-of-range `days` or `mealsPerDay` returns `400`
- [ ] Auth: requests without a valid token return `401`

## Scope

**In scope:**
- `POST /recipes/meal-plan` added to `routes/recipes.js`
- Recipe scoring and selection logic (inline in route handler or thin private helper)
- Tests in `tests/recipes-meal-plan.test.js`

**Out of scope:**
- `dietary` constraint enforcement (field accepted, not filtered)
- Preventing duplicate recipes within a plan when pool is large enough
- Persisting generated meal plans
- Day-name formatting (use 1-based integers, not "Monday" etc.)

## Dependencies

- Depends on: `recipes-storage` (needs the DB table, `rowToRecipe`, and the plugin scaffold)
- Blocks: none (parallel to `recipes-extract`)

## Notes

- Selection logic is simple enough to live in the route handler — no need for a separate lib file unless it grows complex during implementation.
- Shuffle: a Fisher-Yates shuffle on the equal-score groups is sufficient.
- Reference for scoring logic: `references/food-recipes/scripts/search-recipes.js`.
- Auth is enforced via the existing `onRequest` hook — same as other routes in the plugin.
