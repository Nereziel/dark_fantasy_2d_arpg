// MIT — standalone opt-in playtest build, served separately from the game.
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  base: './',
  publicDir: false,
  build: {
    outDir: 'dist-region-playtest',
    rolldownOptions: { input: fileURLToPath(new URL('./region-playtest.html', import.meta.url)) }
  }
});
