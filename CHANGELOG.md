# Changelog

## 1.2.0 (2026-12-16)

Session records and the type of device, as added to ChartScout SDK protocol version 1 on
2026-12-16. Nothing to change in your app; data waiting from 1.1.0 is kept.

- Each session is sent as a record of its own: a random ID, when it started, the app and OS
  version, seconds in the foreground, how many events, and the first 500 events with the seconds
  since it started. It goes in pieces, each with only the new events. The ID is made when the
  session starts, from nothing about the device, and thrown away with the session. Sent for
  kids-safe apps too. At most 20 sessions wait on the device (the oldest go).
- The type of device (`tv` on Vega) is sent on every request, for kids-safe apps too; the model
  still never is for those. New option `deviceType` for other platforms.
- Coming back after 30 minutes or more away (or waking from a sleep that long with the app open)
  now sends at once, like an app start.
- Crashes carry the ID of the session they happened in, never for kids-safe apps.
- A 413 answer to a request with many session events halves the events as well as the items.

## 1.1.0 (2026-12-12)

Cross-promotion, as added to ChartScout SDK protocol version 1 on 2026-12-12.

- Development builds (`dev`) keep their own storage keys (`@chartscout/dev/state`, `@chartscout/dev/settings`),
  so a test build on a device never uses up the real app's "new install" or "active today", nor leaves counts
  for its next real run to send. Release builds keep the same keys.
- `store` option (default `amazon`), sent on every request: ChartScout answers with that store's
  promos and links.
- `getPromos`, `pickPromo`, `promoImageUrl`, `promoShown`, `promoTapped`, `getLink`,
  `onPromosChanged`.
- Promos, links and `promoRev` are kept on the device with the settings, so they are there at
  once on the next start, offline too. The listener hears when `promoRev` changes.
- Shown and tapped counts go in the day's usage entry under `promos` (at most 20 promos per entry).
- `pixelRatio` option (React Native's `PixelRatio`) for `promoImageUrl`'s default scale (else 2),
  and a `random` option for tests.
- The SDK never opens a link: apps for children run their own parental gate, then open the
  promo's `url` and call `promoTapped`.

## 1.0.0 (2026-12-11)

First version, for ChartScout SDK protocol version 1 (`POST /sdk/v1/send`).

- `init`, `track`, `reportError`, `getBool`, `getNumber`, `getString`, `getJson`,
  `onSettingsChanged`, `flush`.
- Usage counts: day, week and month actives, new installs, age, sessions, foreground seconds,
  named events.
- Crash reports: unhandled errors through `ErrorUtils`, unhandled promise rejections on Hermes
  release builds, `reportError`, and `exit` for runs that ended in the foreground.
- Remote settings, stored on the device, with a change listener.
- `dev` option (default: React Native's `__DEV__`): requests say `"dev": true`, and ChartScout
  keeps none of their usage or crashes.
- Kids-safe handling: no device model and no event trail until ChartScout says the app isn't
  kids-safe.
