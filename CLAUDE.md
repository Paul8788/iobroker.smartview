# ioBroker.smartview

Fork of andreaslampl/ioBroker.smartview (MIT), maintained by Paul8788 from 0.84.0 on. The original stays untouched; its
repository is the git remote `upstream` (fetch only).

ioBroker adapter "SmartView": visualization for the owner's iPhone and Windows touch PC (replacing
the Gira HomeServer app over time). Same web app on HTTP (port 8098: touch PC, VIS-2 iframe) and
HTTPS (8099, own CA: iPhone home screen app with Web Push). Owner asked for floor plans with
switches/buttons on them.

## Layout

- `lib/layout.js` – layout model and validation (`cleanLayout`): pages (`tiles`, `list` or `plan` with
  an uploaded image; plan tiles have x/y in %), optional `showDate`, `hideNav`, `side` (split
  screen), tile types in `TYPES` (data point fields r/w + options), ring (doorbell state/camera/door), push rules. `stateIds()` = what the page reads / may write -
  the server refuses writes to anything else. `LayoutStore`: layout.json + files/ (uploads).
- `lib/certs.js` – own CA (10 years) + server cert (800 days, iOS limit 825, SAN with all local
  IPs/hostnames + publicHost, renewed 30 days before expiry or when an address is new; old names
  kept) in certs.json; `.mobileconfig` profile and DER download for iOS/Windows/Android.
- `lib/push.js` – web-push (VAPID keys + subscriptions in push.json, 404/410 removes the device);
  `triggers()` fires when a rule's condition becomes true (not while it stays true); `fill()`
  replaces {value} (words by role: offen/zu, Bewegung/Ruhe, Alarm/OK).
- `lib/server.js` – HTTP + HTTPS servers sharing one handler; app files, /zertifikat (lib/pages.js),
  manifest (start_url carries ?key), /api (layout, objects/values for the picker, cameras, upload,
  push), /files, /cam/<livecam channel>.jpg|.mjpeg proxied from livecam's snapshotUrl/mjpegUrl
  states (no mixed content on HTTPS), /ws (init with states + writable list, state pushes, set).
  Access key: ?key= once -> HttpOnly cookie.
- `main.js` – subscribes layout + push rule data points, `stateInfo` (val/ack/ts + type/role/unit/
  states/min/max), writes commands with the object's type (ack=false), push rules, push.message.
- `www/` – vanilla JS: `app.js` (render, `renderPageInto` for main and side panels, tiles, list rows,
  plan markers, control sheet, cameras by single image polling, ring overlay, menu with push enable), `edit.js` (edit mode: tile/page dialogs, plan upload,
  tap to add marker, drag to move, settings with ring + push rules), `picker.js` (same object
  browser as ioBroker.logik), `icons.js` (own SVG line icons), `sw.js` (push + notificationclick).
- `lib/intercom.js` – `IntercomProxy`: livecam's intercom inside SmartView (layout `ring.intercom` =
  'livecam.N'; livecam address + key taken from its `cameras.*.snapshotUrl` states). One upstream ws
  to livecam /ws per browser on `/intercom/ws` (livecam must know who answered), `/api/intercom/
  history[/<id>.jpg]` passthrough. WebRTC audio flows browser <-> livecam directly.
  `lib/tones.js` is a copy of livecam's (keep in sync), served as `/tones-engine.js`;
  `www/intercom.js` = call screen (answer/reject/hang up/door), ring tone from livecam's `view`
  message, missed badge, call list, per-device ring tone switch.
- `lib/users.js` – optional users (0.6.0): users.json (scrypt hash, sessions = cookie `sv_session`,
  kept until logout/password change/delete), rights admin / pages / control / intercom, login rate limit.
  `layoutFor()` filters the layout per user; server.js checks everything (layout, ws read+write per
  connection re-checked via `_version`, cameras, timers, intercom, admin-only editor APIs). No users =
  open as before; instance option `usersOff` = emergency (forgotten password). `www/users.js` = login
  form, menu entries, management dialog.
- `lib/timers.js` – `Timers`: time switches per tile in timers.json (`page/tile` keys, not in the
  layout so they work without edit mode), weekdays, fixed time or sunrise/sunset ± min (`lib/sun.js`
  copied from ioBroker.logik, location from system.config); tick every 15 s, fires once per day up to
  5 min late, passed times are not caught up at start. `main.fireTimer` writes like the buttons
  (invert, switchState, closed100). API `GET /api/timers`, `PUT /api/timers/<page>/<tile>`, ws
  `{type:'timers'}`. UI `www/timers.js` (editor, ⏰ badge, long press -> sheet with ⏰ button).
- `lib/homekit.js` (0.13.0) – link to homekit-easy (0.4.0+): tile `homekit` = device type there (`CHOICES` per
  tile type), `hkId` = linked existing device (imported), else id `sv-<page>-<tile>`. `devicesFor()` (duplicate
  labels get the page name), `toTile()` for the import. main.js `syncHomekit()` after each layout save, at start
  and when `system.adapter.homekit-easy.N.alive` turns true (sendTo 'sync', also once with [] after the last tick
  is gone); `/api/homekit`, `/api/homekit/devices`. Editor: `homekitField()`, `importHomekit()` (+ Kachel).
  0.13.1 (`common.messagebox`): messages only from homekit-easy.N: `tiles` (`homekitTiles()`), `link` {tiles} ->
  `linkTiles()` ticks them, saves the layout, broadcasts, syncs (owner asked for "Aus SmartView" in homekit-easy).
- Energy tile (0.14.0): type `energy` {instance 'energie.N', show flow|stats}; `state` is always forced to
  `<instance>.live` (JSON of ioBroker.energie, subscribed like any read state). `www/energy-view.js` = copy of
  energie's `www/render.js` (keep in sync). `energyTile()` builds the SVG once and only updates it (refresh()
  would restart the animation otherwise); sheet `energySheet()` with day chart via `/api/energy/day` ->
  sendTo energie 'day' (only for instances of tiles the user can see).
- `www/vendor/` – pdf.js 4.10.38 legacy build (pdf.min.mjs + worker, Apache-2.0), copied from
  pdfjs-dist on purpose: the npm package pulls the native optional @napi-rs/canvas onto the ioBroker
  host. `edit.js` `pdfToPng()` renders the chosen PDF page (~3000 px, <= 16 MP for iOS) and trims
  white margins, then uploads it as PNG.
- `test/` – `node --test`; `fake-iobroker.js` (adapter-core stub, demo house with KNX/Shelly/livecam
  objects); units (layout, push rules, certificates incl. TLS with the CA) and adapter (API, ws,
  write permission, push rule, camera proxy, upload, https, access key). Browser checks with
  Playwright are in the scratchpad, not in npm test.

## Status

- 0.2.0: owner showed their Gira HomeServer QuadClient (menu of area buttons, room pages as rows with
  EIN/AUS + status lamp, right half with tabbed panels for cameras/intercom and weather, multi-value
  weather tiles, date in the header). The owner likes SmartView's own look too, so everything from it is
  optional: list pages, `page` and `multi` tile types, `showDate`, `hideNav` (back button to the first
  page), `side` panels (touch only; those pages leave the page bar). Defaults keep 0.1.0's look.
- 0.1.0: built and checked in headless Chromium (desktop + phone viewport) against the fake house.
  Not yet on the owner's ioBroker / iPhone: real push delivery via Apple, iOS profile install and
  trust, standalone app behaviour are untested.
- 0.3.0: owner wants to move the touch PC from livecam's camera wall to SmartView, so the intercom
  (ring tone, answer/talk, door, call list) was added via livecam. Checked end to end in the scratchpad:
  real livecam CamServer + Intercom, fake 2N over SIP, Chromium with fake mic through SmartView.
  Background: on the touch PC the camera wall sometimes did not ring after long idle times; suspected
  Edge sleeping tabs (owner got Edge/kiosk settings), Windows only turns the monitor off.
- 0.3.1 field: "Keine Sprechstelle" toast appeared while editing (Intercom.sync used the draft, the
  server only knows the saved layout); gone after saving. Fixed + `intercomTarget()` now also tries
  the objects and the instance settings (port, same host), logs what is missing, caches 60 s.
- 0.4.0: owner asked for a time switch with weekdays and astro on every switch/dimmer/blind.
- 0.5.0: owner asked for a real heating control: thermostat tile = room controller (setStatus, humidity,
  mode + modeStatus with KNX HVAC defaults or `modes` texts or common.states, heating bool or valve %,
  window, min/max). Only state and mode are writable.
- 0.6.0: owner asked for users so not everybody can edit (✎) or see everything. Push still goes to
  all devices (not per user yet).
- 0.7.0: owner's iPhone belongs to the company, no own certificates allowed -> push rules also via the
  telegram adapter (layout `telegram` {instance, users, ring}, rule `via` all/app/telegram; sendTo
  'send' with HTML text + link to SmartView; ring = camera jpg as Buffer type photo; `tgSend` resolves
  null after 15 s if the adapter does not answer). Owner wanted both (app push + telegram).
- 0.8.0: owner still wanted real Web Push on the company iPhone -> optional Let's Encrypt certificate from
  the acme adapter (instance option `certCollection`; read from `system.certificates`
  native.collections[id] {key, cert, chain, domains, tsExpires, staging}; https links use the cert's
  domain; objectChange -> `server.updateCertificate()` = setSecureContext, no restart). Suggested
  route: DuckDNS name with the LAN IP + acme DNS-01 (no port forwarding); router DNS rebind exception.
- 0.8.1 field: "Timers is not defined" on the PC via the duckdns name - app.js started before the later
  scripts had loaded (fetch answered while timers.js was still downloading); now starts on
  DOMContentLoaded (reproduced with a delayed timers.js in Playwright).
- 0.8.1 field, confirmed: Web Push works on the owner's company iPhone with the Let's Encrypt route
  (DuckDNS name -> LAN IP, acme DNS-01 DuckDNS, collection "Donauschwabe" - case matters).
  Pitfalls seen: acme still had its example collection and staging on; a stored staging account gave
  "KeyID header contained an invalid account URL" -> deleting/re-creating the acme instance fixed it.
  The company iPhone could not reach https on 8099 (http 8098 worked) -> HTTPS port 443 solved it.
- 0.9.0: owner asked for WhatsApp too -> whatsapp-cmb adapter (CallMeBot, text only): layout `whatsapp`
  {instance, phone, ring}; push rules have `channels` {app, telegram, whatsapp} (old `via` migrated in
  `channels()`); links in messages via `appLink()` (https when the acme certificate is in use).
- 0.10.0: owner shows a window status table in VIS-2 (basic HTML widget fed by a script state
  javascript.0.FensterUeberwachung.OverviewTable) -> tile type `html`: read-only, rendered in a shadow
  root (styles stay inside), `safeHtml()` strips scripts/handlers/frames/forms/javascript: URLs since
  SmartView can switch things. Auto height, max 720 px (size l = full width). 0.11.2 field: VIS symbols
  missing -> img src "/…" or relative are rewritten to `web/…`, server proxies image files only from the
  first ioBroker web instance (`webBase()`, 127.0.0.1:port), SVG with a no-script CSP.
- 0.11.0: owner asked to build the window table without a script -> tile type `windows` (rows {label,
  state, tilt, invert}; tilt contact wins, then contact; "seit …" from the newest lc of both, refreshed
  every 30 s; tile alert when one is open). The HTML tile stays for other scripts. 0.11.1: own icons
  win-closed / win-tilt / win-open per state (owner asked).
- 0.12.0: owner asked to move tiles after creating them -> `Editor.sortable()` (edit mode, tile grid and
  list rows): mouse drags after 8 px, touch after a 350 ms hold (a quick swipe still scrolls), DOM reordered
  live, page.tiles sorted on drop; `justDragged()` swallows the click after a drop. Checked in Playwright.
  Field: owner re-added the home screen icon via the DuckDNS name; test push and rule push from a data
  point both arrive on the company iPhone (push is enabled in the app menu, not in iOS settings).
- 0.13.0: owner asked for "auch homekit easy" so devices are not entered twice (and the other way round for
  people who started with homekit-easy). Checked in Playwright with the real homekit-easy DeviceStore.
- 0.14.0: owner asked for a PV display "like energiefluss but better and simpler" -> new adapter
  ioBroker.energie + this tile. Checked in Playwright with the real energie adapter in a second process.
- 0.15.0: owner: blinds up/down reversed, plan symbols too big for a site plan, wall lamp symbol. Blind on a
  boolean data point (KNX 1-bit up/down) used to get 100/0 -> setValue made both false; now false = up / true =
  down (client `blindWrite` by the state's type, main.fireTimer by meta type); `closed100` is labelled
  "Auf/Ab umdrehen" and also swaps the boolean. Plan pages: `markerSize` xs|s|m|l (CSS .plan.ms-*). Icons
  walllamp, ceiling, lantern.
- 0.15.1: owner asked to rotate all symbols -> tile `rotate` (degrees, 45° steps in the dialog), `tileIc(t)`
  renders every tile/row/marker/sheet symbol rotated; preview on the selected symbol in the picker.
- 0.16.0: owner: moving only goes left/right, wants free placement -> tile pages `free` + `cols` (3-12), tiles
  `gx`/`gy`; app.js `freeSpan()` (heading full width, html/windows/energy 2 or all, w/l 2, l 2 rows),
  `layoutFree()` (first free cell for tiles without/with clashing place; dropped tile keeps its place),
  edit mode shows empty `.cell`s (+1 row); drop on a cell = move, on a tile = swap. Narrow screens
  (`freeNarrow`: column < 105 px) fall back to the normal grid ordered by row/column.
- 0.17.0: owner wanted the parts of the energy view as separately movable tiles -> energy `show`
  flow|stats|today|chart; chart tiles load `/api/energy/day` at most every 5 min.
- 0.17.2 field: moving tiles did not work on the owner's Windows touch PC (long press = right click there,
  suspected) -> grip `.dragh` (app.js `dragHandle()` in fillTile/fillRow/energyTile, edit mode only, touch-action
  none) starts the drag at once for every pointer type; the long press stays for the rest of the tile.
- 0.17.3 field: owner used the mouse on a normal PC. A tile grabbed at its range slider (dimmer) never moved (the
  input takes the pointer), camera <img> can start a native drag -> in edit mode inputs/buttons/img/flow svg get
  pointer-events none (the tile gets click and drag), dragstart prevented.
- 0.18.0: owner asked for push rules with "longer than" / "and" or a link to logik -> rule `delay` (minutes) and
  `and` {state, cond, value}; main `checkRules()`/`evalRule()` (fires when both become true, after the delay only
  if it stayed true; timers per rule, `resetRules()` after each resubscribe - nothing sent for already true rules).
  logik 0.4.0 has a `notify` block writing JSON {title, text} to smartview.N.push.message.
- 0.19.0: owner asked for awning/blind wind+rain protection with lock (shown) and a gate tile. Blind options `kind`
  (blind|awning: texts Einfahren/Ausfahren), `windAlarm` (+ `windMin` threshold for speeds), `rainAlarm`, `protect`
  up|down|none, `lockTime` + `lockUnit` (min|s). main `checkProtection()` (after resubscribe and on alarm changes):
  alarm -> `driveSafe()` once (force) and lock; alarm gone -> lock until lockTime; `setValue` rejects locked
  state/stop unless `force`; locks pushed as {type:'locks'} with `left` ms (client counts with its clock).
  Gate tile: gateMode separate|single, single level|impulse, impulse for separate, stop, posOpen/posClosed,
  confirm; client `gateStatus()`/`gateCmd()` ("schon offen/zu" -> nothing sent; impulse + unknown -> ask);
  ws {type:'pulse', id, ms} writes true then false (force).
- 0.20.0: owner wanted every tile resizable and floor plans adjustable / several on one page. Tiles `sw`/`sh`
  (columns 1-12, rows 1-8; empty = default by type/size): `freeSpan()` honours them, `sizeTile()` sets span +
  height (min-height for content tiles html/windows/energy/planview), normal grid `applySizes()` clamps to the
  real column count (phone 2). Edit mode grip `.sizeh` ◢ (sortable listener with stopImmediatePropagation).
  Tile type `planview` {target: plan page id}: `planTile()` renders the plan with markers (`renderMarker(.., inTile)`,
  click stops propagation; in edit mode markers inert), with own height the plan is fitted. Pages `hidden`.
- 0.21.0: owner's wallbox (Siemens VersiCharge, so far only in evcc) -> new adapter ioBroker.versicharge + surplus
  charging in energie 0.4.0 + tile type `wallbox` {state power, status, plugged, energy (session kWh), mode (w,
  energie.N.wallbox.mode), ctrl (energie's control text), current (w)}; options `charger` 'versicharge.N' / `instance`
  'energie.N' fill empty fields (or those of another instance) in `fillWallbox()` on save. app.js `wb*` helpers:
  big = power while charging else mode; line = control text while not charging; sheet with mode buttons, − / + current
  only in mode manual (else energie would overwrite it); mode buttons on the tile only when size l or sh >= 2.
  Icon `charger`. Checked in Playwright; not yet with the real wallbox.
- 0.21.1: owner asked to see on the tile when the car is limited by the heat pump (energie 0.5.x). `wbLimited()` =
  ctrl text mentions Wärmepumpe/Bezugsgrenze -> the line shows the ctrl text also while charging, class `wblim` (orange).
- 0.22.0: owner asked for camera symbols on the plan with hover preview + click large, and buttons on the plan to
  show/hide trades (light, blinds, fire, ...) because the plan gets too busy. Tile field `layer` (layout `LAYERS`,
  '' = auto); app.js `tileLayer()` (dialog value, else `LAYER_TYPE`, else `LAYER_ICON` by symbol, else sonstiges),
  `layerBar(page, small)` (only layers in use, >= 2; on the plan page in .plantools, small overlay in planview tiles),
  hidden set per page in localStorage `sv.layers.<page>`, `applyLayers()` updates all views; CSS
  `.marker.lhidden:not(.alert)` = markers in alarm stay visible. `camPop()` = fixed preview (single image polling via
  camimg) on pointerenter with pointerType mouse, removed on leave/click/renderPlan. Editor field "Ebene im Lageplan"
  only on plan pages. Checked in Playwright.
- 0.23.0: owner's window contacts (MK): tilted = one contact open while the "closed" contact is still closed, open =
  both open; other installations differ -> windows rows `logic` tilt (default, old behaviour) | both | table + `map`
  (4 letters z/t/o for: both closed, only 1 open, only 2 open, both open), `invert2` for contact 2. app.js
  `windowStates()`; editor `windowsField()` (table only shown for logic table, new rows copy the previous row's wiring).
- 0.23.1 field: in the free grid an energy tile (content height, 1 row) made row 1 as tall as itself -> dead space
  beside it without cells. Now AUTO_H tiles without `sh` get align-self start + min-height --th, `watchRows()`
  (ResizeObserver) measures their natural height, stores the rows in `autoRows` (WeakMap per tile object, not saved)
  used by `freeSpan()`, and re-renders page + side once when that changes (not while a tile is dragged).
- 0.23.2: owner did not know how to remove a data point picked by mistake (emptying the field worked, but was not
  obvious) -> `stateField()` has a ✕ button (`.clearbtn`, only visible with a value) that empties the field.
- 0.24.0: owner asked for heating circuits to switch within one heating tile (as many as wanted, tile stays small) and
  whether the tile is for single-room control (yes). Thermostat options `circLabel` + `circuits` [{label, state,
  setStatus, status, humidity, mode, modeStatus, heating, window}] (max 12; stateIds: same r/w as the tile's own fields).
  app.js `thermoCircuits()` (own fields = circuit 1), `thermoCur(t)` = tile merged with the chosen circuit (index per
  device in localStorage `sv.circ.<id>.<label>`), used by tile/row/marker/sheet/plus/minus/mode; `circSwitcher()` ‹ › on
  the tile (replaces the label line), chips in the sheet, ⇄ in list rows; `circSwitch()` re-renders. Editor
  `circuitsField()`. Checked in Playwright.
- 0.24.1 field: mode buttons were built from the modeStatus data point's states when set - with the Ochsner the status
  codes differ from the mode codes, so buttons sent wrong values ("schaltet wirr"). Now `thermoModes()` only uses
  `modes` texts or the `mode` data point's states; highlight = `thermoModeKey()` (value of `mode`); `thermoMode()`
  shows modeStatus with its own states (row labelled "Status"). Circuits have their own `modes` (FBH 4 = Normal,
  radiators 2 = Normal).
- 0.24.2 field: still gaps between camera rows - a content tile with an own height (`sh`) only had min-height, taller
  content (the owner's HTML/windows list) stretched the rows it spans. Now `sizeTile()` gives AUTO_H tiles with `sh` a
  fixed height + class `fixh` (overflow hidden; .htmlhost / .wlist scroll, energy flow svg scaled to fit).
- 0.25.0: owner asked that the display turns on when it rings -> `www/screen.js` (`Screen`): per device
  localStorage `sv.screenOff` minutes (menu cycles 0/1/2/5/10/30/60, "jetzt ausschalten"), black `.screenoff` overlay
  (z-index 1000; pointerdown swallowed, wake on click so the waking tap switches nothing), not while a ring/call
  overlay is open or in edit mode; screen wake lock while awake, released when dark, requested again on ring
  (`Screen.ring()` from `checkRing()` and intercom.js `update()`); without the feature the ring lock is released after
  3 min. A browser cannot reliably switch on a monitor Windows turned off - recommended: Windows display off "never".
  Checked in Playwright (tap does not switch the tile below, ring wakes, off ignored while ringing).
- 0.26.0: owner asked that SmartView adapts to any browser/resolution -> tile page option `fit` width|screen +
  `designW` (320-4000, editor "Breite dieses Bildschirms übernehmen"): `fitWidth(page)` (not on the phone, not while
  editing), grid `.fit` with fixed width + CSS `zoom` (`applyFit`, again on resize; screen = also fits the height of
  #main), fixed --th/columns; `freeNarrow` uses designW; `watchRows` divides the rect by `grid._zoom` (Chromium's
  standardized zoom reports zoomed rects). Same time: full screen left when the tablet locks -> `Screen.fullscreen()`
  remembers the wish (localStorage `sv.fullscreen`), first tap afterwards only re-enters full screen (pointerdown
  swallowed, request in click); an exit without a visibility change within 2 s (Esc, back) clears the wish.
  Both checked in Playwright.
- 0.26.1: owner missed the option on floor plan pages -> `fit`/`designW` also for plan pages: `.plan.fit` gets
  width designW + CSS zoom (`applyPlanFit`: frame width / designW, screen = also the height left below the frame top,
  times the −/+ planZoom), so the symbols scale with the plan. Checked in Playwright (symbol = 3.14 % of the plan at
  every size, clicks still switch).
- 0.26.2: owner: "bei allen Arten von Ansichten" -> list pages too (`.list.fit`, same `applyFit`); fit is now kept for
  every page type. Screen mode keeps 10 px spare and floors the zoom (a 6 px scroll bar came back with lists).
- 0.26.3: owner: blind percent reversed (100 % = open) while up/down was right -> blind option `posInvert` ("Prozent
  umdrehen"): percent means 100 = closed when `closed100 XOR posInvert` (app.js `pctClosed100()`, main driveSafe/
  fireTimer, homekit.js sends the effective closed100); the boolean up/down still follows `closed100` only.
- 0.26.4: homekit-easy 0.4.2 got an up/down field `move` for blinds; a boolean blind state is treated as up/down there.
  homekit.js sends `moveInvert` when `closed100` is ticked, import of a move-only device -> tile state = move.
- 0.27.0: owner asked (as options) for several contacts per area ("Küche 1 offen"), showing only open ones (all closed =
  heading only) and other ideas -> windows rows `group` (stored only when set), tile options `onlyOpen`, `warnMin`
  (min, row class `long` + ⚠), `warnWhen` (read state, `windowsWarn()`: true and something open/tilted -> header
  badge `warnText`, rows `warnnow`, tile alert), `warnText`. app.js `windowEntries()` (groups: worst status, detail =
  open/tilted members, ts = since the first one opened). Checked in Playwright.
- 0.28.0: owner asked for an alarm tile with PIN protection (also for doors, on all tiles) and the suggested window
  messages. `lib/pin.js`: PIN only as scrypt hash `pinHash` in the layout; browsers get `pin: true` (`publicLayout()`
  on GET/PUT /api/layout), the editor sends digits (new), true (keep, `resolvePins()` copies the old hash) or nothing;
  server `_pinOk()` checks every ws set/pulse to a data point of ANY protected tile (`protectedIds()` +
  `tileWriteIds()`), replies {type:'pin', result need|wrong|locked}; `PinGuard` 5 wrong per address -> 5 min lock.
  No timers for PIN tiles until 0.60.0 (now saved with the PIN, see there). Client `withPin()`/`askPin()` (pad + keyboard,
  PIN cached 20 s per data point), wrong PIN restores the previous state. Tile type `alarm` {status, command, alarm,
  error, valueOff/Arm/Home, area -> `fillAlarm()` for NOX}. Window logic moved to `www/winlogic.js` (page + adapter);
  windows option `notify` -> main `checkWindows()` (on state changes + every 30 s; once per opening / per warning,
  nothing for what is already open at start) -> `notify()` app push + Telegram + WhatsApp. Checked in Playwright.
- 0.29.0: owner asked for several areas per alarm tile (like heating circuits) and, as a must, "scharfschaltbereit" and
  which detectors are open / triggered -> alarm states `ready`, `openText`, `alarmText` (NOX 0.1.7: areas.N.ready /
  openInputs / alarmInputs, filled by `fillAlarm()`), options `areaLabel` + `areas` [{label, area, status, command, …,
  values}] (each filled; stateIds/tileWriteIds include them). app.js `ALARM_KEYS`, `alarmAreas()`, `alarmCur()` (reuses
  circIndex/circSwitch/circSwitcher), `alarmLine(t, c, a)` (ALARM + detectors / ALARM in other area / not ready + open /
  ready / error), `alarmElsewhere(t)`; arming a not-ready area asks (confirm). Editor `alarmAreasField()`. Playwright.
- 0.29.1: owner: "bei der SPC auch" -> spc-edp 0.2.0 has areas.N.ready/openInputs/openCount/alarmInputs; `fillAlarm()`
  maps an spc-edp area (mode/setMode/triggered, no error state, values 0/3 and home 1 = part set A).
- 0.30.0: owner asked for a tick to make the alarm tile display only / switchable and to switch detectors off and on.
  Alarm options `control` (without: no buttons AND stateIds/tileWriteIds give no write ids for alarm tiles -
  `alarmWrites()`), `showDetectors` -> on PUT /api/layout server calls main `fillDetectors()` (async, before
  resolvePins/save): per area `detectors` [{label, open, deact}] from `<inst>.inputs.*.area` (NOX, deact =
  inputs.N.deactivated) or `<inst>.zones.*.area` (SPC, no deact); read always, deact writable with control (PIN
  protected via tileWriteIds). Sheet `alarmDetectors()` (offen/zu/abgeschaltet + Abschalten/Einschalten), info row
  "Abgeschaltet". PIN cache is now one {pin, until} for 20 s (several detectors = one PIN). Checked in Playwright.
- 0.31.0: owner asked for a tile for ioBroker.sonos-radio so its page need not open -> tile type `radio` {station (w),
  playing (w), volume (w), title, group, online; `roomLabel`, `rooms` [{label, station, …}] max 12}; layout `fillRadio()`
  fills the rest from `<inst>.rooms.<id>.station`. app.js `RADIO_KEYS`, `radioRooms()`/`radioCur()` (circIndex/circSwitch
  like alarm areas), sheet: station buttons from the station state's common.states, Stopp (playing false), volume ±5 (±2 since 0.31.5, owner asked).
  Grouping stays on the sonos-radio page. Checked in Playwright with fake states; not with real Sonos.
- 0.31.1: owner wanted a surveillance camera symbol for the site plan (the photo camera looked like a camera) -> icons
  `cctv` (default for camera tiles) and `dome`, both in layer kamera.
- 0.31.2: owner: PIN was not asked the second time ("eigentlich nicht gut") -> no PIN cache at all, `withPin()` asks
  before every protected command (also each detector).
- 0.31.3 field: owner saw setpoint 10 after "only hovering" over + (heating + floor heating). Hover writes nothing
  (checked in Playwright); but `thermoStep()` took an unknown/empty setpoint as 0 -> +0.5 clamped to min 10. Now it uses
  shown setpoint, else command, else feedback (comma strings parsed), else toast and no write. Cause in the field
  (which data point was empty) not confirmed.
- 0.31.4 field: log "warmwasser_soll ... value 10 less than min 35" (owner's own Ochsner data point, likely in a heating tile
  with min 10 for the rooms). `thermoStep()` clamps to the narrower of tile and data point limits; if they contradict
  (tile 10-30, data point 35-60) the data point's own range wins.
- 0.32.0: owner asked for a magnet contact symbol on the site plan (red open, orange tilted, optionally gone when closed) and
  a dehumidifier / air conditioner tile. Tile `contact` {state, tilt; invert, invert2, logic, map, hideClosed}: app.js
  `contactStatus()` = WinLogic.states with one row, tileState 'warn' (new orange class on tile/row/marker; contact markers
  filled red/orange), marker class `chide` (`contactHidden()`, never in edit mode). Tile `climate` {state, status, target,
  temp, humidity, mode, fan, alarm (w: state/target/mode/fan); climKind dehum|ac (icon dehum/aircon, step 5 / 0.5),
  invert, step, min, max, modes, fans}: `climChoices()` (own texts or data point states), `climStep()` reuses
  thermoStep, timers on/off (www + lib/timers ACTIONS, main.fireTimer like switch). Icons contact, dehum, aircon.
  Pitfall: classList.toggle(x, undefined) toggles - always pass a boolean. Checked in Playwright.
- 0.33.0: owner asked for the dehumidifier to switch on above a humidity and run down to the set value, with humidity and
  temperature of several rooms and the mean as threshold -> climate options `sensors` [{label, humidity, temp}] (read
  only), `auto`, `autoOn`, `autoOff` (0-100, autoOff < autoOn). main `checkClimate()` (after resubscribe and on changes of
  `climIds`): mean of the rooms' humidity (else the tile's own), zone high/mid/low per tile (`climZone`), acts only when the
  zone changes (also once after start), only if the device is not already in that state -> manual switching in between
  stays. app.js `climMean()`, tile shows "Ø 64 %", sheet rows per room + Mittelwert + Automatik. Checked in Playwright.
- 0.34.0: owner asked for several outside temperatures / humidities next to the clock -> layout `header` [{label, state,
  unit, decimals}] (max 8, read only, in stateIds), `#hvals` before `#clock` (hidden on the phone like the clock),
  app.js `renderHeader()` (in render() and refresh()), editor `headerField()` in the settings dialog. Checked in Playwright.
- 0.35.0: owner asked for a "leave home" button (all lights off, optionally blinds down, heating lower, alarm armed) and
  more ideas -> tile `leave` {lightsOff, blindsDown, heatMode, alarmArm (alarm tile id), radioOff, climateOff}, no own
  data points (commands go to other tiles' ids, already writable; their PINs apply). app.js `leavePlan()` (lights =
  switch/dimmer with `tileLayer()` licht and on; blinds 0 / awnings 100 via closed100/pctClosed100, locked ones skipped;
  thermostat modes incl. circuits; alarm areas with valueArm when control; radio/climate on -> off; open windows from
  windows/contact tiles as warning), sheet = summary + button, `leaveRun()` asks one PIN for all protected ids
  (`sendNow()` split from `send()`). Icon `leave`. Checked in Playwright.
- 0.36.0: owner wanted all four suggested extras -> scenes run in the adapter: `www/scenelogic.js` (UMD like winlogic,
  `plan(tile, tiles, st, {locked, dark})` -> {groups, now, later, warn, alarm}; page = preview, adapter = execution).
  leave options `delayMin` (blinds + alarm into `later`), `notify`, `external`; new tile `arrive` {alarmOff, heatMode,
  lights [tile ids], onlyDark, blindsUp, notify, external}. Server ws {type:'scene', page, tile, pin}: tile from the
  user's view (layoutFor), control right, one PIN checked against every protected tile involved (reply {type:'pin',
  scene}), `runScene()` with allowed = the user's write ids. main `runScene()` (pending timers per key; arrive cancels all,
  same key re-run cancels; alarm armed check after delay + 90 s -> warn/notify), `sceneStates()` creates/deletes
  `scenes.<page>_<tile>` buttons (external, no PIN!), `isDark()` from lib/sun.js. Tests shorten via `sceneMinute` /
  `sceneCheckMs`. Checked in Playwright and an adapter test.
- 0.37.0: owner asked for an FC20 fire panel tile -> type `fire` {alarm, alarmText, preAlarm, fault, faultText, disabled,
  disabledText, lastMsg, connection (r), reset, silence (w); panel 'fc20-cerberus-bacnet.N' -> `fillFire()` (empty fields or
  those of another FC20 instance), control, showDetectors, detectors [{label, state, alarm, fault, off, mode}]}. Writes
  only with control (`fireWrites()`, like alarm). main `fireDetectorsOf()` (objects.melder.*.state, sorted by name) on
  PUT /api/layout; `/api/energy` lists `fc20` instances for the editor (`fc20Field()`). app.js `fireInfo()` (ALARM >
  Voralarm > Störung > keine Verbindung > Abschaltung > Ruhe), `fireModes()` (off 12/0, on 11/1 from the mode's states),
  `fireDetectors()`; reset and switching a detector off ask first. Checked in Playwright + adapter test; not on the real FC20.
- 0.38.0: owner asked to choose lights / blinds and add ioBroker data points (also for arrive) -> leave `lightTiles`,
  `blindTiles` (empty = all), arrive `blindTiles`; both `extra` [{label, state, value, group light|blind|other}] (light/blind
  go with their tick, blind ones delayed; empty value: light false/true, blind true/false for leave/arrive; other only with
  a value). Extras are not in stateIds (page cannot write them); server `_scene` adds them to `allowed` for that button.
- 0.38.1: owner asked "und oder" -> `lightsFrom` / `blindsFrom` both (tiles + extra, default) | points (only extra).
- 0.39.0: owner asked to rename the window overview's texts ("alle Lichter sind aus"), own symbols, symbols only when on ->
  windows options `wordOpen/Tilt/Closed/All`, `iconOpen/Tilt/Closed` (ICONS or win-*), `openColor` bad|on (on = yellow, tile
  state 'on' instead of 'alert'). `WinLogic.words(t)`, `entries(list, words)`; app.js `winIcon()`; main window messages
  use the words. Checked in Playwright.
- 0.40.0: owner asked for closing the gate after some time, "only when a light barrier exists" -> gate `autoClose` (min),
  `autoSafe` (required tick: drive has light barrier / safety edge), `barrier` (r, true = interrupted, `barrierInvert`),
  `autoNotify`. main `checkGates()` (timer from the moment status = open, cleared when not; one close via `gateClose()` like
  the Zu button; barrier interrupted -> `due`, closes when free; 2 min later warn/notify if not closed). `gateMinute` /
  `gateCheckMs` for tests. Adapter test.
- 0.41.0: owner had the same tile twice (overview + plan) with diverging values / settings -> tile type `ref` {ref
  'page/tile'}; `www/reflogic.js` (UMD) `resolve()` = original's fields + own id/x/y/gx/gy/sw/sh/size/device/layer/rotate/
  label, `_ref` = original key, no homekit; `resolveAll()`. Client: `SV.raw` (editor draft, links stay links) vs `SV.layout`
  (resolved view); timers (`keyOf`), blind locks and scene runs use `_ref`; edit mode / missing original = placeholder.
  Server/main: stateIds of `RefLogic.resolveAll(view)` (only originals the user can see), PIN via the original's pinHash;
  server automations iterate the raw layout, so links never act twice. Tests + Playwright.
- 0.42.0: owner will need "Nicht stören" without ring tone at the intercom -> states `ring.dnd` (switch, io-package) and
  `ring.dndActive`; layout ring `dndFrom`/`dndTo` (HH:MM, over midnight) + `dndQuiet` (no Telegram/WhatsApp ring messages).
  main `dndInfo()` {on, manual, window, from, to}, `checkDnd()` every 30 s + after resubscribe -> server `dndChanged()`
  broadcast {type:'dnd'}; init carries `dnd`; ws {type:'dnd', on} (control right) -> `setDnd()`. Client `setDnd()` (🔕
  `#dndMark`), menu `dndMenuItem()`, intercom.js `ring()` silent while `SV.dnd.on`, `dndChanged()` stops a running tone.
  The picture still shows. Adapter test + Playwright (menu, mark).
- 0.43.0 field: the monitor stayed off when it rang (Windows had switched it off; a touch wakes it) -> `GET /api/ring`
  {ringing, dnd} (access key only, no user session; main `ringing()` from liveStates, ring state now always subscribed)
  + `tools/monitor-wecker.ps1/.cmd` (polls every 1 s, mouse_event +1/-1 px and SetThreadExecutionState on the rising
  edge, skipped while dnd unless `$WakeDuringDnd`). Not yet tried on the owner's touch PC.
- 0.44.0: owner wanted a push when washer / dishwasher (Home Connect, cloud adapter is fine for them) and dryer (no Home
  Connect -> Shelly plug) are finished, shown as Aus/Läuft/Fertig, several in one tile -> tile `appliances` {devices
  [{label, icon washer|dryer|dishwasher|oven|socket|bolt, kind power|state, state, onW, offMin | runAt, doneAt, remain}],
  notify, onlyActive, doneHours}. `www/applogic.js` (UMD: `reading()`, `matches()` like hpOff - texts contained, numbers exact,
  `remaining()`); main `checkAppliances()` = state machine per `page/tile/index` in `appMem` (appliances.json in the data dir):
  power needs 1 min >= onW to start (anti-crease turns), done after offMin below; state: run while runAt, done if then doneAt
  else off (cancelled), done -> off when neither (door opened); done ends by tap (ws {type:'appAck', key}, only tiles of the
  user's view), new run or doneHours; messages `notify(…, tag app-<key>)` (own tag so they do not replace each other); server
  init `apps` + broadcast {type:'apps'}. Client `appEntries()`/`appliancesHtml()` (rows reuse .win styles), `refreshApps()`,
  `tilePage()`. `appSec` shortens the second in tests. Adapter test + Playwright. Not yet with the owner's devices.
- 0.45.0: owner asked to choose the alarm areas of leave/arrive, a cooler symbol, and noted the data point trigger has no
  PIN -> option `alarmAreas` (indexes into [alarm tile, ...areas], empty = all; editor kind `alarmareas` = checkboxes
  redrawn when the alarm tile select changes), arrive `extAlarm`: `SceneLogic.plan(..., {external})` skips disarming
  unless ticked (warning text) - main `runScene(..., {external: true})` from the scenes.* state; arming via data point
  stays allowed. Icons `leave` (house + arrow out), `arrive` (arrow in, now arrive's default), `away` (house + lock).
- 0.45.1: owner wants to switch off open detectors like in the fire tile (NOX works with showDetectors + control; SPC
  has no inhibit in spc-edp - EDP zone inhibit/isolate exists per HSYCO docs but the binary/XML command is not in spcedp's
  PROTOCOL.md; not guessed, asked the owner for the Vanderbilt EDP spec) -> `alarmDetectors()` sorts open first (row .open).
- 0.46.0: owner asked for an own alarm delay on leave, a push when armed / not armed, and pushes for burglar and fire alarm ->
  leave `alarmDelayMin` (empty = with delayMin, 0 = now; SceneLogic `alarmLater` map, ids() includes it, server PIN loop too;
  main pending key `<key>#alarm`, check timer `<key>#check` after the alarm delay + sceneCheckMs), `alarmNotify` ("scharf ✓" /
  "NICHT scharf", own tag). main `checkAlarmPush()` (on changes of `alarmPushIds`, initial after resubscribe = no messages):
  alarm tiles `notify` (alarm rising per area -> "🚨 ALARM <area>" with alarmText after `alarmTextWait` 1.5 s, falling ->
  "Alarm beendet"), `notifyMode` (scharf / intern scharf / unscharf changes); fire tiles `notify` (alarm, preAlarm),
  `notifyFault`. Adapter tests.
- 0.46.1: owner saw the ⚠ on a tile and could not tell which data point -> app.js `missingIds()` / `warnMark()` (title + tap
  -> toast with the ids, capture listener so the tile does not switch), edit.js `stateName()` shows "gibt es nicht" in red
  (`.statename.missing`) for ids the adapter reports missing. The adapter log already had "Data point … does not exist".
- 0.47.0: owner asked to copy tiles with a count -> edit.js `copyDialog()` (1-30, target page incl. plan pages: x/y side by
  side +4 %, else x/y/gx/gy dropped; numbered labels "Licht 3" -> 4, 5 …; hkId dropped). Found on the way: copies lost the
  PIN (resolvePins looked up the new id) -> copies send `pinFrom: 'page/tile'`, `resolvePins()` uses it first. Unit test +
  Playwright.
- 0.47.1: owner: leave sent push + Telegram + WhatsApp, wants to choose -> tile option `channels` {app, telegram, whatsapp}
  (layout: leave, arrive, windows, gate, appliances, alarm, fire; missing = all), `main.notify(title, body, page, tag, ch)`
  sends only the ticked ways; every call site passes its tile's `channels`. Editor kind `channels` (row like the push
  rules). Adapter test + Playwright.
- 0.48.0: owner asked whether alarms can be acknowledged in the alarm tile -> state `ack` (w, tile level), `fillAlarm()` sets
  NOX `<inst>.control.ackAll` (SPC none), `alarmWrites()` includes it (only with control, PIN via tileWriteIds); sheet button
  "Alarm quittieren" (data-a alarmack, primary while an alarm is on) -> send(t.ack, true). Unit test + Playwright.
- 0.48.1: owner found two PINs for disarm + acknowledge tiresome -> `SV.sheetPin` {sheet, pin, until 60 s}: `withPin()` reuses
  the PIN only while the same sheet object is open; cleared by closeSheet() and any pin reply (wrong/locked). Still asked on
  every new opening (owner's 0.31.2 wish). Playwright.
- 0.48.2: owner did not see any detector switches in the alarm tile -> detectors need showDetectors + `area` (nox_…areas.N)
  + NOX `inputs.N.area` (export list) and a save; empty lists were silent. Now main `fillDetectors()` warns in the log and
  `alarmDetectors()` shows the reason in the sheet (alarmCur copies `area` for it; not in ALARM_KEYS, not a data point).
- 0.48.3: owner found no picker for the area field -> edit.js `areaSelect()` (kind `alarmarea`, also in alarmAreasField):
  options from `/api/objects` `states` (ids `(nox_alarmzentrale|spc-edp).N.areas.M.(state|mode)`, names from `folders`),
  unknown current value kept as "(nicht gefunden)". Playwright.
  Field: owner confirmed the alarm tile with area picker + detectors works ("Perfekt Funktioniert").
- 0.48.4 field: owner's dishwasher showed OperationState.Run in ioBroker but "Aus" in the tile - most likely the device's
  kind was left on the default "Leistung" (power, needs a number). `AppLogic.kindOf()`: a non-numeric text value counts as
  status; main `checkAppliances()` uses it instead of d.kind. Not yet confirmed that this was the cause.
- 0.48.5 field: dishwasher still not shown as running (dryer via Shelly works; tile probably has onlyActive) -> info log on
  every appliance status change and on the first reading (value + kind) to diagnose.
- 0.48.6: owner asked that the running devices (onlyActive) fit into the tile -> app.js `fitApps()` (only tiles with own height,
  class fixh): adds c1 (compact rows), c2 (no "seit/noch" line), c3 (two columns, names ellipsized) until the list fits. Playwright.
- 0.49.0: owner could not move tiles on the phone (free page: narrow fallback sorted page.tiles, render re-sorted by gy/gx) and
  wanted the browser layout untouched -> page `phoneOrder` (tile pages): app.js `phoneOrdered()` (phone device or free + narrow)
  / `byPhoneOrder()` (unknown tiles at the end), grid `data-phone`; edit.js sortable writes phoneOrder there, page dialog can
  reset it. List pages still share one order. Playwright (scratchpad sv/phord-ui.js).
- 0.50.0: owner has a Shelly RGBW in the bathroom, wants it in SmartView and on ONE KNX rocker (browse colors, dim, color
  changer, dimmable) -> tile `color` {state, bright, rgb (text #rrggbb / #rrggbbww / r,g,b, format kept from the current value),
  red/green/blue (scaled by object max, else 255), white, knxSwitch, knxDim (DPT 3.007), knxStatus, knxBright (feedback, never
  the button's own GA - cleanLayout drops it); colors "Name=#rrggbb|w50|fx;…", fxTime}. `www/colorlogic.js` (UMD: presets,
  formats, `dimDir()` raw 4 bit / {decr_incr,data} / JSON / signed, `current()`, `matchPreset()`), `lib/colorlight.js`
  `ColorLights` (main `colorLights()`; short top = on, when on = next preset; bottom = off; dim steps 5 % / 300 ms until stop,
  1-100 %, 15 s cap; software color changer = hue round, paused by off and resumed by on; own echoes ignored via state.from).
  Page commands via ws {type:'color', key, action} (server `_color`: tile in the user's view, write right on state, PIN).
  Leave/arrive treat color tiles as lights. Shelly data points from iobroker.shelly 12.0.0 (Gen1 lights.*, Gen2 RGBW0.*).
  Unit tests + Playwright. Not tried with the owner's Shelly / KNX (format of DPT 3 in their KNX adapter unknown - warns).
- 0.50.1 field: tile works, KNX button does nothing. Bus monitor (owner) looks right: switch 0/1/42 DPT 1.001 Ein/Aus, dim 0/1/43
  DPT 3.007 $01/$00/$09/$08 (raw values dimDir understands). Full path works with fake states -> info log of the watched KNX
  ids per tile and of every knxSwitch/knxDim event (value, ack, from) to see what reaches SmartView.
- 0.50.1 field, solved: cause was the KNX IP router (N 146/02) filter table - group telegrams used only inside line 1.1
  never reached openKNX (routing). Owner set the router to "weiterleiten" and re-programmed it: KNX button works.
- 0.51.0: owner asked for a tile for the dreame adapter (L10/L20) and Husqvarna Automower 320 (GPS true, workAreas, stayOutZones,
  canConfirmError; no headlights), open for other brands, with the map in the sheet -> tile `robot` {status, battery, error,
  connected, start, resume, pause, home, homeNext, stop (buttons, true), lat, lon, track, mapImage, areaId, areaStart; options
  robotSrc (any data point of the device -> `fillRobot()` via `www/robotlogic.js` `template()`; NOT `device`, that is the
  tile's all/phone/touch field), robotKind, texts, runAt, mapMode none|url|image|gps, mapUrl (http(s) or web:/path = web
  adapter, port/https from main `webInfo()` in the ws init), mapImg + cal "x,y=lat,lon;x,y=lat,lon" (north up, linear),
  areas (husqvarna workAreas.*.name, main `fillRobotAreas()` in fillDetectors on save)}. Sheet keeps the map iframe over
  re-renders (`iframe.robframe` data-src); http map inside https page -> link instead. Editor `robotMapField()` (upload, tap
  two points, prompt coordinates, mower position suggested). Dreame live map = adapter's own page via web (socket.io).
  Stay-out zones / error confirm not built (no ACTIONS in husqvarna-automower 0.5.0). Unit tests + Playwright; not with
  the real devices.
- 0.52.0: owner wanted the robot picked like the alarm / fire instance -> editor kind `robotdev` (`robotField()`, list from
  `/api/energy` `robots` = main `robotDevices()`: husqvarna `*.system.name`, dreame `*.remote.start-clean|start-mow`, value =
  device prefix, sets robotKind; old data point values map to their device). Stay-out zones + confirm error: owner's fork
  andreaslampl/ioBroker.husqvarna-automower 0.6.0-beta.13 (upstream main + `stayOutZones.<zone>.name/enable` -> PATCH
  stayOutZones/<id>, `ACTIONS.CONFIRMERROR` -> POST errors/confirm, endpoints as in openHAB's automower binding; also fixed
  STARTINWORKAREA path case + area 0). Tile fields confirm (w), confirmable (r), dirty (r), option `zones` [{label, state}]
  (filled in `fillRobotAreas()`, read+write in stateIds/tileWriteIds). Sheet: "Fehler quittieren" while an error (and
  confirmable), zone rows aktiv/aus (toast while dirty). Playwright; not with the real mower.
- 0.52.1 field: owner saw no Dreame map - the mapMode select sent its first option "none" for new tiles, so the template
  never set "url". Editor now has "automatisch" (empty) first; existing tiles: choose "Kartenseite" by hand.
- 0.52.2 field: map still missing (tile saved with "none" by 0.52.0) -> fillRobot turns mapMode none + no mapUrl into the template
  map (mapUrl is always stored now, so a later "keine" sticks). Dreame map works in the adapter after updating it to 0.4.12
  (was 0.4.1). Tile showed "Störung (68)" = dreame "Wischpad entfernen" -> error text from the error data point's states,
  sheet shows status + ⚠ error line.
- 0.52.2 field: map still missing - 0.52.0 had stored mapUrl (template) but mapMode "none", so the migration (no mapUrl)
  did not apply; owner set "Kartenseite" by hand -> confirmed: Dreame map shows in the robot tile ("Perfekt Funktioniert").
- 0.53.0: owner asked to switch several data points with one tile and for on/off delays -> switch/dimmer option `also`
  [ids], `onDelay`/`offDelay` (s), `autoOff` (min, staircase light); blind `also` only. `lib/switchctl.js` `SwitchCtl` (main
  `switchCtl()`/`ctlTiles()`): main.setValue routes ids of such tiles through it unless `raw` (so page, timers, scenes,
  wind protection all get it); also ids are not page-writable (only main writes them); pending {key: {at, on}} broadcast
  {type:'pending'} + init, tile line "⏱ Ein in …" (`pendHtml`, 1 s countdown); dimmer tap = switch + level commands are
  collected into one pending; no optimistic display for delayed ids (`delayedIds()`). setValue: number -> boolean target
  is now `> 0`. Unit tests + Playwright.
- 0.53.1: energy-view.js = energie 0.9.0 render.js (car charge level ring + "Wallbox · 63 %" at the wallbox consumer).
- 0.53.2: owner wanted buttons on the small robot tile and asked why "nur über http" -> tile: status as tval, "Name · 100 %",
  `.ctl` start/pause/home (`robotButtons()`, icons play/pause); webBase() also remembers an enabled web instance with
  native.secure (`sslPort` in webInfo), `robotMapUrl()` uses it inside the https app (owner: create web.1 with HTTPS + acme
  collection, web.0 http stays for VIS). Playwright.
- 0.54.0: owner asked for a car tile, open for brands, picked like an instance -> tile `car` {soc, range, charging, power, plugged,
  locked, mileage, target, lat, lon, updated (r), climate, charge (w, optional); option carSrc = car folder}. `www/carlogic.js`
  (ADAPTERS list, FIELDS = regex lists per field, `match()` first hit on ids sorted short first, `chargeText()` VW
  CHARGE_STATE_* / Tesla texts - "ready" before "charging", `plugged()`). main `carDevices()` (folders <adapter>.<n>.<car>
  with a soc match; `/api/energy` cars) + `fillCar()` in fillDetectors on save (only empty fields or other cars of the
  same adapter). VW ID via vw-connect 0.10.1 = EU Data Act `statuseudata.*` (names vary per car; owner's soc is
  battery_level_HV.value). Tile: soc + bar + "241 km · lädt 10,8 kW"; sheet rows + OSM link. Unit tests + Playwright with
  fake vw-connect states; not with the owner's car.
- 0.54.1: owner asked (advice: keep car + wallbox separate, link them) -> wallbox option `carTile` (editor kind `cartile`): app.js
  `wbCar()`, `wbCarLine()` ("ID.4 63 % · 241 km" unless plugged is known false and not charging), tile line `.wbcar`, sheet
  button `wbcar` opens the car sheet; car soc/range in the wallbox tile's tileIds (refresh). Playwright.
- 0.54.2 field, confirmed: Dreame map embedded in the https app via web.1 (port 8443, HTTPS). web 8.0.0 has no LE tab:
  @iobroker/webserver uses all acme collections by SNI when `leCollection` is unset (defaultPublic = fallback only).
- 0.55.0: owner asked for a tick to allow / forbid changing the heating set point -> thermostat `fixedSet` ("Sollwert nur
  anzeigen"): stateIds/tileWriteIds drop `state` (also of circuits) from the writes, sheet/row without − / +, plus/minus
  ignored; mode stays writable. Unit test + Playwright (forged ws set refused).
- 0.55.1: owner wanted the day values to follow the day chosen in the energy sheet -> `energySheet()` heading `[data-stitle]`, past
  day = `day.summary` from energie (History.days, 400 days; none -> hint), live values only while today is shown. Playwright
  (day API mocked).
- 0.56.0: owner asked for a switch that sends only true / only false and a push button mode -> switch `sendMode` '' | true | false |
  push + `pushTime` (s, 0.1-10, default 0.5). SwitchCtl handles these tiles: on/off commands become the fixed value or a press
  (true, release after pushTime; invert swaps), skipped when the own `status` already shows the target (io.value = liveStates);
  page holds push tiles via `data-push` (document pointerdown/up -> ws set {hold: true}; release not before pushTime, safety 30 s;
  with PIN one press). Without status the tile shows Taster / Impuls; push tiles have no long press / time switch in the page.
  Unit tests + Playwright (scratchpad sv/push-ui.js).
- 0.57.0: owner asked for several central functions in one tile (Licht Zentral Aus, EG, OG …; blinds; suggested scenes) -> switch /
  blind / button options `entryLabel` + `entries` [{label, state, status (switch/blind), stop (blind), sendMode (switch), value
  (button)}] (max 30; stateIds/tileWriteIds: state+stop w, status r; PIN covers them). app.js `tileEntries()` = virtual tiles
  (tile + entry fields, own state = entry 1 if set; no also/delays), tile shows `entriesSummary()` and opens the sheet,
  `entriesSheet()` rows with data-a ent-on/off/up/down/stop/press + data-e -> `entryAction()` (push entries via data-push);
  main `ctlTiles()` adds switch entries with sendMode as `page/tile#n`. Time switch since 0.57.1; wind lock only for the
  tile's own blinds. Editor `entriesField()` (↑ ↓, new rows copy sendMode). Unit test + Playwright (scratchpad sv/ent-ui.js).
- 0.57.1: owner needs the time switch exactly there -> timer entries `targets` [0 = own state, n = entries[n-1]] (lib/timers.js
  cleanEntry; empty = all), main `fireTimer()` resolves the entries and calls `fireOne()` per target; button tiles get timers too
  (action 'press', writes value or true). Timer editor: checkbox row per entry (default first entry, new rows copy the targets,
  save refuses none ticked). Playwright (scratchpad sv/enttimer-ui.js).
- 0.57.2: owner tried the profile on a private iPhone and got "Überprüfe das Profil in den Einstellungen" (normal since iOS 12) ->
  lib/pages.js iPhone steps explain that message, where "Profil geladen" is (or VPN und Geräteverwaltung, ~8 min validity), the
  trust switch, "nicht privat" hint, and the Let's Encrypt route (no profile needed, company iPhones).
- 0.58.0: owner asked for iRobot in the robot tile -> RobotLogic.template `roomba.N` (ioBroker.roomba 1.3.0 by Zefau, one robot per
  instance, read from its npm package _NODES.js): states.status (phase text; ROOMBA_TEXTS), states.battery, missions.current.error
  (bool), states._connected, commands.start/pause/resume/dock/stop, map = missions.current.mapImage (data URL, needs canvas in the
  roomba adapter) -> mapMode image. main `robotDevices()` lists `roomba.*.commands.start` (name from device.name). Unit test +
  Playwright (scratchpad sv/roomba-ui.js); not with a real Roomba.
- 0.59.0: owner wants to use an iPad with iOS 9.3.5 (Safari 9: no arrow functions/async/grid - the app cannot run there) ->
  SmartView Lite: `/lite` (server maps to www/lite.html), `www/lite.js` plain ES5 (test/lite.test.js rejects newer syntax/methods;
  checked with acorn ecmaVersion 5 once), `lite.css` without grid/flex gap/variables. Uses /api/layout (401 -> own login form,
  POST /api/login) + the same /ws (init/state/pin/error; layout -> reload), so rights/PIN are unchanged; PIN via prompt().
  Tiles: heading, switch (sendMode, push via touchstart/touchend + ws set hold), dimmer, blind, button, entries, value, multi,
  thermostat (circuits, fixedSet), ref resolved; others skipped. index.html: inline ES5 check (arrow + flatMap + async via
  new Function) -> location.replace('/lite' + search). Playwright (scratchpad sv/lite-ui.js, lite-redirect.js); not on a real iOS 9.
- 0.59.1 field: owner could not pick the iRobot - roomba 1.3.0 creates commands.* / device.* only after it connected to the robot
  (preferences received), so `robotDevices()` found nothing -> lists `system.adapter.roomba.*` instances ("– noch nicht verbunden"
  unless states._connected is true). main onStateChange re-reads the object of a subscribed id whose meta had no type (did not
  exist at subscribe time). Playwright (sv/roomba-ui.js with a never-connected roomba.1).
- 0.60.0: owner wants time switches on PIN tiles, with the PIN asked -> asked on SAVING (it cannot be asked at 7:00): lib/pin.js
  `pinHashesFor(layout, tile, tileWriteIds)` (own PIN + other tiles protecting the same ids) + `pinSig()` (sha256 of the hashes,
  16 hex); server PUT /api/timers needs `pin` in the body when hashes exist (PinGuard, 403 {pin need|wrong|locked}), stores
  `pinSig` in the timer (Timers.set third arg; the PIN itself is never stored); main `fireTimer(…, key)` fires a protected tile
  only if timer.pinSig equals the current sig (PIN changed -> warn, skip). Client Timers.supports allows PIN tiles, save asks
  askPin(). Adapter test + Playwright (scratchpad sv/pintimer-ui.js).
- 0.61.0: owner wanted the time switch for gate / door tiles -> lib/timers ACTIONS gate open|close, main `fireOne()` -> `gateTimer()`:
  already open/closed -> nothing; single impulse + unknown/moving -> nothing; close only with `autoSafe` (same rule as autoClose)
  and not while `gateBlocked()`; then `gateOpen()` (new, like gateClose) / `gateClose()`; skips logged. www/timers.js ACTIONS gate
  + warning in the editor when Zu without autoSafe; supports() accepts open/close ids. Adapter test + Playwright (sv/gatetimer-ui.js).
- 0.62.0: owner asked for cameras in Lite -> camera tiles as single pictures (`/cam/<id>.jpg?t=` every 1.5 s, not while
  document.hidden; old Safari cannot be trusted with MJPEG), `camSrc` keeps the last loaded URL so re-renders (every state change
  rebuilds #main) show it at once; tap -> `#camov` full view outside #main. Two per row (inline-block 49 %, border-box). ES5
  check + Playwright (sv/litecam-ui.js).
- 0.62.1 (first pushed as 0.61.1 by mistake - lower than 0.62.0; renumbered in 0.63.0): owner's door has a motor lock, no light barrier -> gate option `gateKind` gate|lock (SELECTS, editor "Art"); lock: main
  gateTimer / checkGates do not need `autoSafe` (nothing moves), timers.js no warning, app.js gateText Versperrt/Entriegelt and
  "schon versperrt"/"versperren?". Adapter test (gate timer test) + Playwright (sv/locktimer-ui.js).
- 0.63.0: owner asked to move tiles in Lite -> page `liteOrder` (cleanLayout keeps it for every page type, the app editor's PUT
  keeps it) set only via POST /api/liteorder {page, order} (admin + allowEdit; copies the stored layout, so pinHash etc. stay);
  lite.js `ordered()` (unknown tiles at the end), "Anordnen" button (allowEdit from /api/layout) -> `renderArrange()` list with
  ▲ ▼ (no dragging: reliable on iOS 9), Fertig posts, the {type:'layout'} broadcast reloads. Adapter test + Playwright (sv/litearr-ui.js).
- 0.64.0: owner: fit should apply to the device where it is set (touch PC fitted, bigger PC monitor normal) -> per-device override
  in localStorage `sv.fit.<page>` {fit off|width|screen, designW}: app.js `pageFit(page)` (override wins, 'off' = none) used by
  fitWidth/applyFit/plan fit; ⚙ menu `fitMenuItem()` cycles as-set/off/width/screen for the shown page (designW = page's or this
  screen's width); page dialog "Anpassen gilt für" all | device (device: localStorage + page.fit cleared). Playwright with two
  viewports (sv/devfit-ui.js, devfit-dlg.js).
- 0.65.0: owner asked for fire detectors as floor plan symbols (incl. heat detectors and sounders) -> tile `firedet` {state, alarm, preAlarm,
  fault, disabled (r), mode (w only with `control`: `fireDetWrites()`); options fireSrc (FC20 channel objects.melder|sounder.<id>), fdKind
  ''|smoke|heat|manual|sounder, fdAuto}. main `fireDevices()` (channels of all FC20 instances, `/api/energy` fireDevs), `fillFireDet()` in
  fillDetectors on save (only existing sub states, label if empty), static `SmartView.fireKind(objectName, folder)` (SOUNDER/MANUAL/HEAT
  in the BACnet name, else smoke). Icons smokedet/heatdet/callpoint/sounder (layer brand). app.js `fdInfo()`, tileState alert/warn/
  fault/detoff (new classes fault yellow, detoff grey crossed; firedet alert marker filled red + pulse), sheet with Abschalten /
  Einschalten (`fireModes()`, action fdself, confirm). Editor `fireDevField()` (optgroups per panel), plan toolbar `fireAllButton()`
  (missing ones in rows of 12 at the top left, layer brand). Adapter test + Playwright (sv/firedet-ui.js); not on the real FC20.
- 0.65.1: owner: arrows do not fit a motor lock -> gateKind lock: `gateButtons()` unlock / lock icons (new icon `unlock`) with Aufsperren /
  Zusperren, default tile icon lock, timer editor words. Playwright (sv/lockbtn-ui.js).
- 0.65.2: owner put the plan as a planview tile on the main page; a tap on an empty spot jumped to the plan page -> planview option `openPlan`
  (default off: tileTap does nothing, no .tap class). Playwright (sv/planview-tap.js).
- 0.65.3: owner's touch PC (board NP93-2930, Celeron N2930, 2 GB soldered RAM - no slot on either side, mSATA SSD) is too slow
  for Windows 11 -> `tools/linux-kiosk/`: `kiosk-setup.sh` (Debian 13 netinst without desktop; asks SV_URL, SV_LOCAL, key, DuckDNS IP
  -> /etc/hosts; installs Xorg + Chromium + PipeWire, user kiosk with getty autologin -> startx `smartview-kiosk` (-nocursor; xset
  DPMS from SCREEN_OFF_MIN; Chromium kiosk loop with autoplay + use-fake-ui-for-media-stream, insecure-origin flag for http URLs,
  clears exit_type), `smartview-wecker` (curl /api/ring each second, rising edge -> xset dpms force on), masks sleep targets,
  unattended-upgrades, Sunday 4:17 reboot) + `ANLEITUNG.md` (German). Checked: bash -n, shellcheck, wake loop against a fake
  /api/ring. Not run on a real Debian / the owner's hardware.
- 0.65.4: owner prefers Ubuntu -> kiosk-setup.sh detects it (/etc/os-release ID): Google Chrome from Google's apt repo
  (Ubuntu's chromium is a snap), BROWSER/PROFILE in the conf; ANLEITUNG.md = Ubuntu Server (not minimized, no LVM on
  the 32 GB SSD, OpenSSH, no snaps, sudo -i), Debian as alternative. Checked: bash -n, shellcheck; not on real Ubuntu.
- 0.66.0: owner wanted SmartView from outside without VPN; has an IONOS Debian VPS (RustDesk server) -> `tools/remote/`:
  `vps-setup.sh` (WireGuard svtunnel 10.77.0.1, keys kept on re-run, Caddy block between `# smartview-begin/end` ->
  reverse_proxy 10.77.0.2:8098, prints a base64 code), `iobroker-setup.sh <code>` (wg 10.77.0.2, PostUp nft table
  `svtunnel`: from the tunnel only the SmartView port + ping; checked in a netns: 8098 reachable, 8081 blocked) +
  ANLEITUNG.md. Server: instance options `proxyIps` (requests from there = external), `externalLock` none|pin|read,
  `externalUrl` (appLink). External: without users everything 403 (also ws), always login, /api/ring refused, `_ip()` =
  last X-Forwarded-For for login limit / PinGuard / logs; `_access()` drops PIN ids (pin) or all writes + control (read),
  timers PUT refused, scenes with PIN tiles refused. Intercom audio from outside not possible (WebRTC, no TURN). Adapter
  test; scripts: bash -n + shellcheck, not run on a real VPS.
- 0.67.0: owner (uses Microsoft Authenticator) wanted a second factor for access from outside -> `lib/totp.js` (RFC 6238 SHA1,
  6 digits, 30 s, ±1 step, checked against the RFC vectors; a counter is accepted only once via `totpUsed`), users.json
  `totp` secret per user + sessions `mfa`; instance option `external2fa` (default true): external login needs `code`
  (no authenticator -> refused with a hint to set it up at home), external requests / ws accept only mfa sessions
  (`session(token, needMfa)`), 401 carries `twofa` (login form shows the code field, also Lite). POST /api/2fa/start (secret
  pending 10 min, otpauth URI, QR SVG via `qrcode` 1.5.4) / confirm {code} / off {code}; admin `totpReset` in the users
  dialog. Menu item "Zwei-Faktor (Authenticator): ein/aus" (www/users.js `twofa()`). Adapter tests + Playwright
  (sv/twofa-ui.js: setup via QR dialog at home, same browser then external -> code form -> app).
- 0.67.1: owner asked to say it is meant for a VPS -> admin header "… über einen eigenen VPS-Server (optional)" + info text
  (empty = nothing changes), menu "Zwei-Faktor für VPS-Zugriff", hint in the 2FA dialog.
- 0.67.2: owner's touch PC is built into the wall (no USB keyboard) and the kiosk showed the login -> www/users.js `keyboard()`:
  QWERTZ on-screen keyboard under the login form on touch devices (opens by itself unless iPhone/iPad/Android/Mac UA, there a
  ⌨ button), inputmode none while open, keys keep the focus (pointerdown prevented), ⏎ = next field / submit. Playwright
  (sv/osk-ui.js). Workaround before: xdotool via SSH (`su - kiosk -c "DISPLAY=:0 xdotool type …"`).
- 0.67.3 field: kiosk runs on the owner's touch PC (Debian, static IP in the smart home VLAN), but Chromium covered only part of the
  screen (no window manager) -> smartview-kiosk passes --window-position=0,0 --window-size from `xrandr` (current mode);
  kiosk-setup.sh re-run takes the answers from /etc/smartview-kiosk.conf (HOSTS_NAME/IP now stored there too).
- 0.68.0: owner asked for a waste calendar from the Müll App (Klagenfurt + Ferlach both use Symvaro's Müll App, which offers an iCal
  subscription per address: app.muellapp.com/web-reminder?channel=calendar -> app.muellapp.com/ical/<id>?area_filter=…; host not
  reachable from the build environment, format = standard iCal) -> tile `waste` {sources [{label, url}] (webcal -> https),
  wasteDays, hide, notify, notifyTime, channels}. `www/wastelogic.js` (UMD: parse with folding/escapes/UTC/simple RRULE+EXDATE,
  `kindOf()` colours, `days()`, `dayText()`), main `refreshWaste()` (fetch per tile on link change or every `wasteEvery` 6 h,
  keeps old dates on errors, waste.json), `checkWaste(now)` (once per day between notifyTime and +2 h: "Morgen: … (Klagenfurt) ·
  … (Ferlach)"), server init `waste` + {type:'waste'}, ws `wasteRefresh` (control). app.js `wasteHtml()` (tile span 2, AUTO_H),
  sheet 60 days + reload button; icon `trash`. Unit + adapter tests, Playwright (sv/waste-ui.js). Not yet with the real Müll App.
- 0.68.1: owner asked to put the setup guide into the tile settings -> `wasteSourcesField()` starts with a `<details class="guide">`
  (open while no link is set): steps with a link to the Müll App calendar page, other iCal sources, two houses, reload/⚠.
- 0.68.2 field (touch PC photo): header values overlapped "SmartView" and the last value was cut. #top is a grid item spanning
  the 1fr track, its min-content (nowrap values) widened the grid past the screen -> `#top { min-width: 0 }`, #title flex none,
  #hvals flex 0 1 auto + min-width 0; app.js `fitHeader()` (after renderHeader + on resize) hides values from the end until
  nothing is cut and the title is clear. Playwright (sv/header-ui.js: 1024/1280/1920).
- Field (0.48.4/0.48.5 dishwasher): real cause found later - the owner's firewall blocked api.home-connect.com for the ioBroker
  host (implicit deny), so the Home Connect adapter never got data. Allowed -> works (same for vw-connect's EU Data Act portal).
- 0.68.3: owner could hardly see the call photos on the touch PC -> www/intercom.js `showPhoto(photos, i)`: tap a call list photo ->
  full screen `.photoview` (z 900, object-fit contain, caption result · time · caller, ‹ › / swipe > 60 px / arrow keys, tap or ✕ /
  Esc closes; img draggable false - a native image drag swallowed the mouse swipe). `showCalls` exported for tests. Playwright
  (sv/callphoto-ui.js, history API mocked).
- 0.69.0: owner: no PIN needed for arming (leaving the house), only for disarming / switching detectors off, as an option ->
  alarm option `pinArmFree` (only with control): layout `pinFreeValues(t)` (command -> valueArm/valueHome unless = valueOff,
  detectors' deact -> false), pin.js `pinFree()` (value free only if EVERY PIN tile writing the id allows it); server
  `_access().free`, `_pinOk` lets `set` with such a value pass (logged), `_scene` skips them; init `pinFree` -> client
  `withPin(id, fn, value)`. Ack keeps the PIN. Adapter test.
- 0.69.1 field (Debian kiosk, first real calls): display did not wake on the first ring, no audio either way, answering slow
  (owner tapped twice). Fixes: intercom.js `answering` guard (button "Verbinde …", disabled; a second answer() made a second
  RTCPeerConnection + answer); main `ringIds()` = layout ring.state AND `<livecam>.intercom.ringing`, both subscribed, /api/ring
  true if any (a SIP call only set livecam's state when ring.state pointed elsewhere); kiosk Chromium
  `--disable-features=Translate,WebRtcHideLocalIpsWithMdns` (one flag - Chromium keeps only the last; mDNS .local host
  candidates cannot be resolved by livecam across VLANs). Audio cause not proven yet (asked for wpctl status / mic).
- 0.70.0: owner asked for volume sliders on the display -> call overlay `.callvol` (only while this device has the call):
  🔊 / 🎤 0-300 % in localStorage `sv.call.vol` / `sv.call.mic`; Web Audio: mic -> GainNode -> MediaStreamDestination
  track for the peer connection, remote stream -> GainNode -> destination with the <audio> element muted (Chromium only
  feeds a remote WebRTC stream to Web Audio while an element plays it); without Web Audio audio.volume (max 100 %).
  Playwright e2e with real livecam + fake 2N (sv/vol-e2e.js): double tap = one 200 OK, mic 0 % = silent RTP, 300 % louder.
- 0.70.1 field (touch PC, Realtek-like "Internes Audio"): mic works but hissed - Mic Boost 3 (+30 dB) + Capture 100 % (+30 dB);
  "Mic" playback is off (no loopback). Kiosk conf `SPK_VOL` (1.0), `MIC_VOL` (0.8), `MIC_BOOST` (1, empty = untouched), set at
  every X start after wpctl (PipeWire may move the boost with the volume); package rtkit. Debian has no sudo: `su -`,
  `runuser -u kiosk -- env XDG_RUNTIME_DIR=/run/user/<uid> wpctl …`.
- 0.70.2 field: touch PC was black twice until the power button was pressed (Sat 11:58, Mon 13:43; journal just stops, no
  shutdown, no OOM, 29 °C). Celeron N2930 = Bay Trail (known random freezes; intel_idle.max_cstate=1 is the usual cure, offered
  to the owner, not set by the script). Script: systemd `RuntimeWatchdogSec=60` (iTCO_wdt) so a freeze restarts by itself;
  /etc/cron.d/smartview-kiosk-reboot chmod 644 (was 664 -> cron "INSECURE MODE", the weekly reboot never ran).
- 0.71.0: owner could reach the volume sliders only while it rang and asked to call the door station from inside ->
  livecam 0.4.0 `dial` (outgoing SIP, see its CLAUDE.md); intercom.js `startAudio(deliver, outgoing)` shared by
  `answer()` and `dial(station)` (ws {type:'dial', sdp, station}), menu items "📞 <name> anrufen" from livecam's
  `state.stations`, overlay text "Rufe … an" (state `calling`), an error while idle frees the mic (cleanup).
  Playwright e2e with real livecam + fake answering station (sv/dial-e2e.js). Real 2N must auto-answer: not tried yet.
- 0.71.1 field: waste tile showed "Viktring: fetch failed" (Node fetch hides the reason in err.cause) -> static
  `SmartView.netError(err, url)` names host + DNS / refused / unreachable / reset / certificate; used in `fetchCalendar()`.
- Field (0.71.x), confirmed: waste tile works with the real Müll App iCal link (app.muellapp.com/ical/<id>?area_filter=…&reminder)
  once the owner's firewall allowed app.muellapp.com for the ioBroker host (owner had allowed it for the touch PC).
- 0.72.0: owner wanted a tap on a push to open a list of the sent messages (removed after some time) and "offline" outside
  the WLAN -> `lib/pushlog.js` `PushLog` (pushlog.json, newest first, max 300, pruned by layout `pushKeep` 1-90 days,
  default 7); main `recordMessage()` in fireRule / notify / sendMessage (every way: app, Telegram, WhatsApp; ways stored),
  `pushPayload(entry, tag)` = {title, body, url `./?log=<id>#<page>`, tag, id, ts, keep}; server GET `/api/pushlog`
  (r.pages filter: entries of hidden pages dropped, no page = everybody), broadcast {type:'pushlog'}. `www/meldungen.js`
  (`Meldungen`: sheet grouped by day, highlight + scroll for ?log=<id> (param removed with replaceState), page button,
  unseen count per device localStorage `sv.logSeen` as badge `#menuBtn[data-count]`, menu item). `www/sw.js`: push also
  stored in Cache Storage `sv-meldungen` (keep, max 200); fetch handler only for navigations: network, after 10 s or on
  error an inline offline page with the device's received messages. Editor field "Meldungen aufbewahren (Tage)".
  Adapter test + Playwright (sv/log-ui.js: badge, ?log highlight, offline page via context.setOffline). Not yet on the iPhone.
- 0.72.1 field: owner's iPhone showed the list; the page button ("Start" = page name) was unclear -> `.logpage` "zur Seite" + name ›.
- 0.72.2 field: owner: no audio either way on iPhone and touch PC, kiosk display did not wake. Client made safer: AudioContext
  created inside the tap (before getUserMedia); plain mic track / unmuted <audio> by default, `micBoost()` (replaceTrack via a
  GainNode) only when 🎤 != 100 %, `speakerBoost()` only when 🔊 > 100 %, both only with a running context (`liveCtx()`).
  e2e (sv/call-e2e.js: real livecam Intercom + CamServer, fake answering station, SmartView proxy) passes with default
  levels, 200/150 %, and autoplay requiring a gesture. livecam 0.4.1 logs candidates + packet counts to find the real cause.
- Field, confirmed: talking with the real 2N works from the iPhone (after livecam 0.4.2 port range + firewall rules between
  the Security and Smarthome VLANs) and from the Debian kiosk touch PC (after re-running kiosk-setup.sh - the mDNS flag
  of 0.69.1 was missing).
- 0.73.0: owner asked to see livecam's AI detection on the live pictures and in the Meldungen list -> camera options `detect`
  (cleanTile sets `detectBoxes` = `<camera>.detect.boxes`, AFTER the options loop) and `detectLog` ''|list|push (+ `channels`).
  app.js `drawDetect()` overlay `.detov` (object-fit cover/contain mapped, boxes per group + `.detbadge`) on tiles, list rows and
  the full view (`openCam(..., t)`). main `detTiles` (subscribed boxes ids), `checkDetect()` (group new in the boxes, 60 s per
  tile+group, `detCooldown`), `detectMessage()` (waits `detPhotoWait` 3 s for a fresh `detect.photoUrl`, else camera jpg),
  `recordMessage(..., image)`; PushLog stores `pushlog/<id>.jpg` (pruned with the entry), GET `/api/pushlog/<id>.jpg` (page
  filter); push: app + `telegramPhoto()` + WhatsApp text. meldungen.js `.logimg` thumbnail, tap -> `.photoview`. Adapter test
  + Playwright (sv/det-ui.js). Not yet with the owner's cameras.
- 0.74.0: owner asked to report detections only while the alarm is armed -> camera options `detectWhen` ''|armed|set (set = also
  part set) + `detectAlarm` (alarm tile id, editor kind alarmtile; only alarm tile = default); main `detectArmed()` ->
  `SceneLogic.alarmArmed(a, st, how)` (any area of the tile). Boxes on the picture stay always. Adapter test.
- 0.74.1: livecam 0.9.0 writes the VMS's boxes into `cameras.<id>.detect.boxes` (with `st: 1` = standing still / parked):
  `drawDetect()` draws them grey dashed (`.detbox.still`) and leaves them out of the count; `checkDetect()` ignores them.
- 0.74.2: owner (after the kiosk fix): now a tap on the dark monitor switches the tile below -> screen.js option per device
  `sv.screenLock` 'no' ("Bildschirm wach halten: nein", menu item; also `?wakelock=0` in the URL stores it): `holdLock(on,
  ringing)` only holds a lock while it rings; overlay + first-tap swallow unchanged. Kiosk: SmartView overlay 1 min +
  SCREEN_OFF_MIN 2 (ANLEITUNG.md). Playwright (sv/lock-ui.js: no lock while awake, lock on ring, tap writes nothing).
- Kiosk field (Nov 2026): touch PC still goes "off" at night (needs the power button) although
  `intel_idle.max_cstate=1` is active (checked in /proc/cmdline). Journal just stops (18.11. after 08:17 and 23:05:55, no
  shutdown). Hardware watchdog iTCO_wdt runs (systemd 1 min) and DID reboot after a sysrq crash test - so either a full
  SoC hang (Bay Trail Linux freeze, watchdog in the same chip) or power loss / thermal cut. Owner doubts heat (Windows ran
  heavier and was rarely off). Waiting: owner added /etc/cron.d/temp-log (logger -t temp, thermal zones every minute) ->
  after the next outage `journalctl -b -1 -t temp -n 15` (time of the stop + temperature). Power LED is not visible (PC inside
  the wall) -> tell apart by the power button (short press starts = was off, long press needed = hung) / switch port link.
  Result 19.11.: off again, last temp-log 15:40 (zone values 79-80 / 70-71 / 70-71 °C, steady, no rise before the stop) ->
  high for idle (in the wall, max_cstate=1 adds heat) but no visible run-up; asked for zone types + trip points, top, and
  short vs long press. Answer: zones acpitz / soc_dts0 / soc_dts1, critical trip 100 °C on all (kernel would shut down
  orderly with a log line) -> heat ruled out as the cause. top: chromium ~1 core, load 0.35, RAM ok. Remaining: full SoC hang
  (watchdog in the same chip) or power loss -> recommended the Shelly + ping + BIOS route. Owner: a SHORT press starts it ->
  it was really off = power loss / supply dip (livecam notes: the touch monitor drew too much power for its supply and switched
  off). Advised BIOS "Restore on AC Power Loss = Power On" first + check / replace the power supply (asked for its label).
  Owner: Windows 11 was rarely off -> differences: kiosk SCREEN_OFF_MIN default 0 (monitor backlight on 24/7, Windows turned
  it off) and max_cstate=1 -> advised SCREEN_OFF_MIN=10 + remove max_cstate=1 again. Supply label: 12 V 5 A (60 W) - enough on
  paper for the panel PC, so an aged / cheap supply or a loose plug is suspected; suggested a quality 12 V supply with
  reserve (e.g. Mean Well GST90A12, same barrel plug - measure it). Owner's conf already has SCREEN_OFF_MIN='2' (real DPMS off),
  so the backlight is not the difference -> next: BIOS power-on after AC loss, measure the 12 V at the plug, replace the supply.
  SOLVED (22.11., owner): after switching SmartView's own "Bildschirm aus" (black overlay of www/screen.js) to "nie" and leaving
  only the kiosk DPMS (SCREEN_OFF_MIN), the touch PC never went off again. Most likely the overlay's screen wake lock kept
  Chromium from letting X blank the monitor -> backlight on 24/7 -> the 12 V 5 A supply gave up. ANLEITUNG.md now says to set
  "Bildschirm aus" to "nie" on the kiosk. (If touching screen.js: a wake lock blocks DPMS on X kiosks.)
  Offered next: BIOS "Restore on AC Power Loss = Power On" + Shelly plug + ping adapter + logik rule (off/on after 5 min
  unreachable); long term an N100 mini PC.
- 0.75.0: owner pasted the VMS chat's guide "Fernzugang ohne VPN" + its relay server `alvms-relay.py` (now in tools/remote, the
  owner's own VMS code) -> instance option `remoteMode` ''|funnel|relay. Requests on internal ports on 127.0.0.1 count as outside
  (`SmartServer._remoteKind()` by req.socket.localPort; proxyIps still works): funnel = HTTP `remoteHttpPort` (8111), visitor =
  LAST X-Forwarded-For; relay = HTTPS `remoteTlsPort` (8112, cert from `relayCertCollection` or the main one, else own + warn),
  visitor from `RelayClient.visitor(localPort)`. `lib/funnel.js` (tailscale status/funnel status --json, `funnel --bg --https=p
  http://127.0.0.1:port`, approval link login.tailscale.com caught within `funnelWaitMs`, operator hint, off only our port, never
  reset; remote.json remembers it to switch off when the mode changes), check every 5 min. `lib/relay.js` (ALVMS1 HMAC line, OK/ERR,
  P->p, G<ip>\n + raw TLS piped to the local TLS port, pool 8 refilled at once, backoff 2…30 s, key 24 bytes base64url in
  remote.json - never in the instance config). States info.remote / info.remoteUrl; appLink uses the remote URL when externalUrl is
  empty. users.js recovery codes (10, abcde-fghij without 0o1li, sha256 only, once each, kept on save, dropped with totp); 2fa API
  and /api/remote* refused from outside; me.recoveryLeft/me.remote. www/users.js: menu "Fernzugang" (admin, home: state, approval
  link, URL + QR, add line, new key, users without 2FA), codes shown once (copy/print), login "Handy verloren?" switches the code
  field to text. Tests: test/remote.test.js runs the real alvms-relay.py (40 parallel requests, unknown SNI dropped) and a fake
  tailscale CLI; Playwright sv/remote-ui.js. TURN for intercom audio from outside not built (werift 0.24.4 TURN client unchecked).
  Not yet with the owner's Tailscale / IONOS server.
- 0.75.1: owner asked to try intercom sound from outside -> livecam 0.10.0 TURN (see its CLAUDE.md); www/intercom.js passes
  `state.ice` (only sent by livecam while its TURN server answers) to RTCPeerConnection. FERNZUGANG.md: TURN section.
  e2e with a real coturn in the scratchpad (sv/turn-e2e.js). Not yet on the owner's server / phone.
- 0.76.0: owner wanted Christmas lights (dusk on, off at a time, morning on at a time, off at dawn, manual too) with the weather
  station's brightness, in the tiles' time switches (logik would also work: threshold + NOT + delay + weekly timer + AND) ->
  layout `twilight` {state, dark 20, bright 50 lx, delay 5 min} (settings dialog, in stateIds read -> subscribed); lib/timers.js
  entries `at` 'dark'|'bright' (events when the hysteresis state flips after `delay`; once per day per entry; first reading at
  start sets the state without switching; sensor missing / no number / older than 2 h -> behave like sunset / sunrise via
  timeOn), `onlyDark` on time/sun entries (skipped while bright; without sensor the sun decides), timer `season` {from, to}
  'DD.MM' (over new year; tick + next() honour it). `twilightNow()` -> GET /api/timers `twilight` {dark, lux, source, set} shown in
  the editor. Unit test (cloud shorter than the delay, 06:00 only dark, lux between thresholds keeps the state, season) +
  Playwright (sv/xmas-ui.js). Not yet with the owner's weather station.
- 0.76.1: owner's weather station has an on/off dusk value -> `luxNow()` maps boolean / true|false|on|off|ein|aus to -1 (dark) /
  1e9 (bright) so thresholds + delay still apply, `twilight.invert` (true = bright), no staleness check for such values (written
  only on change); twilightNow source 'flag'. Unit test.
- 0.77.0: owner asked to pick appliances like the robot, "eigentlich alle Marken" -> main `applianceDevices()` (in /api/energy
  `appliances`): Home Connect (`homeconnect.*.status.BSH_Common_Status_OperationState`, name = device object, remain
  RemainingProgramTime), Samsung SmartThings (`(washer|dryer|dishwasher)OperatingState.machineState(.value)`, runAt run;pause,
  doneAt stop, remain completionTime = ISO end time -> AppLogic.remaining() handles date texts), plugs (shelly Relay/Switch/PM1
  Power|APower, tasmota/sonoff ENERGY_Power), then any adapter via objectList(): id/name/parent folder names match appliance
  words + (status-like last segment or name, not door/connect/error…) or (W/value.power and power-ish name, not energy/total);
  generic runAt 'run;betrieb;läuft;wash;rinse;spin;dry;pause;delay', doneAt 'finish;end;done;fertig;complete'; label = device-level
  folder name; max 300. Editor devicesField(): select "Gerät auswählen" (optgroups per source) fills the row. AEG / Electrolux /
  Miele / LG adapters were NOT checked against real installs - only the generic word scan. Adapter test + Playwright
  (sv/app-pick-ui.js).
- 0.78.0: owner asked to control WiiM playlists -> sonos-radio 0.4.0 (rooms.<id>.preset number with preset names, .control
  next|prev|pause|resume). Radio tile states `preset` (w), `control` (w); main fillDetectors() fills them for the tile and its
  rooms only when those objects exist (Sonos rooms have none - no missing ⚠) and drops them when gone; app.js RADIO_KEYS +
  `radioPresets()` (buttons from the preset state's states without 0, primary = playing preset; ⏮ pause/resume ⏭),
  actions rpreset / rctl. Playwright (sv/wiim-ui.js). Not yet with the owner's WiiM.
- 0.78.2: owner: an "off" entry should be able to say "nur wenn es hell ist" -> timer entries `onlyBright` (exclusive with onlyDark),
  editor select immer / nur wenn dunkel / nur wenn hell instead of the checkbox. Unit test + Playwright (sv/xmas-ui.js).
  0.78.3: owner found the select confusing -> two ticks, ticking one disables (greys out, `.check.cond.dis`) the other.
- 0.78.1: sonos-radio 0.5.0 gives Sonos rooms presets too (favorites + Sonos playlists) -> heading "Favoriten & Playlists".
- 0.79.0: owner asked for the two open ideas. (1) Alarm areas mirrored by ioBroker.bruecke: layout `alarmArea()` (also
  `bruecke.N.<site>.<nox_alarmzentrale|spc-edp>.N.areas.M`; inst keeps the mirror prefix) used by `fillAlarm()` and main
  `detectorsOf()`; editor `areaSelect()` lists them as "<site name> · <area name>". (2) Charts: `lib/history.js` (pickInstance:
  tile `history` > system.config defaultHistory > first of history/sql/influxdb; points(), chartSeries() for chart/value/multi),
  main `history(t, hours, end)` (sendTo getHistory: numbers average count 300, booleans none + the value before the start, live
  value appended at "now"; `recorded` from common.custom[inst].enabled), `enableRecording()` on save for chart tiles with `record`
  (extendForeignObject custom {enabled: true}, logged), GET `/api/history?page&tile&hours&end` (only chart/value/multi tiles of
  the user's resolved view), `/api/history/instances` (admin). Tile `chart` {rows (like multi, max 8), hours (RANGES), history,
  record, yMin, yMax}, AUTO_H, span 2. `www/chartview.js` (one panel per unit - never two scales, booleans as strips, legend
  with newest value for 2+, crosshair + tooltip, ResizeObserver redraw; colours --c1..--c8 in app.css, dataviz reference
  palette light/dark). app.js `chartTile()` (reload every 5 min), `histPanel()` (6 h/24 h/7 d/30 d/1 y, ‹ ›; in value/multi
  sheets `.histslot`, kept over re-renders, hidden when not recorded), `chartSheet()`. Adapter + unit tests, Playwright
  (scratchpad sv/chart-ui.js, chart-phone.js, fake history.0). Not yet with the owner's history adapter.
- 0.80.0: owner asked for Roborock in the robot tile -> RobotLogic.template `roborock.N.Devices.<duid>` (ioBroker.roborock 0.8.0 by
  copystring, read from its npm package src: deviceStatus.state (state codes, English common.states -> ROBOROCK_TEXTS German),
  deviceStatus.battery, deviceStatus.error_code (0 = none), deviceInfo.online, commands.app_start (also resume) / app_pause /
  app_charge / app_stop, map.mapBase64 = data URL -> mapMode image; runAt 5;11;16;17;18;29). main `robotDevices()` lists
  `roborock.*.Devices.*.commands.app_start` (name from the device object). Room cleaning (floors.<map>.<segment> +
  app_segment_clean) not built. Unit + adapter test; not with a real Roborock.
- 0.81.0: owner wanted the Roborock rooms -> robot field `segStart` (w, roborock commands.app_segment_clean), option `segRooms`
  [{label, state, floor}] filled on save by main `roborockRooms(prefix)` (boolean states floors.<map>.<numeric id>, name = room
  name; floor = value of floors.<map>.name, else "Etage n"; only set when > 1 floor) - read+write in stateIds/tileWriteIds. The
  adapter cleans the rooms whose switch is true on the CURRENT floor (V1: map_status >> 2; B01: current_map_id; B01 with no
  room true = full clean) and never resets them -> app.js `robotRooms()` chips (selection `SV.robRooms` per tile, first time =
  the switches' values), `robclean` writes every changed switch (chosen true, others false), then segStart after 800 ms. Roborock
  template has no `resume` (app_start = same as start). Unit + adapter test, Playwright (sv/roborock-ui.js); not with a real Roborock.
- 0.82.0: owner asked for rooms with Dreame and iRobot. iRobot: roomba 1.3.0 has no room / region cleaning at all (checked
  _NODES.js + roomba.js) -> not possible, told the owner. Dreame 0.4.12 (TA2k, read from its npm main.js): switches
  `remote.custom-room-cleaning.map-<map id>.<slug>` (native.roomId, name = room name), `.active-map` (string map id, NEVER set by
  the adapter itself - start aborts without it, only checkboxes of the active map count), `.start` (button). Template dreame
  vacuum: segStart + new field `segMap` (w); main `dreameRooms()` (channel map-<id> name = floor, rooms carry `map`). app.js:
  picking a room of another floor clears the other floors' picks (also roborock); robclean writes segMap (if different) first,
  then the switches, start after 1 s. Adapter test + Playwright (sv/dreame-ui.js); not with the owner's Dreame.
- 0.82.1 field (Debian kiosk): ⏰ and other emoji missing, time inputs with AM/PM -> kiosk-setup.sh installs fonts-noto-color-emoji +
  locales (de_AT.UTF-8 generated), smartview-kiosk exports LANG/LANGUAGE/LC_TIME de_AT and passes `--lang=de-AT` (checked in headless
  Chromium: input type=time 02:30 PM with en-US, 14:30 with de-AT). Owner has to re-run the script (ANLEITUNG "Skript aktualisieren").
- 0.82.2 field: emoji fixed by 0.82.1 on the kiosk, but the time field still showed AM/PM (--lang/LANG did not take on the
  owner's Debian Chromium; cause not found) -> www/timers.js no longer uses input type=time: two selects (`.tpart`, 00-23 : 00-59,
  "Uhr"), independent of the browser language. Playwright with locale en-US (sv/time24-ui.js).
- 0.82.3 field (owner's video, iPad Lite): camera pictures went black for seconds - every state change rebuilt #main, the new <img>
  had to load its picture again (proxy sent no-store). lite.js render() puts the old camera <img> elements back (by data-cam),
  `loadCam()` preloads into `new Image()` and only then sets the visible src (failed load keeps the old picture); server `_camera`
  sends `private, max-age=60` for jpg requests with ?t= (unique address), else no-store. Playwright (sv/litecam2.js: slow fake
  camera 700 ms, 30 re-renders: before blank in 13/30 samples with the element-only fix, now 0/30; elements kept).
- 0.83.0: owner's colleague (WiiM via sonos-radio) did not know which data point to pick -> radio option `radioSrc`
  ('sonos-radio.N', editor kind `radioinst` = `radioField()`, list `/api/energy` `radios` = main `radioInstances()`; preselected
  only for NEW tiles - existing tiles without radioSrc keep their hand-picked rooms). main `fillRadioRooms(t)` in fillDetectors
  (before the WiiM preset block): channels `<inst>.rooms.*` with a `.station` state, sorted by name; first = tile's own fields
  (others cleared when the room changes, fillRadio refills) + roomLabel, rest = `rooms` (old entries' fields kept). Editor
  `radioManual()` moves the hand fields (station .. Weitere Räume help) into `.radiomanual`, hidden while an instance is chosen.
  Adapter test + Playwright (sv/radio-inst.js: new tile -> instance preselected, manual fields hidden, save -> 2 rooms).
- 0.84.0: WiiM album covers on the radio tile. `lib/wiimcover.js`: `getMetaInfo` -> metaData.albumArtURI (`coverOf`, hex and
  "un_known" handled), https first then http (`wiimJson`), `CoverImages` (download through redirects, jpeg/png/gif/webp by
  magic bytes only - no SVG, last 24 kept, one download for parallel asks), `WiimCovers` (asks 1.5 s + 5 s after station /
  playing / title / preset change and every 15 s while playing; stopped = ''; unreachable keeps the picture). Layout: radio
  state `cover` (r) for tile + rooms, `coverIds()`. main: `fillCovers()` (in fillDetectors and at start `addCovers()`),
  `wiimHostOf()` from `system.adapter.sonos-radio.N` native.wiim (room id = slug(name) or slug(name)_wiim like
  sonos-radio; no name -> getStatusEx DeviceName, null = unknown -> keep), data points `smartview.N.covers.sonos-radio_N_<room>`
  (role media.cover), `coverStates()` in resubscribe (drops unused, feeds WiimCovers). server `/api/cover?id=&v=` only for
  cover ids of radio tiles the user sees; v = `coverKey(url)` (same in app.js) -> cacheable, else no-store. app.js: cover as
  tile background (`.hascover`, `.rbg` + `.rshade` with z-index -1 in an isolated tile) and big in the sheet; `keepCover()`
  keeps the shown <img> over re-renders, failed pictures are dropped. Unit + adapter tests, Playwright with a fake WiiM.
  Not yet with a real WiiM.
- 0.85.0: owner (real WiiM: station logo cut off on a wide tile) -> cover blurred behind (`.rbg` filter blur + scale) and
  whole in front: small tile = `.rthumb` instead of the icon, big tile (size l or sh >= 2, class `radiobig`) = `.rnow`
  (`.rart` square via container units cqw/cqh, object-fit contain, drop-shadow) + `.rtxt`. Big tile buttons
  `radioTileCtl()`: rctl prev/next (with control), rstop / new `rstart`, rvol − value +. `rstart` -> `radioStart()`: last
  preset / list station of the room from `radioRemember()` (localStorage sv.radioLast, key = station data point), else
  playing=true (sonos-radio resume: last station or the first). `keepCover(root, olds, redraw)` keeps every shown cover
  <img> by class + src; a failing picture -> badCovers + redraw. Icons prev / next. Playwright (scratch demo2.js).
- 0.85.1: owner saved a Spotify playlist as WiiM preset, the button never came: `metaOf()` cached common.states for good.
  main `watchLists()` (in resubscribe) subscribes the objects of radio station + preset data points (`listIds`);
  `onObjectChange` refreshes their meta (`metaFrom()`) and pushes stateInfo to the app. sonos-radio itself reads WiiM
  presets only every 10 min (restart of its instance = at once). Adapter test (objectChange -> ws state with new states).
- 0.86.0: owner wanted "Paul" instead of the WiiM preset "Liked Songs" (WiiM app renaming is unreliable for Liked Songs) ->
  radio option `presetNames` ("Name=Anzeige; …", editor text field after "Weitere Räume", visible with an instance too).
  app.js `radioName(c, name)` (case-insensitive) for preset buttons, station buttons (data-v stays the real name) and
  `radioText()`. Per tile. Unit test + Playwright (scratch demo3.js: tile "Paul", button "Paul" sends preset 2).
- 0.87.0: owner wanted only the presets in the sheet -> radio option `hideStations` (check, editor after presetNames):
  sheet without the `radiost` station row; `radioStart()` without memory then sends the first preset (lowest number > 0)
  instead of playing=true. Not done in sonos-radio: with no enabled station it does not start at all. Unit test +
  Playwright (scratch demo4.js).
- 0.87.1: owner found that ioBroker backups (BackItUp runs `iobroker backup`) never contained SmartView's data folder
  (layout.json = tiles, users.json, push.json, certs.json, timers, …): js-controller copies an instance's folder only when
  `common.dataFolder` is set -> io-package `dataFolder` `smartview.%INSTANCE%` (relative to iobroker-data, %INSTANCE% replaced on
  create and on upgrade via Upload.extendCommon; restore copies the folder back). Checked in js-controller 7.2.5 source, test
  in units.test.js; not yet confirmed with a real BackItUp run. Before that a one-off copy was made on the owner's host
  (javascript script `script.js.SmartView_Sicherung` -> /opt/iobroker/smartview-sicherung/<date>/).
- 0.88.0: owner asked for a tile with an overview of various info (e.g. which windows are open) and the family calendar ->
  tile `overview` (no own data points; ov* ticks undefined = shown, editor ticks them for new tiles): `ovDate`, `ovWindows`
  (rows of windows + contact tiles, deduplicated by contact ids; default = windows tiles without own words + all contacts,
  or `winTiles`), `ovLights` (SceneLogic.isLight / isOn - now exported - like leave, or `lightTiles`), `ovAlarm` (every
  area), `ovApps` (run / done), `ovWaste` (today / tomorrow of all waste tiles), `rows` (values), `calSources` [{label, url,
  color}] (max 10, webcal -> https; users.layoutFor blanks the urls for non-admins), `calDays` (1-31, default 7), `hide`.
  `lib/calendar.js` = ical.js 2.2.1 (Mozilla, MPL-2.0, no deps; dependency since 0.88.0): RRULE/EXDATE/RDATE, RECURRENCE-ID
  exceptions (relateException), CANCELLED left out, VTIMEZONEs of the file registered only while parsing (Outlook Windows
  names), TZID without VTIMEZONE via Intl (`zonedMs`), floating = local. Output timed {t,l,u,s,e} / all-day {t,l,u,a,d,de
  (inclusive)}. main `refreshCalendars()` every `calEvery` 15 min (fetchCalendar up to 20 MB), range yesterday .. +45 days,
  same url once per run, one event in two calendars (same uid + start) = one entry with `c` [source indexes]; a failing
  calendar keeps its old dates (all failing: everything stays); calendar.json in the data dir; `calendarInfo()` drops
  ended ones. server init `calendar` + {type:'calendar'} per client filtered by `_calendarFor()` (overview tiles of the
  user's resolved view, key = _ref for links), ws `calRefresh` (control). `www/callogic.js` (UMD: `days()` - ongoing events
  under today, later days of multi-day ones not repeated, past ones of today only in the sheet; `timeParts()` time column +
  note after the title; German long date with "Jänner"). app.js `overviewHtml()` (tile: max 12 events + "weitere";
  sheet: window rows with "seit", 31 days, reload), `overviewIds()` in tileIds (redraw on the other tiles' states; not
  for missingIds), `refreshOverview()` on calendar / apps / waste messages and every 30 s. CSS: `.calbox` is a size
  container - below 470 px the day label stands above its events. Icon `calendar`. Unit tests (test/calendar.test.js,
  three time zones) + adapter test + Playwright (scratchpad sv/ov-demo.js: desktop, phone, sheet, editor, live change).
  In use with the owner's real calendars since 2.12.2026 (Google Calendar + iCloud, owner: "termine stimmen"); the
  ioBroker host must reach calendar.google.com and the pNN-caldav.icloud.com host of the link.
- 0.89.0: owner wants to set the position of his KNX venetian blinds (Raffstores) in % and the slat angle -> blind fields
  `slat` (w, slat position %, KNX DPT 5.001: 0 = open/horizontal, 100 = closed), `slatStatus` (r) and tick `slatInvert`
  (swaps it). app.js `slatOpen()` / `slatText()` / `slatWrite()` (blocked like the blind by wind/rain lock), second range
  `data-kind="slat"` with label `.slatlbl` in the blind sheet only when `slat` is set; tile text unchanged; tileIds adds
  slat + slatStatus for blinds. Not in entries, lite view, HomeKit or wind/rain protection. Owner's openknx has per blind
  only `Rollo_X_fahren` / `_stop` (1 bit) + `Rollo_STAT.STAT_X_Behang` / `_Lamelle` (%); absolute positions only for the
  groups `Zentral_Funktionen.Position_Rollo_SÜD|OST|WEST` (+ `_Lamelle`) - per blind % needs new group addresses in ETS.
- 0.90.0: owner wants sunrise / sunset in the header (next to outside temperatures and wind) -> main `updateSun()`
  creates channel `sun` with string states `sunrise`, `sunset` ("HH:MM", local time, rounded to the minute, `hhmm()`)
  and `today` ("↑HH:MM ↓HH:MM") from lib/sun.js + the location of system.config (same as the time switches); runs at
  start and 30 s after every local midnight (`sunTimer`, cleared on unload); without a location the states are '' (one
  info log). Header items are plain data points, so `smartview.0.sun.today` goes in like any other value. Header values
  stay hidden on phones (< 700 px, as in the original). Tests: adapter.test.js (Vienna location / no location).
- 0.90.1: owner asked for some space between the header values and the date -> `#hvals:not(:empty) { margin-right: 16px }`.
- 0.91.0: owner asked for "sowas wie PV-Forecast" and a proper weather display at the very bottom of the start page over
  the whole width -> tile `weather` {temp, wind, pvToday (kWh/Wh), pvPower (kW/W) (r); options lat, lon (empty = system.config),
  planes [{label, kwp, tilt, azimuth (south 0, east -90, west 90)}] max 6, pvFactor (% , default 85), pvMax (kW AC), pvLearn,
  wxDays 3-7}. Data from Open-Meteo (no key, CC BY 4.0, attribution in the sheet): `www/weatherlogic.js` (UMD) `urls()` = one
  request with current/hourly/daily + global_tilted_irradiance of plane 1 (tilt/azimuth take ONE value per request - checked,
  "Expected Float"), one more per plane; timezone=auto + timeformat=unixtime (daily time = local midnight). `normalize()`:
  hourly GTI is the mean of the PRECEDING hour -> energy of (t-1h, t] goes to the day that hour starts in; `pvKw()` = kWp x
  GTI/1000 x (1 - 0.0037 (Tcell - 25)), Tcell = air + 0.03 x GTI; x factor, clipped at pvMax; days carry pv (with the learned
  multiplier), pvRaw (without) and pvp per plane; hours kept 72 h. `learnFactor()` = median real/raw of the last 14 days with
  the same plant settings (pvSig), fc >= 1 kWh, ratio 0.25-2, >= 3 days, 0.5-1.5. main `refreshWeather()` (every
  `weatherEvery` 30 min or on settings change, same URL once, keeps the last forecast on errors, `weatherBase` for tests),
  weather.json (also hist {day: {fc raw, act, sig}} 40 days), `checkWeather()` every 30 s: act = highest pvToday value of the
  day, only values whose lc is today (yesterday's counter may stand after midnight); states `forecast.pvToday/pvRest/
  pvTomorrow/pvNow/today/tomorrow` from the first weather tile with data (written on change). Server init `weather` +
  {type:'weather'} broadcast, ws `weatherRefresh` (control). app.js: `weatherHtml()` (now | days with PV kWh | PV today, tall =
  next 24 h; own temp/wind win, m/s -> km/h), container queries (PV box hidden < 860 px, compact < 520 px), `wxFade()` mask
  when the days scroll sideways, freeSpan default = all columns (1 row, size l 2), `weatherSheet()` (wide sheet 760 px:
  details, ChartView 48 h with own colours - chartview.js now honours `s.color` and `opts.noLast` -, 7-day table, PV per
  plane, learning, forecast vs. real after sunset), `refreshWx()` every 60 s. Editor `pvPlanesField()` (guide, direction
  select + exact value). Unit tests test/weather.test.js (+ test/fake-openmeteo.js), adapter test with a fake Open-Meteo,
  Playwright (scratchpad wx/ui.js, tile.js, sheetfull.js, editor.js). Real API answer format checked from the owner's
  browser (2.12.2026). Installed at the owner's 2.12.2026 22:41 (planes 2 x 5.475 kWp, 20°, azimuth -63 / +28 from compass
  117° / 208°, pvMax 12, pvLearn; api.open-meteo.com reachable from the host).
- 0.91.1 field: first day 2.12.2026 forecast 21.9 kWh, real 6.9 kWh - fog all day, modules free (owner). All 12 Open-Meteo models
  checked from the owner's browser (best_match/icon_seamless/icon_d2 20.6, icon_eu 13.2, ecmwf_ifs025 20.8, gfs 27.1, meteoswiss
  ch1/ch2 ~21, knmi/dmi harmonie 26-27, geosphere_seamless 23.1, chmi_aladin 24.7 kWh; meteofrance_arome_france_hd no data
  there) - none saw the fog, so no model switch. `learnFactor()` now takes the upper quartile instead of the median (missed
  fog / clouds only lower the yield); `pvDone()` + `restFactor(act, done)` (real / forecast so far, from 1 kWh, 0.1-1.5)
  scale the rest of today in the tile ("noch"), the sheet (label "angepasst: bisher x %") and forecast.pvRest (main passes
  today's pvToday reading, lc today). Unit tests.
- 0.92.0: owner (3.12.2026, again at the fog boundary, forecast too high) asked for a paid / more exact source -> Forecast.Solar
  (paid 16-200 EUR/year) is NWP-based too, so not recommended; Solcast hobbyist (free: 2 rooftop sites within 1 km, 10 requests per
  UTC day for new accounts, 30-min, satellite cloud tracking + NWP) added as second PV source. API (read from BJReplay/ha-solcast-solar,
  the hobbyist docs have no response example): GET /rooftop_sites?format=json -> {sites: [{resource_id, name, capacity, capacity_dc,
  azimuth (0 = north, east < 0), tilt}]} (does not count per that integration's FAQ), GET /rooftop_sites/<id>/forecasts?format=json&
  hours=168 -> {forecasts: [{period_end ISO UTC, period PT30M, pv_estimate kW (mean of the period), pv_estimate10/90}]}, key as
  `Authorization: Bearer`; 429 + response_status.error_code TooManyRequests = daily limit. Tile options solcastKey (blanked by
  users.layoutFor for non-admins; weather.json only keeps a sha256 fingerprint), solcastSites (ids, empty = all of the account),
  solcastCalls (1-50, default 10), pvMain ''|openmeteo|solcast ('' = Solcast when a key is set). weatherlogic: `solcastMerge()`
  (series {period end ms: kWh}, newer wins, past periods kept -> today's morning without estimated_actuals, 72 h kept),
  `solcastTotal()`, `solcastSlots(rise, set, perDay)` (rise-1h .. set-1h), `withSolcast(data, energy, main)` (copy: hours.sc mean kW,
  days.sc only when the series covers the day from sunrise (else null), main solcast -> pv = sc, om = Open-Meteo, src 'sc'|'om', pvp
  dropped; without Open-Meteo planes Solcast is the PV source, data.om false). main: `refreshSolcast(force, now)` in the 30 s loop and
  after each layout save (after refreshWeather): sites once per day / settings, `solcastDue()` (budget = calls per UTC day; new
  settings or no data -> at once; else the latest passed slot after the last fetch), per site one request (counted), 429 limit ->
  blockedUntil next UTC day, busy / other errors -> retryAt +15 min (401/403 +1 h), last series kept; `wxView(tile, m)` = merged data
  for weatherInfo / checkWeather / forecast.* states; hist[day].sc = Solcast's day value once covered. weatherInfo `sc` {last, error,
  calls, limit, next, sites (name, kwp, azimuth, tilt)}. app.js: tile PV header "PV heute (Ist / Solcast)", sheet: source per day,
  "Vergleich heute / morgen", Solcast state + sites, second PV line in the chart (c6), comparison table Open-Meteo | Solcast |
  Tatsächlich (each with "Ist ±x %"); learning stays Open-Meteo only. Editor `solcastKeyField()` (guide: hobbyist sign-up,
  toolkit, azimuth from north: compass 117° -> -117, 208° -> 152), pvMain select, solcastSites, solcastCalls. Unit tests (merge,
  slots, withSolcast, layout + key hiding) + adapter test with a fake Solcast (Bearer, budget, slot, limit 429, main switch, wrong
  key, key not in weather.json) + Playwright (scratchpad wx/demo.js with fake Solcast). Not yet with the owner's Solcast account.
- 0.92.1: owner wanted the dryer's "läuft seit" in the overview like in the appliance tile (overview showed only "noch …",
  the Shelly dryer has no rest time) -> app.js `appDetail(e)` shared by `appliancesHtml()` and `overviewHtml()` (run: rest if
  known, else seit runSince; done: seit since). 0.88.0 field, confirmed: family calendars (Google + iCloud) show the right
  dates (owner, 2.12.2026). Playwright (scratchpad sv/ov-apps.js).
- 0.93.0: owner (6.12.2026) asked why the Roborock rooms showed as "Etage 0" + "Map 0" (one floor saved in the app) and for
  picking a room right on the map. Cause (adapter src 0.7.4 = 0.8.0, V1MapService): `currentMapIndex` starts at -1, a map that
  arrives before the map slot is known files the room switches under floors.-1, later again under floors.0 ("Map 0" = map.name
  empty -> `Map <flag>`); SmartView labelled the nameless -1 folder "Etage 0". Room names come from the segment names of the
  map data (room mapping + HomeData); a name set by hand in common.name of floors.<map>.<id> is kept by the adapter unless the
  robot sends one. `roborockRooms()` drops floor keys < 0 when a real map exists; option `segHide` (numbers / names, `;`) via
  `lib/robotmap.js` `hideRooms()` (also dreame), applied in fillRobotAreas. New mapMode `rooms` (roborock template default;
  existing tiles keep theirs): main `robotRoomMap(t)` reads `<prefix>.map.mapData` on request (~1 MB JSON, never subscribed),
  cached per state ts, `RobotMap.fromRoborock()` (pixel i: x = i % w, y = floor(i / w) from the bottom, drawn at row h-1-y like
  the adapter's picture; segments id << 21; mm / 50 - left / top; cells of 2 x 2 pixels, a wall wins; rows run-length
  [value, count]; label point = chamfer distance max; dock CHARGER_LOCATION, robot ROBOT_POSITION) -> `/api/robotmap?page=&tile=`
  (robot tile the user can see, like /api/history). app.js: `robotMap()` canvas + hint + "Kartenbild des Roboters zeigen"
  (`SV.robImg`), map before the room chips; `robotRoomMap()` (SV.robGeo per tile, reload after 30 s while the sheet re-renders),
  `drawRoomMap()` (cells on whole device pixels - overlaps showed as stripes with alpha -, colours --c* without the accent,
  picked = accent, hidden / unknown rooms grey, name pills moved apart, tap = name pill first, else the cell, on a wall the
  nearest room cell within 3), `robotToggleRoom()` shared with the chips. Unit + adapter tests; Playwright (scratchpad
  rmap/ui.js) with map data rebuilt from the owner's real map (9 rooms, 153 x 159 cells, 12 KB JSON): taps, chips, hidden room
  toast, clean writes, dark + light, PC + phone. Owner's room names (map number = app room): 1 Bad, 2 Elternbereich, 3 Küche,
  4 leftover (hidden), 5 Esszimmer, 6 Büro, 7 Wohnzimmer, 8 Kinderzimmer, 9 Flur - set in common.name of floors.0.<n> by Claude.
- 0.93.1: owner asked to rename the robot start button "Saugen" to "Reinigen" (his Roborock also mops; the button starts his
  Daily Cleaning program) -> vacuum start button / tile play title "Reinigen" (mower stays "Mähen"), editor label. Same time:
  "Esszimmer auf die gleiche Höhe wie Wohnzimmer" -> robotmap `alignLabels()`: neighbours sharing >= 50 % of the smaller height
  and <= 30 % of the smaller width get one row (biggest pairs first, the larger room moves first, only if it keeps >= 60 % of
  its best clearance and >= 3 cells there, a room is placed once). Owner's map: Wohnzimmer + Esszimmer on one line, the
  bottom row Elternbereich / Büro / Bad / Kinderzimmer too, Küche stays. Unit test + Playwright (rmap/ui.js).
- 0.94.0: owner wanted the suggested Roborock extras -> robot fields fan / water / mop / passes (w, roborock commands.set_custom_mode,
  set_water_box_custom_mode, set_mop_mode, set_clean_repeat_times) + *Status (r, deviceStatus.fan_power / water_box_mode / mop_mode /
  repeat), wearMain/Side/Filter (r, consumables.*_life %; the *_work_time states hold remaining hours and were stale on the owner's
  robot), dockDust/Clean/Dirty (r, dockingStationStatus.*: 2 OK, 1 needs care, 0 not supported -> row left out); all in the roborock
  template (fillRobot fills them on save). Options `noSettings` (no buttons, layout `readOnlyKey()` drops the writes) and `noMaint`.
  app.js `robotSettings()` (buttons from the command's common.states, English words -> German `ROB_WORDS`, highlight = status, after a
  tap `SV.robSet` shows the sent value up to 90 s until the robot reports it), `robotMaint()`, `robotWarnings()` (dock 1, wear < 10 %)
  -> lines at the top of the sheet, tile state 'warn' + warning instead of the status line while not working. Owner's real lists:
  fan 101-104, water 200-203, mop 300/301/303, passes 1/2. Unit test + Playwright (scratchpad rmap/preview.js). Not yet tapped on
  the real robot.
- 0.94.1: owner edited the map in the Roborock app ("der obere Bereich wurde angepasst"), SmartView still drew the old top part.
  He had used the app's map eraser: the pixels stay in the robot's map data, the erased areas come as `ERAZER_ZONE` (parser
  spelling) [type, x1, y1, ... x4, y4] in mm (roborock MapParser getEraserZone; type 0 seen). robotmap.js `eraserZones()` /
  `inZone()`: pixels whose centre lies in a zone are skipped in `put()` (counts and crop follow). Owner's map: 3 zones, 21480
  pixels gone, top crop row 36 -> 107 (map 305 x 318 -> 305 x 247 px, ratio now like the app). The adapter only fetches the
  map after a cleaning, idle -> dock, floor switch or instance start: app edits need `iob restart roborock.0` to show at once
  (done 6.12. 22:38; robot now also sends room names: floors.0.2 became "Elterbereich", the app's spelling). Unit test +
  Playwright (rmap/erase-preview.js with the owner's zones moved into the rebuilt map). The adapter's own picture
  (mapBase64) still shows the erased parts.
- 0.95.0: owner asked to choose Saugen / Wischen / Saugen & Wischen -> robot field `cleanMode` (w, roborock template
  `commands.set_clean_motor_mode`, string with JSON {fan_power, mop_mode, water_box_mode}; adapter 0.7.4 adds it for every V1
  robot and sends it as [{...}]); in ROBOT_SETTINGS (noSettings drops it). Mode from the status: fan_power 105 = mop only,
  water_box_mode 200 = vacuum only, else both (same codes in every cleanMotorModePresets of the adapter's profiles). app.js
  `robotMode()` (only when the data point exists), `robotModeValue()` (chosen mode + current / remembered levels + current mop
  route), `robotLast()` (last non-off fan / water per tile, localStorage sv.robLast), full-width `.robmode` row on top; with the
  mode row the "Aus" buttons are left out and rows that do not apply are hidden (vac: no water / route, mop: no suction).
  "Saugen, dann Wischen" NOT built: the adapter's default preset says mop_mode 306, but 306 is SmartPlan in a101/a147/a288 -
  encoding not certain. Unit test + Playwright (rmap/mode-preview.js, PC + phone). Not yet confirmed that the owner's robot
  takes set_clean_motor_mode (data point existence not checked live: Chrome was disconnected 7.12.).
- 0.96.0: owner (7.12. 23:55): on TV (WiiM on HDMI) the radio tile kept "ORF Hitradio OE3". Live: wiim.0 said mode
  "HDMI", status play, title "unknow"; sonos-radio kept station + preset 1 + playing true (it reports lastUri / lastPreset
  while status is play). `lib/wiimcover.js` `inputOf()` / `INPUTS` (getPlayerStatus `mode`: 40 Line-In, 41 Bluetooth,
  43 Optisch, 45 Koaxial, 47 Line-In 2, 49 TV, 51 PC (USB) - 49/45/47/51 from the ioBroker wiim adapter's MODE_MAP, 49
  matched the owner's WiiM Amp), `wiimNow()` = input or cover. `WiimCovers` writes `source` too (rooms get it only if the
  tile has `source`). Radio state `source` (r) = `smartview.N.sources.sonos-radio_N_<room>` (role media.input), filled with
  the cover in `fillCovers()` (also `addCovers()` at start), stale ones removed in `_coverStates()`. app.js `radioSource()`,
  `radioTitle()` (no title on an input except Bluetooth); `radioText()` shows the input; no preset / station highlight, no
  Stopp / pause row, big tile only ▶ (`radioStart`) + volume, TV icon; `radioRemember()` skips inputs. Streaming modes
  (AirPlay, Spotify / TIDAL Connect) left alone - a WiiM preset of a Spotify playlist plays as Spotify Connect too.
  Known: the Solcast adapter test fails right after midnight (also without this change).
- 0.97.0: owner asked to integrate the Bring! shopping list app -> tile `shopping` via the adapter `bring` (foxriver76, 1.9.1
  of 2025-01, read from its npm package: unofficial Bring! web API through bring-shopping 2.0.1, polls every 90 s and 1 s
  after each command; channel bring.N.<listUuid> with content / recentContent = JSON [{name, specification}] in Bring's own
  (Swiss German) names, translation = JSON {own name: list language name}, saveItem / saveItemTranslated ("name, spec"),
  moveToRecentContent (its Translated variant does NOT translate - adapter bug), removeItem, count, info.connection; values go
  UNENCODED into a form body -> app.js `bringVal()` escapes % & + =). Layout option `bringList` (editor kind `bringlist` =
  `bringListField()` with a setup guide, list from `/api/energy` `bringLists` = main `bringLists()`); cleanTile derives ALL
  states from it (forged fields dropped): content, recent, translation, count, connected (r), add = saveItemTranslated, done =
  moveToRecentContent, remove = removeItem, readd = saveItem (w, raw own names). Options `shopRecent` (undefined = shown),
  `shopMax` (tile chips, default 16). app.js: `shoppingHtml()` (chips, AUTO_H span 2), `shopSheet()` builds the form once
  (sh._shop) and only redraws `.shopdyn` on updates (input + focus kept), `shopPend()` hides ticked / shows added items up to
  15 s until Bring's next list, `shopSuggest()` (recent + translation values, starts-with first), `shopSpell()` (catalogue
  spelling, else capital first letter - the adapter translates exact names only). www/users.js `keyboard(form, {auto: false})`
  exported: opens on input focus on touch screens without own keyboard, none at all on phones/tablets; keys fire `input`
  events; comma on the letter layer. Unit + adapter tests, Playwright with a simulated bring adapter (scratchpad
  sv/shop-demo.js: PC, touch PC with keyboard, phone, disconnected). Not yet with the owner's Bring! account.
- 0.97.1 field: owner's bring adapter is 1.8.4 (stable repo; main.js identical to 1.9.1, bring-shopping 1.5.1 with
  request-promise sends the same unencoded form bodies), connected, list language with translations. On the owner's normal
  PC (Chrome reports touch points) a mouse click into the shopping field opened the on-screen keyboard -> users.js
  `keyboard(form, {auto: false})` opens only on a click whose pointerdown was touch / pen (also after ▾ while the field keeps
  the focus); the ⌨ button stays. Playwright (sv/shop-demo.js: touch PC tap, ▾ + re-tap, touch-capable PC with mouse).
- 0.98.0: owner asked to show in the overview tile only that there is shopping to do -> overview option `ovShop` (undefined =
  shown, like the other ov* ticks): app.js `ovShop()` = items of all shopping tiles (`shopList()`, so just ticked / added ones
  count at once; a list in two tiles counts once by bringList), line "Einkaufen: n Artikel – names" (class on, icon cart,
  2-line clamp) only when not empty; `overviewIds()` adds the shopping tiles' ids, `refreshShopping()` calls `refreshOverview()`.
  Unit test + Playwright (scratchpad sv/ov-shop.js: line, tick-off at once, empty -> gone, new item from elsewhere, ovShop off).
- 0.99.0: owner wanted to move the pages in the left sidebar (Start, Erdgeschoss, …) to any place; until then only ▲ ▼ in the page
  dialog (still there). app.js `renderNav()` puts the page buttons into `.navlist` (display: contents, new per render, so
  listeners do not pile up), in edit mode with `data-nav` + a small `.dragh` grip (hidden on phones: hold 350 ms, drag
  sideways) and keeps the bar's scroll position. edit.js `sortable(box, page, selector, line)`: `line` {bar, done} = one
  line, only the position along the bar counts (pointer may drift into the page), bar scrolls at its ends; `sortPages()`
  sorts SV.draft.pages, keeps the shown page when the address has no #page, toast names the new first page when that changed
  (first visible page = opens first). One order for all devices + Lite. Playwright (scratchpad sv/nav-ui.js: PC mouse, touch,
  phone, cancel / save, tiles still sort).
- 0.100.0: owner wanted his Samsung TV on the Entertainment page with tiles like on the TV (Netflix, Sky, Prime …) that start
  there. Owner's TV: Q80AA 65" (QE65Q80AATXXN, 2021, Tizen) in the SmartThings adapter (TA2k/ioBroker.smartthings 0.3.0: polls
  every `interval` s + 10 s after a command; a write with ack=false posts {capability, command, arguments: [val]} - booleans
  without arguments, so only one argument). Inputs from status.samsungvd.mediaInputSource.supportedInputSourcesMap.value.<id>
  (owner: dtv TV, HDMI2, HDMI3, HDMI4 "Sky" = Sky receiver - Sky is an input there, not an app). Tile `tv` {power, inputNow,
  channel, connected (r), on, off, app (custom.launchapp launchApp), input (samsungvd.mediaInputSource setInputSource, else
  mediaInputSource) (w); options tvDev (smartthings.N.<device>), tvApps [{label, app (ids, comma = fallbacks, the first is
  sent) | input, color, img (upload)}] max 24, tvInputs [{id, name}]}. main `tvDevices()` (devices with launchApp, /api/energy
  `tvs` with inputs), `fillTv()` in fillDetectors (only existing data points; cleanTile drops anything outside tvDev / its
  info.connection), `tvCommand()` via ws {type:'tv', key, action on|off|go, item} (server `_tv`: tile in the view, command +
  switch-on writable, PIN): power 'on' -> command at once, else switch-on, command after `tvWakeMs` 7 s and again after
  `tvAgainMs` 15 s. `www/tvlogic.js` (UMD: APPS = app ids from the rs.ltd "Samsung Custom Apps" table, power/status/active/
  entries/command). app.js tile (⏻ button; size l / sh >= 2 shows up to 12 buttons on the tile), row, marker, `tvSheet()`.
  Buttons show the name on a colour or an own uploaded picture (object-fit contain, the colour fills the rest) - no app logos
  are shipped or fetched (owner asked for the original pictures: he can upload his own per button). Editor `tvDevField()` (guide:
  SmartThings app, adapter, "Einschalten mit Mobilgerät"), `tvAppsField()` (rows label | Art App/Eingang | Nummer or input,
  colour, picture, ↑ ↓; quick buttons for TvLogic.APPS and the TV's inputs). Unit + adapter tests, Playwright (scratchpad
  tv/demo.js with a simulated TV). Not yet tried on the owner's TV: whether launchApp works there, what inputSource /
  tvChannelName report while an app runs (status may then still show the last input).
- 0.100.1: owner wanted a soundbar instead of the TV symbol on the radio tile (Wohnzimmer) while the WiiM plays the TV sound ->
  icons `soundbar` (box with grille on two feet) and `speaker` (in layout ICONS, choosable for any tile); radio tile on input TV
  shows `soundbar`. Playwright (scratchpad demo5.js).
- 0.101.0: owner (9.12.2026): PV forecast "funktioniert immer noch nicht". Data 5.-8.12. (forecast -> real): Open-Meteo raw
  12.2/12.9/20.7/8.2, Solcast 25.0/27.0/25.6/10.6, real 6.4/7.9/12.5/6.1 kWh - Solcast (5 fetches a day, satellite) was even
  further off. Archived Open-Meteo forecasts (historical-forecast-api, from the owner's browser) 2.-8.12.: on 2.12. clear all
  morning (real: fog, 6.9), on 4.12. low cloud / fog all day (real: clear, 23.5) - the fog boundary runs through the area,
  no source knows in the morning on which side the house will be. Owner chose: main source back to Open-Meteo (layout
  pvMain 'openmeteo', Solcast stays for comparison) + today following the real yield: `WeatherLogic.todayExpected(hours,
  from, now, end, act)` = {rest (scaled by restFactor), adj, exp = act + rest} (null until >= 1 kWh forecast so far), used by
  app.js `wxPv()` (exp null after sunset -> real / forecast again) and main `weatherStates()`. Tile: "PV heute (Ist /
  erwartet)", big = act / exp, bar against exp, day strip "Heute" = exp (title = forecast); sheet rows "Heute erwartet
  (bisher + angepasster Rest)" + "Prognose für heute (src)". New state `forecast.pvExpected` (exp, else the day forecast);
  pvToday stays the forecast. Learning untouched (factor 0.61 on 9.12. after 6 days; ratio filter 0.25-2 dropped the clear
  4.12. with 2.09). Unit test + Playwright (scratchpad wx/exp-demo.js, page clock fixed: fog 11:30 / 12:30, clear, early,
  evening). Range display on fog days (offered as option 3) not built: Open-Meteo gave code 45 on 5 of 7 days.
- 0.101.1: owner pressed "Reinigen" expecting the rooms picked on the map, but that button starts his Daily Cleaning program
  (start = 0_userdata trigger -> script -> programs.startProgram), which cleaned the Büro too -> robot option `startLabel`
  (text, max 40, editor "Beschriftung der Start-Taste") used by `robotStartLabel()` for the sheet button and the ▶ title (texts
  now escaped); owner's tile: "Daily Clean". Unit test.
- 0.102.0: owner wanted the app's "Saugen, dann Wischen" (Roborock). The robot reports it as status `seq_type` (1 = vacuum
  then mop; app set it, fan/water/mop unchanged), but ioBroker.roborock 0.8.0 (also main) only reads it: no command, no raw
  command route, and set_clean_motor_mode with seq_type was answered "ok" but ignored (tried 11.12.2026). Owner chose two
  cleanings one after the other -> `lib/robotseq.js` `RobotSequences` (main `robotSeqs()`, ws {type:'robseq', key, action
  start|cancel, rooms, vac, mop}, server `_robseq` (tile in the user's view, control + cleanMode/segStart/all room switches
  writable, PIN), broadcast {type:'robseq'} + init): step 1 = vac mode (water 200 forced), room switches, segStart; step 2
  only when the robot's NEW cleaning report (`lastStart` changed vs. before the start and not older than 2 min before it,
  20 s settle: the adapter writes startTime first and finish_reason a moment later, both only on change) has finish_reason
  52/54-57/61/62 -> waits >= 1 min and until the dock is done (state not 6/15/22/23/26, max 15 min) -> mop mode (fan 105
  forced), segStart; then the mode read at the start comes back once the robot is idle >= 1 min. Stop by hand (60 …) = no
  mopping; not started within 3 min / no report 10 min after stopping / 6 h = end. Cancel ends the order only (running
  cleaning goes on). New robot fields busy (deviceStatus.in_cleaning), lastStart / lastFinish (cleaningInfo.records.0.*) in
  the roborock template. app.js `robotSeqOk()` (not with noSettings), button next to "… Räume reinigen" (disabled while an
  order runs), `.robseq` box + "Ablauf abbrechen", tile line "Saugen, dann Wischen · 1/2". Orders are memory only (a
  SmartView restart ends them). Unit + adapter tests, Playwright (scratchpad rmap/seq-preview.js). Field, confirmed (owner,
  11.12.2026): vacuum 16:31-16:35, mop 16:38-16:41, mode restored 16:44.
- 0.102.1 field: the robot was on SmartPlan (chosen in the app: status fan 110 / mop 306 / water 209, none of them in the
  adapter's lists) -> the page took those as "current levels" and sent {110, 306, 200} for vacuum only. app.js `robotValid()`
  (value in the command's common.states; no list = any > 0), `robotSmart()` (a value outside the list, suction 105 / water 200
  = off are no SmartPlan) -> `robotMode()` 'smart' (no mode highlighted, hint `.robsmart`), `robotModeValue()` picks
  current, else last (robotLast now keeps only list values, also mop), else 102 / 202 / 300 (or the middle of the list).
  Seen once: after a cleaning with levels sent by SmartView the robot reported its app mode (SmartPlan) again by itself.
  Playwright (scratchpad rmap/smart-preview.js).
- 0.102.2: owner did not understand "Einstellungen für die nächste Reinigung" (meant: the cleaning he starts next from
  SmartView) -> heading "Wie soll gereinigt werden?", and with rooms the settings stand between the room chips and the clean
  buttons (app.js `robotBody()`, `robotRooms(t, middle)` closes `.robrooms` before the settings, buttons in `.robrooms.robgo`);
  robots without rooms keep the settings after map/zones. Playwright (scratchpad rmap/layout-preview.js before/after).
- 0.103.0: owner: "Saugen, dann Wischen" started at once, nothing to choose (the mode row does not matter for it and hides the
  water row when "Saugen" is on) -> app.js `robotSeqAsk(t, rooms)`: overlay `.seqov` / `.seqask` (like askPin) with
  "1. Saugen" Saugstärke and "2. Wischen" Wasser + Wischroute (choices from the commands' lists, off left out; preselected =
  `robotModeValue()` vac / mop), Abbrechen / Esc / outside = nothing sent; Starten stores the picks in robotLast and sends
  robseq with vac {fan, route, water 200} / mop {105, route, water}. Nothing goes to the robot while choosing.
  Playwright (scratchpad rmap/seqask-preview.js, PC + phone).
- 0.104.0: owner saw "Helios" (ReikanYsora/Helios, Home Assistant Lovelace card, GPL-3.0 - nothing copied, runs only in HA /
  lovelace) and wanted such a view with the sun path plus an own energy panel on the left with his Tesla -> tile `sky` {state =
  `<energie.N>.live` (forced like energy); options instance, wxTile (weather tile id, empty = first), carTile, skyStill}.
  `lib/sky.js` (sunPosition = simplified Astronomical Almanac, moonPhase, `skyInfo(now, lat, lon)` = {day, rise, set, top, path
  [[t, az, el]] every 10 min local midnight..midnight, moon}); main `updateSun()` sets `skyData` (start + after midnight), server
  init `sky` + {type:'sky'} broadcast (only the path, never the location). `www/skylogic.js` (UMD, own drawing): `svg(m)` m = {w (units,
  height H 520), ts (text scale = 520 / px height), now, sky, wx {code, cloud}, planes [{az compass, tilt}], pv 0..1, car {soc,
  charging, plugged}, anim, uid (gradient ids unique per picture)}; sky colours by elevation, path solid (passed) / dashed, ↑ ↓ times
  drawn last (above the roof where the house hides the point, kept inside the picture), sun degrees left out where they would cover a
  time, clouds / fog bands / rain / snow, moon phase + stars, house (hip roof, two PV faces glowing by pv x light per plane), own
  generic car + wallbox cable, SoC chip below or (low picture) beside the car; `key(m)` = rebuild only on visible change.
  Owner asked for his white Tesla Model Y with black 20" rims -> options carBody sedan|suv, carColor (#rrggbb), carRims
  silver|black (m.car body/color/rims): own generic crossover drawing, no brand design / logo (told the owner). His own house
  from drone photos (13.12.2026: L-shaped bungalow, low anthracite hip roof, white walls, covered terrace with a column in the
  corner, stainless chimney, ~15 full black modules per face): no picture of it in this public repo -> generic house type
  instead: options houseKind standard|bungalow, roofColor / wallColor (named lists ROOFS / WALLS, '' = by type), pvBlack,
  pvCount (modules per face, empty = kWp / 0.41), houseChimney (m.house). skylogic BUNGALOW = metre model (main 17 x 14 m,
  wing + terrace on the left, hip roof with the first plane's tilt) projected like the classic house; faces in face
  coordinates (umin/umax per run d) for tile lines and module rows (portrait 1.13 x 1.72 m, close to the middle hip);
  black modules glow as golden frames + a light sheen. Pitfall: mix() needs 6-digit colours ('#000' gives NaN = black).
  Owner (13.12.) asked why not his real Tesla and for "3D like Helios" (Helios = WebGL scene with a map, 3D buildings and
  LiDAR shadows). Told him: no faithful Model Y drawing (brand design) -> options carImg (his own photo, side view without
  background, uploaded to files/ via edit.js `imageField()`; skylogic draws <image class="carimg"> bottom-aligned in the
  car box, night = feComponentTransfer filter, carFlip mirrors) - nothing of the car comes from us. 3D step 1: sun shadows
  (`castShadow()` = convex hull of the body's points moved by the shadow vector, house metres per metre of height; direction
  away from the sun AS SEEN IN THE PICTURE (view looks south: right in the morning, towards the viewer at noon), length
  capped at 2.5 so winter shadows stay in the picture; none in fog / grey >= 0.85 / at night; car = shifted ellipse via
  `axis` ux/uy; classic house as a 10 x 9 x 5.5 m box). Real rotatable WebGL 3D: offered, not built (Celeron kiosk).
  Owner asked to put his harbour photo of the Tesla in: cut out in the scratchpad (rembg u2net + alpha / white balance),
  tesla_hafen.png handed to him to upload as carImg - NOT in the repo (shows his plate). Then (photos of driveway + garden)
  the bungalow plot: the wing is an open covered terrace / car port (columns at both front corners, grey back wall - hidden
  by the roof from this view, so the wallbox hangs on the outer column), the car stands at its left end (rear under the roof,
  mirrored, slanted along the house front, `carPlace` {cx, gy, s, mirror, skew, at = index in out, wb}), paved drive with a
  2.8 m concrete retaining wall (formwork lines) at Lx + 7. Then (owner: access road visible, wall not across it; back view:
  boulder wall there ~3 m, lower along the drive) the plot follows his drone photos: the house stands on the slope's
  terrace, right side + back one storey lower (zLow -3): lower floor (grey, glass doors) on the right facade from yW 0.6,
  tiled terrace in front of it; the garden in front on the upper level (`platg` = groundg as userSpaceOnUse, covers the
  lower ground it hides) with boulder walls (`boulders(alongX, c, a, b, zb, zt)`, seeded rows from the top): right face
  x = -1.6 3 m, front face y = -Wy - 4.5 from 3 m at the right corner down to 1.2 m at the access road (`zf(x)`), ending
  there. Owner then: lower floor has only the two big glass doors; next to the big sliding door on the garden side a
  floor-deep window at the corner. Access road (owner, last): starts at the foot of the wall's left end (zS -1.2), goes up
  in the picture and turns in a curve into the drive - cubic centre line `bez(t)` in metres (c0..c3), band 3.6 m wide
  (`edge(t, side)`), rising to 0, cross joints; drawn with the lower level, the garden (corner rounded, rIn 1.5) is painted
  over it with `platg`. The street running off along the front, its wall, the bank and the dark lower-ground shade were
  removed (owner: "das was du oben weiter gemacht hast kannst du weg machen"). Groups clipped below the horizon
  (`lowclip`); charge chip above the car (`chipAbove`, the sunrise label moves above it).
  Owner then: Tesla fully visible + margins all round for a nice overall picture + curve fitting the whole -> the car stands
  on the drive (drawn after the roof: `at` null), wallbox (owner) on the concrete wall behind the car. Owner then: car
  parallel to the wall -> car plane x = xD - 1.5 from yFront = yC - 0.6, 192 units = `carLen` 8.5 m (drawn larger than
  real), `carAt` = its rear, slant k = uy.y / uy.x (wall direction, front to the left); the wall goes on behind the drive
  to `yWb` so the `.wallbox` (box with side + top on the face x = xD, wbY = rear + 2.2) is seen just past the car's rear;
  cable from its bottom, small sag `carPlace.sag`; the charge chip keeps left of it (`chipMaxX`). The paved drive reaches
  the wall's back end and is no longer clipped at the horizon (the car stands on it there). Own photo: app.js `skyFoot()`
  measures the lowest visible point in the left / right third once per picture (canvas, then `refreshSky()`) -> m.car.foot
  {w, h, l, r}; skylogic levels the photo on both wheels (`carPlace.level`, `.carlevel` shear + shift in the car's own
  coordinates) and then slants it like the drawing; without foot / at the classic house the photo stays as it is. Garden deeper (yE = -Wy - 6), drive from yC = -Wy - 2.2; road 3.4 m with kerb lines and joints every metre of
  arc length, smooth rise (smoothstep). Framing: `unit(mm, x, y, z)`; scale mm = min(15 hs, room / span) so the ground from
  the front wall's foot up to the car / road end fits between HORIZON + 8 and the bottom margin (else the car stood on
  clipped ground above the horizon); `raw()` bbox of house, walls, road, concrete wall, car + chip -> centred (`xh`),
  margin 5 % of the width (left end kept when too wide), G0 = bottom margin. Test: margins at w 1500 and 882. The charge
  chip goes left of the car when it would cover a low sun (`sunAt`); carTop always includes the chip (labels move above).
  Pitfall: inside the bungalow branch `H` is the wall height - the picture height is `PH`.
  app.js `skyTile()` (panel + scene, one ResizeObserver), `skyPanel()` (energie s/today rows, weather tile expectation, car card
  button -> car sheet), `skySheet()` (big + energie day chart), `refreshSky()` every 60 s and on weather/sky messages, `skyShort()`.
  CSS: animations with steps() (repaints few per second on the kiosk Celeron), `.still` / prefers-reduced-motion, container query
  < 620 px = picture on top. Unit tests test/sky.test.js + adapter test, Playwright (scratchpad sky/real.js, preview.js). Not yet
  with the owner's energie / Tesla data.
- 0.104.1 field: owner saw no car in the sky tile - it needs a tile of type `car` (`carTile`); his "Tesla Akku" was a value
  tile. Claude added car tile p8/t2 "Model Y" (carSrc tesla-motors.0.<VIN>) on the Energie page, linked it and swapped his
  uploaded WhatsApp JPEG (with background) for the cut-out photo (files/tesla_hafen-mxm42oez.webp, 480 px, alpha). Found on
  the way: CarLogic.match picked tesla's `remote.charge_port_door_open` (a button, shortest id wins) as `plugged` ->
  `isCommand()` (folders remote / command(s) / control / action(s)) are never readings, main `fillCar()` drops such picks of
  older versions, app.js `carInfo()` takes plugged from the charging text (`pluggedByCharge()`: Disconnected -> false,
  Stopped / Charging / Complete -> true) when the plug data point gives nothing. Unit test test/car.test.js.
  Owner then: GPS position away, charge chip further left (below the sunrise time, not touching the sun path), car tile not
  shown twice -> car option `noGps` (cleanTile drops lat / lon, fillCar does not fill them again; editor "Standort nicht
  anzeigen"), tile `device` 'none' ("Anzeigen auf: nirgends", never on a page / in Lite, while editing pale `.offpage` with
  "ausgeblendet"; skyCar still finds it - layout().pages), skylogic `pathXY` (the drawn path points) + `hitsPath()`: the chip
  moves left in 4-unit steps until it is clear of the path (sunrise label then stands above it); the sun's elevation label is
  left out over the car (`onCar`). Tests: car.test.js, sky.test.js (chip vs path on his 866 x 469 page at 18:23 / 12:00 / 15:30).
  Owner then: mileage shown in miles -> his tesla-motors data points have no unit, odometer 64314.5 (= 103504 km), battery_range
  206.8 at 70 % (= 333 km; the tile said 207 km) - the Tesla API gives miles. `CarLogic.km(v, id, unit)`: unit mi/miles/Meilen
  or no unit + tesla-motors -> x 1.609344 (a data point saying km stays); app.js `carKm()` for range (carInfo -> tile, sky
  panel, wallbox line) and mileage (sheet).
- 0.105.0: owner asked for a car tile "als Widget" with his Tesla as background and some values / functions; he chose: Start
  page, only lock / unlock as functions, no PIN, the cut-out car on a gradient (not the harbour photo). Car tile option
  `carImg` (+ `carFlip`, same upload as the sky tile) turns the tile into a widget: app.js `carWidget()` (name, lock badge
  Verriegelt / Offen orange, `carStatus()` = Fährt | Lädt · kW · voll in … | Geparkt · voll geladen / angesteckt + schläft /
  offline + Klima an, `carStale()` "Stand vor …" after 30 min, the picture (img.rcov -> keepCover, no flicker), soc + range,
  bar with target, temperatures stacked, lock buttons); `.carw` is a size container (icons only < 400 px, 1 x 1 = name, car,
  charge). New car fields inside, outside, carState, climateOn, drive, toFull (r), lock, unlock (w, buttons written with true);
  CarLogic `commands()` finds lock / unlock only among command data points (tesla-motors remote.door_lock / door_unlock),
  `stateText()`, `driving()`, `isLocked()`; main `fillCar()` merges readings + commands. `carLockAct()`: unlock asks
  (confirm) unless `carNoAsk`; pending per lock id (`SV.carPend`, button + badge pulse until `locked` agrees, max 90 s, then a
  toast "keine Rückmeldung"). Sheet: picture on top, Zustand / Innen / Außen rows, lock buttons at the end. tesla-motors 3.2.2
  (read from npm): writing a remote.* state with ack=false wakes the car (if not online) and sends the command, signed (Vehicle
  Command Protocol) when Tesla reports command_signing "required" (owner's car: required; private key, public key and
  fleetkeyDomain are set in his instance) - needs the virtual key in the car; NOT confirmed that commands reach his car.
  Careful: auto_conditioning_start always switches the climate ON whatever the value (signed path) - the old `climate`
  toggle field must not point at it. The owner's Start page has "Tesla Verriegelung" (switch on 0_userdata.0.Tesla.Verriegelt,
  status vehicle_state.locked) - no script in javascript writes that data point (checked 13.12.2026). Unit tests (car.test.js),
  Playwright (scratchpad carw/demo.js + shot.js: PC, light, touch, phone, sheet, unlock confirm, pending). Not yet on his system.
- 0.105.0 field, confirmed (13.12.2026 19:24 / 19:25): installed on the owner's Start page (`start/t22`, 2 x 2, existing
  480 px cut-out); unlock and lock from the widget reached his Model Y (tesla-motors log "Sending signed command: door_unlock" ->
  "successful", vehicle_state.locked followed within ~10 s) - the virtual key works. 0.105.1: a red "keine Rückmeldung" toast
  came although both had worked: the unlock's 90 s check ran after he had locked again. `carLockAct()` now warns only while
  its own command is still the waiting one (`SV.carPend[key] === p`; a newer command or the answer clears it), `carPending()`
  no longer deletes expired commands (the check does), `CAR_WAIT`. Playwright with the page clock (scratchpad carw/lockflow.js:
  unlock, answer, lock after 53 s, answer -> no warning; unlock without answer -> warning).
- 0.105.2: owner wanted the front trunk and the rear liftgate on the widget ("Frontklappe und Heckklappe öffnen") -> car fields
  frunk / trunk (w, tesla-motors remote.actuate_trunk-front / -rear = signed closureMoveRequest MOVE: opens; the rear closes
  again when open (power liftgate); a manual frunk cannot be closed) and frunkOpen / trunkOpen (r, vehicle_state.ft / rt, 0 =
  closed; CarLogic `isOpen()`). app.js pending generalised: `CAR_KINDS` {lock, frunk, trunk} -> `carPending(t, kind)` /
  `carSend(t, kind, id, want, what, notYet)` (same 90 s check as 0.105.1), `carFlapAct()` (asks unless carNoAsk; open frunk ->
  toast "schließen geht nur am Auto"), `carFlapButtons()` = pills on the picture `.cwflap` (rear top left, front top right - the
  car in the picture looks to the right; "Front" / "Heck" below 400 px, "Frontklappe" / "Heckklappe" above; open = orange, the
  rear shows ⌄ = close), sheet rows Frontklappe / Heckklappe + buttons, status line `carOpenText()` in orange. Owner's words
  "Frontklappe / Heckklappe" in the UI. Unit test + Playwright (scratchpad carw/flapflow.js: open front, answer, second tap
  toast; rear open -> close; rear without answer -> warning).
- 0.105.2 installed 13.12. ~19:41 (layout saved once -> frunk / trunk filled in start/t22 + p8/t2). 0.105.3: owner wanted "Klima ein"
  in the bottom middle and the Heck / Front pills off the tile ("es reicht wenn es beim anklicken der Kachel da ist") -> car fields
  climOn / climOff (w, tesla-motors remote.auto_conditioning_start / stop - start is always "on" in the signed path, so it is a
  switch built from two buttons, never the old `climate` toggle), CarLogic `isOn()`; app.js `CAR_KINDS.clim` (state climateOn),
  `carClimAct()` (no confirm), `carClimButton(t, big)` (fan icon, `.cwclim.cur` blue while on); `.cwfoot` is a 3-column grid
  (temperatures | `.cwmid` climate | lock buttons); `carFlapButtons(t)` only in the sheet now (`.cwflap` CSS removed). Unit test +
  Playwright (scratchpad carw/climflow.js: on, answer, off, answer, no flaps on the tile, button centred; on without answer ->
  warning).
- 0.106.0: owner asked for "den Roborock mit Station" as background of the robot tile, picture from the internet or the app ->
  not fetched (Roborock's product photos are copyrighted; same rule as the TV app logos). roborock 0.8.0 can download the app's
  product pictures (`http_api.downloadProductImages()` -> `Products.<model>.image` base64) only with native
  `downloadRoborockImages`, which is NOT in its admin page and loads every model of the catalogue; off at the owner's.
  Instead robot option `robImg` (editor kind `photo` = imageField with jpeg allowed, same files/ upload as carImg; layout
  keeps a plain file name only). app.js `robotPic()` / `robotPicTile()`: `.robw` grid (status line full width | picture
  right with `.rwshade` gradient in the tile colour (--robbg = --tile / --tileOn) + name / battery left | buttons), size
  container: 1 x 1 small picture right, >= 230 px wide the picture over the full height and status / text / buttons in the
  left 46 %. img.rcov -> keepCover (no flicker), a broken picture falls back to the normal tile. A text-shadow halo in
  the tile colour drew a darker box in Chromium - left out. Unit test + Playwright (scratchpad robimg/preview.js with a
  self-drawn placeholder robot, check.js: ▶ writes, tap on the picture opens the sheet, broken picture, editor field).
- 0.106.1: owner uploaded a 3240 x 3240 cut-out (57 % transparent margin) of his dock with flat pure white bands at the sides
  (leftover background) -> on the dark tile a small framed box "neben den Anzeigen". Now: `.rwbg` light cone (radial
  gradient, vars --rc0..2 per theme / .on; own element because a size container cannot restyle itself) behind a cut-out,
  no `.rwshade`; a photo (edge without transparency, `robotPicCheck()` samples a 48 px copy once per src after load ->
  `SV.robPicKind`, redraws the tile) fills the tile (`.robw.photo`: object-fit cover, position 70 % 55 %, dark gradient
  from the left + bottom, white text, glass buttons). Editor kind `photo` = imageField(..., prep): upload goes through
  `preparePicture()` (max 1200 px, transparent margins trimmed, webp / png with alpha, else jpeg 0.9; toast hint when > 30 %
  of the edge is pure white) and the button "Weißen Rand entfernen" = preparePicture(current file, white): pure white
  (>= 245) connected to the border / transparent area -> transparent, light edge pixels half, then trimmed, uploaded as a
  new file (opt-in: a white robot body could be eaten). Checked live on the owner's page (CSS + processing injected in
  Claude's tab only; his file not copied) + Playwright (scratchpad robimg/preview2.js with test pictures).
- 0.106.2: owner (15.12. 13:28): the house shadow fell to the front and the wrong roof face glowed - at his house the modules
  above the terrace (left face, 208°) get the afternoon sun and the shadow lies behind the house. The drawing shows the house
  from its PV side (south corner, east on the RIGHT), but the code had left = the more eastern plane and the shadow as if
  looking south. skylogic `facePlanes()` (left = the more clockwise / western plane, any input order), `faceDirs()` (walls,
  missing face = other one - 90°), `shadowVec(sun, dirs)` (viewer stands at the faces' mean direction and looks the other way;
  +x = left back = look - 45°, +y = right back = look + 45°): behind at noon, left back in the morning, right back in the
  afternoon. The sky above still shows the path as seen looking south (sun left in the morning) - accepted. Shadows clipped
  at the horizon (`shclip`, behind the house they reached into the mountains). Unit test (owner's planes, 15.12. at 8:30 /
  12:00 / 13:28, glow of the terrace face) + rendered before / after (scratchpad sky/shade).
- 0.107.0: owner (27.12.2026): the energy tile's "Heute" values (energie's own sums of the 5-min cloud power) differed from the
  FoxESS app -> energy fields dayPv / dayHouse / dayImport / dayExport / dayCharge / dayDischarge (r, kWh or Wh) + option `daySrc`
  'foxesscloud.N' -> layout `fillEnergyDay()` fills empty / foxesscloud fields with report.day.pvEnergy / load / gridConsumption /
  feedin / batCharge / batDischarge (foxesscloud 0.7.0+; pvEnergy = PV incl. DC battery charging like the app, load includes the
  wallbox). app.js `energyDay()` inside `energyData()`: set values replace d.today's, autarky / self use recomputed; past days in the
  sheet stay energie's history. Unit test.
- Ideas not done yet: none open in SmartView. Time switch "dunkel, frühestens ab" not needed (owner: already covered).
- 0.43.1: wallbox tile with the ocpp adapter (owner's FoxESS-made wallbox): `OCPP_TEXT` / `wbStatusText()` translate the connector
  status for status/plugged.

## Conventions

- UI texts and README in German, code and comments in English.
- Bump `version` in both `package.json` and `io-package.json` and add a `news` entry.
- Install on the ioBroker host: `iobroker url https://github.com/Paul8788/iobroker.smartview`.
- Run `npm test` before committing.
- Don't put the owner's IP addresses in the repository (use x.x.x.x / 192.168.1.x examples).
- Controlling stays limited to data points configured as control fields in the layout.
