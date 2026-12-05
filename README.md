# Sports Corner

A public, mobile-friendly sports discovery website that directs visitors to official streaming providers.

## Features

- Public website access; no Android User-Agent gate or passcode screen.
- Responsive provider directory for FanCode, SonyLIV, Willow and Prime Video.
- Search and provider filters in the live centre.
- Official-provider handoff page at `/player.html`.
- Lightweight provider-directory API at `/api/streams`.
- Security headers configured for Vercel.
- No third-party stream extraction, stream proxying, DRM bypass or access-control circumvention.

## Live event data

The server-side `/api/streams` endpoint reads the FanCode and two SonyLIV JSON feeds, normalizes event metadata, and deduplicates SonyLIV records by content ID. The homepage displays live and upcoming listings, posters, categories, provider, channel/language metadata and search filters.

Only event metadata and validated poster images are returned. Signed HLS/DASH URLs and other playback tokens are intentionally excluded. Match cards link to official provider websites; playback, subscriptions and regional availability remain controlled by the provider.

Feeds are community-maintained and may be delayed, unavailable or inaccurate. The API caches successful responses at the edge for up to 60 seconds.

## Deploy

Import this repository into Vercel with the project root set to the repository root. No build command or environment variables are required; this is a static HTML site with Vercel serverless functions.

The API route can be checked at `/api/streams`.
