import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  GOOGLE_SERVICES_WEB_CLIENT_ID,
  getGoogleWebClientId,
  resolveGoogleWebClientId,
} from './googleWebClientId.js';

describe('googleWebClientId', () => {
  it('exports a committed web-client fallback with expected shape', () => {
    assert.match(GOOGLE_SERVICES_WEB_CLIENT_ID, /\.apps\.googleusercontent\.com$/);
    assert.match(GOOGLE_SERVICES_WEB_CLIENT_ID, /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/);
  });

  it('resolveGoogleWebClientId prefers env over extra and fallback', () => {
    const envId = 'env-client.apps.googleusercontent.com';
    assert.equal(
      resolveGoogleWebClientId({
        env: envId,
        extra: 'extra-client.apps.googleusercontent.com',
      }),
      envId,
    );
  });

  it('resolveGoogleWebClientId prefers extra over fallback when env is empty', () => {
    const extraId = 'extra-client.apps.googleusercontent.com';
    assert.equal(resolveGoogleWebClientId({ env: '', extra: extraId }), extraId);
    assert.equal(resolveGoogleWebClientId({ env: '   ', extra: extraId }), extraId);
    assert.equal(resolveGoogleWebClientId({ env: null, extra: extraId }), extraId);
  });

  it('resolveGoogleWebClientId falls back to GOOGLE_SERVICES_WEB_CLIENT_ID', () => {
    assert.equal(resolveGoogleWebClientId({}), GOOGLE_SERVICES_WEB_CLIENT_ID);
    assert.equal(resolveGoogleWebClientId({ env: '', extra: '' }), GOOGLE_SERVICES_WEB_CLIENT_ID);
    assert.equal(resolveGoogleWebClientId({ env: null, extra: null }), GOOGLE_SERVICES_WEB_CLIENT_ID);
  });

  it('getGoogleWebClientId uses process.env then extra then committed fallback', () => {
    const prev = process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID;
    try {
      process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID = 'env-runtime.apps.googleusercontent.com';
      assert.equal(
        getGoogleWebClientId('extra-runtime.apps.googleusercontent.com'),
        'env-runtime.apps.googleusercontent.com',
      );

      delete process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID;
      assert.equal(
        getGoogleWebClientId('extra-runtime.apps.googleusercontent.com'),
        'extra-runtime.apps.googleusercontent.com',
      );

      assert.equal(getGoogleWebClientId(), GOOGLE_SERVICES_WEB_CLIENT_ID);
      assert.equal(getGoogleWebClientId(''), GOOGLE_SERVICES_WEB_CLIENT_ID);
    } finally {
      if (prev === undefined) delete process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID;
      else process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID = prev;
    }
  });
});
