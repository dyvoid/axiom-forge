# 23. Local Request Guard

**Date:** 2026-12-14
**Status:** Accepted — implemented

## Context

The API binds to `127.0.0.1:3000` with no authentication, which keeps other machines out but not
other web pages in the owner's browser. Two browser-borne attacks reach it:

- **DNS rebinding.** A foreign page on `evil.example` re-resolves its own name to `127.0.0.1`. Its
  requests are then same-origin as far as the browser is concerned, so CORS does not apply, and
  the server answered anything that arrived on the loopback socket.
- **CSRF.** Mutations were protected only by accident. `express.json` ignores form-encoded bodies,
  and the cover-image `PUT` requires an `image/*` content type, which a cross-site page cannot send
  without a CORS preflight. Any future route that accepts a CORS-safelisted content type, or a
  body parser that does, would have been open.

## Decision

One middleware, `localRequestGuard`, mounted first in `createApp`, before any body parser:

1. **Host.** The `Host` header's hostname must be `127.0.0.1`, `localhost` or `[::1]`. The port is
   not checked: the attacker controls the name in a rebinding attack, not the port, and the Vite
   proxy forwards `Host: 127.0.0.1:5273`.
2. **Origin, on state-changing methods.** If present, it must be a loopback origin on the API or
   Vite port. `Origin: null` is refused. A missing `Origin` is allowed, because browsers always
   send one on cross-origin non-GET requests, so its absence means a non-browser client.
3. **`Sec-Fetch-Site: cross-site`** is refused on every method, so foreign pages cannot probe GET
   routes either.

Forwarding headers (`X-Forwarded-Host`, `Forwarded`) are never consulted.

## Consequences

- The Vite proxy must keep `changeOrigin: false`. With `true`, every proxied request would arrive
  as `127.0.0.1:3000`, and a request rebound to the dev server would pass the Host check.
- The server's ports are constants in `app.ts`. The Vite port is duplicated in
  `packages/client/vite.config.ts`, and the two must be kept in step.
- Binding the server beyond loopback no longer exposes it by IP: the Host check refuses those
  requests. Serving the app on the LAN would need a deliberate change here.
- Desktop packaging ([ADR-0005](0005-desktop-packaging-distribution.md)) will introduce a
  `file://` (`Origin: null`) or custom-scheme origin. It must be added to `allowedOrigins`
  explicitly. `null` must never be allowed wholesale.
