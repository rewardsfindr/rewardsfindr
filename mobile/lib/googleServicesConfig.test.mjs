import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const {
  DEFAULT_ANDROID_GOOGLE_SERVICES_FILE,
  loadGoogleServices,
  webClientIdFromGoogleServices,
  resolveGoogleServicesPath,
  resolveAndroidGoogleServicesFile,
  resolveIosGoogleServicesFile,
  resolveGoogleWebClientId,
} = require('./googleServicesConfig.js');

const appConfigPath = require.resolve('../app.config.js');
const appJsonPath = require.resolve('../app.json');
const configHelperPath = require.resolve('./googleServicesConfig.js');

const SAMPLE_WEB_CLIENT_ID =
  '111111111111-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com';

function sampleGoogleServices() {
  return {
    project_info: { project_id: 'test-project' },
    client: [
      {
        oauth_client: [
          {
            client_id: 'android-only.apps.googleusercontent.com',
            client_type: 1,
          },
          {
            client_id: SAMPLE_WEB_CLIENT_ID,
            client_type: 3,
          },
        ],
        api_key: [{ current_key: 'PLACEHOLDER_NOT_A_REAL_KEY' }],
      },
    ],
    configuration_version: '1',
  };
}

function loadAppConfig() {
  delete require.cache[appConfigPath];
  delete require.cache[appJsonPath];
  delete require.cache[configHelperPath];
  return require(appConfigPath);
}

describe('googleServicesConfig helpers', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-cfg-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('resolveAndroidGoogleServicesFile uses env when set, else ./google-services.json', () => {
    assert.equal(
      resolveAndroidGoogleServicesFile({ GOOGLE_SERVICES_JSON: '/eas/gs.json' }),
      '/eas/gs.json',
    );
    assert.equal(resolveAndroidGoogleServicesFile({}), DEFAULT_ANDROID_GOOGLE_SERVICES_FILE);
    assert.equal(DEFAULT_ANDROID_GOOGLE_SERVICES_FILE, './google-services.json');
  });

  it('resolveIosGoogleServicesFile uses GOOGLE_SERVICES_PLIST when set', () => {
    const defaultPath = './GoogleService-Info.plist';
    assert.equal(
      resolveIosGoogleServicesFile(defaultPath, {
        GOOGLE_SERVICES_PLIST: '/eas/GoogleService-Info.plist',
      }),
      '/eas/GoogleService-Info.plist',
    );
    assert.equal(resolveIosGoogleServicesFile(defaultPath, {}), defaultPath);
  });

  it('resolveGoogleServicesPath prefers GOOGLE_SERVICES_JSON over local path', () => {
    const local = path.join(tmpDir, 'google-services.json');
    assert.equal(
      resolveGoogleServicesPath(local, { GOOGLE_SERVICES_JSON: '/eas/gs.json' }),
      '/eas/gs.json',
    );
    assert.equal(resolveGoogleServicesPath(local, {}), local);
  });

  it('loadGoogleServices returns null for missing or invalid files (no throw)', () => {
    assert.equal(loadGoogleServices(path.join(tmpDir, 'missing.json')), null);
    assert.equal(loadGoogleServices(''), null);
    assert.equal(loadGoogleServices(null), null);

    const bad = path.join(tmpDir, 'bad.json');
    fs.writeFileSync(bad, '{not-json');
    assert.equal(loadGoogleServices(bad), null);
  });

  it('loadGoogleServices parses a valid file', () => {
    const good = path.join(tmpDir, 'good.json');
    fs.writeFileSync(good, JSON.stringify(sampleGoogleServices()));
    assert.equal(
      webClientIdFromGoogleServices(loadGoogleServices(good)),
      SAMPLE_WEB_CLIENT_ID,
    );
  });

  it('resolveGoogleWebClientId prefers env over JSON type-3 client', () => {
    const good = path.join(tmpDir, 'good.json');
    fs.writeFileSync(good, JSON.stringify(sampleGoogleServices()));
    assert.equal(
      resolveGoogleWebClientId({
        envClientId: 'env-client.apps.googleusercontent.com',
        googleServicesPath: good,
      }),
      'env-client.apps.googleusercontent.com',
    );
    assert.equal(
      resolveGoogleWebClientId({ envClientId: '  ', googleServicesPath: good }),
      SAMPLE_WEB_CLIENT_ID,
    );
    assert.equal(
      resolveGoogleWebClientId({
        envClientId: null,
        googleServicesPath: path.join(tmpDir, 'missing.json'),
      }),
      null,
    );
  });
});

describe('app.config.js google services wiring', () => {
  const prev = {
    GOOGLE_SERVICES_JSON: process.env.GOOGLE_SERVICES_JSON,
    GOOGLE_SERVICES_PLIST: process.env.GOOGLE_SERVICES_PLIST,
    EXPO_PUBLIC_GOOGLE_CLIENT_ID: process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID,
  };
  let tmpDir;

  beforeEach(() => {
    delete process.env.GOOGLE_SERVICES_JSON;
    delete process.env.GOOGLE_SERVICES_PLIST;
    delete process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-appcfg-'));
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete require.cache[appConfigPath];
    delete require.cache[configHelperPath];
  });

  it('falls back to ./google-services.json when GOOGLE_SERVICES_JSON unset', () => {
    const cfg = loadAppConfig();
    assert.equal(cfg.expo.android.googleServicesFile, './google-services.json');
  });

  it('sets android.googleServicesFile from GOOGLE_SERVICES_JSON when set', () => {
    const filePath = path.join(tmpDir, 'google-services.json');
    fs.writeFileSync(filePath, JSON.stringify(sampleGoogleServices()));
    process.env.GOOGLE_SERVICES_JSON = filePath;

    const cfg = loadAppConfig();
    assert.equal(cfg.expo.android.googleServicesFile, filePath);
    assert.equal(cfg.expo.extra.googleWebClientId, SAMPLE_WEB_CLIENT_ID);
  });

  it('does not throw when GOOGLE_SERVICES_JSON points at a missing file', () => {
    process.env.GOOGLE_SERVICES_JSON = path.join(tmpDir, 'does-not-exist.json');
    assert.doesNotThrow(() => loadAppConfig());
    const cfg = loadAppConfig();
    assert.equal(cfg.expo.android.googleServicesFile, process.env.GOOGLE_SERVICES_JSON);
    assert.equal(cfg.expo.extra.googleWebClientId, null);
  });

  it('uses GOOGLE_SERVICES_PLIST for ios.googleServicesFile when set', () => {
    const plist = path.join(tmpDir, 'GoogleService-Info.plist');
    process.env.GOOGLE_SERVICES_PLIST = plist;
    const cfg = loadAppConfig();
    assert.equal(cfg.expo.ios.googleServicesFile, plist);
  });

  it('keeps app.json ios googleServicesFile when GOOGLE_SERVICES_PLIST unset', () => {
    const appJson = require(appJsonPath);
    const cfg = loadAppConfig();
    assert.equal(
      cfg.expo.ios.googleServicesFile,
      appJson.expo.ios.googleServicesFile,
    );
  });

  it('prefers EXPO_PUBLIC_GOOGLE_CLIENT_ID over google-services.json', () => {
    const filePath = path.join(tmpDir, 'google-services.json');
    fs.writeFileSync(filePath, JSON.stringify(sampleGoogleServices()));
    process.env.GOOGLE_SERVICES_JSON = filePath;
    process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID = 'from-env.apps.googleusercontent.com';

    const cfg = loadAppConfig();
    assert.equal(cfg.expo.extra.googleWebClientId, 'from-env.apps.googleusercontent.com');
  });
});
