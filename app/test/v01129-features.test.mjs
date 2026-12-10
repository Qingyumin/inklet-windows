import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { highlightStyle } from '../../core/document.mjs';
import { speechVoices, speechPitches, speechStopModes, defaultSpeechVoice, defaultSpeechPitch, normalizeSpeechVoice, normalizeSpeechRate, normalizeSpeechPitch } from '../src/speech-options.js';

test('v0.11.29 P0: inklet.js lazy-loads source-editor.js, speech-reader.js, and smart-paste.js out of cold-boot static imports', async () => {
  const inkletSource = await readFile(new URL('../src/inklet.js', import.meta.url), 'utf8');
  const richSource = await readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8');

  // No static top-level imports of heavy CodeMirror / parse5 / SpeechController runtimes
  assert.doesNotMatch(inkletSource, /^import\s+.*from\s+['"]\.\/source-editor\.js['"]/m);
  assert.doesNotMatch(richSource, /^import\s+.*from\s+['"]\.\/source-editor\.js['"]/m);
  assert.doesNotMatch(inkletSource, /^import\s+.*from\s+['"]\.\/speech-reader\.js['"]/m);
  assert.doesNotMatch(inkletSource, /^import\s+.*from\s+['"]\.\/smart-paste\.js['"]/m);

  // Uses LazySourceEditor & dynamic imports
  assert.match(inkletSource, /from\s+['"]\.\/lazy-source-editor\.js['"]/);
  assert.match(inkletSource, /import\(['"]\.\/speech-reader\.js['"]\)/);
  assert.match(inkletSource, /import\(['"]\.\/smart-paste\.js['"]\)/);
});

test('v0.11.29 P0: highlightStyle lives in core/document.mjs and computes rgba highlight color cleanly', () => {
  const styleStr = highlightStyle({ color: 'yellow', opacity: 0.4 });
  assert.match(styleStr, /^background-color:rgba\(\d+,\d+,\d+,0\.4\);border-radius:2px$/);
  const fallback = highlightStyle({ color: 'unknown-color' });
  assert.match(fallback, /^background-color:rgba\(244,206,70,0\.3\);border-radius:2px$/);
});

test('v0.11.29 P0: speech-options.js provides pure voice/rate/pitch presets and normalizers without pulling SpeechController', () => {
  assert.ok(speechVoices.length >= 16);
  assert.ok(speechPitches.length >= 4);
  assert.ok(speechStopModes.length >= 5);
  assert.equal(normalizeSpeechVoice('invalid-voice-id'), defaultSpeechVoice);
  assert.equal(normalizeSpeechRate(1.25), 1.25);
  assert.equal(normalizeSpeechRate(99), 2);
  assert.equal(normalizeSpeechRate('not-a-num'), 1);
  assert.equal(normalizeSpeechPitch('-3Hz'), '-3Hz');
  assert.equal(normalizeSpeechPitch('999Hz'), defaultSpeechPitch);
});

test('v0.11.29 P1: native ExportService.cs and bridge.js support svg and png diagram file export contracts', async () => {
  const csSource = await readFile(new URL('../../native/ExportService.cs', import.meta.url), 'utf8');
  const bridgeSource = await readFile(new URL('../src/bridge.js', import.meta.url), 'utf8');

  assert.match(csSource, /else if \(format == "svg"\)/);
  assert.match(csSource, /else if \(format == "png"\)/);
  assert.match(bridgeSource, /format === 'svg'/);
  assert.match(bridgeSource, /format === 'png'/);
});
