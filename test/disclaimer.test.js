import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const words = s => s.replace(/<[^>]*>|[#*]/g, ' ').replace(/\s+/g, ' ').trim();

test('the disclaimer in the app is the same as DISCLAIMER.md', () => {
  const app = read('index.html').match(/<details class="terms"[^>]*>([\s\S]*?)<\/details>/)[1];
  assert.equal(words(app), words(read('DISCLAIMER.md')));
});
