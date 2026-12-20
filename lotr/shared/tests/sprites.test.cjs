'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.resolve(__dirname, '..', '..');
const SPRITES = require(path.join(ROOT, 'shared', 'sprites.js'));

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

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(file) {
  const buf = fs.readFileSync(file);
  assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'not a PNG: ' + file);
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  assert.equal(bitDepth, 8, 'expected 8-bit PNG: ' + file);
  assert.equal(colorType, 6, 'expected RGBA PNG: ' + file);
  assert.equal(interlace, 0, 'expected non-interlaced PNG: ' + file);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const rowBytes = width * bpp;
  assert.equal(raw.length, height * (rowBytes + 1), 'unexpected PNG data length: ' + file);
  const pixels = Buffer.alloc(height * rowBytes);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (rowBytes + 1)];
    const rowStart = y * (rowBytes + 1) + 1;
    const outStart = y * rowBytes;
    const prevStart = (y - 1) * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const value = raw[rowStart + x];
      const left = x >= bpp ? pixels[outStart + x - bpp] : 0;
      const up = y > 0 ? pixels[prevStart + x] : 0;
      const upLeft = y > 0 && x >= bpp ? pixels[prevStart + x - bpp] : 0;
      let result;
      if (filter === 0) result = value;
      else if (filter === 1) result = (value + left) & 255;
      else if (filter === 2) result = (value + up) & 255;
      else if (filter === 3) result = (value + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) result = (value + paeth(left, up, upLeft)) & 255;
      else throw new Error('unknown PNG filter ' + filter + ' in ' + file);
      pixels[outStart + x] = result;
    }
  }
  return { width, height, pixels };
}

test('sprite manifest exposes characters, modes, responding modes, and path helpers', () => {
  assert.deepEqual(SPRITES.characters, ['gandalf', 'sam', 'sauron', 'gollum', 'galadriel']);
  assert.deepEqual(SPRITES.modes, ['idle', 'thinking', 'explaining', 'unsure', 'choice']);
  assert.deepEqual(SPRITES.respondingModes, ['explaining', 'unsure', 'choice']);
  assert.equal(SPRITES.isValidCharacter('gollum'), true);
  assert.equal(SPRITES.isValidCharacter('frodo'), false);
  assert.equal(SPRITES.isValidMode('idle'), true);
  assert.equal(SPRITES.isValidMode('dancing'), false);

  assert.equal(SPRITES.appPath('gollum', 'idle'), '../assets/characters/gollum/idle.png');
  assert.equal(SPRITES.mainFile('gollum', 'idle'), 'assets/characters/gollum/idle.png');
  assert.equal(SPRITES.appPath('frodo', 'idle'), '');
  assert.equal(SPRITES.appPath('gollum', 'dancing'), '');
  assert.equal(SPRITES.mainFile('gollum', 'dancing'), '');

  const paths = SPRITES.allPaths();
  assert.equal(paths.length, 25);
  assert.equal(new Set(paths).size, 25);
});

test('all 25 character sprites exist, are transparent, non-empty, and aligned per character', () => {
  const expected = new Set();
  for (const character of SPRITES.characters) {
    for (const mode of SPRITES.modes) {
      expected.add(path.join(ROOT, 'assets', 'characters', character, mode + '.png'));
    }
  }
  const actual = new Set(walkFiles(path.join(ROOT, 'assets', 'characters')));
  assert.deepEqual([...actual].sort(), [...expected].sort(), 'character sprite folder must contain exactly the 25 expected PNGs');

  for (const character of SPRITES.characters) {
    const sizes = new Set();
    for (const mode of SPRITES.modes) {
      const file = path.join(ROOT, 'assets', 'characters', character, mode + '.png');
      const info = decodePng(file);
      sizes.add(info.width + 'x' + info.height);
      assert.ok(info.width >= 100 && info.width < 500, 'plausible width for ' + character + '/' + mode);
      assert.ok(info.height >= 120 && info.height < 600, 'plausible height for ' + character + '/' + mode);

      const alphaAt = (x, y) => info.pixels[(y * info.width + x) * 4 + 3];
      assert.equal(alphaAt(0, 0), 0, 'transparent top-left corner: ' + character + '/' + mode);
      assert.equal(alphaAt(info.width - 1, 0), 0, 'transparent top-right corner: ' + character + '/' + mode);
      assert.equal(alphaAt(0, info.height - 1), 0, 'transparent bottom-left corner: ' + character + '/' + mode);
      assert.equal(alphaAt(info.width - 1, info.height - 1), 0, 'transparent bottom-right corner: ' + character + '/' + mode);

      let transparent = 0;
      let opaque = 0;
      const total = info.width * info.height;
      for (let i = 3; i < info.pixels.length; i += 4) {
        const alpha = info.pixels[i];
        if (alpha === 0) transparent++;
        if (alpha > 128) opaque++;
      }
      assert.ok(transparent / total > 0.2, 'background should stay transparent for ' + character + '/' + mode);
      assert.ok(opaque / total > 0.05 && opaque / total < 0.95, 'subject should be non-empty and cropped for ' + character + '/' + mode);
    }
    assert.equal(sizes.size, 1, 'all modes for ' + character + ' must share one canvas size');
  }
});

test('sprite state helper maps idle, thinking, and responding modes deterministically', () => {
  const picks = [0, 0.34, 0.67, 0.99, 1];
  let cursor = 0;
  const state = SPRITES.createSpriteState({
    character: 'gollum',
    rng: function () { return picks[cursor++ % picks.length]; }
  });

  assert.deepEqual(state.snapshot(), { character: 'gollum', mode: 'idle', respondingMode: null });
  assert.equal(SPRITES.appPath(state.getCharacter(), state.getMode()), '../assets/characters/gollum/idle.png');

  assert.equal(state.startThinking(), 'thinking');
  assert.equal(state.getMode(), 'thinking');
  assert.equal(state.getRespondingMode(), null);

  const firstPose = state.startResponding();
  assert.ok(SPRITES.respondingModes.includes(firstPose), 'response mode must be one of the three variants');
  assert.equal(state.getMode(), firstPose);
  assert.equal(state.getRespondingMode(), firstPose);
  assert.equal(SPRITES.appPath(state.getCharacter(), state.getMode()), '../assets/characters/gollum/' + firstPose + '.png');

  assert.equal(state.reset(), 'idle');
  assert.equal(state.getMode(), 'idle');
  assert.equal(state.getRespondingMode(), null);

  assert.equal(state.setCharacter('galadriel'), true);
  assert.equal(state.getCharacter(), 'galadriel');
  assert.equal(state.getMode(), 'idle');
  state.startThinking();
  assert.equal(state.setCharacter('sam'), true);
  assert.equal(state.getMode(), 'idle', 'changing character returns to idle');
  assert.equal(state.setCharacter('frodo'), false);
  assert.equal(state.getCharacter(), 'sam');

  const deterministic = SPRITES.createSpriteState({ character: 'sam', rng: function () { return 0.67; } });
  assert.equal(deterministic.startResponding(), 'choice');
  assert.ok(SPRITES.respondingModes.includes(deterministic.startResponding()));

  const reachable = new Set([0, 1 / 3, 2 / 3].map((value) => SPRITES.pickRespondingMode(function () { return value; })));
  assert.deepEqual([...reachable].sort(), [...SPRITES.respondingModes].sort());

  const fallbackCharacter = SPRITES.createSpriteState({ character: 'nope' });
  assert.equal(fallbackCharacter.getCharacter(), 'gandalf');
});
