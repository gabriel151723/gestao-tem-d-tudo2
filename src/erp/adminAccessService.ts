/**
 * Serviço e regras puras de autorização administrativa multiusuário (`/admins/{uid}`)
 * e tradução amigável de erros do Firebase Authentication.
 */

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  type Firestore,
} from 'firebase/firestore';
import { PRIMARY_ADMIN_EMAIL, type User } from '../firebase';
import { stripUndefinedDeep } from './backupEngine';

export const ADMINS_COLLECTION = 'admins';

export interface AdminUserRecord {
  uid: string;
  email: string;
  role: 'admin';
  displayName?: string;
  addedAt?: string;
  addedByEmail?: string;
}

export interface AdminAuthorizationCheck {
  status: 'authorized' | 'unverified_email' | 'unauthorized';
  isPrimaryAdmin: boolean;
  adminRecord?: AdminUserRecord;
}

export function isPrimaryAdminEmail(email: string | null | undefined): boolean {
  return (email || '').trim().toLowerCase() === PRIMARY_ADMIN_EMAIL.toLowerCase();
}

export function validateAdminRegistrationInput(params: {
  displayName: string;
  email: string;
  password: string;
  requirePassword?: boolean;
  uid?: string;
}): { valid: boolean; error?: string } {
  const displayName = params.displayName.trim();
  const email = params.email.trim().toLowerCase();
  const password = params.password;

  if (displayName.length < 2) {
    return {
      valid: false,
      error: 'Informe o nome ou identificação do operador (mínimo 2 caracteres).',
    };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { valid: false, error: 'Informe um endereço de e-mail válido.' };
  }
  if (isPrimaryAdminEmail(email)) {
    return {
      valid: false,
      error:
        'O e-mail principal já possui acesso administrativo permanente. Para definir uma senha para ele, use o card "Minha Senha de Acesso".',
    };
  }
  if (params.requirePassword !== false && password.length < 6) {
    return {
      valid: false,
      error: 'A senha inicial deve ter pelo menos 6 caracteres.',
    };
  }
  if (params.uid !== undefined) {
    const cleanUid = params.uid.trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
      return {
        valid: false,
        error:
          'UID inválido. Use exatamente o código identificador exibido na tela do usuário.',
      };
    }
  }
  return { valid: true };
}

export function translateFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : '';
  const msg = error instanceof Error ? error.message : String(error || '');
  const haystack = `${code} ${msg}`.toLowerCase();

  if (haystack.includes('auth/invalid-credential') || haystack.includes('auth/wrong-password')) {
    return 'E-mail ou senha incorretos. Confira os dados ou clique em "Esqueci minha senha".';
  }
  if (haystack.includes('auth/user-not-found')) {
    return 'Nenhuma conta encontrada com esse e-mail.';
  }
  if (haystack.includes('auth/invalid-email')) {
    return 'O formato do e-mail informado não é válido.';
  }
  if (haystack.includes('auth/email-already-in-use')) {
    return 'Este e-mail já está cadastrado no Firebase. Caso o usuário já tenha entrado antes, use a opção "Autorizar Conta Existente por UID".';
  }
  if (haystack.includes('auth/weak-password')) {
    return 'A senha é muito fraca. Utilize pelo menos 6 caracteres combinando letras e números.';
  }
  if (haystack.includes('auth/too-many-requests')) {
    return 'Muitas tentativas em sequência. Aguarde alguns minutos antes de tentar novamente.';
  }
  if (haystack.includes('auth/operation-not-allowed')) {
    return 'O login por E-mail/Senha ainda não foi ativado no Firebase Console (Authentication → Sign-in method → E-mail/senha).';
  }
  if (haystack.includes('auth/requires-recent-login')) {
    return 'Por segurança, clique em "Sair", faça login novamente e repita a alteração de senha logo em seguida.';
  }
  if (haystack.includes('auth/popup-closed-by-user')) {
    return 'Janela de login fechada antes da conclusão. Tente novamente.';
  }
  if (haystack.includes('auth/popup-blocked')) {
    return 'O navegador bloqueou a janela de login. Permita pop-ups para este site e tente novamente.';
  }
  if (haystack.includes('auth/network-request-failed')) {
    return 'Falha de conexão com a internet ao autenticar. Verifique sua rede e tente novamente.';
  }
  if (haystack.includes('auth/credential-already-in-use')) {
    return 'Essa credencial já está vinculada a outra conta.';
  }
  return msg || 'Não foi possível concluir a autenticação.';
}

export async function verifyUserAdminAuthorization(
  db: Firestore,
  user: User,
  tokenEmailVerified?: boolean
): Promise<AdminAuthorizationCheck> {
  const primary = isPrimaryAdminEmail(user.email);
  const isVerified =
    Boolean(user.emailVerified) &&
    (tokenEmailVerified === undefined ? true : Boolean(tokenEmailVerified));

  if (!isVerified && !primary) {
    return {
      status: 'unverified_email',
      isPrimaryAdmin: false,
    };
  }
  if (primary) {
    if (!isVerified) {
      return {
        status: 'unverified_email',
        isPrimaryAdmin: true,
      };
    }
    return {
      status: 'authorized',
      isPrimaryAdmin: true,
    };
  }

  const snap = await getDoc(doc(db, ADMINS_COLLECTION, user.uid));
  if (!snap.exists()) {
    return {
      status: 'unauthorized',
      isPrimaryAdmin: false,
    };
  }

  const data = snap.data() as Partial<AdminUserRecord>;
  if (data.role !== 'admin') {
    return {
      status: 'unauthorized',
      isPrimaryAdmin: false,
    };
  }

  return {
    status: 'authorized',
    isPrimaryAdmin: false,
    adminRecord: {
      uid: String(data.uid || user.uid),
      email: String(data.email || user.email || ''),
      role: 'admin',
      displayName:
        typeof data.displayName === 'string' ? data.displayName : undefined,
      addedAt: typeof data.addedAt === 'string' ? data.addedAt : undefined,
      addedByEmail:
        typeof data.addedByEmail === 'string' ? data.addedByEmail : undefined,
    },
  };
}

export async function listAuthorizedAdmins(
  db: Firestore
): Promise<AdminUserRecord[]> {
  const snap = await getDocs(query(collection(db, ADMINS_COLLECTION), limit(100)));
  return snap.docs
    .filter((d) => {
      const data = d.data() as Partial<AdminUserRecord>;
      return data.role === 'admin';
    })
    .map((d) => {
      const data = d.data() as Partial<AdminUserRecord>;
      return {
        uid: String(data.uid || d.id),
        email: String(data.email || ''),
        role: 'admin' as const,
        displayName:
          typeof data.displayName === 'string' ? data.displayName : undefined,
        addedAt: typeof data.addedAt === 'string' ? data.addedAt : undefined,
        addedByEmail:
          typeof data.addedByEmail === 'string' ? data.addedByEmail : undefined,
      };
    })
    .sort((a, b) => (a.email || '').localeCompare(b.email || ''));
}

export async function authorizeAdminInFirestore(
  db: Firestore,
  record: AdminUserRecord
): Promise<void> {
  const cleanUid = record.uid.trim();
  const adminRef = doc(db, ADMINS_COLLECTION, cleanUid);
  const existingSnap = await getDoc(adminRef);

  if (existingSnap.exists()) {
    const existingData = existingSnap.data() as Partial<AdminUserRecord>;
    const updatePayload = stripUndefinedDeep({
      uid: cleanUid,
      email: record.email.trim().toLowerCase(),
      role: 'admin' as const,
      displayName:
        record.displayName?.trim() || existingData.displayName || undefined,
      addedAt: existingData.addedAt,
      addedByEmail: existingData.addedByEmail,
    });
    await setDoc(adminRef, updatePayload);
    return;
  }

  const createPayload = stripUndefinedDeep({
    uid: cleanUid,
    email: record.email.trim().toLowerCase(),
    role: 'admin' as const,
    displayName: record.displayName?.trim() || undefined,
    addedAt: record.addedAt || new Date().toISOString(),
    addedByEmail: record.addedByEmail?.trim().toLowerCase() || undefined,
  });
  await setDoc(adminRef, createPayload);
}

export async function revokeAdminInFirestore(
  db: Firestore,
  targetUid: string,
  targetEmail: string
): Promise<void> {
  if (isPrimaryAdminEmail(targetEmail)) {
    throw new Error(
      'O administrador principal não pode ter o acesso removido.'
    );
  }
  await deleteDoc(doc(db, ADMINS_COLLECTION, targetUid));
}
