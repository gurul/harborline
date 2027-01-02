<p align="center">
  <img src="assets/concept.png" alt="Harborline, the calmest point in every crisis. A community-first disaster clarity system delivering localized situation summaries and movement guidance" width="100%">
</p>

<h1 align="center">Harborline</h1>

<p align="center">
  <b>Official alerts, open shelters and road risk in one calm view.</b><br>
  The database decides what is true. The model only puts it into words.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Next.js%2016-000000?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js 16">
  <img src="https://img.shields.io/badge/React%2019-20232A?style=flat-square&logo=react&logoColor=61DAFB" alt="React 19">
  <img src="https://img.shields.io/badge/Tailwind%204-0B7FA5?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind 4">
  <img src="https://img.shields.io/badge/Hono-E36002?style=flat-square&logo=hono&logoColor=white" alt="Hono">
  <img src="https://img.shields.io/badge/Zod%204-3E67B1?style=flat-square&logo=zod&logoColor=white" alt="Zod 4">
  <img src="https://img.shields.io/badge/MapLibre%20GL-396CB2?style=flat-square&logo=maplibre&logoColor=white" alt="MapLibre GL">
  <img src="https://img.shields.io/badge/Vitest-6E9F18?style=flat-square&logo=vitest&logoColor=white" alt="Vitest">
  <img src="https://img.shields.io/badge/Python-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python">
  <br>
  <a href="https://github.com/gurul/harborline/actions/workflows/ci.yml"><img src="https://github.com/gurul/harborline/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <img src="https://img.shields.io/badge/Node%2020%2B-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node 20+">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2EA44F?style=flat-square" alt="License: MIT"></a>
</p>

<p align="center">
  🏆 <b>Best Use of the Agent</b>, Sentient Labs Hackathon (50 selected builders)
</p>

<p align="center">
  <a href="#getting-started">Getting started</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/API.md">API reference</a> ·
  <a href="docs/BENCHMARK.md">Camp Fire benchmark</a>
</p>

## Overview

In a disaster, information is scattered across agency feeds, news and social posts, and AI tools that
summarize it can make things up when accuracy matters most. Harborline turns that around. It reads
official emergency feeds into one event model, keeps the source and age of every record, and lets the
language model only restate what those records say.

It is set up for California wildfire, and one region file moves it elsewhere. The demo runs offline with
no API keys.

## Features

- **Eight official sources:** NWS, USGS, FEMA, NIFC, NASA FIRMS, AirNow, and NOAA river gauges and smoke.
  None needs a key. Each has backoff, a circuit breaker and visible health.
- **Trust you can see.** Every fact shows its provider and age, with one of four labels:
  official, verified, developing or unverified.
- **Stale data is rejected.** An old shelter status still appears, but it is never recommended. An old
  fire or closure still blocks a route.
- **Routes around hazards.** Routes that cross a closure, an evacuation zone or a severe fire are
  eliminated, and the rest are ranked by risk. The answer says "lowest-risk", never "safe".
- **Checked answers.** A validator rejects unsupported wording, and the answer falls back to a
  deterministic template.
- **Contradictions stay visible.** When a social post disputes an official closure, the road stays closed
  and the dispute is shown.

The full behavior, rule by rule, is in [docs/OVERVIEW.md](docs/OVERVIEW.md).

## Evaluation

Harborline is tested against the documented record of the 2018 Camp Fire, replayed hour by hour. The
current scorecard is **9 of 12 criteria met**, 2 partial and 1 out of scope. The count is computed from
the tests, and CI fails if this page disagrees with it.

244 automated evals and 11 dashboard tests cover stale shelters, closed roads, route risk and the
answer validator. The validator is heuristic: it does not prove that every sentence from the optional LLM
matches its record ([review findings](docs/CRITICAL_REVIEW.md)). The design is grounded in
[30 checked sources](docs/RESEARCH.md).

## Tech stack

| Area | Built with |
|---|---|
| Web app (`apps/web`) | Next.js 16, React 19, Tailwind 4, MapLibre GL, TanStack Query |
| API (`services/api`) | Node, Hono, REST and server-sent events |
| Shared contract (`packages/event-schema`) | TypeScript, Zod 4, GeoJSON |
| Agent tools (`packages/agent-tools`) | Query planner, route-risk engine, composer, safety validator |
| Optional LLM wording | Anthropic or OpenAI API |
| Sentient Chat adapter (`services/sentient-agent`) | Python, Sentient Agent Framework |
| Tests and CI | Vitest, GitHub Actions |

## Architecture

```mermaid
flowchart LR
    A[NWS · USGS · FEMA · WFIGS · FIRMS<br/>AirNow · NWPS · HMS · demo] --> B[Ingestion scheduler<br/>backoff + circuit breaker]
    B --> C[Normalization<br/>merge by event id, all source records kept]
    C --> D[Verification<br/>tier x freshness x corroboration → label]
    D --> E[(EventStore<br/>MemoryStore now, PostGIS later)]
    E --> F[Deterministic services<br/>stale rejection · route-risk]
    E --> G[Agent tools<br/>plan → gather → compose → validate]
    F --> H[Hono API :8787<br/>REST + SSE]
    G --> H
    H --> I[Next.js :3000<br/>map · live feed · assistant]
```

## Getting started

You need Node 20 or newer. No database, Docker or API key.

```bash
git clone https://github.com/gurul/harborline.git && cd harborline
npm install
npm run build
npm run dev:api    # terminal 1: API on :8787, with the demo scenario
npm run dev:web    # terminal 2: web app on :3000
```

Open <http://localhost:3000>. The demo has a wildfire evacuation warning over east Chico, two road
closures and three shelters, one of them stale and one full. Ask *"Where is the nearest open shelter?"*
and watch it reject the stale one.

```bash
npm test           # evals and dashboard tests
npm run check      # type check every workspace
npm run scorecard  # compute the Camp Fire scorecard
```

Environment variables and every command are in [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

## Documentation

| Guide | What it covers |
|---|---|
| [Overview](docs/OVERVIEW.md) | What it does in detail, safety principles, the web app |
| [Architecture](docs/ARCHITECTURE.md) | Trust tiers, confidence formula, freshness, route risk, validator |
| [API reference](docs/API.md) | REST and streaming endpoints |
| [Runbook](docs/RUNBOOK.md) | Running the demo, source health, adding a connector |
| [Camp Fire benchmark](docs/BENCHMARK.md) | The replay and its 12 criteria |
| [Research](docs/RESEARCH.md) · [Roadmap](docs/ROADMAP.md) · [Sentient](docs/SENTIENT.md) | Sources, what is next, and the agent integration |

## Team

<p align="center">
  <img src="assets/best-use-of-the-agent.png" alt="The Harborline team accepting the Best Use of the Agent award at the Sentient Labs hackathon" width="80%"><br>
  <i>Jacob Frans, Kshitij Rao, Gurucharan Lingamallu, Hemkesh Bandi</i>
</p>

## Data credits

Basemap © OpenFreeMap, © OpenMapTiles, © OpenStreetMap contributors. Satellite imagery from NASA GIBS,
aerial photos from USGS The National Map and USDA. Alerts © NOAA/NWS, USGS and FEMA/American Red Cross.
Fire data from NASA FIRMS and NIFC, air quality from AirNow (EPA and partner agencies), river and smoke
data from NOAA.

## License

[MIT](LICENSE)
