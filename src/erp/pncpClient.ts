/**
 * Cliente de Integração com o PNCP (Portal Nacional de Contratações Públicas — Lei 14.133/2021):
 * - Interpreta links diretos do PNCP, IDs de contratação (CNPJ-1-SEQUENCIAL/ANO) ou CNPJ/ANO/SEQUENCIAL.
 * - Consulta dados do edital e itens com valores unitários estimados na API pública oficial do PNCP.
 * - Busca editais com propostas abertas por UF, modalidade e palavra-chave.
 * - Vincula automaticamente os itens do edital ao estoque de peças e catálogo de serviços do ERP.
 */

import type { Product } from './erpLogic';
import type { ServiceItem } from './serviceCatalog';
import {
  MAX_BID_ITEMS,
  generateBidLineId,
  type BidLineItem,
  type BidModality,
} from './biddingModule';
import { normalizeSearchText, smartSearchCatalogUnified } from './smartSearch';
import { parseFlexibleQuantity } from './numericInputUtils';
import { auth } from '../firebase';

export interface PncpIdentifier {
  cnpj: string;
  ano: number;
  sequencial: number;
  canonicalCode: string;
  portalUrl: string;
}

export interface PncpRawItem {
  numeroItem: number;
  descricao: string;
  unidadeMedida: string;
  quantidade: number;
  valorUnitarioEstimado: number;
  materialOuServico?: 'M' | 'S' | string;
}

export interface MatchedBidLineItemResult {
  lineItem: BidLineItem;
  matchedCatalogLabel?: string;
  matchedScore?: number;
}

export interface PncpImportedProcurement {
  identifier: PncpIdentifier;
  processNumber: string;
  modality: BidModality;
  agencyName: string;
  agencyCnpj: string;
  agencyCityState: string;
  uasgOrPortal: string;
  objectSummary: string;
  sessionDate: string;
  estimatedTotal: number;
  portalUrl: string;
  items: BidLineItem[];
  matchedItemsCount: number;
  itemMatches: Record<string, string>;
}

export interface PncpSearchSummaryItem {
  identifier: PncpIdentifier;
  processNumber: string;
  modality: BidModality;
  modalityLabel: string;
  agencyName: string;
  agencyCnpj: string;
  agencyCityState: string;
  uasgCode?: string;
  objectSummary: string;
  sessionDate: string;
  closingDateTime?: string;
  estimatedTotal: number;
  portalUrl: string;
  isOpen: boolean;
  statusLabel: string;
  daysUntilClose: number | null;
}

export const BRAZIL_UF_LIST: readonly string[] = [
  'AC',
  'AL',
  'AM',
  'AP',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MG',
  'MS',
  'MT',
  'PA',
  'PB',
  'PE',
  'PI',
  'PR',
  'RJ',
  'RN',
  'RO',
  'RR',
  'RS',
  'SC',
  'SE',
  'SP',
  'TO',
];

const EDITAL_STOPWORDS = new Set([
  'aquisicao',
  'fornecimento',
  'contratacao',
  'empresa',
  'especializada',
  'conforme',
  'edital',
  'termo',
  'referencia',
  'especificacao',
  'especificacoes',
  'tecnica',
  'tecnicas',
  'anexo',
  'item',
  'lote',
  'unidade',
  'marca',
  'modelo',
  'primeira',
  'linha',
  'original',
  'similar',
  'equivalente',
  'qualidade',
  'garantia',
  'minima',
  'meses',
  'anos',
  'novo',
  'nova',
  'novos',
  'uso',
  'aplicacao',
  'destinado',
  'atender',
  'necessidades',
  'secretaria',
  'prefeitura',
  'municipio',
  'estado',
  'frota',
  'veiculos',
  'maquinas',
  'equipamentos',
  'tipo',
  'padrao',
  'norma',
  'abnt',
  'nbr',
  'com',
  'sem',
  'para',
  'por',
  'ate',
  'entre',
]);

export function formatCnpjMask(digitsRaw: string): string {
  const digits = String(digitsRaw || '').replace(/\D/g, '').slice(0, 14);
  if (digits.length !== 14) return digits;
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
}

/**
 * Extrai { cnpj, ano, sequencial } de qualquer formato oficial do PNCP:
 * 1) Link do Portal: https://pncp.gov.br/app/editais/00394460000141/2026/12
 * 2) Link da API: https://pncp.gov.br/api/consulta/v1/orgaos/00394460000141/compras/2026/12
 * 3) Código PNCP: 00394460000141-1-000012/2026 (ou com CNPJ formatado)
 * 4) Formato curto: 00394460000141/2026/12
 */
export function parsePncpIdentifier(rawInput: string): PncpIdentifier | null {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;

  // 1. URLs /editais/{cnpj}/{ano}/{sequencial} ou /orgaos/{cnpj}/compras/{ano}/{sequencial}
  const urlMatch = trimmed.match(
    /(?:editais|contratos|atas|orgaos)\/(\d{14})\/(?:compras\/)?(\d{4})\/(\d+)/i
  );
  if (urlMatch) {
    const cnpj = urlMatch[1];
    const ano = Number(urlMatch[2]);
    const sequencial = Number(urlMatch[3]);
    if (ano >= 2020 && ano <= 2100 && sequencial > 0) {
      return buildIdentifier(cnpj, ano, sequencial);
    }
  }

  // Remove pontuação do CNPJ caso o usuário tenha colado 00.394.460/0001-41-1-000012/2026
  const normalizedCnpjPrefix = trimmed.replace(
    /^(\d{2})\.(\d{3})\.(\d{3})\/(\d{4})-(\d{2})/,
    '$1$2$3$4$5'
  );

  // 2. Código de Controle PNCP: 14 dígitos - 1 (ou 2) - sequencial / ano
  const controlMatch = normalizedCnpjPrefix.match(
    /(\d{14})\s*-\s*\d+\s*-\s*(\d+)\s*[/|-]\s*(\d{4})/
  );
  if (controlMatch) {
    const cnpj = controlMatch[1];
    const sequencial = Number(controlMatch[2]);
    const ano = Number(controlMatch[3]);
    if (ano >= 2020 && ano <= 2100 && sequencial > 0) {
      return buildIdentifier(cnpj, ano, sequencial);
    }
  }

  // 3. Formato curto: CNPJ/ANO/SEQUENCIAL ou CNPJ-ANO-SEQUENCIAL
  const shortYearFirst = normalizedCnpjPrefix.match(
    /^(\d{14})\s*[/|-]\s*(\d{4})\s*[/|-]\s*(\d+)$/
  );
  if (shortYearFirst) {
    const cnpj = shortYearFirst[1];
    const ano = Number(shortYearFirst[2]);
    const sequencial = Number(shortYearFirst[3]);
    if (ano >= 2020 && ano <= 2100 && sequencial > 0) {
      return buildIdentifier(cnpj, ano, sequencial);
    }
  }

  // 4. Formato curto invertido: CNPJ/SEQUENCIAL/ANO
  const shortSeqFirst = normalizedCnpjPrefix.match(
    /^(\d{14})\s*[/|-]\s*(\d+)\s*[/|-]\s*(\d{4})$/
  );
  if (shortSeqFirst) {
    const cnpj = shortSeqFirst[1];
    const sequencial = Number(shortSeqFirst[2]);
    const ano = Number(shortSeqFirst[3]);
    if (ano >= 2020 && ano <= 2100 && sequencial > 0) {
      return buildIdentifier(cnpj, ano, sequencial);
    }
  }

  return null;
}

function buildIdentifier(
  cnpj: string,
  ano: number,
  sequencial: number
): PncpIdentifier {
  const cleanCnpj = cnpj.replace(/\D/g, '').slice(0, 14);
  const seqPadded = String(sequencial).padStart(6, '0');
  return {
    cnpj: cleanCnpj,
    ano,
    sequencial,
    canonicalCode: `${cleanCnpj}-1-${seqPadded}/${ano}`,
    portalUrl: `https://pncp.gov.br/app/editais/${cleanCnpj}/${ano}/${sequencial}`,
  };
}

export function mapPncpModality(
  modalityIdOrCode?: unknown,
  modalityName?: unknown
): BidModality {
  const code = Number(modalityIdOrCode);
  const nameNorm = normalizeSearchText(String(modalityName || ''));

  if (code === 8 || nameNorm.includes('dispensa')) {
    return 'dispensa_eletronica';
  }
  if (code === 9 || nameNorm.includes('inexigibilidade')) {
    return 'inexigibilidade';
  }
  if (nameNorm.includes('registro de preco') || nameNorm.includes('ata')) {
    return 'ata_registro_precos';
  }
  if (code === 6 || nameNorm.includes('pregao')) {
    return 'pregao_eletronico';
  }
  return 'pregao_eletronico';
}

export function mapModalityToPncpCode(modality: BidModality | 'ALL'): number {
  switch (modality) {
    case 'dispensa_eletronica':
      return 8;
    case 'inexigibilidade':
      return 9;
    case 'pregao_eletronico':
    case 'ata_registro_precos':
    case 'cotacao_direta':
    case 'ALL':
    default:
      return 6;
  }
}

function extractIsoDateOnly(rawDate: unknown): string {
  const str = String(rawDate || '').trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

/**
 * Faz o cruzamento inteligente de um item de edital do PNCP com o catálogo de peças e serviços do ERP.
 * Caso a descrição do edital seja longa (ex.: 20 palavras técnicas), extrai os tokens técnicos
 * relevantes e encontra a peça ou serviço de maior pontuação no estoque.
 */
export function matchPncpItemToCatalog(
  rawItem: PncpRawItem,
  products: Product[],
  services: ServiceItem[],
  index: number
): MatchedBidLineItemResult {
  const description = String(rawItem.descricao || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 300);
  const itemNumber = String(rawItem.numeroItem || index + 1).padStart(2, '0');
  const unit =
    String(rawItem.unidadeMedida || 'UN')
      .trim()
      .toUpperCase()
      .slice(0, 16) || 'UN';
  const quantity = parseFlexibleQuantity(rawItem.quantidade, 1);
  const refPrice = Math.max(0, Number(rawItem.valorUnitarioEstimado) || 0);
  const isServiceHint =
    String(rawItem.materialOuServico || '').toUpperCase() === 'S' ||
    /\b(servic[oa]s?|manutencao|instalacao|mao de obra|reparo|usinagem|prensagem)\b/i.test(
      normalizeSearchText(description)
    );

  // 1. Tenta busca direta completa primeiro
  const directMatches = smartSearchCatalogUnified(
    products,
    services,
    description,
    'all',
    { activeServicesOnly: true }
  );

  if (directMatches.length > 0 && directMatches[0].score >= 80) {
    return buildMatchedLineItem(
      directMatches[0],
      {
        itemNumber,
        description,
        unit,
        quantity,
        refPrice,
      }
    );
  }

  // 2. Extrai tokens técnicos relevantes do texto do edital e pontua cada item do estoque
  const tokens = Array.from(
    new Set(
      normalizeSearchText(description)
        .split(/\s+/)
        .filter((t) => t.length >= 3 && !EDITAL_STOPWORDS.has(t))
    )
  ).slice(0, 12);

  if (tokens.length > 0 && (products.length > 0 || services.length > 0)) {
    const scoreByKey = new Map<
      string,
      {
        entry: ReturnType<typeof smartSearchCatalogUnified>[number];
        totalScore: number;
        matchedTokens: number;
      }
    >();

    for (const token of tokens) {
      const tokenMatches = smartSearchCatalogUnified(
        products,
        services,
        token,
        'all',
        { activeServicesOnly: true }
      );
      for (const match of tokenMatches.slice(0, 8)) {
        const key =
          match.type === 'part'
            ? `part:${match.product.id}`
            : `service:${match.service.id}`;
        const existing = scoreByKey.get(key);
        if (existing) {
          existing.totalScore += match.score;
          existing.matchedTokens += 1;
        } else {
          scoreByKey.set(key, {
            entry: match,
            totalScore: match.score,
            matchedTokens: 1,
          });
        }
      }
    }

    const ranked = Array.from(scoreByKey.values()).sort((a, b) => {
      if (b.matchedTokens !== a.matchedTokens) {
        return b.matchedTokens - a.matchedTokens;
      }
      return b.totalScore - a.totalScore;
    });

    const best = ranked[0];
    // Exige pelo menos 2 tokens técnicos coincidentes ou 1 token muito forte (score >= 160)
    if (
      best &&
      (best.matchedTokens >= 2 ||
        (tokens.length === 1 && best.totalScore >= 120) ||
        best.totalScore >= 180)
    ) {
      return buildMatchedLineItem(best.entry, {
        itemNumber,
        description,
        unit,
        quantity,
        refPrice,
      });
    }
  }

  // 3. Sem correspondência no catálogo: retorna item com valor de referência do edital
  const roundedRef = Number(refPrice.toFixed(2));
  return {
    lineItem: {
      id: generateBidLineId(),
      itemNumber,
      description: description || `Item ${itemNumber}`,
      brandModel: isServiceHint ? 'SERVIÇO' : '',
      unit,
      quantity,
      referenceUnitPrice: roundedRef,
      costUnitPrice: 0,
      bidUnitPrice: roundedRef,
      itemType: isServiceHint ? 'service' : 'part',
    },
  };
}

function buildMatchedLineItem(
  match: ReturnType<typeof smartSearchCatalogUnified>[number],
  base: {
    itemNumber: string;
    description: string;
    unit: string;
    quantity: number;
    refPrice: number;
  }
): MatchedBidLineItemResult {
  if (match.type === 'part') {
    const prod = match.product;
    const cost = Number((Number(prod.costPrice) || 0).toFixed(2));
    const catalogRef = Number((Number(prod.referencePrice) || 0).toFixed(2));
    const refUnit = Number(
      (base.refPrice > 0 ? base.refPrice : catalogRef).toFixed(2)
    );
    const bidUnit = Number(
      (base.refPrice > 0
        ? catalogRef > 0 && catalogRef < base.refPrice
          ? catalogRef
          : base.refPrice
        : catalogRef
      ).toFixed(2)
    );

    return {
      lineItem: {
        id: generateBidLineId(),
        itemNumber: base.itemNumber,
        description: base.description || prod.name,
        brandModel: prod.brand || '',
        unit: base.unit,
        quantity: base.quantity,
        referenceUnitPrice: refUnit,
        costUnitPrice: cost,
        bidUnitPrice: bidUnit,
        itemType: 'part',
        catalogProductId: prod.id,
        catalogSku: prod.sku,
      },
      matchedCatalogLabel: `[${prod.sku}] ${prod.name}`,
      matchedScore: match.score,
    };
  }

  const svc = match.service;
  const svcPrice = Number((Number(svc.defaultPrice) || 0).toFixed(2));
  const refUnit = Number(
    (base.refPrice > 0 ? base.refPrice : svcPrice).toFixed(2)
  );
  const bidUnit = Number(
    (base.refPrice > 0
      ? svcPrice > 0 && svcPrice < base.refPrice
        ? svcPrice
        : base.refPrice
      : svcPrice
    ).toFixed(2)
  );

  return {
    lineItem: {
      id: generateBidLineId(),
      itemNumber: base.itemNumber,
      description: base.description || svc.name,
      brandModel: 'SERVIÇO',
      unit: base.unit === 'UN' ? 'SV' : base.unit,
      quantity: base.quantity,
      referenceUnitPrice: refUnit,
      costUnitPrice: 0,
      bidUnitPrice: bidUnit,
      itemType: 'service',
      serviceId: svc.id,
    },
    matchedCatalogLabel: `[${svc.code}] ${svc.name}`,
    matchedScore: match.score,
  };
}

async function buildPncpRequestHeaders(url: string): Promise<Record<string, string>> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (url.startsWith('/api/pncp/')) {
    try {
      const user = auth?.currentUser;
      if (user) {
        const token = await user.getIdToken();
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
      }
    } catch {
      // Fallback para endpoint direto se não houver sessão ativa
    }
  }
  return headers;
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs = 20000
): Promise<unknown> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = await buildPncpRequestHeaders(url);
    const response = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export function buildProcessNumberFromPncpHeader(
  raw: Record<string, unknown>,
  identifier: PncpIdentifier
): string {
  const modality = mapPncpModality(
    raw.modalidadeIdPncp ?? raw.modalidadeId ?? raw.codigoModalidadeContratacao,
    raw.modalidadeNome
  );
  const prefix =
    modality === 'dispensa_eletronica'
      ? 'DL'
      : modality === 'inexigibilidade'
        ? 'INEX'
        : modality === 'ata_registro_precos'
          ? 'ARP'
          : 'PE';
  const numeroCompra = String(raw.numeroCompra || '').trim();
  const anoCompra =
    Number(raw.anoCompraPncp ?? raw.anoCompra) || identifier.ano;
  if (numeroCompra) {
    return `${prefix} ${numeroCompra}/${anoCompra}`;
  }
  const processo = String(raw.processo || '').trim();
  if (processo) {
    return `${prefix} ${processo}`;
  }
  return `${prefix} ${identifier.sequencial}/${identifier.ano}`;
}

async function fetchPncpRawItems(
  identifier: PncpIdentifier
): Promise<unknown[]> {
  const { cnpj, ano, sequencial } = identifier;
  const itemsUrls = [
    `/api/pncp/items/${cnpj}/${ano}/${sequencial}`,
    `https://pncp.gov.br/api/pncp/v1/orgaos/${cnpj}/compras/${ano}/${sequencial}/itens?pagina=1&tamanhoPagina=${MAX_BID_ITEMS}`,
    `https://pncp.gov.br/api/consulta/v1/orgaos/${cnpj}/compras/${ano}/${sequencial}/itens?pagina=1&tamanhoPagina=${MAX_BID_ITEMS}`,
  ];

  for (const url of itemsUrls) {
    try {
      const res = await fetchJsonWithTimeout(url, 15000);
      if (Array.isArray(res)) {
        return res;
      }
      if (res && typeof res === 'object') {
        const rec = res as Record<string, unknown>;
        if (Array.isArray(rec.items)) return rec.items;
        if (Array.isArray(rec.data)) return rec.data;
      }
    } catch {
      // tenta rota seguinte
    }
  }
  return [];
}

/**
 * Importa rapidamente os itens (~1s) a partir de um edital já retornado pela busca,
 * sem precisar consultar novamente a rota lenta de cabeçalho no PNCP.
 */
export async function fetchPncpItemsForSummary(
  summary: PncpSearchSummaryItem,
  products: Product[],
  services: ServiceItem[]
): Promise<PncpImportedProcurement> {
  const rawItemsList = await fetchPncpRawItems(summary.identifier);
  const items: BidLineItem[] = [];
  const itemMatches: Record<string, string> = {};
  let matchedItemsCount = 0;

  for (
    let i = 0;
    i < rawItemsList.length && items.length < MAX_BID_ITEMS;
    i++
  ) {
    const rawObj = rawItemsList[i];
    if (!rawObj || typeof rawObj !== 'object') continue;
    const itemRec = rawObj as Record<string, unknown>;
    const rawItem: PncpRawItem = {
      numeroItem: Number(itemRec.numeroItem) || i + 1,
      descricao: String(itemRec.descricao || itemRec.descricaoItem || '').trim(),
      unidadeMedida: String(itemRec.unidadeMedida || 'UN').trim(),
      quantidade: Number(itemRec.quantidade) || 1,
      valorUnitarioEstimado:
        Number(
          itemRec.valorUnitarioEstimado ?? itemRec.valorUnitario ?? 0
        ) || 0,
      materialOuServico: String(itemRec.materialOuServico || 'M'),
    };
    if (!rawItem.descricao) continue;

    const matched = matchPncpItemToCatalog(
      rawItem,
      products,
      services,
      items.length
    );
    items.push(matched.lineItem);
    if (matched.matchedCatalogLabel) {
      matchedItemsCount += 1;
      itemMatches[matched.lineItem.id] = matched.matchedCatalogLabel;
    }
  }

  const estimatedTotal =
    summary.estimatedTotal ||
    items.reduce((acc, it) => acc + it.quantity * it.referenceUnitPrice, 0);

  return {
    identifier: summary.identifier,
    processNumber: summary.processNumber,
    modality: summary.modality,
    agencyName: summary.agencyName,
    agencyCnpj: summary.agencyCnpj,
    agencyCityState: summary.agencyCityState,
    uasgOrPortal: summary.uasgCode
      ? `PNCP ${summary.identifier.canonicalCode} · UASG ${summary.uasgCode}`
      : `PNCP ${summary.identifier.canonicalCode}`,
    objectSummary: summary.objectSummary,
    sessionDate: summary.sessionDate,
    estimatedTotal: Number(estimatedTotal.toFixed(2)),
    portalUrl: summary.portalUrl,
    items,
    matchedItemsCount,
    itemMatches,
  };
}

/**
 * Consulta um edital específico no PNCP (cabeçalho + itens) e já vincula os itens
 * ao estoque de peças e serviços do ERP.
 */
export async function fetchPncpProcurementByIdentifier(
  rawInput: string,
  products: Product[],
  services: ServiceItem[]
): Promise<PncpImportedProcurement> {
  const identifier = parsePncpIdentifier(rawInput);
  if (!identifier) {
    throw new Error(
      'Formato inválido. Cole o link do edital no PNCP, o código PNCP (ex.: 00394460000141-1-000012/2026) ou CNPJ/ANO/SEQUENCIAL.'
    );
  }

  const { cnpj, ano, sequencial } = identifier;
  const headerUrls = [
    `/api/pncp/header/${cnpj}/${ano}/${sequencial}`,
    `https://pncp.gov.br/api/consulta/v1/orgaos/${cnpj}/compras/${ano}/${sequencial}`,
  ];

  // Consulta itens em paralelo (responde em ~1s) enquanto o cabeçalho carrega
  const itemsPromise = fetchPncpRawItems(identifier);

  let headerData: Record<string, unknown> | null = null;
  let lastError: unknown = null;
  for (const url of headerUrls) {
    try {
      const res = await fetchJsonWithTimeout(url, 25000);
      if (res && typeof res === 'object') {
        headerData = res as Record<string, unknown>;
        break;
      }
    } catch (err) {
      lastError = err;
    }
  }

  const rawItemsList = await itemsPromise;

  if (!headerData) {
    throw new Error(
      lastError instanceof Error && lastError.message.includes('404')
        ? `Edital ${identifier.canonicalCode} não encontrado no PNCP. Verifique o CNPJ, ano e sequencial.`
        : 'Não foi possível conectar à API do PNCP para consultar este edital. Verifique os dados ou tente novamente.'
    );
  }

  return mapPncpPayloadToImportedProcurement(
    identifier,
    headerData,
    rawItemsList,
    products,
    services
  );
}

export function mapPncpPayloadToImportedProcurement(
  identifier: PncpIdentifier,
  headerData: Record<string, unknown>,
  rawItemsList: unknown[],
  products: Product[],
  services: ServiceItem[]
): PncpImportedProcurement {
  const orgao =
    (headerData.orgaoEntidade as Record<string, unknown> | undefined) || {};
  const unidade =
    (headerData.unidadeOrgao as Record<string, unknown> | undefined) || {};

  const agencyName =
    String(
      orgao.razaoSocial ||
        headerData.orgaoEntidadeRazaoSocial ||
        unidade.nomeUnidade ||
        headerData.unidadeOrgaoNomeUnidade ||
        headerData.nomeOrgao ||
        'Órgão Público'
    )
      .trim()
      .slice(0, 160) || 'Órgão Público';

  const rawCnpj = String(
    orgao.cnpj || headerData.orgaoEntidadeCnpj || identifier.cnpj
  ).replace(/\D/g, '');
  const agencyCnpj = formatCnpjMask(rawCnpj || identifier.cnpj);

  const city = String(
    unidade.municipioNome || headerData.unidadeOrgaoMunicipioNome || ''
  ).trim();
  const uf = String(
    unidade.ufSigla || headerData.unidadeOrgaoUfSigla || ''
  )
    .trim()
    .toUpperCase();
  const agencyCityState =
    city && uf ? `${city} - ${uf}` : city || uf || '';

  const codigoUnidade = String(
    unidade.codigoUnidade || headerData.unidadeOrgaoCodigoUnidade || ''
  ).trim();
  const uasgOrPortal = codigoUnidade
    ? `PNCP ${identifier.canonicalCode} · UASG ${codigoUnidade}`
    : `PNCP ${identifier.canonicalCode}`;

  const objectSummary =
    String(
      headerData.objetoCompra ||
        headerData.informacaoComplementar ||
        'Aquisição de peças e serviços'
    )
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 500) || 'Aquisição de peças e serviços';

  const sessionDate =
    extractIsoDateOnly(
      headerData.dataEncerramentoProposta ??
        headerData.dataEncerramentoPropostaPncp
    ) ||
    extractIsoDateOnly(
      headerData.dataAberturaProposta ?? headerData.dataAberturaPropostaPncp
    );

  const modality = mapPncpModality(
    headerData.modalidadeIdPncp ??
      headerData.modalidadeId ??
      headerData.codigoModalidadeContratacao,
    headerData.modalidadeNome
  );
  const processNumber = buildProcessNumberFromPncpHeader(headerData, identifier);

  const items: BidLineItem[] = [];
  const itemMatches: Record<string, string> = {};
  let matchedItemsCount = 0;

  for (
    let i = 0;
    i < rawItemsList.length && items.length < MAX_BID_ITEMS;
    i++
  ) {
    const rawObj = rawItemsList[i];
    if (!rawObj || typeof rawObj !== 'object') continue;
    const itemRec = rawObj as Record<string, unknown>;
    const rawItem: PncpRawItem = {
      numeroItem: Number(itemRec.numeroItem) || i + 1,
      descricao: String(itemRec.descricao || itemRec.descricaoItem || '').trim(),
      unidadeMedida: String(itemRec.unidadeMedida || 'UN').trim(),
      quantidade: Number(itemRec.quantidade) || 1,
      valorUnitarioEstimado:
        Number(
          itemRec.valorUnitarioEstimado ?? itemRec.valorUnitario ?? 0
        ) || 0,
      materialOuServico: String(itemRec.materialOuServico || 'M'),
    };
    if (!rawItem.descricao) continue;

    const matched = matchPncpItemToCatalog(
      rawItem,
      products,
      services,
      items.length
    );
    items.push(matched.lineItem);
    if (matched.matchedCatalogLabel) {
      matchedItemsCount += 1;
      itemMatches[matched.lineItem.id] = matched.matchedCatalogLabel;
    }
  }

  const estimatedTotal =
    Number(headerData.valorTotalEstimado) ||
    items.reduce(
      (acc, it) => acc + it.quantity * it.referenceUnitPrice,
      0
    );

  return {
    identifier,
    processNumber,
    modality,
    agencyName,
    agencyCnpj,
    agencyCityState,
    uasgOrPortal,
    objectSummary,
    sessionDate,
    estimatedTotal: Number(estimatedTotal.toFixed(2)),
    portalUrl: identifier.portalUrl,
    items,
    matchedItemsCount,
    itemMatches,
  };
}

function formatYmdCompact(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

/**
 * Interpreta timestamp de encerramento de proposta do PNCP usando horário de Brasília (-03:00)
 * quando a API não informa fuso horário explícito.
 */
function parsePncpClosingTimestamp(rawValue: unknown): {
  iso: string;
  timestampMs: number;
} | null {
  const str = String(rawValue || '').trim();
  if (!str) return null;

  // Já possui offset explícito (Z ou ±HH:MM)
  if (/(?:Z|[+-]\d{2}:\d{2})$/i.test(str)) {
    const parsed = Date.parse(str);
    if (!Number.isNaN(parsed)) {
      return { iso: str, timestampMs: parsed };
    }
  }

  // Formato padrão PNCP: YYYY-MM-DDTHH:mm:ss (horário oficial de Brasília, UTC-3)
  const dtMatch = str.match(
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?/
  );
  if (dtMatch) {
    const normalized = `${dtMatch[1]}T${dtMatch[2]}:${dtMatch[3] || '00'}-03:00`;
    const parsed = Date.parse(normalized);
    if (!Number.isNaN(parsed)) {
      return {
        iso: `${dtMatch[1]}T${dtMatch[2]}:${dtMatch[3] || '00'}`,
        timestampMs: parsed,
      };
    }
  }

  // Apenas data YYYY-MM-DD: considera aberto até o fim do dia em Brasília
  const dateOnlyMatch = str.match(/^(\d{4}-\d{2}-\d{2})$/);
  if (dateOnlyMatch) {
    const normalized = `${dateOnlyMatch[1]}T23:59:59-03:00`;
    const parsed = Date.parse(normalized);
    if (!Number.isNaN(parsed)) {
      return { iso: dateOnlyMatch[1], timestampMs: parsed };
    }
  }

  return null;
}

/**
 * Formata a data/hora de encerramento do PNCP para exibição tabular legível (ex.: 10/12/2026 às 09:00).
 */
export function formatPncpClosingDateTimePtBr(
  closingDateTime?: string,
  fallbackDate?: string
): string {
  const raw = String(closingDateTime || fallbackDate || '').trim();
  if (!raw) return '';
  const dtMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/);
  if (dtMatch) {
    return `${dtMatch[3]}/${dtMatch[2]}/${dtMatch[1]} às ${dtMatch[4]}`;
  }
  const dMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (dMatch) {
    return `${dMatch[3]}/${dMatch[2]}/${dMatch[1]}`;
  }
  return raw;
}

function classifyPncpSituation(
  rec: Record<string, unknown>,
  closingInfo: { iso: string; timestampMs: number } | null,
  nowMs: number
): {
  isOpen: boolean;
  statusLabel: string;
  daysUntilClose: number | null;
} {
  const rawSitId = rec.situacaoCompraIdPncp ?? rec.situacaoCompraId;
  const sitId =
    rawSitId !== undefined && rawSitId !== null && rawSitId !== ''
      ? Number(rawSitId)
      : null;
  const sitNameRaw = String(
    rec.situacaoCompraNomePncp ?? rec.situacaoCompraNome ?? ''
  ).trim();
  const sitNameNorm = normalizeSearchText(sitNameRaw);

  // Situações inativas oficiais no PNCP: 2=Revogada, 3=Anulada, 4=Suspensa
  if (sitId === 3 || sitNameNorm.includes('anulad')) {
    return { isOpen: false, statusLabel: 'Anulada', daysUntilClose: null };
  }
  if (sitId === 4 || sitNameNorm.includes('suspens')) {
    return { isOpen: false, statusLabel: 'Suspensa', daysUntilClose: null };
  }
  if (sitId === 2 || sitNameNorm.includes('revogad')) {
    return { isOpen: false, statusLabel: 'Revogada', daysUntilClose: null };
  }
  if (sitNameNorm.includes('cancelad')) {
    return { isOpen: false, statusLabel: 'Cancelada', daysUntilClose: null };
  }
  if (sitId !== null && sitId !== 1) {
    return {
      isOpen: false,
      statusLabel: sitNameRaw || 'Encerrado',
      daysUntilClose: null,
    };
  }

  if (!closingInfo) {
    return { isOpen: false, statusLabel: 'Sem prazo', daysUntilClose: null };
  }

  const diffMs = closingInfo.timestampMs - nowMs;
  const brTodayYmd = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(nowMs));
  const closingYmd = closingInfo.iso.slice(0, 10);

  const todayMidnightMs = Date.parse(`${brTodayYmd}T00:00:00Z`);
  const closeMidnightMs = Date.parse(`${closingYmd}T00:00:00Z`);
  const calendarDaysDiff =
    !Number.isNaN(todayMidnightMs) && !Number.isNaN(closeMidnightMs)
      ? Math.round((closeMidnightMs - todayMidnightMs) / (24 * 60 * 60 * 1000))
      : Math.ceil(diffMs / (24 * 60 * 60 * 1000));

  if (diffMs < 0) {
    return {
      isOpen: false,
      statusLabel: 'Encerrado',
      daysUntilClose: Math.min(-1, calendarDaysDiff),
    };
  }

  return {
    isOpen: true,
    statusLabel: 'Aberto',
    daysUntilClose: Math.max(0, calendarDaysDiff),
  };
}

/**
 * Busca editais no PNCP filtrando por UF, modalidade e palavra-chave no objeto ou órgão.
 * Por padrão (includeClosed = false), retorna apenas editais com situação ativa e prazo
 * de encerramento de proposta em aberto, ordenados dos mais urgentes primeiro.
 */
export async function searchOpenPncpProcurements(params: {
  uf: string;
  modality: BidModality | 'ALL';
  keyword: string;
  includeClosed?: boolean;
  now?: Date;
}): Promise<PncpSearchSummaryItem[]> {
  const now = params.now || new Date();
  const futureDate = new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000);

  const cleanUf = String(params.uf || 'BA').trim().toUpperCase();
  const modCode = mapModalityToPncpCode(params.modality);
  const ufParam =
    cleanUf && cleanUf !== 'ALL' ? `&uf=${encodeURIComponent(cleanUf)}` : '';

  const proxyUrl = `/api/pncp/search?uf=${encodeURIComponent(
    cleanUf || 'ALL'
  )}&modality=${encodeURIComponent(params.modality)}`;

  const endpoints = [
    { url: proxyUrl, timeoutMs: 22000 },
    {
      url: `https://pncp.gov.br/api/consulta/v1/contratacoes/proposta?dataFinal=${formatYmdCompact(
        futureDate
      )}&codigoModalidadeContratacao=${modCode}${ufParam}&pagina=1&tamanhoPagina=50`,
      timeoutMs: 45000,
    },
  ];

  let rawDataList: unknown[] | null = null;
  for (const endpoint of endpoints) {
    try {
      const res = await fetchJsonWithTimeout(endpoint.url, endpoint.timeoutMs);
      if (res && typeof res === 'object') {
        const rec = res as Record<string, unknown>;
        if (Array.isArray(rec.data)) {
          rawDataList = rec.data;
          break;
        }
        if (Array.isArray(rec.resultado)) {
          rawDataList = rec.resultado;
          break;
        }
      }
      if (Array.isArray(res)) {
        rawDataList = res;
        break;
      }
    } catch {
      // Tenta o próximo endpoint
    }
  }

  if (!rawDataList) {
    throw new Error(
      'Os servidores públicos do PNCP não responderam agora. Tente novamente em alguns segundos ou importe pelo link/código direto na Aba 2.'
    );
  }

  return filterAndNormalizePncpSearchResults(rawDataList, params.keyword, {
    includeClosed: params.includeClosed ?? false,
    now,
  });
}

export function filterAndNormalizePncpSearchResults(
  rawList: unknown[],
  keyword: string,
  options?: {
    includeClosed?: boolean;
    now?: Date;
  }
): PncpSearchSummaryItem[] {
  const includeClosed = options?.includeClosed ?? false;
  const nowMs = (options?.now || new Date()).getTime();

  const queryTokens = normalizeSearchText(keyword)
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  interface RankedSummary {
    item: PncpSearchSummaryItem;
    sortTs: number;
  }

  const ranked: RankedSummary[] = [];
  const seenCodes = new Set<string>();

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (rec.contratacaoExcluida === true) continue;

    const orgao =
      (rec.orgaoEntidade as Record<string, unknown> | undefined) || {};
    const unidade =
      (rec.unidadeOrgao as Record<string, unknown> | undefined) || {};

    const cnpj = String(
      orgao.cnpj || rec.orgaoEntidadeCnpj || rec.cnpj || ''
    ).replace(/\D/g, '');
    const ano =
      Number(rec.anoCompraPncp ?? rec.anoCompra) || new Date(nowMs).getFullYear();
    const sequencial = Number(
      rec.sequencialCompraPncp ?? rec.sequencialCompra
    ) || 0;

    let identifier: PncpIdentifier | null = null;
    if (typeof rec.numeroControlePNCP === 'string') {
      identifier = parsePncpIdentifier(rec.numeroControlePNCP);
    }
    if (!identifier && cnpj.length === 14 && sequencial > 0) {
      identifier = buildIdentifier(cnpj, ano, sequencial);
    }
    if (!identifier) continue;
    if (seenCodes.has(identifier.canonicalCode)) continue;
    seenCodes.add(identifier.canonicalCode);

    const closingRaw =
      rec.dataEncerramentoProposta ?? rec.dataEncerramentoPropostaPncp;
    const closingInfo = parsePncpClosingTimestamp(closingRaw);
    const classification = classifyPncpSituation(rec, closingInfo, nowMs);

    if (!includeClosed && !classification.isOpen) {
      continue;
    }

    const agencyName =
      String(
        orgao.razaoSocial ||
          rec.orgaoEntidadeRazaoSocial ||
          unidade.nomeUnidade ||
          rec.unidadeOrgaoNomeUnidade ||
          'Órgão Público'
      )
        .trim()
        .slice(0, 160);
    const objectSummary = String(
      rec.objetoCompra || rec.informacaoComplementar || ''
    )
      .trim()
      .replace(/\s+/g, ' ');
    const city = String(
      unidade.municipioNome || rec.unidadeOrgaoMunicipioNome || ''
    ).trim();
    const uf = String(
      unidade.ufSigla || rec.unidadeOrgaoUfSigla || ''
    )
      .trim()
      .toUpperCase();
    const agencyCityState = city && uf ? `${city} - ${uf}` : city || uf;

    if (queryTokens.length > 0) {
      const searchable = normalizeSearchText(
        `${objectSummary} ${agencyName} ${agencyCityState} ${String(
          rec.numeroCompra || ''
        )} ${String(rec.unidadeOrgaoNomeUnidade || '')}`
      );
      const matchesAll = queryTokens.every((tk) => searchable.includes(tk));
      if (!matchesAll) continue;
    }

    const modality = mapPncpModality(
      rec.modalidadeIdPncp ??
        rec.modalidadeId ??
        rec.codigoModalidadeContratacao,
      rec.modalidadeNome
    );

    const sessionDate =
      extractIsoDateOnly(closingRaw) ||
      extractIsoDateOnly(
        rec.dataAberturaProposta ?? rec.dataAberturaPropostaPncp
      ) ||
      extractIsoDateOnly(rec.dataPublicacaoPncp);

    ranked.push({
      sortTs:
        closingInfo?.timestampMs ??
        (sessionDate ? Date.parse(`${sessionDate}T23:59:59-03:00`) || 0 : 0),
      item: {
        identifier,
        processNumber: buildProcessNumberFromPncpHeader(rec, identifier),
        modality,
        modalityLabel: String(rec.modalidadeNome || 'Pregão Eletrônico'),
        agencyName,
        agencyCnpj: formatCnpjMask(identifier.cnpj),
        agencyCityState,
        uasgCode:
          String(
            unidade.codigoUnidade || rec.unidadeOrgaoCodigoUnidade || ''
          ).trim() || undefined,
        objectSummary: objectSummary.slice(0, 500) || 'Sem descrição informada',
        sessionDate,
        closingDateTime: closingInfo?.iso,
        estimatedTotal: Number(rec.valorTotalEstimado) || 0,
        portalUrl: identifier.portalUrl,
        isOpen: classification.isOpen,
        statusLabel: classification.statusLabel,
        daysUntilClose: classification.daysUntilClose,
      },
    });
  }

  // Abertos sempre primeiro ordenados por urgência (menor prazo primeiro);
  // encerrados (quando habilitados) logo abaixo do mais recente para o mais antigo.
  ranked.sort((a, b) => {
    if (a.item.isOpen !== b.item.isOpen) {
      return a.item.isOpen ? -1 : 1;
    }
    if (a.item.isOpen && b.item.isOpen) {
      return a.sortTs - b.sortTs;
    }
    return b.sortTs - a.sortTs;
  });

  return ranked.map((r) => r.item);
}
