import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  NIGERIA_STATES,
  AREA_ALIASES,
  POPULAR_AREAS,
  POPULAR_STATES,
  normalizeStateName,
  normalizeLgaName,
  inferStateLga,
  parseLgaFilter,
  resolvePlace,
  getStateCoordinates,
  formatPlace,
} from '../src/shared/nigeria.js';
import { resolveListingPlace } from '../src/controllers/listingController.js';

const here = path.dirname(fileURLToPath(import.meta.url));

test('dataset has 36 states + FCT and all 774 LGAs', () => {
  assert.equal(NIGERIA_STATES.length, 37);
  assert.equal(NIGERIA_STATES.reduce((n, s) => n + s.lgas.length, 0), 774);
  assert.ok(NIGERIA_STATES.some((s) => s.name === 'FCT'));
  for (const s of NIGERIA_STATES) {
    assert.ok(s.lgas.includes(s.capitalLga), `${s.name} capital LGA`);
    assert.equal(s.coordinates.length, 2);
  }
});

test('every alias and popular area points at a real LGA in its state', () => {
  for (const [alias, [state, lga]] of Object.entries(AREA_ALIASES)) {
    assert.ok(normalizeStateName(state), `state for ${alias}`);
    if (lga !== null) assert.equal(normalizeLgaName(state, lga), lga, `LGA for ${alias}`);
  }
  for (const state of POPULAR_STATES) {
    assert.ok(POPULAR_AREAS[state]?.length, `areas for ${state}`);
    for (const area of POPULAR_AREAS[state]) {
      for (const lga of area.lgas) assert.equal(normalizeLgaName(state, lga), lga);
    }
  }
});

test('state names normalise from common spellings', () => {
  assert.equal(normalizeStateName('abuja'), 'FCT');
  assert.equal(normalizeStateName('Federal Capital Territory'), 'FCT');
  assert.equal(normalizeStateName('Lagos State'), 'Lagos');
  assert.equal(normalizeStateName('akwa-ibom'), 'Akwa Ibom');
  assert.equal(normalizeStateName('nassarawa'), 'Nasarawa');
  assert.equal(normalizeStateName('Atlantis'), null);
  assert.equal(normalizeLgaName('Edo', 'ikpoba-okha'), 'Ikpoba Okha');
  assert.equal(normalizeLgaName('Rivers', 'obio akpor'), 'Obio/Akpor');
});

test('legacy city text infers state and LGA (backwards compatible)', () => {
  assert.deepEqual(inferStateLga({ city: 'Benin' }), { state: 'Edo', lga: 'Oredo' });
  assert.deepEqual(inferStateLga({ city: 'Benin City', neighborhood: 'Ugbowo' }), { state: 'Edo', lga: 'Egor' });
  assert.deepEqual(inferStateLga({ city: 'Abraka' }), { state: 'Delta', lga: 'Ethiope East' });
  assert.deepEqual(inferStateLga({ city: 'Uromi' }), { state: 'Edo', lga: 'Esan North-East' });
  assert.deepEqual(inferStateLga({ city: 'Warri' }), { state: 'Delta', lga: 'Warri South' });
  assert.deepEqual(inferStateLga({ city: 'Port Harcourt' }), { state: 'Rivers', lga: 'Port Harcourt' });
  assert.deepEqual(inferStateLga({ city: 'Ibadan' }), { state: 'Oyo', lga: 'Ibadan North' });
  assert.deepEqual(inferStateLga({ city: 'Kano' }), { state: 'Kano', lga: 'Kano Municipal' });
  assert.deepEqual(inferStateLga({ city: 'Enugu' }), { state: 'Enugu', lga: 'Enugu North' });
  assert.deepEqual(inferStateLga({ city: 'Abuja', neighborhood: 'Kubwa' }), { state: 'FCT', lga: 'Bwari' });
  assert.deepEqual(inferStateLga({ city: 'Lagos', neighborhood: 'Alaba international' }), { state: 'Lagos', lga: 'Ojo' });
  // Generic "Lagos" does not guess an LGA
  assert.deepEqual(inferStateLga({ city: 'Lagos' }), { state: 'Lagos', lga: null });
  assert.deepEqual(inferStateLga({ city: 'Nowhere Town' }), { state: null, lga: null });
});

test('the city decides the state; a neighbourhood from another state cannot move it', () => {
  // Live data has "Benin" listings with neighbourhood "Abraka"
  assert.deepEqual(inferStateLga({ city: 'Benin', neighborhood: 'Abraka' }), { state: 'Edo', lga: 'Oredo' });
});

test('an explicit state disambiguates shared LGA names', () => {
  assert.deepEqual(resolvePlace('Surulere'), { state: 'Lagos', lga: 'Surulere' });
  assert.deepEqual(resolvePlace('Surulere', 'Oyo'), { state: 'Oyo', lga: 'Surulere' });
  assert.deepEqual(inferStateLga({ city: 'Ogbomosho', state: 'oyo' }), { state: 'Oyo', lga: 'Ogbomosho North' });
});

test('LGA filters accept one or several LGAs and drop unknown ones', () => {
  assert.deepEqual(parseLgaFilter('Edo', 'Oredo,egor, Ikpoba-Okha, Fake LGA'), ['Oredo', 'Egor', 'Ikpoba Okha']);
  assert.deepEqual(parseLgaFilter(null, 'Eti Osa'), ['Eti Osa']);
  assert.deepEqual(parseLgaFilter('Lagos', ''), []);
});

test('listing place resolution: explicit picks, inference and coordinates', () => {
  const picked = resolveListingPlace({ city: 'Benin City', state: 'Edo', lga: 'egor' });
  assert.equal(picked.state, 'Edo');
  assert.equal(picked.lga, 'Egor');
  assert.equal(picked.coordinates.length, 2);

  const inferred = resolveListingPlace({ city: 'Abraka' });
  assert.deepEqual([inferred.state, inferred.lga], ['Delta', 'Ethiope East']);

  // Unknown town inside a picked state falls back to the state capital, not Lagos
  const kano = resolveListingPlace({ city: 'Some Village', state: 'Kano' });
  assert.deepEqual(kano.coordinates, getStateCoordinates('Kano'));
  assert.equal(kano.lga, null);

  // Invalid LGA for the state is ignored
  const bad = resolveListingPlace({ city: 'Lagos', state: 'Lagos', lga: 'Oredo' });
  assert.equal(bad.lga, null);

  // Valid GPS wins
  const gps = resolveListingPlace({ city: 'Benin', coordinates: [5.62, 6.34] });
  assert.deepEqual(gps.coordinates, [5.62, 6.34]);
});

test('formatPlace builds a short readable location', () => {
  assert.equal(formatPlace({ city: 'Benin', neighborhood: 'Ugbowo', state: 'Edo', lga: 'Egor' }), 'Ugbowo, Benin, Egor, Edo State');
  assert.equal(formatPlace({ city: 'Abuja', state: 'FCT' }), 'Abuja, FCT Abuja');
});

test('shared nigeria.js and taxonomy.js are identical in backend and frontend', () => {
  for (const file of ['nigeria.js', 'taxonomy.js']) {
    const backend = readFileSync(path.join(here, '../src/shared', file), 'utf8');
    const frontend = readFileSync(path.join(here, '../../frontend/src/shared', file), 'utf8');
    assert.equal(backend, frontend, `${file} drifted between backend and frontend`);
  }
});
