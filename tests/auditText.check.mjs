// Fixture for src/lib/auditText.ts — imports the REAL module.
// Run: node tests/auditText.check.mjs
//
// The Denetim Kaydı screen shows a sentence, not a raw action code. Migration
// 147 added a second kind of row: GUEST_IDENTITY_LOOKUP, written each time
// find_guest_by_identity() hands a guest to someone who typed a TC kimlik or
// passport number. The sentence has to say who was found and by which number.
import './support/alias.mjs';
import { createHarness } from './support/harness.mjs';

const { actionLabel, eventSentence, eventAccent } = await import(
  new URL('../src/lib/auditText.ts', import.meta.url).href
);
const { eq, ok, done } = createHarness('auditText');

const entry = (action, metadata) => ({
  id: 'x',
  user_id: 'u',
  action,
  entity_type: 'guest',
  entity_id: 'g',
  metadata,
  created_at: '2026-10-07T10:00:00Z',
});

// ── the row that existed before: unchanged ──────────────────────────────────
eq(
  eventSentence(entry('GUEST_DECRYPT', { guest_name: 'Ayşe Yılmaz' })),
  'Ayşe Yılmaz adlı misafirin hassas bilgileri (TC kimlik / pasaport) görüntülendi',
  'GUEST_DECRYPT with a name: the sentence it always had',
);
eq(
  eventSentence(entry('GUEST_DECRYPT', null)),
  'Bir misafirin hassas bilgileri görüntülendi',
  'GUEST_DECRYPT without a name: the sentence it always had',
);
eq(actionLabel('GUEST_DECRYPT'), 'Misafir bilgisi görüntüleme', 'GUEST_DECRYPT: filter label unchanged');

// ── the new row ─────────────────────────────────────────────────────────────
eq(actionLabel('GUEST_IDENTITY_LOOKUP'), 'Kimlik numarasıyla misafir arama', 'GUEST_IDENTITY_LOOKUP: a Turkish filter label, not the raw code');

for (const [matched, by] of [
  ['tc', 'TC kimlik numarasıyla'],
  ['passport', 'pasaport numarasıyla'],
  ['tc+passport', 'TC kimlik ve pasaport numarasıyla'],
]) {
  eq(
    eventSentence(entry('GUEST_IDENTITY_LOOKUP', { guest_name: 'Ahmet Genel', matched })),
    `Ahmet Genel adlı misafir ${by} arandı ve bulundu`,
    `GUEST_IDENTITY_LOOKUP (${matched}): names the guest and the number used`,
  );
}
// Nothing readable about which number: the sentence does not invent one.
for (const metadata of [{ guest_name: 'Ahmet Genel' }, { guest_name: 'Ahmet Genel', matched: 'other' }, { guest_name: 'Ahmet Genel', matched: 7 }]) {
  eq(
    eventSentence(entry('GUEST_IDENTITY_LOOKUP', metadata)),
    'Ahmet Genel adlı misafir kimlik numarasıyla arandı ve bulundu',
    `GUEST_IDENTITY_LOOKUP with no readable "matched" (${JSON.stringify(metadata)})`,
  );
}
// No name in the row (never expected, must not break the list).
for (const metadata of [null, undefined, {}, [], 'x', { guest_name: 12 }]) {
  eq(
    eventSentence(entry('GUEST_IDENTITY_LOOKUP', metadata)),
    'Bir misafir kimlik numarasıyla arandı ve bulundu',
    `GUEST_IDENTITY_LOOKUP without a name (${JSON.stringify(metadata)})`,
  );
}
ok(!/GUEST_IDENTITY_LOOKUP/.test(eventSentence(entry('GUEST_IDENTITY_LOOKUP', { guest_name: 'A', matched: 'tc' }))), 'the raw code never reaches the screen');

// Both rows are about identity data: the same accent.
eq(eventAccent('GUEST_IDENTITY_LOOKUP'), eventAccent('GUEST_DECRYPT'), 'identity lookup has the same accent as a card view');
ok(eventAccent('SOMETHING_ELSE') !== eventAccent('GUEST_DECRYPT'), 'other rows keep the neutral accent');

// ── anything unknown falls back to its code, as before ──────────────────────
eq(actionLabel('SOMETHING_ELSE'), 'SOMETHING_ELSE', 'an unknown action: its code is the label');
eq(eventSentence(entry('SOMETHING_ELSE', { guest_name: 'A' })), 'SOMETHING_ELSE', 'an unknown action: its code is the sentence');

done();
