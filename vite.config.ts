import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.png', 'logo.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'ITADOG SALES',
        short_name: 'ITADOG',
        description: 'ITADOG SALES — Sistema de Força de Vendas Acessórios Pet',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#082956',
        theme_color: '#082956',
        lang: 'pt-BR',
        categories: ['business', 'productivity'],
        icons: [
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icon-512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/apple-touch-icon.png',
            sizes: '180x180',
            type: 'image/png',
          },
        ],
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024, // 4 MB
        // Avisos no celular (push) — ver public/push-sw.js
        importScripts: ['push-sw.js'],
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // Garante que o novo SW tome controle imediatamente em todos os deploys
        skipWaiting: true,
        clientsClaim: true,
        // Não cachear o index.html — sempre buscar do servidor para evitar
        // tela branca após deploy com novos hashes de JS
        navigateFallbackDenylist: [],
        runtimeCaching: [
          {
            // Páginas internas da Central (admin) não ficam guardadas no aparelho
            urlPattern: /^https:\/\/.*\.supabase\.co\/(?!storage\/v1\/.*central\/admin\/|rest\/v1\/central_).*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'supabase-cache',
              networkTimeoutSeconds: 10,
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})
