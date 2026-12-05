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

The project does not currently have a licensed event-schedule API connected. The site therefore links to provider destinations instead of inventing live fixtures or exposing unverified third-party stream URLs. To add live schedules, connect a provider-approved API and document its credentials and usage rights.

## Deploy

Import this repository into Vercel with the project root set to the repository root. No build command or environment variables are required; this is a static HTML site with Vercel serverless functions.

The API route can be checked at `/api/streams`.
