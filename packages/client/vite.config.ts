import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
	plugins: [react()],
	server: {
		host: '127.0.0.1',
		// Not Vite's 5173 default: on Windows a second process can bind an
		// already-listening port, so sharing the default with another local
		// Vite project silently routes requests to whichever won the race.
		// DEV_CLIENT_PORT in packages/server/src/app.ts must match.
		port: 5273,
		strictPort: true,
		proxy: {
			'/api': {
				target: 'http://127.0.0.1:3000',
				// Must stay false. The API refuses non-loopback Host headers to
				// defeat DNS rebinding; with true, every proxied request would
				// arrive as 127.0.0.1:3000 and a rebound one would pass.
				changeOrigin: false,
			},
		},
	},
});
