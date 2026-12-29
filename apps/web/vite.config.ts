import { defineConfig } from 'vite'; import react from '@vitejs/plugin-react'; import tailwindcss from '@tailwindcss/vite';
import { sgpLocalSyncPlugin } from '@mayhemdps/sgp-cli/vite-plugin';
export default defineConfig({plugins:[react(),tailwindcss(),sgpLocalSyncPlugin()]});
