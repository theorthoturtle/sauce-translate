# Chat Translate (Sauce for Zwift mod)

Translates Zwift chat inside Sauce's Chat window. Plain JavaScript and CSS, no build step or dependencies.
`README.md` is the user documentation and ships in the release zip.

| File | Role |
|---|---|
| `manifest.json` | Sauce mod manifest; holds the version |
| `chat-translate.js` | Everything: translation, language badges, name protection, title-bar menu |
| `chat-translate.css` | Styles |
| `chat-translate-x.y.z.zip` | Release package: one `chat-translate/` folder with the js, css, manifest, README and LICENSE |

## Repo copy and installed copy

Sauce doesn't load this folder. It loads `Documents\SauceMods\chat-translate` (Mac: `~/Documents/SauceMods/chat-translate`).
Before editing, compare the version in both `manifest.json` files and start from the newer one. The repo's loose files,
the installed copy and the newest zip should all match after a release.

## Behavior to keep

- Rider names are never translated, and are swapped for placeholders before any text leaves the computer. Send nothing
  but the message text.
- Google Translate's public endpoint comes first, MyMemory is the fallback. If both fail, the original message stays.
- Clicking a translated message switches between translation and original.
- If any of this changes, update the Privacy section of `README.md`.

## Making a change

1. Bump `version` in `manifest.json`; update `README.md` if behavior changed.
2. Syntax-check with `node --check chat-translate.js`. There is no automated test suite.
3. Test in Sauce: quit it completely and reopen it. Mods are read only at startup, so closing the Chat window isn't enough.
4. Build the new zip with the layout above.
