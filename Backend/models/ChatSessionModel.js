import { Schema, model } from 'mongoose'

export const MAX_CHAT_MESSAGES = 30
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

const citationSchema = new Schema(
  {
    type: { type: String, trim: true, maxlength: 40 },
    symbol: { type: String, uppercase: true, trim: true, maxlength: 12 },
    label: { type: String, trim: true, maxlength: 140 },
    provenance: { type: String, trim: true, maxlength: 60 },
    asOf: { type: String, trim: true, maxlength: 60 }
  },
  { _id: false, strict: 'throw' }
)

const actionSchema = new Schema(
  {
    type: { type: String, enum: ['OPEN_TRADE_TICKET'], required: true },
    symbol: { type: String, uppercase: true, trim: true, required: true, maxlength: 12 },
    side: { type: String, enum: ['BUY', 'SELL'], required: true },
    quantity: { type: Number, min: 1, max: 100000, default: 1 },
    estimatedPrice: { type: Number, min: 0, default: null }
  },
  { _id: false, strict: 'throw' }
)

const chatMessageSchema = new Schema(
  {
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true, maxlength: 4000 },
    citations: { type: [citationSchema], default: [] },
    action: { type: actionSchema, default: undefined },
    toolNames: { type: [String], default: [] },
    degraded: { type: Boolean, default: false },
    createdAt: { type: Date, default: () => new Date() }
  },
  { _id: false, strict: 'throw' }
)

const chatSessionSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'user',
      required: [true, 'User is required'],
      index: true
    },
    title: {
      type: String,
      trim: true,
      maxlength: 120,
      default: 'MarketForge Copilot'
    },
    contextSymbol: {
      type: String,
      uppercase: true,
      trim: true,
      maxlength: 12,
      default: null
    },
    messages: {
      type: [chatMessageSchema],
      default: [],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length <= MAX_CHAT_MESSAGES,
        message: `Chat session cannot exceed ${MAX_CHAT_MESSAGES} messages`
      }
    },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + SEVEN_DAYS_MS)
    }
  },
  { timestamps: true, versionKey: false, strict: 'throw' }
)

chatSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })
chatSessionSchema.index({ userId: 1, updatedAt: -1 })

export const chatSessionModel = model('chatSession', chatSessionSchema)
