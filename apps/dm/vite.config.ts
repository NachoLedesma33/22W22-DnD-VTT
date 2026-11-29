import { defineConfig, type PreviewServer } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { compression } from 'vite-plugin-compression2'
import { createReadStream, existsSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'

/**
 * El proxy hacia el backend: `/api` y el WebSocket del POV.
 *
 * Es lo que hace que el backend **no** tenga que exponerse: el unico que
 * escucha en la red es el frontend, que reenvia. Por eso el tunel del
 * playtest apunta al frontend y no al backend (el plan del playtest remoto).
 */
/**
 * Los hostnames que el servidor acepta.
 *
 * Vite (5.4+) tiene un "host check" que responde **403** a cualquier host que
 * no sea localhost: sin esto, el túnel del playtest remoto (que entra con el
 * hostname del túnel, no con localhost) recibe 403 y el jugador no ve la
 * pantalla ✗.
 *
 * Se listan los de los túneles gratis. Cuando tengas dominio propio, agregá
 * acá el tuyo (una línea).
 */
// Hosts permitidos: true = cualquier host (necesario para Tailscale Funnel,
// cuyo hostname no matchea sufijos conocidos).

/**
 * El backend al que se proxya el API.
 *
 * `ROLEITO_BACKEND` lo permite moverlo (otro puerto, otro host). Sirve para
 * levantar dos instancias (por ejemplo, una con el build de produccion y
 * otra con el dev server) sin tocar el codigo.
 */
const BACKEND = process.env.ROLEITO_BACKEND ?? 'http://localhost:8000';

const MIME: Record<string, string> = {
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
}

function precompressedPreview() {
  return {
    name: 'precompressed-preview',
    configurePreviewServer(server: PreviewServer) {
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next()
        const url = (req.url || '').split('?')[0]
        const ext = path.extname(url)
        if (!MIME[ext]) return next()
        const accept = String(req.headers['accept-encoding'] || '')
        const outDir = path.resolve(server.config.build.outDir)
        const file = path.join(outDir, url.replace(/^\//, ''))
        const enc = accept.includes('br') && existsSync(`${file}.br`) ? 'br' : accept.includes('gzip') && existsSync(`${file}.gz`) ? 'gzip' : null
        if (!enc) return next()
        res.setHeader('Content-Encoding', enc)
        res.setHeader('Content-Type', MIME[ext])
        res.setHeader('Vary', 'Accept-Encoding')
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        if (req.method === 'HEAD') { res.statusCode = 200; res.end(); return }
        createReadStream(`${file}.${enc}`).pipe(res)
      })
    },
  }
}

const apiProxy = {
  '/api': {
    target: BACKEND,
    changeOrigin: true,
    ws: true,
  },
}

export default defineConfig({
  plugins: [
    react(),
    compression({ algorithms: ['gzip', 'brotliCompress'], threshold: 1024 }),
    precompressedPreview(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@core': path.resolve(__dirname, '../../core'),
    },
  },
  build: {
    modulePreload: {
      // Avoid forcing heavy 3D/UI chunks on first paint; route-level lazy imports load them.
      resolveDependencies(_filename, deps) {
        return deps.filter((d) => !/(three-vendor|ui-vendor|SceneRenderer)/.test(d));
      },
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('three') || id.includes('@react-three') || id.includes('three.quarks')) return 'three-vendor';
          if (id.includes('react-dom') || id.includes('react-router') || id.includes('/react/')) return 'react-vendor';
          if (id.includes('i18next') || id.includes('react-i18next')) return 'i18n-vendor';
          if (id.includes('@radix-ui') || id.includes('lucide-react') || id.includes('motion') || id.includes('sonner') || id.includes('cmdk')) return 'ui-vendor';
        },
      },
    },
  },
  server: {
    host: true,
    port: 5173,
    allowedHosts: true,
    proxy: apiProxy,
  },
  // El build de produccion (`npm run build` + `npm run serve:prod`): sirve los
  // bundles y proxya el API igual que el dev server. Para jugar por un tunel
  // hay que usar ESTE, no el dev server: vite manda cientos de modulos sin
  // bundlear y la primera carga por un tunel seria de minutos.
  preview: {
    host: true,
    port: 5173,
    allowedHosts: true,
    proxy: apiProxy,
  },
})
