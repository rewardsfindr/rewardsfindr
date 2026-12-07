// Expo config: keep app.json as the static base, inject Google web client id
// from EXPO_PUBLIC_GOOGLE_CLIENT_ID or google-services.json (OAuth client_type 3).
// google-services.json is gitignored — local copy or EAS file env GOOGLE_SERVICES_JSON.
const path = require('path');
const appJson = require('./app.json');
const {
  resolveAndroidGoogleServicesFile,
  resolveIosGoogleServicesFile,
  resolveGoogleServicesPath,
  resolveGoogleWebClientId,
} = require('./lib/googleServicesConfig');

const localGoogleServicesPath = path.join(__dirname, 'google-services.json');
const googleServicesPath = resolveGoogleServicesPath(localGoogleServicesPath);
const googleWebClientId = resolveGoogleWebClientId({
  envClientId: process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID,
  googleServicesPath,
});

module.exports = {
  expo: {
    ...appJson.expo,
    android: {
      ...appJson.expo.android,
      googleServicesFile: resolveAndroidGoogleServicesFile(),
    },
    ios: {
      ...appJson.expo.ios,
      googleServicesFile: resolveIosGoogleServicesFile(
        appJson.expo.ios.googleServicesFile,
      ),
    },
    extra: {
      ...(appJson.expo.extra || {}),
      googleWebClientId,
    },
  },
};
