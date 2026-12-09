# Xert FTP Strongman

**Test your FTP as a fairground strongman game.** Connect a Bluetooth smart trainer or power meter. Recording starts at
once, and the Strongman talks you through Xert's *What's My Signature* test: a warm-up, a steady build, five sprints,
then one big effort. Sprint hard enough and the riser rings the bell. In the FTP test, every time you push past your
limit the bell rings and your FTP climbs. At the end you get a big **"Your FTP is"**.

It's one HTML page (`index.html`) with no build step. Xert's real-time engine, from the public
[Partner SDK](https://www.xertonline.com/API.html), does the maths.

[![A one-minute sample run of FTP Strongman](samples/strongman-demo.jpg)](samples/strongman-demo.mp4)

*A one-minute sample run with the simulated rider at speed: the warm-up, the sprints and the result
([samples/strongman-demo.mp4](samples/strongman-demo.mp4)).*

## Quick start

You need **Node 18+** and **Chrome or Edge** (Web Bluetooth). Chrome on Android works too; Safari and Firefox have no
Web Bluetooth.

```bash
git clone https://github.com/baronbiosys/FTP-Strongman.git
cd FTP-Strongman
cp .env.example .env        # then put your Xert developer key in .env
npm start                   # open http://localhost:8080
```

On the first screen, pick **Find my trainer**. The browser shows the trainers and power meters nearby. Pick yours and
the test starts. With no hardware, pick **Simulated rider** (a virtual rider takes the test at 10× speed) or
**Watch a demo** (a recorded test, which needs no key at all).

### The Xert developer key

The engine is served only with an access token. The app gets one with a **developer key**: this needs no rider login
or OAuth consent screen.

1. Sign in to [xertonline.com](https://www.xertonline.com) and open **Account Settings → Developer**.
2. Create a key. You get a client key (`xk_…`) and a secret.
3. Put them in `.env` (git-ignored):
   ```
   XERT_CLIENT_ID=xk_...
   XERT_CLIENT_SECRET=...
   ```

`server.mjs` swaps the key for a token on the server side (`POST /api/token`), so the secret never reaches the
browser.

**No Node?** Serve the folder with any static server on `localhost`, for example `python3 -m http.server 8080`. Then
click **Xert key** on the first screen and paste the key there. It stays in that browser (session only, unless you
tick *Remember*) and is sent only to Xert.

> **Never commit a key.** `.env` and `*.local.js` are git-ignored, and nothing in the source holds one.

## How it works

```
Bluetooth trainer / power meter ──watts──▶ once a second: engine.push(t, watts) ──▶ engine.result()
   (Cycling Power 0x1818 or FTMS 0x1826)                    WmsigEngine (Xert SDK)       │
                                                                                         ▼
                                         striker animation · guidance and timers · FTP / PP · bells
```

1. **Token:** `POST /api/token` on the local server, or the developer key from the dialog through
   `POST https://www.xertonline.com/oauth/token` (`grant_type=client_credentials`).
2. **Engine:** `GET /oauth/v2/sdk` with the token returns a short-lived signed URL. The page `import()`s it (one ES
   module with the WebAssembly inside).
3. **Test:** `new xert.WmsigEngine()`, then `push(t, watts)` every second and `next()` when the rider moves on. See
   `xert-sdk.d.ts` (`https://www.xertonline.com/sdk/v0/xert-sdk.d.ts`), `WmsigResult`, for every field.

| Phase (engine `state`) | What the rider does | Timer on screen | Moves on |
| --- | --- | --- | --- |
| `WARMUP` | Ride easy | Test starts in 5:00 | By itself after 5 min, or **Start the test** |
| `LTP_TEST` | Build to talk-test pace, hold the last 3 min | Sprints in (from the engine's `timeLeft`) | By itself after 10 min, or **Skip ahead** |
| `PEAK_TEST` | Five 5-second all-out sprints, 2 min apart | Next sprint in / the sprint's 5 s / FTP test in | By itself 2 min after the 5th sprint, or the button |
| `TP_TEST` | Ride above FTP until you can't; rest and go again as often as you like | FTP test time | **I'm done** |

The FTP is the engine's `tp`. Nothing changes in Xert unless the rider saves the ride (below).

### Save to Xert

At the end, **Save to Xert** asks for the rider's Xert username and password and sends the ride to their account:

1. The page builds a FIT file of the ride in the browser (one record a second: timestamp and power, plus the lap,
   session and activity messages).
2. It posts the file, the username and password, and the test's phase changes to the local server (`POST /api/save`).
3. `server.mjs` signs the rider in (`grant_type=password`) with the **app client** from `.env`. Then it uploads the
   file with `POST /oauth/v2/upload`, with `wmsig=true`, `wmsig_marks` (the times of each `next()`, on the FIT
   records' clock), `wmsig_signature` (what the app showed), and `wmsig_apply` (the rider's "update my fitness
   signature" checkbox). It waits briefly for the analysis and returns the activity's link.
4. Xert names the ride "What's My Signature Test" and works the test out again from the file itself. If the rider
   ticked the box, Xert sets their fitness signature from its own result.

The password is used for that one sign-in and is never stored or logged. The rider's token is dropped after the upload.

**Setting it up:** Xert allows a password sign-in only for an app client that **has a secret**. That's why it goes
through `server.mjs` and can't happen in the browser alone, so you need `npm start`. Ask Xert for such a client, with
the scopes `activities:write` (upload) and `fitness:write` (needed for `wmsig_apply`), and add it to `.env`:

```
XERT_APP_CLIENT_ID=...
XERT_APP_CLIENT_SECRET=...
```

Without it, the button explains what's missing. Only rides from a real trainer or power meter can be saved. Simulated
and demo rides can't, so made-up numbers never reach a real account.

### What the Strongman shows

- **Sprints:** the pad slams down and the riser climbs with the 1-second power. The bell sits at your best power before
  that sprint, so beating it rings the bell (`pp` rises) and the ring shows the new peak. Small white marks show
  earlier sprints.
- **FTP test:** the pad glows hotter the further you are above the FTP in the ring. The riser climbs with `f`, your
  effort from 0 to 100%. From 90% it's inside the ring, which flashes. At 100% (HIE used up, `raises` going up) it hits
  the bell and the FTP in the ring climbs. Each time you come back up from below, the bell rings again.
- The big tag on the riser is your current power. Below the Strongman: FTP and PP.

## Project layout

| File | What it is |
| --- | --- |
| `index.html` | The whole app: screens, striker SVG, Bluetooth, engine, simulated rider, demo |
| `server.mjs` | Local server: serves `index.html`, makes engine tokens from `.env`, and does Save to Xert (no dependencies) |
| `.env.example` | Template for your developer key |

### Developer options (URL parameters)

- `?xert=https://staging.example.com`: use another Xert server, for the token, engine and demo.
- `?engine=./xert-sdk.local.js`: load an engine build directly, with no token. This is for people working on the SDK
  itself. Build it from Xert's `xert-wasm/sdk.cpp` with emscripten, and keep it git-ignored (`*.local.js`).

## Hosting it publicly

The page calls Xert's API from the browser. Xert allows that (CORS) from `localhost` and from **registered partner
origins** only. So to put it on a public website:

- Register your origin with Xert as a partner app.
- Don't ship a developer key. A developer key belongs to one Xert account, so anyone using the page would get a token
  for that account. Use the documented browser login instead (authorization code + PKCE, a public client with no
  secret), so each rider signs in with their own account. See the Partner SDK docs.
- Riders shouldn't type their Xert password into a third-party site. For a hosted version, replace Save to Xert's
  password prompt with that same PKCE sign-in.

## Troubleshooting

- **"No Bluetooth here":** use Chrome or Edge, on `http://localhost` or `https://` (Web Bluetooth needs a secure
  context). On Linux you may need `chrome://flags/#enable-experimental-web-platform-features`.
- **The trainer isn't in the list:** stop other apps (Zwift, the trainer's own app) holding the connection. Many
  trainers accept only one at a time.
- **"Xert did not accept that key":** check the key and secret, or create a new key.
- **Save to Xert says the app client is missing:** add `XERT_APP_CLIENT_ID` and `XERT_APP_CLIENT_SECRET` to `.env`
  and restart `npm start`.
- **"That username and password were not accepted":** riders who sign in to Xert with Google, Apple or Strava may
  have no Xert password. They can set one in Xert first.
- **Demo won't load:** open the page from `localhost` (Xert's CORS allows it), not from a `file://` URL.
