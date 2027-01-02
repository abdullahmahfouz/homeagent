# HomeAgent

A conversational real-estate research assistant. Type a search in plain English,
watch the agent call MLS and mortgage tools live, and explore ranked listings on
an interactive map.

**Live demo:** https://homeagent-deuf.onrender.com
(hosted on Render's free tier; if nobody has used it recently, the first load
can take up to a minute while the server wakes up)

![HomeAgent: chat on the left, live MLS results on a map](frontend/real-estate-agent/public/img/app-overview.jpg)

| Live tool calls | Map pins |
|---|---|
| ![Tool calls rendering live in the chat](frontend/real-estate-agent/public/img/tool-calls.jpg) | ![Price pins on the Mapbox map](frontend/real-estate-agent/public/img/map-pins.jpg) |

```
┌─ HomeAgent ─────────────────────────────────────────────────────────┐
│                                                                     │
│  ┌────────────────┐ ┌───────────────────────────────────────────┐   │
│  │                │ │                                           │   │
│  │  Chat          │ │              Map                          │   │
│  │  • streaming   │ │      ●$635K   ●$595K                      │   │
│  │  • live tools  │ │              ●$719K                       │   │
│  │  • markdown    │ │                                           │   │
│  │                │ │                                           │   │
│  │  [ask…]    [→] │ │                                           │   │
│  │                │ ├───────────────────────────────────────────┤   │
│  │                │ │ [card] [card] [card] [card] →             │   │
│  └────────────────┘ └───────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────┘
```

## What it does

- **Conversational search**: describe a home in natural language (budget,
  location, beds, schools, commute, lifestyle) and the agent searches live MLS
  listings.
- **Streaming responses**: tokens stream from Gemini as they're generated.
- **Live tool-call visualization**: every `search_listings` or `calculate_mortgage`
  call renders as a spinner that flips to a checkmark + result chip when done.
- **Interactive map**: Mapbox dark map with price-pill pins. Click a pin to
  focus a listing; click a listing card to fly the map to it.
- **Horizontal listing strip**: scroll through the active result set under the
  map. Active card auto-scrolls into view.
- **Mortgage calculator**: US conventional mortgage with PMI when LTV > 80%,
  matching the backend's `calculate_mortgage` tool.

## Tech stack

| Layer    | Stack                                            |
|----------|--------------------------------------------------|
| Frontend | React 19 + Vite 8, Mapbox GL JS, plain CSS       |
| Backend  | FastAPI, Uvicorn, `google-genai` SDK             |
| Model    | Gemini Flash (`GEMINI_MODEL`, default `gemini-3.8-flash`) with function calling, thinking level `low` (`GEMINI_THINKING_LEVEL`) |
| Data     | Repliers MLS API (live US listings)              |
| Streaming| Server: `StreamingResponse` NDJSON • Client: `fetch` + `ReadableStream` |

No framework lock-in beyond React; no state-management library, no UI kit.
The agent loop is ~80 lines.

## Architecture

```
┌─ Frontend (Vite/React) ──────────────┐    ┌─ Backend (FastAPI) ─────────────┐
│                                      │    │                                 │
│   App.jsx                            │    │   server.py                     │
│   ├── streamMessage()  ─── POST ─────┼───►│   /chat/stream                  │
│   │                                  │    │      │                          │
│   │   NDJSON stream:                 │    │      ▼                          │
│   │   { type: "tool_start", … }   ◄──┼────┤   agent.run_agent_stream()      │
│   │   { type: "tool_end",   … }      │    │      │                          │
│   │   { type: "text",       … }      │    │      ├─ Gemini stream          │
│   │   { type: "done",       … }      │    │      │  (function calling)     │
│   │                                  │    │      │                          │
│   ├── AssistantTurn  ── renders ─────┤    │      ├─ search_listings()      │
│   ├── ListingMap     ── Mapbox pins  │    │      │     └─ Repliers API     │
│   └── MortgageModal  ── calc          │    │      │                          │
│                                      │    │      └─ calculate_mortgage()    │
└──────────────────────────────────────┘    └─────────────────────────────────┘
```

## Project layout

```
homeagent/
├── backend/
│   ├── agent.py          # Tool definitions + agent loop (sync + streaming)
│   ├── server.py         # FastAPI app: /chat, /chat/stream, /health
│   ├── tests/            # pytest, with Gemini and Repliers faked
│   ├── requirements.txt
│   └── .env              # GEMINI_API_KEY, REPLIERS_API_KEY
└── frontend/real-estate-agent/
    └── src/
        ├── App.jsx                       # Top-level layout + state
        ├── api.js                        # streamMessage(), sendMessage()
        ├── styles.css                    # All styling (dark theme)
        ├── lib/
        │   ├── parse.js                  # parseAgentResponse, mergeListingData
        │   ├── mortgage.js               # calcMortgage
        │   └── toolFormat.js             # Text for live tool-call rows
        └── components/
            ├── Icons.jsx
            ├── MapPanel.jsx              # Lazy-loads the map; loading + failure states
            ├── ListingMap.jsx            # Mapbox map + price-pill pins
            ├── ListingCards.jsx          # ListingCard, SideCard
            ├── StripCard.jsx             # Compact card for the bottom strip
            ├── AssistantTurn.jsx
            ├── MarkdownProse.jsx         # Inline markdown renderer
            ├── ToolLine.jsx              # Live tool-call row
            └── MortgageModal.jsx
```

## Setup

### Prerequisites

- Python 3.11+
- Node 20+
- A free [Gemini API key](https://aistudio.google.com/app/apikey)
- A free [Repliers API key](https://repliers.com) (sample tier is fine)
- A free [Mapbox public token](https://account.mapbox.com/access-tokens/)

### Backend

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env       # then fill in the keys
./.venv/bin/uvicorn server:app --reload --port 8000
```

`.env`:
```
GEMINI_API_KEY=...
REPLIERS_API_KEY=...
```

### Frontend

```bash
cd frontend/real-estate-agent
npm install
cp .env.example .env.local # then add VITE_MAPBOX_TOKEN
npm run dev                # http://localhost:5173
```

`.env.local`:
```
VITE_MAPBOX_TOKEN=pk.eyJ1...
```

### Tests

Neither suite needs an API key. CI runs both, plus lint and the build.

```bash
cd backend && pip install -r requirements-dev.txt && python -m pytest
cd frontend/real-estate-agent && npm run lint && npm test
```

## Usage

Once both servers are running, open http://localhost:5173/app and type a
request in plain English, for example:

> 3 bedroom homes in Austin under $700k with a short commute

Listings stream in as the agent searches; click a pin on the map or a card in
the strip to focus a property. Ask a follow-up like "what would the mortgage
be on the first one?" to get a payment breakdown.

## How the streaming protocol works

The frontend opens a `POST` to `/chat/stream` and reads NDJSON. The backend
yields four event types as the agent loop runs:

```json
{"type": "tool_start", "name": "search_listings", "args": {"city": "Austin", "state": "TX", "max_price": 800000}}
{"type": "tool_end",   "name": "search_listings", "result": {"count": 5, "listings": [...]}}
{"type": "text",       "chunk": "I found 5 listings in Austin..."}
{"type": "text",       "chunk": " under $800,000."}
{"type": "done",       "session_id": "abc-123", "tool_calls": [...]}
```

The frontend dispatches each event:

- `tool_start` → push a "running" entry into the assistant message's `toolEvents`.
- `tool_end` → flip the matching entry to `done` with the result.
- `text` → append to the streaming message body.
- `done` → finalize. Listings parsed from the model's `<<<LISTINGS:…>>>` block
  add a score, a reason and a few estimates to the raw tool results, matched by
  id. Prices, addresses and photos always come from the search, never the model.

If Gemini is briefly overloaded, the server retries each call up to twice before
it reports an error. Retries count toward the call limits, and nothing is retried
once part of that call's answer has been streamed.

## Data sources

- **Live data**: Repliers MLS API for the US South + Mountain West (NC, TN, TX,
  CO, FL, MO, SC, KS). Cities with strong coverage include Austin, Charlotte,
  Nashville, Tampa, Denver, Kansas City. Sampling the API at the sample tier
  returned ~29k active US listings.
- **Not available**: NYC, California, Chicago, Boston, DC, the Pacific
  Northwest, and all of Canada. CREA-controlled markets (Canada) require
  REALTOR® affiliation; the agent declines and redirects to a covered city.

The `search_listings` tool accepts a `property_type` argument but applies it as
a post-filter on the `class` field (Repliers' `type` URL param expects
`sale`/`lease`, not property class).

## Known limitations / next steps

- Listing pagination: only top 5 results are returned per query today; the API
  supports more but the agent's prompt caps it for UX.
- No persistence: sessions live in an in-memory `dict` on the backend; restart
  drops history. Easy swap to Redis or SQLite.
- Mapbox is most of the JavaScript (~1.7MB minified). It loads separately, after
  the chat is usable, but the map itself still waits for it.
- Repliers doesn't return walk scores, transit scores, commute times or nearby
  schools, so the model estimates them from neighborhood knowledge. They are not
  authoritative, and can differ between requests for the same home: Gemini 3+
  runs at its default temperature. The UI marks the ones it shows "AI est.", and
  the model is told not to give school ratings. Production would call a real
  walk-score / GreatSchools API.
- Square footage can come back as a range or not at all. A range counts as its
  low end, and a search with a minimum size leaves out homes of unknown size.

## License

[MIT](LICENSE). The bundled Geist and Newsreader fonts are under the SIL Open Font
License, and `.agents/skills/frontend-design` has its own license file.
