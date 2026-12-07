import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OFFERS_CHUNK_MAX_CHARS,
  createMemoryStorage,
  createOfferStore,
  joinChunks,
  legacyOffersKey,
  offersChunkKey,
  offersMetaKey,
  splitIntoChunks,
} from './offerStoreLogic.js';

function makeOffer(i, bank = 'bofa') {
  const merchant = `Merchant ${String(i).padStart(4, '0')} Extra Padding For Size`;
  const cardName =
    bank === 'bofa' ? 'Bank of America'
      : bank === 'chase' ? 'Chase Sapphire'
        : bank;
  return {
    id: `${bank}_${i}`,
    bank,
    bankOfferId: `id-${i}`,
    cardName,
    phase: '',
    merchantName: merchant,
    merchantNameLower: merchant.toLowerCase(),
    offerDescription: `Save on purchase number ${i} with a long description that fattens the JSON payload intentionally.`,
    cashbackAmount: (i % 10) + 1,
    cashbackType: 'percent',
    minimumSpend: 0,
    category: 'other',
    expiryDate: null,
    expiresAt: null,
    isActivated: false,
    syncedAt: '2026-12-04T00:00:00.000Z',
  };
}

test('splitIntoChunks respects max size and joinChunks round-trips', () => {
  const text = 'abcdefghij';
  assert.deepEqual(splitIntoChunks(text, 3), ['abc', 'def', 'ghi', 'j']);
  assert.equal(joinChunks(splitIntoChunks(text, 3)), text);
  assert.deepEqual(splitIntoChunks('', 3), ['']);
  assert.equal(OFFERS_CHUNK_MAX_CHARS, 512_000);
});

test('keys are namespaced per uid', () => {
  assert.equal(legacyOffersKey('u1'), 'rewardsfindr_offers_v1_u1');
  assert.equal(offersMetaKey('u1'), 'rewardsfindr_offers_v2_u1_meta');
  assert.equal(offersChunkKey('u1', 2), 'rewardsfindr_offers_v2_u1_c2');
});

test('small catalog round-trips through chunked v2 keys', async () => {
  const storage = createMemoryStorage();
  const store = createOfferStore(storage);
  const rows = [makeOffer(1, 'chase'), makeOffer(2, 'bofa')];
  await store.writeOffers('u1', rows);

  assert.equal(await storage.getItem(legacyOffersKey('u1')), null);
  const meta = JSON.parse(await storage.getItem(offersMetaKey('u1')));
  assert.equal(meta.v, 2);
  assert.equal(meta.chunks, 1);
  assert.deepEqual(await store.loadOffers('u1'), rows);
});

test('large BoA/Cap One-sized payload chunks under CursorWindow and round-trips', async () => {
  // Simulate Android: writes of huge rows succeed; reads over the limit throw.
  // Limit sits above one chunk (512KB) but below a full multi-MB offer blob.
  const maxReadable = OFFERS_CHUNK_MAX_CHARS + 50_000;
  const storage = createMemoryStorage({}, { maxReadableChars: maxReadable });
  const store = createOfferStore(storage);

  const offers = [];
  for (let i = 0; i < 2500; i++) offers.push(makeOffer(i));
  const serialized = JSON.stringify(offers);
  assert.ok(serialized.length > maxReadable, 'fixture must exceed readable limit');
  assert.ok(serialized.length > 1_000_000, 'fixture should be megabyte-class like BoA / Cap One');

  // Legacy single-key write would be unreadable:
  await storage.setItem(legacyOffersKey('dog'), serialized);
  await assert.rejects(
    () => storage.getItem(legacyOffersKey('dog')),
    /CursorWindow/,
  );

  // Chunked write stays readable:
  await store.writeOffers('dog', offers);
  const meta = JSON.parse(await storage.getItem(offersMetaKey('dog')));
  assert.ok(meta.chunks >= 2, `expected multiple chunks, got ${meta.chunks}`);
  for (let i = 0; i < meta.chunks; i++) {
    const piece = await storage.getItem(offersChunkKey('dog', i));
    assert.ok(piece.length <= OFFERS_CHUNK_MAX_CHARS);
    assert.ok(piece.length <= maxReadable, 'each chunk must be under CursorWindow');
  }

  const loaded = await store.loadOffers('dog');
  assert.equal(loaded.length, 2500);
  assert.equal(loaded[0].bankOfferId, 'id-0');
  assert.equal(loaded[2499].bankOfferId, 'id-2499');
  // Legacy oversized key cleared on successful chunked write
  assert.equal(await storage.getItem(legacyOffersKey('dog')), null);
});

test('unreadable legacy blob is cleared and load returns empty (no throw)', async () => {
  const storage = createMemoryStorage({}, { maxReadableChars: 100 });
  const store = createOfferStore(storage);
  await storage.setItem(legacyOffersKey('u'), 'x'.repeat(500));

  assert.deepEqual(await store.loadOffers('u'), []);
  assert.equal(await storage.getItem(legacyOffersKey('u')), null);
});

test('missing chunk refuses load so save cannot wipe other banks', async () => {
  const storage = createMemoryStorage();
  const store = createOfferStore(storage);
  await storage.setItem(offersMetaKey('u'), JSON.stringify({ v: 2, chunks: 2 }));
  await storage.setItem(offersChunkKey('u', 0), '[{"bank":"chase"}]');
  // chunk 1 missing

  await assert.rejects(
    () => store.loadOffers('u'),
    (err) => err && err.code === 'OFFERS_STORAGE_CORRUPT',
  );
});

test('replace-one-bank via saveCardSnapshot keeps other banks', async () => {
  const storage = createMemoryStorage();
  const store = createOfferStore(storage);
  await store.writeOffers('u', [
    makeOffer(1, 'chase'),
    makeOffer(2, 'bofa'),
  ]);

  const payload = {
    offers: [
      {
        bankOfferId: '99891',
        merchantName: 'adidas',
        rewardText: '10%',
        expiryText: '2026-12-10',
        headline: '10% off',
        rewardType: 'PERCENTAGE',
        rewardRate: 10,
        isActivated: false,
      },
    ],
  };

  const result = await store.saveCardSnapshot('u', {
    bank: 'bofa',
    cardName: 'Bank of America',
    cardLast4: null,
    phase: '',
    json: payload,
  });

  assert.equal(result.synced, 1);
  const loaded = await store.loadOffers('u');
  assert.equal(loaded.filter((o) => o.bank === 'chase').length, 1);
  assert.equal(loaded.filter((o) => o.bank === 'bofa').length, 1);
  assert.equal(loaded.find((o) => o.bank === 'bofa').merchantName, 'adidas');
});

test('searchStoredOffers reads chunked catalog', async () => {
  const storage = createMemoryStorage();
  const store = createOfferStore(storage);
  const target = makeOffer(7, 'bofa');
  target.merchantName = 'Shutterfly';
  target.merchantNameLower = 'shutterfly';
  await store.writeOffers('u', [makeOffer(1, 'chase'), target]);

  const hits = await store.searchStoredOffers('u', 'shutter');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].merchantName, 'Shutterfly');
});

test('shrinking catalog drops leftover chunk keys', async () => {
  const storage = createMemoryStorage();
  const store = createOfferStore(storage);

  // Seed three chunk keys + meta, then overwrite with a tiny catalog.
  await storage.setItem(offersChunkKey('u', 0), '[');
  await storage.setItem(offersChunkKey('u', 1), '{}');
  await storage.setItem(offersChunkKey('u', 2), ']');
  await storage.setItem(offersMetaKey('u'), JSON.stringify({ v: 2, chunks: 3 }));

  await store.writeOffers('u', [makeOffer(0, 'chase')]);
  const smallMeta = JSON.parse(await storage.getItem(offersMetaKey('u')));
  assert.equal(smallMeta.chunks, 1);
  assert.equal(await storage.getItem(offersChunkKey('u', 1)), null);
  assert.equal(await storage.getItem(offersChunkKey('u', 2)), null);
  assert.equal((await store.loadOffers('u')).length, 1);
});
