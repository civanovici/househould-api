function titleToSlug(title) {
  return title
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
}

function rowToList(row) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    visibility: row.visibility,
    isDefault: row.is_default === 1,
    owner:
      row.visibility === 'private' && row.owner_sender_id
        ? { senderId: row.owner_sender_id, senderName: row.owner_sender_name ?? null }
        : null,
    itemCounts: {
      total: (row.unchecked_count ?? 0) + (row.checked_count ?? 0),
      unchecked: row.unchecked_count ?? 0,
      checked: row.checked_count ?? 0,
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function rowToItem(row) {
  return {
    id: row.id,
    text: row.text,
    checked: row.checked === 1,
    note: row.note ?? null,
    price: row.price ?? null,
    addedBy:
      row.added_by_sender_id
        ? { senderId: row.added_by_sender_id, senderName: row.added_by_sender_name ?? null }
        : null,
    checkedAt: row.checked_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export default async function shopping(app, opts) {
  const db = opts.db

  // --- DDL ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS shopping_lists (
      id                TEXT PRIMARY KEY,
      slug              TEXT UNIQUE NOT NULL,
      title             TEXT NOT NULL,
      visibility        TEXT NOT NULL CHECK(visibility IN ('shared', 'private')),
      is_default        INTEGER NOT NULL DEFAULT 0,
      owner_sender_id   TEXT,
      owner_sender_name TEXT,
      created_at        TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `)

  db.exec(`
    CREATE TABLE IF NOT EXISTS shopping_items (
      id                   TEXT PRIMARY KEY,
      list_id              TEXT NOT NULL REFERENCES shopping_lists(id),
      text                 TEXT NOT NULL,
      checked              INTEGER NOT NULL DEFAULT 0,
      note                 TEXT,
      price                TEXT,
      checked_at           TEXT,
      added_by_sender_id   TEXT,
      added_by_sender_name TEXT,
      created_at           TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `)

  // Migrate old schema: drop and recreate if old 'name' column exists
  const itemCols = db.prepare('PRAGMA table_info(shopping_items)').all()
  if (itemCols.some((c) => c.name === 'name')) {
    db.exec('DROP TABLE shopping_items')
    db.exec(`
      CREATE TABLE shopping_items (
        id                   TEXT PRIMARY KEY,
        list_id              TEXT NOT NULL REFERENCES shopping_lists(id),
        text                 TEXT NOT NULL,
        checked              INTEGER NOT NULL DEFAULT 0,
        note                 TEXT,
        price                TEXT,
        checked_at           TEXT,
        added_by_sender_id   TEXT,
        added_by_sender_name TEXT,
        created_at           TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `)
  }

  // Seed default household list if empty
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM shopping_lists').get()
  if (countRow.cnt === 0) {
    db.prepare(
      `INSERT INTO shopping_lists (id, slug, title, visibility, is_default)
       VALUES ('list_household', 'household', 'Household', 'shared', 1)`
    ).run()
  }

  // --- Prepared statements ---
  const q = {}

  q.listLists = db.prepare(`
    SELECT
      l.*,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 0) AS unchecked_count,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 1) AS checked_count
    FROM shopping_lists l
    ORDER BY l.is_default DESC, l.created_at ASC
  `)

  q.listListsFiltered = db.prepare(`
    SELECT
      l.*,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 0) AS unchecked_count,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 1) AS checked_count
    FROM shopping_lists l
    WHERE l.visibility = ?
    ORDER BY l.is_default DESC, l.created_at ASC
  `)

  q.getList = db.prepare(`
    SELECT
      l.*,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 0) AS unchecked_count,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 1) AS checked_count
    FROM shopping_lists l
    WHERE l.id = ?
  `)

  q.getListBySlug = db.prepare('SELECT * FROM shopping_lists WHERE slug = ?')

  q.insertList = db.prepare(`
    INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id, owner_sender_name)
    VALUES (@id, @slug, @title, @visibility, @is_default, @owner_sender_id, @owner_sender_name)
  `)

  q.clearDefault = db.prepare(`
    UPDATE shopping_lists SET is_default = 0
    WHERE visibility = ? AND id != ?
  `)

  q.updateList = db.prepare(`
    UPDATE shopping_lists
    SET
      slug              = COALESCE(@slug, slug),
      title             = COALESCE(@title, title),
      visibility        = COALESCE(@visibility, visibility),
      is_default        = COALESCE(@is_default, is_default),
      owner_sender_id   = COALESCE(@owner_sender_id, owner_sender_id),
      owner_sender_name = COALESCE(@owner_sender_name, owner_sender_name),
      updated_at        = datetime('now')
    WHERE id = @id
  `)

  q.getItems = db.prepare(`
    SELECT * FROM shopping_items WHERE list_id = ? ORDER BY checked ASC, created_at ASC
  `)

  q.getItemsUnchecked = db.prepare(`
    SELECT * FROM shopping_items WHERE list_id = ? AND checked = 0 ORDER BY created_at ASC
  `)

  // --- Routes ---

  // GET /shopping-lists
  app.get('/shopping-lists', {
    schema: {
      tags: ['shopping'],
      summary: 'List all shopping lists',
      querystring: {
        type: 'object',
        properties: {
          actorId:         { type: 'string' },
          visibility:      { type: 'string' },
          includeArchived: { type: 'string' },
        },
      },
    },
  }, async (req, reply) => {
    const { visibility } = req.query ?? {}
    let rows
    if (visibility === 'shared' || visibility === 'private') {
      rows = q.listListsFiltered.all(visibility)
    } else {
      rows = q.listLists.all()
    }
    return reply.code(200).send({ lists: rows.map(rowToList) })
  })

  // POST /shopping-lists
  app.post('/shopping-lists', {
    schema: {
      tags: ['shopping'],
      summary: 'Create a shopping list',
      body: {
        type: 'object',
        required: ['title', 'visibility'],
        properties: {
          title:      { type: 'string', minLength: 1 },
          slug:       { type: 'string' },
          visibility: { type: 'string', enum: ['shared', 'private'] },
          makeDefault: { type: 'boolean' },
          actor: {
            type: 'object',
            properties: {
              senderId:   { type: 'string' },
              senderName: { type: 'string' },
            },
          },
        },
      },
    },
  }, async (req, reply) => {
    const { title, slug: explicitSlug, visibility, makeDefault, actor } = req.body
    const slug = explicitSlug ?? titleToSlug(title)
    const id = `list_${slug}`
    const is_default = makeDefault ? 1 : 0
    const owner_sender_id = actor?.senderId ?? null
    const owner_sender_name = actor?.senderName ?? null

    // Check slug conflict
    const existing = q.getListBySlug.get(slug)
    if (existing) {
      return reply.code(400).send({
        error: 'validation_error',
        message: 'A list with that slug already exists.',
      })
    }

    try {
      if (makeDefault) {
        q.clearDefault.run(visibility, id)
      }
      q.insertList.run({ id, slug, title, visibility, is_default, owner_sender_id, owner_sender_name })
    } catch (err) {
      if (err.code === 'SQLITE_CONSTRAINT_UNIQUE' || err.message?.includes('UNIQUE')) {
        return reply.code(400).send({
          error: 'validation_error',
          message: 'A list with that slug already exists.',
        })
      }
      throw err
    }

    const row = q.getList.get(id)
    const list = { ...rowToList(row), items: [] }
    return reply.code(201).send({ list })
  })

  // GET /shopping-lists/:listId
  app.get('/shopping-lists/:listId', {
    schema: {
      tags: ['shopping'],
      summary: 'Get a shopping list with its items',
      params: {
        type: 'object',
        properties: { listId: { type: 'string' } },
      },
      querystring: {
        type: 'object',
        properties: {
          includeChecked: { type: 'string' },
        },
      },
    },
  }, async (req, reply) => {
    const { listId } = req.params
    const { includeChecked } = req.query ?? {}

    const row = q.getList.get(listId)
    if (!row) {
      return reply.code(404).send({ error: 'list_not_found', message: `List '${listId}' not found.` })
    }

    let items
    if (includeChecked === 'false') {
      items = q.getItemsUnchecked.all(listId).map(rowToItem)
    } else {
      items = q.getItems.all(listId).map(rowToItem)
    }

    const list = { ...rowToList(row), items }
    return reply.code(200).send({ list })
  })

  // PATCH /shopping-lists/:listId
  app.patch('/shopping-lists/:listId', {
    schema: {
      tags: ['shopping'],
      summary: 'Update a shopping list',
      params: {
        type: 'object',
        properties: { listId: { type: 'string' } },
      },
      body: {
        type: 'object',
        properties: {
          title:      { type: 'string' },
          slug:       { type: 'string' },
          visibility: { type: 'string', enum: ['shared', 'private'] },
          isDefault:  { type: 'boolean' },
        },
      },
    },
  }, async (req, reply) => {
    const { listId } = req.params
    const { title, slug, visibility, isDefault } = req.body ?? {}

    const existing = q.getList.get(listId)
    if (!existing) {
      return reply.code(404).send({ error: 'list_not_found', message: `List '${listId}' not found.` })
    }

    // Check slug conflict if slug is being changed
    if (slug !== undefined && slug !== existing.slug) {
      const conflict = q.getListBySlug.get(slug)
      if (conflict) {
        return reply.code(400).send({
          error: 'validation_error',
          message: 'A list with that slug already exists.',
        })
      }
    }

    // If making default, clear others first
    if (isDefault === true) {
      const vis = visibility ?? existing.visibility
      q.clearDefault.run(vis, listId)
    }

    try {
      q.updateList.run({
        id: listId,
        slug: slug ?? null,
        title: title ?? null,
        visibility: visibility ?? null,
        is_default: isDefault === true ? 1 : isDefault === false ? 0 : null,
        owner_sender_id: null,
        owner_sender_name: null,
      })
    } catch (err) {
      if (err.code === 'SQLITE_CONSTRAINT_UNIQUE' || err.message?.includes('UNIQUE')) {
        return reply.code(400).send({
          error: 'validation_error',
          message: 'A list with that slug already exists.',
        })
      }
      throw err
    }

    const updated = q.getList.get(listId)
    const list = rowToList(updated)
    return reply.code(200).send({ list })
  })
}
