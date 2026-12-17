import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { Express } from 'express';
import request from 'supertest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { hostnameOf, localRequestGuard, loopbackOrigins } from './localGuard.js';
import { createApp } from './app.js';
import { ProjectRegistry } from './projectRegistry.js';

// ── Unit: hostnameOf ─────────────────────────────────────────

describe('hostnameOf', () => {
	it.each([
		['127.0.0.1:3000', '127.0.0.1'],
		['localhost', 'localhost'],
		['LOCALHOST:5273', 'localhost'],
		['[::1]:3000', '[::1]'],
		['[::1]', '[::1]'],
		['localhost.:3000', 'localhost.'],
		['evil.example', 'evil.example'],
	])('%s → %s', (header, expected) => {
		expect(hostnameOf(header)).toBe(expected);
	});

	it.each(['', ':3000', '[::1', 'localhost:abc', 'localhost:3000:1', '[::1]x'])(
		'refuses malformed %j',
		(header) => {
			expect(hostnameOf(header)).toBeNull();
		},
	);
});

// ── Guard on a bare app ──────────────────────────────────────

const ORIGINS = loopbackOrigins([3000, 5273]);

function guardedApp(): Express {
	const app = express();
	app.use(localRequestGuard({ allowedOrigins: ORIGINS }));
	app.use(express.json());
	app.get('/api/thing', (_req, res) => {
		res.json({ ok: true });
	});
	app.put('/api/thing', (_req, res) => {
		res.json({ ok: true });
	});
	app.post('/api/thing', (_req, res) => {
		res.json({ ok: true });
	});
	app.delete('/api/thing', (_req, res) => {
		res.json({ ok: true });
	});
	return app;
}

describe('localRequestGuard — Host', () => {
	it.each(['127.0.0.1:3000', 'localhost:5273', '[::1]:3000', 'LocalHost:3000'])(
		'allows %s',
		async (host) => {
			const res = await request(guardedApp()).get('/api/thing').set('Host', host);
			expect(res.status).toBe(200);
		},
	);

	it.each([
		'evil.example:3000',
		'127.0.0.1.evil.example',
		'localhost.evil.example:3000',
		'localhost.:3000',
		'2130706433:3000',
		'0.0.0.0:3000',
		'192.168.1.10:3000',
		'',
	])('refuses %j on GET and PUT', async (host) => {
		const app = guardedApp();
		const get = await request(app).get('/api/thing').set('Host', host);
		expect(get.status).toBe(403);
		const put = await request(app).put('/api/thing').set('Host', host).send({});
		expect(put.status).toBe(403);
	});

	it('ignores X-Forwarded-Host', async () => {
		const res = await request(guardedApp())
			.get('/api/thing')
			.set('Host', 'evil.example')
			.set('X-Forwarded-Host', '127.0.0.1:3000');
		expect(res.status).toBe(403);
	});
});

describe('localRequestGuard — Origin', () => {
	it.each(['put', 'post', 'delete'] as const)('refuses a foreign Origin on %s', async (method) => {
		const res = await request(guardedApp())[method]('/api/thing').set('Origin', 'http://evil.example');
		expect(res.status).toBe(403);
	});

	it('refuses Origin: null on a mutation', async () => {
		const res = await request(guardedApp()).post('/api/thing').set('Origin', 'null');
		expect(res.status).toBe(403);
	});

	it('refuses another local port as Origin', async () => {
		const res = await request(guardedApp()).post('/api/thing').set('Origin', 'http://127.0.0.1:8080');
		expect(res.status).toBe(403);
	});

	it.each(ORIGINS)('allows %s on a mutation', async (origin) => {
		const res = await request(guardedApp()).put('/api/thing').set('Origin', origin).send({});
		expect(res.status).toBe(200);
	});

	it('allows a mutation with no Origin (non-browser client)', async () => {
		const res = await request(guardedApp()).put('/api/thing').send({});
		expect(res.status).toBe(200);
	});

	it('does not apply the Origin check to GET', async () => {
		// A cross-origin GET cannot read the response without CORS headers, which
		// the server never sends; the Host and Sec-Fetch-Site checks still apply.
		const res = await request(guardedApp()).get('/api/thing').set('Origin', 'http://evil.example');
		expect(res.status).toBe(200);
	});
});

describe('localRequestGuard — Sec-Fetch-Site', () => {
	it('refuses cross-site on GET', async () => {
		const res = await request(guardedApp()).get('/api/thing').set('Sec-Fetch-Site', 'cross-site');
		expect(res.status).toBe(403);
	});

	it.each(['same-origin', 'same-site', 'none'])('allows %s', async (value) => {
		const res = await request(guardedApp()).get('/api/thing').set('Sec-Fetch-Site', value);
		expect(res.status).toBe(200);
	});
});

// ── Wiring: createApp ────────────────────────────────────────

const SYNTH_SCHEMA = {
	version: '1.0.0',
	types: {
		Alpha: {
			icon: 'circle',
			folder: 'Alphas',
			sections: {
				Vitals: { role: 'meta', fields: { Label: { type: 'text' } } },
			},
		},
	},
};

const SYNTH_CONFIG = { name: 'Guard Test Project', description: 'Fixture', version: '1.0.0' };

describe('createApp', () => {
	let tmpDir: string;
	let app: Express;
	const origLog = console.log;

	beforeEach(async () => {
		console.log = () => {};
		tmpDir = await mkdtemp(join(tmpdir(), 'axiom-forge-test-'));
		await writeFile(join(tmpDir, 'config.json'), JSON.stringify(SYNTH_CONFIG), 'utf-8');
		await writeFile(join(tmpDir, 'schema.json'), JSON.stringify(SYNTH_SCHEMA), 'utf-8');
		await mkdir(join(tmpDir, 'Alphas'), { recursive: true });
		const registry = new ProjectRegistry(join(tmpDir, 'home', 'projects.json'));
		await registry.init({ projectPath: tmpDir });
		app = createApp(registry);
	});

	afterEach(async () => {
		console.log = origLog;
		await rm(tmpDir, { recursive: true, force: true });
	});

	it('serves a local request as before', async () => {
		const res = await request(app).get('/api/config');
		expect(res.status).toBe(200);
		expect(res.body.name).toBe('Guard Test Project');
	});

	it('serves a mutation from the Vite dev origin', async () => {
		const res = await request(app).post('/api/reload').set('Origin', 'http://127.0.0.1:5273');
		expect(res.status).toBe(200);
	});

	it('refuses a rebound Host before routing', async () => {
		const res = await request(app).get('/api/config').set('Host', 'rebind.evil.example:3000');
		expect(res.status).toBe(403);
	});

	it('refuses a foreign Origin on a folio write', async () => {
		const res = await request(app)
			.post('/api/folios/Alphas')
			.set('Origin', 'http://evil.example')
			.send({ title: 'Injected' });
		expect(res.status).toBe(403);
	});

	it('refuses before parsing the body', async () => {
		// Over the 10 MB JSON limit: a parsed body would answer 413, not 403.
		const big = JSON.stringify({ pad: 'x'.repeat(11 * 1024 * 1024) });
		const res = await request(app)
			.put('/api/folios/Alphas/Anything')
			.set('Host', 'evil.example')
			.set('Content-Type', 'application/json')
			.send(big);
		expect(res.status).toBe(403);
	});
});
