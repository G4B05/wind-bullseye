import test from 'node:test';
import assert from 'node:assert/strict';
import { shellVersion, stampedVersion } from '../stamp.js';

test('sw.js is stamped for the current files', () => {
  assert.equal(stampedVersion(), shellVersion(), 'App files changed: run `npm run stamp` or installed apps will not see the update.');
});
