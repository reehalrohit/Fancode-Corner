# Sports Corner

A mobile-friendly sports discovery website with event listings from two configured sources.

## Features

- Responsive directory for CDN Live TV and StreamFree.
- Search, live/upcoming/completed status tabs, and dynamic sport/source filters.
- Per-source connection health and event counts.
- Live, upcoming and completed summary counts.
- Server-side event aggregation at `/api/streams`.
- Source-provided player-page handoff from event cards.
- Vercel serverless API; no build command or environment variables required.
- No extraction, hosting, modification or proxying of third-party media; no DRM or access-control circumvention.

## Event Sources

### 1. CDN Live TV

Website: https://cdnlivetv.is/

API:
`https://api.cdnlivetv.is/api/v1/events/sports/?user=cdnlivetv&plan=free`

Provides sports event information, teams, tournaments, schedules, statuses and channel information.

### 2. StreamFree

Website: https://streamfree.top/api

API:
`https://streamfree.top/api/v1/streams`

Provides stream listings, categories, league information, timestamps and source-provided player destinations.

## API

The `/api/streams` endpoint retrieves both configured sources independently, normalizes their event data and combines the results.

- One unavailable source does not prevent the other from loading.
- The response reports source availability and event counts.
- Responses are cached at the Vercel edge for approximately 30 seconds.

## Deploy

Import this repository into Vercel with the project root set to the repository root. No build command or environment variables are required by the event aggregation endpoint.

Checks:
- Homepage: `/`
- Event data API: `/api/streams`

## Source and Rights Notice

Sports Corner displays event metadata from the configured third-party sources and links to source-provided player pages. It does not host, extract, proxy or modify broadcasts, or bypass DRM, subscriptions, geographic restrictions or provider access controls. Review each source's terms and applicable viewing rights.
