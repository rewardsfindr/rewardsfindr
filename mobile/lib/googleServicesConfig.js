// Shared helpers for app.config.js — keep google-services paths / web client id
// resolution testable without running Expo. Live google-services.json is gitignored;
// EAS sets GOOGLE_SERVICES_JSON to a file path outside the project.
const fs = require('fs');

const DEFAULT_ANDROID_GOOGLE_SERVICES_FILE = './google-services.json';

/** Fail-soft load: missing / unreadable / invalid JSON → null (never throws). */
function loadGoogleServices(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function webClientIdFromGoogleServices(gs) {
  const clients = gs?.client || [];
  for (const client of clients) {
    for (const oauth of client.oauth_client || []) {
      if (oauth.client_type === 3 && oauth.client_id) return oauth.client_id;
    }
    const other = client.services?.appinvite_service?.other_platform_oauth_client || [];
    for (const oauth of other) {
      if (oauth.client_type === 3 && oauth.client_id) return oauth.client_id;
    }
  }
  return null;
}

/** Absolute path used to parse OAuth client id: EAS file env, else local path. */
function resolveGoogleServicesPath(localPath, env = process.env) {
  return env.GOOGLE_SERVICES_JSON || localPath;
}

/** Value for android.googleServicesFile (EAS path or relative local fallback). */
function resolveAndroidGoogleServicesFile(env = process.env) {
  return env.GOOGLE_SERVICES_JSON || DEFAULT_ANDROID_GOOGLE_SERVICES_FILE;
}

/** Value for ios.googleServicesFile: GOOGLE_SERVICES_PLIST or app.json default. */
function resolveIosGoogleServicesFile(defaultPath, env = process.env) {
  return env.GOOGLE_SERVICES_PLIST || defaultPath;
}

/**
 * EXPO_PUBLIC_GOOGLE_CLIENT_ID wins; else type-3 client from google-services JSON.
 * @param {{ envClientId?: string|null, googleServicesPath: string }} opts
 */
function resolveGoogleWebClientId({ envClientId, googleServicesPath }) {
  const fromEnv = (envClientId != null ? String(envClientId) : '').trim();
  if (fromEnv) return fromEnv;
  return webClientIdFromGoogleServices(loadGoogleServices(googleServicesPath)) || null;
}

module.exports = {
  DEFAULT_ANDROID_GOOGLE_SERVICES_FILE,
  loadGoogleServices,
  webClientIdFromGoogleServices,
  resolveGoogleServicesPath,
  resolveAndroidGoogleServicesFile,
  resolveIosGoogleServicesFile,
  resolveGoogleWebClientId,
};
