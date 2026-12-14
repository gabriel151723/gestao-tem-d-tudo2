/**
 * Motor de Importação CSV / Planilhas (Matrix · Firebird · IBExpert · Excel)
 *
 * Converte exportações CSV/TXT geradas pelo IBExpert (Firebird do sistema Matrix),
 * LibreOffice ou Microsoft Excel em registros validados para o ERP e Firestore:
 * - Produtos & Estoque (/products + /product_internal_costs)
 * - Clientes (/customers)
 * - Fornecedores (/suppliers)
 * - Financeiro — Contas a Receber e Contas a Pagar (/financial_entries)
 */

import {
  AUTOMOTIVE_SYSTEMS,
  VEHICLE_CATEGORIES,
  formatSequentialProductCode,
  getHighestSequentialProductCode,
  getStockStatusFromQuantity,
  parseSequentialProductCode,
  sanitizeDocumentId,
  toFirestoreProductPayload,
  type FirestoreProductPayload,
  type Product,
} from './erpLogic';
import {
  fromCents,
  parseStrictFiniteNumber,
  roundQuantity,
  toCents,
} from './pricingAndWhatsApp';
import { normalizeRegistrationDocId } from './auxiliaryRegistrations';
import {
  formatCepInput,
  formatCpfCnpjInput,
  isPublicAgencyNaturezaJuridica,
  onlyDigits,
} from './brazilLookup';
import {
  isValidCustomerType,
  toFirestoreCustomerPayload,
  toFirestoreSupplierPayload,
  type CustomerItem,
  type CustomerType,
  type SupplierItem,
} from './customerSupplierRegistrations';
import {
  getTodayIsoDate,
  isValidIsoDate,
  toFirestoreFinancialEntryPayload,
  type FinancialCategory,
  type FinancialEntry,
  type FinancialEntryStatus,
  type FinancialEntryType,
} from './financialModule';

export type CsvImportEntityType =
  | 'products'
  | 'customers'
  | 'suppliers'
  | 'financial';

export type CsvDuplicatePolicy = 'update_existing' | 'skip_existing';

export interface CsvEntityFieldSpec {
  key: string;
  label: string;
  required?: boolean;
  aliases: readonly string[];
  help?: string;
}

export interface ParsedCsvTable {
  delimiter: ';' | ',' | '\t' | '|';
  headers: string[];
  rows: string[][];
  encodingUsed: 'utf-8' | 'windows-1252';
}

export type CsvColumnMapping = Record<string, number | null>;

export interface CsvProductImportPayload {
  publicProduct: FirestoreProductPayload;
  productViewPatch: Partial<Product>;
  costPrice?: number;
  allocatedSeqNumber?: number;
}

export interface CsvImportPreviewRow<T = unknown> {
  rowNumber: number; // Número da linha no arquivo (2 = primeira linha após cabeçalho)
  status: 'create' | 'update' | 'skip' | 'error';
  label: string;
  secondaryLabel: string;
  reason?: string;
  existingId?: string;
  payload?: T;
}

export interface CsvImportPlanStats {
  totalRows: number;
  createCount: number;
  updateCount: number;
  skipCount: number;
  errorCount: number;
}

export interface CsvImportPlan {
  entityType: CsvImportEntityType;
  duplicatePolicy: CsvDuplicatePolicy;
  rows: CsvImportPreviewRow[];
  stats: CsvImportPlanStats;
  highestAllocatedSeqNumber: number;
}

export interface CsvImportExecutionResult {
  ok: boolean;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  errorMessage?: string;
}

export const CSV_ENTITY_LABELS: Record<CsvImportEntityType, string> = {
  products: 'Produtos & Estoque',
  customers: 'Clientes',
  suppliers: 'Fornecedores',
  financial: 'Financeiro (Pagar/Receber)',
};

export const CSV_ENTITY_FIELDS: Record<
  CsvImportEntityType,
  readonly CsvEntityFieldSpec[]
> = {
  products: [
    {
      key: 'sku',
      label: 'Código / SKU',
      aliases: [
        'sku',
        'codprod',
        'cod_prod',
        'cod_produto',
        'codigo',
        'cod',
        'id',
        'id_produto',
        'cod_interno',
        'codigo_interno',
        'codigo_produto',
        'prod_cod',
      ],
      help: 'Se vazio, o ERP gera código sequencial automático.',
    },
    {
      key: 'name',
      label: 'Descrição / Nome da Peça',
      required: true,
      aliases: [
        'descricao',
        'desc_produto',
        'descr',
        'produto',
        'nome',
        'nome_produto',
        'peca',
        'item',
        'titulo',
        'description',
        'name',
      ],
    },
    {
      key: 'oem',
      label: 'Código Fabricante / OEM / EAN',
      aliases: [
        'oem',
        'referencia',
        'ref',
        'cod_fab',
        'cod_fabricante',
        'codfab',
        'num_fab',
        'codigo_original',
        'cod_original',
        'part_number',
        'codbarras',
        'cod_barras',
        'ean',
        'gtin',
      ],
    },
    {
      key: 'brand',
      label: 'Marca / Fabricante',
      aliases: ['marca', 'fabricante', 'brand', 'nome_marca'],
    },
    {
      key: 'stock',
      label: 'Estoque Atual',
      aliases: [
        'estoque',
        'qtd',
        'qtde',
        'qtd_atual',
        'qtdatual',
        'saldo',
        'saldo_estoque',
        'quantidade',
        'stock',
        'est_atual',
        'estatual',
      ],
    },
    {
      key: 'costPrice',
      label: 'Preço de Custo (R$)',
      aliases: [
        'custo',
        'preco_custo',
        'precocusto',
        'vlr_custo',
        'valor_custo',
        'p_custo',
        'custocompra',
        'custo_compra',
        'custo_medio',
        'cost_price',
        'cost',
      ],
    },
    {
      key: 'referencePrice',
      label: 'Preço de Venda (R$)',
      aliases: [
        'preco',
        'preco_venda',
        'precovenda',
        'vlr_venda',
        'valor_venda',
        'p_venda',
        'venda',
        'preco_unitario',
        'vlr_unit',
        'valor_unitario',
        'reference_price',
        'price',
      ],
    },
    {
      key: 'category',
      label: 'Categoria / Linha',
      aliases: [
        'categoria',
        'linha',
        'grupo',
        'familia',
        'segmento',
        'category',
      ],
    },
    {
      key: 'system',
      label: 'Sistema Automotivo',
      aliases: ['sistema', 'subgrupo', 'sub_grupo', 'departamento', 'setor', 'system'],
    },
    {
      key: 'application',
      label: 'Aplicação / Observação',
      aliases: [
        'aplicacao',
        'obs',
        'observacao',
        'observacoes',
        'detalhes',
        'complemento',
        'application',
      ],
    },
    {
      key: 'vehicleModel',
      label: 'Veículo / Máquina',
      aliases: [
        'veiculo',
        'modelo',
        'modelo_veiculo',
        'maquina',
        'vehicle_model',
      ],
    },
    {
      key: 'vehicleYear',
      label: 'Ano Aplicação',
      aliases: ['ano', 'ano_modelo', 'vehicle_year'],
    },
    {
      key: 'ncm',
      label: 'NCM',
      aliases: ['ncm', 'cod_ncm', 'ncm_sh', 'classificacao_fiscal'],
    },
    {
      key: 'cest',
      label: 'CEST',
      aliases: ['cest', 'cod_cest'],
    },
    {
      key: 'fiscalUnit',
      label: 'Unidade (UN/PC/MT)',
      aliases: ['un', 'und', 'unidade', 'unid', 'u_com', 'medida', 'fiscal_unit'],
    },
    {
      key: 'defaultCfop',
      label: 'CFOP Padrão',
      aliases: ['cfop', 'cfop_padrao', 'default_cfop'],
    },
    {
      key: 'defaultCsosn',
      label: 'CSOSN / CST',
      aliases: ['csosn', 'cst', 'cst_icms', 'default_csosn'],
    },
  ],
  customers: [
    {
      key: 'name',
      label: 'Razão Social / Nome',
      required: true,
      aliases: [
        'nome',
        'razao',
        'razao_social',
        'razaosocial',
        'cliente',
        'nome_cliente',
        'nome_razao',
        'name',
      ],
    },
    {
      key: 'tradeName',
      label: 'Nome Fantasia',
      aliases: ['fantasia', 'nome_fantasia', 'apelido', 'trade_name'],
    },
    {
      key: 'document',
      label: 'CPF / CNPJ',
      aliases: [
        'cpf_cnpj',
        'cnpj_cpf',
        'cnpj',
        'cpf',
        'cgc',
        'cgc_cpf',
        'documento',
        'doc',
        'document',
      ],
    },
    {
      key: 'stateRegistration',
      label: 'Inscrição Estadual / RG',
      aliases: [
        'ie',
        'insc_estadual',
        'inscricao_estadual',
        'rg',
        'ie_rg',
        'state_registration',
      ],
    },
    {
      key: 'customerType',
      label: 'Tipo (Órgão / PJ / PF)',
      aliases: [
        'tipo',
        'tipo_cliente',
        'tipo_pessoa',
        'natureza',
        'customer_type',
      ],
    },
    {
      key: 'phone',
      label: 'Telefone / WhatsApp',
      aliases: [
        'telefone',
        'fone',
        'celular',
        'whatsapp',
        'tel',
        'fone1',
        'contato_fone',
        'phone',
      ],
    },
    {
      key: 'contactName',
      label: 'Contato / Responsável',
      aliases: ['contato', 'responsavel', 'comprador', 'nome_contato', 'contact_name'],
    },
    {
      key: 'email',
      label: 'E-mail',
      aliases: ['email', 'e_mail', 'mail', 'correio'],
    },
    {
      key: 'zipCode',
      label: 'CEP',
      aliases: ['cep', 'cod_postal', 'zip_code'],
    },
    {
      key: 'address',
      label: 'Endereço / Logradouro',
      aliases: ['endereco', 'logradouro', 'rua', 'av', 'address'],
    },
    {
      key: 'addressNumber',
      label: 'Número do Endereço',
      aliases: ['numero', 'nro', 'num', 'end_numero'],
    },
    {
      key: 'neighborhood',
      label: 'Bairro',
      aliases: ['bairro', 'setor', 'neighborhood'],
    },
    {
      key: 'city',
      label: 'Cidade / Município',
      aliases: ['cidade', 'municipio', 'nome_cidade', 'city'],
    },
    {
      key: 'state',
      label: 'UF / Estado',
      aliases: ['uf', 'estado', 'sigla_uf', 'state'],
    },
    {
      key: 'cityState',
      label: 'Cidade/UF (Junto)',
      aliases: ['cidade_uf', 'municipio_uf', 'city_state'],
    },
    {
      key: 'notes',
      label: 'Observações',
      aliases: ['obs', 'observacao', 'observacoes', 'historico', 'notes'],
    },
  ],
  suppliers: [
    {
      key: 'name',
      label: 'Razão Social / Nome',
      required: true,
      aliases: [
        'nome',
        'razao',
        'razao_social',
        'razaosocial',
        'fornecedor',
        'nome_fornecedor',
        'name',
      ],
    },
    {
      key: 'tradeName',
      label: 'Nome Fantasia',
      aliases: ['fantasia', 'nome_fantasia', 'apelido', 'trade_name'],
    },
    {
      key: 'document',
      label: 'CNPJ / CPF',
      aliases: [
        'cnpj',
        'cpf_cnpj',
        'cnpj_cpf',
        'cgc',
        'cpf',
        'documento',
        'doc',
        'document',
      ],
    },
    {
      key: 'stateRegistration',
      label: 'Inscrição Estadual',
      aliases: ['ie', 'insc_estadual', 'inscricao_estadual', 'state_registration'],
    },
    {
      key: 'phone',
      label: 'Telefone / WhatsApp',
      aliases: ['telefone', 'fone', 'celular', 'whatsapp', 'tel', 'phone'],
    },
    {
      key: 'contactName',
      label: 'Vendedor / Contato',
      aliases: ['contato', 'vendedor', 'representante', 'responsavel', 'contact_name'],
    },
    {
      key: 'email',
      label: 'E-mail',
      aliases: ['email', 'e_mail', 'mail'],
    },
    {
      key: 'zipCode',
      label: 'CEP',
      aliases: ['cep', 'zip_code'],
    },
    {
      key: 'address',
      label: 'Endereço / Logradouro',
      aliases: ['endereco', 'logradouro', 'rua', 'address'],
    },
    {
      key: 'addressNumber',
      label: 'Número',
      aliases: ['numero', 'nro', 'num'],
    },
    {
      key: 'neighborhood',
      label: 'Bairro',
      aliases: ['bairro', 'neighborhood'],
    },
    {
      key: 'city',
      label: 'Cidade / Município',
      aliases: ['cidade', 'municipio', 'city'],
    },
    {
      key: 'state',
      label: 'UF / Estado',
      aliases: ['uf', 'estado', 'state'],
    },
    {
      key: 'cityState',
      label: 'Cidade/UF (Junto)',
      aliases: ['cidade_uf', 'city_state'],
    },
    {
      key: 'categories',
      label: 'Segmento / Linha',
      aliases: ['categoria', 'categorias', 'ramo', 'linha', 'segmento', 'categories'],
    },
    {
      key: 'paymentTerms',
      label: 'Condição de Pagamento',
      aliases: ['cond_pagto', 'pagamento', 'prazo_pagto', 'payment_terms'],
    },
    {
      key: 'deliveryLeadTime',
      label: 'Prazo de Entrega',
      aliases: ['prazo_entrega', 'entrega', 'lead_time', 'delivery_lead_time'],
    },
    {
      key: 'notes',
      label: 'Observações',
      aliases: ['obs', 'observacao', 'observacoes', 'notes'],
    },
  ],
  financial: [
    {
      key: 'type',
      label: 'Tipo (Receber / Pagar)',
      aliases: ['tipo', 'tipo_titulo', 'natureza', 'operacao', 'dc', 'd_c', 'type'],
      help: 'Se não houver coluna Tipo, selecione abaixo o padrão do arquivo.',
    },
    {
      key: 'description',
      label: 'Descrição / Documento / NF',
      required: true,
      aliases: [
        'descricao',
        'historico',
        'titulo',
        'documento',
        'num_doc',
        'nf',
        'nota',
        'description',
      ],
    },
    {
      key: 'counterpartyName',
      label: 'Cliente / Fornecedor',
      required: true,
      aliases: [
        'cliente_fornecedor',
        'pessoa',
        'sacado',
        'cedente',
        'cliente',
        'fornecedor',
        'favorecido',
        'nome',
        'counterparty',
        'counterparty_name',
      ],
    },
    {
      key: 'counterpartyDocument',
      label: 'CPF / CNPJ',
      aliases: ['cpf_cnpj', 'cnpj_cpf', 'cnpj', 'cpf', 'cgc', 'counterparty_document'],
    },
    {
      key: 'amount',
      label: 'Valor (R$)',
      required: true,
      aliases: [
        'valor',
        'valor_original',
        'valor_titulo',
        'vlr_titulo',
        'valor_total',
        'vlr',
        'amount',
      ],
    },
    {
      key: 'paidAmount',
      label: 'Valor Pago (R$)',
      aliases: [
        'valor_pago',
        'vlr_pago',
        'pago',
        'baixado',
        'valor_baixado',
        'paid_amount',
      ],
    },
    {
      key: 'issueDate',
      label: 'Data de Emissão',
      aliases: ['emissao', 'data_emissao', 'dt_emissao', 'data', 'issue_date'],
    },
    {
      key: 'dueDate',
      label: 'Data de Vencimento',
      aliases: [
        'vencimento',
        'data_vencimento',
        'dt_venc',
        'dt_vencimento',
        'vcto',
        'due_date',
      ],
    },
    {
      key: 'paidDate',
      label: 'Data de Pagamento / Baixa',
      aliases: ['data_pagamento', 'dt_pagto', 'dt_baixa', 'paid_date'],
    },
    {
      key: 'status',
      label: 'Situação (Aberto/Pago)',
      aliases: ['situacao', 'status', 'quitado', 'pago_sn', 'baixado_sn'],
    },
    {
      key: 'category',
      label: 'Categoria Financeira',
      aliases: ['categoria', 'plano_contas', 'conta', 'category'],
    },
    {
      key: 'paymentMethod',
      label: 'Forma de Pagamento',
      aliases: ['forma_pagto', 'especie', 'portador', 'meio', 'payment_method'],
    },
    {
      key: 'notes',
      label: 'Observações',
      aliases: ['obs', 'observacao', 'observacoes', 'complemento', 'notes'],
    },
  ],
};

export interface MatrixIbexpertSqlHint {
  id: string;
  title: string;
  description: string;
  sql: string;
}

export const MATRIX_IBEXPERT_SQL_HINTS: readonly MatrixIbexpertSqlHint[] = [
  {
    id: 'list_tables',
    title: '1. Descobrir nomes das tabelas do seu banco Matrix (Firebird)',
    description:
      'Cole no SQL Editor do IBExpert (F12) se você ainda não souber os nomes exatos das tabelas.',
    sql: `SELECT TRIM(RDB$RELATION_NAME) AS TABELA\nFROM RDB$RELATIONS\nWHERE RDB$SYSTEM_FLAG = 0 AND RDB$VIEW_BLR IS NULL\nORDER BY 1;`,
  },
  {
    id: 'products',
    title: '2. Modelo de consulta — Produtos e Estoque',
    description:
      'Ajuste os nomes de tabela/colunas conforme a tabela encontrada no passo 1, execute (F9) e clique direito na grade -> Export Data -> CSV.',
    sql: `SELECT\n  P.CODIGO AS CODPROD,\n  P.DESCRICAO AS DESCRICAO,\n  P.REFERENCIA AS REFERENCIA,\n  P.MARCA AS MARCA,\n  P.NCM AS NCM,\n  P.UNIDADE AS UN,\n  P.ESTOQUE AS ESTOQUE,\n  P.PRECOCUSTO AS PRECOCUSTO,\n  P.PRECOVENDA AS PRECOVENDA\nFROM PRODUTOS P\nORDER BY P.DESCRICAO;`,
  },
  {
    id: 'customers',
    title: '3. Modelo de consulta — Clientes',
    description:
      'Exporta razão social, fantasia, CPF/CNPJ, IE, telefone e endereço em uma única planilha CSV.',
    sql: `SELECT\n  C.NOME AS RAZAO_SOCIAL,\n  C.FANTASIA AS NOME_FANTASIA,\n  C.CGC_CPF AS CPF_CNPJ,\n  C.IE AS IE,\n  C.FONE AS TELEFONE,\n  C.EMAIL AS EMAIL,\n  C.CEP AS CEP,\n  C.ENDERECO AS ENDERECO,\n  C.BAIRRO AS BAIRRO,\n  C.CIDADE AS CIDADE,\n  C.UF AS UF\nFROM CLIENTES C\nORDER BY C.NOME;`,
  },
  {
    id: 'suppliers',
    title: '4. Modelo de consulta — Fornecedores',
    description:
      'Se o Matrix usar a mesma tabela PESSOAS para clientes e fornecedores, filtre por TIPO.',
    sql: `SELECT\n  F.NOME AS RAZAO_SOCIAL,\n  F.FANTASIA AS NOME_FANTASIA,\n  F.CGC AS CNPJ,\n  F.IE AS IE,\n  F.FONE AS TELEFONE,\n  F.EMAIL AS EMAIL,\n  F.CEP AS CEP,\n  F.ENDERECO AS ENDERECO,\n  F.BAIRRO AS BAIRRO,\n  F.CIDADE AS CIDADE,\n  F.UF AS UF\nFROM FORNECEDORES F\nORDER BY F.NOME;`,
  },
];

// =============================================================================
// DECODIFICAÇÃO E PARSER CSV ROBUSTO (UTF-8 + WINDOWS-1252 + RFC-4180)
// =============================================================================

export function decodeSpreadsheetBuffer(buffer: ArrayBuffer): {
  text: string;
  encodingUsed: 'utf-8' | 'windows-1252';
} {
  const utf8Text = new TextDecoder('utf-8').decode(buffer);
  let text = utf8Text;
  let encodingUsed: 'utf-8' | 'windows-1252' = 'utf-8';

  if (utf8Text.includes('\uFFFD')) {
    try {
      text = new TextDecoder('windows-1252').decode(buffer);
      encodingUsed = 'windows-1252';
    } catch {
      text = utf8Text;
    }
  }

  return {
    text: text.replace(/^\uFEFF/, ''),
    encodingUsed,
  };
}

export function detectCsvDelimiter(text: string): ';' | ',' | '\t' | '|' {
  const candidates: Array<';' | ',' | '\t' | '|'> = [';', ',', '\t', '|'];
  const sampleLines = text
    .split(/\r\n|\n|\r/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 10);

  if (sampleLines.length === 0) return ';';

  let bestDelimiter: ';' | ',' | '\t' | '|' = ';';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sampleLines.map((line) => {
      let inQuotes = false;
      let count = 0;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === delim && !inQuotes) {
          count++;
        }
      }
      return count;
    });

    const headerCount = counts[0] || 0;
    if (headerCount === 0) continue;
    const consistentRows = counts.filter((c) => c === headerCount).length;
    const score =
      consistentRows * 100 + headerCount * 10 + (delim === ';' ? 2 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = delim;
    }
  }

  return bestDelimiter;
}

export function parseCsvRecords(
  rawText: string,
  delimiter: ';' | ',' | '\t' | '|'
): string[][] {
  const clean = rawText.replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];

    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      continue;
    }

    if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') {
        i++;
      }
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) {
        records.push(row);
      }
      row = [];
      cell = '';
      continue;
    }

    cell += ch;
  }

  row.push(cell.trim());
  if (row.some((v) => v.length > 0)) {
    records.push(row);
  }

  return records;
}

export function parseSpreadsheetText(
  rawText: string,
  encodingUsed: 'utf-8' | 'windows-1252' = 'utf-8'
): ParsedCsvTable {
  const clean = rawText.replace(/^\uFEFF/, '');
  const delimiter = detectCsvDelimiter(clean);
  const records = parseCsvRecords(clean, delimiter);

  if (records.length === 0) {
    return {
      delimiter,
      headers: [],
      rows: [],
      encodingUsed,
    };
  }

  const headers = records[0].map((h, idx) =>
    h.trim().length > 0 ? h.trim() : `Coluna ${idx + 1}`
  );
  const colCount = headers.length;
  const rows = records.slice(1).map((r) => {
    const normalized: string[] = [];
    for (let i = 0; i < colCount; i++) {
      normalized.push((r[i] ?? '').trim());
    }
    return normalized;
  });

  return {
    delimiter,
    headers,
    rows,
    encodingUsed,
  };
}

// =============================================================================
// NORMALIZAÇÃO DE CABEÇALHOS, NÚMEROS, DATAS E AUTO-MAPEAMENTO
// =============================================================================

export function normalizeCsvHeader(header: string): string {
  return String(header || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function autoDetectColumnMapping(
  entityType: CsvImportEntityType,
  headers: readonly string[]
): CsvColumnMapping {
  const fields = CSV_ENTITY_FIELDS[entityType];
  const normalizedHeaders = headers.map((h) => normalizeCsvHeader(h));
  const usedCols = new Set<number>();
  const mapping: CsvColumnMapping = {};

  for (const field of fields) {
    let matchedIdx: number | null = null;

    // 1. Correspondência exata por apelido prioritário
    for (const alias of field.aliases) {
      const idx = normalizedHeaders.findIndex(
        (h, colIdx) => !usedCols.has(colIdx) && h === alias
      );
      if (idx >= 0) {
        matchedIdx = idx;
        break;
      }
    }

    // 2. Correspondência parcial para cabeçalhos compostos (ex: "PRODUTO_DESCRICAO")
    if (matchedIdx === null) {
      for (const alias of field.aliases) {
        if (alias.length < 4) continue;
        const idx = normalizedHeaders.findIndex(
          (h, colIdx) =>
            !usedCols.has(colIdx) &&
            (h.includes(alias) || alias.includes(h)) &&
            h.length >= 3
        );
        if (idx >= 0) {
          matchedIdx = idx;
          break;
        }
      }
    }

    if (matchedIdx !== null) {
      usedCols.add(matchedIdx);
    }
    mapping[field.key] = matchedIdx;
  }

  return mapping;
}

export function parsePtBrNumber(raw: string): number | null {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^R\$\s*/i, '')
    .replace(/\s+/g, '')
    .replace(/%$/, '');
  if (!cleaned) return null;

  let normalized = cleaned;
  const hasComma = normalized.includes(',');
  const hasDot = normalized.includes('.');

  if (hasComma && hasDot) {
    if (normalized.lastIndexOf(',') > normalized.lastIndexOf('.')) {
      // Ex: 1.250,50
      normalized = normalized.replace(/\./g, '').replace(',', '.');
    } else {
      // Ex: 1,250.50
      normalized = normalized.replace(/,/g, '');
    }
  } else if (hasComma) {
    normalized = normalized.replace(',', '.');
  } else if (hasDot) {
    // Ex: "1.250" -> milhar sem decimais; "12.50" -> decimal
    if (/^-?\d{1,3}(\.\d{3})+$/.test(normalized)) {
      normalized = normalized.replace(/\./g, '');
    }
  }

  return parseStrictFiniteNumber(normalized);
}

export function parseFlexibleDateToIso(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;

  // ISO: 2026-03-15 ou 2026-03-15T10:30:00
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const candidate = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    return isValidCalendarDate(candidate) ? candidate : null;
  }

  // BR / Firebird: DD/MM/YYYY, DD.MM.YYYY, DD-MM-YYYY (com ou sem hora)
  const brMatch = trimmed.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})/);
  if (brMatch) {
    const day = brMatch[1].padStart(2, '0');
    const month = brMatch[2].padStart(2, '0');
    let yearNum = Number.parseInt(brMatch[3], 10);
    if (brMatch[3].length === 2) {
      yearNum = yearNum <= 50 ? 2000 + yearNum : 1900 + yearNum;
    }
    const candidate = `${String(yearNum).padStart(4, '0')}-${month}-${day}`;
    return isValidCalendarDate(candidate) ? candidate : null;
  }

  return null;
}

function isValidCalendarDate(iso: string): boolean {
  if (!isValidIsoDate(iso)) return false;
  const [y, m, d] = iso.split('-').map((n) => Number.parseInt(n, 10));
  if (y < 1950 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function getCellValue(
  row: readonly string[],
  mapping: CsvColumnMapping,
  key: string
): string {
  const idx = mapping[key];
  if (idx === null || idx === undefined || idx < 0 || idx >= row.length) {
    return '';
  }
  return (row[idx] || '').trim();
}

function normalizeSkuForFirestore(rawSku: string): string {
  const cleaned = rawSku.trim().toUpperCase().slice(0, 64);
  if (!cleaned) return '';
  if (cleaned.length >= 2) return cleaned;
  // Firestore isValidProduct exige sku.size() >= 2
  if (/^\d$/.test(cleaned)) {
    return cleaned.padStart(2, '0');
  }
  return `${cleaned}-01`;
}

function resolveCategoryMatch(rawCategory: string): string {
  const clean = rawCategory.trim();
  if (clean.length < 2) return VEHICLE_CATEGORIES[0];
  const norm = normalizeCsvHeader(clean);
  const found = VEHICLE_CATEGORIES.find((cat) => {
    const catNorm = normalizeCsvHeader(cat);
    return catNorm.includes(norm) || norm.includes(catNorm.split('_')[0] || '');
  });
  return found || clean.slice(0, 120);
}

function resolveSystemMatch(rawSystem: string): string {
  const clean = rawSystem.trim();
  if (clean.length < 2) return AUTOMOTIVE_SYSTEMS[0];
  const norm = normalizeCsvHeader(clean);
  const exact = AUTOMOTIVE_SYSTEMS.find(
    (sys) => normalizeCsvHeader(sys) === norm
  );
  if (exact) return exact;
  const partialMatches = AUTOMOTIVE_SYSTEMS.filter((sys) => {
    const sysNorm = normalizeCsvHeader(sys);
    return sysNorm.includes(norm) || norm.includes(sysNorm);
  }).sort((a, b) => normalizeCsvHeader(b).length - normalizeCsvHeader(a).length);
  return partialMatches[0] || clean.slice(0, 120);
}

function inferCustomerTypeFromCsv(
  rawType: string,
  docDigits: string,
  name: string
): CustomerType {
  const normType = normalizeCsvHeader(rawType);
  if (normType) {
    if (
      normType.includes('orgao') ||
      normType.includes('public') ||
      normType.includes('prefeit')
    ) {
      return 'orgao_publico';
    }
    if (
      normType === 'pf' ||
      normType.includes('fisica') ||
      normType.includes('consumidor')
    ) {
      return 'consumidor_pf';
    }
    if (
      normType === 'pj' ||
      normType.includes('jurid') ||
      normType.includes('empresa')
    ) {
      return 'empresa_privada';
    }
    if (isValidCustomerType(normType)) return normType;
  }

  if (docDigits.length === 11) return 'consumidor_pf';
  if (isPublicAgencyNaturezaJuridica('', null, name)) return 'orgao_publico';
  return 'empresa_privada';
}

function inferFinancialTypeFromCsv(
  rawType: string,
  fallback: FinancialEntryType
): FinancialEntryType {
  const norm = normalizeCsvHeader(rawType);
  if (!norm) return fallback;
  if (
    norm === 'r' ||
    norm === 'c' ||
    norm.startsWith('rec') ||
    norm.includes('receber') ||
    norm.includes('entrada') ||
    norm.includes('credito')
  ) {
    return 'receivable';
  }
  if (
    norm === 'p' ||
    norm === 'd' ||
    norm.startsWith('pag') ||
    norm.includes('pagar') ||
    norm.includes('saida') ||
    norm.includes('debito') ||
    norm.includes('despesa')
  ) {
    return 'payable';
  }
  return fallback;
}

function inferFinancialCategoryFromCsv(
  rawCategory: string,
  entryType: FinancialEntryType
): FinancialCategory {
  const norm = normalizeCsvHeader(rawCategory);
  if (norm) {
    if (norm.includes('licit') || norm.includes('empenho')) return 'licitacao_empenho';
    if (norm.includes('ordem') || norm.includes('oficina') || norm === 'os') {
      return 'ordem_servico';
    }
    if (norm.includes('compra') || norm.includes('mercador') || norm.includes('estoque')) {
      return 'compra_mercadoria';
    }
    if (norm.includes('fixa') || norm.includes('aluguel') || norm.includes('energia') || norm.includes('folha')) {
      return 'despesa_fixa';
    }
    if (norm.includes('impost') || norm.includes('taxa') || norm.includes('das')) {
      return 'imposto_taxa';
    }
    if (norm.includes('terceir') || norm.includes('frete') || norm.includes('fornecedor')) {
      return 'fornecedor_servico';
    }
    if (norm.includes('venda') || norm.includes('balcao')) {
      return 'venda_balcao';
    }
  }
  return entryType === 'receivable' ? 'venda_balcao' : 'compra_mercadoria';
}

function buildCombinedAddress(addressRaw: string, numberRaw: string): string {
  const addr = addressRaw.trim();
  const num = numberRaw.trim();
  if (!addr) return '';
  if (!num || addr.toLowerCase().includes(num.toLowerCase())) {
    return addr.slice(0, 200);
  }
  return `${addr}, ${num}`.slice(0, 200);
}

function buildCombinedCityState(
  cityStateRaw: string,
  cityRaw: string,
  stateRaw: string
): string {
  const combined = cityStateRaw.trim();
  if (combined) return combined.slice(0, 120);
  const city = cityRaw.trim();
  const uf = stateRaw.trim().toUpperCase().slice(0, 2);
  if (city && uf) return `${city}/${uf}`.slice(0, 120);
  return (city || uf).slice(0, 120);
}

// =============================================================================
// CONSTRUTOR DE PRÉVIA E PLANO DE IMPORTAÇÃO POR MÓDULO
// =============================================================================

export interface BuildCsvImportPreviewParams {
  entityType: CsvImportEntityType;
  rows: string[][];
  mapping: CsvColumnMapping;
  duplicatePolicy: CsvDuplicatePolicy;
  defaultFinancialType?: FinancialEntryType;
  products: Product[];
  productCodeLastNumber: number;
  customers: CustomerItem[];
  suppliers: SupplierItem[];
  financialEntries: FinancialEntry[];
}

export function buildCsvImportPreview(
  params: BuildCsvImportPreviewParams
): CsvImportPlan {
  const {
    entityType,
    rows,
    mapping,
    duplicatePolicy,
    defaultFinancialType = 'receivable',
    products,
    productCodeLastNumber,
    customers,
    suppliers,
    financialEntries,
  } = params;

  const previewRows: CsvImportPreviewRow[] = [];
  let highestSeq = getHighestSequentialProductCode(
    products,
    productCodeLastNumber
  );

  if (entityType === 'products') {
    const byId = new Map<string, Product>();
    const bySku = new Map<string, Product>();
    const byName = new Map<string, Product>();
    for (const p of products) {
      byId.set(p.id, p);
      bySku.set(p.sku.trim().toUpperCase(), p);
      byName.set(p.name.trim().toLowerCase(), p);
    }

    rows.forEach((row, index) => {
      const rowNumber = index + 2;
      const rawName = getCellValue(row, mapping, 'name');
      const rawSku = getCellValue(row, mapping, 'sku');
      const rawOem = getCellValue(row, mapping, 'oem');
      const rawBrand = getCellValue(row, mapping, 'brand');
      const rawStock = getCellValue(row, mapping, 'stock');
      const rawCost = getCellValue(row, mapping, 'costPrice');
      const rawPrice = getCellValue(row, mapping, 'referencePrice');
      const rawCategory = getCellValue(row, mapping, 'category');
      const rawSystem = getCellValue(row, mapping, 'system');
      const rawApplication = getCellValue(row, mapping, 'application');
      const rawVehicleModel = getCellValue(row, mapping, 'vehicleModel');
      const rawVehicleYear = getCellValue(row, mapping, 'vehicleYear');
      const rawNcm = getCellValue(row, mapping, 'ncm');
      const rawCest = getCellValue(row, mapping, 'cest');
      const rawUnit = getCellValue(row, mapping, 'fiscalUnit');
      const rawCfop = getCellValue(row, mapping, 'defaultCfop');
      const rawCsosn = getCellValue(row, mapping, 'defaultCsosn');

      if (!rawName || rawName.trim().length < 3) {
        previewRows.push({
          rowNumber,
          status: 'error',
          label: rawName || rawSku || `Linha ${rowNumber}`,
          secondaryLabel: '—',
          reason: 'Descrição do produto obrigatória (mínimo 3 caracteres).',
        });
        return;
      }

      const cleanName = rawName.trim().slice(0, 200);
      const normalizedInputSku = normalizeSkuForFirestore(rawSku);
      const candidateIdFromSku = normalizedInputSku
        ? sanitizeDocumentId(normalizedInputSku).slice(0, 128)
        : '';

      const existing =
        (candidateIdFromSku ? byId.get(candidateIdFromSku) : undefined) ||
        (normalizedInputSku ? bySku.get(normalizedInputSku) : undefined) ||
        (!normalizedInputSku
          ? byName.get(cleanName.toLowerCase())
          : undefined);

      if (existing && duplicatePolicy === 'skip_existing') {
        previewRows.push({
          rowNumber,
          status: 'skip',
          existingId: existing.id,
          label: `${existing.sku} · ${cleanName}`,
          secondaryLabel: `Já existe (Estoque: ${existing.stock})`,
          reason: 'Ignorado pela política "Somente novos".',
        });
        return;
      }

      const parsedStock = rawStock ? parsePtBrNumber(rawStock) : null;
      if (rawStock && parsedStock === null) {
        previewRows.push({
          rowNumber,
          status: 'error',
          label: cleanName,
          secondaryLabel: rawStock,
          reason: `Estoque inválido ("${rawStock}").`,
        });
        return;
      }
      const safeStock =
        parsedStock !== null
          ? Math.min(1000000, Math.max(0, roundQuantity(parsedStock, 4)))
          : existing
            ? existing.stock
            : 0;

      const parsedPrice = rawPrice ? parsePtBrNumber(rawPrice) : null;
      const safePrice =
        parsedPrice !== null && parsedPrice > 0
          ? fromCents(toCents(Math.min(10000000, parsedPrice)))
          : existing?.referencePrice;

      const parsedCost = rawCost ? parsePtBrNumber(rawCost) : null;
      const safeCost =
        parsedCost !== null && parsedCost >= 0
          ? fromCents(toCents(Math.min(10000000, parsedCost)))
          : undefined;

      let finalId: string;
      let finalSku: string;
      let allocatedSeqNumber: number | undefined;

      if (existing) {
        finalId = existing.id;
        finalSku = existing.sku;
      } else if (normalizedInputSku) {
        finalSku = normalizedInputSku;
        finalId = sanitizeDocumentId(finalSku).slice(0, 128);
        const maybeSeq = parseSequentialProductCode(finalSku);
        if (maybeSeq !== null && maybeSeq > highestSeq) {
          highestSeq = maybeSeq;
          allocatedSeqNumber = maybeSeq;
        }
      } else {
        highestSeq += 1;
        allocatedSeqNumber = highestSeq;
        finalSku = formatSequentialProductCode(highestSeq);
        finalId = finalSku;
      }

      const mergedInput: Partial<Product> & { sku: string; name: string } = {
        id: finalId,
        sku: finalSku,
        name: cleanName,
        oem: rawOem.trim().slice(0, 100) || existing?.oem || 'S/REF',
        category: rawCategory.trim()
          ? resolveCategoryMatch(rawCategory)
          : existing?.category || VEHICLE_CATEGORIES[0],
        system: rawSystem.trim()
          ? resolveSystemMatch(rawSystem)
          : existing?.system || AUTOMOTIVE_SYSTEMS[0],
        vehicleModel: rawVehicleModel.trim()
          ? rawVehicleModel.trim().slice(0, 120)
          : existing?.vehicleModel || 'Linha Multimarcas',
        vehicleYear: rawVehicleYear.trim()
          ? rawVehicleYear.trim().slice(0, 40)
          : existing?.vehicleYear || '2015 a 2025',
        licensePlate: existing?.licensePlate || '',
        chassis: existing?.chassis || '',
        application: rawApplication.trim()
          ? rawApplication.trim()
          : existing?.application || 'Aplicação sob consulta técnica.',
        stock: safeStock,
        demo: false,
        madeToOrder: existing?.madeToOrder ?? safeStock <= 0,
        ...(safePrice && safePrice > 0 ? { referencePrice: safePrice } : {}),
        ...(rawBrand.trim()
          ? { brand: rawBrand.trim().slice(0, 80) }
          : existing?.brand
            ? { brand: existing.brand }
            : {}),
        ...(rawNcm.trim()
          ? { ncm: rawNcm }
          : existing?.ncm
            ? { ncm: existing.ncm }
            : {}),
        ...(rawCest.trim()
          ? { cest: rawCest }
          : existing?.cest
            ? { cest: existing.cest }
            : {}),
        ...(existing?.fiscalOrigin != null
          ? { fiscalOrigin: existing.fiscalOrigin }
          : {}),
        ...(rawUnit.trim()
          ? { fiscalUnit: rawUnit }
          : existing?.fiscalUnit
            ? { fiscalUnit: existing.fiscalUnit }
            : {}),
        ...(rawCfop.trim()
          ? { defaultCfop: rawCfop }
          : existing?.defaultCfop
            ? { defaultCfop: existing.defaultCfop }
            : {}),
        ...(rawCsosn.trim()
          ? { defaultCsosn: rawCsosn }
          : existing?.defaultCsosn
            ? { defaultCsosn: existing.defaultCsosn }
            : {}),
      };

      const publicProduct = toFirestoreProductPayload(mergedInput);
      const productViewPatch: Partial<Product> = {
        ...publicProduct,
        vehicleModel: mergedInput.vehicleModel,
        vehicleYear: mergedInput.vehicleYear,
        licensePlate: mergedInput.licensePlate,
        chassis: mergedInput.chassis,
        application: mergedInput.application,
        stockStatus: mergedInput.madeToOrder
          ? 'Sob Encomenda'
          : getStockStatusFromQuantity(publicProduct.stock),
      };

      const syntheticProduct: Product = {
        ...publicProduct,
        vehicleModel: mergedInput.vehicleModel || 'Linha Multimarcas',
        vehicleYear: mergedInput.vehicleYear || '2015 a 2025',
        stockStatus: getStockStatusFromQuantity(publicProduct.stock),
      };
      byId.set(finalId, syntheticProduct);
      bySku.set(finalSku.toUpperCase(), syntheticProduct);
      byName.set(cleanName.toLowerCase(), syntheticProduct);

      const priceDesc = safePrice
        ? `Venda R$ ${safePrice.toFixed(2).replace('.', ',')}`
        : 'Sem preço venda';
      const costDesc =
        safeCost !== undefined
          ? ` · Custo R$ ${safeCost.toFixed(2).replace('.', ',')}`
          : '';

      previewRows.push({
        rowNumber,
        status: existing ? 'update' : 'create',
        existingId: existing?.id,
        label: `${finalSku} · ${cleanName}`,
        secondaryLabel: `Est: ${safeStock} ${publicProduct.fiscalUnit || 'UN'} · ${priceDesc}${costDesc}`,
        payload: {
          publicProduct,
          productViewPatch,
          ...(safeCost !== undefined ? { costPrice: safeCost } : {}),
          ...(allocatedSeqNumber !== undefined ? { allocatedSeqNumber } : {}),
        } satisfies CsvProductImportPayload,
      });
    });
  } else if (entityType === 'customers') {
    const byDoc = new Map<string, CustomerItem>();
    const byName = new Map<string, CustomerItem>();
    for (const c of customers) {
      const digits = onlyDigits(c.document || '');
      if (digits.length === 11 || digits.length === 14) {
        byDoc.set(digits, c);
      }
      byName.set(c.name.trim().toLowerCase(), c);
    }

    const nowIso = new Date().toISOString();

    rows.forEach((row, index) => {
      const rowNumber = index + 2;
      const rawName = getCellValue(row, mapping, 'name');
      const rawTradeName = getCellValue(row, mapping, 'tradeName');
      const rawDoc = getCellValue(row, mapping, 'document');
      const rawIe = getCellValue(row, mapping, 'stateRegistration');
      const rawType = getCellValue(row, mapping, 'customerType');
      const rawPhone = getCellValue(row, mapping, 'phone');
      const rawContact = getCellValue(row, mapping, 'contactName');
      const rawEmail = getCellValue(row, mapping, 'email');
      const rawCep = getCellValue(row, mapping, 'zipCode');
      const rawAddr = getCellValue(row, mapping, 'address');
      const rawAddrNum = getCellValue(row, mapping, 'addressNumber');
      const rawNeighborhood = getCellValue(row, mapping, 'neighborhood');
      const rawCity = getCellValue(row, mapping, 'city');
      const rawState = getCellValue(row, mapping, 'state');
      const rawCityState = getCellValue(row, mapping, 'cityState');
      const rawNotes = getCellValue(row, mapping, 'notes');

      if (!rawName || rawName.trim().length < 2) {
        previewRows.push({
          rowNumber,
          status: 'error',
          label: rawName || rawDoc || `Linha ${rowNumber}`,
          secondaryLabel: '—',
          reason: 'Nome / Razão Social obrigatório (mínimo 2 caracteres).',
        });
        return;
      }

      const cleanName = rawName.trim().slice(0, 160);
      const docDigits = onlyDigits(rawDoc);
      const formattedDoc =
        docDigits.length >= 11
          ? formatCpfCnpjInput(docDigits)
          : rawDoc.trim().slice(0, 40);

      const existing =
        (docDigits.length === 11 || docDigits.length === 14
          ? byDoc.get(docDigits)
          : undefined) || byName.get(cleanName.toLowerCase());

      if (existing && duplicatePolicy === 'skip_existing') {
        previewRows.push({
          rowNumber,
          status: 'skip',
          existingId: existing.id,
          label: cleanName,
          secondaryLabel: formattedDoc || existing.document || 'Sem CPF/CNPJ',
          reason: 'Cliente já cadastrado — ignorado.',
        });
        return;
      }

      const targetId =
        existing?.id ||
        normalizeRegistrationDocId(
          `CLI-${docDigits || cleanName}-${index + 1}`,
          'CLI'
        );

      const customerType = inferCustomerTypeFromCsv(rawType, docDigits, cleanName);
      const combinedAddress = buildCombinedAddress(rawAddr, rawAddrNum);
      const combinedCityState = buildCombinedCityState(
        rawCityState,
        rawCity,
        rawState
      );
      const formattedCep = rawCep ? formatCepInput(rawCep) : '';

      const record: CustomerItem = {
        id: targetId,
        customerType: rawType.trim()
          ? customerType
          : existing?.customerType || customerType,
        name: cleanName,
        ...(rawTradeName.trim()
          ? { tradeName: rawTradeName.trim().slice(0, 160) }
          : existing?.tradeName
            ? { tradeName: existing.tradeName }
            : {}),
        ...(formattedDoc
          ? { document: formattedDoc }
          : existing?.document
            ? { document: existing.document }
            : {}),
        ...(rawIe.trim()
          ? { stateRegistration: rawIe.trim().slice(0, 40) }
          : existing?.stateRegistration
            ? { stateRegistration: existing.stateRegistration }
            : {}),
        ...(rawPhone.trim()
          ? { phone: rawPhone.trim().slice(0, 40) }
          : existing?.phone
            ? { phone: existing.phone }
            : {}),
        ...(rawContact.trim()
          ? { contactName: rawContact.trim().slice(0, 120) }
          : existing?.contactName
            ? { contactName: existing.contactName }
            : {}),
        ...(rawEmail.trim() && rawEmail.includes('@')
          ? { email: rawEmail.trim().slice(0, 200) }
          : existing?.email
            ? { email: existing.email }
            : {}),
        ...(formattedCep
          ? { zipCode: formattedCep }
          : existing?.zipCode
            ? { zipCode: existing.zipCode }
            : {}),
        ...(combinedAddress
          ? { address: combinedAddress }
          : existing?.address
            ? { address: existing.address }
            : {}),
        ...(rawNeighborhood.trim()
          ? { neighborhood: rawNeighborhood.trim().slice(0, 120) }
          : existing?.neighborhood
            ? { neighborhood: existing.neighborhood }
            : {}),
        ...(combinedCityState
          ? { cityState: combinedCityState }
          : existing?.cityState
            ? { cityState: existing.cityState }
            : {}),
        fleet: existing?.fleet || [],
        ...(rawNotes.trim()
          ? { notes: rawNotes.trim().slice(0, 600) }
          : existing?.notes
            ? { notes: existing.notes }
            : {}),
        active: existing ? existing.active : true,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };

      // Garante compatibilidade estrita com firestore.rules
      toFirestoreCustomerPayload(record);

      if (docDigits.length === 11 || docDigits.length === 14) {
        byDoc.set(docDigits, record);
      }
      byName.set(cleanName.toLowerCase(), record);

      previewRows.push({
        rowNumber,
        status: existing ? 'update' : 'create',
        existingId: existing?.id,
        label: cleanName,
        secondaryLabel: [
          formattedDoc || 'S/Doc',
          combinedCityState || '',
          rawPhone || '',
        ]
          .filter(Boolean)
          .join(' · '),
        payload: record,
      });
    });
  } else if (entityType === 'suppliers') {
    const byDoc = new Map<string, SupplierItem>();
    const byName = new Map<string, SupplierItem>();
    for (const s of suppliers) {
      const digits = onlyDigits(s.document || '');
      if (digits.length === 11 || digits.length === 14) {
        byDoc.set(digits, s);
      }
      byName.set(s.name.trim().toLowerCase(), s);
    }

    const nowIso = new Date().toISOString();

    rows.forEach((row, index) => {
      const rowNumber = index + 2;
      const rawName = getCellValue(row, mapping, 'name');
      const rawTradeName = getCellValue(row, mapping, 'tradeName');
      const rawDoc = getCellValue(row, mapping, 'document');
      const rawIe = getCellValue(row, mapping, 'stateRegistration');
      const rawPhone = getCellValue(row, mapping, 'phone');
      const rawContact = getCellValue(row, mapping, 'contactName');
      const rawEmail = getCellValue(row, mapping, 'email');
      const rawCep = getCellValue(row, mapping, 'zipCode');
      const rawAddr = getCellValue(row, mapping, 'address');
      const rawAddrNum = getCellValue(row, mapping, 'addressNumber');
      const rawNeighborhood = getCellValue(row, mapping, 'neighborhood');
      const rawCity = getCellValue(row, mapping, 'city');
      const rawState = getCellValue(row, mapping, 'state');
      const rawCityState = getCellValue(row, mapping, 'cityState');
      const rawCategories = getCellValue(row, mapping, 'categories');
      const rawPaymentTerms = getCellValue(row, mapping, 'paymentTerms');
      const rawLeadTime = getCellValue(row, mapping, 'deliveryLeadTime');
      const rawNotes = getCellValue(row, mapping, 'notes');

      if (!rawName || rawName.trim().length < 2) {
        previewRows.push({
          rowNumber,
          status: 'error',
          label: rawName || rawDoc || `Linha ${rowNumber}`,
          secondaryLabel: '—',
          reason: 'Razão Social / Nome obrigatório (mínimo 2 caracteres).',
        });
        return;
      }

      const cleanName = rawName.trim().slice(0, 160);
      const docDigits = onlyDigits(rawDoc);
      const formattedDoc =
        docDigits.length >= 11
          ? formatCpfCnpjInput(docDigits)
          : rawDoc.trim().slice(0, 40);

      const existing =
        (docDigits.length === 11 || docDigits.length === 14
          ? byDoc.get(docDigits)
          : undefined) || byName.get(cleanName.toLowerCase());

      if (existing && duplicatePolicy === 'skip_existing') {
        previewRows.push({
          rowNumber,
          status: 'skip',
          existingId: existing.id,
          label: cleanName,
          secondaryLabel: formattedDoc || existing.document || 'Sem CNPJ',
          reason: 'Fornecedor já cadastrado — ignorado.',
        });
        return;
      }

      const targetId =
        existing?.id ||
        normalizeRegistrationDocId(
          `FORN-${docDigits || cleanName}-${index + 1}`,
          'FORN'
        );

      const combinedAddress = buildCombinedAddress(rawAddr, rawAddrNum);
      const combinedCityState = buildCombinedCityState(
        rawCityState,
        rawCity,
        rawState
      );
      const formattedCep = rawCep ? formatCepInput(rawCep) : '';

      const record: SupplierItem = {
        id: targetId,
        name: cleanName,
        ...(rawTradeName.trim()
          ? { tradeName: rawTradeName.trim().slice(0, 160) }
          : existing?.tradeName
            ? { tradeName: existing.tradeName }
            : {}),
        ...(formattedDoc
          ? { document: formattedDoc }
          : existing?.document
            ? { document: existing.document }
            : {}),
        ...(rawIe.trim()
          ? { stateRegistration: rawIe.trim().slice(0, 40) }
          : existing?.stateRegistration
            ? { stateRegistration: existing.stateRegistration }
            : {}),
        ...(rawPhone.trim()
          ? { phone: rawPhone.trim().slice(0, 40) }
          : existing?.phone
            ? { phone: existing.phone }
            : {}),
        ...(rawContact.trim()
          ? { contactName: rawContact.trim().slice(0, 120) }
          : existing?.contactName
            ? { contactName: existing.contactName }
            : {}),
        ...(rawEmail.trim() && rawEmail.includes('@')
          ? { email: rawEmail.trim().slice(0, 200) }
          : existing?.email
            ? { email: existing.email }
            : {}),
        ...(formattedCep
          ? { zipCode: formattedCep }
          : existing?.zipCode
            ? { zipCode: existing.zipCode }
            : {}),
        ...(combinedAddress
          ? { address: combinedAddress }
          : existing?.address
            ? { address: existing.address }
            : {}),
        ...(rawNeighborhood.trim()
          ? { neighborhood: rawNeighborhood.trim().slice(0, 120) }
          : existing?.neighborhood
            ? { neighborhood: existing.neighborhood }
            : {}),
        ...(combinedCityState
          ? { cityState: combinedCityState }
          : existing?.cityState
            ? { cityState: existing.cityState }
            : {}),
        ...(rawCategories.trim()
          ? { categories: rawCategories.trim().slice(0, 240) }
          : existing?.categories
            ? { categories: existing.categories }
            : {}),
        ...(rawLeadTime.trim()
          ? { deliveryLeadTime: rawLeadTime.trim().slice(0, 120) }
          : existing?.deliveryLeadTime
            ? { deliveryLeadTime: existing.deliveryLeadTime }
            : {}),
        ...(rawPaymentTerms.trim()
          ? { paymentTerms: rawPaymentTerms.trim().slice(0, 160) }
          : existing?.paymentTerms
            ? { paymentTerms: existing.paymentTerms }
            : {}),
        ...(rawNotes.trim()
          ? { notes: rawNotes.trim().slice(0, 600) }
          : existing?.notes
            ? { notes: existing.notes }
            : {}),
        active: existing ? existing.active : true,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };

      toFirestoreSupplierPayload(record);

      if (docDigits.length === 11 || docDigits.length === 14) {
        byDoc.set(docDigits, record);
      }
      byName.set(cleanName.toLowerCase(), record);

      previewRows.push({
        rowNumber,
        status: existing ? 'update' : 'create',
        existingId: existing?.id,
        label: cleanName,
        secondaryLabel: [
          formattedDoc || 'S/CNPJ',
          combinedCityState || '',
          rawPhone || '',
        ]
          .filter(Boolean)
          .join(' · '),
        payload: record,
      });
    });
  } else {
    // Financeiro (Contas a Receber / Contas a Pagar)
    const today = getTodayIsoDate();
    const nowIso = new Date().toISOString();
    const existingByKey = new Map<string, FinancialEntry>();

    const makeFinKey = (
      type: FinancialEntryType,
      dueDate: string,
      amountCents: number,
      counterparty: string,
      description: string
    ) =>
      `${type}|${dueDate}|${amountCents}|${counterparty.trim().toLowerCase()}|${description.trim().toLowerCase()}`;

    for (const fe of financialEntries) {
      existingByKey.set(
        makeFinKey(
          fe.type,
          fe.dueDate,
          toCents(fe.amount),
          fe.counterpartyName,
          fe.description
        ),
        fe
      );
    }

    rows.forEach((row, index) => {
      const rowNumber = index + 2;
      const rawType = getCellValue(row, mapping, 'type');
      const rawDesc = getCellValue(row, mapping, 'description');
      const rawCounterparty = getCellValue(row, mapping, 'counterpartyName');
      const rawCounterpartyDoc = getCellValue(
        row,
        mapping,
        'counterpartyDocument'
      );
      const rawAmount = getCellValue(row, mapping, 'amount');
      const rawPaidAmount = getCellValue(row, mapping, 'paidAmount');
      const rawIssue = getCellValue(row, mapping, 'issueDate');
      const rawDue = getCellValue(row, mapping, 'dueDate');
      const rawPaidDate = getCellValue(row, mapping, 'paidDate');
      const rawStatus = getCellValue(row, mapping, 'status');
      const rawCategory = getCellValue(row, mapping, 'category');
      const rawMethod = getCellValue(row, mapping, 'paymentMethod');
      const rawNotes = getCellValue(row, mapping, 'notes');

      const parsedAmount = parsePtBrNumber(rawAmount);
      if (!rawDesc || rawDesc.trim().length < 2) {
        previewRows.push({
          rowNumber,
          status: 'error',
          label: rawCounterparty || `Linha ${rowNumber}`,
          secondaryLabel: rawAmount || '—',
          reason: 'Descrição/documento obrigatório (mínimo 2 caracteres).',
        });
        return;
      }

      if (!rawCounterparty || rawCounterparty.trim().length < 2) {
        previewRows.push({
          rowNumber,
          status: 'error',
          label: rawDesc,
          secondaryLabel: rawAmount || '—',
          reason: 'Nome do Cliente / Fornecedor obrigatório.',
        });
        return;
      }

      if (parsedAmount === null || parsedAmount <= 0) {
        previewRows.push({
          rowNumber,
          status: 'error',
          label: `${rawDesc} · ${rawCounterparty}`,
          secondaryLabel: rawAmount || '—',
          reason: 'Valor inválido ou menor/igual a zero.',
        });
        return;
      }

      const entryType = inferFinancialTypeFromCsv(rawType, defaultFinancialType);
      const parsedDue = rawDue ? parseFlexibleDateToIso(rawDue) : null;
      const parsedIssue = rawIssue ? parseFlexibleDateToIso(rawIssue) : null;
      const issueDate = parsedIssue || parsedDue || today;
      const dueDate = parsedDue || issueDate;
      const paidDate = rawPaidDate ? parseFlexibleDateToIso(rawPaidDate) : null;

      const amount = fromCents(toCents(Math.min(100000000, parsedAmount)));
      const parsedPaid = rawPaidAmount ? parsePtBrNumber(rawPaidAmount) : null;
      const normStatus = normalizeCsvHeader(rawStatus);

      let status: FinancialEntryStatus = 'pending';
      let paidAmount = 0;

      if (normStatus.includes('cancel')) {
        status = 'canceled';
        paidAmount = 0;
      } else if (
        Boolean(paidDate) ||
        normStatus === 'pago' ||
        normStatus === 'quitado' ||
        normStatus === 'liquidado' ||
        normStatus === 'baixado' ||
        normStatus === 'sim' ||
        normStatus === 's' ||
        (parsedPaid !== null && toCents(parsedPaid) >= toCents(amount))
      ) {
        status = 'paid';
        paidAmount = amount;
      } else if (parsedPaid !== null && parsedPaid > 0) {
        status = 'partial';
        paidAmount = fromCents(Math.min(toCents(amount), toCents(parsedPaid)));
      }

      const cleanDesc = rawDesc.trim().slice(0, 200);
      const cleanCounterparty = rawCounterparty.trim().slice(0, 160);
      const key = makeFinKey(
        entryType,
        dueDate,
        toCents(amount),
        cleanCounterparty,
        cleanDesc
      );
      const existing = existingByKey.get(key);

      if (existing && duplicatePolicy === 'skip_existing') {
        previewRows.push({
          rowNumber,
          status: 'skip',
          existingId: existing.id,
          label: `${cleanDesc} · ${cleanCounterparty}`,
          secondaryLabel: `Venc. ${dueDate} · R$ ${amount.toFixed(2).replace('.', ',')}`,
          reason: 'Título já importado — ignorado.',
        });
        return;
      }

      const docDigits = onlyDigits(rawCounterpartyDoc);
      const formattedCounterpartyDoc =
        docDigits.length >= 11
          ? formatCpfCnpjInput(docDigits)
          : rawCounterpartyDoc.trim().slice(0, 40);

      const entryId =
        existing?.id ||
        normalizeRegistrationDocId(
          `FIN-CSV-${dueDate}-${index + 1}-${Date.now().toString(36)}`,
          'FIN'
        );

      const record: FinancialEntry = {
        id: entryId,
        type: entryType,
        status,
        category: inferFinancialCategoryFromCsv(rawCategory, entryType),
        description: cleanDesc,
        counterpartyName: cleanCounterparty,
        ...(formattedCounterpartyDoc
          ? { counterpartyDocument: formattedCounterpartyDoc }
          : {}),
        issueDate,
        dueDate,
        ...(status === 'paid' ? { paidDate: paidDate || dueDate } : {}),
        amount,
        paidAmount,
        ...(rawMethod.trim()
          ? { paymentMethod: rawMethod.trim().slice(0, 80) }
          : {}),
        sourceType: 'manual',
        sourceLabel: 'Importação CSV / Matrix',
        ...(rawNotes.trim() ? { notes: rawNotes.trim().slice(0, 500) } : {}),
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };

      toFirestoreFinancialEntryPayload(record);
      existingByKey.set(key, record);

      previewRows.push({
        rowNumber,
        status: existing ? 'update' : 'create',
        existingId: existing?.id,
        label: `${entryType === 'receivable' ? 'Receber' : 'Pagar'} · ${cleanDesc}`,
        secondaryLabel: `${cleanCounterparty} · Venc. ${dueDate} · R$ ${amount.toFixed(2).replace('.', ',')}`,
        payload: record,
      });
    });
  }

  const stats: CsvImportPlanStats = {
    totalRows: previewRows.length,
    createCount: previewRows.filter((r) => r.status === 'create').length,
    updateCount: previewRows.filter((r) => r.status === 'update').length,
    skipCount: previewRows.filter((r) => r.status === 'skip').length,
    errorCount: previewRows.filter((r) => r.status === 'error').length,
  };

  return {
    entityType,
    duplicatePolicy,
    rows: previewRows,
    stats,
    highestAllocatedSeqNumber: highestSeq,
  };
}

// =============================================================================
// GERADOR DE PLANILHA MODELO (.CSV COM BOM UTF-8 E PONTO-E-VÍRGULA)
// =============================================================================

export function generateCsvTemplate(entityType: CsvImportEntityType): {
  filename: string;
  content: string;
} {
  if (entityType === 'products') {
    const lines = [
      'CODPROD;DESCRICAO;REFERENCIA;MARCA;ESTOQUE;PRECOCUSTO;PRECOVENDA;CATEGORIA;SISTEMA;APLICACAO;NCM;UN',
      '101;MANGUEIRA HIDRAULICA R2AT 1/2 POL;MNG-R2-12;PARKER;25;38,50;68,90;Linha Pesada / Diesel (Caminhões e Ônibus);Mangueiras e Conexões;Uso em linhas hidráulicas de alta pressão;40092110;MT',
      '102;TERMINAL PRENSADO JIC 3/4 FEMEA;TRM-JIC-34;EATON;14;14,20;29,90;Máquinas Pesadas & Agrícolas (Tratores, Guindastes, Motoniveladoras);Transmissão e Hidráulica;Conexão reta JIC 3/4 polegada;73079900;UN',
    ];
    return {
      filename: 'modelo_importacao_produtos_matrix.csv',
      content: `\uFEFF${lines.join('\r\n')}`,
    };
  }

  if (entityType === 'customers') {
    const lines = [
      'RAZAO_SOCIAL;NOME_FANTASIA;CPF_CNPJ;IE;TIPO;TELEFONE;CONTATO;EMAIL;CEP;ENDERECO;BAIRRO;CIDADE;UF',
      'TRANSPORTADORA EXEMPLO LTDA;TRANS EXEMPLO;12345678000190;123456789;PJ;(67) 99999-1122;Carlos;compras@transexemplo.com.br;79002-000;Av. Afonso Pena, 1500;Centro;Campo Grande;MS',
      'PREFEITURA MUNICIPAL DE MODELO;;00111222000133;ISENTO;ORGAO_PUBLICO;(67) 3333-4444;Setor Frotas;licitacao@modelo.ms.gov.br;79000-000;Rua das Flores, 200;Centro;Campo Grande;MS',
    ];
    return {
      filename: 'modelo_importacao_clientes_matrix.csv',
      content: `\uFEFF${lines.join('\r\n')}`,
    };
  }

  if (entityType === 'suppliers') {
    const lines = [
      'RAZAO_SOCIAL;NOME_FANTASIA;CNPJ;IE;TELEFONE;CONTATO;EMAIL;CEP;ENDERECO;BAIRRO;CIDADE;UF;CATEGORIA;COND_PAGTO',
      'DISTRIBUIDORA HIDRAULICA SUL LTDA;HIDRAULICA SUL;98765432000110;987654321;(11) 4000-2200;Marcos;vendas@hidraulicasul.com.br;01001-000;Av. Industrial, 850;Distrito Industrial;São Paulo;SP;Mangueiras e Conexões;28/56 DDL',
    ];
    return {
      filename: 'modelo_importacao_fornecedores_matrix.csv',
      content: `\uFEFF${lines.join('\r\n')}`,
    };
  }

  const lines = [
    'TIPO;DESCRICAO;CLIENTE_FORNECEDOR;CPF_CNPJ;EMISSAO;VENCIMENTO;VALOR;VALOR_PAGO;SITUACAO;FORMA_PAGTO',
    'RECEBER;NF 4510 - Venda Mangueiras;TRANSPORTADORA EXEMPLO LTDA;12345678000190;01/04/2026;30/04/2026;1.450,00;0,00;ABERTO;Boleto Bancário',
    'PAGAR;NF 9921 - Compra Conexões;DISTRIBUIDORA HIDRAULICA SUL LTDA;98765432000110;02/04/2026;15/04/2026;890,50;890,50;PAGO;PIX',
  ];
  return {
    filename: 'modelo_importacao_financeiro_matrix.csv',
    content: `\uFEFF${lines.join('\r\n')}`,
  };
}
