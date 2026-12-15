import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

const rootDir = import.meta.dirname;

export default defineConfig(({command}) => {
  return {
    base: command === 'build' ? '/digital-health-link-center/' : '/',
    plugins: [
      react(),
      tailwindcss(),
      // Inject public runtime config (Apps Script Web App URL & Google OAuth Web Client ID)
      // from Vite / GitHub Actions Repository Variables when index.html placeholders are empty.
      {
        name: 'inject-public-runtime-config',
        transformIndexHtml(html: string): string {
          const apiUrl = String(process.env.VITE_APPS_SCRIPT_API_URL || '').trim();
          const clientId = String(process.env.VITE_GOOGLE_CLIENT_ID || '').trim();
          let out = html;
          if (apiUrl) {
            out = out.replace(
              "const APPS_SCRIPT_API_URL = '';",
              `const APPS_SCRIPT_API_URL = ${JSON.stringify(apiUrl)};`,
            );
          }
          if (clientId) {
            out = out.replace(
              "const GOOGLE_CLIENT_ID = '';",
              `const GOOGLE_CLIENT_ID = ${JSON.stringify(clientId)};`,
            );
          }
          return out;
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          const rootNoJekyll = path.resolve(rootDir, '.nojekyll');
          if (fs.existsSync(distDir) && fs.existsSync(rootNoJekyll)) {
            fs.copyFileSync(rootNoJekyll, path.resolve(distDir, '.nojekyll'));
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
