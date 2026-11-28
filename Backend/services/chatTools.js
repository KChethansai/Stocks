import { stockModel } from '../models/StockModel.js'
import { userModel } from '../models/UserModel.js'
import { portfolioModel } from '../models/PortfolioModel.js'
import { transactionModel } from '../models/TransactionModel.js'
import { automationRuleModel } from '../models/AutomationRuleModel.js'
import { priceAlertModel } from '../models/PriceAlertModel.js'
import { predictionLogModel } from '../models/PredictionLogModel.js'
import { predict } from '../ml/predictor.js'
import { summarizeAccuracyLogs } from '../ml/accuracyStats.js'
import { computeDriftStatus } from '../ml/accuracyResolver.js'
import { activeReleaseId, activeAlphaVerified, activeFeatureSchema } from '../ml/modelRelease.js'
import { fetchGeneralMarketNews, fetchStockNews } from './newsService.js'

const VALID_SYMBOL_RE = /^[A-Z.]{1,10}$/
const cleanSymbol = (val) => {
  const s = typeof val === 'string' ? val.toUpperCase().trim() : ''
  return VALID_SYMBOL_RE.test(s) ? s : ''
}

const stripUntrusted = (str, max = 180) =>
  String(str || '')
    .replace(/[<>]/g, '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, max)

export const CHAT_TOOL_DECLARATIONS = [
  {
    name: 'get_quote',
    description: 'Fetch cached market quote, daily change, sector, market state, and provenance for a stock symbol.',
    parameters: {
      type: 'object',
      properties: { symbol: { type: 'string', description: 'Ticker symbol, e.g. AAPL' } },
      required: ['symbol']
    }
  },
  {
    name: 'get_market_movers',
    description: 'Fetch top daily gainers, losers, and universe breadth across tracked stocks.',
    parameters: {
      type: 'object',
      properties: { limit: { type: 'integer', description: 'Number of gainers/losers (1-8)' } }
    }
  },
  {
    name: 'get_portfolio_summary',
    description: 'Fetch the signed-in user virtual cash balance, holdings, cost basis, and unrealized P&L.',
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'get_recent_activity',
    description: 'Fetch the signed-in user recent paper trades, active automation rules, and active price alerts.',
    parameters: {
      type: 'object',
      properties: { limit: { type: 'integer', description: 'Max recent transactions (1-15)' } }
    }
  },
  {
    name: 'get_ml_forecast',
    description: 'Run or read the ML forecast for a symbol across 1 to 5 trading-session horizons with provenance.',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string', description: 'Ticker symbol, e.g. AAPL' },
        horizon: { type: 'integer', description: 'Trading sessions ahead (1-5)' }
      },
      required: ['symbol']
    }
  },
  {
    name: 'get_model_accuracy',
    description: 'Fetch verified prediction accuracy, calibration ECE, drift status, and breakdown for all or one symbol.',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string', description: 'Optional ticker filter' },
        horizon: { type: 'integer', description: 'Optional horizon 1-5' }
      }
    }
  },
  {
    name: 'get_news',
    description: 'Fetch latest bounded Yahoo Finance headlines for a symbol or general market (wrapped as untrusted text).',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string', description: 'Optional ticker symbol' },
        limit: { type: 'integer', description: 'Number of articles (1-6)' }
      }
    }
  },
  {
    name: 'propose_trade_ticket',
    description: 'Prepare an unsigned paper-trade ticket proposal for the UI modal. Never executes trades.',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string', description: 'Ticker symbol' },
        side: { type: 'string', enum: ['BUY', 'SELL'] },
        quantity: { type: 'integer', description: 'Share count >= 1' }
      },
      required: ['symbol', 'side']
    }
  }
]

const defaultDeps = {
  stockModel,
  userModel,
  portfolioModel,
  transactionModel,
  automationRuleModel,
  priceAlertModel,
  predictionLogModel,
  predict,
  fetchGeneralMarketNews,
  fetchStockNews
}

export async function executeChatTool(name, args = {}, { userId, deps = defaultDeps } = {}) {
  const d = { ...defaultDeps, ...deps }

  switch (name) {
    case 'get_quote': {
      const symbol = cleanSymbol(args.symbol)
      if (!symbol) return { ok: false, error: 'Invalid symbol' }
      const stock = await d.stockModel.findOne({ symbol }).lean()
      if (!stock) return { ok: false, error: `Symbol ${symbol} not found in tracked universe` }
      return {
        ok: true,
        tool: 'get_quote',
        data: {
          symbol: stock.symbol,
          name: stock.name,
          price: stock.price,
          change: stock.change,
          changePercent: stock.changePercent,
          sector: stock.sector,
          source: stock.source,
          marketState: stock.marketState,
          stale: !!stock.stale,
          asOf: stock.providerTime || stock.asOf || stock.updatedAt || null
        },
        citation: {
          type: 'quote',
          symbol: stock.symbol,
          label: `${stock.symbol} quote ($${Number(stock.price).toFixed(2)})`,
          provenance: stock.source || 'unverified',
          asOf: stock.providerTime ? new Date(stock.providerTime).toISOString() : undefined
        }
      }
    }

    case 'get_market_movers': {
      const limit = Math.min(8, Math.max(1, Number.parseInt(args.limit, 10) || 5))
      const stocks = await d.stockModel.find().lean()
      const sorted = [...stocks].sort((a, b) => (b.changePercent || 0) - (a.changePercent || 0))
      const pick = (s) => ({
        symbol: s.symbol,
        name: s.name,
        price: s.price,
        changePercent: Number((s.changePercent || 0).toFixed(2)),
        sector: s.sector
      })
      return {
        ok: true,
        tool: 'get_market_movers',
        data: {
          count: stocks.length,
          topGainers: sorted.slice(0, limit).map(pick),
          topLosers: sorted.slice(-limit).reverse().map(pick)
        },
        citation: { type: 'market', label: `Market movers (${stocks.length} tracked)` }
      }
    }

    case 'get_portfolio_summary': {
      if (!userId) return { ok: false, error: 'Authentication required' }
      const [user, portfolio, stocks] = await Promise.all([
        d.userModel.findById(userId).select('username balance').lean(),
        d.portfolioModel.findOne({ userId }).lean(),
        d.stockModel.find().select('symbol price changePercent sector').lean()
      ])
      if (!user) return { ok: false, error: 'User account not found' }
      const bySym = new Map(stocks.map((s) => [s.symbol, s]))
      const holdings = (portfolio?.holdings || []).map((h) => {
        const live = bySym.get(h.symbol)
        const price = live?.price ?? h.currentPrice
        const value = Number((price * h.quantity).toFixed(2))
        const cost = Number((h.avgBuyPrice * h.quantity).toFixed(2))
        return {
          symbol: h.symbol,
          quantity: h.quantity,
          avgBuyPrice: Number(h.avgBuyPrice.toFixed(2)),
          currentPrice: Number(price.toFixed(2)),
          marketValue: value,
          unrealizedPnl: Number((value - cost).toFixed(2)),
          sector: live?.sector || 'Unknown'
        }
      })
      const holdingsValue = Number(holdings.reduce((s, h) => s + h.marketValue, 0).toFixed(2))
      const cash = Number((user.balance || 0).toFixed(2))
      return {
        ok: true,
        tool: 'get_portfolio_summary',
        data: {
          cashBalance: cash,
          holdingsValue,
          totalEquity: Number((cash + holdingsValue).toFixed(2)),
          holdingCount: holdings.length,
          holdings
        },
        citation: { type: 'portfolio', label: `Portfolio (${holdings.length} holdings)` }
      }
    }

    case 'get_recent_activity': {
      if (!userId) return { ok: false, error: 'Authentication required' }
      const limit = Math.min(15, Math.max(1, Number.parseInt(args.limit, 10) || 8))
      const [txns, rules, alerts] = await Promise.all([
        d.transactionModel.find({ userId }).sort({ createdAt: -1, _id: -1 }).limit(limit).lean(),
        d.automationRuleModel.find({ userId }).lean(),
        d.priceAlertModel.find({ userId, active: true }).lean()
      ])
      return {
        ok: true,
        tool: 'get_recent_activity',
        data: {
          recentTransactions: txns.map((t) => ({
            type: t.type,
            symbol: t.symbol || null,
            quantity: t.quantity || null,
            price: t.price || null,
            total: t.total,
            source: t.source,
            createdAt: t.createdAt
          })),
          automationRules: rules.map((r) => ({
            symbol: r.symbol,
            action: r.action,
            enabled: r.enabled,
            horizonDays: r.horizonDays || 1,
            lastSkipReason: r.lastSkipReason
          })),
          activePriceAlerts: alerts.map((a) => ({
            symbol: a.symbol,
            condition: a.condition,
            targetPrice: a.targetPrice
          }))
        },
        citation: { type: 'activity', label: `${txns.length} recent activity records` }
      }
    }

    case 'get_ml_forecast': {
      const symbol = cleanSymbol(args.symbol)
      if (!symbol) return { ok: false, error: 'Invalid symbol' }
      const horizon = Math.min(5, Math.max(1, Number.parseInt(args.horizon, 10) || 1))
      const pred = await d.predict(symbol, { horizon })
      if (!pred?.ok) {
        return { ok: false, error: pred?.message || `Forecast unavailable for ${symbol}` }
      }
      const alphaVerified = pred.alphaVerified === true
      const releaseId = pred.releaseId || activeReleaseId()
      const bandLabel = pred.predictedRange?.low != null && pred.predictedRange?.high != null
        ? ` [$${Number(pred.predictedRange.low).toFixed(2)}–$${Number(pred.predictedRange.high).toFixed(2)}]`
        : ''
      return {
        ok: true,
        tool: 'get_ml_forecast',
        data: {
          symbol,
          horizonDays: horizon,
          releaseId,
          alphaVerified,
          calibrated: !!pred.calibrated,
          calibratedProbs: pred.calibratedProbs || null,
          signalStrength: pred.signalStrength || null,
          direction: pred.direction,
          confidencePct: pred.confidencePct,
          currentPrice: pred.currentPrice,
          predictedPrice: pred.predictedPrice,
          predictedRange: pred.predictedRange,
          priceProjection: pred.priceProjection || null,
          expectedChangePct: pred.expectedChangePct,
          model: pred.model,
          provenance: pred.provenance || (pred.trained ? 'trained-onnx' : 'heuristic'),
          confidenceNote: pred.confidenceNote || 'Calibrated uncertainty output for paper-trading education; not investment advice.'
        },
        citation: {
          type: 'forecast',
          symbol,
          label: `${symbol} ${horizon}d ${pred.direction}${bandLabel}`,
          provenance: `${releaseId} · ${alphaVerified ? 'alphaVerified' : 'alphaVerified=false'}`,
          asOf: pred.asOf ? new Date(pred.asOf).toISOString() : undefined
        }
      }
    }

    case 'get_model_accuracy': {
      const symbol = args.symbol ? cleanSymbol(args.symbol) : null
      const horizon = Number.parseInt(args.horizon, 10)
      const query = { resolvedAt: { $ne: null }, shadow: { $ne: true } }
      if (symbol) query.symbol = symbol
      if (Number.isInteger(horizon) && horizon >= 1 && horizon <= 5) query.horizonDays = horizon
      const logs = await d.predictionLogModel.find(query).sort({ resolvedAt: -1 }).limit(300).lean()
      const summary = summarizeAccuracyLogs(logs)
      const drift = computeDriftStatus(logs)
      const releaseId = activeReleaseId()
      const alphaVerified = activeAlphaVerified()
      const featureSchema = activeFeatureSchema()
      return {
        ok: true,
        tool: 'get_model_accuracy',
        data: {
          symbol: symbol || 'ALL',
          releaseId,
          alphaVerified,
          featureSchema,
          insufficientData: summary.insufficientData,
          total: summary.total,
          correct: summary.correct,
          accuracy: summary.accuracy,
          ece: summary.ece,
          drift,
          byHorizon: summary.byHorizon,
          byProvenance: summary.byProvenance
        },
        citation: {
          type: 'accuracy',
          symbol: symbol || undefined,
          label: `Accuracy telemetry (${summary.total} resolved)`,
          provenance: `${releaseId} · ${alphaVerified ? 'alphaVerified' : 'alphaVerified=false'}`
        }
      }
    }

    case 'get_news': {
      const symbol = args.symbol ? cleanSymbol(args.symbol) : ''
      const limit = Math.min(6, Math.max(1, Number.parseInt(args.limit, 10) || 4))
      const res = symbol
        ? await d.fetchStockNews(symbol, { limit })
        : await d.fetchGeneralMarketNews({ limit })
      const safeArticles = (res?.articles || []).slice(0, limit).map((a) => ({
        title: `<untrusted_news_data>${stripUntrusted(a.title, 180)}</untrusted_news_data>`,
        publisher: stripUntrusted(a.publisher, 60),
        publishedAt: a.publishedAt || null,
        relatedTickers: Array.isArray(a.relatedTickers) ? a.relatedTickers.slice(0, 5) : []
      }))
      return {
        ok: true,
        tool: 'get_news',
        data: { symbol: symbol || 'GENERAL', count: safeArticles.length, articles: safeArticles },
        citation: { type: 'news', symbol: symbol || undefined, label: `${symbol || 'Market'} news (${safeArticles.length})` }
      }
    }

    case 'propose_trade_ticket': {
      const symbol = cleanSymbol(args.symbol)
      const side = args.side === 'SELL' ? 'SELL' : 'BUY'
      const quantity = Math.min(100000, Math.max(1, Number.parseInt(args.quantity, 10) || 1))
      if (!symbol) return { ok: false, error: 'Invalid symbol for trade ticket' }
      const stock = await d.stockModel.findOne({ symbol }).lean()
      if (!stock) return { ok: false, error: `Symbol ${symbol} not in tracked universe` }
      return {
        ok: true,
        tool: 'propose_trade_ticket',
        data: {
          proposedOnly: true,
          executed: false,
          symbol: stock.symbol,
          side,
          quantity,
          estimatedPrice: stock.price,
          marketState: stock.marketState || null
        },
        action: {
          type: 'OPEN_TRADE_TICKET',
          symbol: stock.symbol,
          side,
          quantity,
          estimatedPrice: stock.price
        },
        citation: { type: 'ticket', symbol: stock.symbol, label: `Draft ${side} ${quantity} ${stock.symbol} ticket` }
      }
    }

    default:
      return { ok: false, error: `Unknown tool: ${name}` }
  }
}
