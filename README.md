# shrimp.

Share files between any devices on the same wifi — PC ↔ PC, PC ↔ phone, phone ↔ phone. No apps, no accounts, no cloud, no dependencies.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer on one computer (the "host").

```
node server.js
```

or double-click `start.bat` on Windows. Your browser opens at `http://localhost:7070`, and the terminal prints your network address plus a QR code.

The first time, Windows asks whether Node.js may use the network. Allow it on **private networks**, or other devices won't be able to connect.

## Use it

1. On any device, click **Start a session**. You get a 6-digit code and a QR code.
2. On another device on the same wifi:
   - **Phone:** scan the QR code with the camera. It joins straight away.
   - **Anything else:** open the network address (e.g. `http://192.168.1.5:7070`) and type the 6-digit code.
3. Drop files, choose them, or paste them, and they appear on the other device with a **Save** button. You can also send quick notes and links.

It works both ways and with more than two devices — pick who to send to, or send to everyone.

## Details

- Files go through the host computer's memory and temp folder, over your local network only. They're deleted after 2 hours, when the session has been empty for 30 minutes, or when the server stops.
- Change the port with `PORT=8080 node server.js` (PowerShell: `$env:PORT=8080; node server.js`). Add `--no-open` to skip opening the browser.
- The session code is the only key, so use shrimp on networks you trust.
