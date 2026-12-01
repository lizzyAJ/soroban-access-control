/**
 * Offline tests for event-topic helpers: decodeEventTopicName, countEventsByTopic.
 * Run with: node --test test/event-topics.test.mjs
 * No network calls; no real keys on disk.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { xdr, Keypair, Address } from '@stellar/stellar-sdk';
import { decodeEventTopicName, countEventsByTopic } from '../lib.mjs';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Encode a ScVal to base64 XDR (the shape produced by getEvents.topic[0]).
 * This is exactly the round-trip the harness performs.
 */
function b64(scval) {
  return scval.toXDR('base64');
}

/** Make an event-shaped object (matches the raw getEvents response shape). */
function makeEv(topicVals) {
  return { topic: topicVals.map((v) => b64(v)) };
}

// ---------------------------------------------------------------------------
// decodeEventTopicName
// ---------------------------------------------------------------------------

describe('decodeEventTopicName', () => {
  test('a base64-XDR symbol decodes to a plain string', () => {
    const encoded = b64(xdr.ScVal.scvSymbol('ac_role_g'));
    const result = decodeEventTopicName(encoded);
    // Regression: sym() on a decoded ScVal returns Buffer in this SDK; the
    // helper must convert it so the result is a JS string, not a Buffer.
    assert.equal(typeof result, 'string', 'must return a string, not a Buffer');
    assert.equal(result, 'ac_role_g');
  });

  test('result is strictly equal to a string literal (not a Buffer)', () => {
    // This is the core regression test for the C9 bug.
    // If decodeEventTopicName returned a Buffer, this strict-equal would fail.
    const encoded = b64(xdr.ScVal.scvSymbol('ac_paused'));
    const result = decodeEventTopicName(encoded);
    assert.ok(result === 'ac_paused', 'Buffer === string is always false; must be a real string');
    assert.ok(!(result instanceof Buffer), 'must not be a Buffer');
  });

  test('a non-symbol ScVal returns null', () => {
    const encoded = b64(xdr.ScVal.scvU32(42));
    assert.equal(decodeEventTopicName(encoded), null);
  });

  test('an address ScVal returns null', () => {
    const kp = Keypair.random();
    const encoded = b64(new Address(kp.publicKey()).toScVal());
    assert.equal(decodeEventTopicName(encoded), null);
  });

  test('a boolean ScVal returns null', () => {
    assert.equal(decodeEventTopicName(b64(xdr.ScVal.scvBool(true))), null);
  });

  test('garbage base64 returns null without throwing', () => {
    assert.equal(decodeEventTopicName('not-valid-base64!!!'), null);
  });

  test('empty string returns null', () => {
    assert.equal(decodeEventTopicName(''), null);
  });

  test('null input returns null', () => {
    assert.equal(decodeEventTopicName(null), null);
  });

  test('every documented event topic decodes correctly', () => {
    const topics = [
      'ac_role_g', 'ac_role_r', 'ac_renoun', 'ac_adm_s',
      'ac_paused', 'ac_unpaus', 'ac_own_s', 'ac_own_a', 'ac_own_c',
      'value_set',
    ];
    for (const topic of topics) {
      const encoded = b64(xdr.ScVal.scvSymbol(topic));
      const result = decodeEventTopicName(encoded);
      assert.equal(result, topic, `topic ${topic} must round-trip`);
      assert.equal(typeof result, 'string', `topic ${topic} must be a string`);
    }
  });
});

// ---------------------------------------------------------------------------
// countEventsByTopic
// ---------------------------------------------------------------------------

describe('countEventsByTopic', () => {
  test('returns a Map', () => {
    const result = countEventsByTopic([]);
    assert.ok(result instanceof Map);
  });

  test('empty event list returns empty Map', () => {
    const result = countEventsByTopic([]);
    assert.equal(result.size, 0);
  });

  test('null/undefined returns empty Map', () => {
    assert.equal(countEventsByTopic(null).size, 0);
    assert.equal(countEventsByTopic(undefined).size, 0);
  });

  test('counts repeated symbol topics correctly', () => {
    const events = [
      makeEv([xdr.ScVal.scvSymbol('ac_role_g')]),
      makeEv([xdr.ScVal.scvSymbol('ac_role_g')]),
      makeEv([xdr.ScVal.scvSymbol('ac_role_g')]),
      makeEv([xdr.ScVal.scvSymbol('ac_paused')]),
    ];
    const counts = countEventsByTopic(events);
    assert.equal(counts.get('ac_role_g'), 3);
    assert.equal(counts.get('ac_paused'), 1);
    assert.equal(counts.size, 2);
  });

  test('single ac_paused event produces count 1', () => {
    const events = [makeEv([xdr.ScVal.scvSymbol('ac_paused')])];
    const counts = countEventsByTopic(events);
    assert.equal(counts.get('ac_paused'), 1);
  });

  test('non-symbol first topics are skipped', () => {
    const events = [
      makeEv([xdr.ScVal.scvU32(99)]),
      makeEv([xdr.ScVal.scvBool(false)]),
      makeEv([xdr.ScVal.scvSymbol('ac_role_g')]),
    ];
    const counts = countEventsByTopic(events);
    assert.equal(counts.size, 1);
    assert.equal(counts.get('ac_role_g'), 1);
  });

  test('events with no topic array are skipped', () => {
    const events = [
      { topic: [] },
      { topic: null },
      {},
      makeEv([xdr.ScVal.scvSymbol('value_set')]),
    ];
    const counts = countEventsByTopic(events);
    assert.equal(counts.size, 1);
    assert.equal(counts.get('value_set'), 1);
  });

  test('all topics produce string keys, never Buffer keys', () => {
    const events = [
      makeEv([xdr.ScVal.scvSymbol('ac_role_g')]),
      makeEv([xdr.ScVal.scvSymbol('ac_paused')]),
      makeEv([xdr.ScVal.scvSymbol('ac_unpaus')]),
    ];
    const counts = countEventsByTopic(events);
    for (const key of counts.keys()) {
      assert.equal(typeof key, 'string', `key "${key}" must be a string, not a Buffer`);
      assert.ok(!(key instanceof Buffer), 'key must not be a Buffer');
    }
  });

  test('a mix of all documented topics counts correctly', () => {
    const topics = [
      'ac_role_g', 'ac_role_g', 'ac_role_g',  // 3
      'ac_role_r',                               // 1
      'ac_renoun',                               // 1
      'ac_adm_s', 'ac_adm_s',                   // 2
      'ac_paused', 'ac_paused',                  // 2
      'ac_unpaus', 'ac_unpaus',                  // 2
      'ac_own_s', 'ac_own_s',                    // 2
      'ac_own_a',                                // 1
      'value_set', 'value_set', 'value_set',     // 3
    ];
    const events = topics.map((t) => makeEv([xdr.ScVal.scvSymbol(t)]));
    const counts = countEventsByTopic(events);
    assert.equal(counts.get('ac_role_g'), 3);
    assert.equal(counts.get('ac_role_r'), 1);
    assert.equal(counts.get('ac_renoun'), 1);
    assert.equal(counts.get('ac_adm_s'), 2);
    assert.equal(counts.get('ac_paused'), 2);
    assert.equal(counts.get('ac_unpaus'), 2);
    assert.equal(counts.get('ac_own_s'), 2);
    assert.equal(counts.get('ac_own_a'), 1);
    assert.equal(counts.get('ac_own_c'), undefined); // zero — not present
    assert.equal(counts.get('value_set'), 3);
  });

  test('second topics beyond topic[0] are ignored', () => {
    // The first topic is the event name; the rest are arguments.
    // Only the first topic should be counted.
    const events = [
      {
        topic: [
          b64(xdr.ScVal.scvSymbol('ac_role_g')),
          b64(xdr.ScVal.scvSymbol('operator')),
          b64(new Address(Keypair.random().publicKey()).toScVal()),
        ],
      },
    ];
    const counts = countEventsByTopic(events);
    assert.equal(counts.get('ac_role_g'), 1);
    assert.equal(counts.get('operator'), undefined);
  });
});
