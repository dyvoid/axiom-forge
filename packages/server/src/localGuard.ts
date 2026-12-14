import type { RequestHandler } from 'express';

/**
 * Hostnames the API answers to. A DNS-rebound page reaches the server under the
 * attacker's own name, so checking the Host header's hostname alone defeats
 * rebinding; the port adds nothing, since the attacker does not control it.
 */
const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Methods a browser may send cross-site without a CORS preflight being the only barrier. */
const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface LocalGuardOptions {
	/** Exact `Origin` values allowed to make state-changing requests. */
	allowedOrigins: readonly string[];
}

/** Every loopback origin for the given ports, e.g. `http://127.0.0.1:5273`. */
export function loopbackOrigins(ports: readonly number[]): string[] {
	return ports.flatMap((port) =>
		[...LOOPBACK_HOSTNAMES].map((host) => `http://${host}:${port}`),
	);
}

/**
 * The hostname part of a Host header, lowercased, or `null` when the header is
 * malformed. IPv6 literals keep their brackets (`[::1]`). A trailing dot is not
 * stripped, so `localhost.` is a different name and is refused.
 */
export function hostnameOf(hostHeader: string): string | null {
	const host = hostHeader.trim().toLowerCase();
	let name: string;
	let rest: string;
	if (host.startsWith('[')) {
		const end = host.indexOf(']');
		if (end === -1) return null;
		name = host.slice(0, end + 1);
		rest = host.slice(end + 1);
	} else {
		const colon = host.indexOf(':');
		name = colon === -1 ? host : host.slice(0, colon);
		rest = colon === -1 ? '' : host.slice(colon);
	}
	if (rest !== '' && !/^:\d{1,5}$/.test(rest)) return null;
	return name === '' ? null : name;
}

function refuse(res: Parameters<RequestHandler>[1], reason: string): void {
	res.status(403).json({ error: 'forbidden', reason });
}

/**
 * Refuses requests that did not come from the local app in the owner's browser:
 *
 * - **Host** must name a loopback host (all methods). Defeats DNS rebinding,
 *   where a foreign page reaches the server same-origin under its own name.
 *   This also refuses LAN access by IP if the server is ever bound beyond
 *   loopback, which matches its threat model.
 * - **Origin**, when present on a state-changing request, must be allowlisted.
 *   `Origin: null` (sandboxed frames, `file://`) is refused. A missing Origin
 *   is allowed: browsers always send it on cross-origin POST/PUT/DELETE, so its
 *   absence means a non-browser client such as curl.
 * - **Sec-Fetch-Site: cross-site** is refused on every method, so a foreign page
 *   cannot even probe GET routes such as the cover-image endpoint.
 *
 * Forwarding headers (`X-Forwarded-Host`, `Forwarded`) are never consulted.
 * Mount it before any body parser so a refused request's body is never read.
 */
export function localRequestGuard(options: LocalGuardOptions): RequestHandler {
	const allowedOrigins = new Set(options.allowedOrigins);
	return (req, res, next) => {
		const hostHeader = req.headers.host;
		const hostname = hostHeader ? hostnameOf(hostHeader) : null;
		if (!hostname || !LOOPBACK_HOSTNAMES.has(hostname)) {
			refuse(res, 'Host must be a loopback address');
			return;
		}

		if (req.headers['sec-fetch-site'] === 'cross-site') {
			refuse(res, 'Cross-site requests are not allowed');
			return;
		}

		const origin = req.headers.origin;
		if (!SAFE_METHODS.has(req.method) && origin !== undefined && !allowedOrigins.has(origin)) {
			refuse(res, 'Origin not allowed');
			return;
		}

		next();
	};
}
