# ChartScout SDK for Vega OS

Usage counts, crash reports, remote settings and cross-promotion for Vega OS apps (Amazon Fire
TV, React Native for Vega), with [ChartScout](https://chartscout.com). Nothing it sends
identifies the device or the person, so it is kids-safe by default.

- **Usage**: daily, weekly and monthly active devices, new installs, days since install,
  sessions, time in the foreground, and counts of your own named events.
- **Sessions**: a log of single sessions: when each started, how long it lasted, the app and OS
  version, the type of device, and its events with their times.
- **Crashes**: unhandled errors and promise rejections, errors you report yourself, and runs
  that ended in the foreground without closing (native crashes, the OS killing the app).
- **Remote settings**: switches and values you change in ChartScout without a new build.
- **Cross-promotion**: promos for your other apps, set up in ChartScout, with how often each was
  shown and tapped.

It sends one request when a session starts (which also fetches the settings and promos), one when
the app goes to the background if there is something new, and one when it crashes. A session
starts when the app starts, or comes back after 30 minutes or more away. Everything is
written to the device first and removed only after ChartScout has received it, so nothing is
lost offline.

## Install

From git for now:

```sh
npm install github:Chart-Scout/chartscout-sdk-vega
```

No dependencies. Written in TypeScript; types are included.

## Start

Get your ChartScout ID from ChartScout: the app's **Usage & crashes** page, **Set up** tab. It is not a
secret; it ships inside the app.

Call `init` once, as early as possible (before the first screen). The SDK doesn't import any
platform package itself: you pass it storage (AsyncStorage or anything with the same
`getItem`/`setItem`) and React Native's `AppState`.

```js
// Example: the usual React Native imports. On Vega, import AsyncStorage and AppState
// from the packages the Vega docs name for your SDK version.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import ChartScout from 'chartscout-sdk-vega';

ChartScout.init({
  appId: 'csa_k3v9q2m8x4w7r1t6p5z0',
  storage: AsyncStorage,
  appState: AppState,
  appVersion: '1.4.2', // your app's version as the Appstore shows it
});
```

`init` returns a promise that settles when the stored settings and promos are loaded (it doesn't
wait for the network). Await it if you read settings or promos on the first screen.

Options:

| Option | |
|---|---|
| `appId` | Required. `csa_` and 20 letters and digits. |
| `storage` | Required. AsyncStorage, or any object with `getItem(key)` and `setItem(key, value)`. |
| `appState` | Required. React Native's `AppState`. |
| `appVersion` | Required. At most 32 characters. |
| `platform` | Default `"vega"`. |
| `deviceType` | The type of device: `tv` (the default on Vega), `phone`, `tablet`, `headset`, `computer` or `other`. Sent for every app, kids-safe ones too. Only needed if you use the SDK on another `platform`. |
| `os` | The OS version. The SDK can't read it itself, so pass it to see it in ChartScout. |
| `model` | The device model, if you want it in ChartScout. Never sent while the app is kids-safe. |
| `store` | Where this build is sold, for its cross-promotion: `amazon` (the default), `appstore`, `googleplay`, `samsung`, `meta`, `steam` or `other`. |
| `pixelRatio` | React Native's `PixelRatio`, for the default scale of promo images (else 2). |
| `dev` | `true` for a development build: ChartScout answers as usual (settings, kids-safe) but keeps none of its usage or crashes, so testing doesn't count as use. A development build also keeps its own stored data, apart from the release build's. Default: React Native's `__DEV__`, so debug builds are dev and release builds are not. |
| `baseUrl` | Default `https://chartscout.com` (for testing against another server). |
| `debug` | `true` logs what the SDK does to the console. |
| `fetch` | Another `fetch` (for tests). |

Every call is also a named export: `import { init, track } from 'chartscout-sdk-vega'`.

## Events

```js
ChartScout.track('level_complete');
```

Names are 1 to 40 of `A-Z a-z 0-9 _ . : -`. Each day keeps counts for up to 50 names; names
past that are counted under `other`. Each event is also listed in its session, with the seconds
since the session started: the first 500 of a session, later ones are only counted. Don't put
personal data in event names.

## Remote settings

```js
const showTheme = ChartScout.getBool('show_holiday_theme', false);
const maxHints = ChartScout.getNumber('max_hints', 3);
const welcome = ChartScout.getString('welcome_text', 'Welcome!');
const layout = ChartScout.getJson('home_layout'); // raw JSON text, or null

const stop = ChartScout.onSettingsChanged(() => {
  // new settings arrived and differ from the stored ones
});
```

A getter gives the fallback when there is no setting with that key, or its value is another
type. Settings are stored on the device, so the last ones are there at once on the next start,
offline too. They are for values and switches of features already in your app, never new code.

## Cross-promotion

Show your other apps (or a website, a shop) in your app. Set up the promos in ChartScout: the
app's **Usage & crashes** page, **Cross-promo** tab. They come with the answer to the start
request, for the build's `store`, and are kept on the device like the settings.

```jsx
// Example: on Vega, import these from the packages the Vega docs name for your SDK version.
import { useEffect, useState } from 'react';
import { Image, Linking, Pressable } from 'react-native';
import ChartScout from 'chartscout-sdk-vega';

function MoreApps({ parentalGate }) {
  const [promo, setPromo] = useState(() => ChartScout.pickPromo());
  useEffect(() => ChartScout.onPromosChanged(() => setPromo(ChartScout.pickPromo())), []);
  useEffect(() => {
    if (promo) ChartScout.promoShown(promo.id);
  }, [promo]);
  if (!promo) return null;

  const open = async () => {
    if (!(await parentalGate())) return; // your own gate
    await Linking.openURL(promo.url);
    ChartScout.promoTapped(promo.id);
  };
  return (
    <Pressable onPress={open}>
      <Image source={{ uri: ChartScout.promoImageUrl(promo) }} style={{ width: promo.width, height: promo.height }} />
    </Pressable>
  );
}
```

- `pickPromo()` picks one at random by weight (null when there are none); `getPromos()` gives
  them all: `id`, `url`, `weight`, `width` and `height` in points, `images` by scale.
- `promoImageUrl(promo, scale)` gives the image for a scale (1, 2 or 4), or the nearest there is.
  Without a scale it uses `PixelRatio` if you passed `pixelRatio: PixelRatio` to `init`, else 2.
  An image never changes under the same address, so `Image`'s cache can keep it.
- Call `promoShown(id)` each time a promo appears, and `promoTapped(id)` when its link is
  actually opened. Each day keeps counts for up to 20 promos.
- `getLink('rateThisAppURL')` gives one of the store's links from the Cross-promo tab, or null.
- `onPromosChanged(listener)` hears when new promos or links arrive; it returns a function that
  stops it.

The SDK never opens a link itself. Apps for children must show a parental gate before any link
out of the app: run yours, then open `promo.url` and call `promoTapped`.

## Errors

Unhandled errors (`ErrorUtils`) and, in release builds on Hermes, unhandled promise rejections are
caught for you; the handler that was there before keeps working. To send an error you handled:

```js
try {
  await buyItem();
} catch (e) {
  ChartScout.reportError(e); // or reportError('Purchase failed'), or reportError(e, true) if the app can't go on
}
```

`ChartScout.flush()` sends what is waiting now; you rarely need it.

Limits worth knowing:

- Storage is asynchronous. On a fatal error the SDK writes the crash first and holds the app's
  own handler (which usually closes the app) for up to one second while it does. The crash is
  usually sent on the next start.
- Native crashes, the OS killing the app and force-quits have no stack. If the app was in the
  foreground, they are reported on the next start as an `exit`, dated when the SDK last saw the
  app (it checks once a minute).
- In development builds React Native keeps its own tracker for unhandled promise rejections, so
  the SDK leaves them alone there.
- Time while the device sleeps with the app open is not counted as foreground time.
- An install counts as new the first time it runs with the SDK, so after an update that adds the
  SDK, existing users count as new once.

The same error (type and stack) within 10 seconds is counted once. At most 20 crashes, 20
sessions and 31 days of usage wait on the device; the oldest go first.

## What it collects

Per device and day: whether it was active that day, week and month, whether it is a new install,
days since install, sessions, seconds in the foreground, your event counts and how often each
promo was shown and tapped. Per session: a random ID, when it started, the app version, the OS
version if you pass it, seconds in the foreground, how many events, and the events in order with
the seconds since the session started. Per crash: the time, app version, error type, message,
stack and, unless the app is kids-safe, the ID of the session it happened in and the last 20
event names before it. With each request: the app version, the platform (`vega`), the type of
device (`tv`), the store, and the OS version and device model if you pass them.

A session's ID is 16 random characters, made when the session starts and replaced when the next
one does. It only puts the pieces of one session together: it isn't made from anything about the
device, and no two sessions share one. The SDK forgets it once the session is over and everything
about it has been sent.

It does **not** collect or send any device ID, advertising ID, install ID or user ID, and
ChartScout doesn't keep IP addresses.

**Kids-safe apps send less.** Mark an app kids-safe on its page in ChartScout and the SDK sends no
device model, only the type of device, and no event trail or session ID with a crash, and
ChartScout keeps no country for it. Usage counts and the session records above, with their
random IDs, are sent for kids-safe apps too. The SDK learns this from ChartScout's answers; until
it has heard, it acts as kids-safe.

## Amazon Appstore privacy

The SDK collects no personal information and nothing that identifies the device or the person,
and asks the user for nothing. In your privacy policy, say that the app sends anonymous usage
counts, session records (when a session started, how long it lasted, what was used in it, the
type of device and the OS version, under a random ID that lasts one session) and crash reports to
ChartScout. For apps for children, keep the app marked kids-safe in ChartScout, and don't put
personal data in event names or error messages.

## License

MIT. Copyright (c) 2026 Eggroll Games, LLC.
