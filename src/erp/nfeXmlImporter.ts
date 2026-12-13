/**
 * Motor de Importação de XML de NF-e de Compra (Modelo 55 - SEFAZ)
 *
 * Funcionalidades:
 * - Decodificação UTF-8 / ISO-8859-1 sem dependências externas (funciona no navegador e em testes Node)
 * - Extração completa de cabeçalho (chNFe 44 dígitos, nNF, série, dhEmi, natOp), emitente (fornecedor),
 *   totais (vProd, vFrete, vIPI, vST, vSeg, vOutro, vDesc, vNF) e itens (cProd, cEAN, xProd, NCM, CFOP,
 *   uCom, qCom, vUnCom, vProd + rateio de frete/impostos/descontos para custo real unitário)
 * - Sugestão inteligente de vínculo com fornecedores e peças já cadastradas no catálogo
 * - Geração de planilha CSV mensal e arquivo ZIP (sem dependências externas) com os XMLs para o contador
 */

import {
  AUTOMOTIVE_SYSTEMS,
  VEHICLE_CATEGORIES,
  getStockStatusFromQuantity,
  type Product,
} from './erpLogic';
import { formatCepInput, formatCpfCnpjInput, onlyDigits } from './brazilLookup';
import { smartSearchProducts } from './smartSearch';
import type { SupplierItem } from './customerSupplierRegistrations';
import {
  convertSupplierCfopToEntryCfop,
  normalizeCestDigits,
} from './auxiliaryRegistrations';
import { roundQuantity } from './pricingAndWhatsApp';

export const PURCHASE_INVOICES_STORAGE_KEY = 'tem_de_tudo_purchase_invoices_v1';
export const SUPPLIER_PRODUCT_LINKS_STORAGE_KEY =
  'tem_de_tudo_supplier_product_links_v1';
export const PURCHASE_DEFAULT_MARKUP_STORAGE_KEY =
  'tem_de_tudo_purchase_default_markup_v1';
export const MAX_PURCHASE_INVOICE_ITEMS = 200;
export const MAX_PURCHASE_INVOICE_INSTALLMENTS = 60;
export const MAX_STORED_RAW_XML_LENGTH = 250_000;

export interface ParsedNfeInstallment {
  number: string; // nDup (ex.: "001", "002")
  dueDate: string; // dVenc (YYYY-MM-DD)
  amount: number; // vDup (> 0)
}

export interface SupplierProductLink {
  id: string;
  supplierCnpjDigits: string;
  supplierName: string;
  supplierCode: string;
  supplierCodeNorm: string;
  supplierUnit?: string;
  productId: string;
  productSku: string;
  conversionFactor: number;
  lastUnitCost?: number;
  lastSalePrice?: number;
  updatedAt: string;
}

export interface ParsedNfeSupplier {
  cnpj: string;
  cnpjDigits: string;
  name: string;
  tradeName?: string;
  stateRegistration?: string;
  phone?: string;
  zipCode?: string;
  address?: string;
  neighborhood?: string;
  cityState?: string;
}

export interface ParsedNfeItem {
  itemNumber: number;
  supplierCode: string;
  ean: string;
  name: string;
  ncm: string;
  cest: string;
  fiscalOrigin: string;
  cfop: string;
  entryCfop: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  grossTotal: number;
  freightShare: number;
  insuranceShare: number;
  otherExpensesShare: number;
  discountShare: number;
  ipiValue: number;
  icmsStValue: number;
  landedTotal: number;
  effectiveUnitCost: number;
}

export interface ParsedNfeInvoice {
  accessKey: string;
  invoiceNumber: string;
  series: string;
  model: string;
  issueDate: string; // YYYY-MM-DD
  issueMonth: string; // YYYY-MM
  operationNature: string;
  protocolNumber?: string;
  supplier: ParsedNfeSupplier;
  productsTotal: number;
  freightTotal: number;
  insuranceTotal: number;
  otherExpensesTotal: number;
  discountTotal: number;
  ipiTotal: number;
  icmsStTotal: number;
  taxesAndOtherTotal: number;
  totalAmount: number;
  installments?: ParsedNfeInstallment[];
  paymentMethodHint?: string;
  items: ParsedNfeItem[];
  rawXml: string;
}

export type PurchaseImportItemAction = 'link_existing' | 'create_new' | 'ignore';

export interface NfeItemCatalogSuggestion {
  itemNumber: number;
  suggestedAction: PurchaseImportItemAction;
  matchedProductId?: string;
  matchedProductSku?: string;
  suggestedConversionFactor?: number;
  memorizedLink?: boolean;
  matchReason?: string;
  candidateProductIds: string[];
}

export interface PurchaseInvoiceItemRecord {
  itemNumber: number;
  supplierCode: string;
  name: string;
  ncm?: string;
  cest?: string;
  fiscalOrigin?: string;
  cfop?: string;
  entryCfop?: string;
  unit: string;
  xmlQuantity: number;
  conversionFactor: number;
  stockAdded: number;
  unitPrice: number;
  effectiveUnitCost: number;
  action: PurchaseImportItemAction;
  productId?: string;
  productSku?: string;
}

export interface PurchaseInvoiceRecord {
  id: string;
  accessKey: string;
  invoiceNumber: string;
  series: string;
  issueDate: string;
  issueMonth: string;
  operationNature?: string;
  entryOperationNatureId?: string;
  entryOperationNatureDescription?: string;
  entryCfop?: string;
  supplierId?: string;
  supplierName: string;
  supplierCnpj?: string;
  productsTotal: number;
  freightTotal: number;
  taxesAndOtherTotal: number;
  discountTotal: number;
  totalAmount: number;
  installments?: ParsedNfeInstallment[];
  paymentMethodHint?: string;
  itemsCount: number;
  linkedItemsCount: number;
  createdItemsCount: number;
  ignoredItemsCount: number;
  totalStockAdded: number;
  items: PurchaseInvoiceItemRecord[];
  rawXml?: string;
  importedByUid: string;
  importedByEmail?: string;
  importedAt: string;
}

export interface PurchaseImportReviewLine {
  item: ParsedNfeItem;
  action: PurchaseImportItemAction;
  matchedProductId: string;
  matchReason?: string;
  memorizedLink?: boolean;
  candidateProductIds: string[];
  conversionFactor: number;
  updateCostAndNcm: boolean;
  suggestedSalePrice: number;
  updateSalePrice: boolean;
  salePriceManuallyEdited?: boolean;
  newProductName: string;
  newProductOem: string;
  newProductBrand: string;
  newProductCategory: string;
  newProductSystem: string;
  newProductVehicleModel: string;
  newProductVehicleYear: string;
}

// ============================================================================
// FORMATAÇÃO DE NCM & CHAVE DE ACESSO
// ============================================================================

export function normalizeNcmDigits(raw: string | undefined): string {
  return onlyDigits(raw || '').slice(0, 8);
}

export function formatNcmCode(raw: string | undefined): string {
  const digits = normalizeNcmDigits(raw);
  if (digits.length <= 4) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 4)}.${digits.slice(4)}`;
  return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`;
}

export function isValidNcmCode(raw: string | undefined): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return true; // Opcional no cadastro
  return normalizeNcmDigits(trimmed).length === 8;
}

export function formatNfeAccessKey(raw: string): string {
  const digits = onlyDigits(raw).slice(0, 44);
  if (!digits) return '';
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function buildPurchaseInvoiceDocId(accessKey: string): string {
  const digits = onlyDigits(accessKey).slice(0, 44);
  return `NFE-${digits || Date.now()}`;
}

// ============================================================================
// DECODIFICAÇÃO E EXTRAÇÃO XML (COMPATÍVEL COM BROWSER E NODE.JS)
// ============================================================================

export function decodeXmlBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const headSlice = bytes.subarray(0, Math.min(bytes.length, 256));
  let headLatin = '';
  for (let i = 0; i < headSlice.length; i++) {
    headLatin += String.fromCharCode(headSlice[i]);
  }
  const encodingMatch = headLatin.match(/encoding\s*=\s*["']([^"']+)["']/i);
  const declared = (encodingMatch?.[1] || 'utf-8').trim().toLowerCase();

  const encodingToUse =
    declared.includes('8859') ||
    declared.includes('latin') ||
    declared.includes('1252')
      ? 'iso-8859-1'
      : 'utf-8';

  const decoded = new TextDecoder(encodingToUse).decode(bytes);
  return decoded.replace(/^\uFEFF/, '');
}

function decodeXmlEntities(text: string): string {
  if (!text) return '';
  const withoutCdata = text.replace(
    /<!\[CDATA\[([\s\S]*?)\]\]>/g,
    (_m, inner: string) => inner
  );
  return withoutCdata
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function extractFirstBlock(
  xml: string,
  tagName: string
): { attrs: string; inner: string } | null {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s([^>]*))?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tagName}>`,
    'i'
  );
  const match = xml.match(regex);
  if (!match) return null;
  return {
    attrs: match[1] || '',
    inner: match[2] || '',
  };
}

function extractAllBlocks(
  xml: string,
  tagName: string
): Array<{ attrs: string; inner: string }> {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s([^>]*))?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tagName}>`,
    'gi'
  );
  const results: Array<{ attrs: string; inner: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    results.push({
      attrs: match[1] || '',
      inner: match[2] || '',
    });
  }
  return results;
}

function extractTagText(xml: string, tagName: string): string {
  const block = extractFirstBlock(xml, tagName);
  if (!block) return '';
  return decodeXmlEntities(block.inner).replace(/\s+/g, ' ').trim();
}

function extractTagNumber(xml: string, tagName: string): number {
  const raw = extractTagText(xml, tagName).replace(',', '.');
  if (!raw) return 0;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

function extractAttrValue(attrs: string, attrName: string): string {
  const regex = new RegExp(`${attrName}\\s*=\\s*["']([^"']+)["']`, 'i');
  const match = attrs.match(regex);
  return match ? decodeXmlEntities(match[1]).trim() : '';
}

function roundMoney(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 100) / 100;
}

function parseIssueDateToYyyyMmDd(rawDate: string): {
  issueDate: string;
  issueMonth: string;
} {
  const trimmed = String(rawDate || '').trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return {
      issueDate: `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`,
      issueMonth: `${isoMatch[1]}-${isoMatch[2]}`,
    };
  }
  const now = new Date();
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return {
    issueDate: `${yyyy}-${mm}-${dd}`,
    issueMonth: `${yyyy}-${mm}`,
  };
}

function formatBrazilianPhone(raw: string): string {
  const digits = onlyDigits(raw);
  if (!digits) return '';
  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return digits.slice(0, 20);
}

export function computeEffectiveUnitCost(
  landedTotal: number,
  xmlQuantity: number,
  conversionFactor = 1
): number {
  const safeQty = Math.max(0.0001, Number(xmlQuantity) || 1);
  const safeFactor = Math.max(0.0001, Number(conversionFactor) || 1);
  const totalUnits = safeQty * safeFactor;
  if (!Number.isFinite(landedTotal) || landedTotal <= 0 || totalUnits <= 0) {
    return 0;
  }
  return roundMoney(landedTotal / totalUnits);
}

export function computeStockUnitsAdded(
  xmlQuantity: number,
  conversionFactor = 1
): number {
  const safeQty = Math.max(0, Number(xmlQuantity) || 0);
  const safeFactor = Math.max(0.0001, Number(conversionFactor) || 1);
  const rawUnits = safeQty * safeFactor;
  if (!Number.isFinite(rawUnits) || rawUnits <= 0) return 0;
  return Math.max(0.001, roundQuantity(rawUnits, 4));
}

export function computeSuggestedSalePriceFromCost(
  effectiveUnitCost: number,
  markupPercent: number
): number {
  const safeCost = Number(effectiveUnitCost);
  const safeMarkup = Number(markupPercent);
  if (!Number.isFinite(safeCost) || safeCost <= 0) return 0;
  if (!Number.isFinite(safeMarkup) || safeMarkup < 0) return roundMoney(safeCost);
  return roundMoney(safeCost * (1 + safeMarkup / 100));
}

function mapSefazPaymentCodeToLabel(tPag: string): string | undefined {
  const code = onlyDigits(tPag).padStart(2, '0');
  switch (code) {
    case '01':
      return 'Dinheiro';
    case '02':
      return 'Cheque';
    case '03':
      return 'Cartão de Crédito';
    case '04':
      return 'Cartão de Débito';
    case '14':
      return 'Duplicata Mercantil';
    case '15':
      return 'Boleto Bancário';
    case '16':
      return 'Depósito Bancário';
    case '17':
    case '20':
      return 'PIX';
    case '18':
      return 'Transferência Bancária';
    default:
      return undefined;
  }
}

function isIsoYyyyMmDd(val: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(val || '').trim());
}

// ============================================================================
// PARSER PRINCIPAL DE NF-e XML (SEFAZ)
// ============================================================================

export function parseNfeXml(xmlText: string): ParsedNfeInvoice {
  const cleanXml = String(xmlText || '').replace(/^\uFEFF/, '').trim();
  if (!cleanXml || !cleanXml.includes('<')) {
    throw new Error('O conteúdo informado não é um arquivo XML válido.');
  }

  const infNfeBlock = extractFirstBlock(cleanXml, 'infNFe');
  if (!infNfeBlock) {
    throw new Error(
      'Arquivo XML não reconhecido como NF-e da SEFAZ (tag <infNFe> não encontrada).'
    );
  }

  const infProtBlock = extractFirstBlock(cleanXml, 'infProt');
  const chNfeFromProt = infProtBlock
    ? onlyDigits(extractTagText(infProtBlock.inner, 'chNFe'))
    : '';
  const chNfeFromId = onlyDigits(extractAttrValue(infNfeBlock.attrs, 'Id'));
  const accessKey =
    chNfeFromProt.length === 44
      ? chNfeFromProt
      : chNfeFromId.length === 44
        ? chNfeFromId
        : '';

  if (accessKey.length !== 44) {
    throw new Error(
      'Não foi possível localizar a Chave de Acesso de 44 dígitos nesta NF-e. Verifique se o XML é a NF-e autorizada.'
    );
  }

  const ideBlock = extractFirstBlock(infNfeBlock.inner, 'ide');
  if (!ideBlock) {
    throw new Error('Cabeçalho da nota (<ide>) não encontrado no XML.');
  }

  const invoiceNumber =
    extractTagText(ideBlock.inner, 'nNF') || accessKey.slice(25, 34).replace(/^0+/, '') || '0';
  const series = extractTagText(ideBlock.inner, 'serie') || '1';
  const model = extractTagText(ideBlock.inner, 'mod') || '55';
  const operationNature = extractTagText(ideBlock.inner, 'natOp') || 'Compra de mercadoria';
  const rawIssueDate =
    extractTagText(ideBlock.inner, 'dhEmi') ||
    extractTagText(ideBlock.inner, 'dEmi');
  const { issueDate, issueMonth } = parseIssueDateToYyyyMmDd(rawIssueDate);
  const protocolNumber = infProtBlock
    ? extractTagText(infProtBlock.inner, 'nProt') || undefined
    : undefined;

  // Emitente (Fornecedor)
  const emitBlock = extractFirstBlock(infNfeBlock.inner, 'emit');
  if (!emitBlock) {
    throw new Error('Dados do fornecedor emitente (<emit>) não encontrados no XML.');
  }
  const enderEmitBlock = extractFirstBlock(emitBlock.inner, 'enderEmit');
  const rawCnpjOrCpf =
    extractTagText(emitBlock.inner, 'CNPJ') ||
    extractTagText(emitBlock.inner, 'CPF');
  const cnpjDigits = onlyDigits(rawCnpjOrCpf);
  const cnpjFormatted = cnpjDigits ? formatCpfCnpjInput(cnpjDigits) : '';
  const supplierName =
    extractTagText(emitBlock.inner, 'xNome') || 'Fornecedor da NF-e';
  const supplierTradeName = extractTagText(emitBlock.inner, 'xFant') || undefined;
  const supplierIe = extractTagText(emitBlock.inner, 'IE') || undefined;

  let supplierAddress: string | undefined;
  let supplierNeighborhood: string | undefined;
  let supplierCityState: string | undefined;
  let supplierZip: string | undefined;
  let supplierPhone: string | undefined;

  if (enderEmitBlock) {
    const xLgr = extractTagText(enderEmitBlock.inner, 'xLgr');
    const nro = extractTagText(enderEmitBlock.inner, 'nro');
    const xCpl = extractTagText(enderEmitBlock.inner, 'xCpl');
    if (xLgr) {
      supplierAddress = [
        xLgr,
        nro ? `, ${nro}` : '',
        xCpl ? ` - ${xCpl}` : '',
      ]
        .join('')
        .trim()
        .slice(0, 200);
    }
    const bairro = extractTagText(enderEmitBlock.inner, 'xBairro');
    if (bairro) supplierNeighborhood = bairro.slice(0, 120);

    const mun = extractTagText(enderEmitBlock.inner, 'xMun');
    const uf = extractTagText(enderEmitBlock.inner, 'UF').toUpperCase();
    if (mun && uf) {
      supplierCityState = `${mun} - ${uf}`.slice(0, 120);
    } else if (mun || uf) {
      supplierCityState = (mun || uf).slice(0, 120);
    }

    const cep = extractTagText(enderEmitBlock.inner, 'CEP');
    if (onlyDigits(cep).length === 8) {
      supplierZip = formatCepInput(cep);
    }
    const fone = extractTagText(enderEmitBlock.inner, 'fone');
    if (fone) {
      supplierPhone = formatBrazilianPhone(fone);
    }
  }

  const supplier: ParsedNfeSupplier = {
    cnpj: cnpjFormatted,
    cnpjDigits,
    name: supplierName.slice(0, 160),
    ...(supplierTradeName ? { tradeName: supplierTradeName.slice(0, 160) } : {}),
    ...(supplierIe ? { stateRegistration: supplierIe.slice(0, 40) } : {}),
    ...(supplierPhone ? { phone: supplierPhone } : {}),
    ...(supplierZip ? { zipCode: supplierZip } : {}),
    ...(supplierAddress ? { address: supplierAddress } : {}),
    ...(supplierNeighborhood ? { neighborhood: supplierNeighborhood } : {}),
    ...(supplierCityState ? { cityState: supplierCityState } : {}),
  };

  // Totais da NF-e (<total><ICMSTot>)
  const icmsTotBlock = extractFirstBlock(infNfeBlock.inner, 'ICMSTot');
  const headerProductsTotal = icmsTotBlock
    ? extractTagNumber(icmsTotBlock.inner, 'vProd')
    : 0;
  const headerFreightTotal = icmsTotBlock
    ? extractTagNumber(icmsTotBlock.inner, 'vFrete')
    : 0;
  const headerInsuranceTotal = icmsTotBlock
    ? extractTagNumber(icmsTotBlock.inner, 'vSeg')
    : 0;
  const headerOtherExpensesTotal = icmsTotBlock
    ? extractTagNumber(icmsTotBlock.inner, 'vOutro')
    : 0;
  const headerDiscountTotal = icmsTotBlock
    ? extractTagNumber(icmsTotBlock.inner, 'vDesc')
    : 0;
  const headerIpiTotal = icmsTotBlock
    ? extractTagNumber(icmsTotBlock.inner, 'vIPI')
    : 0;
  const headerIcmsStTotal = icmsTotBlock
    ? extractTagNumber(icmsTotBlock.inner, 'vST') +
      extractTagNumber(icmsTotBlock.inner, 'vFCPST')
    : 0;
  const headerInvoiceTotal = icmsTotBlock
    ? extractTagNumber(icmsTotBlock.inner, 'vNF')
    : 0;

  // Itens (<det nItem="1">...</det>)
  const detBlocks = extractAllBlocks(infNfeBlock.inner, 'det');
  if (detBlocks.length === 0) {
    throw new Error('Nenhum item de produto (<det>) foi encontrado nesta NF-e.');
  }

  const rawItems = detBlocks.slice(0, MAX_PURCHASE_INVOICE_ITEMS).map((det, idx) => {
    const itemNumAttr = Number.parseInt(
      extractAttrValue(det.attrs, 'nItem'),
      10
    );
    const itemNumber =
      Number.isFinite(itemNumAttr) && itemNumAttr > 0 ? itemNumAttr : idx + 1;

    const prodBlock = extractFirstBlock(det.inner, 'prod');
    const impostoBlock = extractFirstBlock(det.inner, 'imposto');
    const prodXml = prodBlock ? prodBlock.inner : det.inner;
    const impostoXml = impostoBlock ? impostoBlock.inner : '';

    const supplierCode = (extractTagText(prodXml, 'cProd') || `ITEM-${itemNumber}`).slice(
      0,
      64
    );
    const rawEan = extractTagText(prodXml, 'cEAN');
    const ean =
      rawEan && rawEan.toUpperCase() !== 'SEM GTIN' && onlyDigits(rawEan).length >= 8
        ? onlyDigits(rawEan).slice(0, 20)
        : '';
    const name = (extractTagText(prodXml, 'xProd') || `Item ${itemNumber}`).slice(
      0,
      200
    );
    const ncm = normalizeNcmDigits(extractTagText(prodXml, 'NCM'));
    const cest = normalizeCestDigits(extractTagText(prodXml, 'CEST'));
    const cfop = onlyDigits(extractTagText(prodXml, 'CFOP')).slice(0, 4);
    const entryCfop = convertSupplierCfopToEntryCfop(cfop);
    const unit = (extractTagText(prodXml, 'uCom') || 'UN').toUpperCase().slice(0, 12);

    const quantity = Math.max(0.0001, extractTagNumber(prodXml, 'qCom') || 1);
    const rawGrossTotal = extractTagNumber(prodXml, 'vProd');
    const rawUnitPrice = extractTagNumber(prodXml, 'vUnCom');
    const grossTotal =
      rawGrossTotal > 0 ? rawGrossTotal : roundMoney(rawUnitPrice * quantity);
    const unitPrice =
      rawUnitPrice > 0 ? rawUnitPrice : roundMoney(grossTotal / quantity);

    const itemFreight = extractTagNumber(prodXml, 'vFrete');
    const itemInsurance = extractTagNumber(prodXml, 'vSeg');
    const itemOther = extractTagNumber(prodXml, 'vOutro');
    const itemDiscount = extractTagNumber(prodXml, 'vDesc');

    const ipiBlock = extractFirstBlock(impostoXml, 'IPI');
    const itemIpi = ipiBlock ? extractTagNumber(ipiBlock.inner, 'vIPI') : 0;

    const icmsBlock = extractFirstBlock(impostoXml, 'ICMS');
    const rawOrig = icmsBlock ? extractTagText(icmsBlock.inner, 'orig').trim() : '';
    const fiscalOrigin = /^[0-8]$/.test(rawOrig) ? rawOrig : '0';
    const itemSt = icmsBlock
      ? extractTagNumber(icmsBlock.inner, 'vICMSST') +
        extractTagNumber(icmsBlock.inner, 'vFCPST')
      : 0;

    return {
      itemNumber,
      supplierCode,
      ean,
      name,
      ncm,
      cest,
      fiscalOrigin,
      cfop,
      entryCfop,
      unit,
      quantity,
      unitPrice,
      grossTotal,
      itemFreight,
      itemInsurance,
      itemOther,
      itemDiscount,
      itemIpi,
      itemSt,
    };
  });

  const sumItemsGross = rawItems.reduce((acc, it) => acc + it.grossTotal, 0);
  const sumItemFreight = rawItems.reduce((acc, it) => acc + it.itemFreight, 0);
  const sumItemInsurance = rawItems.reduce((acc, it) => acc + it.itemInsurance, 0);
  const sumItemOther = rawItems.reduce((acc, it) => acc + it.itemOther, 0);
  const sumItemDiscount = rawItems.reduce((acc, it) => acc + it.itemDiscount, 0);
  const sumItemIpi = rawItems.reduce((acc, it) => acc + it.itemIpi, 0);
  const sumItemSt = rawItems.reduce((acc, it) => acc + it.itemSt, 0);

  const prorationDenominator = sumItemsGross > 0 ? sumItemsGross : rawItems.length;

  const items: ParsedNfeItem[] = rawItems.map((raw) => {
    const share =
      sumItemsGross > 0 ? raw.grossTotal / prorationDenominator : 1 / prorationDenominator;

    const freightShare =
      sumItemFreight > 0 ? raw.itemFreight : roundMoney(headerFreightTotal * share);
    const insuranceShare =
      sumItemInsurance > 0 ? raw.itemInsurance : roundMoney(headerInsuranceTotal * share);
    const otherExpensesShare =
      sumItemOther > 0 ? raw.itemOther : roundMoney(headerOtherExpensesTotal * share);
    const discountShare =
      sumItemDiscount > 0 ? raw.itemDiscount : roundMoney(headerDiscountTotal * share);
    const ipiValue = sumItemIpi > 0 ? raw.itemIpi : roundMoney(headerIpiTotal * share);
    const icmsStValue =
      sumItemSt > 0 ? raw.itemSt : roundMoney(headerIcmsStTotal * share);

    const landedTotal = Math.max(
      0,
      roundMoney(
        raw.grossTotal +
          freightShare +
          insuranceShare +
          otherExpensesShare +
          ipiValue +
          icmsStValue -
          discountShare
      )
    );

    const effectiveUnitCost = computeEffectiveUnitCost(landedTotal, raw.quantity, 1);

    return {
      itemNumber: raw.itemNumber,
      supplierCode: raw.supplierCode,
      ean: raw.ean,
      name: raw.name,
      ncm: raw.ncm,
      cest: raw.cest,
      fiscalOrigin: raw.fiscalOrigin,
      cfop: raw.cfop,
      entryCfop: raw.entryCfop,
      unit: raw.unit,
      quantity: raw.quantity,
      unitPrice: roundMoney(raw.unitPrice),
      grossTotal: roundMoney(raw.grossTotal),
      freightShare: roundMoney(freightShare),
      insuranceShare: roundMoney(insuranceShare),
      otherExpensesShare: roundMoney(otherExpensesShare),
      discountShare: roundMoney(discountShare),
      ipiValue: roundMoney(ipiValue),
      icmsStValue: roundMoney(icmsStValue),
      landedTotal,
      effectiveUnitCost,
    };
  });

  const productsTotal = roundMoney(
    headerProductsTotal > 0 ? headerProductsTotal : sumItemsGross
  );
  const freightTotal = roundMoney(
    headerFreightTotal > 0 ? headerFreightTotal : sumItemFreight
  );
  const insuranceTotal = roundMoney(
    headerInsuranceTotal > 0 ? headerInsuranceTotal : sumItemInsurance
  );
  const otherExpensesTotal = roundMoney(
    headerOtherExpensesTotal > 0 ? headerOtherExpensesTotal : sumItemOther
  );
  const discountTotal = roundMoney(
    headerDiscountTotal > 0 ? headerDiscountTotal : sumItemDiscount
  );
  const ipiTotal = roundMoney(headerIpiTotal > 0 ? headerIpiTotal : sumItemIpi);
  const icmsStTotal = roundMoney(
    headerIcmsStTotal > 0 ? headerIcmsStTotal : sumItemSt
  );
  const taxesAndOtherTotal = roundMoney(
    insuranceTotal + otherExpensesTotal + ipiTotal + icmsStTotal
  );
  const computedTotal = Math.max(
    0,
    roundMoney(
      productsTotal + freightTotal + taxesAndOtherTotal - discountTotal
    )
  );
  const totalAmount = roundMoney(
    headerInvoiceTotal > 0 ? headerInvoiceTotal : computedTotal
  );

  // Cobrança / Duplicatas (<cobr><dup>)
  const cobrBlock = extractFirstBlock(infNfeBlock.inner, 'cobr');
  const dupBlocks = cobrBlock ? extractAllBlocks(cobrBlock.inner, 'dup') : [];
  const parsedInstallments: ParsedNfeInstallment[] = [];
  for (let i = 0; i < Math.min(dupBlocks.length, MAX_PURCHASE_INVOICE_INSTALLMENTS); i++) {
    const dup = dupBlocks[i];
    const dupNum = (extractTagText(dup.inner, 'nDup') || String(i + 1).padStart(3, '0')).slice(0, 32);
    const rawDue = extractTagText(dup.inner, 'dVenc').slice(0, 10);
    const dupVal = roundMoney(extractTagNumber(dup.inner, 'vDup'));
    if (isIsoYyyyMmDd(rawDue) && dupVal > 0) {
      parsedInstallments.push({
        number: dupNum,
        dueDate: rawDue,
        amount: dupVal,
      });
    }
  }
  parsedInstallments.sort((a, b) => {
    const cmp = a.dueDate.localeCompare(b.dueDate);
    return cmp !== 0 ? cmp : a.number.localeCompare(b.number);
  });

  // Forma de pagamento (<pag><detPag><tPag>)
  const pagBlock = extractFirstBlock(infNfeBlock.inner, 'pag');
  const detPagBlock = pagBlock ? extractFirstBlock(pagBlock.inner, 'detPag') : null;
  const rawTPag = detPagBlock
    ? extractTagText(detPagBlock.inner, 'tPag')
    : pagBlock
      ? extractTagText(pagBlock.inner, 'tPag')
      : '';
  const paymentMethodHint =
    mapSefazPaymentCodeToLabel(rawTPag) ||
    (parsedInstallments.length > 0 ? 'Boleto Bancário' : undefined);

  return {
    accessKey,
    invoiceNumber: invoiceNumber.slice(0, 32),
    series: series.slice(0, 16),
    model: model.slice(0, 8),
    issueDate,
    issueMonth,
    operationNature: operationNature.slice(0, 120),
    ...(protocolNumber ? { protocolNumber: protocolNumber.slice(0, 40) } : {}),
    supplier,
    productsTotal,
    freightTotal,
    insuranceTotal,
    otherExpensesTotal,
    discountTotal,
    ipiTotal,
    icmsStTotal,
    taxesAndOtherTotal,
    totalAmount,
    ...(parsedInstallments.length > 0 ? { installments: parsedInstallments } : {}),
    ...(paymentMethodHint ? { paymentMethodHint } : {}),
    items,
    rawXml: cleanXml,
  };
}

// ============================================================================
// VÍNCULO INTELIGENTE COM FORNECEDORES E CATÁLOGO DE PEÇAS
// ============================================================================

function normalizeCodeToken(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function matchNfeSupplier(
  parsedSupplier: ParsedNfeSupplier,
  suppliers: ReadonlyArray<SupplierItem>
): SupplierItem | undefined {
  if (parsedSupplier.cnpjDigits.length >= 11) {
    const byDoc = suppliers.find(
      (s) => onlyDigits(s.document || '') === parsedSupplier.cnpjDigits
    );
    if (byDoc) return byDoc;
  }

  const targetName = parsedSupplier.name.trim().toLowerCase();
  const targetTrade = (parsedSupplier.tradeName || '').trim().toLowerCase();
  return suppliers.find((s) => {
    const sName = s.name.trim().toLowerCase();
    const sTrade = (s.tradeName || '').trim().toLowerCase();
    return (
      (targetName.length >= 3 && (sName === targetName || sTrade === targetName)) ||
      (targetTrade.length >= 3 && (sName === targetTrade || sTrade === targetTrade))
    );
  });
}

export function buildSupplierProductLinkId(
  supplierCnpjOrId: string,
  supplierCode: string
): string {
  const supToken =
    onlyDigits(supplierCnpjOrId).slice(0, 18) ||
    normalizeCodeToken(supplierCnpjOrId).slice(0, 24) ||
    'GENERIC';
  const codeToken = normalizeCodeToken(supplierCode).slice(0, 48) || 'ITEM';
  return `SPL-${supToken}-${codeToken}`.slice(0, 128);
}

/**
 * Deriva vínculos de memória de fornecedor a partir do histórico de NF-es já importadas,
 * para que o sistema já reconheça automaticamente peças e fatores de conversão sem cold-start.
 */
export function buildSupplierLinksFromHistory(
  purchaseInvoices: ReadonlyArray<PurchaseInvoiceRecord>,
  explicitLinks: ReadonlyArray<SupplierProductLink> = []
): SupplierProductLink[] {
  const byId = new Map<string, SupplierProductLink>();

  // 1. Histórico (mais recente primeiro)
  const sortedInvoices = [...purchaseInvoices].sort((a, b) =>
    String(b.importedAt || b.issueDate || '').localeCompare(
      String(a.importedAt || a.issueDate || '')
    )
  );
  for (const inv of sortedInvoices) {
    const cnpjDigits = onlyDigits(inv.supplierCnpj || '');
    if (!cnpjDigits && !inv.supplierId) continue;
    const supKey = cnpjDigits || inv.supplierId || '';
    for (const it of inv.items || []) {
      if (it.action === 'ignore' || !it.productId) continue;
      const codeNorm = normalizeCodeToken(it.supplierCode);
      if (codeNorm.length < 2) continue;
      const id = buildSupplierProductLinkId(supKey, it.supplierCode);
      if (byId.has(id)) continue;
      byId.set(id, {
        id,
        supplierCnpjDigits: cnpjDigits || supKey,
        supplierName: inv.supplierName || 'Fornecedor',
        supplierCode: it.supplierCode,
        supplierCodeNorm: codeNorm,
        supplierUnit: it.unit || undefined,
        productId: it.productId,
        productSku: it.productSku || it.productId,
        conversionFactor: Math.max(0.0001, Number(it.conversionFactor) || 1),
        lastUnitCost: it.effectiveUnitCost > 0 ? it.effectiveUnitCost : undefined,
        updatedAt: inv.importedAt || inv.issueDate || new Date().toISOString(),
      });
    }
  }

  // 2. Links explícitos salvos em supplier_product_links têm precedência
  for (const link of explicitLinks) {
    if (!link.productId || !link.supplierCodeNorm) continue;
    const existing = byId.get(link.id);
    if (
      !existing ||
      String(link.updatedAt || '').localeCompare(String(existing.updatedAt || '')) >= 0
    ) {
      byId.set(link.id, link);
    }
  }

  return Array.from(byId.values());
}

export function normalizeFirestoreSupplierProductLink(
  docId: string,
  raw: Record<string, unknown>
): SupplierProductLink | null {
  const productId = String(raw.productId || '').trim().slice(0, 128);
  const supplierCode = String(raw.supplierCode || '').trim().slice(0, 64);
  if (!productId || !supplierCode) return null;
  const supplierCnpjDigits = onlyDigits(String(raw.supplierCnpjDigits || '')).slice(
    0,
    24
  );
  const supplierCodeNorm =
    normalizeCodeToken(String(raw.supplierCodeNorm || supplierCode)).slice(0, 64);
  if (!supplierCodeNorm) return null;
  const conversionFactor = Math.max(
    0.0001,
    Math.min(100000, roundQuantity(Number(raw.conversionFactor) || 1, 4))
  );
  const lastUnitCost = Number(raw.lastUnitCost);
  const lastSalePrice = Number(raw.lastSalePrice);
  return {
    id: String(raw.id || docId).trim().slice(0, 128),
    supplierCnpjDigits: supplierCnpjDigits || 'GENERIC',
    supplierName:
      String(raw.supplierName || 'Fornecedor').trim().slice(0, 160) || 'Fornecedor',
    supplierCode,
    supplierCodeNorm,
    ...(typeof raw.supplierUnit === 'string' && raw.supplierUnit.trim()
      ? { supplierUnit: raw.supplierUnit.trim().toUpperCase().slice(0, 12) }
      : {}),
    productId,
    productSku:
      String(raw.productSku || productId).trim().slice(0, 64) || productId,
    conversionFactor,
    ...(Number.isFinite(lastUnitCost) && lastUnitCost > 0
      ? { lastUnitCost: roundMoney(lastUnitCost) }
      : {}),
    ...(Number.isFinite(lastSalePrice) && lastSalePrice > 0
      ? { lastSalePrice: roundMoney(lastSalePrice) }
      : {}),
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
        ? raw.updatedAt.trim().slice(0, 80)
        : new Date().toISOString(),
  };
}

export function toFirestoreSupplierProductLinkPayload(
  link: SupplierProductLink
): Record<string, unknown> {
  const safeCnpj =
    onlyDigits(link.supplierCnpjDigits || '').slice(0, 24) || 'GENERIC';
  const safeCode = String(link.supplierCode || '').trim().slice(0, 64) || 'ITEM';
  const safeCodeNorm = normalizeCodeToken(link.supplierCodeNorm || safeCode).slice(
    0,
    64
  );
  const safeId = (
    link.id?.trim() || buildSupplierProductLinkId(safeCnpj, safeCode)
  )
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 128);
  const safeFactor = Math.max(
    0.0001,
    Math.min(100000, roundQuantity(Number(link.conversionFactor) || 1, 4))
  );

  const payload: Record<string, unknown> = {
    id: safeId,
    supplierCnpjDigits: safeCnpj,
    supplierName:
      String(link.supplierName || 'Fornecedor').trim().slice(0, 160) || 'Fornecedor',
    supplierCode: safeCode,
    supplierCodeNorm: safeCodeNorm || 'ITEM',
    productId: String(link.productId || '').trim().slice(0, 128),
    productSku: String(link.productSku || link.productId || '').trim().slice(0, 64),
    conversionFactor: safeFactor,
    updatedAt: String(link.updatedAt || new Date().toISOString())
      .trim()
      .slice(0, 80),
  };
  if (link.supplierUnit?.trim()) {
    payload.supplierUnit = link.supplierUnit.trim().toUpperCase().slice(0, 12);
  }
  if (
    typeof link.lastUnitCost === 'number' &&
    Number.isFinite(link.lastUnitCost) &&
    link.lastUnitCost > 0
  ) {
    payload.lastUnitCost = roundMoney(link.lastUnitCost);
  }
  if (
    typeof link.lastSalePrice === 'number' &&
    Number.isFinite(link.lastSalePrice) &&
    link.lastSalePrice > 0
  ) {
    payload.lastSalePrice = roundMoney(link.lastSalePrice);
  }
  return payload;
}

export function matchNfeItemsToCatalog(
  parsedItems: ReadonlyArray<ParsedNfeItem>,
  products: ReadonlyArray<Product>,
  options?: {
    supplierCnpjDigits?: string;
    supplierLinks?: ReadonlyArray<SupplierProductLink>;
  }
): NfeItemCatalogSuggestion[] {
  const productsById = new Map(products.map((p) => [p.id, p]));
  const supplierCnpj = onlyDigits(options?.supplierCnpjDigits || '');
  const linksByCode = new Map<string, SupplierProductLink>();
  if (options?.supplierLinks?.length && supplierCnpj) {
    for (const link of options.supplierLinks) {
      if (onlyDigits(link.supplierCnpjDigits) === supplierCnpj) {
        linksByCode.set(normalizeCodeToken(link.supplierCodeNorm || link.supplierCode), link);
      }
    }
  }

  return parsedItems.map((item) => {
    const codeNorm = normalizeCodeToken(item.supplierCode);
    const eanNorm = normalizeCodeToken(item.ean);

    // 0. Memória salva do fornecedor (CNPJ + código do fornecedor -> peça + fator)
    if (codeNorm.length >= 2 && linksByCode.size > 0) {
      const mem = linksByCode.get(codeNorm);
      const memProduct = mem ? productsById.get(mem.productId) : undefined;
      if (mem && memProduct) {
        const factorLabel =
          mem.conversionFactor !== 1
            ? ` · fator ${String(mem.conversionFactor).replace('.', ',')}×`
            : '';
        return {
          itemNumber: item.itemNumber,
          suggestedAction: 'link_existing',
          matchedProductId: memProduct.id,
          matchedProductSku: memProduct.sku,
          suggestedConversionFactor: mem.conversionFactor,
          memorizedLink: true,
          matchReason: `Memória do fornecedor${factorLabel}`,
          candidateProductIds: [memProduct.id],
        };
      }
    }

    // 1. Correspondência exata por código OEM / SKU / EAN
    if (codeNorm.length >= 3 || eanNorm.length >= 8) {
      const exactMatch = products.find((p) => {
        const pOem = normalizeCodeToken(p.oem);
        const pSku = normalizeCodeToken(p.sku);
        const pId = normalizeCodeToken(p.id);
        return (
          (codeNorm.length >= 3 &&
            (pOem === codeNorm || pSku === codeNorm || pId === codeNorm)) ||
          (eanNorm.length >= 8 && (pOem === eanNorm || pSku === eanNorm))
        );
      });

      if (exactMatch) {
        return {
          itemNumber: item.itemNumber,
          suggestedAction: 'link_existing',
          matchedProductId: exactMatch.id,
          matchedProductSku: exactMatch.sku,
          matchReason: 'Código/OEM exato',
          candidateProductIds: [exactMatch.id],
        };
      }
    }

    // 2. Correspondência inteligente por nome/descrição
    const smartByName = smartSearchProducts([...products], item.name).slice(0, 5);
    const candidateProductIds = smartByName.map((m) => m.product.id);
    const topMatch = smartByName[0];

    if (topMatch && topMatch.score >= 160) {
      return {
        itemNumber: item.itemNumber,
        suggestedAction: 'link_existing',
        matchedProductId: topMatch.product.id,
        matchedProductSku: topMatch.product.sku,
        matchReason: 'Descrição compatível no catálogo',
        candidateProductIds,
      };
    }

    return {
      itemNumber: item.itemNumber,
      suggestedAction: 'create_new',
      candidateProductIds,
    };
  });
}

export function buildInitialReviewLines(
  invoice: ParsedNfeInvoice,
  products: ReadonlyArray<Product>,
  options?: {
    supplierLinks?: ReadonlyArray<SupplierProductLink>;
    defaultMarkupPercent?: number;
  }
): PurchaseImportReviewLine[] {
  const suggestions = matchNfeItemsToCatalog(invoice.items, products, {
    supplierCnpjDigits: invoice.supplier.cnpjDigits,
    supplierLinks: options?.supplierLinks,
  });
  const suggestionMap = new Map(suggestions.map((s) => [s.itemNumber, s]));
  const productsById = new Map(products.map((p) => [p.id, p]));
  const defaultMarkup =
    typeof options?.defaultMarkupPercent === 'number' &&
    Number.isFinite(options.defaultMarkupPercent) &&
    options.defaultMarkupPercent > 0
      ? options.defaultMarkupPercent
      : 0;

  return invoice.items.map((item) => {
    const suggestion = suggestionMap.get(item.itemNumber);
    const defaultCategory = VEHICLE_CATEGORIES[0];
    const defaultSystem = inferAutomotiveSystemFromName(item.name);
    const factor = suggestion?.suggestedConversionFactor ?? 1;
    const effUnitCost = computeEffectiveUnitCost(
      item.landedTotal,
      item.quantity,
      factor
    );
    const action = suggestion?.suggestedAction || 'create_new';
    const linkedProduct = suggestion?.matchedProductId
      ? productsById.get(suggestion.matchedProductId)
      : undefined;
    const existingSalePrice =
      linkedProduct &&
      typeof linkedProduct.referencePrice === 'number' &&
      linkedProduct.referencePrice > 0
        ? linkedProduct.referencePrice
        : 0;

    let suggestedSalePrice = 0;
    let updateSalePrice = false;
    if (action === 'create_new') {
      suggestedSalePrice =
        defaultMarkup > 0
          ? computeSuggestedSalePriceFromCost(effUnitCost, defaultMarkup)
          : 0;
      updateSalePrice = suggestedSalePrice > 0;
    } else if (action === 'link_existing') {
      if (existingSalePrice > 0) {
        suggestedSalePrice = existingSalePrice;
        updateSalePrice = false;
      } else if (defaultMarkup > 0) {
        suggestedSalePrice = computeSuggestedSalePriceFromCost(
          effUnitCost,
          defaultMarkup
        );
        updateSalePrice = suggestedSalePrice > 0;
      }
    }

    return {
      item,
      action,
      matchedProductId: suggestion?.matchedProductId || '',
      matchReason: suggestion?.matchReason,
      memorizedLink: suggestion?.memorizedLink,
      candidateProductIds: suggestion?.candidateProductIds || [],
      conversionFactor: factor,
      updateCostAndNcm: true,
      suggestedSalePrice,
      updateSalePrice,
      salePriceManuallyEdited: false,
      newProductName: item.name.slice(0, 200),
      newProductOem: (item.supplierCode || item.ean || 'S/REF').slice(0, 100),
      newProductBrand: '',
      newProductCategory: defaultCategory,
      newProductSystem: defaultSystem,
      newProductVehicleModel: 'Linha Multimarcas',
      newProductVehicleYear: 'Todos',
    };
  });
}

export interface PurchaseInvoiceStockReversalItem {
  productId: string;
  productSku: string;
  productName: string;
  previousStock: number;
  requestedReversal: number;
  appliedReversal: number;
  nextStock: number;
  clampedToZero: boolean;
  updatedProduct: Product;
}

export interface PurchaseInvoiceStockReversalPlan {
  items: PurchaseInvoiceStockReversalItem[];
  totalRequestedUnits: number;
  totalAppliedUnits: number;
  missingProductIds: string[];
  clampedCount: number;
}

/**
 * Planeja estorno seguro do estoque adicionado por uma NF-e de compra ao excluí-la.
 * Nunca deixa estoque negativo (trava em 0 caso já tenha ocorrido venda parcial).
 */
export function planPurchaseInvoiceStockReversal(
  invoice: PurchaseInvoiceRecord,
  products: ReadonlyArray<Product>
): PurchaseInvoiceStockReversalPlan {
  const productsById = new Map(products.map((p) => [p.id, p]));
  const qtyByProductId = new Map<string, number>();

  for (const line of invoice.items || []) {
    if (line.action === 'ignore' || !line.productId) continue;
    const added = roundQuantity(Math.max(0, Number(line.stockAdded) || 0), 4);
    if (added <= 0) continue;
    qtyByProductId.set(
      line.productId,
      roundQuantity((qtyByProductId.get(line.productId) || 0) + added, 4)
    );
  }

  const items: PurchaseInvoiceStockReversalItem[] = [];
  const missingProductIds: string[] = [];
  let totalRequestedUnits = 0;
  let totalAppliedUnits = 0;
  let clampedCount = 0;

  for (const [productId, requestedReversal] of qtyByProductId.entries()) {
    totalRequestedUnits = roundQuantity(
      totalRequestedUnits + requestedReversal,
      4
    );
    const prod = productsById.get(productId);
    if (!prod) {
      missingProductIds.push(productId);
      continue;
    }
    const previousStock = roundQuantity(Math.max(0, Number(prod.stock) || 0), 4);
    const nextStock = roundQuantity(
      Math.max(0, previousStock - requestedReversal),
      4
    );
    const appliedReversal = roundQuantity(
      Math.max(0, previousStock - nextStock),
      4
    );
    const clampedToZero = previousStock < requestedReversal;
    if (clampedToZero) clampedCount += 1;
    totalAppliedUnits = roundQuantity(totalAppliedUnits + appliedReversal, 4);

    const updatedProduct: Product = {
      ...prod,
      stock: nextStock,
      stockStatus: prod.madeToOrder
        ? 'Sob Encomenda'
        : getStockStatusFromQuantity(nextStock),
    };

    items.push({
      productId: prod.id,
      productSku: prod.sku,
      productName: prod.name,
      previousStock,
      requestedReversal,
      appliedReversal,
      nextStock,
      clampedToZero,
      updatedProduct,
    });
  }

  return {
    items,
    totalRequestedUnits,
    totalAppliedUnits,
    missingProductIds,
    clampedCount,
  };
}

function inferAutomotiveSystemFromName(name: string): string {
  const norm = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (
    norm.includes('mangueira') ||
    norm.includes('conexao') ||
    norm.includes('terminal') ||
    norm.includes('hidraulic') ||
    norm.includes('prensad')
  ) {
    return (
      AUTOMOTIVE_SYSTEMS.find((s) => s.toLowerCase().includes('hidrául')) ||
      AUTOMOTIVE_SYSTEMS[0]
    );
  }
  if (norm.includes('kit amortecedor') || (norm.includes('kit') && norm.includes('amortec'))) {
    return (
      AUTOMOTIVE_SYSTEMS.find((s) => s === 'Kit Amortecedor') ||
      AUTOMOTIVE_SYSTEMS[0]
    );
  }
  if (norm.includes('amortecedor')) {
    return (
      AUTOMOTIVE_SYSTEMS.find((s) => s === 'Amortecedor') ||
      AUTOMOTIVE_SYSTEMS[0]
    );
  }
  if (norm.includes('bucha') && norm.includes('bandeja')) {
    return (
      AUTOMOTIVE_SYSTEMS.find((s) => s === 'Bucha Bandeja') ||
      AUTOMOTIVE_SYSTEMS[0]
    );
  }
  if (norm.includes('disco') && norm.includes('freio')) {
    return (
      AUTOMOTIVE_SYSTEMS.find((s) => s === 'Disco Freio') ||
      AUTOMOTIVE_SYSTEMS[0]
    );
  }
  if (norm.includes('pastilha')) {
    return (
      AUTOMOTIVE_SYSTEMS.find((s) => s === 'Pastilha Freio') ||
      AUTOMOTIVE_SYSTEMS[0]
    );
  }
  if (norm.includes('sapata')) {
    return (
      AUTOMOTIVE_SYSTEMS.find((s) => s === 'Sapata Freio') ||
      AUTOMOTIVE_SYSTEMS[0]
    );
  }
  if (norm.includes('sensor')) {
    return (
      AUTOMOTIVE_SYSTEMS.find((s) => s === 'Sensor Elétrico') ||
      AUTOMOTIVE_SYSTEMS[0]
    );
  }
  if (norm.includes('camara de ar') || norm.includes('camara ar')) {
    return (
      AUTOMOTIVE_SYSTEMS.find((s) => s === 'Câmara de Ar') ||
      AUTOMOTIVE_SYSTEMS[0]
    );
  }
  if (norm.includes('roda ') || norm.startsWith('roda') || norm.includes('rodas')) {
    return (
      AUTOMOTIVE_SYSTEMS.find((s) => s === 'Rodas') ||
      AUTOMOTIVE_SYSTEMS[0]
    );
  }
  if (norm.includes('lubrif') || norm.includes('oleo')) {
    return (
      AUTOMOTIVE_SYSTEMS.find((s) => s === 'Lubrificantes') ||
      AUTOMOTIVE_SYSTEMS[0]
    );
  }
  if (norm.includes('freio') || norm.includes('lona')) {
    return (
      AUTOMOTIVE_SYSTEMS.find((s) => s.toLowerCase().includes('freio')) ||
      AUTOMOTIVE_SYSTEMS[0]
    );
  }
  if (
    norm.includes('radiador') ||
    norm.includes('arrefec') ||
    norm.includes('termostat') ||
    norm.includes('bomba dagua')
  ) {
    return (
      AUTOMOTIVE_SYSTEMS.find((s) => s.toLowerCase().includes('arrefec')) ||
      AUTOMOTIVE_SYSTEMS[0]
    );
  }
  if (norm.includes('filtro')) {
    return (
      AUTOMOTIVE_SYSTEMS.find((s) => s.toLowerCase().includes('motor')) ||
      AUTOMOTIVE_SYSTEMS[0]
    );
  }
  if (norm.includes('suspens') || norm.includes('pivo')) {
    return (
      AUTOMOTIVE_SYSTEMS.find((s) => s.toLowerCase().includes('suspens')) ||
      AUTOMOTIVE_SYSTEMS[0]
    );
  }
  return AUTOMOTIVE_SYSTEMS[0];
}

// ============================================================================
// SERIALIZAÇÃO & NORMALIZAÇÃO FIRESTORE (/purchase_invoices/{invoiceId})
// ============================================================================

export function isValidPurchaseImportAction(
  val: unknown
): val is PurchaseImportItemAction {
  return val === 'link_existing' || val === 'create_new' || val === 'ignore';
}

export function normalizeFirestorePurchaseInvoice(
  docId: string,
  raw: Record<string, unknown>
): PurchaseInvoiceRecord {
  const accessKey = onlyDigits(String(raw.accessKey || '')).slice(0, 44);
  const issueDate = String(raw.issueDate || '').trim().slice(0, 40) || '2026-01-01';
  const issueMonth =
    String(raw.issueMonth || '').trim().slice(0, 7) || issueDate.slice(0, 7);

  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items: PurchaseInvoiceItemRecord[] = rawItems
    .slice(0, MAX_PURCHASE_INVOICE_ITEMS)
    .map((entry, idx) => {
      const obj = (entry && typeof entry === 'object'
        ? entry
        : {}) as Record<string, unknown>;
      const action: PurchaseImportItemAction = isValidPurchaseImportAction(
        obj.action
      )
        ? obj.action
        : 'ignore';
      const ncm = normalizeNcmDigits(
        typeof obj.ncm === 'string' ? obj.ncm : undefined
      );
      const cest = normalizeCestDigits(
        typeof obj.cest === 'string' ? obj.cest : undefined
      );
      const fiscalOrigin =
        typeof obj.fiscalOrigin === 'string' && /^[0-8]$/.test(obj.fiscalOrigin.trim())
          ? obj.fiscalOrigin.trim()
          : '';
      const cfop = onlyDigits(typeof obj.cfop === 'string' ? obj.cfop : '').slice(
        0,
        4
      );
      const entryCfop = onlyDigits(
        typeof obj.entryCfop === 'string' ? obj.entryCfop : ''
      ).slice(0, 4);
      const productId =
        typeof obj.productId === 'string' && obj.productId.trim()
          ? obj.productId.trim().slice(0, 128)
          : undefined;
      const productSku =
        typeof obj.productSku === 'string' && obj.productSku.trim()
          ? obj.productSku.trim().slice(0, 64)
          : undefined;

      return {
        itemNumber: Math.max(1, Math.floor(Number(obj.itemNumber) || idx + 1)),
        supplierCode: String(obj.supplierCode || `ITEM-${idx + 1}`)
          .trim()
          .slice(0, 64),
        name: String(obj.name || 'Item da NF-e').trim().slice(0, 200),
        ...(ncm ? { ncm } : {}),
        ...(cest.length === 7 ? { cest } : {}),
        ...(fiscalOrigin ? { fiscalOrigin } : {}),
        ...(cfop ? { cfop } : {}),
        ...(entryCfop.length === 4 ? { entryCfop } : {}),
        unit: String(obj.unit || 'UN').trim().slice(0, 12),
        xmlQuantity: Math.max(0, Number(obj.xmlQuantity) || 0),
        conversionFactor: Math.max(0.0001, Number(obj.conversionFactor) || 1),
        stockAdded: roundQuantity(Math.max(0, Number(obj.stockAdded) || 0), 4),
        unitPrice: roundMoney(Number(obj.unitPrice) || 0),
        effectiveUnitCost: roundMoney(Number(obj.effectiveUnitCost) || 0),
        action,
        ...(productId ? { productId } : {}),
        ...(productSku ? { productSku } : {}),
      };
    });

  const rawXml =
    typeof raw.rawXml === 'string' &&
    raw.rawXml.length > 0 &&
    raw.rawXml.length <= MAX_STORED_RAW_XML_LENGTH
      ? raw.rawXml
      : undefined;

  const entryCfopClean = onlyDigits(
    typeof raw.entryCfop === 'string' ? raw.entryCfop : ''
  ).slice(0, 4);

  const rawInstallments = Array.isArray(raw.installments) ? raw.installments : [];
  const installments: ParsedNfeInstallment[] = rawInstallments
    .slice(0, MAX_PURCHASE_INVOICE_INSTALLMENTS)
    .map((entry, idx) => {
      const obj = (entry && typeof entry === 'object'
        ? entry
        : {}) as Record<string, unknown>;
      const dueDate = String(obj.dueDate || '').trim().slice(0, 10);
      const amount = roundMoney(Number(obj.amount) || 0);
      const number = String(obj.number || String(idx + 1).padStart(3, '0'))
        .trim()
        .slice(0, 32);
      return { number, dueDate, amount };
    })
    .filter((d) => isIsoYyyyMmDd(d.dueDate) && d.amount > 0);

  const paymentMethodHint =
    typeof raw.paymentMethodHint === 'string' && raw.paymentMethodHint.trim()
      ? raw.paymentMethodHint.trim().slice(0, 80)
      : undefined;

  return {
    id: String(raw.id || docId).trim().slice(0, 128),
    accessKey,
    invoiceNumber: String(raw.invoiceNumber || '0').trim().slice(0, 32),
    series: String(raw.series || '1').trim().slice(0, 16),
    issueDate,
    issueMonth,
    ...(typeof raw.operationNature === 'string' && raw.operationNature.trim()
      ? { operationNature: raw.operationNature.trim().slice(0, 120) }
      : {}),
    ...(typeof raw.entryOperationNatureId === 'string' &&
    raw.entryOperationNatureId.trim()
      ? { entryOperationNatureId: raw.entryOperationNatureId.trim().slice(0, 128) }
      : {}),
    ...(typeof raw.entryOperationNatureDescription === 'string' &&
    raw.entryOperationNatureDescription.trim()
      ? {
          entryOperationNatureDescription: raw.entryOperationNatureDescription
            .trim()
            .slice(0, 200),
        }
      : {}),
    ...(entryCfopClean.length === 4 ? { entryCfop: entryCfopClean } : {}),
    ...(typeof raw.supplierId === 'string' && raw.supplierId.trim()
      ? { supplierId: raw.supplierId.trim().slice(0, 128) }
      : {}),
    supplierName:
      String(raw.supplierName || 'Fornecedor').trim().slice(0, 160) ||
      'Fornecedor',
    ...(typeof raw.supplierCnpj === 'string' && raw.supplierCnpj.trim()
      ? { supplierCnpj: raw.supplierCnpj.trim().slice(0, 40) }
      : {}),
    productsTotal: roundMoney(Number(raw.productsTotal) || 0),
    freightTotal: roundMoney(Number(raw.freightTotal) || 0),
    taxesAndOtherTotal: roundMoney(Number(raw.taxesAndOtherTotal) || 0),
    discountTotal: roundMoney(Number(raw.discountTotal) || 0),
    totalAmount: roundMoney(Number(raw.totalAmount) || 0),
    ...(installments.length > 0 ? { installments } : {}),
    ...(paymentMethodHint ? { paymentMethodHint } : {}),
    itemsCount: Math.max(1, Math.floor(Number(raw.itemsCount) || items.length || 1)),
    linkedItemsCount: Math.max(0, Math.floor(Number(raw.linkedItemsCount) || 0)),
    createdItemsCount: Math.max(0, Math.floor(Number(raw.createdItemsCount) || 0)),
    ignoredItemsCount: Math.max(0, Math.floor(Number(raw.ignoredItemsCount) || 0)),
    totalStockAdded: roundQuantity(Math.max(0, Number(raw.totalStockAdded) || 0), 4),
    items,
    ...(rawXml ? { rawXml } : {}),
    importedByUid: String(raw.importedByUid || '').trim().slice(0, 128),
    ...(typeof raw.importedByEmail === 'string' && raw.importedByEmail.trim()
      ? { importedByEmail: raw.importedByEmail.trim().slice(0, 200) }
      : {}),
    importedAt:
      typeof raw.importedAt === 'string' && raw.importedAt.trim()
        ? raw.importedAt.trim().slice(0, 80)
        : new Date().toISOString(),
  };
}

export function toFirestorePurchaseInvoicePayload(
  record: PurchaseInvoiceRecord
): Record<string, unknown> {
  const safeId = buildPurchaseInvoiceDocId(record.accessKey).slice(0, 128);
  const accessKey = onlyDigits(record.accessKey).slice(0, 44);
  const sanitizedItems = record.items
    .slice(0, MAX_PURCHASE_INVOICE_ITEMS)
    .map((it, idx) => {
      const ncm = normalizeNcmDigits(it.ncm);
      const cest = normalizeCestDigits(it.cest);
      const fiscalOrigin =
        typeof it.fiscalOrigin === 'string' && /^[0-8]$/.test(it.fiscalOrigin.trim())
          ? it.fiscalOrigin.trim()
          : '';
      const cfop = onlyDigits(it.cfop || '').slice(0, 4);
      const entryCfop = onlyDigits(it.entryCfop || '').slice(0, 4);
      return {
        itemNumber: Math.max(1, Math.floor(Number(it.itemNumber) || idx + 1)),
        supplierCode: String(it.supplierCode || `ITEM-${idx + 1}`)
          .trim()
          .slice(0, 64),
        name: String(it.name || 'Item da NF-e').trim().slice(0, 200),
        ...(ncm ? { ncm } : {}),
        ...(cest.length === 7 ? { cest } : {}),
        ...(fiscalOrigin ? { fiscalOrigin } : {}),
        ...(cfop ? { cfop } : {}),
        ...(entryCfop.length === 4 ? { entryCfop } : {}),
        unit: String(it.unit || 'UN').trim().slice(0, 12),
        xmlQuantity: Math.max(0, Number(it.xmlQuantity) || 0),
        conversionFactor: Math.max(0.0001, Number(it.conversionFactor) || 1),
        stockAdded: roundQuantity(Math.max(0, Number(it.stockAdded) || 0), 4),
        unitPrice: roundMoney(Number(it.unitPrice) || 0),
        effectiveUnitCost: roundMoney(Number(it.effectiveUnitCost) || 0),
        action: isValidPurchaseImportAction(it.action) ? it.action : 'ignore',
        ...(it.productId?.trim()
          ? { productId: it.productId.trim().slice(0, 128) }
          : {}),
        ...(it.productSku?.trim()
          ? { productSku: it.productSku.trim().slice(0, 64) }
          : {}),
      };
    });

  const payload: Record<string, unknown> = {
    id: safeId,
    accessKey,
    invoiceNumber: String(record.invoiceNumber || '0').trim().slice(0, 32),
    series: String(record.series || '1').trim().slice(0, 16),
    issueDate: String(record.issueDate || '').trim().slice(0, 40),
    issueMonth: String(record.issueMonth || '').trim().slice(0, 7),
    supplierName:
      String(record.supplierName || 'Fornecedor').trim().slice(0, 160) ||
      'Fornecedor',
    productsTotal: roundMoney(record.productsTotal),
    freightTotal: roundMoney(record.freightTotal),
    taxesAndOtherTotal: roundMoney(record.taxesAndOtherTotal),
    discountTotal: roundMoney(record.discountTotal),
    totalAmount: roundMoney(record.totalAmount),
    itemsCount: Math.max(1, sanitizedItems.length),
    linkedItemsCount: Math.max(0, Math.floor(Number(record.linkedItemsCount) || 0)),
    createdItemsCount: Math.max(
      0,
      Math.floor(Number(record.createdItemsCount) || 0)
    ),
    ignoredItemsCount: Math.max(
      0,
      Math.floor(Number(record.ignoredItemsCount) || 0)
    ),
    totalStockAdded: roundQuantity(Math.max(0, Number(record.totalStockAdded) || 0), 4),
    items: sanitizedItems,
    importedByUid: String(record.importedByUid || '').trim().slice(0, 128),
    importedAt: String(record.importedAt || new Date().toISOString())
      .trim()
      .slice(0, 80),
  };

  if (record.operationNature?.trim()) {
    payload.operationNature = record.operationNature.trim().slice(0, 120);
  }
  if (record.entryOperationNatureId?.trim()) {
    payload.entryOperationNatureId = record.entryOperationNatureId
      .trim()
      .slice(0, 128);
  }
  if (record.entryOperationNatureDescription?.trim()) {
    payload.entryOperationNatureDescription =
      record.entryOperationNatureDescription.trim().slice(0, 200);
  }
  const safeEntryCfop = onlyDigits(record.entryCfop || '').slice(0, 4);
  if (safeEntryCfop.length === 4) {
    payload.entryCfop = safeEntryCfop;
  }
  if (record.supplierId?.trim()) {
    payload.supplierId = record.supplierId.trim().slice(0, 128);
  }
  if (record.supplierCnpj?.trim()) {
    payload.supplierCnpj = record.supplierCnpj.trim().slice(0, 40);
  }
  if (record.importedByEmail?.trim()) {
    payload.importedByEmail = record.importedByEmail.trim().slice(0, 200);
  }
  if (
    record.rawXml &&
    record.rawXml.length > 0 &&
    record.rawXml.length <= MAX_STORED_RAW_XML_LENGTH
  ) {
    payload.rawXml = record.rawXml;
  }
  if (Array.isArray(record.installments) && record.installments.length > 0) {
    const sanitizedInstallments = record.installments
      .slice(0, MAX_PURCHASE_INVOICE_INSTALLMENTS)
      .filter((d) => isIsoYyyyMmDd(d.dueDate) && roundMoney(d.amount) > 0)
      .map((d, idx) => ({
        number: String(d.number || String(idx + 1).padStart(3, '0'))
          .trim()
          .slice(0, 32),
        dueDate: d.dueDate.trim().slice(0, 10),
        amount: roundMoney(d.amount),
      }));
    if (sanitizedInstallments.length > 0) {
      payload.installments = sanitizedInstallments;
    }
  }
  if (record.paymentMethodHint?.trim()) {
    payload.paymentMethodHint = record.paymentMethodHint.trim().slice(0, 80);
  }

  return payload;
}

// ============================================================================
// EXPORTAÇÃO PARA O CONTADOR: PLANILHA CSV E PACOTE .ZIP DE XMLs (ZERO DEPS)
// ============================================================================

function escapeCsvCell(value: string | number | undefined): string {
  const str = String(value ?? '').replace(/\r?\n/g, ' ');
  if (str.includes(';') || str.includes('"') || str.includes(',')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatNumberPtBr(val: number): string {
  return (Number(val) || 0).toFixed(2).replace('.', ',');
}

export function generatePurchaseInvoicesCsv(
  invoices: ReadonlyArray<PurchaseInvoiceRecord>
): string {
  const headers = [
    'Data Emissão',
    'Número NF-e',
    'Série',
    'Chave de Acesso (44 dígitos)',
    'Fornecedor',
    'CNPJ Fornecedor',
    'Natureza da Operação (XML)',
    'CFOP Entrada (ERP)',
    'Natureza Entrada (ERP)',
    'Valor Produtos (R$)',
    'Frete (R$)',
    'IPI/ST/Outros (R$)',
    'Desconto (R$)',
    'Valor Total NF-e (R$)',
    'Qtd Itens XML',
    'Unidades Lançadas no Estoque',
    'Importado Em',
  ];

  const rows = invoices.map((inv) =>
    [
      inv.issueDate,
      inv.invoiceNumber,
      inv.series,
      `'${inv.accessKey}`,
      inv.supplierName,
      inv.supplierCnpj || '',
      inv.operationNature || '',
      inv.entryCfop || '',
      inv.entryOperationNatureDescription || '',
      formatNumberPtBr(inv.productsTotal),
      formatNumberPtBr(inv.freightTotal),
      formatNumberPtBr(inv.taxesAndOtherTotal),
      formatNumberPtBr(inv.discountTotal),
      formatNumberPtBr(inv.totalAmount),
      inv.itemsCount,
      inv.totalStockAdded,
      inv.importedAt,
    ]
      .map(escapeCsvCell)
      .join(';')
  );

  return `\uFEFF${[headers.map(escapeCsvCell).join(';'), ...rows].join('\r\n')}`;
}

// Tabela CRC-32 padrão IEEE 802.3 para construção de ZIP compatível com Windows/macOS/Linux
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Gera um arquivo .ZIP válido (método STORE, sem compressão) contendo os arquivos informados.
 * 100% client-side e sem dependências externas.
 */
export function buildUncompressedZip(
  files: ReadonlyArray<{ name: string; content: Uint8Array }>
): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((Math.floor(now.getSeconds() / 2)) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const data = file.content;
    const crc = computeCrc32(data);
    const size = data.length;

    // Local File Header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed to extract (2.0)
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression method: 0 (STORE)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // Extra field length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    // Central Directory Header (46 bytes + name)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central file header signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // Compression: STORE
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // Extra
    cv.setUint16(32, 0, true); // Comment
    cv.setUint16(34, 0, true); // Disk number start
    cv.setUint16(36, 0, true); // Internal attrs
    cv.setUint32(38, 0, true); // External attrs
    cv.setUint32(42, offset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + size;
  }

  const centralSize = centralParts.reduce((acc, p) => acc + p.length, 0);

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // EOCD signature
  ev.setUint16(4, 0, true); // Disk number
  ev.setUint16(6, 0, true); // Start disk
  ev.setUint16(8, files.length, true); // Entries on disk
  ev.setUint16(10, files.length, true); // Total entries
  ev.setUint32(12, centralSize, true); // Size of central directory
  ev.setUint32(16, offset, true); // Offset of central directory
  ev.setUint16(20, 0, true); // Comment length

  const totalLength = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of localParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  output.set(eocd, cursor);

  return output;
}

export function triggerBinaryDownload(
  bytes: Uint8Array,
  filename: string,
  mimeType: string
): void {
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadAccountantXmlZip(
  invoices: ReadonlyArray<PurchaseInvoiceRecord>,
  monthLabel: string
): { count: number } {
  const encoder = new TextEncoder();
  const files: Array<{ name: string; content: Uint8Array }> = [];

  for (const inv of invoices) {
    if (!inv.rawXml) continue;
    const safeKey = onlyDigits(inv.accessKey) || inv.invoiceNumber || inv.id;
    files.push({
      name: `NFe_${inv.issueDate}_NF${inv.invoiceNumber}_${safeKey}.xml`,
      content: encoder.encode(inv.rawXml),
    });
  }

  // Inclui também o resumo CSV dentro do mesmo pacote ZIP para o contador!
  if (invoices.length > 0) {
    const csvText = generatePurchaseInvoicesCsv(invoices);
    files.push({
      name: `Resumo_Notas_Compra_${monthLabel}.csv`,
      content: encoder.encode(csvText),
    });
  }

  if (files.length === 0) {
    return { count: 0 };
  }

  const zipBytes = buildUncompressedZip(files);
  triggerBinaryDownload(
    zipBytes,
    `XMLs_Compras_Contador_${monthLabel}.zip`,
    'application/zip'
  );

  return {
    count: invoices.filter((inv) => Boolean(inv.rawXml)).length,
  };
}
