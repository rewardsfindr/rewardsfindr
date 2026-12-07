// Expo config: keep app.json as the static base, inject Google web client id
// from EXPO_PUBLIC_GOOGLE_CLIENT_ID or google-services.json (OAuth client_type 3).
// google-services.json is gitignored — local copy or EAS file env GOOGLE_SERVICES_JSON.
const fs = require('fs');
const path = require('path');
const appJson = require('./app.json');

const LOCAL_GOOGLE_SERVICES = path.join(__dirname, 'google-services.json');
const googleServicesPath =
  process.env.GOOGLE_SERVICES_JSON || LOCAL_GOOGLE_SERVICES;

function loadGoogleServices(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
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

const googleServices = loadGoogleServices(googleServicesPath);
const fromEnv = (process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID || '').trim();
const googleWebClientId =
  fromEnv || webClientIdFromGoogleServices(googleServices) || null;

// EAS file secret sets GOOGLE_SERVICES_JSON to an absolute path outside the project.
// Locally, copy Firebase Console download to ./google-services.json (gitignored).
const googleServicesFile =
  process.env.GOOGLE_SERVICES_JSON || './google-services.json';

module.exports = {
  expo: {
    ...appJson.expo,
    android: {
      ...appJson.expo.android,
      googleServicesFile,
    },
    ios: {
      ...appJson.expo.ios,
      googleServicesFile:
        process.env.GOOGLE_SERVICES_PLIST ||
        appJson.expo.ios.googleServicesFile,
    },
    extra: {
      ...(appJson.expo.extra || {}),
      googleWebClientId,
    },
  },
};
