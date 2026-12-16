import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { verifyFirebaseIdToken } from '../server/pncpSecurity';

function base64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function createSignedJwt(
  payload: Record<string, unknown>,
  privateKeyPem: string,
  kid = 'test-kid-1'
): string {
  const header = { alg: 'RS256', typ: 'JWT', kid };
  const encodedHeader = base64Url(JSON.stringify(header));
  const encodedPayload = base64Url(JSON.stringify(payload));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${encodedHeader}.${encodedPayload}`);
  signer.end();
  const signature = signer.sign(privateKeyPem);
  return `${encodedHeader}.${encodedPayload}.${base64Url(signature)}`;
}

describe('Auth Hotmail, pt-BR Emails & Unauthorized Screen Hardening', () => {
  it('configura languageCode = pt-BR no auth principal e no provisionador de equipe em src/firebase.ts', () => {
    const firebaseSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/firebase.ts'),
      'utf8'
    );
    assert.match(firebaseSrc, /auth\.languageCode\s*=\s*['"]pt-BR['"]/);
    assert.match(firebaseSrc, /secondaryAuth\.languageCode\s*=\s*['"]pt-BR['"]/);
  });

  it('não expõe UID nem caminho interno de menu na tela de acesso não autorizado (AuthGateView.tsx)', () => {
    const authGateSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AuthGateView.tsx'),
      'utf8'
    );
    assert.equal(authGateSrc.includes('Copiar UID'), false);
    assert.equal(authGateSrc.includes('currentUser.uid'), false);
    assert.equal(authGateSrc.includes('Equipe &amp; Acessos'), false);
    assert.ok(authGateSrc.includes('Hotmail'));
  });

  it('mantém bloqueio padrão de token não verificado em verifyFirebaseIdToken e permite fallback explícito para staff autorizado em /admins', async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const projectId = 'test-project-id';
    const nowSec = Math.floor(Date.now() / 1000);
    const hotmailToken = createSignedJwt(
      {
        aud: projectId,
        iss: `https://securetoken.google.com/${projectId}`,
        sub: 'hotmail-staff-uid-01',
        email: 'cleidison_1000@hotmail.com',
        email_verified: false,
        iat: nowSec - 10,
        exp: nowSec + 3600,
      },
      privateKey
    );

    const deps = {
      fetchCerts: async () => ({
        certs: { 'test-kid-1': publicKey },
        maxAgeSeconds: 3600,
      }),
      nowMs: () => nowSec * 1000,
    };

    // Por padrão continua rejeitando token com email_verified=false
    await assert.rejects(
      () => verifyFirebaseIdToken(hotmailToken, projectId, deps),
      /não verificado/
    );

    // Quando explicitamente autorizado para checagem de /admins/{uid}, valida assinatura e retorna claims
    const verifiedStaff = await verifyFirebaseIdToken(hotmailToken, projectId, {
      ...deps,
      allowUnverifiedEmail: true,
    });
    assert.equal(verifiedStaff.uid, 'hotmail-staff-uid-01');
    assert.equal(verifiedStaff.email, 'cleidison_1000@hotmail.com');
    assert.equal(verifiedStaff.emailVerified, false);
  });

  it('garante que firestore.rules mantém isBootstrappedOwner com isVerifiedUser e autoriza hasAdminDoc por UID provisionado', () => {
    const rulesSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'firestore.rules'),
      'utf8'
    );
    assert.match(
      rulesSrc,
      /function isBootstrappedOwner\(\)\s*\{\s*return isVerifiedUser\(\)/
    );
    assert.match(
      rulesSrc,
      /function hasAdminDoc\(\)\s*\{\s*return isSignedIn\(\)\s*&&\s*exists\(\/databases\/\$\(database\)\/documents\/admins\/\$\(request\.auth\.uid\)\);/
    );
  });
});
