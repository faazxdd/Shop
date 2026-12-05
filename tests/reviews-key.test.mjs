import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

for (const file of ['reviews.js', 'orders-tracking.js', 'shop-extras.js']) {
  test(`${file} uses the configured publishable key without a legacy Bearer API key`, async () => {
    const source = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.match(source, /var U=SUPABASE_URL;/);
    assert.match(source, /var K=SUPABASE_ANON_KEY;/);
    assert.doesNotMatch(source, /eyJhbGciOiJIUzI1NiIs/);
    assert.doesNotMatch(source, /Authorization\\s*:\\s*['\"]Bearer\\s*['\"]\\s*\\+/);
    assert.match(source, /apikey:K/);
  });
}
