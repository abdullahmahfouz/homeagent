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

test('mergeListingData adds the model fields to the search facts, matching ids as text', () => {
  const tool = [{ id: 1, address: '12 Oak St', price: 500000, image: 'i.jpg', sqft: 1500, lat: 30, lng: -97 }];
  const merged = mergeListingData([{ id: '1', score: 90, why: 'Close in.', walkScore: 70, commute: null }], tool);
  assert.deepEqual(merged, [{ ...tool[0], score: 90, why: 'Close in.', walkScore: 70 }]);
});

test('mergeListingData trusts the search over the model for facts', () => {
  const [l] = mergeListingData([{ id: 1, price: 1, address: 'Wrong', score: 80 }], [{ id: 1, price: 500000, address: '12 Oak St' }]);
  assert.deepEqual(l, { id: 1, price: 500000, address: '12 Oak St', score: 80 });
});

test('mergeListingData keeps the model order, then homes it left out, without repeats', () => {
  const tool = [{ id: 1, price: 1 }, { id: 2, price: 2 }, { id: 3, price: 3 }, { id: 1, price: 1 }];
  assert.deepEqual(mergeListingData([{ id: 3 }, { id: 1 }, { id: 3 }], tool).map(l => l.id), [3, 1, 2]);
});

test('mergeListingData drops ids with no facts behind them but keeps old saved listings', () => {
  assert.deepEqual(mergeListingData([{ id: 'made-up', score: 99 }, null], []), []);
  assert.deepEqual(mergeListingData([{ id: 1, price: 5 }], []), [{ id: 1, price: 5 }]);
});

test('mergeListingData shows the raw search results when the model sent no usable list', () => {
  assert.deepEqual(mergeListingData(null, [{ id: 1 }]), [{ id: 1 }]);
  assert.deepEqual(mergeListingData(null, null), []);
});
