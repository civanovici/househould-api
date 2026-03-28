import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Fastify from 'fastify'
import swagger from '@fastify/swagger'
import Database from 'better-sqlite3'
import shoppingRoutes from '../routes/shopping.js'

let app
let db

async function buildApp(database, options = {}) {
  const instance = Fastify()
  if (options.withSwagger) {
    await instance.register(swagger, {
      openapi: {
        openapi: '3.0.0',
        info: { title: 'Test API', version: '1.0.0' },
      },
    })
  }
  instance.addHook('onRequest', (req, _reply, done) => {
    req.agent = 'test-agent'
    done()
  })
  await instance.register(shoppingRoutes, { db: database })
  await instance.ready()
  return instance
}

beforeEach(async () => {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  app = await buildApp(db)
})

afterEach(async () => {
  await app.close()
  db.close()
})

// ---------------------------------------------------------------------------
// Setup / schema assertions
// ---------------------------------------------------------------------------

describe('setup', () => {
  it('plugin registers and creates the shopping_lists table', async () => {
    await expect(app.ready()).resolves.not.toThrow()
    // The new plugin must create shopping_lists — if it doesn't exist the test fails
    const row = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='shopping_lists'")
      .get()
    expect(row).toBeDefined()
    expect(row.name).toBe('shopping_lists')
  })

  it('creates shopping_lists table on startup', () => {
    const row = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='shopping_lists'")
      .get()
    expect(row).toBeDefined()
  })

  it('creates shopping_items table with list_id column', () => {
    const row = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='shopping_items'")
      .get()
    expect(row).toBeDefined()

    const cols = db.prepare('PRAGMA table_info(shopping_items)').all()
    const names = cols.map((c) => c.name)

    expect(names).toContain('list_id')
    expect(names).toContain('text')
    // old single-list columns must be gone
    expect(names).not.toContain('name')
    expect(names).not.toContain('quantity')
  })

  it('shopping_items has all expected new columns', () => {
    const cols = db.prepare('PRAGMA table_info(shopping_items)').all()
    const names = cols.map((c) => c.name)
    expect(names).toContain('id')
    expect(names).toContain('list_id')
    expect(names).toContain('text')
    expect(names).toContain('checked')
    expect(names).toContain('note')
    expect(names).toContain('price')
    expect(names).toContain('checked_at')
    expect(names).toContain('added_by_sender_id')
    expect(names).toContain('added_by_sender_name')
    expect(names).toContain('created_at')
    expect(names).toContain('updated_at')
  })

  it('shopping_lists has all expected columns', () => {
    const cols = db.prepare('PRAGMA table_info(shopping_lists)').all()
    const names = cols.map((c) => c.name)
    expect(names).toContain('id')
    expect(names).toContain('slug')
    expect(names).toContain('title')
    expect(names).toContain('visibility')
    expect(names).toContain('is_default')
    expect(names).toContain('owner_sender_id')
    expect(names).toContain('owner_sender_name')
    expect(names).toContain('created_at')
    expect(names).toContain('updated_at')
  })

  it('seeds a default household list on first run', () => {
    const list = db
      .prepare("SELECT * FROM shopping_lists WHERE slug = 'household'")
      .get()
    expect(list).toBeDefined()
    expect(list.id).toBe('list_household')
    expect(list.is_default).toBe(1)
    expect(list.visibility).toBe('shared')
    expect(list.title).toBe('Household')
  })

  it('does not duplicate the seed list on second plugin registration', async () => {
    const app2 = await buildApp(db)
    const rows = db
      .prepare("SELECT * FROM shopping_lists WHERE slug = 'household'")
      .all()
    expect(rows).toHaveLength(1)
    await app2.close()
  })
})

// ---------------------------------------------------------------------------
// GET /shopping-lists
// ---------------------------------------------------------------------------

describe('GET /shopping-lists', () => {
  it('returns 200 with a lists array', async () => {
    const res = await app.inject({ method: 'GET', url: '/shopping-lists' })
    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body).toHaveProperty('lists')
    expect(Array.isArray(body.lists)).toBe(true)
  })

  it('returns the seeded household list with correct shape', async () => {
    const res = await app.inject({ method: 'GET', url: '/shopping-lists' })
    const { lists } = JSON.parse(res.body)
    expect(lists).toHaveLength(1)

    const list = lists[0]
    expect(list.id).toBe('list_household')
    expect(list.slug).toBe('household')
    expect(list.title).toBe('Household')
    expect(list.visibility).toBe('shared')
    expect(list.isDefault).toBe(true)
    expect(list.owner).toBeNull()
    expect(list).toHaveProperty('itemCounts')
    expect(list.itemCounts.unchecked).toBe(0)
    expect(list.itemCounts.checked).toBe(0)
    expect(list).toHaveProperty('createdAt')
    expect(list).toHaveProperty('updatedAt')
  })

  it('itemCounts reflects mixed checked/unchecked items', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_a', 'list_household', 'milk', 0)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_b', 'list_household', 'eggs', 1)"
    ).run()

    const res = await app.inject({ method: 'GET', url: '/shopping-lists' })
    const { lists } = JSON.parse(res.body)
    expect(lists[0].itemCounts.unchecked).toBe(1)
    expect(lists[0].itemCounts.checked).toBe(1)
  })

  it('itemCounts shows zero for a list with no items', async () => {
    const res = await app.inject({ method: 'GET', url: '/shopping-lists' })
    const { lists } = JSON.parse(res.body)
    expect(lists[0].itemCounts.unchecked).toBe(0)
    expect(lists[0].itemCounts.checked).toBe(0)
  })

  it('returns multiple lists when more than one exists', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default) VALUES ('list_costco', 'costco', 'Costco', 'shared', 0)"
    ).run()

    const res = await app.inject({ method: 'GET', url: '/shopping-lists' })
    const { lists } = JSON.parse(res.body)
    expect(lists.length).toBeGreaterThanOrEqual(2)
  })

  it('filters by visibility=shared returns only shared lists', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id) VALUES ('list_private1', 'private-one', 'Private One', 'private', 0, 'user_1')"
    ).run()

    const res = await app.inject({ method: 'GET', url: '/shopping-lists?visibility=shared' })
    expect(res.statusCode).toBe(200)
    const { lists } = JSON.parse(res.body)
    expect(lists.length).toBeGreaterThanOrEqual(1)
    expect(lists.every((l) => l.visibility === 'shared')).toBe(true)
  })

  it('filters by visibility=private returns only private lists', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id) VALUES ('list_private1', 'private-one', 'Private One', 'private', 0, 'user_1')"
    ).run()

    const res = await app.inject({ method: 'GET', url: '/shopping-lists?visibility=private' })
    expect(res.statusCode).toBe(200)
    const { lists } = JSON.parse(res.body)
    expect(lists.length).toBeGreaterThanOrEqual(1)
    expect(lists.every((l) => l.visibility === 'private')).toBe(true)
  })

  it('private list response has owner object with senderId and senderName', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id, owner_sender_name) VALUES ('list_pvt', 'pvt', 'Private', 'private', 0, 'user_99', 'Bob')"
    ).run()

    const res = await app.inject({ method: 'GET', url: '/shopping-lists?visibility=private' })
    const { lists } = JSON.parse(res.body)
    const pvt = lists.find((l) => l.id === 'list_pvt')
    expect(pvt).toBeDefined()
    expect(pvt.owner).toEqual({ senderId: 'user_99', senderName: 'Bob' })
  })

  it('accepts includeArchived param without error (stubbed)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/shopping-lists?includeArchived=true',
    })
    expect(res.statusCode).toBe(200)
  })

  it('filters private lists by actorId while still including shared lists', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id) VALUES ('list_private1', 'private-one', 'Private One', 'private', 0, 'user_1')"
    ).run()
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id) VALUES ('list_private2', 'private-two', 'Private Two', 'private', 0, 'user_2')"
    ).run()

    const res = await app.inject({ method: 'GET', url: '/shopping-lists?actorId=user_1' })
    expect(res.statusCode).toBe(200)
    const { lists } = JSON.parse(res.body)
    expect(lists.find((list) => list.id === 'list_household')).toBeDefined()
    expect(lists.find((list) => list.id === 'list_private1')).toBeDefined()
    expect(lists.find((list) => list.id === 'list_private2')).toBeUndefined()
  })

  it('adding a second list does not remove the household list from results', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default) VALUES ('list_extra', 'extra', 'Extra', 'shared', 0)"
    ).run()

    const res = await app.inject({ method: 'GET', url: '/shopping-lists' })
    const { lists } = JSON.parse(res.body)
    const household = lists.find((l) => l.id === 'list_household')
    expect(household).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// POST /shopping-lists
// ---------------------------------------------------------------------------

describe('POST /shopping-lists', () => {
  it('creates a shared list and returns 201 with the list object', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco', visibility: 'shared' },
    })
    expect(res.statusCode).toBe(201)
    const { list } = JSON.parse(res.body)
    expect(list.id).toBe('list_costco')
    expect(list.slug).toBe('costco')
    expect(list.title).toBe('Costco')
    expect(list.visibility).toBe('shared')
    expect(list.isDefault).toBe(false)
    expect(list.owner).toBeNull()
    expect(list.items).toEqual([])
  })

  it('accepts an explicit slug and uses it verbatim', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco Run', slug: 'costco-run', visibility: 'shared' },
    })
    expect(res.statusCode).toBe(201)
    const { list } = JSON.parse(res.body)
    expect(list.slug).toBe('costco-run')
    expect(list.id).toBe('list_costco-run')
    expect(list.title).toBe('Costco Run')
  })

  it('derives slug: "Weekly Shop" → "weekly-shop"', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Weekly Shop', visibility: 'shared' },
    })
    expect(res.statusCode).toBe(201)
    const { list } = JSON.parse(res.body)
    expect(list.slug).toBe('weekly-shop')
  })

  it('derives slug: "My Grocery List" → "my-grocery-list"', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'My Grocery List', visibility: 'shared' },
    })
    expect(res.statusCode).toBe(201)
    const { list } = JSON.parse(res.body)
    expect(list.slug).toBe('my-grocery-list')
  })

  it('derives slug: special chars stripped — "Costco!!" → "costco"', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco!!', visibility: 'shared' },
    })
    expect(res.statusCode).toBe(201)
    const { list } = JSON.parse(res.body)
    expect(list.slug).toBe('costco')
  })

  it('derives slug: surrounding whitespace trimmed — "  spaces  " → "spaces"', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: '  spaces  ', visibility: 'shared' },
    })
    expect(res.statusCode).toBe(201)
    const { list } = JSON.parse(res.body)
    expect(list.slug).toBe('spaces')
  })

  it('sets isDefault=true and clears other shared lists when makeDefault=true', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco', visibility: 'shared', makeDefault: true },
    })
    expect(res.statusCode).toBe(201)
    const { list } = JSON.parse(res.body)
    expect(list.isDefault).toBe(true)

    const household = db
      .prepare("SELECT is_default FROM shopping_lists WHERE slug='household'")
      .get()
    expect(household.is_default).toBe(0)
  })

  it('makeDefault on a private list does not clear another owners private default', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id, owner_sender_name) VALUES ('list_private_default_bob', 'private-default-bob', 'Bob Default', 'private', 1, 'user_2', 'Bob')"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: {
        title: 'Alice Private',
        visibility: 'private',
        makeDefault: true,
        actor: { senderId: 'user_1', senderName: 'Alice' },
      },
    })
    expect(res.statusCode).toBe(201)

    const bobDefault = db
      .prepare("SELECT is_default FROM shopping_lists WHERE id='list_private_default_bob'")
      .get()
    expect(bobDefault.is_default).toBe(1)
  })

  it('does not affect other lists when makeDefault is omitted', async () => {
    await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco', visibility: 'shared' },
    })

    const household = db
      .prepare("SELECT is_default FROM shopping_lists WHERE slug='household'")
      .get()
    expect(household.is_default).toBe(1)
  })

  it('stores actor fields for private lists and returns owner object', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: {
        title: 'My Personal',
        visibility: 'private',
        actor: { senderId: 'user_1', senderName: 'Alice' },
      },
    })
    expect(res.statusCode).toBe(201)
    const { list } = JSON.parse(res.body)
    expect(list.visibility).toBe('private')
    expect(list.owner).toEqual({ senderId: 'user_1', senderName: 'Alice' })
  })

  it('returns 400 validation_error when slug conflicts with seeded household list', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Another Household', slug: 'household', visibility: 'shared' },
    })
    expect(res.statusCode).toBe(400)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('validation_error')
  })

  it('returns 400 validation_error on duplicate slug (second identical request)', async () => {
    await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco', visibility: 'shared' },
    })

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco Again', slug: 'costco', visibility: 'shared' },
    })
    expect(res.statusCode).toBe(400)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('validation_error')
    expect(typeof body.message).toBe('string')
  })

  it('returns 400 when title is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { visibility: 'shared' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('returns 400 when visibility is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('returns 400 when visibility is an invalid value', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco', visibility: 'public' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('response items array is empty on creation', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Farmers Market', visibility: 'shared' },
    })
    expect(res.statusCode).toBe(201)
    const { list } = JSON.parse(res.body)
    expect(Array.isArray(list.items)).toBe(true)
    expect(list.items).toHaveLength(0)
  })

  it('new list is visible in subsequent GET /shopping-lists', async () => {
    await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'New List', visibility: 'shared' },
    })

    const res = await app.inject({ method: 'GET', url: '/shopping-lists' })
    const { lists } = JSON.parse(res.body)
    const found = lists.find((l) => l.slug === 'new-list')
    expect(found).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// POST /shopping-lists/resolve
// ---------------------------------------------------------------------------

describe('POST /shopping-lists/resolve', () => {
  it('returns the default shared list when no hint is provided', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/resolve',
      payload: {
        visibility: 'shared',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.list.id).toBe('list_household')
    expect(body.list.visibility).toBe('shared')
    expect(body.resolution).toEqual({ mode: 'default', matchedBy: 'visibility' })
  })

  it('returns the actors private default list when visibility=private and no hint is provided', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id, owner_sender_name) VALUES ('list_private_alice', 'alice-private', 'Alice Private', 'private', 1, 'user_1', 'Alice')"
    ).run()
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id, owner_sender_name) VALUES ('list_private_bob', 'bob-private', 'Bob Private', 'private', 1, 'user_2', 'Bob')"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/resolve',
      payload: {
        visibility: 'private',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.list.id).toBe('list_private_alice')
    expect(body.list.owner).toEqual({ senderId: 'user_1', senderName: 'Alice' })
    expect(body.resolution).toEqual({ mode: 'default', matchedBy: 'visibility' })
  })

  it('falls back to the first matching shared list when no shared default exists', async () => {
    db.prepare("UPDATE shopping_lists SET is_default = 0 WHERE id = 'list_household'").run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/resolve',
      payload: {
        visibility: 'shared',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.list.id).toBe('list_household')
  })

  it('resolves by exact list id before any other hint matching', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default) VALUES ('list_costco', 'warehouse', 'Weekend Run', 'shared', 0)"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/resolve',
      payload: {
        visibility: 'shared',
        listHint: 'list_costco',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.list.id).toBe('list_costco')
    expect(body.resolution).toEqual({ mode: 'hint', matchedBy: 'id' })
  })

  it('resolves by case-insensitive slug when id does not match', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default) VALUES ('list_costco', 'costco-run', 'Weekend Run', 'shared', 0)"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/resolve',
      payload: {
        visibility: 'shared',
        listHint: 'COSTCO-RUN',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.list.id).toBe('list_costco')
    expect(body.resolution).toEqual({ mode: 'hint', matchedBy: 'slug' })
  })

  it('resolves by case-insensitive title when id and slug do not match', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default) VALUES ('list_trip', 'trip-supplies', 'Trip Supplies', 'shared', 0)"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/resolve',
      payload: {
        visibility: 'shared',
        listHint: 'TRIP SUPPLIES',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.list.id).toBe('list_trip')
    expect(body.resolution).toEqual({ mode: 'named', matchedBy: 'title' })
  })

  it('does not resolve another actors private list by hint', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id, owner_sender_name) VALUES ('list_secret_trip', 'secret-trip', 'Secret Trip', 'private', 0, 'user_2', 'Bob')"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/resolve',
      payload: {
        visibility: 'private',
        listHint: 'secret-trip',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('list_not_found')
  })

  it('returns 409 ambiguous_list when multiple non-default title matches exist', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default) VALUES ('list_costco_a', 'costco-a', 'Costco', 'shared', 0)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default) VALUES ('list_costco_b', 'costco-b', 'Costco', 'shared', 0)"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/resolve',
      payload: {
        visibility: 'shared',
        listHint: 'Costco',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(409)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('ambiguous_list')
    expect(body.matches).toHaveLength(2)
    expect(body.matches.map((match) => match.id).sort()).toEqual(['list_costco_a', 'list_costco_b'])
  })

  it('returns 404 list_not_found when no list can be resolved', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/resolve',
      payload: {
        visibility: 'private',
        actor: { channel: 'whatsapp', senderId: 'user_missing', senderName: 'Missing User' },
      },
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('list_not_found')
    expect(typeof body.message).toBe('string')
  })

  it('uses the static /resolve route rather than treating resolve as a listId', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/resolve',
      payload: {
        visibility: 'shared',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body).toHaveProperty('resolution')
    expect(body).not.toHaveProperty('error')
  })
})

// ---------------------------------------------------------------------------
// POST /shopping-lists/:listId/items
// ---------------------------------------------------------------------------

describe('POST /shopping-lists/:listId/items', () => {
  it('adds multiple items atomically and returns listSummary', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items',
      payload: {
        items: [
          { text: 'Milk', note: '2%', price: '4.50' },
          { text: 'Eggs' },
        ],
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(201)
    const body = JSON.parse(res.body)
    expect(body.added).toHaveLength(2)
    expect(body.added[0].text).toBe('Milk')
    expect(body.added[0].note).toBe('2%')
    expect(body.added[0].price).toBe('4.50')
    expect(body.added[0].addedBy).toEqual({ senderId: 'user_1', senderName: 'Alice' })
    expect(body.added[1].text).toBe('Eggs')
    expect(body.listSummary).toEqual({ listId: 'list_household', uncheckedCount: 2, checkedCount: 0 })
  })

  it('returns 404 list_not_found for unknown listId', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_missing/items',
      payload: {
        items: [{ text: 'Milk' }],
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('list_not_found')
  })

  it('leaves the list unchanged when the batch payload is invalid', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items',
      payload: {
        items: [{ text: 'Milk' }, {}],
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(400)
    const count = db.prepare("SELECT COUNT(*) AS cnt FROM shopping_items WHERE list_id = 'list_household'").get()
    expect(count.cnt).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// PATCH /shopping-lists/:listId/items/:itemId
// ---------------------------------------------------------------------------

describe('PATCH /shopping-lists/:listId/items/:itemId', () => {
  it('updates only supplied fields and refreshes updatedAt', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked, note, price) VALUES ('item_milk', 'list_household', 'Milk', 0, '2%', '4.50')"
    ).run()
    const before = db.prepare("SELECT updated_at, checked FROM shopping_items WHERE id = 'item_milk'").get()

    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household/items/item_milk',
      payload: { text: 'Oat Milk', actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' } },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.updated.id).toBe('item_milk')
    expect(body.updated.text).toBe('Oat Milk')
    expect(body.updated.note).toBe('2%')
    expect(body.updated.price).toBe('4.50')
    expect(body.updated.checked).toBe(false)

    const after = db.prepare("SELECT updated_at, checked FROM shopping_items WHERE id = 'item_milk'").get()
    expect(after.checked).toBe(before.checked)
    expect(after.updated_at).not.toBe(before.updated_at)
  })

  it('returns 400 when actor is missing', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_actor', 'list_household', 'Milk', 0)"
    ).run()

    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household/items/item_actor',
      payload: { text: 'Oat Milk' },
    })

    expect(res.statusCode).toBe(400)
  })

  it('returns 404 item_not_found when the item does not exist on that list', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household/items/item_missing',
      payload: { text: 'Nope', actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' } },
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('item_not_found')
  })

  it('does not update an item through the wrong listId', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default) VALUES ('list_costco', 'costco', 'Costco', 'shared', 0)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_costco', 'list_costco', 'Bulk Rice', 0)"
    ).run()

    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household/items/item_costco',
      payload: { text: 'Wrong List', actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' } },
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('item_not_found')

    const row = db.prepare("SELECT text FROM shopping_items WHERE id = 'item_costco'").get()
    expect(row.text).toBe('Bulk Rice')
  })
})

// ---------------------------------------------------------------------------
// DELETE /shopping-lists/:listId/items/:itemId
// ---------------------------------------------------------------------------

describe('DELETE /shopping-lists/:listId/items/:itemId', () => {
  it('deletes the item and returns listSummary', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_delete', 'list_household', 'Milk', 0)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_checked', 'list_household', 'Eggs', 1)"
    ).run()

    const res = await app.inject({
      method: 'DELETE',
      url: '/shopping-lists/list_household/items/item_delete',
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.removed).toEqual({ id: 'item_delete', text: 'Milk' })
    expect(body.listSummary).toEqual({ listId: 'list_household', uncheckedCount: 0, checkedCount: 1 })

    const row = db.prepare("SELECT * FROM shopping_items WHERE id = 'item_delete'").get()
    expect(row).toBeUndefined()
  })

  it('returns 404 item_not_found for an unknown item', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: '/shopping-lists/list_household/items/item_missing',
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('item_not_found')
  })
})

// ---------------------------------------------------------------------------
// POST /shopping-lists/:listId/items/remove-by-text
// ---------------------------------------------------------------------------

describe('POST /shopping-lists/:listId/items/remove-by-text', () => {
  it('removes an exact case-insensitive match before considering substring matches', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_exact', 'list_household', 'Milk', 0)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_substring', 'list_household', 'Almond Milk', 0)"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/remove-by-text',
      payload: {
        text: 'milk',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.removed).toEqual({ id: 'item_exact', text: 'Milk' })
  })

  it('falls back to a unique case-insensitive substring match when there is no exact match', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_oat', 'list_household', 'Oat Milk', 0)"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/remove-by-text',
      payload: {
        text: 'oat',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.removed).toEqual({ id: 'item_oat', text: 'Oat Milk' })
  })

  it('returns 409 ambiguous_item when multiple substring matches exist', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_a', 'list_household', 'Oat Milk', 0)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_b', 'list_household', 'Almond Milk', 0)"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/remove-by-text',
      payload: {
        text: 'milk',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(409)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('ambiguous_item')
    expect(body.matches.map((match) => match.id).sort()).toEqual(['item_a', 'item_b'])
  })

  it('returns 404 item_not_found when no text match exists', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/remove-by-text',
      payload: {
        text: 'missing',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('item_not_found')
  })
})

// ---------------------------------------------------------------------------
// POST /shopping-lists/:listId/items/check and /uncheck
// ---------------------------------------------------------------------------

describe('POST /shopping-lists/:listId/items/check', () => {
  it('checks an item by itemId and sets checkedAt', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_check', 'list_household', 'Milk', 0)"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/check',
      payload: {
        itemId: 'item_check',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.updated.id).toBe('item_check')
    expect(body.updated.text).toBe('Milk')
    expect(body.updated.checked).toBe(true)
    expect(body.updated.checkedAt).toEqual(expect.any(String))
  })

  it('checks an item by text using exact match before substring matches', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_check_exact', 'list_household', 'Milk', 0)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_check_sub', 'list_household', 'Almond Milk', 0)"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/check',
      payload: {
        text: 'milk',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.updated.id).toBe('item_check_exact')
    expect(body.updated.checked).toBe(true)
  })

  it('returns 409 ambiguous_item when multiple unchecked text matches exist for check', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_check_a', 'list_household', 'Oat Milk', 0)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_check_b', 'list_household', 'Almond Milk', 0)"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/check',
      payload: {
        text: 'milk',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(409)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('ambiguous_item')
  })

  it('returns 404 item_not_found when itemId is missing for check', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/check',
      payload: {
        itemId: 'item_missing',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('item_not_found')
  })

  it('returns 400 when neither itemId nor text is provided for check', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/check',
      payload: {
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(400)
  })
})

describe('POST /shopping-lists/:listId/items/uncheck', () => {
  it('unchecks an item by itemId and clears checkedAt', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked, checked_at) VALUES ('item_uncheck', 'list_household', 'Milk', 1, '2026-03-23 10:00:00')"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/uncheck',
      payload: {
        itemId: 'item_uncheck',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.updated.id).toBe('item_uncheck')
    expect(body.updated.checked).toBe(false)
    expect(body.updated.checkedAt).toBeNull()
  })

  it('unchecks an item by text using only checked items', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked, checked_at) VALUES ('item_uncheck_exact', 'list_household', 'Milk', 1, '2026-03-23 10:00:00')"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_uncheck_skip', 'list_household', 'Almond Milk', 0)"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/uncheck',
      payload: {
        text: 'milk',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.updated.id).toBe('item_uncheck_exact')
    expect(body.updated.checked).toBe(false)
  })

  it('returns 409 ambiguous_item when multiple checked text matches exist for uncheck', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked, checked_at) VALUES ('item_uncheck_a', 'list_household', 'Oat Milk', 1, '2026-03-23 10:00:00')"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked, checked_at) VALUES ('item_uncheck_b', 'list_household', 'Almond Milk', 1, '2026-03-23 10:00:00')"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/uncheck',
      payload: {
        text: 'milk',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(409)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('ambiguous_item')
  })

  it('returns 404 item_not_found when checked text match does not exist for uncheck', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_unchecked_only', 'list_household', 'Milk', 0)"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/uncheck',
      payload: {
        text: 'milk',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('item_not_found')
  })
})

// ---------------------------------------------------------------------------
// POST /shopping-lists/:listId/clear-checked
// ---------------------------------------------------------------------------

describe('POST /shopping-lists/:listId/clear-checked', () => {
  it('clears checked items and returns listSummary', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_keep', 'list_household', 'Milk', 0)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_clear_a', 'list_household', 'Eggs', 1)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_clear_b', 'list_household', 'Bread', 1)"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/clear-checked',
      payload: {
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.clearedCount).toBe(2)
    expect(body.listSummary).toEqual({ listId: 'list_household', uncheckedCount: 1, checkedCount: 0 })
  })

  it('returns 404 list_not_found for an unknown list when clearing checked items', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_missing/clear-checked',
      payload: {
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('list_not_found')
  })

  it('uses the static /items/remove-by-text route rather than treating remove-by-text as an itemId', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/remove-by-text',
      payload: {
        text: 'missing',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('item_not_found')
  })

  it('uses the static /items/check route rather than treating check as an itemId', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/check',
      payload: {
        itemId: 'missing',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('item_not_found')
  })

  it('uses the static /items/uncheck route rather than treating uncheck as an itemId', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/items/uncheck',
      payload: {
        itemId: 'missing',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('item_not_found')
  })

  it('uses the static /clear-checked route rather than treating clear-checked as a listId subresource parameter', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/clear-checked',
      payload: {
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect([200, 404]).toContain(res.statusCode)
    const body = JSON.parse(res.body)
    expect(body.error).not.toBe('item_not_found')
  })
})

// ---------------------------------------------------------------------------
// GET /shopping-lists/capabilities
// ---------------------------------------------------------------------------

describe('GET /shopping-lists/capabilities', () => {
  it('returns the supported shopping capabilities object', async () => {
    const res = await app.inject({ method: 'GET', url: '/shopping-lists/capabilities' })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body).toEqual({
      visibilities: ['shared', 'private'],
      supportsMultipleLists: true,
      supportsDefaultLists: true,
      supportsNotes: true,
      supportsPrices: true,
      supportsPromotion: true,
      supportsIdempotency: false,
      supportsAmbiguityResponses: true,
    })
  })

  it('uses the static /shopping-lists/capabilities route rather than treating capabilities as a listId', async () => {
    const res = await app.inject({ method: 'GET', url: '/shopping-lists/capabilities' })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body).toHaveProperty('supportsPromotion', true)
    expect(body).not.toHaveProperty('list')
  })
})

// ---------------------------------------------------------------------------
// GET /shopping-lists/:listId
// ---------------------------------------------------------------------------

describe('GET /shopping-lists/:listId', () => {
  it('returns 200 with the household list by id', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/shopping-lists/list_household',
    })
    expect(res.statusCode).toBe(200)
    const { list } = JSON.parse(res.body)
    expect(list.id).toBe('list_household')
    expect(list.slug).toBe('household')
    expect(list.title).toBe('Household')
    expect(list.isDefault).toBe(true)
  })

  it('response includes an items array (empty when no items exist)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/shopping-lists/list_household',
    })
    const { list } = JSON.parse(res.body)
    expect(Array.isArray(list.items)).toBe(true)
    expect(list.items).toHaveLength(0)
  })

  it('returns full item shape including addedBy, note, price, checkedAt', async () => {
    db.prepare(
      `INSERT INTO shopping_items
        (id, list_id, text, checked, note, price, added_by_sender_id, added_by_sender_name)
        VALUES ('item_001', 'list_household', 'milk', 0, 'full fat', null, 'user_1', 'Alice')`
    ).run()

    const res = await app.inject({
      method: 'GET',
      url: '/shopping-lists/list_household',
    })
    const { list } = JSON.parse(res.body)
    expect(list.items).toHaveLength(1)

    const item = list.items[0]
    expect(item.id).toBe('item_001')
    expect(item.text).toBe('milk')
    expect(item.checked).toBe(false)
    expect(item.note).toBe('full fat')
    expect(item.price).toBeNull()
    expect(item.addedBy).toEqual({ senderId: 'user_1', senderName: 'Alice' })
    expect(item).toHaveProperty('createdAt')
    expect(item).toHaveProperty('updatedAt')
    expect(item).toHaveProperty('checkedAt')
  })

  it('item with no addedBy fields has addedBy=null', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_x', 'list_household', 'bread', 0)"
    ).run()

    const res = await app.inject({
      method: 'GET',
      url: '/shopping-lists/list_household',
    })
    const { list } = JSON.parse(res.body)
    const item = list.items[0]
    expect(item.addedBy).toBeNull()
  })

  it('item checked=1 in DB maps to checked=true in response', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_chk', 'list_household', 'eggs', 1)"
    ).run()

    const res = await app.inject({
      method: 'GET',
      url: '/shopping-lists/list_household',
    })
    const { list } = JSON.parse(res.body)
    expect(list.items[0].checked).toBe(true)
  })

  it('includes both checked and unchecked items by default', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_a', 'list_household', 'milk', 0)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_b', 'list_household', 'eggs', 1)"
    ).run()

    const res = await app.inject({
      method: 'GET',
      url: '/shopping-lists/list_household',
    })
    const { list } = JSON.parse(res.body)
    expect(list.items).toHaveLength(2)
  })

  it('excludes checked items when includeChecked=false', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_a', 'list_household', 'milk', 0)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_b', 'list_household', 'eggs', 1)"
    ).run()

    const res = await app.inject({
      method: 'GET',
      url: '/shopping-lists/list_household?includeChecked=false',
    })
    const { list } = JSON.parse(res.body)
    expect(list.items).toHaveLength(1)
    expect(list.items[0].text).toBe('milk')
  })

  it('includes checked items when includeChecked=true is explicit', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_a', 'list_household', 'milk', 0)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_b', 'list_household', 'eggs', 1)"
    ).run()

    const res = await app.inject({
      method: 'GET',
      url: '/shopping-lists/list_household?includeChecked=true',
    })
    const { list } = JSON.parse(res.body)
    expect(list.items).toHaveLength(2)
  })

  it('returns 404 with error=list_not_found for unknown listId', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/shopping-lists/list_nope',
    })
    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('list_not_found')
    expect(typeof body.message).toBe('string')
  })

  it('items array correctly partitions into checked and unchecked', async () => {
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('ia', 'list_household', 'milk', 0)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('ib', 'list_household', 'eggs', 0)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('ic', 'list_household', 'butter', 1)"
    ).run()

    const res = await app.inject({
      method: 'GET',
      url: '/shopping-lists/list_household',
    })
    const { list } = JSON.parse(res.body)
    expect(list.items.filter((i) => !i.checked)).toHaveLength(2)
    expect(list.items.filter((i) => i.checked)).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------
// PATCH /shopping-lists/:listId
// ---------------------------------------------------------------------------

describe('PATCH /shopping-lists/:listId', () => {
  it('updates title only, leaving slug unchanged', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household',
      payload: { title: 'Our House' },
    })
    expect(res.statusCode).toBe(200)
    const { list } = JSON.parse(res.body)
    expect(list.title).toBe('Our House')
    expect(list.slug).toBe('household')
  })

  it('updates slug only, leaving title unchanged', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household',
      payload: { slug: 'home' },
    })
    expect(res.statusCode).toBe(200)
    const { list } = JSON.parse(res.body)
    expect(list.slug).toBe('home')
    expect(list.title).toBe('Household')
  })

  it('updates visibility', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household',
      payload: { visibility: 'private' },
    })
    expect(res.statusCode).toBe(200)
    const { list } = JSON.parse(res.body)
    expect(list.visibility).toBe('private')
  })

  it('sets isDefault=true and clears isDefault on other lists of the same visibility', async () => {
    await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco', visibility: 'shared' },
    })

    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_costco',
      payload: { isDefault: true },
    })
    expect(res.statusCode).toBe(200)
    const { list } = JSON.parse(res.body)
    expect(list.isDefault).toBe(true)

    const household = db
      .prepare("SELECT is_default FROM shopping_lists WHERE id='list_household'")
      .get()
    expect(household.is_default).toBe(0)
  })

  it('PATCH isDefault on a private list does not clear another owners private default', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id, owner_sender_name) VALUES ('list_alice', 'alice', 'Alice', 'private', 0, 'user_1', 'Alice')"
    ).run()
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id, owner_sender_name) VALUES ('list_bob', 'bob', 'Bob', 'private', 1, 'user_2', 'Bob')"
    ).run()

    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_alice',
      payload: { isDefault: true },
    })
    expect(res.statusCode).toBe(200)

    const bobDefault = db
      .prepare("SELECT is_default FROM shopping_lists WHERE id='list_bob'")
      .get()
    expect(bobDefault.is_default).toBe(1)
  })

  it('response does NOT include an items array', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household',
      payload: { title: 'Renamed' },
    })
    expect(res.statusCode).toBe(200)
    const { list } = JSON.parse(res.body)
    expect(list).not.toHaveProperty('items')
  })

  it('response includes required list metadata fields', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household',
      payload: { title: 'Renamed' },
    })
    expect(res.statusCode).toBe(200)
    const { list } = JSON.parse(res.body)
    expect(list).toHaveProperty('id')
    expect(list).toHaveProperty('slug')
    expect(list).toHaveProperty('title')
    expect(list).toHaveProperty('visibility')
    expect(list).toHaveProperty('isDefault')
  })

  it('PATCH with empty body is a no-op returning 200 with current state', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household',
      payload: {},
    })
    expect(res.statusCode).toBe(200)
    const { list } = JSON.parse(res.body)
    expect(list.id).toBe('list_household')
    expect(list.slug).toBe('household')
    expect(list.title).toBe('Household')
  })

  it('returns 404 with error=list_not_found for unknown listId', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_nope',
      payload: { title: 'Ghost' },
    })
    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('list_not_found')
    expect(typeof body.message).toBe('string')
  })

  it('returns 400 validation_error when patching slug conflicts with another existing list', async () => {
    await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco', visibility: 'shared' },
    })

    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household',
      payload: { slug: 'costco' },
    })
    expect(res.statusCode).toBe(400)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('validation_error')
  })

  it('persists title update — subsequent GET reflects the change', async () => {
    await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household',
      payload: { title: 'Updated Title' },
    })

    const res = await app.inject({
      method: 'GET',
      url: '/shopping-lists/list_household',
    })
    const { list } = JSON.parse(res.body)
    expect(list.title).toBe('Updated Title')
  })
})

// ---------------------------------------------------------------------------
// POST /shopping-lists/:listId/promote
// ---------------------------------------------------------------------------

describe('POST /shopping-lists/:listId/promote', () => {
  it('promotes a private list to shared and clears owner fields', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id, owner_sender_name) VALUES ('list_trip', 'trip', 'Trip', 'private', 0, 'user_1', 'Alice')"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_trip/promote',
      payload: {
        targetVisibility: 'shared',
        title: 'Trip Supplies',
        slug: 'trip-supplies',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.sourceList).toEqual({ id: 'list_trip', visibility: 'private' })
    expect(body.list.id).toBe('list_trip')
    expect(body.list.slug).toBe('trip-supplies')
    expect(body.list.title).toBe('Trip Supplies')
    expect(body.list.visibility).toBe('shared')
    expect(body.list.owner).toBeNull()
  })

  it('makeDefault=true on promote clears other shared defaults but keeps unrelated private defaults', async () => {
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default) VALUES ('list_house', 'house', 'House', 'shared', 1)"
    ).run()
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id, owner_sender_name) VALUES ('list_private_trip', 'trip-private', 'Trip Private', 'private', 0, 'user_1', 'Alice')"
    ).run()
    db.prepare(
      "INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id, owner_sender_name) VALUES ('list_private_bob', 'bob-default', 'Bob Default', 'private', 1, 'user_2', 'Bob')"
    ).run()

    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_private_trip/promote',
      payload: {
        targetVisibility: 'shared',
        makeDefault: true,
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(200)
    const promoted = db.prepare("SELECT visibility, is_default FROM shopping_lists WHERE id='list_private_trip'").get()
    const sharedDefault = db.prepare("SELECT is_default FROM shopping_lists WHERE id='list_house'").get()
    const privateBob = db.prepare("SELECT is_default FROM shopping_lists WHERE id='list_private_bob'").get()
    expect(promoted.visibility).toBe('shared')
    expect(promoted.is_default).toBe(1)
    expect(sharedDefault.is_default).toBe(0)
    expect(privateBob.is_default).toBe(1)
  })

  it('rejects promoting a list that is already shared', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_household/promote',
      payload: {
        targetVisibility: 'shared',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(400)
  })

  it('returns 404 list_not_found when promoting an unknown list', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists/list_missing/promote',
      payload: {
        targetVisibility: 'shared',
        actor: { channel: 'whatsapp', senderId: 'user_1', senderName: 'Alice' },
      },
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('list_not_found')
    expect(typeof body.message).toBe('string')
  })
})

// ---------------------------------------------------------------------------
// Old single-list routes must be removed
// ---------------------------------------------------------------------------

describe('OpenAPI schemas', () => {
  it('documents list routes with response schemas and POST idempotencyKey', async () => {
    const swaggerApp = await buildApp(db, { withSwagger: true })
    const doc = swaggerApp.swagger()
    const listCollection = doc.paths['/shopping-lists']
    const listDetail = doc.paths['/shopping-lists/{listId}']
    const resolveRoute = doc.paths['/shopping-lists/resolve']
    const capabilitiesRoute = doc.paths['/shopping-lists/capabilities']
    const promoteRoute = doc.paths['/shopping-lists/{listId}/promote']
    const addItemsRoute = doc.paths['/shopping-lists/{listId}/items']
    const itemDetailRoute = doc.paths['/shopping-lists/{listId}/items/{itemId}']
    const removeByTextRoute = doc.paths['/shopping-lists/{listId}/items/remove-by-text']
    const checkRoute = doc.paths['/shopping-lists/{listId}/items/check']
    const uncheckRoute = doc.paths['/shopping-lists/{listId}/items/uncheck']
    const clearCheckedRoute = doc.paths['/shopping-lists/{listId}/clear-checked']

    expect(listCollection.get.responses['200']).toBeDefined()
    expect(listCollection.post.responses['201']).toBeDefined()
    expect(listCollection.post.requestBody.content['application/json'].schema.properties.idempotencyKey).toBeDefined()
    expect(resolveRoute).toBeDefined()
    expect(resolveRoute.post.responses['200']).toBeDefined()
    expect(resolveRoute.post.requestBody.content['application/json'].schema.properties.actor).toBeDefined()
    expect(capabilitiesRoute).toBeDefined()
    expect(capabilitiesRoute.get.responses['200']).toBeDefined()
    const capabilitiesSchema = capabilitiesRoute.get.responses['200'].content['application/json'].schema
    expect(capabilitiesSchema.properties.supportsIdempotency).toBeDefined()
    expect(capabilitiesSchema.properties.supportsPromotion).toBeDefined()
    expect(capabilitiesSchema.properties.supportsAmbiguityResponses).toBeDefined()
    expect(capabilitiesSchema.properties.visibilities).toBeDefined()
    expect(promoteRoute).toBeDefined()
    expect(promoteRoute.post.responses['200']).toBeDefined()
    expect(promoteRoute.post.requestBody.content['application/json'].schema.properties.idempotencyKey).toBeDefined()
    expect(addItemsRoute).toBeDefined()
    expect(addItemsRoute.post.responses['201']).toBeDefined()
    expect(addItemsRoute.post.requestBody.content['application/json'].schema.properties.actor).toBeDefined()
    expect(addItemsRoute.post.requestBody.content['application/json'].schema.properties.idempotencyKey).toBeDefined()
    expect(itemDetailRoute).toBeDefined()
    expect(itemDetailRoute.patch.responses['200']).toBeDefined()
    expect(itemDetailRoute.delete.responses['200']).toBeDefined()
    expect(itemDetailRoute.patch.requestBody.content['application/json'].schema.properties.actor).toBeDefined()
    expect(removeByTextRoute).toBeDefined()
    expect(removeByTextRoute.post.responses['200']).toBeDefined()
    expect(removeByTextRoute.post.responses['409']).toBeDefined()
    expect(removeByTextRoute.post.requestBody.content['application/json'].schema.properties.idempotencyKey).toBeDefined()
    expect(checkRoute).toBeDefined()
    expect(checkRoute.post.responses['200']).toBeDefined()
    expect(checkRoute.post.responses['409']).toBeDefined()
    expect(checkRoute.post.requestBody.content['application/json'].schema.properties.idempotencyKey).toBeDefined()
    expect(uncheckRoute).toBeDefined()
    expect(uncheckRoute.post.responses['200']).toBeDefined()
    expect(uncheckRoute.post.responses['409']).toBeDefined()
    expect(uncheckRoute.post.requestBody.content['application/json'].schema.properties.idempotencyKey).toBeDefined()
    expect(clearCheckedRoute).toBeDefined()
    expect(clearCheckedRoute.post.responses['200']).toBeDefined()
    expect(clearCheckedRoute.post.requestBody.content['application/json'].schema.properties.idempotencyKey).toBeDefined()
    expect(listDetail.get.responses['200']).toBeDefined()
    expect(listDetail.patch.responses['200']).toBeDefined()

    await swaggerApp.close()
  })
})

describe('old single-list routes removed', () => {
  it('GET /shopping returns 404 (route removed)', async () => {
    const res = await app.inject({ method: 'GET', url: '/shopping' })
    expect(res.statusCode).toBe(404)
  })

  it('POST /shopping returns 404 (route removed)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping',
      payload: { name: 'milk' },
    })
    expect(res.statusCode).toBe(404)
  })

  it('PATCH /shopping/:id returns 404 with Fastify route-not-found (route removed)', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping/1',
      payload: { checked: true },
    })
    expect(res.statusCode).toBe(404)
    // Fastify's own route-not-found body — distinguishes from app-level 404
    const body = JSON.parse(res.body)
    expect(body.message).toMatch(/Route.*not found/i)
  })

  it('DELETE /shopping/:id returns 404 with Fastify route-not-found (route removed)', async () => {
    const res = await app.inject({ method: 'DELETE', url: '/shopping/1' })
    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.message).toMatch(/Route.*not found/i)
  })

  it('DELETE /shopping/checked returns 404 (route removed)', async () => {
    const res = await app.inject({ method: 'DELETE', url: '/shopping/checked' })
    expect(res.statusCode).toBe(404)
  })
})
