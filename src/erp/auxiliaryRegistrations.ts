/**
 * Cadastros Auxiliares do ERP:
 * 1) Cadastro de Vendedores (/sellers) — usado em orçamentos manuais, orçamentos de clientes e PDF.
 * 2) Cadastro de Natureza de Operação (/operation_natures) — matriz fiscal usada em NF-e / NFS-e,
 *    Licitações e Entrada de XML (nunca impressa no PDF entregue ao cliente).
 */

export const SELLERS_STORAGE_KEY = 'tem_de_tudo_sellers_db_v1';
export const OPERATION_NATURES_STORAGE_KEY = 'tem_de_tudo_operation_natures_db_v1';

export type OperationNatureType = 'peca' | 'servico' | 'ambos';
export type OperationNatureDirection = 'saida' | 'entrada';
export type NfePurposeCode = 'normal' | 'complementar' | 'ajuste' | 'devolucao';

export const OPERATION_NATURE_TYPE_LABELS: Record<OperationNatureType, string> = {
  peca: 'Peça (NF-e)',
  servico: 'Serviço (NFS-e)',
  ambos: 'Peça e Serviço',
};

export const OPERATION_DIRECTION_LABELS: Record<OperationNatureDirection, string> = {
  saida: 'Saída',
  entrada: 'Entrada',
};

export const NFE_PURPOSE_LABELS: Record<NfePurposeCode, string> = {
  normal: '1 · NF-e Normal',
  complementar: '2 · NF-e Complementar',
  ajuste: '3 · NF-e de Ajuste',
  devolucao: '4 · Devolução de Mercadoria',
};

export const FISCAL_ORIGIN_OPTIONS: ReadonlyArray<{ code: string; label: string }> = [
  { code: '0', label: '0 — Nacional (exceto códigos 3, 4, 5 e 8)' },
  { code: '1', label: '1 — Estrangeira (Importação direta)' },
  { code: '2', label: '2 — Estrangeira (Adquirida no mercado interno)' },
  { code: '3', label: '3 — Nacional (Conteúdo importação > 40% e ≤ 70%)' },
  { code: '4', label: '4 — Nacional (Processos produtivos básicos)' },
  { code: '5', label: '5 — Nacional (Conteúdo importação ≤ 40%)' },
  { code: '6', label: '6 — Estrangeira (Importação direta sem similar)' },
  { code: '7', label: '7 — Estrangeira (Mercado interno sem similar)' },
  { code: '8', label: '8 — Nacional (Conteúdo importação > 70%)' },
];

export const FISCAL_CSOSN_OPTIONS: ReadonlyArray<{ code: string; label: string }> = [
  { code: '102', label: '102 — Tributada Simples Nacional sem permissão de crédito' },
  { code: '500', label: '500 — ICMS cobrado anteriormente por ST (Autopeças ST)' },
  { code: '101', label: '101 — Tributada Simples Nacional com permissão de crédito' },
  { code: '103', label: '103 — Isenção de ICMS no Simples Nacional (faixa receita)' },
  { code: '300', label: '300 — Imune' },
  { code: '400', label: '400 — Não tributada pelo Simples Nacional' },
  { code: '900', label: '900 — Outros (Simples Nacional)' },
  { code: '00', label: '00 — Tributada integralmente (Regime Normal)' },
  { code: '20', label: '20 — Com redução de base de cálculo (Regime Normal)' },
  { code: '40', label: '40 — Isenta (Regime Normal)' },
  { code: '41', label: '41 — Não tributada (Regime Normal)' },
  { code: '60', label: '60 — ICMS cobrado anteriormente por ST (Regime Normal)' },
];

export const FISCAL_UNIT_OPTIONS: readonly string[] = [
  'UN',
  'PC',
  'CX',
  'KIT',
  'JG',
  'PAR',
  'LT',
  'MT',
  'KG',
];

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
  direction?: OperationNatureDirection;
  nfePurpose?: NfePurposeCode;
  defaultCsosn?: string;
  movesStock?: boolean;
  generatesFinancial?: boolean;
  notes?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Sugestões fiscais comuns em autopeças, oficinas e vendas para órgãos públicos —
 * inseridas somente quando o operador clica explicitamente no botão de carregar sugestões.
 */
export const SUGGESTED_OPERATION_NATURES: Array<
  Omit<OperationNatureItem, 'id' | 'createdAt' | 'updatedAt'>
> = [
  {
    description: 'VENDA DE MERCADORIA ADQUIRIDA OU RECEBIDA DE TERCEIROS',
    cfop: '5102',
    type: 'peca',
    direction: 'saida',
    nfePurpose: 'normal',
    defaultCsosn: '102',
    movesStock: true,
    generatesFinancial: true,
    active: true,
  },
  {
    description: 'VENDA DE MERCADORIA SUJEITA A SUBSTITUIÇÃO TRIBUTÁRIA',
    cfop: '5405',
    type: 'peca',
    direction: 'saida',
    nfePurpose: 'normal',
    defaultCsosn: '500',
    movesStock: true,
    generatesFinancial: true,
    active: true,
  },
  {
    description: 'PRESTAÇÃO DE SERVIÇO TRIBUTADO PELO ISSQN',
    cfop: '5933',
    type: 'servico',
    direction: 'saida',
    nfePurpose: 'normal',
    defaultCsosn: '400',
    movesStock: false,
    generatesFinancial: true,
    active: true,
  },
  {
    description: 'VENDA DE MERCADORIA INTERESTADUAL',
    cfop: '6102',
    type: 'peca',
    direction: 'saida',
    nfePurpose: 'normal',
    defaultCsosn: '102',
    movesStock: true,
    generatesFinancial: true,
    active: true,
  },
  {
    description: 'VENDA DE PEÇAS E PRESTAÇÃO DE SERVIÇO CONJUGADA',
    cfop: '5949',
    type: 'ambos',
    direction: 'saida',
    nfePurpose: 'normal',
    defaultCsosn: '102',
    movesStock: true,
    generatesFinancial: true,
    active: true,
  },
  {
    description: 'VENDA PARA ÓRGÃO PÚBLICO / LICITAÇÃO (INTERNA)',
    cfop: '5102',
    type: 'peca',
    direction: 'saida',
    nfePurpose: 'normal',
    defaultCsosn: '102',
    movesStock: true,
    generatesFinancial: true,
    notes: 'Fornecimento via Processo Licitatório / Nota de Empenho.',
    active: true,
  },
  {
    description: 'DEVOLUÇÃO DE COMPRA PARA COMERCIALIZAÇÃO',
    cfop: '5202',
    type: 'peca',
    direction: 'saida',
    nfePurpose: 'devolucao',
    defaultCsosn: '900',
    movesStock: true,
    generatesFinancial: false,
    active: true,
  },
  {
    description: 'COMPRA PARA COMERCIALIZAÇÃO (DENTRO DO ESTADO)',
    cfop: '1102',
    type: 'peca',
    direction: 'entrada',
    nfePurpose: 'normal',
    defaultCsosn: '102',
    movesStock: true,
    generatesFinancial: true,
    active: true,
  },
  {
    description: 'COMPRA PARA COMERCIALIZAÇÃO (OUTRO ESTADO)',
    cfop: '2102',
    type: 'peca',
    direction: 'entrada',
    nfePurpose: 'normal',
    defaultCsosn: '102',
    movesStock: true,
    generatesFinancial: true,
    active: true,
  },
  {
    description: 'COMPRA DE MERCADORIA COM SUBSTITUIÇÃO TRIBUTÁRIA (ESTADO)',
    cfop: '1403',
    type: 'peca',
    direction: 'entrada',
    nfePurpose: 'normal',
    defaultCsosn: '500',
    movesStock: true,
    generatesFinancial: true,
    active: true,
  },
  {
    description: 'COMPRA DE MERCADORIA COM SUBSTITUIÇÃO TRIBUTÁRIA (OUTRO ESTADO)',
    cfop: '2403',
    type: 'peca',
    direction: 'entrada',
    nfePurpose: 'normal',
    defaultCsosn: '500',
    movesStock: true,
    generatesFinancial: true,
    active: true,
  },
  {
    description: 'DEVOLUÇÃO DE VENDA DE MERCADORIA',
    cfop: '1202',
    type: 'peca',
    direction: 'entrada',
    nfePurpose: 'devolucao',
    defaultCsosn: '102',
    movesStock: true,
    generatesFinancial: false,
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

export function normalizeCestDigits(raw: string | undefined): string {
  return String(raw || '')
    .replace(/\D/g, '')
    .slice(0, 7);
}

export function formatCestCode(raw: string | undefined): string {
  const digits = normalizeCestDigits(raw);
  if (digits.length <= 2) return digits;
  if (digits.length <= 5) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 7)}`;
}

export function isValidCestCode(raw: string | undefined): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return true; // Opcional
  return normalizeCestDigits(trimmed).length === 7;
}

export function normalizeCsosnDigits(raw: string | undefined): string {
  return String(raw || '')
    .replace(/\D/g, '')
    .slice(0, 3);
}

export function isValidCsosnCode(raw: string | undefined): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return true; // Opcional
  const digits = normalizeCsosnDigits(trimmed);
  return digits.length === 2 || digits.length === 3;
}

export function isValidFiscalOrigin(raw: string | undefined): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return true; // Opcional
  return /^[0-8]$/.test(trimmed);
}

export function isValidOperationDirection(
  val: unknown
): val is OperationNatureDirection {
  return val === 'saida' || val === 'entrada';
}

export function isValidNfePurpose(val: unknown): val is NfePurposeCode {
  return (
    val === 'normal' ||
    val === 'complementar' ||
    val === 'ajuste' ||
    val === 'devolucao'
  );
}

export function inferOperationDirectionFromCfop(
  cfop: string
): OperationNatureDirection {
  const clean = formatCfopInput(cfop);
  if (clean.startsWith('1') || clean.startsWith('2') || clean.startsWith('3')) {
    return 'entrada';
  }
  return 'saida';
}

/**
 * Converte automaticamente o CFOP de saída emitido pelo fornecedor na NF-e XML
 * para o CFOP correspondente de ENTRADA na escrituração da autopeças.
 */
const SUPPLIER_TO_ENTRY_CFOP_MAP: Record<string, string> = {
  // Vendas internas (mesmo estado) -> Compras internas (1xxx)
  '5101': '1102',
  '5102': '1102',
  '5103': '1102',
  '5104': '1102',
  '5105': '1102',
  '5106': '1102',
  '5109': '1102',
  '5110': '1102',
  '5116': '1102',
  '5117': '1102',
  '5118': '1102',
  '5119': '1102',
  '5120': '1102',
  // Substituição Tributária interna -> Compra ST interna (1403)
  '5401': '1403',
  '5402': '1403',
  '5403': '1403',
  '5405': '1403',
  // Bonificação / Remessa / Outras saídas internas
  '5910': '1910',
  '5911': '1911',
  '5949': '1949',
  // Vendas interestaduais (outro estado) -> Compras interestaduais (2xxx)
  '6101': '2102',
  '6102': '2102',
  '6103': '2102',
  '6104': '2102',
  '6105': '2102',
  '6106': '2102',
  '6107': '2102',
  '6108': '2102',
  '6109': '2102',
  '6110': '2102',
  '6116': '2102',
  '6117': '2102',
  '6118': '2102',
  '6119': '2102',
  '6120': '2102',
  // Substituição Tributária interestadual -> Compra ST interestadual (2403)
  '6401': '2403',
  '6402': '2403',
  '6403': '2403',
  '6404': '2403',
  // Bonificação / Remessa / Outras saídas interestaduais
  '6910': '2910',
  '6911': '2911',
  '6949': '2949',
};

export function convertSupplierCfopToEntryCfop(supplierCfop: string): string {
  const clean = formatCfopInput(supplierCfop);
  if (clean.length !== 4) return '';

  // Se já vier como entrada (1xxx, 2xxx, 3xxx), preserva
  if (clean.startsWith('1') || clean.startsWith('2') || clean.startsWith('3')) {
    return clean;
  }

  const mapped = SUPPLIER_TO_ENTRY_CFOP_MAP[clean];
  if (mapped) return mapped;

  const first = clean[0];
  const rest = clean.slice(1);
  if (first === '5') return `1${rest}`;
  if (first === '6') return `2${rest}`;
  if (first === '7') return `3${rest}`;
  return clean;
}

/**
 * Determina o CFOP de entrada predominante dos itens de um XML e encontra
 * a melhor Natureza de Operação de entrada cadastrada no ERP.
 */
export function suggestEntryOperationNature(
  supplierCfops: ReadonlyArray<string>,
  operationNatures: ReadonlyArray<OperationNatureItem>
): { entryCfop: string; matchedNature?: OperationNatureItem } {
  const counts = new Map<string, number>();
  for (const rawCfop of supplierCfops) {
    const entry = convertSupplierCfopToEntryCfop(rawCfop);
    if (entry.length === 4) {
      counts.set(entry, (counts.get(entry) || 0) + 1);
    }
  }

  let predominantEntryCfop = '';
  let maxCount = 0;
  for (const [cfop, count] of counts.entries()) {
    if (count > maxCount) {
      maxCount = count;
      predominantEntryCfop = cfop;
    }
  }

  const activeNatures = operationNatures.filter((n) => n.active);
  const entryNatures = activeNatures.filter(
    (n) => (n.direction || inferOperationDirectionFromCfop(n.cfop)) === 'entrada'
  );

  if (predominantEntryCfop) {
    const exactEntry = entryNatures.find((n) => n.cfop === predominantEntryCfop);
    if (exactEntry) {
      return { entryCfop: predominantEntryCfop, matchedNature: exactEntry };
    }
    const exactAny = activeNatures.find((n) => n.cfop === predominantEntryCfop);
    if (exactAny) {
      return { entryCfop: predominantEntryCfop, matchedNature: exactAny };
    }
  }

  return {
    entryCfop: predominantEntryCfop || '1102',
    ...(entryNatures[0] ? { matchedNature: entryNatures[0] } : {}),
  };
}

/**
 * Sugere CSOSN e CFOP padrão de venda para um produto importado via XML de compra
 * conforme presença de Substituição Tributária (ST) ou CEST.
 */
export function suggestProductSaleFiscalDefaults(params: {
  supplierCfop?: string;
  icmsStValue?: number;
  cest?: string;
}): { defaultCsosn: string; defaultCfop: string } {
  const cleanCfop = formatCfopInput(params.supplierCfop || '');
  const isStByCfop =
    cleanCfop === '5401' ||
    cleanCfop === '5402' ||
    cleanCfop === '5403' ||
    cleanCfop === '5405' ||
    cleanCfop === '6401' ||
    cleanCfop === '6402' ||
    cleanCfop === '6403' ||
    cleanCfop === '6404' ||
    cleanCfop === '1403' ||
    cleanCfop === '2403';
  const hasSt = isStByCfop || (Number(params.icmsStValue) || 0) > 0;

  if (hasSt) {
    return { defaultCsosn: '500', defaultCfop: '5405' };
  }
  return { defaultCsosn: '102', defaultCfop: '5102' };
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
// NATUREZAS DE OPERAÇÃO (MATRIZ FISCAL NF-e / NFS-e / ENTRADA XML)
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
  const direction: OperationNatureDirection = isValidOperationDirection(
    raw.direction
  )
    ? raw.direction
    : inferOperationDirectionFromCfop(cfop);
  const nfePurpose: NfePurposeCode = isValidNfePurpose(raw.nfePurpose)
    ? raw.nfePurpose
    : 'normal';
  const defaultCsosn = normalizeCsosnDigits(
    typeof raw.defaultCsosn === 'string' ? raw.defaultCsosn : ''
  );
  const movesStock =
    typeof raw.movesStock === 'boolean' ? raw.movesStock : type !== 'servico';
  const generatesFinancial =
    typeof raw.generatesFinancial === 'boolean' ? raw.generatesFinancial : true;
  const notes =
    typeof raw.notes === 'string' && raw.notes.trim()
      ? raw.notes.trim().slice(0, 400)
      : '';

  return {
    id: normalizeRegistrationDocId(String(raw.id || docId), 'NAT'),
    description:
      String(raw.description || 'VENDA DE MERCADORIA').trim().slice(0, 200) ||
      'VENDA DE MERCADORIA',
    cfop,
    type,
    direction,
    nfePurpose,
    ...(defaultCsosn.length >= 2 ? { defaultCsosn } : {}),
    movesStock,
    generatesFinancial,
    ...(notes ? { notes } : {}),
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
  const safeDirection: OperationNatureDirection = isValidOperationDirection(
    nature.direction
  )
    ? nature.direction
    : inferOperationDirectionFromCfop(safeCfop);
  const safePurpose: NfePurposeCode = isValidNfePurpose(nature.nfePurpose)
    ? nature.nfePurpose
    : 'normal';
  const safeCsosn = normalizeCsosnDigits(nature.defaultCsosn);
  const safeNotes = (nature.notes || '').trim().slice(0, 400);

  return {
    id: safeId,
    description: String(nature.description || '').trim().slice(0, 200),
    cfop: safeCfop,
    type: safeType,
    direction: safeDirection,
    nfePurpose: safePurpose,
    ...(safeCsosn.length >= 2 ? { defaultCsosn: safeCsosn } : {}),
    movesStock:
      typeof nature.movesStock === 'boolean'
        ? nature.movesStock
        : safeType !== 'servico',
    generatesFinancial:
      typeof nature.generatesFinancial === 'boolean'
        ? nature.generatesFinancial
        : true,
    ...(safeNotes ? { notes: safeNotes } : {}),
    active: Boolean(nature.active),
    createdAt: (nature.createdAt || nowIso).slice(0, 80),
    updatedAt: (nature.updatedAt || nowIso).slice(0, 80),
  };
}

export function validateOperationNatureDraft(draft: {
  description: string;
  cfop: string;
  type: string;
  direction?: string;
  nfePurpose?: string;
  defaultCsosn?: string;
  notes?: string;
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
    errors.cfop = 'Informe um CFOP válido com exatamente 4 dígitos (ex.: 5102, 5405, 1102).';
  }

  if (!isValidOperationNatureType(draft.type)) {
    errors.type = 'Selecione o tipo fiscal (Peça, Serviço ou Ambos).';
  }

  if (draft.direction && !isValidOperationDirection(draft.direction)) {
    errors.direction = 'Selecione se a operação é de Entrada ou Saída.';
  }

  if (draft.nfePurpose && !isValidNfePurpose(draft.nfePurpose)) {
    errors.nfePurpose = 'Selecione uma finalidade de NF-e válida.';
  }

  if (draft.defaultCsosn && !isValidCsosnCode(draft.defaultCsosn)) {
    errors.defaultCsosn = 'CSOSN/CST inválido (use 2 ou 3 dígitos, ex.: 102, 500, 00).';
  }

  if (draft.notes && draft.notes.trim().length > 400) {
    errors.notes = 'As informações complementares devem ter no máximo 400 caracteres.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}
