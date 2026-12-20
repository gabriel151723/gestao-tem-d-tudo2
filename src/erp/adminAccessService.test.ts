import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPrimaryAdminEmail,
  translateFirebaseAuthError,
  validateAdminRegistrationInput,
} from './adminAccessService';
import { PRIMARY_ADMIN_EMAIL } from '../firebase';

test('isPrimaryAdminEmail reconhece apenas o administrador principal (case-insensitive)', () => {
  assert.equal(isPrimaryAdminEmail(PRIMARY_ADMIN_EMAIL), true);
  assert.equal(isPrimaryAdminEmail('  GABRIEL.GOLD1709@GMAIL.COM  '), true);
  assert.equal(isPrimaryAdminEmail('pai@temdetudo.com.br'), false);
  assert.equal(isPrimaryAdminEmail(null), false);
});

test('validateAdminRegistrationInput valida nome, e-mail, senha inicial, UID e impede duplicar admin principal', () => {
  const validNew = validateAdminRegistrationInput({
    displayName: 'Pai / Sócio',
    email: 'pai@temdetudo.com.br',
    password: 'SenhaSegura123',
    requirePassword: true,
  });
  assert.equal(validNew.valid, true);

  const weakPass = validateAdminRegistrationInput({
    displayName: 'Pai',
    email: 'pai@temdetudo.com.br',
    password: '123',
    requirePassword: true,
  });
  assert.equal(weakPass.valid, false);
  assert.match(weakPass.error || '', /6 caracteres/i);

  const duplicatePrimary = validateAdminRegistrationInput({
    displayName: 'Gabriel',
    email: PRIMARY_ADMIN_EMAIL,
    password: 'SenhaSegura123',
    requirePassword: true,
  });
  assert.equal(duplicatePrimary.valid, false);
  assert.match(duplicatePrimary.error || '', /principal/i);

  const validUidOnly = validateAdminRegistrationInput({
    displayName: 'Pai Google',
    email: 'pai.google@gmail.com',
    password: '',
    requirePassword: false,
    uid: 'uid_pai_google_123',
  });
  assert.equal(validUidOnly.valid, true);

  const badUid = validateAdminRegistrationInput({
    displayName: 'Pai Google',
    email: 'pai.google@gmail.com',
    password: '',
    requirePassword: false,
    uid: '../hack',
  });
  assert.equal(badUid.valid, false);
});

test('translateFirebaseAuthError traduz códigos Firebase Auth comuns para PT-BR claro', () => {
  assert.match(
    translateFirebaseAuthError({ code: 'auth/invalid-credential', message: 'auth/invalid-credential' }),
    /E-mail ou senha incorretos/i
  );
  assert.match(
    translateFirebaseAuthError({ code: 'auth/operation-not-allowed', message: 'auth/operation-not-allowed' }),
    /Firebase Console/i
  );
  assert.match(
    translateFirebaseAuthError({ code: 'auth/email-already-in-use', message: 'auth/email-already-in-use' }),
    /UID/i
  );
  assert.match(
    translateFirebaseAuthError({
      code: 'auth/unauthorized-domain',
      message: 'Firebase: Error (auth/unauthorized-domain).',
    }),
    /Authorized domains/i
  );
});
