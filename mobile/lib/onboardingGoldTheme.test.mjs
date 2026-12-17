import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { colors, radii } from '../shared/theme.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('theme exports champagne-gold CTA tokens', () => {
  assert.equal(colors.gold, '#C9A66B');
  assert.equal(colors.goldSoft, 'rgba(201,166,107,0.85)');
  assert.equal(colors.goldMuted, 'rgba(201,166,107,0.35)');
  assert.equal(colors.creamPill, '#F4E8D1');
  assert.equal(radii.full, 999);
});

test('login email CTA uses cream outline styles and lowercase email copy', () => {
  const login = fs.readFileSync(path.join(root, 'app/login.js'), 'utf8');

  assert.match(login, /borderColor:\s*colors\.creamPill/);
  assert.match(login, /emailBtnText:\s*\{\s*color:\s*colors\.creamPill\s*\}/);
  assert.match(login, /backgroundColor:\s*colors\.creamPill/);
  assert.match(login, /borderRadius:\s*radii\.full/);
  assert.match(login, /minHeight:\s*52/);
  assert.match(login, /Continue with email/);
  assert.equal(login.includes('Continue with Email'), false);
  assert.equal(login.includes('✉️'), false);
  assert.equal(login.includes('dividerText'), false);
  assert.equal(login.includes('>or<'), false);
  assert.equal(/divider:\s*\{/.test(login), false);
});

test('onboarding CTA, skip, and dots use gold theme tokens', () => {
  const onboarding = fs.readFileSync(path.join(root, 'app/onboarding.js'), 'utf8');

  assert.match(onboarding, /skip:\s*\{[^}]*color:\s*colors\.goldSoft/s);
  assert.match(onboarding, /backgroundColor:\s*colors\.goldMuted/);
  assert.match(onboarding, /dotActive:\s*\{\s*backgroundColor:\s*colors\.gold/);
  assert.match(onboarding, /borderColor:\s*colors\.gold/);
  assert.match(onboarding, /ctaText:\s*\{\s*color:\s*colors\.gold/);
  assert.match(onboarding, /borderRadius:\s*radii\.full/);
  assert.match(onboarding, /minHeight:\s*52/);
  assert.match(onboarding, /borderWidth:\s*1\.5/);
});
