import test from 'node:test';
import assert from 'node:assert/strict';

import { validateSafetyChecklist } from '../src/modules/outages/validators/safety-checklist.validator.js';

const required = { safety_checklist_item_id: 1, is_required: true };
const optional = { safety_checklist_item_id: 2, is_required: false };
const items = [required, optional];
const completed = { safety_checklist_item_id: 1, is_completed: true };

test('a completed required item passes without an optional response', () => {
  assert.deepEqual(validateSafetyChecklist(items, [completed]), []);
});

test('an optional item may be incomplete', () => {
  const response = { safety_checklist_item_id: 2, is_completed: false };
  assert.deepEqual(validateSafetyChecklist(items, [response, completed]), []);
});

test('missing or invalid checklist inputs fail', () => {
  for (const value of [undefined, null, {}, 'invalid']) {
    assert.equal(validateSafetyChecklist(value, [completed]).length, 1);
    assert.equal(validateSafetyChecklist(items, value).length, 1);
  }
  assert.equal(validateSafetyChecklist([], []).length, 1);
});

test('invalid definitions cannot silently make items optional', () => {
  for (const item of [null, {}, { is_required: true }, { ...required, is_required: 'true' }]) {
    assert.equal(validateSafetyChecklist([item], []).length, 1);
  }
});

test('duplicate definitions cannot disagree about whether an item is required', () => {
  const duplicate = { ...required, is_required: false };
  assert.equal(validateSafetyChecklist([required, duplicate], [completed]).length, 1);
});

test('every required item needs a response', () => {
  const second = { ...optional, is_required: true };
  assert.equal(validateSafetyChecklist([required, second], [completed]).length, 1);
  assert.equal(validateSafetyChecklist(items, []).length, 1);
});

test('false does not complete a required item', () => {
  const incomplete = { ...completed, is_completed: false };
  assert.equal(validateSafetyChecklist(items, [incomplete]).length, 1);
});

test('duplicate responses fail even when the same ID uses two representations', () => {
  const duplicate = { ...completed, safety_checklist_item_id: '1' };
  assert.equal(validateSafetyChecklist(items, [completed, completed]).length, 1);
  assert.equal(validateSafetyChecklist(items, [completed, duplicate]).length, 1);
});

test('missing and unknown item references fail even after required items are completed', () => {
  for (const response of [null, { is_completed: true }, { ...completed, safety_checklist_item_id: 3 }]) {
    assert.equal(validateSafetyChecklist(items, [completed, response]).length, 1);
  }
});

test('completion must be boolean even for optional items', () => {
  for (const value of [undefined, null, 'true', 1, [], {}]) {
    const response = { safety_checklist_item_id: 2, is_completed: value };
    assert.equal(validateSafetyChecklist(items, [completed, response]).length, 1);
  }
});

test('large decimal item IDs remain distinct', () => {
  const item = { ...required, safety_checklist_item_id: '9007199254740992' };
  const response = { ...completed, safety_checklist_item_id: '9007199254740993' };
  assert.equal(validateSafetyChecklist([item], [response]).length, 1);
});
