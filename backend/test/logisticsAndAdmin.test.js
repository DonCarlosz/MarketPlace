import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizePhone,
  formatWhatsAppDigits,
  sanitizePartnerPayload,
  serializePublicPartner,
  buildLogisticsCardSnapshot,
  evaluatePartnerMatch,
} from '../src/services/logisticsService.js';
import { authorize } from '../src/middleware/auth.js';

test('sanitizePhone and formatWhatsAppDigits normalize Nigerian phone numbers', () => {
  assert.equal(sanitizePhone('0803 123 4567; DROP TABLE'), '0803 123 4567');
  assert.equal(formatWhatsAppDigits('0803 123 4567'), '2348031234567');
  assert.equal(formatWhatsAppDigits('+234 803 123 4567'), '2348031234567');
  assert.equal(formatWhatsAppDigits('123'), '');
});

test('sanitizePartnerPayload validates required fields and normalizes geography & routes', () => {
  const bad = sanitizePartnerPayload({ name: '', baseState: 'Atlantis', contacts: { phone: '12' } });
  assert.ok(bad.errors.length >= 2);
  assert.equal(bad.data, null);

  const unsafeAvatar = sanitizePartnerPayload({
    name: 'Swift Dispatch',
    baseState: 'Lagos',
    contacts: { phone: '08031234567' },
    avatar: 'javascript:alert(1)',
  });
  assert.ok(unsafeAvatar.errors.some((e) => /logo|photo|url/i.test(e)));

  const ok = sanitizePartnerPayload({
    name: 'Benin Express Riders',
    contactPerson: 'Musa',
    baseState: 'Edo State',
    baseCity: 'Benin City',
    serviceScope: 'both',
    contacts: { phone: '0803 555 0199', officeAddress: 'Ring Road Park, Benin' },
    vehicleTypes: ['bike', 'van', 'spaceship'],
    routes: [{ fromState: 'Edo', fromCity: 'Benin', toState: 'Lagos State', toCity: 'Iyana Ipaja', eta: 'Same day' }],
    internalNotes: 'Verified ID on file',
  });

  assert.equal(ok.errors.length, 0);
  assert.equal(ok.data.baseState, 'Edo');
  assert.deepEqual(ok.data.vehicleTypes, ['bike', 'van']);
  assert.ok(ok.data.travelStates.includes('Lagos'));
  assert.equal(ok.data.routes.length, 1);
  assert.equal(ok.data.routes[0].toState, 'Lagos');
});

test('serializePublicPartner and buildLogisticsCardSnapshot strip private admin fields', () => {
  const rawDoc = {
    _id: '507f1f77bcf86cd799439011',
    name: 'Delta Waybill',
    contactPerson: 'Chidi',
    baseState: 'Delta',
    baseCity: 'Warri',
    serviceScope: 'interstate',
    contacts: { phone: '08091112222', officeAddress: 'Effurun Park' },
    vehicleTypes: ['bus-waybill'],
    internalNotes: 'SECRET OWNER NOTE DO NOT EXPOSE',
    createdBy: '507f1f77bcf86cd799439012',
    updatedBy: '507f1f77bcf86cd799439012',
    verifiedBy: '507f1f77bcf86cd799439012',
  };

  const pub = serializePublicPartner(rawDoc);
  assert.equal('internalNotes' in pub, false);
  assert.equal('createdBy' in pub, false);
  assert.equal('updatedBy' in pub, false);
  assert.equal('verifiedBy' in pub, false);
  assert.equal(pub.contacts.phone, '08091112222');

  const card = buildLogisticsCardSnapshot(rawDoc);
  assert.equal(card.partnerId, '507f1f77bcf86cd799439011');
  assert.equal(card.phone, '08091112222');
  assert.equal('internalNotes' in card, false);
});

test('evaluatePartnerMatch ranks local city matches and inter-state corridors accurately', () => {
  const localBenin = {
    name: 'Benin Bike Dispatch',
    serviceScope: 'local',
    baseState: 'Edo',
    baseCity: 'Benin City',
    coverageAreas: ['Ugbowo', 'Ring Road'],
    travelStates: [],
    nationwide: false,
    routes: [],
    vehicleTypes: ['bike'],
    isFeatured: false,
    priority: 0,
  };

  const directCorridor = {
    name: 'Edo-Lagos Waybill',
    serviceScope: 'interstate',
    baseState: 'Edo',
    baseCity: 'Benin City',
    coverageAreas: [],
    travelStates: ['Lagos', 'Ogun'],
    nationwide: false,
    routes: [{ fromState: 'Edo', toState: 'Lagos', eta: 'Same day' }],
    vehicleTypes: ['van', 'bus-waybill'],
    isFeatured: false,
    priority: 0,
  };

  const nationwideAgent = {
    name: 'NaijaWide Cargo',
    serviceScope: 'both',
    baseState: 'FCT',
    baseCity: 'Abuja',
    coverageAreas: [],
    travelStates: [],
    nationwide: true,
    routes: [],
    vehicleTypes: ['van', 'truck'],
    isFeatured: false,
    priority: 0,
  };

  // 1. Inter-state corridor Edo -> Lagos: local bike excluded, direct route beats generic nationwide
  const localInter = evaluatePartnerMatch(localBenin, { pickupState: 'Edo', destinationState: 'Lagos' });
  const directInter = evaluatePartnerMatch(directCorridor, { pickupState: 'Edo', destinationState: 'Lagos' });
  const wideInter = evaluatePartnerMatch(nationwideAgent, { pickupState: 'Edo', destinationState: 'Lagos' });

  assert.equal(localInter.matched, false);
  assert.equal(directInter.matched, true);
  assert.equal(wideInter.matched, true);
  assert.ok(directInter.score > wideInter.score);

  // 2. Local pickup in Benin City: local bike matches and ranks above nationwide
  const localHit = evaluatePartnerMatch(localBenin, { pickupState: 'Edo', pickupCity: 'Ugbowo' });
  const wideLocal = evaluatePartnerMatch(nationwideAgent, { pickupState: 'Edo', pickupCity: 'Ugbowo' });
  assert.equal(localHit.matched, true);
  assert.equal(wideLocal.matched, true);
  assert.ok(localHit.score > wideLocal.score);

  // 3. Vehicle filter
  assert.equal(evaluatePartnerMatch(localBenin, { vehicle: 'van' }).matched, false);
  assert.equal(evaluatePartnerMatch(directCorridor, { vehicle: 'van' }).matched, true);
});

test('authorize middleware enforces strict admin-only access on /api/admin', () => {
  const mw = authorize('admin');

  const run = (user) => {
    let statusCode = 200;
    let body = null;
    let calledNext = false;
    const req = { user };
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(payload) {
        body = payload;
        return this;
      },
    };
    mw(req, res, () => {
      calledNext = true;
    });
    return { statusCode, body, calledNext };
  };

  assert.equal(run(null).statusCode, 403);
  assert.equal(run({ role: 'user' }).statusCode, 403);
  assert.equal(run({ role: 'moderator' }).statusCode, 403);
  const ok = run({ role: 'admin' });
  assert.equal(ok.calledNext, true);
  assert.equal(ok.statusCode, 200);
});

test('adminRoutes and logisticsRoutes resolve all backend module imports cleanly', async () => {
  const [adminMod, logisticsMod] = await Promise.all([
    import('../src/routes/adminRoutes.js'),
    import('../src/routes/logisticsRoutes.js'),
  ]);
  assert.equal(typeof adminMod.default, 'function');
  assert.equal(typeof logisticsMod.default, 'function');
});

test('evaluatePartnerMatch isolates towns/LGAs inside large states (e.g. Delta -> Abraka vs Asaba)', () => {
  const abrakaRider = {
    name: 'Abraka Dispatch',
    serviceScope: 'both',
    baseState: 'Delta',
    baseLga: 'Ethiope East',
    baseCity: 'Abraka',
    coverageAreas: ['Abraka', 'Eku', 'Obiaruku'],
    travelStates: ['Lagos', 'Edo'],
    nationwide: false,
    routes: [{ fromState: 'Delta', fromCity: 'Abraka', toState: 'Lagos', toCity: 'Ikeja' }],
    vehicleTypes: ['bike', 'van'],
    isFeatured: false,
    priority: 0,
  };

  const asabaRider = {
    name: 'Asaba Express',
    serviceScope: 'both',
    baseState: 'Delta',
    baseLga: 'Oshimili South',
    baseCity: 'Asaba',
    coverageAreas: ['Asaba', 'Okpanam'],
    travelStates: ['Lagos'],
    nationwide: false,
    routes: [{ fromState: 'Delta', fromCity: 'Asaba', toState: 'Lagos', toCity: 'Ikeja' }],
    vehicleTypes: ['bike', 'van'],
    isFeatured: false,
    priority: 0,
  };

  // Strict directory area filter (Delta + Abraka): hides Asaba-only rider
  assert.equal(
    evaluatePartnerMatch(abrakaRider, { pickupState: 'Delta', pickupCity: 'Abraka', strictArea: true }).matched,
    true
  );
  assert.equal(
    evaluatePartnerMatch(asabaRider, { pickupState: 'Delta', pickupCity: 'Abraka', strictArea: true }).matched,
    false
  );

  // Selecting Ethiope East LGA matches Abraka rider and hides Asaba rider
  assert.equal(
    evaluatePartnerMatch(abrakaRider, { pickupState: 'Delta', pickupCity: 'Ethiope East', strictArea: true }).matched,
    true
  );
  assert.equal(
    evaluatePartnerMatch(asabaRider, { pickupState: 'Delta', pickupCity: 'Ethiope East', strictArea: true }).matched,
    false
  );

  // Listing sheet fallback (strictArea: false): Abraka ranks higher than Asaba
  const abrakaSheet = evaluatePartnerMatch(abrakaRider, {
    pickupState: 'Delta',
    pickupLga: 'Ethiope East',
    pickupCity: 'Abraka',
  });
  const asabaSheet = evaluatePartnerMatch(asabaRider, {
    pickupState: 'Delta',
    pickupLga: 'Ethiope East',
    pickupCity: 'Abraka',
  });
  assert.equal(abrakaSheet.matched, true);
  assert.equal(asabaSheet.matched, true);
  assert.ok(abrakaSheet.score > asabaSheet.score);

  // Inter-state Delta (Abraka) -> Lagos boosts Abraka pickup agent above Asaba agent
  const abrakaInterstate = evaluatePartnerMatch(abrakaRider, {
    pickupState: 'Delta',
    pickupCity: 'Abraka',
    destinationState: 'Lagos',
    strictArea: true,
  });
  const asabaInterstate = evaluatePartnerMatch(asabaRider, {
    pickupState: 'Delta',
    pickupCity: 'Abraka',
    destinationState: 'Lagos',
    strictArea: true,
  });
  assert.equal(abrakaInterstate.matched, true);
  assert.equal(asabaInterstate.matched, true);
  assert.ok(abrakaInterstate.score > asabaInterstate.score);
});


