# The mapping subsystem

The interactive campus map: BMP pins over a basemap, a switcher that chooses
which basemap the map draws, and a searchable BMP picker. Everything here is
self-contained — the app that mounts it hands over one component and never
reaches inside.

## Mounting it

```tsx
import MapSubsystem from './mapping/client/subsystem/MapSubsystem'

<MapSubsystem onSelect={(bmp) => {/* the chosen BMP: name, type, tracking number */}} />
```

`onSelect` fires when a pin is clicked and receives that BMP record. It is
optional; the map works without it.

## What it draws

Three kinds of basemap, chosen from the dropdown the dock's `Basemap` button
opens:

| option | how it is drawn |
| --- | --- |
| OpenStreetMap, OpenTopoMap, CARTO Dark Matter | a `TileLayer` from the tile provider's URL |
| Site basemap | the campus landcover document, drawn layer by layer (20 layers) |
| Offline (vector) | a hull, a bounding box and a coordinate graticule built from the BMP records themselves — no tiles, no network |

Over either of those sits the **overlay**: the BMP-database footprints, drawn
last, in one bright colour, dashed, and non-interactive, so a click still
reaches the pin under it. `GeoBasemap` takes a `role` — `base` paints layer by
layer in the palette, `overlay` paints one colour — and the map draws the
overlay by a second `GeoBasemap` after the base, because react-leaflet paints
children in order.

One marker sits at every BMP that has usable coordinates. Clicking one opens a
popup with its name, facility type and SWM tracking number, and calls `onSelect`.

## The dock

Three buttons sit at the map's lower-left; a panel appears only while its
button is open, so the map is never ringed by controls the reader is not using.
The base and overlay panels are mutually exclusive — opening one closes the
other.

| button | what it does |
| --- | --- |
| Basemap | opens that document's dropdown (which base is drawn) and its layer switches |
| Overlay | a plain toggle: pressing flips the footprints on and off the map. It opens no panel — the join is detected automatically and every overlay layer is drawn |
| Overlay data | flips whether the overlay is read as a source of BMP truth |

`MapDock` owns the buttons and reuses `BasemapSelector` (the choice) and
`LayerToggles` (that document's layers plus the shared colour scheme and fill),
so the menu's swatch and the map's paint come from the same functions.

## Searching the BMPs

A searchable list floats over the map (top-right). Type a keyword and the list
narrows to the BMPs that match — and the map drops the pins that do not, so the
list and the map always show the same set. Matching is shared code
(`shared/search.ts`): every typed term has to land somewhere (AND), matched by
substring and ignoring case, against the fields a person can read off a plan or
a badge (name, type, tracking number, MDE SF number, drainage area…).

The query lives in `MapSubsystem`, not in the sidebar, so one filtered list
feeds both the map and the sidebar and they cannot disagree. The sidebar keeps
the BMP in hand pinned at the top of its list so clearing a keyword never hides
it. An empty query shows every BMP.

## What the overlay does with the records

The master list says what a BMP *is*; the footprints say where the facilities
actually are. 18 of the 135 records carry no lat/long at all, so their pins
would sit at 0,0 — off campus, unreachable. With **Overlay data** on, the
overlay is read as a view over the records:

- a BMP with no usable coordinate is placed at its matched footprint's
  **centroid** — a coordinate outside the overlay's extent counts as unusable,
  which is what catches a malformed cell like a longitude typed `-76,7147`
  (comma as the decimal separator, parsing to a bare `-76`); a BMP that already
  has a real coordinate keeps it,
- an empty field takes the matched feature's value.

Which feature column joins to which BMP field is **scored by value agreement**
(`SWM_Tracking_Number` wins over the campus list's tracking numbers without
anyone naming it); the dock offers the choice by hand as well. The merged list
is what the map pins — the records read from the file are never rewritten.

## Data it reads

| file / endpoint | what it is |
| --- | --- |
| `GET /api/mapping/bmps` | the BMP master list — the active version's facilities, read from the database so an admin can change them without rebuilding the client |
| `GET /api/geo/landcover` | the campus landcover export — the active version's GeoJSON (seeded from `public/mapping/campus-landcover.geojson`; 7,806 features, 20 layers keyed by `Type_`) |
| `GET /api/geo/overlay` | the BMP-database footprints — the active version's GeoJSON (seeded from `public/mapping/bmp-overlay.geojson`; 121 features, join column `SWM_Tracking_Number`) |

All three — the BMP list and the two GeoJSON documents — come from the API, not a
bundled file. Each endpoint is stamped with a content digest (its version) and served
with an ETag, so a device that already holds a version sends `If-None-Match` and takes
a 304 for 0 bytes when nothing changed. Historical versions live in Box and never reach
the client — only the active version is drawn. An admin uploads a new one through the
upload menu (a hamburger, top-right): `POST /api/mapping/bmps` for the master list, and
`POST /api/geo/upload` (with a `kind`) for the landcover or overlay.

## The admin upload

One button opens one panel: an administrator picks an `.xlsx` master list (browse by
clicking the file input, or drag a file onto it) and selecting it uploads it and reports
what the new active version holds. The server enforces the admin role, so an inspector
sees its refusal rather than a silent no-op. This is the intake that pairs with the
retrieval above: upload a version, and the map draws it on the next load.

## Offline mode

The server serves the **selected** version of each document; historical
versions live in Box and never reach the client. The subsystem caches the
version it just loaded on the device (`store/offlineCache.ts`, IndexedDB) so a
reload with no signal still draws. A fetch that fails — at its 6-second
deadline or by no DNS — means offline, and the copy already on the device is
read back.

The GeoJSON is stored as **gzip bytes**, not a structured-cloned object: the
campus landcover is ~13 MB of text, and a UTF-16 IndexedDB string would cost
~26 MB. `CompressionStream`/`DecompressionStream` are looked up on `globalThis`
(the TS DOM lib leaves their members untyped); a browser without them keeps
plain text and the cache reads either shape.

Offline also drives the basemap: with no signal there are no tiles, so the map
draws the cached landcover (`site`) if it is on the device, else the vector
basemap built from the BMP records — neither asks the network. The cache holds
one entry per document role, so it only ever keeps the version this device last
saw and can never accumulate history.

## Layout

```
src/mapping/
├── client/
│   ├── subsystem/MapSubsystem.tsx   the mount: loads the three files, keeps the
│   │                                 choices, offers the dock and the picker
│   ├── components/MapView.tsx       the map: basemap choice + BMP markers
│   │             BasemapSelector.tsx  the basemap dropdown
│   │             MapDock.tsx        the three buttons and their panels
│   │             LayerToggles.tsx   a document's layer switches
│   │             BmpSidebar.tsx     the searchable BMP list over the map
│   │             UploadMenu.tsx     the hamburger menu: upload the BMP list, landcover, or overlay
│   ├── store/offlineCache.ts        the three documents cached on the device
│   ├── map/basemaps.ts              tile registry, colour palettes, hatch fills
│   │     vectorBasemap.tsx          the vector basemap, drawn
│   │     GeoBasemap.tsx             a GeoJSON document, drawn per layer
│   └── map.css                      .map-shell, .bmp-map, .dock-*, .layer-*, .sidebar
└── shared/                          pure logic, safe in any runtime
    ├── types.ts                     the BMP record shape
    ├── basemap.ts                   vector basemap + GeoJSON parse, layers, digest
    ├── dataset.ts                   stable unique ids for the markers
    ├── hash.ts                      SHA-256 in plain TypeScript
    ├── search.ts                    the keyword rules the sidebar and map share
    └── overlaySource.ts             the footprints as a second source of BMP truth
```

Relative imports are written against this tree, so a file can move inside it
without touching its imports.

## The BMP contract

The map reads six fields and keys them by name: `id`, `latitude`, `longitude`,
`bmpName`, `facilityType`, `swmTrackingNumber`. A rename in the data file
silently drops pins and empties the popups, so the names — not the field count
— are the contract. The remaining fields are carried so one shape travels
wherever a record is passed around.

Marker keys are fixed once, in `dataset.ts`: 40 of the 135 records carry no id
and one id (`3`) repeats, so an id is derived in row order from
`id → ms4BMPId → swmTrackingNumber → bmpName → row-<n>` and repeats get a
`#2`, `#3` suffix. Row order is what keeps the ids stable across parses.

## Colours

`landcover` is the default palette: a layer's **name** picks its colour — trees
dark green, lawn and turf light green, water blue, built surfaces grey and tan
— and nothing in it is purple or pink, so a footprint drawn on top in
`OVERLAY_COLOR` (magenta) always reads apart from the land it covers. The other
palettes key colour by layer position instead. The map and the menu call the
same colour functions, so a swatch cannot disagree with what the map paints.

## Things already paid for

- `MapContainer` carries `maxZoom={19}`. With a vector or landcover basemap
  there is no `TileLayer` to supply a finite maximum zoom, and a map without
  one breaks the marker plugins — a thrown render, a blank page.
- `.map-shell` is `flex: none` with a viewport height. Inside a flex column it
  would otherwise shrink to zero height, and a Leaflet map initialised at 0×0
  draws nothing.
- Hatch fills are `<pattern>` elements written into Leaflet's own `<svg>`.
  Leaflet replaces that element when the map pans, so `GeoBasemap` re-arms the
  `<defs>` on every `moveend` — without it every pattern quietly becomes a
  solid fill.
- A footprint's centroid is computed against a **local origin**. A footprint is
  only ~0.0002 degrees wide while it sits at lon ≈ −76, so in absolute
  coordinates each shoelace cross-product is ~3000 and they cancel down to an
  area of ~1e-8 — the centroid ratio then loses every significant digit and the
  pin lands miles from the shape. The centroid is also checked against the
  feature's own bounding box before it is used.
- The layer menu reuses the floating-panel class (`.layer-control`); inside a
  `.dock-popup` it must be `position: static` or it escapes the popup and only
  the dropdown shows.
- The feature→path mapping is memoized on its inputs. Rebuilding 7,806
  features on every unrelated state change costs seconds per change.
- A malformed GeoJSON feature is skipped, never thrown: the parts that parsed
  still draw.
- CSS is namespaced (`.map-shell`, `.bmp-map`, `.dock-*`, `.layer-*`, `.sidebar*`) and its
  theme values are `--bmp-*` properties on `.map-shell`; storage keys are
  `umbc-bmp-*` — the layer switches are keyed by each document's digest, so a
  document that changed starts clean instead of hiding layers by name. Other
  stylesheets and other apps on the same browser should stay clear of both.
- The dock popup is capped (`max-height: calc(100% - 124px)`) so its top clears
  the Leaflet zoom control at the map's top-left — an uncapped panel reaching the
  top let the zoom buttons draw over it.
- The search query lives in `MapSubsystem`, not in the sidebar, so the map's pins
  and the sidebar's list filter from one list and can never disagree.
- The offline cache stores GeoJSON as gzip bytes (see **Offline mode**) and reads
  either the compressed or the plain-text shape back, so an existing cache
  self-heals.

## Dependencies

`leaflet ^1.9.4`, `react-leaflet ^5.0.0`, `@types/leaflet ^1.9.14`.
`react-leaflet@5` expects React 19.

## Running it

```bash
pnpm dev          # http://localhost:5173
```
