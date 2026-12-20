'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const APPS = ['riddles-in-the-dark', 'mirror-of-galadriel', 'ask-the-fellowship'];

function walkFiles(dir, out) {
  out = out || [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function collectKeys(value, keys, seen) {
  seen = seen || new Set();
  if (!value || typeof value !== 'object' || seen.has(value)) return keys;
  seen.add(value);
  for (const key of Object.keys(value)) {
    keys.add(key);
    collectKeys(value[key], keys, seen);
  }
  return keys;
}

test('external URLs are limited to the pinned Gemma fallback runtime', () => {
  const files = [];
  walkFiles(path.join(ROOT, 'shared'), files);
  for (const app of APPS) walkFiles(path.join(ROOT, app), files);
  files.push(path.join(ROOT, 'index.html'));
  const allowedFiles = new Set([
    path.join(ROOT, 'shared', 'gemma-fallback.js'),
    path.join(ROOT, 'shared', 'gemma-worker.js')
  ]);
  const allowedUrl = 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm';
  const urlPattern = /https?:\/\/[^\s'"`]+/gi;
  for (const file of files) {
    if (!/\.(html|css|js|cjs|json)$/i.test(file)) continue;
    if (file.includes(path.sep + 'tests' + path.sep)) continue;
    const matches = read(file).match(urlPattern) || [];
    if (allowedFiles.has(file)) {
      assert.ok(matches.length > 0, path.relative(ROOT, file) + ' should contain the pinned CDN URL');
      for (const url of matches) {
        assert.equal(url, allowedUrl, 'unexpected external URL in ' + path.relative(ROOT, file));
      }
    } else {
      assert.deepEqual(matches, [], 'external URL found in ' + path.relative(ROOT, file));
    }
  }
});

test('all three app pages share the same skeleton, stylesheet order, and script order', () => {
  const expectedCss = ['../shared/theme.css', '../shared/nano-game.css', 'style.css'];
  const expectedScripts = [
    '../shared/sprites.js',
    '../shared/narrator.js',
    '../shared/gemma-fallback.js',
    '../shared/nano-ui.js',
    '../shared/streamer.js',
    '../shared/nano-game.js',
    'js/content.js',
    'js/logic.js',
    'js/app.js'
  ];

  for (const app of APPS) {
    const dir = path.join(ROOT, app);
    const html = read(path.join(dir, 'index.html'));
    const css = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(css, expectedCss, app + ' stylesheet order');
    const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(scripts, expectedScripts, app + ' script order');
    assert.match(html, /class="game-back"[^>]*href="\.\.\/index\.html"/, app + ' must have a back link');
    assert.match(html, /<div id="gameRoot"><\/div>/, app + ' must have a mount root');
    assert.match(html, /<body class="game-body">/, app + ' must use the full-viewport game body');

    for (const file of ['js/content.js', 'js/logic.js', 'js/app.js', 'style.css']) {
      assert.ok(fs.existsSync(path.join(dir, file)), app + ' missing ' + file);
    }
    assert.equal(fs.existsSync(path.join(dir, 'js', 'game.js')), false, app + ' must not keep old js/game.js');
    assert.equal(fs.existsSync(path.join(dir, 'tests', 'game.test.cjs')), false, app + ' must not keep old tests/game.test.cjs');
    assert.ok(fs.existsSync(path.join(dir, 'tests', 'logic.test.cjs')), app + ' must have tests/logic.test.cjs');
  }
});

test('hub uses transparent idle character art and no old sheet sprite CSS', () => {
  const html = read(path.join(ROOT, 'index.html'));
  assert.match(html, /src="assets\/characters\/gollum\/idle\.png"/);
  assert.match(html, /src="assets\/characters\/galadriel\/idle\.png"/);
  assert.match(html, /src="assets\/characters\/gandalf\/idle\.png"/);
  assert.equal(html.includes('assets/sprites/'), false);
  assert.equal(html.includes('tale-sprite'), false);
  assert.equal(html.includes('@keyframes gollum-idle'), false);
  assert.equal(html.includes('@keyframes galadriel-idle'), false);
  assert.equal(/written fallbacks?/i.test(html), false);
});

test('legacy apps, old art folders, sheets, and source images are gone', () => {
  for (const rel of [
    'story',
    'frodos-burden',
    'red-book-of-westmarch',
    'gollum-pixel-art',
    'separated-7oweq',
    'assets/fellowship',
    'assets/sprites',
    '7oweq.jpg'
  ]) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), false, 'legacy path should be removed: ' + rel);
  }
  const rootEntries = fs.readdirSync(ROOT);
  assert.deepEqual(rootEntries.filter((name) => /^Gemini_Generated_Image_/.test(name)), [], 'old source sheets must be removed');
  assert.deepEqual(rootEntries.filter((name) => /-sheet\.png$/.test(name)), [], 'old sprite sheets must be removed');

  const activeFiles = [];
  walkFiles(path.join(ROOT, 'shared'), activeFiles);
  for (const app of APPS) walkFiles(path.join(ROOT, app), activeFiles);
  activeFiles.push(path.join(ROOT, 'index.html'));
  for (const file of activeFiles) {
    if (!/\.(html|css|js|cjs)$/i.test(file)) continue;
    if (file.includes(path.sep + 'tests' + path.sep)) continue;
    const text = read(file);
    assert.equal(text.includes('assets/sprites'), false, 'old sprites path in ' + path.relative(ROOT, file));
    assert.equal(text.includes('assets/fellowship'), false, 'old fellowship path in ' + path.relative(ROOT, file));
    assert.equal(/-sheet\.png/.test(text), false, 'old sheet filename in ' + path.relative(ROOT, file));
  }
});

test('character art folder contains exactly the 25 extracted transparent sprites', () => {
  const characters = ['gandalf', 'sam', 'sauron', 'gollum', 'galadriel'];
  const modes = ['idle', 'thinking', 'explaining', 'unsure', 'choice'];
  const expected = new Set();
  for (const character of characters) {
    for (const mode of modes) {
      expected.add(path.join(ROOT, 'assets', 'characters', character, mode + '.png'));
    }
  }
  const actual = walkFiles(path.join(ROOT, 'assets', 'characters'));
  assert.deepEqual(actual.map((f) => path.normalize(f)).sort(), [...expected].map((f) => path.normalize(f)).sort());
  for (const file of actual) {
    const stat = fs.statSync(file);
    assert.ok(stat.size > 1000, 'sprite should not be empty: ' + file);
  }
});

test('active app content has no fallback, hint-heuristic, counsel, frame, or gallery fields', () => {
  const contents = [
    require(path.join(ROOT, 'riddles-in-the-dark', 'js', 'content.js')),
    require(path.join(ROOT, 'mirror-of-galadriel', 'js', 'content.js')),
    require(path.join(ROOT, 'ask-the-fellowship', 'js', 'content.js'))
  ];
  const forbidden = new Set(['fallback', 'fallbackLines', 'fallbackVisions', 'fallbacks', 'counsel', 'frames', 'seeds', 'hint']);
  for (const content of contents) {
    const keys = collectKeys(content, new Set());
    for (const key of keys) {
      assert.equal(/fallback/i.test(key), false, 'fallback field remains: ' + key);
      assert.equal(forbidden.has(key), false, 'removed content field remains: ' + key);
    }
  }

  const mirrorFiles = [
    path.join(ROOT, 'mirror-of-galadriel', 'js', 'app.js'),
    path.join(ROOT, 'mirror-of-galadriel', 'js', 'logic.js'),
    path.join(ROOT, 'mirror-of-galadriel', 'js', 'content.js')
  ];
  const mirrorText = mirrorFiles.map(read).join('\n');
  assert.equal(/localStorage|sessionStorage|createVisionStore|fallbackVisions|gallery/i.test(mirrorText), false, 'Mirror must not keep gallery storage or fallbacks');

  const riddlesText = [
    path.join(ROOT, 'riddles-in-the-dark', 'js', 'app.js'),
    path.join(ROOT, 'riddles-in-the-dark', 'js', 'logic.js'),
    path.join(ROOT, 'riddles-in-the-dark', 'js', 'content.js')
  ].map(read).join('\n');
  assert.equal(/fallbackLines|looksLikeHintRequest|game\.hint\(/i.test(riddlesText), false, 'Riddles must not keep fallback or hint-heuristic code');

  const fellowshipText = [
    path.join(ROOT, 'ask-the-fellowship', 'js', 'app.js'),
    path.join(ROOT, 'ask-the-fellowship', 'js', 'logic.js'),
    path.join(ROOT, 'ask-the-fellowship', 'js', 'content.js')
  ].map(read).join('\n');
  assert.equal(/fallbackFor|fallbacks|counsel:\s*'|frames\s*:/i.test(fellowshipText), false, 'Fellowship must not keep fallback or counsel content');

  const narratorText = read(path.join(ROOT, 'shared', 'narrator.js'));
  assert.match(narratorText, /LOTR_GEMMA_FALLBACK/, 'narrator should integrate the shared Gemma fallback');
  const gemmaFallbackText = read(path.join(ROOT, 'shared', 'gemma-fallback.js'));
  assert.match(gemmaFallbackText, /gemma3-1b-it-q4f16_1-MLC/);
  assert.match(gemmaFallbackText, /web-llm@0\.2\.89/);
  assert.match(gemmaFallbackText, /context_window_size:\s*CONTEXT_WINDOW/);
  const nanoUiText = read(path.join(ROOT, 'shared', 'nano-ui.js'));
  assert.equal(/mountNanoPill/.test(nanoUiText), false, 'old pill API must be removed');
  const themeText = read(path.join(ROOT, 'shared', 'theme.css'));
  assert.equal(/\.nano-pill/.test(themeText), false, 'old pill styles must be removed');
});
