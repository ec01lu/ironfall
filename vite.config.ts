import { defineConfig } from 'vite';

// Relative base so the build runs from any sub-path (GitHub Pages project site,
// itch.io zip) as well as from the root of a static server.
export default defineConfig({
  base: './',
});
