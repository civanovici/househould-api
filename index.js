import Fastify from 'fastify'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'
import Database from 'better-sqlite3'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import shopping from './routes/shopping.js'
import recipes from './routes/recipes.js'
import { ensureActiveLogAlias, getAgentLoggerBindings } from './lib/logging.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const LOG_DIR = join(__dirname, 'data', 'logs')
const PORT = parseInt(process.env.PORT ?? '8400', 10)

ensureActiveLogAlias(LOG_DIR)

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
db.pragma('foreign_keys = ON')

// --- Server ---

const app = Fastify({
  childLoggerFactory(logger, bindings, opts, rawReq) {
    return logger.child({
      ...bindings,
      ...getAgentLoggerBindings(rawReq.headers.authorization, TOKENS),
    }, opts)
  },
  logger: {
    level: process.env.LOG_LEVEL ?? 'info',
    transport: {
      targets: [
        {
          target: 'pino/file',
          options: { destination: 1 },
        },
        {
          target: 'pino-roll',
          options: {
            file: join(LOG_DIR, 'api.log'),
            frequency: 'daily',
            limit: { count: 7 },
            mkdir: true,
            symlink: true,
          },
        },
      ],
    },
  },
})

await app.register(swagger, {
  openapi: {
    openapi: '3.0.0',
    info: {
      title: 'Household API',
      description: [
        'Shared household data API for AI agents.',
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
      { name: 'recipes',  description: 'Food recipes — storage and search' },
    ],
  },
})

await app.register(swaggerUi, {
  routePrefix: '/docs',
  uiConfig: { docExpansion: 'full', deepLinking: true },
})

await app.register(shopping, { db })
await app.register(recipes, { db, startExtractionWorker: true })

// Auth — skip /health and /docs/*
app.addHook('onRequest', (req, reply, done) => {
  if (req.url === '/health' || req.url.startsWith('/docs')) return done()
  const token = (req.headers['authorization'] ?? '').replace(/^Bearer\s+/, '')
  const agent = TOKENS[token]
  if (!agent) {
    reply.code(401).send({ error: 'Unauthorized' })
    return
  }
  req.agent = agent
  done()
})

// Bind agent name into the request logger for all authenticated requests
app.addHook('onRequest', (req, _reply, done) => {
  if (req.agent) {
    req.log = req.log.child({ agent: req.agent })
  }
  done()
})

// Log unhandled errors with enriched request context
app.addHook('onError', (req, _reply, error, done) => {
  req.log.error({ err: error, url: req.url, method: req.method }, 'unhandled error')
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

// --- Start ---

try {
  await app.listen({ port: PORT, host: '127.0.0.1' })
} catch (err) {
  app.log.error(err)
  process.exit(1)
}
