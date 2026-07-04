# Plan: Simplify `script.js` for Readability

## Goal
Refactor `script.js` with minimal changes to improve clarity and readability without altering behavior or structure.

---

## Changes

### 1. Extract magic numbers into named constants
Move hard-coded numeric values to well-named `const` declarations at the top of the config section.

| Value | Constant Name | Where Used |
|---|---|---|
| `40` | `DESKTOP_PADDING` | `centerTerminalShell`, `getViewportBounds` offset |
| `80` | `MIN_ON_SCREEN_PX` | `ensureTerminalOnScreen`, drag clamp |
| `14` | `WALLPAPER_CELL_DIVISOR` | `renderDesktopWallpaper` |
| `150` | `WALLPAPER_DEBOUNCE_MS` | Resize listener |
| `0.75` | `WALLPAPER_VARIANCE` | `renderDesktopWallpaper` |
| `35` | Already `TITLE_BAR_HEIGHT` — keep as-is |

### 2. Hoist static command map out of `resolveCommand`
The `commands` object inside `resolveCommand` is rebuilt on every invocation. Extract it to a module-level `const COMMAND_MAP` so the function body is leaner:

```js
const COMMAND_MAP = {
  help: { text: COMMAND_HELP, outputStyle: 'normal' },
  whoami: { text: 'guest', outputStyle: 'normal' },
  date: { text: '', outputStyle: 'normal' },            // generated at runtime
  neofetch: { html: NEOFETCH_BANNER_HTML, outputStyle: 'normal' },
};
```

### 3. Rename `style` property to `outputStyle`
Inside command result objects, `style` shadows the DOM `HTMLElement.style`. Rename to `outputStyle` and update `applyResponseStyle` and references accordingly.

### 4. Add brief JSDoc to key functions
Add one-line `/** ... */` comments above the most important functions:
- `resolveCommand`
- `runTerminalCommand`
- `openTerminal`
- `centerTerminalShell`

### 5. Clarify `rawInput` vs `command` in `runTerminalCommand`
Add a short inline comment explaining that `command` is the trimmed form used for resolution, while `rawInput` is the original user input echoed in the terminal history.

### 6. Move `desktopWallpaperResizeTimer` declaration closer to its function
Currently the timer variable is declared in the wallpaper section but separated from `renderDesktopWallpaper`. Move it inside `initDesktopWallpaper` or right above `renderDesktopWallpaper`.

---

## What stays the same
- All function signatures and public behavior
- Terminal open/close/drag logic
- Command set and output
- Mobile vs desktop detection
- Wallpaper rendering pipeline
- Initialization order

---

## Impact
- **Zero behavioral changes** — purely cosmetic
- **~10 lines** of net change
- Improves skimmability and maintainability
