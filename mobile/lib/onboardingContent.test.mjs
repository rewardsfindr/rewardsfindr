import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CONNECT_BANK_COPY,
  ONBOARDING_PAGES,
  buildSyncedBanksUpdate,
  formatConnectSyncMessage,
  getOnboardingCta,
  nextOnboardingIndex,
} from './onboardingContent.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ONBOARDING_ART_KEYS = ['value', 'sync', 'search'];

test('onboarding has exactly three product-aligned pages', () => {
  assert.equal(ONBOARDING_PAGES.length, 3);
  assert.deepEqual(ONBOARDING_PAGES.map((p) => p.key), ['value', 'sync', 'search']);
  assert.match(ONBOARDING_PAGES[1].body, /all your bank offers/i);
  assert.match(ONBOARDING_PAGES[1].body, /never store your bank password/i);
  assert.deepEqual(ONBOARDING_PAGES.map((p) => p.art), ['value', 'sync', 'search']);
  assert.equal(ONBOARDING_PAGES[2].cta, 'Get started');
});

test('onboarding carousel art files exist and are pairwise distinct by bytes', () => {
  const buffers = ONBOARDING_ART_KEYS.map((key) => {
    const rel = path.join('assets/onboarding', `${key}.jpg`);
    const abs = path.join(root, rel);
    assert.equal(fs.existsSync(abs), true, `${rel} must exist`);
    const buf = fs.readFileSync(abs);
    assert.ok(buf.length > 0, `${rel} must be non-empty`);
    return { key, rel, buf };
  });

  for (let i = 0; i < buffers.length; i++) {
    for (let j = i + 1; j < buffers.length; j++) {
      assert.equal(
        buffers[i].buf.equals(buffers[j].buf),
        false,
        `${buffers[i].rel} and ${buffers[j].rel} must not be byte-identical`,
      );
    }
  }
});

test('connect-bank copy names live banks only', () => {
  assert.equal(CONNECT_BANK_COPY.chaseCta, 'Sync Chase');
  assert.equal(CONNECT_BANK_COPY.amexCta, 'Sync Amex');
  assert.match(CONNECT_BANK_COPY.footnote, /Capital One & more coming soon/);
  assert.equal(CONNECT_BANK_COPY.footnote.includes('US Bank'), false);
  assert.equal(CONNECT_BANK_COPY.footnote.includes('Discover'), false);
  assert.equal(CONNECT_BANK_COPY.footnote.includes('Citi'), false);
});

test('nextOnboardingIndex advances then finishes', () => {
  assert.equal(nextOnboardingIndex(0), 1);
  assert.equal(nextOnboardingIndex(1), 2);
  assert.equal(nextOnboardingIndex(2), null);
  assert.equal(getOnboardingCta(0), 'Next');
  assert.equal(getOnboardingCta(2), 'Get started');
  assert.equal(getOnboardingCta(-1), null);
});

test('buildSyncedBanksUpdate merges bank snapshot metadata', () => {
  const next = buildSyncedBanksUpdate(
    { chase: { cards: 1, lastSyncedAt: 1 } },
    'amex',
    [
      { cardName: 'Blue Cash', count: 10, phase: 'eligible' },
      { cardName: 'Gold', count: 4, phase: 'eligible' },
    ],
    12345,
  );
  assert.equal(next.chase.cards, 1);
  assert.equal(next.amex.cards, 2);
  assert.equal(next.amex.lastSyncedAt, 12345);
  assert.equal(buildSyncedBanksUpdate(null, 'chase', null, 1).chase.cards, 0);
});

test('buildSyncedBanksUpdate collapses Amex eligible and enrolled into one card', () => {
  const next = buildSyncedBanksUpdate(
    {},
    'amex',
    [
      { cardName: 'Blue Cash', count: 88, phase: 'eligible' },
      { cardName: 'Blue Cash', count: 3, phase: 'enrolled' },
      { cardName: 'Platinum', count: 95, phase: 'eligible' },
    ],
    99,
  );
  assert.equal(next.amex.cards, 2);
  assert.equal(next.amex.lastSyncedAt, 99);
});

test('formatConnectSyncMessage matches Home summary lines for two phases', () => {
  assert.equal(
    formatConnectSyncMessage([
      { cardName: 'Blue Cash', count: 88, phase: 'eligible' },
      { cardName: 'Blue Cash', count: 3, phase: 'enrolled' },
    ]),
    'Blue Cash: 91 offers',
  );
});
