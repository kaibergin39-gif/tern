// Bundle browser-only editing primitives. Tern needs no Node bridge, CDN
// or compiler at runtime. Restrict imports to the pinned editor libraries.
import { rollup } from '@rollup/wasm-node';
import { fileURLToPath } from 'node:url';

const bundle = await rollup({
  input: fileURLToPath(new URL('./editor-libraries.mjs', import.meta.url)),
  plugins: [
    {
      name: 'editor-packages',
      resolveId(name) {
        if (/^(?:orderedmap|prosemirror-[a-z]+)$/.test(name)) return fileURLToPath(import.meta.resolve(name));
      },
    },
  ],
  onwarn(warning, warn) {
    if (warning.code === 'UNRESOLVED_IMPORT') throw Error(warning.message);
    warn(warning);
  },
});
try {
  await bundle.write({
    format: 'iife',
    name: 'TernPM',
    file: fileURLToPath(new URL('../ui/prosemirror.js', import.meta.url)),
    banner: '/* ProseMirror and orderedmap. See notices/editor-licenses.txt. */',
  });
} finally {
  await bundle.close();
}
