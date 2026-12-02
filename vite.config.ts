import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { renameSync } from 'node:fs';

function vendorChunks(id: string): string | undefined {
  if (id.includes('node_modules')) {
    if (id.includes('lottie-web')) return 'vendor-lottie';
    if (id.includes('@paper-design/shaders')) return 'vendor-shaders';
    if (id.includes('framer-motion')) return 'vendor-motion';
    if (id.includes('lucide-react')) return 'vendor-icons';
    if (id.includes('react-dom') || id.includes('/react/') || id.includes('\\react\\') || id.includes('scheduler')) return 'vendor-react';
    if (id.includes('fflate')) return 'vendor-archive';
  }
  return undefined;
}

function manualChunks(id: string): string | undefined {
  const vendor = vendorChunks(id);
  if (vendor) return vendor;
  if (id.includes('src/features/assistant/remote/') || id.includes('src\\features\\assistant\\remote\\')) return 'assistant-engine';
  return undefined;
}

export default defineConfig(({ mode }) => {
  const mobile = mode === 'android' || mode === 'ios';
  return {
    base: './',
    plugins: [
      react(),
      ...(mobile ? [{
        name: 'mobile-entry',
        apply: 'build' as const,
        closeBundle() {
          renameSync(`dist-${mode}/index.${mode}.html`, `dist-${mode}/index.html`);
        },
      }] : []),
    ],
    server: { host: '127.0.0.1', port: 5174, strictPort: true },
    build: mobile
      ? { outDir: `dist-${mode}`, rollupOptions: { input: `index.${mode}.html`, output: { manualChunks: vendorChunks } } }
      : { outDir: 'dist', rollupOptions: { output: { manualChunks } } },
  };
});
