/**
 * Cadastros Auxiliares do ERP:
 * 1) Cadastro de Vendedores (/sellers) — usado em orçamentos manuais, orçamentos de clientes e PDF.
 * 2) Cadastro de Natureza de Operação (/operation_natures) — usado EXCLUSIVAMENTE em NF-e
 *    (nunca impresso no PDF entregue ao cliente).
 */

export const SELLERS_STORAGE_KEY = 'tem_de_tudo_sellers_db_v1';
export const OPERATION_NATURES_STORAGE_KEY = 'tem_de_tudo_operation_natures_db_v1';

export type OperationNatureType = 'peca' | 'servico' | 'ambos';

export const OPERATION_NATURE_TYPE_LABELS: Record<OperationNatureType, string> = {
  peca: 'Peça (NF-e)',
  servico: 'Serviço (NFS-e)',
  ambos: 'Peça e Serviço',
};

export interface SellerItem {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OperationNatureItem {
  id: string;
  description: string;
  cfop: string;
  type: OperationNatureType;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Sugestões fiscais comuns em autopeças e oficinas — inseridas somente
 * quando o operador clica explicitamente no botão de importar sugestões.
 */
export const SUGGESTED_OPERATION_NATURES: Array<
  Omit<OperationNatureItem, 'id' | 'createdAt' | 'updatedAt'>
> = [
  {
    description: 'VENDA DE MERCADORIA ADQUIRIDA OU RECEBIDA DE TERCEIROS',
    cfop: '5102',
    type: 'peca',
    active: true,
  },
  {
    description: 'VENDA DE MERCADORIA SUJEITA A SUBSTITUIÇÃO TRIBUTÁRIA',
    cfop: '5405',
    type: 'peca',
    active: true,
  },
  {
    description: 'PRESTAÇÃO DE SERVIÇO TRIBUTADO PELO ISSQN',
    cfop: '5933',
    type: 'servico',
    active: true,
  },
  {
    description: 'VENDA DE MERCADORIA INTERESTADUAL',
    cfop: '6102',
    type: 'peca',
    active: true,
  },
  {
    description: 'VENDA DE PEÇAS E PRESTAÇÃO DE SERVIÇO CONJUGADA',
    cfop: '5949',
    type: 'ambos',
    active: true,
  },
];

export function normalizeRegistrationDocId(raw: string, prefix: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 128);
  return cleaned || `${prefix}-${Date.now()}`;
}

export function formatCfopInput(raw: string): string {
  return String(raw || '')
    .replace(/\D/g, '')
    .slice(0, 4);
}

// ============================================================================
// VENDEDORES
// ============================================================================

export function normalizeFirestoreSeller(
  docId: string,
  raw: Record<string, unknown>
): SellerItem {
  const nowIso = new Date().toISOString();
  const phone = typeof raw.phone === 'string' ? raw.phone.trim().slice(0, 40) : '';
  const email = typeof raw.email === 'string' ? raw.email.trim().slice(0, 200) : '';

  return {
    id: normalizeRegistrationDocId(String(raw.id || docId), 'VEND'),
    name: String(raw.name || 'Vendedor').trim().slice(0, 120) || 'Vendedor',
    ...(phone ? { phone } : {}),
    ...(email ? { email } : {}),
    active: typeof raw.active === 'boolean' ? raw.active : true,
    createdAt:
      typeof raw.createdAt === 'string' && raw.createdAt.trim()
        ? raw.createdAt.trim().slice(0, 80)
        : nowIso,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
        ? raw.updatedAt.trim().slice(0, 80)
        : nowIso,
  };
}

export function toFirestoreSellerPayload(
  seller: SellerItem
): Record<string, unknown> {
  const nowIso = new Date().toISOString();
  const safeId = normalizeRegistrationDocId(seller.id, 'VEND');
  const phone = seller.phone?.trim().slice(0, 40) || '';
  const email = seller.email?.trim().slice(0, 200) || '';

  return {
    id: safeId,
    name: String(seller.name || '').trim().slice(0, 120),
    ...(phone ? { phone } : {}),
    ...(email ? { email } : {}),
    active: Boolean(seller.active),
    createdAt: (seller.createdAt || nowIso).slice(0, 80),
    updatedAt: (seller.updatedAt || nowIso).slice(0, 80),
  };
}

export function validateSellerDraft(draft: {
  name: string;
  phone?: string;
  email?: string;
}): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name = draft.name.trim();
  const phone = (draft.phone || '').trim();
  const email = (draft.email || '').trim();

  if (!name || name.length < 2) {
    errors.name = 'Informe o nome do vendedor (mínimo 2 caracteres).';
  } else if (name.length > 120) {
    errors.name = 'O nome do vendedor deve ter no máximo 120 caracteres.';
  }

  if (phone && phone.length > 40) {
    errors.phone = 'O telefone deve ter no máximo 40 caracteres.';
  }

  if (email && (!email.includes('@') || email.length > 200)) {
    errors.email = 'Informe um e-mail válido ou deixe em branco.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

// ============================================================================
// NATUREZAS DE OPERAÇÃO (EXCLUSIVO NF-e)
// ============================================================================

export function isValidOperationNatureType(val: unknown): val is OperationNatureType {
  return val === 'peca' || val === 'servico' || val === 'ambos';
}

export function normalizeFirestoreOperationNature(
  docId: string,
  raw: Record<string, unknown>
): OperationNatureItem {
  const nowIso = new Date().toISOString();
  const rawCfop = formatCfopInput(String(raw.cfop || ''));
  const cfop = rawCfop.length === 4 ? rawCfop : '5102';
  const type: OperationNatureType = isValidOperationNatureType(raw.type)
    ? raw.type
    : 'peca';

  return {
    id: normalizeRegistrationDocId(String(raw.id || docId), 'NAT'),
    description:
      String(raw.description || 'VENDA DE MERCADORIA').trim().slice(0, 200) ||
      'VENDA DE MERCADORIA',
    cfop,
    type,
    active: typeof raw.active === 'boolean' ? raw.active : true,
    createdAt:
      typeof raw.createdAt === 'string' && raw.createdAt.trim()
        ? raw.createdAt.trim().slice(0, 80)
        : nowIso,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
        ? raw.updatedAt.trim().slice(0, 80)
        : nowIso,
  };
}

export function toFirestoreOperationNaturePayload(
  nature: OperationNatureItem
): Record<string, unknown> {
  const nowIso = new Date().toISOString();
  const safeId = normalizeRegistrationDocId(nature.id, 'NAT');
  const safeCfop = formatCfopInput(nature.cfop);
  const safeType: OperationNatureType = isValidOperationNatureType(nature.type)
    ? nature.type
    : 'peca';

  return {
    id: safeId,
    description: String(nature.description || '').trim().slice(0, 200),
    cfop: safeCfop,
    type: safeType,
    active: Boolean(nature.active),
    createdAt: (nature.createdAt || nowIso).slice(0, 80),
    updatedAt: (nature.updatedAt || nowIso).slice(0, 80),
  };
}

export function validateOperationNatureDraft(draft: {
  description: string;
  cfop: string;
  type: string;
}): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const description = draft.description.trim();
  const cfop = formatCfopInput(draft.cfop);

  if (!description || description.length < 3) {
    errors.description =
      'Informe a descrição da natureza de operação (mínimo 3 caracteres).';
  } else if (description.length > 200) {
    errors.description = 'A descrição deve ter no máximo 200 caracteres.';
  }

  if (!/^[0-9]{4}$/.test(cfop)) {
    errors.cfop = 'Informe um CFOP válido com exatamente 4 dígitos (ex.: 5102, 5405).';
  }

  if (!isValidOperationNatureType(draft.type)) {
    errors.type = 'Selecione o tipo fiscal (Peça, Serviço ou Ambos).';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}
