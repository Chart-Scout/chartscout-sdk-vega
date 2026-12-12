# Changelog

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
