import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

test('WebKit range thumb is vertically centered on the 4px track', () => {
  assert.match(css, /\.seek-bar::-webkit-slider-runnable-track\s*\{[^}]*height:\s*4px;/s);
  assert.match(css, /\.seek-bar::-webkit-slider-thumb,\s*\.vol-bar::-webkit-slider-thumb\s*\{[^}]*width:\s*12px;[^}]*height:\s*12px;[^}]*margin-top:\s*-4px;/s);
});
