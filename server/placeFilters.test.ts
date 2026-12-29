import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterAndMapNominatimPlaces,
  filterAndMapPhotonFeatures,
  hasForeignCountryHint,
  isNoisePhotonName,
  pickBestNominatimResult,
  pickBestOpenMeteoResult,
} from './placeFilters.ts';

test('hasForeignCountryHint distinguishes Indian vs explicit foreign queries', () => {
  assert.equal(hasForeignCountryHint('Hyderabad'), false);
  assert.equal(hasForeignCountryHint('Goa'), false);
  assert.equal(hasForeignCountryHint('Kochi'), false);
  assert.equal(hasForeignCountryHint('Visakhapatnam'), false);
  assert.equal(hasForeignCountryHint('Tirupati'), false);
  assert.equal(hasForeignCountryHint('Paris, France'), true);
  assert.equal(hasForeignCountryHint('Tokyo'), true);
});

test('pickBestOpenMeteoResult picks Kochi India over Kochi Japan', () => {
  const best = pickBestOpenMeteoResult(
    [
      { name: 'Kochi', country_code: 'JP', population: 332059, latitude: 33.55, longitude: 133.53 },
      { name: 'Kochi', country_code: 'IN', admin1: 'Kerala', population: 633553, latitude: 9.94, longitude: 76.26 },
    ],
    'Kochi'
  );
  assert.equal(best?.country_code, 'IN');
  assert.equal(best?.admin1, 'Kerala');
});

test('pickBestNominatimResult prefers Puducherry city over state centroid', () => {
  const best = pickBestNominatimResult(
    [
      {
        display_name: 'Puducherry, India',
        addresstype: 'state',
        lat: '10.916',
        lon: '79.807',
        importance: 0.72,
        address: { country_code: 'in' },
      },
      {
        display_name: 'Puducherry, Puducherry Taluk, Puducherry, 605001, India',
        addresstype: 'city',
        lat: '11.934',
        lon: '79.831',
        importance: 0.65,
        address: { country_code: 'in', city: 'Puducherry' },
      },
    ],
    'Pondicherry'
  );
  assert.equal(best?.addresstype, 'city');
  assert.equal(best?.lat, '11.934');
});

test('isNoisePhotonName removes college hostels and generic restaurant placeholders', () => {
  assert.equal(isNoisePhotonName('Goa Dental College And Hospital Hostel', 'hotel'), true);
  assert.equal(isNoisePhotonName('Taj Banjara', 'hotel'), false);
  assert.equal(isNoisePhotonName('Restaurant , Jaipur', 'restaurant'), true);
  assert.equal(isNoisePhotonName('Shadab Hotel', 'restaurant'), false);
  assert.equal(isNoisePhotonName('viewpoint', 'attraction'), true);
  assert.equal(isNoisePhotonName('Charminar', 'attraction'), false);
});

test('filterAndMapPhotonFeatures filters duplicates, city name, and out-of-radius noise', () => {
  const mapped = filterAndMapPhotonFeatures(
    [
      {
        geometry: { coordinates: [75.819, 26.915] },
        properties: { osm_id: 1, name: 'Jaipur', osm_key: 'tourism', osm_value: 'hotel' },
      },
      {
        geometry: { coordinates: [75.82, 26.92] },
        properties: { osm_id: 2, name: 'Hotel Kalyan', osm_key: 'tourism', osm_value: 'hotel', street: 'Hathroi Fort Rd' },
      },
      {
        geometry: { coordinates: [75.82, 26.92] },
        properties: { osm_id: 3, name: 'hotel kalyan', osm_key: 'tourism', osm_value: 'hotel' },
      },
      {
        geometry: { coordinates: [76.9, 27.9] },
        properties: { osm_id: 4, name: 'Far Away Resort', osm_key: 'tourism', osm_value: 'resort' },
      },
    ],
    { lat: 26.915, lng: 75.819 },
    'hotel',
    'Jaipur, Rajasthan, India',
    10,
    30
  );
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0].name, 'Hotel Kalyan');
  assert.equal(mapped[0].category, 'hotel');
});

test('filterAndMapNominatimPlaces drops colonies/noise and formats addresses cleanly', () => {
  const mapped = filterAndMapNominatimPlaces(
    [
      {
        osm_id: 101,
        name: 'PUDI B.C.COLONY',
        display_name: 'PUDI B.C.COLONY, Tirupati, Andhra Pradesh, India',
        lat: '13.64',
        lon: '79.42',
        type: 'attraction',
      },
      {
        osm_id: 102,
        name: 'Sri Venkateswara Museum',
        display_name: 'Sri Venkateswara Museum, Tirumala, Tirupati, Andhra Pradesh, India',
        lat: '13.68',
        lon: '79.35',
        type: 'museum',
        importance: 0.4,
      },
    ],
    { lat: 13.632, lng: 79.423 },
    'attraction',
    'Tirupati, Andhra Pradesh, India',
    10,
    25
  );
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0].name, 'Sri Venkateswara Museum');
  assert.equal(mapped[0].primaryType, 'Museum');
  assert.ok(mapped[0].address.includes('Tirupati'));
});
