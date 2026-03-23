import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Fastify from 'fastify'
import Database from 'better-sqlite3'
import shoppingRoutes from '../routes/shopping.js'

let app
let db

async function buildApp(database) {
  const instance = Fastify()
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
// Old single-list routes must be removed
// ---------------------------------------------------------------------------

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
