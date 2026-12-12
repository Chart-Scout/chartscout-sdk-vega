# Changelog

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
