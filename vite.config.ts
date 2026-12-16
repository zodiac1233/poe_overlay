import { defineConfig } from 'vite';
import path from 'path';

export default defineConfig({
  plugins: [],
  base: './',
  build: {
    outDir: 'dist/renderer',
    rollupOptions: {
      input: {
        itemMarker: path.resolve(__dirname, 'src/renderer/itemMarker.html'),
        overlay: path.resolve(__dirname, 'src/renderer/overlay.html'),
        price: path.resolve(__dirname, 'src/renderer/price.html')
      }
    },
    emptyOutDir: true
  },
  server: {
    port: 5173
  }
});
