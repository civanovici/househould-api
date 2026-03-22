import Fastify from 'fastify'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'
import Database from 'better-sqlite3'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PORT = parseInt(process.env.PORT ?? '8400', 10)

// token → agent name
const TOKENS = {
  [process.env.HOUSEHOLD_TOKEN_MIRA]: 'mira',
  [process.env.HOUSEHOLD_TOKEN_ORI]:  'ori',
}

if (Object.keys(TOKENS).some(t => !t)) {
  console.error('HOUSEHOLD_TOKEN_MIRA and HOUSEHOLD_TOKEN_ORI env vars are required')
  process.exit(1)
}

// --- DB setup ---

const db = new Database(join(__dirname, 'data', 'household.db'))
db.pragma('journal_mode = WAL')

db.exec(`
  CREATE TABLE IF NOT EXISTS shopping_items (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    quantity   TEXT,
    checked    INTEGER NOT NULL DEFAULT 0,
    created_at TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT    NOT NULL DEFAULT (datetime('now'))
  )
`)

const q = {
  list:   db.prepare('SELECT * FROM shopping_items ORDER BY checked ASC, created_at DESC'),
  get:    db.prepare('SELECT * FROM shopping_items WHERE id = ?'),
  insert: db.prepare('INSERT INTO shopping_items (name, quantity) VALUES (@name, @quantity)'),
  update: db.prepare(`
    UPDATE shopping_items
    SET name = COALESCE(@name, name),
        quantity = COALESCE(@quantity, quantity),
        checked = COALESCE(@checked, checked),
        updated_at = datetime('now')
    WHERE id = @id
  `),
  delete: db.prepare('DELETE FROM shopping_items WHERE id = ?'),
  clear:  db.prepare('DELETE FROM shopping_items WHERE checked = 1'),
}

// --- Shared schemas ---

const ShoppingItem = {
  type: 'object',
  properties: {
    id:         { type: 'integer', examples: [1] },
    name:       { type: 'string',  examples: ['Milk'] },
    quantity:   { type: ['string', 'null'], examples: ['2L'] },
    checked:    { type: 'integer', enum: [0, 1], description: '0 = unchecked, 1 = checked' },
    created_at: { type: 'string',  examples: ['2026-03-22 10:00:00'] },
    updated_at: { type: 'string',  examples: ['2026-03-22 10:00:00'] },
  },
}

const NotFound   = { type: 'object', properties: { error: { type: 'string' } } }
const Deleted    = { type: 'object', properties: { deleted: { type: 'integer' } } }

// --- Server ---

const app = Fastify({ logger: true })

await app.register(swagger, {
  openapi: {
    openapi: '3.0.0',
    info: {
      title: 'Household API',
      description: [
        'Shared household data API accessible by mira (orin-nas) and ori (jetson-orin-nano) agents.',
        '',
        '**Auth:** All endpoints except `/health` and `/docs` require a Bearer token.',
        '```',
        'Authorization: Bearer <HOUSEHOLD_TOKEN>',
        '```',
      ].join('\n'),
      version: '1.0.0',
    },
    servers: [
      ...(process.env.PUBLIC_URL ? [{ url: process.env.PUBLIC_URL, description: 'Tailnet (mira & ori)' }] : []),
      { url: `http://127.0.0.1:${PORT}`, description: 'Localhost' },
    ],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer' },
      },
    },
    security: [{ bearerAuth: [] }],
    tags: [
      { name: 'meta',     description: 'Health & status' },
      { name: 'shopping', description: 'Shared shopping list' },
    ],
  },
})

await app.register(swaggerUi, {
  routePrefix: '/docs',
  uiConfig: { docExpansion: 'full', deepLinking: true },
})

// Auth — skip /health and /docs/*
app.addHook('onRequest', (req, reply, done) => {
  if (req.url === '/health' || req.url.startsWith('/docs')) return done()
  const token = (req.headers['authorization'] ?? '').replace('Bearer ', '')
  const agent = TOKENS[token]
  if (!agent) {
    reply.code(401).send({ error: 'Unauthorized' })
    return
  }
  req.agent = agent
  done()
})

// --- Routes ---

app.get('/health', {
  schema: {
    tags: ['meta'],
    summary: 'Health check',
    security: [],
    response: { 200: { type: 'object', properties: { ok: { type: 'boolean' } } } },
  },
}, async () => ({ ok: true }))

app.get('/shopping', {
  schema: {
    tags: ['shopping'],
    summary: 'List all items',
    description: 'Returns all shopping list items. Unchecked items appear first.',
    response: { 200: { type: 'array', items: ShoppingItem } },
  },
}, async () => q.list.all())

app.post('/shopping', {
  schema: {
    tags: ['shopping'],
    summary: 'Add an item',
    body: {
      type: 'object',
      required: ['name'],
      properties: {
        name:     { type: 'string', minLength: 1, examples: ['Butter'] },
        quantity: { type: 'string', examples: ['250g'] },
      },
    },
    response: {
      201: ShoppingItem,
    },
  },
}, async (req, reply) => {
  const { name, quantity = null } = req.body
  const result = q.insert.run({ name: name.trim(), quantity })
  return reply.code(201).send(q.get.get(result.lastInsertRowid))
})

app.patch('/shopping/:id', {
  schema: {
    tags: ['shopping'],
    summary: 'Update an item',
    description: 'Partial update — only provided fields are changed. Use `checked: true` to tick an item.',
    params: {
      type: 'object',
      properties: { id: { type: 'integer' } },
    },
    body: {
      type: 'object',
      properties: {
        name:     { type: 'string', minLength: 1 },
        quantity: { type: 'string' },
        checked:  { type: 'boolean' },
      },
    },
    response: {
      200: ShoppingItem,
      404: NotFound,
    },
  },
}, async (req, reply) => {
  const id = parseInt(req.params.id, 10)
  const item = q.get.get(id)
  if (!item) return reply.code(404).send({ error: 'Not found' })

  const { name = null, quantity = null, checked = null } = req.body
  q.update.run({
    id,
    name: name?.trim() ?? null,
    quantity,
    checked: checked === null ? null : (checked ? 1 : 0),
  })
  return q.get.get(id)
})

app.delete('/shopping/:id', {
  schema: {
    tags: ['shopping'],
    summary: 'Delete an item',
    params: {
      type: 'object',
      properties: { id: { type: 'integer' } },
    },
    response: {
      204: { type: 'null', description: 'Deleted' },
      404: NotFound,
    },
  },
}, async (req, reply) => {
  const id = parseInt(req.params.id, 10)
  const item = q.get.get(id)
  if (!item) return reply.code(404).send({ error: 'Not found' })
  q.delete.run(id)
  return reply.code(204).send()
})

app.delete('/shopping/checked', {
  schema: {
    tags: ['shopping'],
    summary: 'Clear all checked items',
    description: 'Bulk-deletes every item that has been checked off.',
    response: { 200: Deleted },
  },
}, async () => {
  const result = q.clear.run()
  return { deleted: result.changes }
})

// --- Start ---

try {
  await app.listen({ port: PORT, host: '127.0.0.1' })
} catch (err) {
  app.log.error(err)
  process.exit(1)
}
