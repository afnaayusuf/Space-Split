/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import pkg from './package.json';
import { readFileSync } from 'node:fs';

/**
 * `virtual:pl-orders`: the works' packing check lists (app/pack/history.json) for the comparison build — each box's
 * size, pieces and weight, and each line's description, quantity and box — without the customer, the date or the
 * transcriber's notes (they name POs and item codes). Every other build gets none.
 */
function plOrders(mode: string) {
  const id = 'virtual:pl-orders';
  return {
    name: 'pl-orders',
    resolveId: (s: string) => (s === id ? '\0' + id : null),
    load(s: string) {
      if (s !== '\0' + id) return null;
      if (mode !== 'compare') return 'export default [];';
      type Raw = { prn: string; split: string; why?: string; boxes: unknown[]; lines: { sl: number; desc: string; qty: number; uom: string; box: string }[] };
      const all = JSON.parse(new TextDecoder().decode(readFileSync('app/pack/history.json'))) as Raw[];
      const out = all.map((o) => ({ prn: o.prn, split: o.split, why: o.why, boxes: o.boxes, lines: o.lines.map((l) => ({ sl: l.sl, desc: l.desc, qty: l.qty, uom: l.uom, box: l.box })), doubts: [] }));
      return `export default ${JSON.stringify(out)};`;
    },
    transformIndexHtml: (html: string) => (mode === 'compare' ? html.replace(/<title>[^<]*<\/title>/, '<title>WaveForce · packing lists</title>') : html),
  };
}

// The build is one self-contained HTML file, so the app can be copied to any PC
// and opened by double-click, or served from any static web host. `public/`
// adds the offline worker and web manifest for the hosted copy. The source is
// in app/; src/ is the earlier 2-D version (2.2), kept for reference only.
export default defineConfig(({ mode }) => ({
  plugins: [react(), viteSingleFile(), plOrders(mode)],
  define: {
    __ARTIFACT__: JSON.stringify(mode === 'artifact'),
    __COMPARE__: JSON.stringify(mode === 'compare'),
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
  },
  publicDir: mode === 'artifact' ? false : 'public',
  build: {
    outDir: mode === 'artifact' ? 'dist-artifact' : mode === 'compare' ? 'dist-compare' : 'dist',
  },
  test: {
    environment: 'node',
    include: ['app/**/*.test.ts'],
  },
}));
