import inertia from '@inertiajs/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

import laravel from 'laravel-vite-plugin';
import { defineConfig, lazyPlugins, type Plugin, type Rolldown } from 'vite-plus';

const WORLD_ENTRY = 'resources/js/world/main.ts';
const WORLD_VIEW = 'resources/views/world.html';

/**
 * Writes the world's view as a static `build/index.html`, so Vercel serves the valley without the Rust
 * server awake. The Rust view stays the one source of the markup: its `vite()` call becomes the
 * built tags, and any other template syntax fails the build rather than ship unrendered.
 */
function staticWorld(): Plugin {
    let base = '/';
    return {
        name: 'wildspace:static-world',
        apply: (_, { command, isSsrBuild }) => command === 'build' && !isSsrBuild,
        configResolved(config) {
            base = config.base;
        },
        generateBundle(_, bundle) {
            const view = readFileSync(WORLD_VIEW, 'utf8');
            const call = new RegExp(String.raw`\{\{\s*vite\(\s*"${WORLD_ENTRY}"\s*\)\s*\}\}`);
            if (!call.test(view)) this.error(`${WORLD_VIEW} no longer loads ${WORLD_ENTRY} with vite()`);
            const html = view.replace(call, () => worldTags(bundle, base));
            if (/\{[{%#]/.test(html)) this.error(`${WORLD_VIEW} has template syntax the static page can't render`);
            this.emitFile({ type: 'asset', fileName: 'index.html', source: html });
        },
    };
}

/** The tags laravel's `vite()` renders for the world entry: its stylesheets, its preloads, then the entry. */
function worldTags(bundle: Rolldown.OutputBundle, base: string): string {
    const chunks = Object.values(bundle).filter((file): file is Rolldown.OutputChunk => file.type === 'chunk');
    const entry = chunks.find((chunk) => chunk.isEntry && chunk.facadeModuleId?.endsWith(WORLD_ENTRY));
    if (!entry) throw new Error(`the build has no chunk for ${WORLD_ENTRY}`);
    const imports = new Set<string>();
    const css = new Set<string>();
    const visit = (chunk: Rolldown.OutputChunk) => {
        chunk.viteMetadata?.importedCss.forEach((file) => css.add(file));
        for (const name of chunk.imports) {
            if (imports.has(name)) continue;
            imports.add(name);
            const imported = bundle[name];
            if (imported?.type === 'chunk') visit(imported);
        }
    };
    visit(entry);
    return [
        ...[...css].map((file) => `<link rel="stylesheet" href="${base}${file}">`),
        ...[...imports].map((file) => `<link rel="modulepreload" href="${base}${file}">`),
        `<script type="module" src="${base}${entry.fileName}"></script>`,
    ].join('\n        ');
}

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
            input: ['resources/js/app.tsx', WORLD_ENTRY],
            refresh: ['resources/views/**'],
            // The Rust server uses HTTP by default.
            detectTls: false,
        }),
        inertia(),
        react(),
        tailwindcss(),
        staticWorld(),
    ]),
    build: {
        // The three chunk is the WebGL renderer and its animation system (about 600 kB, 150 kB gzipped) and has no
        // smaller split, so the limit sits just above it: any chunk past 620 kB, three after an upgrade included,
        // still warns.
        chunkSizeWarningLimit: 620,
        rolldownOptions: {
            output: {
                // three is most of the world bundle and changes far less often than the world code, so it gets
                // its own long-cached chunk. Its add-ons stay out of it, so one loaded later (the model loader)
                // isn't fetched up front with the renderer.
                codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three[\\/](?!examples[\\/])/ }] },
            },
        },
    },
    server: {
        host: 'localhost',
        // The app writes to storage/ and Cargo to target/: neither is a change to the frontend.
        watch: { ignored: ['**/storage/**', '**/target/**'] },
    },
});
