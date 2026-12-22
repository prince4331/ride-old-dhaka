# Ride a bike through Old Dhaka

Fly over Old Dhaka, tap any street, land on a bike and ride the real lanes, right in your browser.
A Dhaka take on the idea behind bikenyc.netlify.app, written from scratch.

## What's real and what's estimated

- **Real, from OpenStreetMap:** street and lane layout, street names, building outlines, the Buriganga,
  parks, graveyards, and named places (Lalbagh Fort, Ahsan Manzil, Star Mosque, Armenian Church, Sadarghat…).
- **Real where mapped:** building heights, from `height` or `building:levels` tags.
- **Estimated:** heights of buildings with no tag (3 to 7 storeys, the same every visit), wall colours
  and windows (an Old Dhaka-style palette, not photos of each house), and the rickshaw traffic.

Area: Lalbagh in the west to Sadarghat in the east, Buriganga in the south (`AREA` in `src/geo.js`).

## Run it on your computer

Needs Node 18 or newer.

```
node tools/serve.mjs
```

Then open http://localhost:8080 in Chrome. On the first visit the page downloads the map of Old Dhaka
from OpenStreetMap (a few MB, needs internet) and keeps a copy in the browser for next time.

To keep the map next to the app instead (opens faster, works on a host with no internet calls):

```
node tools/fetch-data.mjs
```

That saves `data/old-dhaka.json`, which the page uses first.

## Controls

- **Fly view:** drag to look around, pinch or scroll to zoom, tap a street (or a place button) to land.
- **Riding, keyboard:** arrow keys or WASD, Shift to go faster, B for the bell, F to fly up.
- **Riding, phone:** ◀ ▶ to steer, ▲ to pedal, ■ to brake, 🔔 for the bell, "Fly up" at the top.

## Files

- `index.html`: page, styles, on-screen controls
- `src/geo.js`: reads the OpenStreetMap data into streets, buildings, water, places; collision and street lookups
- `src/world.js`: builds the 3D city, rickshaws and the handlebars
- `src/data.js`: gets the map (saved file, then browser copy, then OpenStreetMap)
- `src/main.js`: camera, fly-over, landing, riding, minimap, street name display
- `vendor/three/`: three.js r188 (MIT licence)
- `tests/`: `npm test` (Node, no browser needed)

## Credits

Map data © OpenStreetMap contributors, available under the Open Database Licence (openstreetmap.org/copyright).
