import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, Plugin} from 'vite';

function suppressHmrPlugin(): Plugin {
  return {
    name: 'suppress-hmr-plugin',
    transform(code, id) {
      if (id.includes('vite/dist/client/client.mjs') && process.env.DISABLE_HMR === 'true') {
        return code
          .replace(
            /createConnection:\s*\(\)\s*=>\s*new WebSocket\([^)]+\)/g,
            'createConnection: () => { const d = new EventTarget(); d.readyState = 1; d.OPEN = 1; d.send = () => {}; d.close = () => {}; return d; }'
          )
          .replace(
            /reject\(\/\* @__PURE__ \*\/ new Error\("WebSocket closed without opened\."\)\);/g,
            'resolve();'
          );
      }
      return null;
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), suppressHmrPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
              { name: 'vendor-audio', test: /node_modules[\\/](tone|standardized-audio-context)[\\/]/ },
              { name: 'vendor-supabase', test: /node_modules[\\/]@supabase[\\/]/ },
              { name: 'vendor-motion', test: /node_modules[\\/](framer-motion|motion-dom|motion-utils)[\\/]/ },
              { name: 'vendor-icons', test: /node_modules[\\/]lucide-react[\\/]/ },
              { name: 'signalsmith-stretch', test: /node_modules[\\/]signalsmith-stretch[\\/]/ },
            ],
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
