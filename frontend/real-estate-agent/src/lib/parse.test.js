import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPrice, formatSqft, mergeListingData, parseAgentResponse } from './parse.js';

test('formatPrice', () => {
  assert.equal(formatPrice(0), '—');
  assert.equal(formatPrice(950), '$950');
  assert.equal(formatPrice(635000), '$635K');
  assert.equal(formatPrice(1250000), '$1.25M');
  assert.equal(formatPrice(2000000), '$2M');
});

test('formatSqft formats numbers and numeric strings the same way', () => {
  assert.equal(formatSqft(1500), '1,500');
  assert.equal(formatSqft('1500'), '1,500');
  assert.equal(formatSqft('1,500-2,000'), '1,500');
});

test('formatSqft is empty when the size is unknown', () => {
  for (const v of [null, undefined, 0, '', 'N/A', '0-499', NaN]) assert.equal(formatSqft(v), '');
});

test('parses every block and leaves clean prose', () => {
  const r = parseAgentResponse(
    'Two homes fit.\n<<<LISTINGS:[{"id":"A1"}]>>>\n<<<FOLLOWUPS:["More?","More?"," "]>>>\n<<<MORTGAGE:{"total":2661}>>>'
  );
  assert.equal(r.clean, 'Two homes fit.');
  assert.deepEqual(r.listings, [{ id: 'A1' }]);
  assert.deepEqual(r.followups, ['More?']);
  assert.deepEqual(r.mortgage, { total: 2661 });
});

test('hides a block that is still streaming', () => {
  const r = parseAgentResponse('Found one.\n<<<LISTINGS:[{"id":"A');
  assert.equal(r.clean, 'Found one.');
  assert.equal(r.listings, null);
});

test('invalid JSON in a block is dropped without losing the prose', () => {
  const r = parseAgentResponse('Hi.\n<<<LISTINGS:[{oops}]>>>\n<<<FOLLOWUPS:[oops]>>>\n<<<MORTGAGE:{oops}>>>');
  assert.deepEqual(r, { clean: 'Hi.', listings: null, followups: [], mortgage: null });
});

test('removes prose bullets that repeat a followup', () => {
  const r = parseAgentResponse('Hi.\n* Show condos\n* Near a park\n<<<FOLLOWUPS:["Show condos?"]>>>');
  assert.equal(r.clean, 'Hi.\n* Near a park');
});

test('mergeListingData backfills what the model dropped, matching ids as text', () => {
  const tool = [{ id: 1, image: 'i.jpg', sqft: 1500, lat: 30, lng: -97 }];
  const [merged, unmatched] = mergeListingData([{ id: '1', walkScore: 70 }, { id: '2' }], tool);
  assert.deepEqual(merged, { id: '1', walkScore: 70, image: 'i.jpg', sqft: 1500, lat: 30, lng: -97 });
  assert.deepEqual(unmatched, { id: '2' });
});

test('mergeListingData falls back to whichever side has listings', () => {
  assert.deepEqual(mergeListingData(null, [{ id: 1 }]), [{ id: 1 }]);
  assert.deepEqual(mergeListingData([{ id: 1 }], []), [{ id: 1 }]);
  assert.deepEqual(mergeListingData(null, null), []);
});
