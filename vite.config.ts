import { defineConfig } from 'vite';
import { pwa, sceneFiles } from './tools/pwa.ts';
export default defineConfig({
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  define: { __SCENE_FILES__: JSON.stringify(sceneFiles()) },
  plugins: [pwa()],
});
