# Harborline: configuration and commands

Everything has a default: the demo needs no variable and no API key.

## Configuration

| Variable | Scope | Default | Purpose |
|---|---|---|---|
| `PORT` | `services/api` | `8787` | API port |
| `DEMO_MODE` | `services/api` | off (`npm run dev:api` sets `1`) | `1` seeds the deterministic California wildfire scenario at boot, with provider names prefixed `DEMO ·`; live connectors keep running. Unset or any other value: live feeds only, so `npm start` serves no demo data unless you set it |
| `ANTHROPIC_API_KEY` | `services/api` | unset | Optional. Enables the LLM composer for wording; output still passes the safety validator or is discarded |
| `ANTHROPIC_MODEL` | `services/api` | `claude-sonnet-5` | Composer model override; only read when the key is set |
| `OPENAI_API_KEY` | `services/api` | unset | Optional. Same wording-composer role via the OpenAI Responses API; used when `ANTHROPIC_API_KEY` is not set. Same validator gate and deterministic fallback |
| `OPENAI_MODEL` | `services/api` | `gpt-5.6-luna` | OpenAI composer model override; only read when that key is in use |
| `ALLOWED_ORIGINS` | `services/api` | unset | Comma-separated CORS allowlist. Unset: localhost-only in dev, deny cross-origin in production |
| `TRUST_PROXY` | `services/api` | unset | Set `1` only behind a TLS-terminating proxy that appends to `X-Forwarded-For`: rate limiting then keys on the last entry (the one the proxy added) instead of the socket address |
| `NEXT_PUBLIC_API_URL` | `apps/web` | `http://localhost:8787` | REST + SSE base URL |

The fire, air, gauge and smoke feeds need no variable. Their rate limits and terms of use are not confirmed (the FIRMS area files, NWPS and the ArcGIS layers), so they poll slowly: every 15 minutes for gauges and every 30 minutes for the rest. Outbound requests send the generic User-Agent `harborline-feed/1.0`.

Geography is not scattered through the code: everything location-specific — map centre, connector bounding box, NWS alert area, shelter state filter — lives in a single `RegionConfig` at `packages/event-schema/src/region.ts`. The default region is California, centred on Chico (Butte County). To point Harborline at a different area, change that one file; the seeded demo scenario and the demonstration road graph share the Chico geography and would be re-authored alongside it.

## Commands

| Command | Description |
|---|---|
| `npm run dev:api` | Run the API with the seeded demo scenario on `:8787` |
| `npm run dev:web` | Run the web app on `:3000` |
| `npm run build` | Build every workspace in dependency order |
| `npm run check` | Builds the libraries, then `tsc --noEmit` across all workspaces. Works from a clean clone |
| `npm test` | Builds the libraries, then 244 Vitest evals (plus 1 skipped: the out-of-scope benchmark criterion): safety validator, dedup, freshness, hardening invariants, acceptance scenario, review regressions, Camp Fire real-to-sim benchmark, satellite-fire safety rules, feed normalization from recorded responses, shared shelter policy, environment route. Then 11 dashboard tests (`apps/web/lib`) |
| `npm run -s smoke:live` | Calls each fire, air, gauge and smoke connector once against the live service. Prints one line per connector, then `LIVE_SMOKE_OK` only when all return ok (exit 1 otherwise). Makes real network calls, so CI does not run it. Needs `npm run build:libs` first |
| `npm run scorecard` | Computes the Camp Fire scorecard from the replay tests; `-- --verify-docs` also checks the README and docs/BENCHMARK.md state the same count. Needs `npm run build` first |

CI (`.github/workflows/ci.yml`) runs `npm ci`, build, check, test and the scorecard check on every push and pull request.

## Project layout

| Path | What |
|---|---|
| `packages/event-schema` | The canonical contract: `CanonicalEvent`, `SourceRecord`, `Resource`, `Observation` (air, gauge and smoke readings), routing types, confidence + freshness policy, `Connector` interface |
| `packages/agent-tools` | `EventStore`/`MemoryStore`, tool registry, query planner, composer, optional LLM wrapper, safety validator, route-risk engine |
| `connectors` | NWS, USGS, FEMA shelters, NIFC WFIGS, NASA FIRMS, AirNow, NOAA NWPS, NOAA HMS smoke, and the seeded demo scenario |
| `services/api` | Hono REST + SSE + ingestion scheduler |
| `services/sentient-agent` | Python adapter serving Harborline as a Sentient Chat agent (Sentient Agent Framework, SSE `POST /assist`) |
| `apps/web` | Next.js 16 UI: MapLibre dark map, live feed, assistant |
| `evals` | Vitest suites for safety, dedup, freshness, the satellite-fire safety rules, and the end-to-end scenario. `evals/src/fixtures/` holds one recorded live response per new feed |
| `scripts` | Scorecard computation and the live connector smoke check |
| `infrastructure` | Optional PostGIS + Redis compose stack for the upgrade path |
| `docs` | [Build guide](BUILD_GUIDE.md) · [plan evaluation](PLAN_EVALUATION.md) · [architecture](ARCHITECTURE.md) · [API reference](API.md) · [runbook](RUNBOOK.md) · [roadmap](ROADMAP.md) · [research grounding](RESEARCH.md) · [Camp Fire benchmark](BENCHMARK.md) · [Sentient integration](SENTIENT.md) |
