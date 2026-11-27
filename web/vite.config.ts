import { defineConfig } from 'vite'
export default defineConfig({
  esbuild: { legalComments: 'none' },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: { assetFileNames: 'assets/[name]-[hash][extname]' },
    },
  },
})
