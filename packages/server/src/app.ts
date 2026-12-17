import express from 'express';
import type { Express } from 'express';
import { localRequestGuard, loopbackOrigins } from './localGuard.js';
import type { ProjectRegistry } from './projectRegistry.js';
import { mountApi } from './routes/index.js';

/** Port the API listens on. */
export const API_PORT = 3000;

/**
 * Port of the Vite dev server (`packages/client/vite.config.ts`), whose page
 * calls the API through its `/api` proxy. Keep the two in step.
 */
export const DEV_CLIENT_PORT = 5273;

/**
 * The Express app with its middleware in the order that matters, and every
 * route, without a listener — so tests can drive it directly.
 */
export function createApp(registry: ProjectRegistry): Express {
	const app = express();
	// Before any body parser, so a refused request's body is never read.
	app.use(localRequestGuard({ allowedOrigins: loopbackOrigins([API_PORT, DEV_CLIENT_PORT]) }));
	// express.json() defaults to 100 kB, which a long prose folio passes; the
	// save then fails with a 413. Match the cover-image upload limit instead.
	app.use(express.json({ limit: '10mb' }));
	mountApi(app, registry);
	return app;
}
