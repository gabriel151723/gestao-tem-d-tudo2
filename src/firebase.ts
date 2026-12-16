import { deleteApp, initializeApp } from 'firebase/app';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  linkWithCredential,
  onAuthStateChanged,
  onIdTokenChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
  disableNetwork,
  enableNetwork,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export const PRIMARY_ADMIN_EMAIL = 'gabriel.gold1709@gmail.com';

export const SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
] as const;

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
auth.languageCode = 'pt-BR';
export const googleProvider = new GoogleAuthProvider();
// Não adicionar escopos sensíveis do Google Workspace (ex.: calendar.events) ao login principal:
// isso evita que o OAuth em modo de teste do Google Cloud bloqueie contas Google da equipe no login.
// A permissão do Google Agenda é solicitada sob demanda apenas em connectGoogleCalendarAccess().
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Cache de token OAuth do Google Workspace estritamente em memória (nunca em localStorage/sessionStorage)
let cachedGoogleCalendarAccessToken: string | null = null;
const calendarTokenListeners = new Set<(token: string | null) => void>();

function setCachedGoogleCalendarAccessToken(nextToken: string | null): void {
  cachedGoogleCalendarAccessToken = nextToken;
  calendarTokenListeners.forEach((listener) => {
    try {
      listener(nextToken);
    } catch {
      // Ignore listener failure
    }
  });
}

onAuthStateChanged(auth, (user) => {
  if (!user) {
    setCachedGoogleCalendarAccessToken(null);
  }
});

export function getCachedGoogleCalendarAccessToken(): string | null {
  return cachedGoogleCalendarAccessToken;
}

export function clearCachedGoogleCalendarAccessToken(): void {
  setCachedGoogleCalendarAccessToken(null);
}

export function subscribeGoogleCalendarToken(
  listener: (token: string | null) => void
): () => void {
  calendarTokenListeners.add(listener);
  return () => {
    calendarTokenListeners.delete(listener);
  };
}

export async function connectGoogleCalendarAccess(): Promise<{
  accessToken: string;
  email: string | null;
}> {
  const calendarProvider = new GoogleAuthProvider();
  SCOPES.forEach((scope) => calendarProvider.addScope(scope));
  const currentUser = auth.currentUser;
  const currentEmail = (currentUser?.email || '').trim().toLowerCase();
  const hasGoogleProvider = Boolean(
    currentUser?.providerData?.some((p) => p.providerId === 'google.com')
  );

  calendarProvider.setCustomParameters({
    prompt: 'consent',
    ...(currentEmail && hasGoogleProvider ? { login_hint: currentEmail } : {}),
  });

  const result =
    currentUser && hasGoogleProvider
      ? await reauthenticateWithPopup(currentUser, calendarProvider)
      : await signInWithPopup(auth, calendarProvider);

  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken || null;
  if (!accessToken) {
    throw new Error(
      'Não foi possível obter autorização do Google Agenda. Tente novamente e aceite a permissão de eventos.'
    );
  }

  setCachedGoogleCalendarAccessToken(accessToken);
  return {
    accessToken,
    email: result.user.email || currentUser?.email || null,
  };
}

export async function applyAuthPersistence(
  rememberDevice: boolean
): Promise<void> {
  await setPersistence(
    auth,
    rememberDevice ? browserLocalPersistence : browserSessionPersistence
  );
}

export async function signInWithGoogle(rememberDevice: boolean = true) {
  await applyAuthPersistence(rememberDevice);
  const cred = await signInWithPopup(auth, googleProvider);
  try {
    await cred.user.getIdToken(true);
  } catch {
    // Ignore transient token refresh error
  }
  return cred;
}

export async function signInWithEmailPassword(
  email: string,
  password: string,
  rememberDevice: boolean = true
) {
  await applyAuthPersistence(rememberDevice);
  return signInWithEmailAndPassword(auth, email.trim(), password);
}

export async function sendResetPasswordEmail(email: string): Promise<void> {
  auth.languageCode = 'pt-BR';
  await sendPasswordResetEmail(auth, email.trim());
}

export async function resendUserEmailVerification(user: User): Promise<void> {
  auth.languageCode = 'pt-BR';
  await sendEmailVerification(user);
}

export async function resetFirestoreNetworkForFreshToken(): Promise<void> {
  try {
    await disableNetwork(db);
  } catch {
    // Ignore if network already disabled
  }
  try {
    await enableNetwork(db);
  } catch {
    // Ignore transient enable error
  }
}

export interface VerifiedSessionSnapshot {
  user: User;
  tokenEmailVerified: boolean;
  tokenEmail: string | null;
  signInProvider: string | null;
  tokenWasRefreshed: boolean;
}

/**
 * Garante que o JWT (ID Token) realmente enviado ao Firestore tenha a claim
 * `email_verified == true` atualizada (e não um token em cache anterior à
 * verificação de e-mail ou vinculação de senha). Quando o token é renovado,
 * reinicia a conexão de rede do Firestore para descartar streams com token antigo.
 */
export async function ensureFreshVerifiedSession(
  user: User,
  forceRefresh: boolean = false
): Promise<VerifiedSessionSnapshot> {
  let activeUser = user;
  let tokenWasRefreshed = false;

  if (forceRefresh || !activeUser.emailVerified) {
    try {
      await reload(activeUser);
      activeUser = auth.currentUser || activeUser;
    } catch {
      // Non-fatal reload error
    }
  }

  let tokenResult = await activeUser.getIdTokenResult(forceRefresh);
  if (forceRefresh) {
    tokenWasRefreshed = true;
  }

  let tokenEmailVerified = tokenResult.claims.email_verified === true;

  // Se o perfil ou o JWT em cache ainda não refletir email_verified == true,
  // tenta recarregar o perfil e forçar um novo JWT diretamente do servidor.
  if (!tokenEmailVerified) {
    try {
      await reload(activeUser);
      activeUser = auth.currentUser || activeUser;
    } catch {
      // Non-fatal reload error
    }
    try {
      tokenResult = await activeUser.getIdTokenResult(true);
      tokenWasRefreshed = true;
      tokenEmailVerified = tokenResult.claims.email_verified === true;
    } catch {
      // Keep previous tokenResult
    }
  }

  if (tokenWasRefreshed && tokenEmailVerified) {
    await resetFirestoreNetworkForFreshToken();
  }

  return {
    user: activeUser,
    tokenEmailVerified,
    tokenEmail:
      typeof tokenResult.claims.email === 'string'
        ? tokenResult.claims.email
        : activeUser.email,
    signInProvider: tokenResult.signInProvider,
    tokenWasRefreshed,
  };
}

export async function reloadUserSession(user: User): Promise<User | null> {
  const snapshot = await ensureFreshVerifiedSession(user, true);
  return snapshot.user;
}

export async function linkOrUpdateOwnPassword(
  user: User,
  newPassword: string
): Promise<'linked' | 'updated'> {
  const email = (user.email || '').trim();
  if (!email) {
    throw new Error('A conta atual não possui um e-mail associado.');
  }
  const hasPasswordProvider = user.providerData.some(
    (p) => p.providerId === 'password'
  );
  if (hasPasswordProvider) {
    await updatePassword(user, newPassword);
    return 'updated';
  }
  const credential = EmailAuthProvider.credential(email, newPassword);
  await linkWithCredential(user, credential);
  return 'linked';
}

export async function reauthenticateCurrentUserWithPassword(
  user: User,
  currentPassword: string
): Promise<void> {
  const email = (user.email || '').trim();
  if (!email) {
    throw new Error('A conta atual não possui um e-mail associado.');
  }
  const credential = EmailAuthProvider.credential(email, currentPassword);
  await reauthenticateWithCredential(user, credential);
}

export async function reauthenticateCurrentUserWithGoogle(
  user: User
): Promise<void> {
  const expectedEmail = (user.email || '').trim().toLowerCase();
  const reauthProvider = new GoogleAuthProvider();
  reauthProvider.setCustomParameters({
    prompt: 'select_account',
    ...(expectedEmail ? { login_hint: expectedEmail } : {}),
  });
  await reauthenticateWithPopup(user, reauthProvider);
}

export async function provisionSecondaryAdminAuthUser(params: {
  email: string;
  password: string;
  displayName: string;
}): Promise<{
  uid: string;
  email: string;
  verificationEmailSent: boolean;
}> {
  const cleanEmail = params.email.trim().toLowerCase();
  const cleanName = params.displayName.trim();
  const secondaryAppName = `admin-provisioner-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  const secondaryApp = initializeApp(firebaseConfig, secondaryAppName);
  const secondaryAuth = getAuth(secondaryApp);
  secondaryAuth.languageCode = 'pt-BR';

  try {
    await setPersistence(secondaryAuth, browserSessionPersistence);
    const cred = await createUserWithEmailAndPassword(
      secondaryAuth,
      cleanEmail,
      params.password
    );
    if (cleanName) {
      try {
        await updateProfile(cred.user, { displayName: cleanName });
      } catch {
        // Non-fatal profile name failure
      }
    }
    let verificationEmailSent = false;
    try {
      await sendEmailVerification(cred.user);
      verificationEmailSent = true;
    } catch {
      verificationEmailSent = false;
    }
    return {
      uid: cred.user.uid,
      email: cred.user.email || cleanEmail,
      verificationEmailSent,
    };
  } finally {
    try {
      await signOut(secondaryAuth);
    } catch {
      // Ignore cleanup signOut error
    }
    try {
      await deleteApp(secondaryApp);
    } catch {
      // Ignore cleanup deleteApp error
    }
  }
}

export function signOutFromFirebase() {
  setCachedGoogleCalendarAccessToken(null);
  return signOut(auth);
}

export { onAuthStateChanged, onIdTokenChanged, firebaseConfig };
export type { User };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: boolean | string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

testConnection();
