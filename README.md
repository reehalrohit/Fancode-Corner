# Sports Corner

A mobile-friendly sports discovery website with a provider directory and live-event listings.

## Features

- Responsive directory for FanCode, SonyLIV, Willow and Prime Video.
- Search and status filters for live, upcoming and completed event listings.
- Server-side event aggregation at `/api/streams`.
- Source-provided player-page handoff from event cards.
- Vercel serverless API; no build command or environment variables required.
- No extraction, hosting, modification or proxying of third-party media; no DRM or access-control circumvention.

## Event sources

The event API currently reads these two sources:

1. **StreamFree** — `https://streamfree.top/api/v1/streams`
   - Supplies currently listed streams, category, league, match timestamp, stream key and thumbnail.
   - Event cards open the source-provided embed page at `https://streamfree.top/embed/{category}/{stream_key}`.

2. **CDN Live TV** — `https://api.cdnlivetv.is/api/v1/events/sports/?user=cdnlivetv&plan=free`
   - Supplies events grouped by sport, teams, tournament, schedule, status and available channels.
   - Each channel is shown as a separate event-card destination and opens the documented CDN Live TV channel-player page.

The API validates source-provided identifiers and constructs player destinations only on the documented provider domains. It does not fetch or expose underlying media playlists, signed stream URLs or tokens.

Responses are cached at the Vercel edge for approximately 30 seconds. Source availability, player behavior, advertising and rights are controlled by the respective services. Check their terms and the permissions applicable to your use and region.

## Deploy

Import this repository into Vercel with the project root set to the repository root. No build command or environment variables are required.

Checks:
- Homepage: `/`
- Event data API: `/api/streams`
