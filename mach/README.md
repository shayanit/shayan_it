# The Machiavelli Index

A single-page leaderboard ranking the world's most ruthlessly calculating political figures each week.

## How to Run

Because the page uses `fetch()` to load `list.json`, it **must be served over HTTP** — opening `index.html` directly via `file://` will not work.

### Option 1: Python (built-in)

```bash
# From the project directory
python -m http.server 8000
```

Then open http://localhost:8000 in your browser.

### Option 2: VS Code Live Server

Install the **Live Server** extension, right-click `index.html`, and select **Open with Live Server**.

### Option 3: Node.js

```bash
npx serve .
```

## Project Structure

```
├── index.html      # Page structure + inline JavaScript
├── styles.css      # Dark/evil theme styles
├── list.json       # Weekly data (the leaderboard entries)
└── README.md       # This file
```

## Data Format

The `list.json` file contains an array of entries, each with:

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | Figure's name |
| `country` | string | Country of origin |
| `headline_context` | string | Weekly rationale |
| `scores.deception` | number (0–100) | Deception score |
| `scores.power_seeking` | number (0–100) | Power-seeking score |
| `scores.ruthlessness` | number (0–100) | Ruthlessness score |
| `machiavelli_index` | number (0–100) | Composite index |

## Disclaimer

Satirical analytical exercise. Scores are illustrative, not factual assessments.
