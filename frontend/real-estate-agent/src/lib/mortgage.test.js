import test from 'node:test';
import assert from 'node:assert/strict';
import { calcMortgage } from './mortgage.js';

// The same figures as backend/tests/test_tools.py, so the two stay in step.
test('known value', () => {
  const r = calcMortgage(500000, 20, 30, 7);
  assert.equal(r.principal, 400000);
  assert.equal(r.monthlyPI, 2661);
  assert.equal(r.pmi, 0);
});

test('adds PMI below 20% down', () => {
  assert.equal(calcMortgage(500000, 10, 30, 7).pmi, 300);
});

test('a zero or near-zero rate is principal over months', () => {
  assert.equal(calcMortgage(450000, 20, 30, 0).monthlyPI, 1000);
  assert.equal(calcMortgage(450000, 20, 30, 1e-15).monthlyPI, 1000);
});

test('a term that is not positive has no payment', () => {
  assert.equal(calcMortgage(500000, 20, 0, 7), null);
  assert.equal(calcMortgage(500000, 20, -5, 0), null);
});
