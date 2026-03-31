import 'dotenv/config';
import express from 'express';
import { routeAwarePaymentMiddleware } from '@armory-sh/middleware-express-v4';

// ─── Config ──────────────────────────────────────────────────────────────────

const PORT             = process.env.PORT             || 3000;
const PAY_TO_ADDRESS   = process.env.PAY_TO_ADDRESS;
const FACILITATOR_URL  = process.env.FACILITATOR_URL  || 'https://x402.org/facilitator';
const NETWORK          = process.env.NETWORK          || 'eip155:8453'; // base-mainnet
const DROPSTAB_API_KEY = process.env.DROPSTAB_API_KEY || '';

// USDC-адреса по сети
const USDC_ASSET =
  NETWORK === 'eip155:84532'
    ? '0x036CbD53842c5426634e7929541eC2318f3dCF7e'  // Base Sepolia USDC
    : '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'; // Base Mainnet USDC

// 0.01 USDC (6 decimals) → 10000 atomic units
const PRICE_ATOMIC = '10000';
const PRICE_HUMAN  = '0.01';

// API base URLs
const DROPSTAB_BASE  = 'https://public-api.dropstab.com/api/v1';
const DEFILLAMA_BASE = 'https://api.llama.fi';

// ─── Startup validation ───────────────────────────────────────────────────────

if (!PAY_TO_ADDRESS || PAY_TO_ADDRESS === '0xYourBybitWeb3WalletAddressHere') {
  console.error('[ERROR] PAY_TO_ADDRESS не задан в .env');
  console.error('        Вставь адрес своего кошелька (Bybit Web3 Wallet, Base-сеть).');
  process.exit(1);
}

if (!DROPSTAB_API_KEY) {
  console.warn('[WARN]  DROPSTAB_API_KEY не задан — используется DefiLlama (бесплатный fallback).');
  console.warn('        Для точных данных получи ключ DropsTab Builders: https://dropstab.com/coins/api');
}

// ─── Symbol → slug mappings ───────────────────────────────────────────────────

/**
 * DropsTab использует slug вида "solana", "ethereum" и т.д.
 * Если символ не найден в таблице, передаём его напрямую как slug.
 */
const DROPSTAB_SLUGS = {
  btc:    'bitcoin',
  eth:    'ethereum',
  sol:    'solana',
  bnb:    'bnb',
  ada:    'cardano',
  dot:    'polkadot',
  avax:   'avalanche',
  matic:  'polygon',
  pol:    'polygon',
  arb:    'arbitrum',
  op:     'optimism',
  sui:    'sui',
  apt:    'aptos',
  atom:   'cosmos',
  link:   'chainlink',
  uni:    'uniswap',
  aave:   'aave',
  sei:    'sei',
  stx:    'stacks',
  near:   'near',
  ftm:    'fantom',
  inj:    'injective',
  tia:    'celestia',
  dydx:   'dydx',
  jup:    'jupiter',
  pyth:   'pyth',
  wif:    'dogwifhat',
  bonk:   'bonk',
  strk:   'starknet',
  zk:     'zksync',
  alt:    'altlayer',
  eigen:  'eigenlayer',
  ena:    'ethena',
  io:     'io-net',
  zro:    'layerzero',
};

/**
 * DefiLlama использует lowercase slug, совпадающий с названием протокола.
 * Для большинства токенов slug совпадает с DROPSTAB_SLUGS.
 */
const DEFILLAMA_SLUGS = {
  ...DROPSTAB_SLUGS,
  // Уточнения для DefiLlama
  bnb:    'binance-coin',
  matic:  'polygon',
  pol:    'polygon',
  avax:   'avalanche',
  arb:    'arbitrum',
  op:     'optimism',
  dydx:   'dydx-chain',
  stx:    'stacks',
  strk:   'starknet',
  eigen:  'eigenlayer',
};

function resolveSlug(symbol, map) {
  const sym = symbol.toLowerCase().trim();
  return map[sym] || sym; // fallback: передаём символ как slug напрямую
}

// ─── In-memory cache (TTL 5 minutes) ─────────────────────────────────────────

const cache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 минут

function getCached(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) { cache.delete(key); return null; }
  return entry.data;
}

function setCache(key, data) {
  cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

// ─── Source: DropsTab ─────────────────────────────────────────────────────────

/**
 * Возвращает данные о разблокировках с DropsTab.
 * Требует DROPSTAB_API_KEY (бесплатный через Builders Program).
 *
 * Документация: https://api-docs.dropstab.com/reference/allbycoinslug
 *
 * Пример ответа:
 * {
 *   "status": "OK",
 *   "data": {
 *     "coin": "Solana",
 *     "date": "2026-04-15",          ← следующая разблокировка
 *     "percentage": 1.13,            ← % от total supply
 *     "amount": 11300000,            ← количество токенов
 *     "unlockSchedule": [ ... ],
 *     "metrics": {
 *       "totalLocked": 50000000,
 *       "totalUnlocked": 450000000,
 *       "totalSupply": 500000000
 *     }
 *   }
 * }
 */
async function fetchFromDropsTab(symbol) {
  const slug = resolveSlug(symbol, DROPSTAB_SLUGS);

  const url = `${DROPSTAB_BASE}/tokenUnlocks/${encodeURIComponent(slug)}`;
  const response = await fetch(url, {
    headers: {
      'Accept':        'application/json',
      'Authorization': `Bearer ${DROPSTAB_API_KEY}`,
    },
    signal: AbortSignal.timeout(8000),
  });

  if (response.status === 401 || response.status === 403) {
    throw { status: 401, code: 'INVALID_API_KEY', message: 'Неверный DROPSTAB_API_KEY. Проверь .env.' };
  }
  if (response.status === 429) {
    throw { status: 429, code: 'RATE_LIMITED', message: 'DropsTab: превышен лимит запросов (100/мин)' };
  }
  if (response.status === 404) {
    throw { status: 404, code: 'TOKEN_NOT_FOUND', message: `DropsTab: токен «${symbol}» не найден. Проверь символ.` };
  }
  if (!response.ok) {
    throw { status: 502, code: 'UPSTREAM_ERROR', message: `DropsTab вернул HTTP ${response.status}` };
  }

  const json = await response.json();

  // Проверяем статус ответа DropsTab
  if (json.status && json.status !== 'OK') {
    throw { status: 404, code: 'TOKEN_NOT_FOUND', message: `DropsTab: нет данных для «${symbol}»` };
  }

  const d = json.data;
  if (!d) {
    throw { status: 404, code: 'NO_DATA', message: `DropsTab: пустые данные для «${symbol}»` };
  }

  // Вычисляем total_unlocked_share из metrics, если есть
  let totalUnlockedShare = d.percentage ?? null;
  if (d.metrics?.totalSupply && d.metrics?.totalUnlocked) {
    totalUnlockedShare = parseFloat(
      ((d.metrics.totalUnlocked / d.metrics.totalSupply) * 100).toFixed(2)
    );
  }

  // Собираем ближайшие разблокировки из расписания (до 5 событий)
  const upcoming = Array.isArray(d.unlockSchedule)
    ? d.unlockSchedule
        .filter(e => new Date(e.date) > new Date())
        .sort((a, b) => new Date(a.date) - new Date(b.date))
        .slice(0, 5)
        .map(e => ({
          date:       e.date,
          amount:     e.amount,
          percentage: e.percentage ?? null,
          type:       e.type ?? 'unknown',
        }))
    : [];

  return {
    symbol:               symbol.toUpperCase(),
    name:                 d.coin || null,
    next_unlock_date:     d.date  || (upcoming[0]?.date ?? null),
    next_unlock_amount:   d.amount ?? (upcoming[0]?.amount ?? null),
    next_unlock_pct:      d.percentage ?? (upcoming[0]?.percentage ?? null),
    total_unlocked_share: totalUnlockedShare,
    upcoming_unlocks:     upcoming,
    metrics: d.metrics
      ? {
          total_locked:    d.metrics.totalLocked   ?? null,
          total_unlocked:  d.metrics.totalUnlocked ?? null,
          total_supply:    d.metrics.totalSupply   ?? null,
        }
      : null,
    source:    'DropsTab',
    timestamp: new Date().toISOString(),
  };
}

// ─── Source: DefiLlama (free fallback) ───────────────────────────────────────

/**
 * Возвращает данные о разблокировках с DefiLlama (бесплатно, без ключа).
 *
 * Endpoint: GET https://api.llama.fi/emission/{protocol}
 *
 * Пример ответа:
 * {
 *   "name": "...",
 *   "data": {
 *     "metadata": { "token": "SOL", "tokenDecimals": 9 },
 *     "events": [
 *       {
 *         "type": "cliff" | "linear",
 *         "timestamp": 1753920000,   ← unix seconds
 *         "unlockTokens": "5000000",
 *         "description": "..."
 *       }
 *     ],
 *     "categories": { ... }
 *   }
 * }
 */
async function fetchFromDefiLlama(symbol) {
  const slug = resolveSlug(symbol, DEFILLAMA_SLUGS);

  const url = `${DEFILLAMA_BASE}/emission/${encodeURIComponent(slug)}`;
  const response = await fetch(url, {
    headers: { 'Accept': 'application/json' },
    signal:  AbortSignal.timeout(8000),
  });

  if (response.status === 404) {
    throw {
      status:  404,
      code:    'TOKEN_NOT_FOUND',
      message: `DefiLlama: токен «${symbol}» не найден. Попробуй полное название (solana, ethereum…)`,
    };
  }
  if (!response.ok) {
    throw { status: 502, code: 'UPSTREAM_ERROR', message: `DefiLlama вернул HTTP ${response.status}` };
  }

  const json = await response.json();

  // Нормализуем структуру — DefiLlama может вернуть events на разных уровнях
  const events =
    json?.data?.events     ||
    json?.events           ||
    json?.data?.data?.events ||
    [];

  const metadata =
    json?.data?.metadata   ||
    json?.metadata         ||
    {};

  // Сортируем все события по времени и фильтруем прошедшие
  const nowSec   = Math.floor(Date.now() / 1000);
  const upcoming = events
    .filter(e => {
      const ts = Number(e.timestamp ?? e.date ?? 0);
      return ts > nowSec;
    })
    .sort((a, b) => Number(a.timestamp ?? a.date) - Number(b.timestamp ?? b.date));

  if (upcoming.length === 0) {
    throw {
      status:  404,
      code:    'NO_UPCOMING_UNLOCKS',
      message: `DefiLlama: нет предстоящих разблокировок для «${symbol}»`,
    };
  }

  const next = upcoming[0];
  const nextTs     = Number(next.timestamp ?? next.date);
  const nextDate   = new Date(nextTs * 1000).toISOString().split('T')[0];
  const nextAmount = next.unlockTokens != null
    ? parseFloat(next.unlockTokens)
    : (next.amount != null ? parseFloat(next.amount) : null);

  // Считаем total_unlocked_share: сумма прошедших событий / total supply
  const pastEvents = events.filter(e => Number(e.timestamp ?? e.date ?? 0) <= nowSec);
  const pastTotal  = pastEvents.reduce((acc, e) => {
    const amt = parseFloat(e.unlockTokens ?? e.amount ?? 0);
    return acc + (isNaN(amt) ? 0 : amt);
  }, 0);
  const totalAll   = events.reduce((acc, e) => {
    const amt = parseFloat(e.unlockTokens ?? e.amount ?? 0);
    return acc + (isNaN(amt) ? 0 : amt);
  }, 0);
  const totalUnlockedShare = totalAll > 0
    ? parseFloat(((pastTotal / totalAll) * 100).toFixed(2))
    : null;

  // Берём до 5 ближайших событий
  const upcomingList = upcoming.slice(0, 5).map(e => ({
    date:        new Date(Number(e.timestamp ?? e.date) * 1000).toISOString().split('T')[0],
    amount:      e.unlockTokens != null ? parseFloat(e.unlockTokens) : parseFloat(e.amount ?? 0),
    type:        e.type ?? e.category ?? 'unknown',
    description: e.description ?? null,
  }));

  return {
    symbol:               symbol.toUpperCase(),
    name:                 metadata.token || json.name || null,
    next_unlock_date:     nextDate,
    next_unlock_amount:   nextAmount,
    next_unlock_pct:      null,     // DefiLlama не всегда даёт % напрямую
    total_unlocked_share: totalUnlockedShare,
    upcoming_unlocks:     upcomingList,
    metrics:              null,     // недоступно в бесплатном DefiLlama
    source:               'DefiLlama',
    timestamp:            new Date().toISOString(),
  };
}

// ─── Orchestrator ─────────────────────────────────────────────────────────────

async function fetchUnlockData(symbol) {
  // Если ключ DropsTab задан — используем его как основной источник
  if (DROPSTAB_API_KEY) {
    try {
      return await fetchFromDropsTab(symbol);
    } catch (err) {
      // При rate limit или временных ошибках сервера — fallback на DefiLlama
      if (err.status === 429 || err.status === 502 || err.status === 503) {
        console.warn(`[WARN] DropsTab недоступен (${err.code}), переключение на DefiLlama`);
        return await fetchFromDefiLlama(symbol);
      }
      throw err; // 401, 404 и другие — пробрасываем как есть
    }
  }

  // Без ключа — сразу идём в DefiLlama
  return await fetchFromDefiLlama(symbol);
}

// ─── Express app ──────────────────────────────────────────────────────────────

const app = express();
app.use(express.json());

// ─── Payment middleware (только /api/unlocks) ─────────────────────────────────

app.use(
  routeAwarePaymentMiddleware({
    perRouteConfig: {
      '/api/unlocks': {
        facilitatorUrl: FACILITATOR_URL,
        requirements: {
          scheme:            'exact',
          network:           NETWORK,
          amount:            PRICE_ATOMIC,
          asset:             USDC_ASSET,
          payTo:             PAY_TO_ADDRESS,
          maxTimeoutSeconds: 300,
          extra:             {},
        },
      },
    },
  })
);

// ─── Routes ───────────────────────────────────────────────────────────────────

// Health check
app.get('/health', (_req, res) => {
  res.json({
    status:      'ok',
    service:     'token-unlocks-x402',
    time:        new Date().toISOString(),
    network:     NETWORK,
    payTo:       PAY_TO_ADDRESS,
    data_source: DROPSTAB_API_KEY ? 'DropsTab (primary) + DefiLlama (fallback)' : 'DefiLlama (free)',
    cache: {
      size:    cache.size,
      ttl_sec: CACHE_TTL_MS / 1000,
    },
  });
});

// x402 Discovery metadata
app.get('/.well-known/x402', (_req, res) => {
  res.json({
    version:     '1',
    service:     'Token Unlocks API',
    description: 'Upcoming token unlock schedules for crypto projects',
    category:    'DeFi',
    endpoints: [
      {
        path:        '/api/unlocks',
        method:      'GET',
        description: 'Ближайшие разблокировки токенов: дата, количество, % от supply',
        params: {
          symbol: 'string — символ токена: SOL, ETH, BTC, ARB, OP, SUI, APT…',
        },
        example:  '/api/unlocks?symbol=SOL',
        payment: {
          scheme:  'exact',
          network: NETWORK,
          asset:   USDC_ASSET,
          amount:  `${PRICE_ATOMIC} atomic units (${PRICE_HUMAN} USDC)`,
          payTo:   PAY_TO_ADDRESS,
        },
        cache_ttl_sec:    CACHE_TTL_MS / 1000,
        supported_tokens: Object.keys(DROPSTAB_SLUGS).map(s => s.toUpperCase()),
      },
    ],
    links: {
      health:    '/health',
      discovery: '/.well-known/x402',
    },
  });
});

// Protected token unlocks endpoint
app.get('/api/unlocks', async (req, res) => {
  const symbol = ((req.query.symbol || '') + '').trim();

  if (!symbol) {
    return res.status(400).json({
      error:   'BAD_REQUEST',
      message: 'Параметр symbol обязателен. Пример: /api/unlocks?symbol=SOL',
      hint:    'Поддерживаемые символы: BTC, ETH, SOL, ARB, OP, SUI, APT, SEI, TIA, DYDX, JUP, PYTH, STRK, ZK, ENA…',
    });
  }

  // Cache hit
  const cacheKey = symbol.toLowerCase();
  const cached   = getCached(cacheKey);
  if (cached) {
    return res.json({ ...cached, cached: true });
  }

  try {
    const data = await fetchUnlockData(symbol);
    setCache(cacheKey, data);
    return res.json({ ...data, cached: false });
  } catch (err) {
    const status  = err.status  || 500;
    const code    = err.code    || 'INTERNAL_ERROR';
    const message = err.message || 'Внутренняя ошибка сервера';
    return res.status(status).json({ error: code, message });
  }
});

// 404 fallback
app.use((_req, res) => {
  res.status(404).json({
    error:   'NOT_FOUND',
    message: 'Маршрут не найден',
    routes:  ['/health', '/.well-known/x402', '/api/unlocks?symbol=SOL'],
  });
});

// ─── Start ────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  const src = DROPSTAB_API_KEY ? 'DropsTab + DefiLlama fallback' : 'DefiLlama (нет ключа DropsTab)';
  console.log(`\n🔓  token-unlocks-x402 запущен на порту ${PORT}`);
  console.log(`   Сеть:         ${NETWORK}`);
  console.log(`   Токен (USDC): ${USDC_ASSET}`);
  console.log(`   Цена:         ${PRICE_HUMAN} USDC (${PRICE_ATOMIC} atomic units)`);
  console.log(`   Кошелёк:      ${PAY_TO_ADDRESS}`);
  console.log(`   Данные:       ${src}`);
  console.log(`   Кэш TTL:      ${CACHE_TTL_MS / 1000} секунд`);
  console.log(`\n   GET /health                   — статус сервиса`);
  console.log(`   GET /.well-known/x402         — метаданные Discovery`);
  console.log(`   GET /api/unlocks?symbol=SOL   — разблокировки токена\n`);
});
