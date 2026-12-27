import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  BUNDLED_FONT_FAMILY,
  FONT_METRICS,
  ICON_SYMBOLS,
  createSvgIconElement,
  findMissingGlyphs,
  hasGlyph,
  measureTextWidth,
  resolvePalette,
  wrapTextLines,
} from './index.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '../..');

test('bundled Lato fonts and OFL license are present locally', () => {
  const fontsDir = path.join(__dirname, 'fonts');
  for (const file of [
    'Lato-Regular.ttf',
    'Lato-Medium.ttf',
    'Lato-Semibold.ttf',
    'Lato-Bold.ttf',
    'OFL-1.1.txt',
  ]) {
    const full = path.join(fontsDir, file);
    assert.equal(fs.existsSync(full), true, `Missing bundled font file: ${file}`);
    assert.ok(fs.statSync(full).size > 1000, `Font file too small: ${file}`);
  }
  assert.equal(BUNDLED_FONT_FAMILY, 'Lato');
});

test('font metrics measure and wrap text deterministically', () => {
  assert.equal(FONT_METRICS[400].unitsPerEm, 2000);
  const w12 = measureTextWidth('Connect power cable', 12, 400);
  const w24 = measureTextWidth('Connect power cable', 24, 400);
  assert.ok(w12 > 50);
  assert.ok(Math.abs(w24 - w12 * 2) < 0.01);

  const lines = wrapTextLines(
    'Unplug the router for 30 seconds before pressing the reset button.',
    12,
    400,
    120,
  );
  assert.ok(lines.length >= 3);
  for (const line of lines) {
    assert.ok(measureTextWidth(line, 12, 400) <= 120.01, `Line overflowed: ${line}`);
  }

  assert.equal(hasGlyph('A'), true);
  assert.equal(hasGlyph('Ω'), true);
  assert.equal(hasGlyph('→'), true);
  assert.deepEqual(findMissingGlyphs('Step 1: 24V → 5V'), []);
});

test('warning, caution, and info icons have distinct grayscale shapes', () => {
  assert.equal(ICON_SYMBOLS.warning.primitives[0]?.tag, 'path'); // triangle
  assert.equal(ICON_SYMBOLS.caution.primitives[0]?.tag, 'polygon'); // octagon
  assert.equal(ICON_SYMBOLS.info.primitives[0]?.tag, 'circle'); // circle
  assert.ok(Object.keys(ICON_SYMBOLS).length >= 20);
  assert.equal(resolvePalette('pine').accent, '#315f54');
});

test('createSvgIconElement builds safe SVG without innerHTML', () => {
  const created: string[] = [];
  const makeNode = (tag: string): any => {
    created.push(tag);
    const attrs = new Map<string, string>();
    const children: any[] = [];
    return {
      tagName: tag,
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      getAttribute: (k: string) => attrs.get(k) ?? null,
      appendChild: (c: any) => { children.push(c); return c; },
      children,
    };
  };
  const mockDoc = { createElementNS: (_ns: string, tag: string) => makeNode(tag) } as unknown as Document;
  const svg = createSvgIconElement(mockDoc, 'warning', { size: 24, ariaLabel: 'Warning' }) as any;
  assert.equal(svg.getAttribute('viewBox'), '0 0 24 24');
  assert.equal(svg.getAttribute('aria-label'), 'Warning');
  assert.ok(svg.children.length >= 3);
  assert.ok(created.includes('svg'));
});

test('distinct original launcher assets cover all platforms with no framework branding', () => {
  const iconsDir = path.join(APP_ROOT, 'src-tauri/icons');
  const requiredFiles = [
    '32x32.png',
    '128x128.png',
    '128x128@2x.png',
    'icon.png',
    'icon.ico',
    'icon.icns',
    'Square30x30Logo.png',
    'Square44x44Logo.png',
    'Square71x71Logo.png',
    'Square89x89Logo.png',
    'Square107x107Logo.png',
    'Square142x142Logo.png',
    'Square150x150Logo.png',
    'Square284x284Logo.png',
    'Square310x310Logo.png',
    'StoreLogo.png',
    'android/mipmap-mdpi/ic_launcher.png',
    'android/mipmap-hdpi/ic_launcher.png',
    'android/mipmap-xhdpi/ic_launcher.png',
    'android/mipmap-xxhdpi/ic_launcher.png',
    'android/mipmap-xxxhdpi/ic_launcher.png',
    'android/mipmap-xxxhdpi/ic_launcher_round.png',
    'android/mipmap-xxxhdpi/ic_launcher_foreground.png',
    'ios/AppIcon-60x60@3x.png',
    'ios/AppIcon-512x512@2x.png',
    'ios/Contents.json',
  ];

  for (const rel of requiredFiles) {
    const full = path.join(iconsDir, rel);
    assert.equal(fs.existsSync(full), true, `Missing launcher asset: ${rel}`);
    const buf = fs.readFileSync(full);
    assert.ok(buf.length > 100, `Empty launcher asset: ${rel}`);
    if (rel.endsWith('.png')) {
      assert.deepEqual(buf.subarray(0, 4), Buffer.from([0x89, 0x50, 0x4e, 0x47]), `Invalid PNG header: ${rel}`);
    } else if (rel.endsWith('.ico')) {
      assert.deepEqual(buf.subarray(0, 4), Buffer.from([0x00, 0x00, 0x01, 0x00]), 'Invalid ICO header');
    } else if (rel.endsWith('.icns')) {
      assert.equal(buf.subarray(0, 4).toString('ascii'), 'icns', 'Invalid ICNS header');
    }
  }

  const designSvg = fs.readFileSync(path.join(APP_ROOT, 'design/app-icon.svg'), 'utf8');
  assert.equal(/tauri/i.test(designSvg), false, 'No framework branding allowed in app-icon.svg');
});
