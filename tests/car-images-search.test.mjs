/**
 * Car photo, car page link and header search tests.
 *
 * Three things here reach a shopper: the photo URL that spends a CarImages call,
 * the live car page link every result points at, and the vehicles the header
 * search says match. The search and the URL builder are pure functions over the
 * shipped index, so they are exercised without a browser.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { buildCarImageUrl, vehicleImageUrl } from '../src/car-images.ts';
import { decodeIndex } from '../src/codec.ts';
import { matchVehicles, MAX_HEADER_RESULTS, normaliseTerm } from '../src/header-search.ts';
import { previewPageHref } from '../src/preview.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SHIPPED = JSON.parse(readFileSync(`${ROOT}assets/cb-fitment-index.json`, 'utf8'));
const INDEX = decodeIndex(SHIPPED);

// ---------------------------------------------------------------------------
// Car photo URL
// ---------------------------------------------------------------------------

test('a blank CarImages key asks for no photo, so the silhouette shows', () => {
  const base = { make: 'Toyota', model: 'Hilux', year: 2025, key: '' };
  assert.equal(buildCarImageUrl(base), null);
  assert.equal(buildCarImageUrl({ ...base, key: '   ' }), null);
});

test('a key builds the exact front-three-quarter photo URL', () => {
  assert.equal(
    buildCarImageUrl({ make: 'Mazda', model: 'CX-5', year: 2025, key: 'abc123' }),
    'https://carimagesapi.com/image?make=Mazda&model=CX-5&year=2025&view=front34&width=400&format=webp&key=abc123',
  );
});

test('a model name with a space is URL encoded, never sent raw', () => {
  const url = buildCarImageUrl({ make: 'BMW', model: '2 Series', year: 2026, key: 'k-1', width: 320 });
  assert.ok(url !== null);
  assert.equal(url.includes('model=2%20Series'), true);
  assert.equal(url.includes('model=2 Series'), false);
  assert.equal(url.includes('width=320'), true);
  assert.equal(url.endsWith('&key=k-1'), true);
});

test('a car photo is quoted at the newest model year of its fitment', () => {
  const vehicle = INDEX.vehicles.find((entry) => entry.model === 'RAV4');
  assert.ok(vehicle !== undefined);
  const url = vehicleImageUrl(vehicle, 'free-key', 240);
  assert.ok(url !== null);
  assert.equal(url.includes(`year=${String(vehicle.yearTo)}`), true);
  assert.equal(url.includes('width=240'), true);
});

// ---------------------------------------------------------------------------
// Live car page link
// ---------------------------------------------------------------------------

test('every vehicle gets a live car page at /search?car=<id>', () => {
  const vehicle = INDEX.vehicles.find((entry) => entry.make === 'BMW' && entry.model === '2 Series');
  assert.ok(vehicle !== undefined);
  assert.equal(previewPageHref(vehicle), `/search?car=${encodeURIComponent(vehicle.id)}`);
  assert.equal(previewPageHref(vehicle).startsWith('/search?car='), true);
  assert.equal(INDEX.vehicles.every((entry) => previewPageHref(entry).includes(entry.id)), true);
});

// ---------------------------------------------------------------------------
// Header search matching
// ---------------------------------------------------------------------------

test('a short query does not open the dropdown', () => {
  assert.deepEqual(matchVehicles(INDEX, ''), []);
  assert.deepEqual(matchVehicles(INDEX, 't'), []);
  assert.equal(normaliseTerm('  CX-5  '), 'cx 5');
});

test('"Toyota Hilux" returns Hilux fits, newest generation first', () => {
  const matches = matchVehicles(INDEX, 'Toyota Hilux');
  assert.ok(matches.length > 0, 'no Hilux matched');
  assert.ok(matches.length <= MAX_HEADER_RESULTS);
  assert.equal(
    matches.every((vehicle) => vehicle.make === 'Toyota' && vehicle.model === 'Hilux'),
    true,
  );
  const years = matches.map((vehicle) => vehicle.yearTo);
  assert.deepEqual(years, years.slice().sort((a, b) => b - a));
});

test('"BMW 2 Series" returns the two 2 Series generations', () => {
  const matches = matchVehicles(INDEX, 'BMW 2 Series');
  assert.ok(matches.length >= 2);
  assert.equal(
    matches.every((vehicle) => vehicle.make === 'BMW' && vehicle.model === '2 Series'),
    true,
  );
  assert.equal(new Set(matches.map((vehicle) => vehicle.series)).size, matches.length);
});

test('"BYD Atto" returns the Atto models that really exist', () => {
  const matches = matchVehicles(INDEX, 'BYD Atto');
  const models = new Set(matches.map((vehicle) => vehicle.model));
  assert.equal(matches.every((vehicle) => vehicle.make === 'BYD'), true);
  assert.ok(models.has('Atto 3'), 'Atto 3 is missing from its own search');
  assert.ok(models.size >= 2);
});

test('a year word filters the model-year range instead of matching text', () => {
  const matches = matchVehicles(INDEX, 'RAV4 2021');
  assert.ok(matches.length > 0);
  for (const vehicle of matches) {
    assert.equal(vehicle.model, 'RAV4');
    assert.ok(vehicle.yearFrom <= 2021 && vehicle.yearTo >= 2021, `${vehicle.label} was not on sale in 2021`);
  }
  assert.ok(matches.some((vehicle) => vehicle.series === 'XA50'), 'the 2021 RAV4 is missing');
});

test('a hyphenated model matches with or without the hyphen', () => {
  const withHyphen = matchVehicles(INDEX, 'Mazda CX-5');
  const withoutHyphen = matchVehicles(INDEX, 'Mazda CX 5');
  assert.ok(withHyphen.length > 0);
  assert.deepEqual(
    withHyphen.map((vehicle) => vehicle.id),
    withoutHyphen.map((vehicle) => vehicle.id),
  );
});

test('a query that matches nothing returns an empty list, never a wrong car', () => {
  assert.deepEqual(matchVehicles(INDEX, 'Toyota Hilux 1975'), []);
  assert.deepEqual(matchVehicles(INDEX, 'zzzz'), []);
});
