// Offer catalog persistence helpers.
// Android AsyncStorage (SQLite / CursorWindow) rejects reads of a single row
// around ~2MB. Cap One / Bank of America catalogs can exceed that, so the
// catalog is stored as fixed-size string chunks under v2 keys. replace-one-bank
// semantics stay in deviceCatalog; this module only loads/saves the full array safely.

import {
  buildSnapshotRecords,
  filterOffers,
  refuseShorterBofaPartial,
  refuseShorterUsBankPartial,
  replaceCardOffers,
} from './catalog/deviceCatalog.js';

/** Soft cap per AsyncStorage value — well under Android CursorWindow (~2MB). */
export const OFFERS_CHUNK_MAX_CHARS = 512_000;

export const legacyOffersKey = (uid) => `rewardsfindr_offers_v1_${uid}`;
export const offersMetaKey = (uid) => `rewardsfindr_offers_v2_${uid}_meta`;
export const offersChunkKey = (uid, index) => `rewardsfindr_offers_v2_${uid}_c${index}`;

export function splitIntoChunks(text, maxChars = OFFERS_CHUNK_MAX_CHARS) {
  const source = String(text ?? '');
  const size = Math.max(1, Number(maxChars) || OFFERS_CHUNK_MAX_CHARS);
  if (source.length === 0) return [''];
  const chunks = [];
  for (let i = 0; i < source.length; i += size) {
    chunks.push(source.slice(i, i + size));
  }
  return chunks;
}

export function joinChunks(chunks) {
  return (chunks || []).join('');
}

function isCursorWindowError(err) {
  const message = String(err && err.message || err || '');
  return /CursorWindow|Row too big/i.test(message);
}

function parseOffersJson(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function createMemoryStorage(seed = {}, { maxReadableChars = Infinity } = {}) {
  const map = new Map(Object.entries(seed));
  return {
    async getItem(key) {
      if (!map.has(key)) return null;
      const value = map.get(key);
      if (typeof value === 'string' && value.length > maxReadableChars) {
        throw new Error('Row too big to fit into CursorWindow requiredPos=0, totalRows=1');
      }
      return value;
    },
    async setItem(key, value) {
      map.set(key, String(value));
    },
    async removeItem(key) {
      map.delete(key);
    },
    // Test helpers
    _map: map,
  };
}

export function createOfferStore(storage) {
  async function readLegacyOffers(uid) {
    const key = legacyOffersKey(uid);
    let raw;
    try {
      raw = await storage.getItem(key);
    } catch (err) {
      // Oversized v1 blob: unreadable on Android. Drop it so search/offers can
      // recover; other banks in that blob were already unreachable.
      if (isCursorWindowError(err)) {
        try {
          await storage.removeItem(key);
        } catch {
          // ignore cleanup failure
        }
        return [];
      }
      throw err;
    }
    return parseOffersJson(raw);
  }

  async function readChunkedOffers(uid, metaRaw) {
    let meta;
    try {
      meta = JSON.parse(metaRaw);
    } catch {
      return null;
    }
    const count = Number(meta && meta.chunks);
    if (!Number.isFinite(count) || count < 0) return null;
    if (count === 0) return [];

    const parts = [];
    for (let i = 0; i < count; i++) {
      const piece = await storage.getItem(offersChunkKey(uid, i));
      if (typeof piece !== 'string') {
        const error = new Error('Offer catalog chunk missing. Nothing was changed.');
        error.code = 'OFFERS_STORAGE_CORRUPT';
        throw error;
      }
      parts.push(piece);
    }
    return parseOffersJson(joinChunks(parts));
  }

  async function loadOffers(uid) {
    if (!uid) return [];
    const metaRaw = await storage.getItem(offersMetaKey(uid));
    if (metaRaw) {
      const chunked = await readChunkedOffers(uid, metaRaw);
      // null => unreadable meta; [] is a valid empty catalog
      if (chunked !== null) return chunked;
    }
    return readLegacyOffers(uid);
  }

  async function removeChunkRange(uid, fromIndex, toExclusive) {
    for (let i = fromIndex; i < toExclusive; i++) {
      try {
        await storage.removeItem(offersChunkKey(uid, i));
      } catch {
        // best-effort cleanup
      }
    }
  }

  async function writeOffers(uid, offers) {
    const serialized = JSON.stringify(Array.isArray(offers) ? offers : []);
    const chunks = splitIntoChunks(serialized, OFFERS_CHUNK_MAX_CHARS);

    let previousCount = 0;
    try {
      const prevMetaRaw = await storage.getItem(offersMetaKey(uid));
      if (prevMetaRaw) {
        const prevMeta = JSON.parse(prevMetaRaw);
        const n = Number(prevMeta && prevMeta.chunks);
        if (Number.isFinite(n) && n > 0) previousCount = n;
      }
    } catch {
      previousCount = 0;
    }

    // Write payload chunks before publishing meta so readers never see a
    // meta.chunks count that points at missing pieces mid-write.
    for (let i = 0; i < chunks.length; i++) {
      await storage.setItem(offersChunkKey(uid, i), chunks[i]);
    }
    await storage.setItem(
      offersMetaKey(uid),
      JSON.stringify({ v: 2, chunks: chunks.length }),
    );

    if (previousCount > chunks.length) {
      await removeChunkRange(uid, chunks.length, previousCount);
    }

    try {
      await storage.removeItem(legacyOffersKey(uid));
    } catch {
      // legacy may already be gone or unreadable; ignore
    }
  }

  async function saveCardSnapshot(uid, input) {
    if (!uid) throw new Error('You must be signed in to sync offers.');
    const existing = await loadOffers(uid);
    refuseShorterUsBankPartial(existing, input);
    refuseShorterBofaPartial(existing, input);
    const records = buildSnapshotRecords(input);
    const next = replaceCardOffers(existing, {
      bank: input.bank,
      cardName: input.cardName,
      phase: input.phase,
      records,
    });
    await writeOffers(uid, next);
    return { synced: records.length };
  }

  async function searchStoredOffers(uid, query) {
    const offers = await loadOffers(uid);
    return filterOffers(offers, query);
  }

  return {
    loadOffers,
    saveCardSnapshot,
    searchStoredOffers,
    writeOffers,
  };
}
