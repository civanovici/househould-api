function titleToSlug(title) {
  return title
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
}

function createItemId() {
  return `item_${Math.random().toString(16).slice(2, 10)}${Date.now().toString(16).slice(-8)}`
}

const Actor = {
  type: 'object',
  properties: {
    channel: { type: 'string' },
    senderId: { type: 'string' },
    senderName: { type: 'string', nullable: true },
    messageId: { type: 'string', nullable: true },
  },
}

const AddedBy = {
  type: 'object',
  nullable: true,
  properties: {
    senderId: { type: 'string' },
    senderName: { type: 'string', nullable: true },
  },
}

const ItemCounts = {
  type: 'object',
  properties: {
    total: { type: 'integer' },
    unchecked: { type: 'integer' },
    checked: { type: 'integer' },
  },
}

const ShoppingItem = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    text: { type: 'string' },
    checked: { type: 'boolean' },
    note: { type: 'string', nullable: true },
    price: { type: 'string', nullable: true },
    addedBy: AddedBy,
    checkedAt: { type: 'string', nullable: true },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
}

const ShoppingListSummary = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    slug: { type: 'string' },
    title: { type: 'string' },
    visibility: { type: 'string', enum: ['shared', 'private'] },
    isDefault: { type: 'boolean' },
    owner: {
      anyOf: [
        { type: 'null' },
        Actor,
      ],
    },
    itemCounts: ItemCounts,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
}

const ShoppingListDetail = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    slug: { type: 'string' },
    title: { type: 'string' },
    visibility: { type: 'string', enum: ['shared', 'private'] },
    isDefault: { type: 'boolean' },
    owner: {
      anyOf: [
        { type: 'null' },
        Actor,
      ],
    },
    itemCounts: ItemCounts,
    items: {
      type: 'array',
      items: ShoppingItem,
    },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
}

const ValidationError = {
  type: 'object',
  properties: {
    error: { type: 'string' },
    message: { type: 'string' },
  },
}

const NotFound = {
  type: 'object',
  properties: {
    error: { type: 'string' },
    message: { type: 'string' },
  },
}

const PromoteResponse = {
  type: 'object',
  properties: {
    sourceList: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        visibility: { type: 'string', enum: ['shared', 'private'] },
      },
    },
    list: ShoppingListSummary,
  },
}

const ListSummaryCounts = {
  type: 'object',
  properties: {
    listId: { type: 'string' },
    uncheckedCount: { type: 'integer' },
    checkedCount: { type: 'integer' },
  },
}

const AmbiguousItem = {
  type: 'object',
  properties: {
    error: { type: 'string' },
    matches: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          text: { type: 'string' },
        },
      },
    },
  },
}

const ShoppingCapabilities = {
  type: 'object',
  properties: {
    visibilities: {
      type: 'array',
      items: { type: 'string', enum: ['shared', 'private'] },
    },
    supportsMultipleLists: { type: 'boolean' },
    supportsDefaultLists: { type: 'boolean' },
    supportsNotes: { type: 'boolean' },
    supportsPrices: { type: 'boolean' },
    supportsPromotion: { type: 'boolean' },
    supportsIdempotency: { type: 'boolean' },
    supportsAmbiguityResponses: { type: 'boolean' },
  },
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

function rowToListSummary(row) {
  return {
    listId: row.id,
    uncheckedCount: row.unchecked_count ?? 0,
    checkedCount: row.checked_count ?? 0,
  }
}

function resolveTextMatches(exactRows, substringRows) {
  if (exactRows.length === 1) {
    return { match: exactRows[0] }
  }

  if (exactRows.length > 1) {
    return { matches: exactRows }
  }

  if (substringRows.length === 1) {
    return { match: substringRows[0] }
  }

  if (substringRows.length > 1) {
    return { matches: substringRows }
  }

  return { match: null }
}

function resolveItemByText(q, listId, matchText, checked) {
  return resolveTextMatches(
    q.findItemsByExactTextWithState.all(listId, matchText, checked),
    q.findItemsBySubstringTextWithState.all(listId, matchText, checked),
  )
}

function isVisibleToActor(row, visibility, actorId) {
  if (!row || row.visibility !== visibility) {
    return false
  }

  return visibility !== 'private' || row.owner_sender_id === actorId
}

export default async function shopping(app, opts) {
  const db = opts.db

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

  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM shopping_lists').get()
  if (countRow.cnt === 0) {
    db.prepare(
      `INSERT INTO shopping_lists (id, slug, title, visibility, is_default)
       VALUES ('list_household', 'household', 'Household', 'shared', 1)`
    ).run()
  }

  const q = {}

  q.listLists = db.prepare(`
    SELECT
      l.*,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 0) AS unchecked_count,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 1) AS checked_count
    FROM shopping_lists l
    WHERE (@visibility IS NULL OR l.visibility = @visibility)
      AND (
        @actorId IS NULL
        OR l.visibility = 'shared'
        OR l.owner_sender_id = @actorId
      )
    ORDER BY l.is_default DESC, l.created_at ASC
  `)

  q.resolveDefaultShared = db.prepare(`
    SELECT
      l.*,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 0) AS unchecked_count,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 1) AS checked_count
    FROM shopping_lists l
    WHERE l.visibility = 'shared' AND l.is_default = 1
    ORDER BY l.created_at ASC
    LIMIT 1
  `)

  q.resolveDefaultPrivate = db.prepare(`
    SELECT
      l.*,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 0) AS unchecked_count,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 1) AS checked_count
    FROM shopping_lists l
    WHERE l.visibility = 'private' AND l.is_default = 1 AND l.owner_sender_id = ?
    ORDER BY l.created_at ASC
    LIMIT 1
  `)

  q.resolveFirstShared = db.prepare(`
    SELECT
      l.*,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 0) AS unchecked_count,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 1) AS checked_count
    FROM shopping_lists l
    WHERE l.visibility = 'shared'
    ORDER BY l.created_at ASC
    LIMIT 1
  `)

  q.resolveFirstPrivate = db.prepare(`
    SELECT
      l.*,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 0) AS unchecked_count,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 1) AS checked_count
    FROM shopping_lists l
    WHERE l.visibility = 'private' AND l.owner_sender_id = ?
    ORDER BY l.created_at ASC
    LIMIT 1
  `)

  q.resolveById = db.prepare(`
    SELECT
      l.*,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 0) AS unchecked_count,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 1) AS checked_count
    FROM shopping_lists l
    WHERE l.id = ?
  `)

  q.resolveBySlug = db.prepare(`
    SELECT
      l.*,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 0) AS unchecked_count,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 1) AS checked_count
    FROM shopping_lists l
    WHERE lower(l.slug) = lower(?)
    ORDER BY l.is_default DESC, l.created_at ASC
  `)

  q.resolveByTitle = db.prepare(`
    SELECT
      l.*,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 0) AS unchecked_count,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 1) AS checked_count
    FROM shopping_lists l
    WHERE lower(l.title) = lower(?)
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
    UPDATE shopping_lists
    SET is_default = 0
    WHERE visibility = @visibility
      AND id != @id
      AND (
        @visibility != 'private'
        OR owner_sender_id IS @owner_sender_id
      )
  `)

  q.promoteList = db.prepare(`
    UPDATE shopping_lists
    SET
      visibility = @visibility,
      title = COALESCE(@title, title),
      slug = COALESCE(@slug, slug),
      is_default = COALESCE(@is_default, is_default),
      owner_sender_id = @owner_sender_id,
      owner_sender_name = @owner_sender_name,
      updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
    WHERE id = @id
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

  q.insertItem = db.prepare(`
    INSERT INTO shopping_items (
      id,
      list_id,
      text,
      note,
      price,
      added_by_sender_id,
      added_by_sender_name
    ) VALUES (
      @id,
      @list_id,
      @text,
      @note,
      @price,
      @added_by_sender_id,
      @added_by_sender_name
    )
  `)

  q.getItem = db.prepare('SELECT * FROM shopping_items WHERE id = ? AND list_id = ?')

  q.updateItem = db.prepare(`
    UPDATE shopping_items
    SET
      text = COALESCE(@text, text),
      note = COALESCE(@note, note),
      price = COALESCE(@price, price),
      updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
    WHERE id = @id AND list_id = @list_id
  `)

  q.deleteItem = db.prepare('DELETE FROM shopping_items WHERE id = ? AND list_id = ?')

  q.findItemsByExactText = db.prepare(`
    SELECT * FROM shopping_items
    WHERE list_id = ? AND lower(text) = lower(?)
    ORDER BY created_at ASC
  `)

  q.findItemsBySubstringText = db.prepare(`
    SELECT * FROM shopping_items
    WHERE list_id = ? AND lower(text) LIKE '%' || lower(?) || '%'
    ORDER BY created_at ASC
  `)

  q.findItemsByExactTextWithState = db.prepare(`
    SELECT * FROM shopping_items
    WHERE list_id = ? AND lower(text) = lower(?) AND checked = ?
    ORDER BY created_at ASC
  `)

  q.findItemsBySubstringTextWithState = db.prepare(`
    SELECT * FROM shopping_items
    WHERE list_id = ? AND lower(text) LIKE '%' || lower(?) || '%' AND checked = ?
    ORDER BY created_at ASC
  `)

  q.setItemCheckedState = db.prepare(`
    UPDATE shopping_items
    SET
      checked = @checked,
      checked_at = CASE WHEN @checked = 1 THEN datetime('now') ELSE NULL END,
      updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
    WHERE id = @id AND list_id = @list_id
  `)

  q.clearCheckedItems = db.prepare('DELETE FROM shopping_items WHERE list_id = ? AND checked = 1')

  const addItems = db.transaction((listId, items, actor) => {
    const added = []

    for (const item of items) {
      const id = createItemId()
      q.insertItem.run({
        id,
        list_id: listId,
        text: item.text,
        note: item.note ?? null,
        price: item.price ?? null,
        added_by_sender_id: actor?.senderId ?? null,
        added_by_sender_name: actor?.senderName ?? null,
      })
      added.push(rowToItem(q.getItem.get(id, listId)))
    }

    return added
  })

  app.get('/shopping-lists', {
    schema: {
      tags: ['shopping'],
      summary: 'List all shopping lists',
      querystring: {
        type: 'object',
        properties: {
          actorId: { type: 'string' },
          visibility: { type: 'string', enum: ['shared', 'private'] },
          includeArchived: { type: 'boolean' },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            lists: {
              type: 'array',
              items: ShoppingListSummary,
            },
          },
        },
      },
    },
  }, async (req, reply) => {
    const visibility = req.query?.visibility === 'shared' || req.query?.visibility === 'private'
      ? req.query.visibility
      : null
    const actorId = req.query?.actorId ?? null
    const rows = q.listLists.all({ visibility, actorId })
    return reply.code(200).send({ lists: rows.map(rowToList) })
  })

  app.post('/shopping-lists', {
    schema: {
      tags: ['shopping'],
      summary: 'Create a shopping list',
      body: {
        type: 'object',
        required: ['title', 'visibility'],
        properties: {
          title: { type: 'string', minLength: 1 },
          slug: { type: 'string' },
          visibility: { type: 'string', enum: ['shared', 'private'] },
          makeDefault: { type: 'boolean' },
          actor: Actor,
          idempotencyKey: { type: 'string' },
        },
      },
      response: {
        201: {
          type: 'object',
          properties: {
            list: ShoppingListDetail,
          },
        },
        400: ValidationError,
      },
    },
  }, async (req, reply) => {
    const { title, slug: explicitSlug, visibility, makeDefault, actor } = req.body
    const slug = explicitSlug ?? titleToSlug(title)
    const id = `list_${slug}`
    const is_default = makeDefault ? 1 : 0
    const owner_sender_id = actor?.senderId ?? null
    const owner_sender_name = actor?.senderName ?? null

    const existing = q.getListBySlug.get(slug)
    if (existing) {
      return reply.code(400).send({
        error: 'validation_error',
        message: 'A list with that slug already exists.',
      })
    }

    try {
      if (makeDefault) {
        q.clearDefault.run({ visibility, id, owner_sender_id })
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

  app.post('/shopping-lists/resolve', {
    schema: {
      tags: ['shopping'],
      summary: 'Resolve a shopping list',
      body: {
        type: 'object',
        required: ['visibility', 'actor'],
        properties: {
          visibility: { type: 'string', enum: ['shared', 'private'] },
          listHint: { type: 'string' },
          actor: Actor,
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            list: ShoppingListSummary,
            resolution: {
              type: 'object',
              properties: {
                mode: { type: 'string' },
                matchedBy: { type: 'string' },
              },
            },
          },
        },
        404: NotFound,
      },
    },
  }, async (req, reply) => {
    const { visibility, listHint, actor } = req.body

    if (listHint) {
      const byId = q.resolveById.get(listHint)
      if (isVisibleToActor(byId, visibility, actor.senderId)) {
        return reply.code(200).send({
          list: rowToList(byId),
          resolution: { mode: 'hint', matchedBy: 'id' },
        })
      }

      const bySlug = q.resolveBySlug.all(listHint).filter((row) => isVisibleToActor(row, visibility, actor.senderId))
      if (bySlug.length > 0) {
        return reply.code(200).send({
          list: rowToList(bySlug[0]),
          resolution: { mode: 'hint', matchedBy: 'slug' },
        })
      }

      const byTitle = q.resolveByTitle.all(listHint).filter((row) => isVisibleToActor(row, visibility, actor.senderId))
      if (byTitle.length === 1) {
        return reply.code(200).send({
          list: rowToList(byTitle[0]),
          resolution: { mode: 'named', matchedBy: 'title' },
        })
      }

      if (byTitle.length > 1) {
        return reply.code(409).send({
          error: 'ambiguous_list',
          message: 'Multiple lists matched.',
          matches: byTitle.map((row) => ({
            id: row.id,
            slug: row.slug,
            title: row.title,
            visibility: row.visibility,
          })),
        })
      }
    }

    if (!listHint && visibility === 'shared') {
      const row = q.resolveDefaultShared.get()
      if (row) {
        return reply.code(200).send({
          list: rowToList(row),
          resolution: { mode: 'default', matchedBy: 'visibility' },
        })
      }

      const fallback = q.resolveFirstShared.get()
      if (fallback) {
        return reply.code(200).send({
          list: rowToList(fallback),
          resolution: { mode: 'named', matchedBy: 'visibility' },
        })
      }
    }

    if (!listHint && visibility === 'private') {
      const row = q.resolveDefaultPrivate.get(actor.senderId)
      if (row) {
        return reply.code(200).send({
          list: rowToList(row),
          resolution: { mode: 'default', matchedBy: 'visibility' },
        })
      }

      const fallback = q.resolveFirstPrivate.get(actor.senderId)
      if (fallback) {
        return reply.code(200).send({
          list: rowToList(fallback),
          resolution: { mode: 'named', matchedBy: 'visibility' },
        })
      }
    }

    return reply.code(404).send({ error: 'list_not_found', message: 'No matching list found.' })
  })

  app.post('/shopping-lists/:listId/promote', {
    schema: {
      tags: ['shopping'],
      summary: 'Promote a private list to shared',
      params: {
        type: 'object',
        properties: { listId: { type: 'string' } },
        required: ['listId'],
      },
      body: {
        type: 'object',
        required: ['targetVisibility', 'actor'],
        properties: {
          targetVisibility: { type: 'string', enum: ['shared'] },
          title: { type: 'string' },
          slug: { type: 'string' },
          makeDefault: { type: 'boolean' },
          actor: Actor,
          idempotencyKey: { type: 'string' },
        },
      },
      response: {
        200: PromoteResponse,
        400: ValidationError,
        404: NotFound,
      },
    },
  }, async (req, reply) => {
    const { listId } = req.params
    const { targetVisibility, title, slug, makeDefault } = req.body

    const existing = q.getList.get(listId)
    if (!existing) {
      return reply.code(404).send({ error: 'list_not_found', message: `List '${listId}' not found.` })
    }

    if (existing.visibility !== 'private') {
      return reply.code(400).send({
        error: 'validation_error',
        message: 'Only private lists can be promoted to shared.',
      })
    }

    const sourceList = { id: existing.id, visibility: existing.visibility }
    const owner_sender_id = targetVisibility === 'shared' ? null : existing.owner_sender_id
    const owner_sender_name = targetVisibility === 'shared' ? null : existing.owner_sender_name

    if (makeDefault === true) {
      q.clearDefault.run({
        visibility: targetVisibility,
        id: listId,
        owner_sender_id,
      })
    }

    q.promoteList.run({
      id: listId,
      visibility: targetVisibility,
      title: title ?? null,
      slug: slug ?? null,
      is_default: makeDefault === true ? 1 : makeDefault === false ? 0 : null,
      owner_sender_id,
      owner_sender_name,
    })

    const updated = q.getList.get(listId)
    return reply.code(200).send({ sourceList, list: rowToList(updated) })
  })

  app.get('/shopping-lists/capabilities', {
    schema: {
      tags: ['shopping'],
      summary: 'Get shopping backend capabilities',
      response: {
        200: ShoppingCapabilities,
      },
    },
  }, async (_req, reply) => {
    return reply.code(200).send({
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

  app.post('/shopping-lists/:listId/items', {
    schema: {
      tags: ['shopping'],
      summary: 'Add items to a shopping list',
      params: {
        type: 'object',
        properties: { listId: { type: 'string' } },
        required: ['listId'],
      },
      body: {
        type: 'object',
        required: ['items', 'actor'],
        properties: {
          items: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              required: ['text'],
              properties: {
                text: { type: 'string', minLength: 1 },
                note: { type: 'string' },
                price: { type: 'string' },
              },
            },
          },
          actor: Actor,
          idempotencyKey: { type: 'string' },
        },
      },
      response: {
        201: {
          type: 'object',
          properties: {
            added: {
              type: 'array',
              items: ShoppingItem,
            },
            listSummary: ListSummaryCounts,
          },
        },
        404: NotFound,
      },
    },
  }, async (req, reply) => {
    const { listId } = req.params
    const { items, actor } = req.body

    const list = q.getList.get(listId)
    if (!list) {
      return reply.code(404).send({ error: 'list_not_found', message: `List '${listId}' not found.` })
    }

    const added = addItems(listId, items, actor)
    const updatedList = q.getList.get(listId)
    return reply.code(201).send({
      added,
      listSummary: rowToListSummary(updatedList),
    })
  })

  app.patch('/shopping-lists/:listId/items/:itemId', {
    schema: {
      tags: ['shopping'],
      summary: 'Update an item on a shopping list',
      params: {
        type: 'object',
        properties: {
          listId: { type: 'string' },
          itemId: { type: 'string' },
        },
        required: ['listId', 'itemId'],
      },
      body: {
        type: 'object',
        required: ['actor'],
        properties: {
          text: { type: 'string' },
          note: { type: 'string' },
          price: { type: 'string' },
          actor: Actor,
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            updated: ShoppingItem,
          },
        },
        404: NotFound,
      },
    },
  }, async (req, reply) => {
    const { listId, itemId } = req.params
    const { text, note, price } = req.body ?? {}

    const list = q.getList.get(listId)
    if (!list) {
      return reply.code(404).send({ error: 'list_not_found', message: `List '${listId}' not found.` })
    }

    const existing = q.getItem.get(itemId, listId)
    if (!existing) {
      return reply.code(404).send({ error: 'item_not_found', message: `Item '${itemId}' not found.` })
    }

    q.updateItem.run({
      id: itemId,
      list_id: listId,
      text: text ?? null,
      note: note ?? null,
      price: price ?? null,
    })

    return reply.code(200).send({
      updated: rowToItem(q.getItem.get(itemId, listId)),
    })
  })

  app.delete('/shopping-lists/:listId/items/:itemId', {
    schema: {
      tags: ['shopping'],
      summary: 'Delete an item from a shopping list',
      params: {
        type: 'object',
        properties: {
          listId: { type: 'string' },
          itemId: { type: 'string' },
        },
        required: ['listId', 'itemId'],
      },
      response: {
        200: {
          type: 'object',
          properties: {
            removed: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                text: { type: 'string' },
              },
            },
            listSummary: ListSummaryCounts,
          },
        },
        404: NotFound,
      },
    },
  }, async (req, reply) => {
    const { listId, itemId } = req.params

    const list = q.getList.get(listId)
    if (!list) {
      return reply.code(404).send({ error: 'list_not_found', message: `List '${listId}' not found.` })
    }

    const existing = q.getItem.get(itemId, listId)
    if (!existing) {
      return reply.code(404).send({ error: 'item_not_found', message: `Item '${itemId}' not found.` })
    }

    q.deleteItem.run(itemId, listId)
    const updatedList = q.getList.get(listId)
    return reply.code(200).send({
      removed: { id: existing.id, text: existing.text },
      listSummary: rowToListSummary(updatedList),
    })
  })

  app.post('/shopping-lists/:listId/items/remove-by-text', {
    schema: {
      tags: ['shopping'],
      summary: 'Remove an item by text from a shopping list',
      params: {
        type: 'object',
        properties: { listId: { type: 'string' } },
        required: ['listId'],
      },
      body: {
        type: 'object',
        required: ['text', 'actor'],
        properties: {
          text: { type: 'string', minLength: 1 },
          actor: Actor,
          idempotencyKey: { type: 'string' },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            removed: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                text: { type: 'string' },
              },
            },
          },
        },
        404: NotFound,
        409: AmbiguousItem,
      },
    },
  }, async (req, reply) => {
    const { listId } = req.params
    const { text: matchText } = req.body

    const list = q.getList.get(listId)
    if (!list) {
      return reply.code(404).send({ error: 'list_not_found', message: `List '${listId}' not found.` })
    }

    const resolution = resolveTextMatches(
      q.findItemsByExactText.all(listId, matchText),
      q.findItemsBySubstringText.all(listId, matchText),
    )

    if (resolution.matches) {
      return reply.code(409).send({
        error: 'ambiguous_item',
        matches: resolution.matches.map((item) => ({ id: item.id, text: item.text })),
      })
    }

    if (!resolution.match) {
      return reply.code(404).send({ error: 'item_not_found', message: 'No matching item found.' })
    }

    q.deleteItem.run(resolution.match.id, listId)
    return reply.code(200).send({
      removed: { id: resolution.match.id, text: resolution.match.text },
    })
  })

  app.post('/shopping-lists/:listId/items/check', {
    schema: {
      tags: ['shopping'],
      summary: 'Check an item on a shopping list',
      params: {
        type: 'object',
        properties: { listId: { type: 'string' } },
        required: ['listId'],
      },
      body: {
        type: 'object',
        required: ['actor'],
        anyOf: [
          { required: ['itemId'] },
          { required: ['text'] },
        ],
        properties: {
          itemId: { type: 'string' },
          text: { type: 'string', minLength: 1 },
          actor: Actor,
          idempotencyKey: { type: 'string' },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            updated: ShoppingItem,
          },
        },
        404: NotFound,
        409: AmbiguousItem,
      },
    },
  }, async (req, reply) => {
    const { listId } = req.params
    const { itemId, text: matchText } = req.body

    const list = q.getList.get(listId)
    if (!list) {
      return reply.code(404).send({ error: 'list_not_found', message: `List '${listId}' not found.` })
    }

    let target = null
    let resolution = null

    if (itemId) {
      target = q.getItem.get(itemId, listId)
      if (!target || target.checked === 1) {
        return reply.code(404).send({ error: 'item_not_found', message: `Item '${itemId}' not found.` })
      }
    } else {
      resolution = resolveItemByText(q, listId, matchText, 0)
      if (resolution.matches) {
        return reply.code(409).send({
          error: 'ambiguous_item',
          matches: resolution.matches.map((item) => ({ id: item.id, text: item.text })),
        })
      }
      if (!resolution.match) {
        return reply.code(404).send({ error: 'item_not_found', message: 'No matching item found.' })
      }
      target = resolution.match
    }

    q.setItemCheckedState.run({
      id: target.id,
      list_id: listId,
      checked: 1,
    })

    return reply.code(200).send({
      updated: rowToItem(q.getItem.get(target.id, listId)),
    })
  })

  app.post('/shopping-lists/:listId/items/uncheck', {
    schema: {
      tags: ['shopping'],
      summary: 'Uncheck an item on a shopping list',
      params: {
        type: 'object',
        properties: { listId: { type: 'string' } },
        required: ['listId'],
      },
      body: {
        type: 'object',
        required: ['actor'],
        anyOf: [
          { required: ['itemId'] },
          { required: ['text'] },
        ],
        properties: {
          itemId: { type: 'string' },
          text: { type: 'string', minLength: 1 },
          actor: Actor,
          idempotencyKey: { type: 'string' },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            updated: ShoppingItem,
          },
        },
        404: NotFound,
        409: AmbiguousItem,
      },
    },
  }, async (req, reply) => {
    const { listId } = req.params
    const { itemId, text: matchText } = req.body

    const list = q.getList.get(listId)
    if (!list) {
      return reply.code(404).send({ error: 'list_not_found', message: `List '${listId}' not found.` })
    }

    let target = null
    let resolution = null

    if (itemId) {
      target = q.getItem.get(itemId, listId)
      if (!target || target.checked === 0) {
        return reply.code(404).send({ error: 'item_not_found', message: `Item '${itemId}' not found.` })
      }
    } else {
      resolution = resolveItemByText(q, listId, matchText, 1)
      if (resolution.matches) {
        return reply.code(409).send({
          error: 'ambiguous_item',
          matches: resolution.matches.map((item) => ({ id: item.id, text: item.text })),
        })
      }
      if (!resolution.match) {
        return reply.code(404).send({ error: 'item_not_found', message: 'No matching item found.' })
      }
      target = resolution.match
    }

    q.setItemCheckedState.run({
      id: target.id,
      list_id: listId,
      checked: 0,
    })

    return reply.code(200).send({
      updated: rowToItem(q.getItem.get(target.id, listId)),
    })
  })

  app.post('/shopping-lists/:listId/clear-checked', {
    schema: {
      tags: ['shopping'],
      summary: 'Clear checked items from a shopping list',
      params: {
        type: 'object',
        properties: { listId: { type: 'string' } },
        required: ['listId'],
      },
      body: {
        type: 'object',
        required: ['actor'],
        properties: {
          actor: Actor,
          idempotencyKey: { type: 'string' },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            clearedCount: { type: 'integer' },
            listSummary: ListSummaryCounts,
          },
        },
        404: NotFound,
      },
    },
  }, async (req, reply) => {
    const { listId } = req.params

    const list = q.getList.get(listId)
    if (!list) {
      return reply.code(404).send({ error: 'list_not_found', message: `List '${listId}' not found.` })
    }

    const result = q.clearCheckedItems.run(listId)
    const updatedList = q.getList.get(listId)
    return reply.code(200).send({
      clearedCount: result.changes,
      listSummary: rowToListSummary(updatedList),
    })
  })

  app.get('/shopping-lists/:listId', {
    schema: {
      tags: ['shopping'],
      summary: 'Get a shopping list with its items',
      params: {
        type: 'object',
        properties: { listId: { type: 'string' } },
        required: ['listId'],
      },
      querystring: {
        type: 'object',
        properties: {
          includeChecked: { type: 'boolean' },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            list: ShoppingListDetail,
          },
        },
        404: NotFound,
      },
    },
  }, async (req, reply) => {
    const { listId } = req.params
    const includeChecked = req.query?.includeChecked

    const row = q.getList.get(listId)
    if (!row) {
      return reply.code(404).send({ error: 'list_not_found', message: `List '${listId}' not found.` })
    }

    const items = includeChecked === false
      ? q.getItemsUnchecked.all(listId).map(rowToItem)
      : q.getItems.all(listId).map(rowToItem)

    const list = { ...rowToList(row), items }
    return reply.code(200).send({ list })
  })

  app.patch('/shopping-lists/:listId', {
    schema: {
      tags: ['shopping'],
      summary: 'Update a shopping list',
      params: {
        type: 'object',
        properties: { listId: { type: 'string' } },
        required: ['listId'],
      },
      body: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          slug: { type: 'string' },
          visibility: { type: 'string', enum: ['shared', 'private'] },
          isDefault: { type: 'boolean' },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            list: ShoppingListSummary,
          },
        },
        400: ValidationError,
        404: NotFound,
      },
    },
  }, async (req, reply) => {
    const { listId } = req.params
    const { title, slug, visibility, isDefault } = req.body ?? {}

    const existing = q.getList.get(listId)
    if (!existing) {
      return reply.code(404).send({ error: 'list_not_found', message: `List '${listId}' not found.` })
    }

    if (slug !== undefined && slug !== existing.slug) {
      const conflict = q.getListBySlug.get(slug)
      if (conflict) {
        return reply.code(400).send({
          error: 'validation_error',
          message: 'A list with that slug already exists.',
        })
      }
    }

    if (isDefault === true) {
      q.clearDefault.run({
        visibility: visibility ?? existing.visibility,
        id: listId,
        owner_sender_id: existing.owner_sender_id ?? null,
      })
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
    return reply.code(200).send({ list: rowToList(updated) })
  })
}
