# token-unlocks-x402

Микросервис, продающий **данные о ближайших разблокировках токенов** ботам и агентам за USDC-микроплатежи по протоколу [x402](https://x402.org).

| Параметр       | Значение                            |
|----------------|-------------------------------------|
| Цена запроса   | **0.01 USDC** (10000 atomic units)  |
| Кэш TTL        | **5 минут**                         |
| Категория      | **DeFi**                            |
| Сеть           | Base Mainnet (`eip155:8453`)        |
| Источники данных | DropsTab (primary) + DefiLlama (free fallback) |

---

## Источники данных

| Источник | API ключ | Покрытие | Качество данных |
|----------|----------|----------|-----------------|
| **DropsTab** | Нужен (бесплатный через [Builders Program](https://dropstab.com/research/product/how-to-get-free-crypto-data-with-drops-tab-builders-program)) | 500+ токенов | ⭐⭐⭐⭐⭐ Institutional-grade |
| **DefiLlama** | Не нужен | 200+ токенов | ⭐⭐⭐⭐ High quality |

**Логика выбора источника:**
- Если `DROPSTAB_API_KEY` задан → DropsTab (точные данные + fallback на DefiLlama при rate limit)
- Если ключа нет → DefiLlama (бесплатно, без ключа)

---

## Требования

- Node.js ≥ 18
- EVM-кошелёк для получения USDC (рекомендуется **Bybit Web3 Wallet**, сеть Base)

---

## Установка

```bash
git clone <your-repo-url>
cd token-unlocks-x402
npm install
```

---

## Настройка `.env`

```bash
cp .env.example .env
```

Минимальная конфигурация (только DefiLlama, без ключа):

```env
PAY_TO_ADDRESS=0xТвойBybitWeb3Адрес
```

Полная конфигурация (DropsTab + DefiLlama):

```env
PAY_TO_ADDRESS=0xТвойBybitWeb3Адрес
DROPSTAB_API_KEY=dt_xxxxxxxxxxxxxxxx
PORT=3000
FACILITATOR_URL=https://x402.org/facilitator
NETWORK=eip155:8453
```

### Как получить ключ DropsTab бесплатно

1. Открой [Builders Program](https://dropstab.com/research/product/how-to-get-free-crypto-data-with-drops-tab-builders-program)
2. Заполни форму заявки (описание проекта, email)
3. Обычно одобряют за 1-3 дня
4. Вставь ключ в `DROPSTAB_API_KEY`

> Если ключа нет — сервис автоматически использует **DefiLlama** (бесплатно, без регистрации).

---

## Локальный запуск

```bash
# Разработка (авто-перезапуск)
npm run dev

# Продакшн
npm start
```

Вывод при старте без ключа DropsTab:

```
[WARN]  DROPSTAB_API_KEY не задан — используется DefiLlama (бесплатный fallback)

🔓  token-unlocks-x402 запущен на порту 3000
   Сеть:         eip155:8453
   Цена:         0.01 USDC (10000 atomic units)
   Данные:       DefiLlama (нет ключа DropsTab)
   Кэш TTL:      300 секунд
```

---

## Эндпоинты

### `GET /health` — без оплаты

```bash
curl http://localhost:3000/health
```

```json
{
  "status": "ok",
  "service": "token-unlocks-x402",
  "network": "eip155:8453",
  "data_source": "DropsTab (primary) + DefiLlama (fallback)",
  "cache": { "size": 4, "ttl_sec": 300 }
}
```

---

### `GET /.well-known/x402` — без оплаты

```bash
curl http://localhost:3000/.well-known/x402
```

```json
{
  "version": "1",
  "service": "Token Unlocks API",
  "description": "Upcoming token unlock schedules for crypto projects",
  "category": "DeFi",
  "endpoints": [
    {
      "path": "/api/unlocks",
      "payment": { "amount": "10000 atomic units (0.01 USDC)" },
      "supported_tokens": ["BTC", "ETH", "SOL", "ARB", "OP", ...]
    }
  ]
}
```

---

### `GET /api/unlocks?symbol=<SYMBOL>` — **требует оплату 0.01 USDC**

Поддерживаемые символы: `BTC`, `ETH`, `SOL`, `BNB`, `ADA`, `DOT`, `AVAX`, `MATIC`, `ARB`, `OP`, `SUI`, `APT`, `ATOM`, `LINK`, `UNI`, `AAVE`, `SEI`, `STX`, `NEAR`, `FTM`, `INJ`, `TIA`, `DYDX`, `JUP`, `PYTH`, `WIF`, `BONK`, `STRK`, `ZK`, `ALT`, `EIGEN`, `ENA`, `IO`, `ZRO`

```bash
# Без оплаты → 402
curl http://localhost:3000/api/unlocks?symbol=SOL

# С оплатой (x402-клиент подставит заголовок автоматически)
curl -H "X-PAYMENT: <signed>" http://localhost:3000/api/unlocks?symbol=ARB
```

**Ответ (200) с DropsTab:**

```json
{
  "symbol": "SOL",
  "name": "Solana",
  "next_unlock_date": "2026-04-15",
  "next_unlock_amount": 11300000,
  "next_unlock_pct": 1.13,
  "total_unlocked_share": 82.4,
  "upcoming_unlocks": [
    { "date": "2026-04-15", "amount": 11300000, "type": "linear", "description": "..." },
    { "date": "2026-05-15", "amount": 11300000, "type": "linear", "description": null }
  ],
  "metrics": {
    "total_locked": 89500000,
    "total_unlocked": 462000000,
    "total_supply": 551500000
  },
  "source": "DropsTab",
  "timestamp": "2026-03-31T12:00:00.000Z",
  "cached": false
}
```

**Ответ (200) с DefiLlama (fallback):**

```json
{
  "symbol": "ARB",
  "name": "arbitrum",
  "next_unlock_date": "2026-04-16",
  "next_unlock_amount": 92300000,
  "next_unlock_pct": null,
  "total_unlocked_share": 39.2,
  "upcoming_unlocks": [
    { "date": "2026-04-16", "amount": 92300000, "type": "cliff", "description": "Team & Advisors" },
    { "date": "2026-05-16", "amount": 92300000, "type": "linear", "description": null }
  ],
  "metrics": null,
  "source": "DefiLlama",
  "timestamp": "2026-03-31T12:00:00.000Z",
  "cached": false
}
```

---

## Деплой на Render.com

### 1. Создай репозиторий

```bash
cd token-unlocks-x402
git init
git add server.js package.json .env.example .gitignore README.md
git commit -m "feat: token-unlocks-x402 — token vesting data via x402"
git remote add origin https://github.com/<username>/token-unlocks-x402.git
git push -u origin main
```

### 2. Создай Web Service на Render

1. [render.com](https://render.com) → **New → Web Service** → подключи репозиторий.
2. Настройки:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/health`
3. **Environment Variables:**

   | Key                | Value                              | Обязательно |
   |--------------------|------------------------------------|-------------|
   | `PAY_TO_ADDRESS`   | `0xТвойBybitWeb3Адрес`             | ✅           |
   | `DROPSTAB_API_KEY` | `dt_xxxxxxxx` (или оставь пустым)  | ❌           |
   | `FACILITATOR_URL`  | `https://x402.org/facilitator`     | ❌           |
   | `NETWORK`          | `eip155:8453`                      | ❌           |

   > `PORT` **не добавляй** — Render устанавливает его автоматически.

4. **Deploy** → дождись статуса `Live`.

Сервис доступен по адресу: `https://token-unlocks-x402.onrender.com`

---

## Регистрация в ScoutGate

[ScoutGate](https://scoutgate.io) — DeFi-каталог x402-сервисов.

### Шаг 1. Проверь метаданные после деплоя

```bash
curl https://token-unlocks-x402.onrender.com/.well-known/x402
```

### Шаг 2. Зарегистрируй сервис (цена 0.01 USDC, категория DeFi)

```bash
curl -X POST https://api.scoutgate.io/v1/services/register \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://token-unlocks-x402.onrender.com",
    "metadataUrl": "https://token-unlocks-x402.onrender.com/.well-known/x402",
    "name": "Token Unlocks API",
    "description": "Upcoming token unlock schedules for crypto projects",
    "category": "DeFi",
    "tags": ["token-unlocks", "vesting", "defi", "on-chain"],
    "price": {
      "amount": "10000",
      "currency": "USDC",
      "network": "eip155:8453",
      "human_readable": "0.01 USDC"
    }
  }'
```

### Шаг 3. Обновление записи

```bash
curl -X PATCH https://api.scoutgate.io/v1/services/<your-service-id> \
  -H "Authorization: Bearer <your-token>" \
  -H "Content-Type: application/json" \
  -d '{ "price": { "amount": "10000", "human_readable": "0.01 USDC" } }'
```

---

## Сравнение всех сервисов экосистемы

| Параметр          | weather-x402    | crypto-x402      | **token-unlocks-x402** |
|-------------------|-----------------|------------------|------------------------|
| Данные            | Погода          | Курсы крипты     | **Разблокировки токенов** |
| Источник          | OpenWeatherMap  | CoinGecko        | **DropsTab + DefiLlama** |
| API ключ          | Нужен           | Не нужен         | **Опционально**        |
| Цена запроса      | 0.001 USDC      | 0.005 USDC       | **0.01 USDC**          |
| Кэш TTL           | 30 минут        | 30 секунд        | **5 минут**            |
| Категория         | —               | DeFi             | **DeFi**               |
| Данных в ответе   | 8 полей         | 6 полей          | **12 полей**           |

---

## Структура проекта

```
token-unlocks-x402/
├── server.js        # Основной сервер (ES modules)
├── package.json     # Зависимости и скрипты
├── .env.example     # Шаблон переменных окружения
├── .gitignore       # Исключает node_modules и .env
└── README.md        # Документация
```
