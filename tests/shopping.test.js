import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Fastify from 'fastify'
import Database from 'better-sqlite3'
import shoppingRoutes from '../routes/shopping.js'

// ---------------------------------------------------------------------------
// Shared setup helpers
// ---------------------------------------------------------------------------

const SHOPPING_DDL = `
  CREATE TABLE IF NOT EXISTS shopping_items (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    quantity   TEXT,
    checked    INTEGER NOT NULL DEFAULT 0,
    created_at TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT    NOT NULL DEFAULT (datetime('now'))
  )
`

function buildAuthBypassApp(db) {
  const app = Fastify()
  // Bypass real auth — just stamp req.agent so routes don't 401
  app.addHook('onRequest', (req, _reply, done) => {
    req.agent = 'test-agent'
    done()
  })
  return app
}

function realAuthHook(validTokens) {
  // Mirrors the shape of the hook in index.js
  return (req, reply, done) => {
    if (req.url === '/health' || req.url.startsWith('/docs')) return done()
    const token = (req.headers['authorization'] ?? '').replace('Bearer ', '')
    const agent = validTokens[token]
    if (!agent) {
      reply.code(401).send({ error: 'Unauthorized' })
      return
    }
    req.agent = agent
    done()
  }
}

let app
let db

beforeEach(async () => {
  db = new Database(':memory:')
  db.pragma('journal_mode = WAL')
  db.exec(SHOPPING_DDL)

  app = buildAuthBypassApp(db)
  await app.register(shoppingRoutes, { db })
  await app.ready()
})

afterEach(async () => {
  await app.close()
  db.close()
})

// ---------------------------------------------------------------------------
// Helper: insert a row directly into the DB
// ---------------------------------------------------------------------------
function insertItem(db, { name, quantity = null, checked = 0 } = {}) {
  const stmt = db.prepare(
    'INSERT INTO shopping_items (name, quantity, checked) VALUES (?, ?, ?)'
  )
  const info = stmt.run(name, quantity, checked)
  return db.prepare('SELECT * FROM shopping_items WHERE id = ?').get(info.lastInsertRowid)
}

// ---------------------------------------------------------------------------
// GET /shopping
// ---------------------------------------------------------------------------

describe('GET /shopping', () => {
  it('returns empty array when no items exist', async () => {
    const res = await app.inject({ method: 'GET', url: '/shopping' })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body)).toEqual([])
  })

  it('returns all items as an array', async () => {
    insertItem(db, { name: 'Milk' })
    insertItem(db, { name: 'Eggs' })

    const res = await app.inject({ method: 'GET', url: '/shopping' })
    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body).toHaveLength(2)
  })

  it('returns items ordered unchecked first, newest first within each group', async () => {
    // Insert in a specific order and check the response ordering
    insertItem(db, { name: 'OlderUnchecked', checked: 0 })
    insertItem(db, { name: 'CheckedItem',   checked: 1 })
    insertItem(db, { name: 'NewerUnchecked', checked: 0 })

    const res = await app.inject({ method: 'GET', url: '/shopping' })
    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)

    // All unchecked items come before checked items
    const checkedIndex    = body.findIndex(i => i.checked === 1)
    const uncheckedIndex  = body.findIndex(i => i.checked === 0)
    expect(uncheckedIndex).toBeLessThan(checkedIndex)

    // Among unchecked, newest (highest id / latest created_at) comes first
    const uncheckedItems = body.filter(i => i.checked === 0)
    expect(uncheckedItems[0].name).toBe('NewerUnchecked')
    expect(uncheckedItems[1].name).toBe('OlderUnchecked')
  })

  it('returns items with the correct shape', async () => {
    insertItem(db, { name: 'Butter', quantity: '250g' })

    const res = await app.inject({ method: 'GET', url: '/shopping' })
    const [item] = JSON.parse(res.body)

    expect(item).toHaveProperty('id')
    expect(item).toHaveProperty('name', 'Butter')
    expect(item).toHaveProperty('quantity', '250g')
    expect(item).toHaveProperty('checked')
    expect(item).toHaveProperty('created_at')
    expect(item).toHaveProperty('updated_at')
  })
})

// ---------------------------------------------------------------------------
// POST /shopping
// ---------------------------------------------------------------------------

describe('POST /shopping', () => {
  it('adds an item and returns 201 with the created item', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping',
      payload: { name: 'Tomatoes', quantity: '6' },
    })

    expect(res.statusCode).toBe(201)
    const body = JSON.parse(res.body)
    expect(body).toHaveProperty('id')
    expect(body.name).toBe('Tomatoes')
    expect(body.quantity).toBe('6')
    expect(body.checked).toBe(0)
    expect(body).toHaveProperty('created_at')
    expect(body).toHaveProperty('updated_at')
  })

  it('trims whitespace from name', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping',
      payload: { name: '  Bread  ' },
    })

    expect(res.statusCode).toBe(201)
    const body = JSON.parse(res.body)
    expect(body.name).toBe('Bread')
  })

  it('stores quantity as null when omitted', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping',
      payload: { name: 'Salt' },
    })

    expect(res.statusCode).toBe(201)
    const body = JSON.parse(res.body)
    expect(body.quantity).toBeNull()
  })

  it('rejects missing name with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping',
      payload: { quantity: '2' },
    })

    expect(res.statusCode).toBe(400)
  })

  it('rejects empty string name with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping',
      payload: { name: '' },
    })

    expect(res.statusCode).toBe(400)
  })

  it('rejects whitespace-only name with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping',
      payload: { name: '   ' },
    })

    expect(res.statusCode).toBe(400)
  })

  it('persists the item so it appears in a subsequent GET', async () => {
    await app.inject({
      method: 'POST',
      url: '/shopping',
      payload: { name: 'Cheese' },
    })

    const res = await app.inject({ method: 'GET', url: '/shopping' })
    const body = JSON.parse(res.body)
    expect(body.some(i => i.name === 'Cheese')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// PATCH /shopping/:id
// ---------------------------------------------------------------------------

describe('PATCH /shopping/:id', () => {
  it('updates only name when only name provided', async () => {
    const item = insertItem(db, { name: 'OldName', quantity: '3' })

    const res = await app.inject({
      method: 'PATCH',
      url: `/shopping/${item.id}`,
      payload: { name: 'NewName' },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.name).toBe('NewName')
    expect(body.quantity).toBe('3') // unchanged
  })

  it('updates only quantity when only quantity provided', async () => {
    const item = insertItem(db, { name: 'Apples', quantity: '4' })

    const res = await app.inject({
      method: 'PATCH',
      url: `/shopping/${item.id}`,
      payload: { quantity: '8' },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.name).toBe('Apples') // unchanged
    expect(body.quantity).toBe('8')
  })

  it('marks item as checked when checked: true', async () => {
    const item = insertItem(db, { name: 'Oranges', checked: 0 })

    const res = await app.inject({
      method: 'PATCH',
      url: `/shopping/${item.id}`,
      payload: { checked: true },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.checked).toBe(1)
  })

  it('marks item as unchecked when checked: false', async () => {
    const item = insertItem(db, { name: 'Grapes', checked: 1 })

    const res = await app.inject({
      method: 'PATCH',
      url: `/shopping/${item.id}`,
      payload: { checked: false },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.checked).toBe(0)
  })

  it('returns updated item in the response', async () => {
    const item = insertItem(db, { name: 'Lemons' })

    const res = await app.inject({
      method: 'PATCH',
      url: `/shopping/${item.id}`,
      payload: { name: 'Limes', quantity: '5' },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.id).toBe(item.id)
    expect(body.name).toBe('Limes')
    expect(body.quantity).toBe('5')
    expect(body).toHaveProperty('updated_at')
  })

  it('returns 404 for non-existent id', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping/999999',
      payload: { name: 'Ghost' },
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body).toHaveProperty('error')
  })

  it('returns 404 for id=0', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping/0',
      payload: { name: 'Zero' },
    })

    expect(res.statusCode).toBe(404)
  })

  it('ignores unknown fields in body', async () => {
    const item = insertItem(db, { name: 'Peach' })

    const res = await app.inject({
      method: 'PATCH',
      url: `/shopping/${item.id}`,
      payload: { name: 'Peach Updated', unknownField: 'should be ignored' },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.name).toBe('Peach Updated')
    expect(body).not.toHaveProperty('unknownField')
  })
})

// ---------------------------------------------------------------------------
// DELETE /shopping/:id
// ---------------------------------------------------------------------------

describe('DELETE /shopping/:id', () => {
  it('deletes the item and returns 204', async () => {
    const item = insertItem(db, { name: 'Bananas' })

    const res = await app.inject({
      method: 'DELETE',
      url: `/shopping/${item.id}`,
    })

    expect(res.statusCode).toBe(204)
  })

  it('item no longer appears in GET after deletion', async () => {
    const item = insertItem(db, { name: 'Pears' })

    await app.inject({ method: 'DELETE', url: `/shopping/${item.id}` })

    const getRes = await app.inject({ method: 'GET', url: '/shopping' })
    const body = JSON.parse(getRes.body)
    expect(body.some(i => i.id === item.id)).toBe(false)
  })

  it('returns 404 for non-existent id', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: '/shopping/999999',
    })

    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body).toHaveProperty('error')
  })
})

// ---------------------------------------------------------------------------
// DELETE /shopping/checked
// ---------------------------------------------------------------------------

describe('DELETE /shopping/checked', () => {
  it('deletes all checked items and returns { deleted: N }', async () => {
    insertItem(db, { name: 'DoneA', checked: 1 })
    insertItem(db, { name: 'DoneB', checked: 1 })
    insertItem(db, { name: 'DoneC', checked: 1 })

    const res = await app.inject({ method: 'DELETE', url: '/shopping/checked' })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body).toEqual({ deleted: 3 })
  })

  it('returns { deleted: 0 } when no checked items exist', async () => {
    insertItem(db, { name: 'ActiveItem', checked: 0 })

    const res = await app.inject({ method: 'DELETE', url: '/shopping/checked' })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body).toEqual({ deleted: 0 })
  })

  it('does not delete unchecked items', async () => {
    insertItem(db, { name: 'KeepMe',  checked: 0 })
    insertItem(db, { name: 'DeleteMe', checked: 1 })

    await app.inject({ method: 'DELETE', url: '/shopping/checked' })

    const getRes = await app.inject({ method: 'GET', url: '/shopping' })
    const remaining = JSON.parse(getRes.body)
    expect(remaining).toHaveLength(1)
    expect(remaining[0].name).toBe('KeepMe')
  })

  it('returns { deleted: 0 } when the list is entirely empty', async () => {
    const res = await app.inject({ method: 'DELETE', url: '/shopping/checked' })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body).toEqual({ deleted: 0 })
  })
})

// ---------------------------------------------------------------------------
// Auth — uses a SEPARATE app instance with the real auth hook
// ---------------------------------------------------------------------------

describe('Auth', () => {
  it('returns 401 on GET /shopping without Authorization header', async () => {
    // Build a fresh app with real auth (no test bypass)
    const strictDb = new Database(':memory:')
    strictDb.pragma('journal_mode = WAL')
    strictDb.exec(SHOPPING_DDL)

    const strictApp = Fastify()
    const TOKENS = { 'valid-token': 'test-agent' }
    strictApp.addHook('onRequest', realAuthHook(TOKENS))
    await strictApp.register(shoppingRoutes, { db: strictDb })
    await strictApp.ready()

    const res = await strictApp.inject({ method: 'GET', url: '/shopping' })
    expect(res.statusCode).toBe(401)

    await strictApp.close()
    strictDb.close()
  })

  it('returns 401 on GET /shopping with wrong Bearer token', async () => {
    const strictDb = new Database(':memory:')
    strictDb.pragma('journal_mode = WAL')
    strictDb.exec(SHOPPING_DDL)

    const strictApp = Fastify()
    const TOKENS = { 'valid-token': 'test-agent' }
    strictApp.addHook('onRequest', realAuthHook(TOKENS))
    await strictApp.register(shoppingRoutes, { db: strictDb })
    await strictApp.ready()

    const res = await strictApp.inject({
      method: 'GET',
      url: '/shopping',
      headers: { authorization: 'Bearer wrong-token' },
    })
    expect(res.statusCode).toBe(401)

    await strictApp.close()
    strictDb.close()
  })

  it('returns 200 on GET /shopping with valid Bearer token', async () => {
    const strictDb = new Database(':memory:')
    strictDb.pragma('journal_mode = WAL')
    strictDb.exec(SHOPPING_DDL)

    const strictApp = Fastify()
    const TOKENS = { 'valid-token': 'test-agent' }
    strictApp.addHook('onRequest', realAuthHook(TOKENS))
    await strictApp.register(shoppingRoutes, { db: strictDb })
    await strictApp.ready()

    const res = await strictApp.inject({
      method: 'GET',
      url: '/shopping',
      headers: { authorization: 'Bearer valid-token' },
    })
    expect(res.statusCode).toBe(200)

    await strictApp.close()
    strictDb.close()
  })
})
