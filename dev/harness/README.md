# Development harness

Runs the plugin's real UI code in a normal browser, against a mocked Obsidian API
(`obsidian-mock.ts`) and a small invented vault built from `test/fixtures`.

```
npm run harness          # builds dev/harness/index.html
```

Open `index.html` in Chromium. `window.H` exposes the plugin, the view and the mock app,
so states can be driven from the console or from Playwright, for example
`H.show("Session 3")` or `H.plugin.toggleSafe()`. The screenshots in `docs/` were taken this way.

The mock covers only what the plugin uses. It is a check on layout and behaviour,
not a substitute for testing inside Obsidian.
