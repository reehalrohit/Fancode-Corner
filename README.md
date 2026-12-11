# Sports Corner

A responsive sports event directory powered by two independent public schedules: Matchora and Offside.

## Features

- Combined live and upcoming event directory from Matchora and Offside.
- Provider labels keep source fixtures distinct.
- Search by team, competition, sport, provider, or channel/source.
- Live/upcoming status filters and dynamic sport filters.
- Separate provider status reporting so one unavailable source does not hide the other.
- Matchora channel selection and Offside multi-source selection.
- Server-side source adapters at `/api/streams` and `/api/offside`.
- Official provider iframe playback only; no direct stream extraction, hosting, modification, or proxying.

## Matchora source

**Documentation:** [Matchora Developer API](https://matchora.st/developers)

**Schedule endpoint:** `https://matchora.st/api/v1/schedule?watchable=1`

Matchora provides event metadata and broadcaster channel metadata. The local `/api/streams` adapter normalizes event IDs, teams, tournament, status, kickoff, logos, and channel/embed URLs.

Playback opens at `/player.html?source=matchora&matchId={event_id}` and uses the Matchora iframe. Channel preselection uses the provider's documented channel parameter.

## Offside source

**Documentation:** [Offside API](https://offside.st/api/)

**Base endpoint:** `https://offside.st/api/v1/public`

- `GET /matches` — live and upcoming matches.
- `GET /matches?status=live` — live matches.
- `GET /matches?status=upcoming` — upcoming matches.
- `GET /matches?sport=football` — filter by sport.
- `GET /matches?has_stream=1` — matches that currently have a player.
- `GET /matches/{slug}` — one match by slug.

The public API is keyless, GET-only and CORS-enabled. It returns match metadata, `has_stream`, a primary `embed_url`, and `sources[]` with separately selectable iframe URLs. It does not return direct stream or playlist URLs.

The `/api/offside` adapter normalizes those fields, uses the upstream ETag for conditional requests, caches successful data for 30 seconds in a warm function instance, coalesces concurrent requests, and observes the provider's `Retry-After` on HTTP 429/503. When a request fails after a good response has been cached, it serves that last good response as stale rather than discarding the directory.

Offside requires clients to cache API responses and says not to call its API once per visitor. Its published rate limit is 120 requests per IP per minute; it recommends at most one server-side request every 30 seconds. The page refreshes the local adapters once per minute. Vercel function memory is instance-local, so a cold start or separately scaled function instance may perform its own conditional request; the upstream ETag and 30-second cache window reduce repeat traffic, but this is not a globally shared cache.

## Playback and provider rules

Each event opens at `/player.html?source={provider}&matchId={id-or-slug}`.

- Matchora playback stays in its official iframe. Its player and advertising must remain intact.
- Matchora player embeds probe the provider's documented primary and backup domains and use the first reachable host.
- Offside playback uses each `sources[].embed_url` exactly as returned. Its documentation prohibits extracting, re-hosting, proxying, sandboxing, hiding, or interfering with the player or its advertising.
- Events without `has_stream: true` remain listed, but do not show a Watch button.
- No direct HLS/MP4 URLs are exposed, and external-player handoff is not supported for these providers.

## Local API routes

- `GET /api/streams` — Matchora adapter.
- `GET /api/offside` — Offside adapter.
- `/` — combined Matchora and Offside event directory.
- `/player.html?source=offside&matchId={slug}` — Offside player.
- `/player.html?source=matchora&matchId={id}` — Matchora player.

## Deploy

Import this repository into Vercel with the project root set to the repository root. No build command or new environment variable is required. The existing app-only access gate and daily access-code system continue to protect both local API routes.

## Source and rights notice

Sports Corner is an independent event directory. Matchora and Offside provide third-party event metadata and embedded players. Use each provider's official iframe as supplied, do not remove or obscure its advertising, and review provider, broadcaster, and local viewing terms.
