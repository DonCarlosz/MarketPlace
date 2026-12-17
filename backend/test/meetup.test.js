import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeMeetupInput,
  parseScheduledFor,
  meetupStatusOf,
  canRespondToMeetup,
  canCheckIn,
  buildArrivalText,
  isFollowUpDue,
  FOLLOW_UP_AFTER_MS,
} from '../src/services/meetupService.js';

const NOW = new Date('2026-12-17T12:00:00Z');
const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const proposal = (meetup = {}) => ({ messageType: 'meetup_proposal', sender: A, meetup });

test('meetup input is whitelisted: no smuggled status or arrivals, safe map links only', () => {
  const m = sanitizeMeetupInput(
    {
      spotName: '  Ikeja City Mall  ',
      address: 'Obafemi Awolowo Way',
      mapUrl: 'javascript:alert(1)',
      lat: '6.61',
      lng: 3.35,
      status: 'accepted',
      arrivals: [{ user: B }],
      scheduledFor: '2026-12-18T14:00:00Z',
    },
    NOW
  );
  assert.equal(m.spotName, 'Ikeja City Mall');
  assert.equal(m.status, 'proposed');
  assert.deepEqual(m.arrivals, []);
  assert.equal(m.mapUrl, '');
  assert.equal(m.lat, 6.61);
  assert.equal(m.scheduledFor.toISOString(), '2026-12-18T14:00:00.000Z');
  assert.equal(sanitizeMeetupInput({ spotName: 'x', mapUrl: 'https://maps.google.com/?q=1' }, NOW).mapUrl, 'https://maps.google.com/?q=1');
});

test('scheduled time must be sensible (not long past, at most 60 days ahead)', () => {
  assert.equal(parseScheduledFor('nonsense', NOW), null);
  assert.equal(parseScheduledFor('2026-12-10T10:00:00Z', NOW), null);
  assert.equal(parseScheduledFor('2027-06-01T10:00:00Z', NOW), null);
  assert.ok(parseScheduledFor('2026-12-17T13:00:00Z', NOW));
});

test('legacy proposals count as proposed; only the receiver answers, once', () => {
  assert.equal(meetupStatusOf({}), 'proposed');
  assert.equal(meetupStatusOf({ status: 'accepted' }), 'accepted');
  assert.deepEqual(canRespondToMeetup(proposal(), B), { ok: true });
  assert.equal(canRespondToMeetup(proposal(), A).code, 'own_proposal');
  assert.equal(canRespondToMeetup(proposal({ status: 'declined' }), B).code, 'already_answered');
  assert.equal(canRespondToMeetup({ messageType: 'text' }, B).code, 'not_found');
});

test('check in: accepted meetups only, once per person, both sides allowed', () => {
  assert.equal(canCheckIn(proposal(), A).code, 'not_accepted');
  const accepted = proposal({ status: 'accepted', arrivals: [{ user: A, arrivedAt: NOW }] });
  assert.equal(canCheckIn(accepted, A).code, 'already_arrived');
  assert.deepEqual(canCheckIn(accepted, B), { ok: true });
  assert.equal(buildArrivalText('Ada', { spotName: 'Ikeja City Mall' }), 'Ada has arrived at Ikeja City Mall');
  assert.equal(buildArrivalText('', {}), 'Your contact has arrived at the meetup spot');
});

test('follow-up is due after an arrival or an hour past the scheduled time', () => {
  assert.equal(isFollowUpDue({ status: 'proposed', arrivals: [{ user: A }] }, NOW), false);
  assert.equal(isFollowUpDue({ status: 'accepted' }, NOW), false);
  assert.equal(isFollowUpDue({ status: 'accepted', arrivals: [{ user: A, arrivedAt: NOW }] }, NOW), true);
  const at = new Date(NOW.getTime() - FOLLOW_UP_AFTER_MS + 60000);
  assert.equal(isFollowUpDue({ status: 'accepted', scheduledFor: at }, NOW), false);
  assert.equal(isFollowUpDue({ status: 'accepted', scheduledFor: new Date(NOW.getTime() - FOLLOW_UP_AFTER_MS) }, NOW), true);
});
