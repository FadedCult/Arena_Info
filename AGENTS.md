# figma-make-app

React + Vite + Tailwind CSS project running inside Figma Make.

This file is supplied as project instructions at the start of each task. Do not reread it before opening source.

## Development Server

A Vite development server is **already running** on `$PORT` (default 8443). You don't need to start it manually.

- Preview URL: The user can access the running app through the preview panel
- Hot reload: Changes to source files are reflected immediately

## Project Structure

This is the canonical project structure. Start with task-relevant files below. Only follow imports or inspect other files when required, when a documented path is missing, or when the repository contradicts this guide.

- `src/main.tsx` - React entrypoint; imports `src/index.css` and mounts `src/App.tsx` into the `#root` element
- `src/App.tsx` - Primary application component and the usual starting point for UI work (starts as a minimal stub that can be replaced directly for self-contained prototypes)
- `src/index.css` - Global CSS entrypoint and Tailwind CSS v4 import
- `index.html` - Vite HTML shell containing the `#root` element and loading `src/main.tsx`
- `package.json` - Project dependencies and the Vite build, development, preview, and formatting scripts
- `vite.config.ts` - Vite configuration with React, Tailwind CSS v4, and Figma Make plugins plus the `@` alias for `src`
- `.mise.toml` - Toolchain versions for Node.js and pnpm

## Dependencies

- Runtime: React 19 and React DOM 19
- Styling: Tailwind CSS v4 with the `@tailwindcss/vite` plugin
- Build tooling: Vite 8, TypeScript 5.7, and `@vitejs/plugin-react`
- Formatting: oxfmt

## Styling

This project uses **Tailwind CSS v4** through the `@tailwindcss/vite` plugin configured in `vite.config.ts`. `src/index.css` imports Tailwind with `@import 'tailwindcss';`. Use Tailwind utility classes directly in JSX and put global CSS or Tailwind v4 theme customization in `src/index.css`. This scaffold does not need a Tailwind config file or PostCSS config.

`src/main.tsx` imports `src/index.css`, so global font wiring belongs in `src/index.css`. Keep CSS `@import` statements first, then add any `@font-face` rules and font-family defaults there.

Tailwind emits utility classes in `@layer utilities`, and CSS outside any cascade layer overrides every layer regardless of specificity. Put global element styles, such as resets and defaults for `body`, headings, `button`, or `input`, inside `@layer base { ... }` so utility classes on those elements still apply. Tailwind's Preflight already applies `box-sizing: border-box`, removes default margins, and sets `font: inherit` on form controls, so do not repeat those rules.

## Code quality

- Use double quotes for strings containing apostrophes (`"We're here to help"`), or escape them in single-quoted strings. An unescaped apostrophe in a single-quoted string breaks the build.
- Ensure JSX tags are closed and braces are balanced.
- Export components as default exports.

## Arena Info project notes

This repository is the Arena Info local computer-club management system. The original Figma Make React shell is extended with a Node backend, an Electron desktop wrapper, a Python Windows agent and an optional SmartShell GraphQL integration.

- `npm run dev` starts the local API on `ARENA_PORT` (default `12001`) and Vite on `PORT` (default `12000`). Vite proxies `/api`, `/install` and `/ws` to the API.
- `npm run dev:server` runs only the API. `npm run dev:web` runs only Vite.
- `npm test` runs the Node server tests. `npm run test:agent` runs the Python agent tests.
- `npx tsc --noEmit && npm run build` is the typecheck and production build check.
- `npm run package` builds the web assets and packages the Electron app with electron-builder. The Python agent exe is built separately with `agent/build.ps1` on Windows.
- Runtime ports intentionally stay above `10000`; `17001` is the default. The server increments the port when it is occupied.
- SmartShell is optional. The worker runs in `server/smartshell/worker.mjs`; credentials and tokens are stored through `server/secure-store.mjs`. Never log or return SmartShell passwords or tokens.
- The local hardware metrics are always collected by the Python agent. SmartShell host data is only supplementary and must not overwrite CPU/GPU/fan/disk telemetry.
- The UI is fluid and fills the desktop window (the old 1920x1080 scale transform was removed). PC cards keep a 370 px maximum width in a responsive auto-fill grid; the mobile layout starts at 1280 px. Keep the Figma visual language when editing.

## Runtime gotchas

- Agent file transfers use 64 MB application limits; the WebSocket payload limit is 128 MB in both `server/agent-hub.mjs` and `agent/arena_agent/client.py`. Keep those limits aligned if large transfers change.
- In packaged Electron builds `AGENT_SOURCE_DIR` prefers `process.resourcesPath/agent` (extraResources) over the asar copy so a separately built `agent/dist/ArenaAgent.exe` is served by `/install/agent.exe`.
- The Windows installer creates two tasks: `ArenaInfoAgent` runs the core agent as `SYSTEM` at startup and owns telemetry/files/power/admin WebSocket; `ArenaInfoAgentSession` runs the interactive helper at user logon and owns screen capture/input. The helper talks to the core only over a token-authenticated loopback WebSocket (`127.0.0.1`, default port `17011`, auto-increments if busy). Keep screen/input in the helper so SmartShell relog does not drop the admin connection.
- The installer launches the one-time setup window synchronously before registering tasks. Background/source-fallback launchers use `pythonw.exe`; setup uses `python.exe` so the installer can wait for the user to save the name.
- Remote-screen quality is selectable up to `100%` and FPS up to `60` (UI exposes `30` and `60`). Keep `agent/arena_agent/remote.py::normalize_stream_options` and the UI options aligned.
- `agent/build.ps1` supports offline wheel builds (`-WheelDir`), internal PyPI mirrors (`-PipIndexUrl`, `-PipTrustedHost`) and longer retries. `.github/workflows/build-agent.yml` builds `ArenaAgent.exe` on a Windows runner; downloaded wheels stay in ignored `agent/wheels/`.
- SmartShell phone/password live only in the encrypted secure store. `server/settings-store.mjs` removes legacy `phone`/`password` fields from `settings.json`; do not add them back to settings responses or logs.
- Run `ELECTRON_RUN_AS_NODE=1 release/<platform>/arena-info /tmp/test-asar.mjs` to smoke-test the packaged server without a display.
