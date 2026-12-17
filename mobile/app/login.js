// ─────────────────────────────────────────────
// LOGIN SCREEN
// Full-bleed dark hero + Google / Apple / email.
// On success, _layout.js routes to onboarding or home.
// ─────────────────────────────────────────────
import React, { useEffect, useState } from 'react';
import {
  View, Text, Image, ImageBackground, TouchableOpacity, ActivityIndicator,
  StyleSheet, Platform, StatusBar,
} from 'react-native';
import { Stack, useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GoogleSignin, statusCodes } from '@react-native-google-signin/google-signin';
import {
  GoogleAuthProvider, OAuthProvider, getRedirectResult,
  signInWithCredential, signInWithPopup, signInWithRedirect,
} from 'firebase/auth';
import { getAuthInstance } from '../lib/firebaseClient.js';
import { getGoogleWebClientId } from '../lib/googleWebClientId.js';
import { colors, radii } from '../shared/theme.js';

// Card-fan hero with blank mint center card; brand is a real Text overlay (not painted into the JPEG).
// Store also ships login.png (alternate photo hero) under the same folder.
const LOGIN_ART = require('../assets/onboarding/login-hero.jpg');
const GOOGLE_MARK = require('../assets/onboarding/google-g.png');
const APPLE_MARK = require('../assets/onboarding/apple-mark.png');
// Hero asset is 576×1024; mint card face ≈ y 40–54%. Absolute % tracks cover scale on tall phones.
const BRAND_COLOR = '#FDF8E1';

let AppleAuthentication = null;
if (Platform.OS === 'ios') {
  try {
    AppleAuthentication = require('expo-apple-authentication');
  } catch {
    AppleAuthentication = null;
  }
}

function googleWebClientIdFromExpoExtra() {
  return (
    Constants.expoConfig?.extra?.googleWebClientId ||
    Constants.manifest?.extra?.googleWebClientId ||
    Constants.manifest2?.extra?.expoClient?.extra?.googleWebClientId
  );
}

const googleWebClientId =
  Platform.OS !== 'web' ? getGoogleWebClientId(googleWebClientIdFromExpoExtra()) : null;

if (Platform.OS !== 'web' && googleWebClientId) {
  GoogleSignin.configure({
    webClientId: googleWebClientId,
    scopes: ['profile', 'email'],
    offlineAccess: false,
  });
}

export default function LoginScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [appleAvailable, setAppleAvailable] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    getRedirectResult(getAuthInstance()).catch((err) => {
      if (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') return;
      setError(`Sign-in failed: ${err.message}`);
      setLoading(false);
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (Platform.OS !== 'ios' || !AppleAuthentication?.isAvailableAsync) {
        if (!cancelled) setAppleAvailable(false);
        return;
      }
      try {
        const available = await AppleAuthentication.isAvailableAsync();
        if (!cancelled) setAppleAvailable(available);
      } catch {
        if (!cancelled) setAppleAvailable(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      const auth = getAuthInstance();
      if (Platform.OS === 'web') {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        try {
          await signInWithPopup(auth, provider);
        } catch (popupError) {
          if (popupError?.code !== 'auth/popup-blocked') throw popupError;
          await signInWithRedirect(auth, provider);
        }
        return;
      }
      if (!googleWebClientId) {
        throw new Error(
          'Google Sign-In is not configured (missing web client id). Rebuild with EXPO_PUBLIC_GOOGLE_CLIENT_ID or google-services.json type-3 client.',
        );
      }
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const userInfo = await GoogleSignin.signIn();
      const idToken = userInfo.data?.idToken ?? userInfo.idToken;
      if (!idToken) throw new Error('No idToken returned from Google Sign-In');
      const credential = GoogleAuthProvider.credential(idToken);
      await signInWithCredential(auth, credential);
    } catch (err) {
      if (err.code === statusCodes.SIGN_IN_CANCELLED) {
        setLoading(false);
      } else if (err.code === statusCodes.IN_PROGRESS) {
        setError('Sign-in already in progress.');
        setLoading(false);
      } else if (err.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
        setError('Google Play Services not available.');
        setLoading(false);
      } else {
        setError(`Sign-in failed: ${err.message}`);
        setLoading(false);
      }
    }
  };

  const handleAppleSignIn = async () => {
    if (!AppleAuthentication) {
      setError('Apple Sign-In is not available on this device.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const appleCredential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
      });
      if (!appleCredential.identityToken) {
        throw new Error('No identity token returned from Apple');
      }
      const provider = new OAuthProvider('apple.com');
      const credential = provider.credential({
        idToken: appleCredential.identityToken,
      });
      await signInWithCredential(getAuthInstance(), credential);
    } catch (err) {
      if (err?.code === 'ERR_REQUEST_CANCELED' || err?.code === 'ERR_CANCELED') {
        setLoading(false);
        return;
      }
      setError(`Apple sign-in failed: ${err.message || err}`);
      setLoading(false);
    }
  };

  const handleEmailSignIn = () => {
    setError(null);
    router.push('/email');
  };

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" />
      <Stack.Screen options={{ headerShown: false }} />
      <ImageBackground
        source={LOGIN_ART}
        style={s.hero}
        resizeMode="cover"
        imageStyle={s.heroImage}
      >
        <View style={s.scrim} pointerEvents="none" />
        <View
          style={s.brandAnchor}
          pointerEvents="none"
          accessible
          accessibilityRole="header"
          accessibilityLabel="RewardsFindr"
        >
          <Text style={s.brandMark} importantForAccessibility="no">
            RewardsFindr
          </Text>
        </View>
        <View
          style={[
            s.content,
            {
              paddingTop: Math.max(insets.top, 12),
              paddingBottom: Math.max(insets.bottom, 26),
            },
          ]}
        >
          <View style={s.spacer} />

          {error ? (
            <View style={s.errorBox}>
              <Text style={s.errorText}>{error}</Text>
            </View>
          ) : null}

          <View style={s.stack}>
            <TouchableOpacity
              accessibilityRole="button"
              style={[s.authBtn, loading && s.disabled]}
              onPress={handleGoogleSignIn}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color={colors.textPrimary} />
              ) : (
                <>
                  <Image source={GOOGLE_MARK} style={s.authBtnMark} accessibilityElementsHidden />
                  <Text style={s.authBtnText}>Continue with Google</Text>
                </>
              )}
            </TouchableOpacity>

            {appleAvailable ? (
              <TouchableOpacity
                style={[s.authBtn, loading && s.disabled]}
                onPress={handleAppleSignIn}
                disabled={loading}
                accessibilityRole="button"
              >
                <Image source={APPLE_MARK} style={s.authBtnMark} accessibilityElementsHidden />
                <Text style={s.authBtnText}>Continue with Apple</Text>
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity
              style={[s.authBtn, s.emailBtn, loading && s.disabled]}
              onPress={handleEmailSignIn}
              disabled={loading}
              accessibilityRole="button"
            >
              <Text style={[s.authBtnText, s.emailBtnText]}>Continue with email</Text>
            </TouchableOpacity>

            <Text style={s.terms}>Privacy Policy · Terms of Service</Text>
          </View>
        </View>
      </ImageBackground>
    </View>
  );
}

const s = StyleSheet.create({
  root:          { flex: 1, backgroundColor: colors.bgHero },
  hero:          { flex: 1 },
  heroImage:     { width: '100%', height: '100%' },
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  // Align to blank mint card face in login-hero.jpg (face ≈ 40–54% of 576×1024 asset).
  brandAnchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '40%',
    height: '14%',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  brandMark: {
    color: BRAND_COLOR,
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -0.4,
    textAlign: 'center',
  },
  content:       { flex: 1, paddingHorizontal: 22, zIndex: 1 },
  spacer:        { flex: 1 },
  // Match original reference: airy capsule stack above soft footer.
  stack:         { gap: 16 },

  errorBox:      { backgroundColor: colors.errorBg, borderRadius: radii.md, padding: 12,
                   marginBottom: 12, width: '100%' },
  errorText:     { color: colors.error, fontSize: 14, textAlign: 'center' },

  authBtn:       { flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
                   gap: 10, backgroundColor: colors.creamPill, borderRadius: radii.full,
                   minHeight: 52, paddingVertical: 14, paddingHorizontal: 20,
                   width: '100%' },
  emailBtn:      { backgroundColor: 'transparent', borderWidth: 1.5,
                   borderColor: colors.creamPill },
  disabled:      { opacity: 0.5 },

  authBtnMark:   { width: 18, height: 18, resizeMode: 'contain' },
  authBtnText:   { fontSize: 16, fontWeight: '500', color: colors.textPrimary },
  emailBtnText:  { color: colors.creamPill },

  terms:         { fontSize: 13, color: colors.creamPill, textAlign: 'center',
                   marginTop: 12, paddingHorizontal: 8 },
});
