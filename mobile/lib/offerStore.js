// Persists one user's offer snapshot on the phone.
// Keyed by Firebase uid so a second account on the same device stays separate.
// Large catalogs are chunked (see offerStoreLogic) so Android CursorWindow
// can still read Cap One / Bank of America sized snapshots.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createOfferStore } from './offerStoreLogic.js';

const store = createOfferStore(AsyncStorage);

export const loadOffers = store.loadOffers;
export const saveCardSnapshot = store.saveCardSnapshot;
export const searchStoredOffers = store.searchStoredOffers;
