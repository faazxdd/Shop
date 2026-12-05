import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('guest review requests use the configured publishable key without a Bearer API key', async () => {
  const source = await readFile(new URL('../reviews.js', import.meta.url), 'utf8');
  assert.match(source, /var U=SUPABASE_URL;/);
  assert.match(source, /var K=SUPABASE_ANON_KEY;/);
  assert.doesNotMatch(source, /eyJhbGciOiJIUzI1NiIs/);
  assert.doesNotMatch(source, /Authorization\s*:\s*['"]Bearer\s*['"]/);
  assert.match(source, /apikey:K/);
});