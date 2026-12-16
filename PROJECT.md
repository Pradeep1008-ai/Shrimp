# shrimp. — Project Description

**shrimp** is a lightweight web app for sharing files between any devices on the same wifi network: PC ↔ PC, PC ↔ phone, phone ↔ phone. It needs no app install, no account and no internet connection for the transfer itself. One computer runs a small Node.js server. Every other device just opens it in a browser and pairs by **scanning a QR code** or **typing a 6-digit code**.

---

## 1. The problem it solves

Moving a file from a phone to a laptop usually means emailing it to yourself, uploading it to a cloud drive, or installing a vendor-specific app (AirDrop only works between Apple devices, Nearby Share mostly on Android/Windows). Those options are slow, need internet, or don't work across platforms.

shrimp uses the one thing every device already has, a **web browser**, plus the local network they're already on.

## 2. Features

| Feature | How it works |
|---|---|
| Cross-platform | Runs in any modern browser: Windows, macOS, Linux, Android, iOS |
| QR pairing | The session page shows a QR code containing `http://<LAN-IP>:7070/?c=<code>`. A phone camera opens it and joins automatically |
| 6-digit code pairing | Type the code on any device to join the same session |
| Two-way transfer | Every device in a session can send to and receive from every other device |
| Multiple devices | Send to one device or to everyone in the session |
| Any file, any size | Files are **streamed** to disk, never fully loaded into memory |
| Live progress | Progress bar, transfer speed, and cancel button for each upload |
| Notes and links | Send short text; links become clickable on the other side |
| Drag & drop, paste | Drop files anywhere on the page or paste a screenshot |
| Image previews | Received images show a thumbnail |
| Night mode | Light/dark theme, remembers your choice, follows the system theme by default |
| Dot-matrix art | A halftone shrimp drawn with dots in the background |
| Terminal QR | The server prints a scannable QR code right in the terminal |
| Auto cleanup | Files are deleted after 2 hours or when a session goes idle |

## 3. Technology stack

The project has **zero third-party dependencies**: no Express, no React, no QR library. Everything is built on the platform.

### Backend: Node.js (core modules only)

| Module | Used for |
|---|---|
| `http` | The web server and all API routes (hand-written router) |
| `fs` | Streaming uploads to temp files, streaming downloads, serving static files |
| `path` | Safe path joining and path-traversal protection |
| `os` | Finding the computer's LAN IP addresses (`os.networkInterfaces()`) and temp folder |
| `crypto` | Secure random session codes (`crypto.randomInt`) and file IDs (`crypto.randomBytes`) |
| `child_process` | Opening the browser automatically on startup |

### Frontend: plain HTML, CSS and JavaScript

| Technology | Used for |
|---|---|
| **HTML5** | Page structure, `<input type="file" multiple>`, `<canvas>` |
| **CSS3** | Custom properties (variables) for theming, CSS Grid / Flexbox layout, media queries for mobile, `backdrop-filter` blur on panels, keyframe animations |
| **Vanilla JavaScript (ES2020+)** | All app logic, no framework |
| **Canvas 2D API** | Drawing the QR code and the dot-matrix shrimp |
| **Server-Sent Events (`EventSource`)** | Real-time updates from server to browser (who joined, incoming files) |
| **`XMLHttpRequest`** | File uploads, because it gives **upload progress events** (`xhr.upload.onprogress`), which `fetch` does not |
| **`fetch`** | Small JSON API calls |
| **Drag and Drop API, Clipboard API** | Dropping and pasting files; copying links |
| **`localStorage` / `sessionStorage`** | Remembering theme and device name; per-tab device ID |
| **Google Fonts** | *Instrument Serif* (headings), *Geist* (body text), *Geist Mono* (codes, labels) |

## 4. Architecture

```
                    ┌──────────────────────────────────────┐
                    │        Host PC  (node server.js)     │
                    │                                      │
                    │  HTTP server :7070                   │
                    │   ├─ static files  (public/)         │
                    │   ├─ REST API      (/api/...)        │
                    │   ├─ SSE streams   (/api/events)     │
                    │   └─ temp folder   (uploaded files)  │
                    │                                      │
                    │  In-memory state:                    │
                    │   rooms: Map<code, {devices, items}> │
                    └──────▲──────────────▲────────────────┘
                           │  same wifi   │
              HTTP + SSE   │              │   HTTP + SSE
                 ┌─────────┴───┐      ┌───┴──────────┐
                 │ Browser on  │      │ Browser on   │
                 │ laptop      │      │ phone        │
                 └─────────────┘      └──────────────┘
```

It is a **client–server, relay** design: the sender uploads the file to the host PC, the server stores it in a temp folder and notifies the receiver, and the receiver downloads it. The host PC can also be a sender or receiver itself (via `localhost`).

### Data model (in memory)

```
rooms: Map<code, Room>
Room   = { code, devices: Map<id, Device>, items: Map<id, Item>, emptySince }
Device = { id, name, kind: 'phone' | 'desktop', res (open SSE connection), leaveTimer }
Item   = { id, type: 'file' | 'text', from, fromName, to: deviceId | 'all',
           name, size, mime, path  |  text,  at (timestamp) }
```

A `Map` gives O(1) lookup of sessions by code and devices by ID. Nothing is written to a database; restarting the server clears everything, which suits short-lived sharing.

### API

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/info` | LAN IP addresses and port (used to build the QR URL) |
| `POST` | `/api/room` | Create a session, returns a 6-digit code |
| `GET` | `/api/room/:code` | Check that a session code exists |
| `GET` | `/api/events?code&id&name&kind` | Open a Server-Sent Events stream (joins the session) |
| `POST` | `/api/upload?code&from&to` | Upload one file as the raw request body (name in `X-File-Name` header) |
| `POST` | `/api/text?code&from&to` | Send a note (JSON body) |
| `GET` | `/api/file?code&id[&inline=1]` | Download a file (or view an image inline for thumbnails) |
| `POST` | `/api/leave?code&id` | Leave the session |

Server → browser events on the SSE stream: `hello` (with backlog), `peers` (device list), `item` (new file or note), `gone` (session closed).

### Flow 1: pairing

1. Device A clicks **Start a session** → `POST /api/room` → server returns a unique code, e.g. `380631`.
2. A opens an SSE stream to `/api/events`; the server registers A as a device in that room.
3. A asks `/api/info` for the LAN IP and draws a QR code for `http://192.168.0.141:7070/?c=380631`.
4. Device B scans the QR (or types the code) → checks `GET /api/room/380631` → opens its own SSE stream.
5. The server broadcasts an updated `peers` list to everyone, so A and B now see each other.

### Flow 2: sending a file

1. B picks a file. The browser sends it with `XMLHttpRequest` as the raw body of `POST /api/upload` and updates the progress bar from `upload.onprogress`.
2. The server **pipes** the request stream straight into a temp file (`req.pipe(fs.createWriteStream(...))`). Memory use stays constant even for a multi-GB file.
3. When the write finishes, the server stores an `Item` and pushes an `item` event over SSE to the recipient(s).
4. A sees the file with a **Save** button; clicking it streams the file back with `Content-Disposition: attachment`.

## 5. Algorithms and techniques

### 5.1 QR code generation (written from scratch, `public/qr.js`)

The QR encoder implements the ISO/IEC 18004 standard for **byte mode** and **error-correction level M** (recovers about 15% damage), versions 1–10 (21×21 up to 57×57 modules). The same file runs in the browser and in Node (UMD pattern), so the terminal QR and the page QR share one implementation. Every output was checked by decoding it with an independent QR reader (jsQR).

Steps:

1. **Encode text to bytes** with UTF-8 (`TextEncoder`).
2. **Choose the version**: the smallest version whose data capacity fits `4 bits (mode) + 8/16 bits (length) + 8 × bytes`.
3. **Build the bit stream**: mode indicator `0100` (byte mode), character count, the data, a terminator of up to 4 zero bits, zero padding to a byte boundary, then alternating pad bytes `0xEC` / `0x11` until the capacity is full.
4. **Split into blocks** using the version's block table (e.g. version 8-M = 2 blocks of 38 bytes + 2 blocks of 39).
5. **Reed–Solomon error correction** for each block:
   - Arithmetic in the finite field **GF(2⁸)** with the reducing polynomial **x⁸ + x⁴ + x³ + x² + 1 (0x11D)**. Multiplication is done bit by bit with "Russian peasant" shifts and XORs.
   - Build the **generator polynomial** g(x) = (x − α⁰)(x − α¹)…(x − αⁿ⁻¹), where α = 2 and n is the number of EC bytes.
   - The EC bytes are the **remainder of polynomial division** of the data by g(x), the same idea as a CRC.
6. **Interleave**: take byte 0 of every block, then byte 1 of every block, and so on, first for data and then for EC bytes. This spreads each block across the symbol, so a scratch or glare spot damages several blocks a little instead of one block a lot.
7. **Draw function patterns**: three finder patterns (the big corner squares), separators, timing patterns (alternating row/column 6), alignment patterns, and the dark module.
8. **Place data in a zigzag**: walk 2-module-wide columns from the bottom-right corner, going up then down, skipping column 6 and any reserved module.
9. **Masking**: try all **8 mask patterns** (e.g. `(x + y) % 2 == 0`), XOR each over the data area, score it with the standard **penalty rules**, and keep the lowest:
   - Rule 1: runs of 5+ same-colour modules in a row/column
   - Rule 2: 2×2 blocks of the same colour
   - Rule 3: patterns that look like a finder (`1:1:3:1:1`)
   - Rule 4: dark/light balance far from 50%
10. **Format information**: 5 bits (EC level + mask) protected with a **BCH(15,5) code** (generator `0x537`) and XORed with `0x5412`, written twice for redundancy.
11. **Version information** (version 7+): 6 bits protected with a **BCH(18,6) code** (generator `0x1F25`), written in two places.

On the page, the QR is drawn on a `<canvas>` with round dots and rounded finder squares, always dark-on-white (even in night mode) so every phone camera can read it. In the terminal it's drawn with Unicode half-block characters (`▀ ▄ █`), so each text line shows two rows of modules.

### 5.2 Dot-matrix (halftone) shrimp art (`public/shrimp.js`)

The background shrimp is generated in code, not an image file:

1. **Spine curve**: 7 control points are joined with a **Catmull–Rom spline**, which passes through every control point smoothly. It's sampled into ~240 points.
2. **Tangents and normals**: for each sample, the tangent comes from its neighbours; the normal (perpendicular) tells which side is the back and which is the belly.
3. **Body width**: a keyframe table (thin head tip → wide carapace → tapering tail) is interpolated with **smoothstep** (`3u² − 2u³`) for smooth curves. A small sine bump per segment makes each abdominal segment bulge.
4. **3D shading**: the body is drawn as many thin slices, each filled with a linear gradient across the body that imitates a **lit cylinder** (dark edges, a bright highlight band near the back).
5. **Details**: segment seams (white curves), legs and swimmerets (bent polylines), tail fan (rotated ellipses), serrated rostrum, eye, and long antennae (Bézier curves).
6. **Halftone conversion**: the shrimp is drawn on a tiny off-screen canvas where **1 pixel = 1 dot** of the page grid. Each pixel's darkness `v` (0–1) becomes a dot radius: `r = rMin + (rMax − rMin) · v^0.8`. Darker areas get bigger dots, the same principle as newspaper printing.
7. **Rendering**: all dots are added to one path and filled in a single call (much faster than one call per dot). The faint full-page dot grid is cached on an off-screen canvas, so it's drawn once instead of every frame.
8. **Intro animation**: dots grow in a ripple from the centre. Each dot gets a delay based on its distance from the centre, with an **ease-out cubic** curve `1 − (1 − u)³`. The animation is skipped when the user's system asks for reduced motion.
9. It works on high-DPI screens (canvas scaled by `devicePixelRatio`) and re-renders on window resize (debounced 120 ms) and theme change.

### 5.3 Real-time updates: Server-Sent Events

The server needs to *push* events ("a new device joined", "a file arrived"). Options compared:

| Approach | Why not / why |
|---|---|
| Polling | Wasteful, and adds delay |
| WebSockets | Two-way, but needs a protocol implementation or a library |
| **Server-Sent Events** ✅ | One-way server → client is all that's needed; plain HTTP; the browser **reconnects automatically**; ~10 lines of server code |

Reliability details:
- **Heartbeat**: a comment line (`: ping`) every 15 s keeps idle connections from being closed by routers or phones.
- **Grace period**: when a connection drops, the device stays listed for 8 s. A phone that briefly loses wifi or reloads doesn't "leave and rejoin".
- **Backlog replay**: on (re)connect the server sends every file/note addressed to that device, so nothing is missed while a phone was asleep.
- **De-duplication**: the client keeps a `Set` of item IDs it has already shown, so replayed items appear only once.

### 5.4 Streaming file transfer

- **Upload**: the file is the raw request body (not `multipart/form-data`), so the server doesn't need a form parser. `req.pipe(writeStream)` handles **backpressure** automatically: if the disk is slower than the network, Node pauses reading.
- **Download**: `fs.createReadStream(path).pipe(res)` with `Content-Length` (so the browser shows progress) and an RFC 5987 `filename*=UTF-8''…` header, so names with spaces, emoji or non-English characters survive.
- **Aborted uploads**: if the connection closes before the body is complete (`!req.complete`), the partial file is deleted.
- **Client upload queue**: files are uploaded at most **2 at a time** to avoid saturating the network; speed = bytes sent ÷ elapsed time.

### 5.5 Other small algorithms

- **Session codes**: `crypto.randomInt(0, 1_000_000)`, zero-padded to 6 digits and retried until unique. `crypto` is used instead of `Math.random()` because its output can't be predicted.
- **LAN IP detection**: lists all IPv4 interfaces, drops loopback and link-local (`169.254.x.x`), ranks virtual adapters (VirtualBox, WSL, Docker, VPNs) last and prefers `192.168.x.x`, then `10.x.x.x`. If several remain, the page offers a dropdown.
- **Port fallback**: if port 7070 is busy (`EADDRINUSE`), try 7071, 7072, … up to 20 times.
- **Garbage collection**: a timer runs every minute and deletes items older than 2 hours and sessions empty for 30 minutes. The temp folder is removed on Ctrl+C.
- **Device detection**: user-agent parsing decides phone vs desktop (including iPads that report as Mac, detected by touch points) and the OS label.
- **Theme without flash**: a tiny inline script in `<head>` sets the theme *before* the page paints, so dark-mode users never see a white flash.

## 6. Security measures

| Risk | Mitigation |
|---|---|
| Path traversal (`/../../secret`) | Normalised path must stay inside `public/` |
| Malicious file names | Control characters and `\ / : * ? " < > \|` are stripped |
| Uploaded HTML/JS running on our site (XSS) | Downloads are sent as `application/octet-stream` + `attachment`; only real image types may display inline; `X-Content-Type-Options: nosniff` |
| XSS through notes | Notes are inserted with `textContent`/text nodes, never `innerHTML`; links are built as DOM elements |
| Oversized JSON bodies | 64 KB limit on JSON, 20,000 characters per note |
| Guessable IDs | Codes and file IDs come from `crypto` |

**Honest limitations** (good to mention in an interview):
- Traffic is plain HTTP, so anyone on the same wifi could in theory sniff it. HTTPS on a LAN needs a self-signed certificate, which browsers warn about.
- The 6-digit code (1,000,000 combinations) is the only access control, and there is no rate limiting on guesses. It's meant for trusted home/office networks.
- Files pass through the host, so phone → phone transfers cross the wifi twice.

## 7. Design decisions (the "why" questions)

- **Why a relay server instead of WebRTC peer-to-peer?** WebRTC needs a signalling server anyway, plus STUN/ICE negotiation, and some networks block it. A relay over plain HTTP works on every browser, is easy to debug, and on a LAN is still fast.
- **Why no frameworks?** The whole app is a few hundred lines; React or Express would add more code than they save. Zero dependencies also means no `npm install`, no supply-chain risk, and it starts instantly.
- **Why XHR for uploads instead of fetch?** `fetch` has no upload-progress event; `XMLHttpRequest.upload.onprogress` does.
- **Why in-memory state instead of a database?** Sessions are short-lived and tied to one running server, so persistence would add complexity without benefit.
- **Why level-M error correction?** QR codes shown on screens suffer glare and moiré; M (15%) is more robust than L (7%) while keeping the code small.

## 8. Project structure

```
shrimp/
├── server.js        Node.js server: HTTP, API, SSE, streaming, cleanup, terminal QR
├── package.json     Metadata and the "npm start" script (no dependencies)
├── start.bat        Double-click launcher for Windows
├── README.md        How to run and use
├── PROJECT.md       This document
└── public/
    ├── index.html   Page structure (home view + session view)
    ├── style.css    Design system: light/dark tokens, layout, responsive rules
    ├── app.js       Client logic: pairing, SSE, uploads, feed, drag & drop
    ├── qr.js        QR code encoder (browser + Node)
    ├── shrimp.js    Dot-matrix halftone shrimp renderer
    └── favicon.svg  Tab icon
```

## 9. Possible improvements

- HTTPS with a generated certificate, plus a PIN confirmation step
- Rate limiting of code guesses
- WebRTC data channels for true peer-to-peer transfers
- Resumable uploads (chunked, with byte ranges) for unreliable networks
- Folder upload and "save all" as a ZIP
- Installable PWA so the page works like an app on phones

## 10. Likely interview questions

**Q: How does the phone find the PC?**
It doesn't search. The PC's server reads its own LAN IP from `os.networkInterfaces()` and puts it into the QR code URL. Scanning it opens that address directly. Both devices must be on the same network.

**Q: How do you get real-time updates without WebSockets?**
Server-Sent Events: the browser keeps one long HTTP response open and the server writes `event:`/`data:` lines to it. It's one-directional, which is all we need, since client → server messages are ordinary HTTP requests.

**Q: What happens with a 5 GB file?**
It's streamed in chunks: request → disk on upload, disk → response on download. The server never holds the whole file in memory, and backpressure stops a fast network from overwhelming a slow disk.

**Q: Explain Reed–Solomon in simple terms.**
Treat the data bytes as coefficients of a polynomial over a finite field with 256 elements. Divide it by a fixed generator polynomial; the remainder is the error-correction bytes. A reader can use them to detect and fix a limited number of wrong bytes, which is why a slightly damaged QR code still scans.

**Q: Why does the QR code need masking?**
Some data patterns create large blocks of one colour or shapes that look like finder squares, which confuse scanners. Trying 8 XOR patterns and keeping the one with the lowest penalty score gives an evenly textured code. The chosen mask number is stored in the format bits so the reader can undo it.

**Q: How is the shrimp art made?**
It's a halftone: the shape is drawn in grayscale on a tiny canvas with one pixel per dot, and each pixel's darkness sets its dot's size. The body follows a Catmull–Rom spline with cylinder-style gradient shading.

**Q: How do you handle a phone that goes to sleep?**
The device stays listed for an 8-second grace period, `EventSource` reconnects automatically, and on reconnect the server replays any files sent to that device. A `Set` of seen IDs prevents duplicates.

**Q: What would you change for production?**
HTTPS, rate limiting, WebRTC peer-to-peer transfers, resumable uploads, and authentication stronger than a 6-digit code.
