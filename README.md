# Sports Corner

A responsive sports discovery website powered by the Matchora public schedule API.

## Features

- Live and upcoming event directory across sports.
- Search by team, competition, sport, or channel.
- Live/upcoming status filters and dynamic sport filters.
- Event cards show teams, competition, start time, and available broadcaster channels.
- Dedicated match page with a Matchora iframe embed and channel preselection.
- Server-side schedule normalization at `/api/streams`.
- No API key or environment variables required for the public Matchora feed.
- No direct stream extraction, hosting, modification, or proxying.

## Event source

**Provider:** [Matchora Developer API](https://matchora.st/developers)

**Schedule endpoint:** `https://matchora.st/api/v1/schedule?watchable=1`

The API returns an `events` array with event IDs, teams, leagues, sport, kickoff timestamp, status, badges, channel metadata, match pages, and embed information. The `watchable=1` filter limits listings to fixtures with at least one channel.

## Playback

Each event opens at `/player.html?matchId={id}` and embeds `https://matchora.st/embed/match/{id}`. A specific broadcaster can be preselected with the documented `?ch={channel_id}` parameter.

Playback stays inside Matchora's iframe. Its public API does not expose direct HLS or MP4 URLs, so direct-stream copying and external-player handoff are not supported for this source. Matchora's developer documentation says its free embed includes Matchora advertising and asks integrators not to strip or cover it. For ad-free use, consult Matchora's commercial offering.

The schedule API is rate-limited per IP. Sports Corner caches its normalized response at the Vercel edge for 30 seconds and refreshes the browser view once per minute.

## API

The local `GET /api/streams` endpoint fetches Matchora's schedule, validates event and channel IDs, normalizes status/kickoff/competition/channel/team-badge data, reports event counts, and returns a controlled error if the upstream request fails.

## Deploy

Import this repository into Vercel with the project root set to the repository root. No build command or environment variables are required.

- Homepage: `/`
- Event data API: `/api/streams`
- Match player: `/player.html?matchId={event_id}`

## Source and rights notice

Sports Corner is an independent event directory. Matchora states that it indexes publicly listed broadcast schedules and links to third-party broadcasts rather than hosting those broadcasts itself. Use the embedded player as provided, do not remove or obscure its advertising, and review provider, broadcaster, and local viewing terms.
