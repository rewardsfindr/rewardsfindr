// ─────────────────────────────────────────────
// FIRST-RUN ONBOARDING CAROUSEL
// Full-bleed art + cream copy + gold CTAs.
// Skip / finish → connect-bank soft prompt.
// ─────────────────────────────────────────────
import React, { useRef, useState } from 'react';
import {
  View, Text, ImageBackground, TouchableOpacity, StyleSheet,
  Dimensions, ScrollView, StatusBar,
} from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ONBOARDING_PAGES, nextOnboardingIndex } from '../lib/onboardingContent.js';
import { colors, radii } from '../shared/theme.js';

const { width } = Dimensions.get('window');
const PAGES = ONBOARDING_PAGES;

const ART = {
  value: require('../assets/onboarding/value.jpg'),
  sync: require('../assets/onboarding/sync.jpg'),
  search: require('../assets/onboarding/search.jpg'),
};

export default function OnboardingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef(null);
  const [index, setIndex] = useState(0);

  const goConnect = () => {
    router.replace('/connect-bank');
  };

  const onNext = () => {
    const next = nextOnboardingIndex(index);
    if (next == null) {
      goConnect();
      return;
    }
    scrollRef.current?.scrollTo({ x: next * width, animated: true });
    setIndex(next);
  };

  const onScrollEnd = (e) => {
    const page = Math.round(e.nativeEvent.contentOffset.x / width);
    setIndex(page);
  };

  const bottomPad = Math.max(insets.bottom, 26);
  const topPad = Math.max(insets.top, 12);

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" />
      <Stack.Screen options={{ headerShown: false }} />

      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onScrollEnd}
        style={s.pager}
        bounces={false}
      >
        {PAGES.map((page) => (
          <ImageBackground
            key={page.key}
            source={ART[page.art] || ART.value}
            style={[s.page, { width }]}
            resizeMode="cover"
            imageStyle={s.pageImage}
          >
            <View style={s.scrim} pointerEvents="none" />
            <View
              style={[
                s.pageInner,
                {
                  paddingTop: topPad + 36,
                  paddingBottom: bottomPad + 110,
                },
              ]}
            >
              <View style={s.spacer} />
              <View style={s.copyBlock}>
                <Text style={s.title}>{page.title}</Text>
                <Text style={s.body}>{page.body}</Text>
              </View>
            </View>
          </ImageBackground>
        ))}
      </ScrollView>

      <View style={[s.topBar, { paddingTop: topPad }]} pointerEvents="box-none">
        <TouchableOpacity onPress={goConnect} accessibilityRole="button" hitSlop={12}>
          <Text style={s.skip}>Skip</Text>
        </TouchableOpacity>
      </View>

      <View style={[s.footer, { paddingBottom: bottomPad }]} pointerEvents="box-none">
        <View style={s.dots}>
          {PAGES.map((p, i) => (
            <View key={p.key} style={[s.dot, i === index && s.dotActive]} />
          ))}
        </View>
        <TouchableOpacity style={s.cta} onPress={onNext} accessibilityRole="button">
          <Text style={s.ctaText}>
            {index >= PAGES.length - 1 ? 'Get started' : 'Next'}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root:   { flex: 1, backgroundColor: colors.bgHero },
  pager:  { flex: 1 },
  page:   { flex: 1 },
  pageImage: { width: '100%', height: '100%' },
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.22)',
  },
  pageInner: {
    flex: 1,
    paddingHorizontal: 22,
  },
  spacer: { flex: 1 },
  copyBlock: {
    alignItems: 'center',
    gap: 12,
  },
  title: {
    fontSize: 26,
    fontWeight: '800',
    color: colors.cream,
    textAlign: 'center',
    lineHeight: 32,
  },
  body: {
    fontSize: 16,
    color: colors.creamMuted,
    lineHeight: 24,
    textAlign: 'center',
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 22,
    alignItems: 'flex-end',
  },
  skip: { fontSize: 15, color: colors.goldSoft, fontWeight: '500', paddingVertical: 4, paddingHorizontal: 2 },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 22,
    gap: 12,
    alignItems: 'center',
  },
  dots: { flexDirection: 'row', gap: 6, justifyContent: 'center' },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.goldMuted,
  },
  dotActive: { backgroundColor: colors.gold, width: 18 },
  cta: {
    width: '100%',
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    borderColor: colors.gold,
    borderRadius: radii.full,
    minHeight: 52,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaText: { color: colors.gold, fontSize: 16, fontWeight: '500' },
});
