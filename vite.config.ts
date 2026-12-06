import inertia from '@inertiajs/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import laravel from 'laravel-vite-plugin';
import { defineConfig, lazyPlugins } from 'vite-plus';

export default defineConfig({
    lint: {
        ignorePatterns: ['public/**', 'bootstrap/ssr/**', 'storage/**', 'target/**'],
        options: { denyWarnings: true, typeAware: true, typeCheck: true },
    },
    fmt: {
        printWidth: 120,
        tabWidth: 4,
        singleQuote: true,
        ignorePatterns: ['**/*.md', 'resources/views/**'],
    },
    plugins: lazyPlugins(() => [
        laravel({
            // app.tsx still serves Inertia's error page; the world is a plain TypeScript entry of its own.
            input: ['resources/js/app.tsx', 'resources/js/world/main.ts'],
            refresh: ['resources/views/**'],
            // The Rust server uses HTTP by default.
            detectTls: false,
        }),
        inertia(),
        react(),
        tailwindcss(),
    ]),
    build: {
        // The three chunk is the WebGL renderer itself (about 580 kB, 145 kB gzipped) and has no smaller split,
        // so the limit sits just above it: any chunk past 600 kB, three after an upgrade included, still warns.
        chunkSizeWarningLimit: 600,
        rolldownOptions: {
            output: {
                // three is most of the world bundle and changes far less often than the world code, so it gets
                // its own long-cached chunk.
                codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }] },
            },
        },
    },
    server: {
        host: 'localhost',
        // The app writes to storage/ and Cargo to target/: neither is a change to the frontend.
        watch: { ignored: ['**/storage/**', '**/target/**'] },
    },
});
