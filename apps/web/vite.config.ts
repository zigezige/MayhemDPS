import { defineConfig } from 'vite'; import react from '@vitejs/plugin-react'; import tailwindcss from '@tailwindcss/vite';
import { sgpLocalSyncPlugin } from '@mayhemdps/sgp-cli/vite-plugin';
export default defineConfig({
  plugins: [react(), tailwindcss(), sgpLocalSyncPlugin()],
  server: {
    proxy: {
      '^/api/(auth|admin|sync|team|players|me|teammates|health)(/|[?]|$)': {
        target: process.env.VITE_API_TARGET || 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
});
