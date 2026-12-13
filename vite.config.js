import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // The main file is ~155 KB compressed (mostly React + the Supabase library): fine for phones.
  build: { chunkSizeWarningLimit: 700 },
});
