// env config: validates deployment-time backend configuration.
import { config } from 'dotenv'

import path from 'path'
import { fileURLToPath } from 'url'
const __dirname = path.dirname(fileURLToPath(import.meta.url))
config({ path: path.join(__dirname, '../.env') })

const requiredVars = ['DB_URL', 'SECRET_KEY']

const missingVars = requiredVars.filter((key) => !process.env[key])

if (missingVars.length > 0) {
  throw new Error(`Missing required env vars: ${missingVars.join(', ')}`)
}

const parseBoolean = (value) =>
  typeof value === 'string' && /^(true|1|yes|y|ssl|tls)$/i.test(value.trim())

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 4000,
  dbUrl: process.env.DB_URL,
  secretKey: process.env.SECRET_KEY,
  clientUrls: (process.env.CLIENT_URLS || process.env.CLIENT_URL || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  cookieSameSite:
    process.env.COOKIE_SAME_SITE ||
    (process.env.NODE_ENV === 'production' ? 'none' : 'lax'),
  cloudinaryCloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
  cloudinaryApiKey: process.env.CLOUDINARY_API_KEY || '',
  cloudinaryApiSecret: process.env.CLOUDINARY_API_SECRET || '',
  automationCron: process.env.AUTOMATION_INTERVAL_CRON || '*/15 * * * *',
  maxAutomationTradesPerDay: Number(process.env.MAX_AUTOMATION_TRADES_PER_DAY) || 10,
  accuracyResolveCron: process.env.ACCURACY_RESOLVE_CRON || '30 16 * * 1-5',
  // Test-only escape hatch for the isolated audit backend. Production default
  // is 20; the override is env-only and never committed to a production .env.
  authRateLimitMax: Number(process.env.AUTH_RATE_LIMIT_MAX) || 20,
  llmProvider: process.env.LLM_PROVIDER || 'openai-compatible',
  llmBaseUrl: process.env.LLM_BASE_URL || 'https://api.deepseek.com/v1',
  llmApiKey: process.env.LLM_API_KEY || '',
  llmModel: process.env.LLM_MODEL || 'deepseek-chat',
  llmThinkingLevel: process.env.LLM_THINKING_LEVEL || 'low',
  chatDailyMaxTurns: Number(process.env.CHAT_DAILY_MAX_TURNS) || 40,
}

export const isProduction = env.nodeEnv === 'production'



export const getCookieOptions = () => ({
  httpOnly: true,
  sameSite: env.cookieSameSite,
  secure: isProduction || env.cookieSameSite === 'none',
  maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
})

export const getProfileImage = (user) => ({
  publicId: user?.profileImage?.publicId || '',
  secureUrl: user?.profileImage?.secureUrl || ''
})
