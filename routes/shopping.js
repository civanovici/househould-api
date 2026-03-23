// Module-level schema constants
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

const NotFound = { type: 'object', properties: { error: { type: 'string' } } }
const Deleted  = { type: 'object', properties: { deleted: { type: 'integer' } } }

export default async function shopping(app, opts) {
  opts.db.exec(`
    CREATE TABLE IF NOT EXISTS shopping_items (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT    NOT NULL,
      quantity   TEXT,
      checked    INTEGER NOT NULL DEFAULT 0,
      created_at TEXT    NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT    NOT NULL DEFAULT (datetime('now'))
    )
  `)

  const db = opts.db
  const q = {
    list:   db.prepare('SELECT * FROM shopping_items ORDER BY checked ASC, created_at DESC, id DESC'),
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
    const trimmed = name.trim()
    if (!trimmed) return reply.code(400).send({ error: 'name must not be blank' })
    const result = q.insert.run({ name: trimmed, quantity })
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
}
