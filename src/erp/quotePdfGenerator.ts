import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  DEFAULT_COMPANY_PROFILE,
  DEFAULT_QUOTE_VALIDITY_DAYS,
  NFE_STATUS_LABELS,
  formatPaymentDetailsSummary,
  formatValidityDatePtBr,
  sanitizeCardBrand,
  sanitizePaymentInstallments,
  type CompanyProfile,
  type NfeStatus,
} from './serviceCatalog';
import { calculateProposalFinancials, toCents, fromCents } from './pricingAndWhatsApp';
import { formatPdfQuantity, parseFlexibleQuantity } from './numericInputUtils';

export interface QuotePdfLineInput {
  sku?: string;
  catalogSku?: string;
  name: string;
  description?: string;
  brand?: string;
  quantity: number;
  unitPrice: number;
  itemType?: 'part' | 'service';
  madeToOrder?: boolean;
}

export interface QuotePdfInput {
  protocol: string;
  createdAt?: string;
  validityDate?: string;
  vehicleInfo: string;
  vehicleModel?: string;
  vehicleEngine?: string;
  vehicleYear?: string;
  licensePlate?: string;
  chassis?: string;
  customerName: string;
  customerDocument?: string;
  customerContact?: string;
  customerPhone?: string;
  customerAddress?: string;
  customerNeighborhood?: string;
  customerZipCode?: string;
  cityState?: string;
  sellerName?: string;
  invoicePaymentType?: string;
  paymentInstallments?: number;
  paymentCardBrand?: string;
  invoiceDescription?: string;
  paymentTerms?: string;
  deliveryLeadTime?: string;
  nfeNumber?: string;
  nfeStatus?: NfeStatus;
  notes?: string;
  discountPercent?: number;
  freightCost?: number;
  items: QuotePdfLineInput[];
  companyProfile?: CompanyProfile;
}

export interface NfeSummaryInput extends QuotePdfInput {
  operationNatureDescription?: string;
  operationCfop?: string;
  operationNatureType?: 'peca' | 'servico' | 'ambos';
}

export interface QuotePdfRowModel {
  description: string;
  itemTitle: string;
  itemDescription: string;
  code: string;
  brand: string;
  quantityFormatted: string;
  quantity: number;
  unitPrice: number;
  unitPriceFormatted: string;
  lineTotal: number;
  lineTotalFormatted: string;
  isService: boolean;
  madeToOrder: boolean;
}

export interface QuotePdfDocumentModel {
  filename: string;
  company: CompanyProfile;
  protocol: string;
  dateTimeLabel: string;
  validityLabel: string;
  vehicleTitle: string;
  vehicleModel: string;
  vehicleEngine: string;
  vehicleYear: string;
  licensePlate: string;
  chassis: string;
  customerName: string;
  customerDocument: string;
  customerContact: string;
  customerPhone: string;
  customerAddress: string;
  customerNeighborhood: string;
  customerZipCode: string;
  cepCityState: string;
  sellerName: string;
  paymentTerms: string;
  paymentType: string;
  paymentInstallments?: number;
  paymentCardBrand: string;
  paymentDescription: string;
  nfeNumber: string;
  nfeStatus: NfeStatus;
  nfeStatusLabel: string;
  deliveryLeadTime: string;
  notes: string;
  rows: QuotePdfRowModel[];
  partsSubtotal: number;
  servicesSubtotal: number;
  discountPercent: number;
  discountAmount: number;
  freightCost: number;
  finalTotal: number;
}

export function toPdfUpper(value?: string | null): string {
  return String(value ?? '').trim().toLocaleUpperCase('pt-BR');
}

function formatMoney(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `R$ ${safe.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatCurrentDateTimePtBr(): string {
  const now = new Date();
  const datePart = now.toLocaleDateString('pt-BR');
  const timePart = now.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${datePart} ${timePart}`;
}

function sanitizeFileSegment(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
    .slice(0, 48);
}

export function stripMadeToOrderFromText(raw?: string | null): string {
  return String(raw ?? '')
    .replace(/\s*[\(\[]\s*SOB\s+ENCOMENDA\s*[\)\]]/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function sanitizePdfItemDescription(raw?: string | null): string {
  const withoutMadeToOrder = stripMadeToOrderFromText(raw);
  if (!withoutMadeToOrder) return '';

  const cleaned = withoutMadeToOrder
    .replace(
      /(?:ENTRADA|IMPORTA[ÇC][ÃA]O)\s+VIA\s+NF-?E\b(?:\([^)]*\)|[^.\n])*\.?/gi,
      ''
    )
    .replace(
      /C[ÓO]D\.?\s*(?:DO\s+)?FORN(?:ECEDOR)?\.?\s*:?\s*[A-Z0-9./_-]*\.?/gi,
      ''
    )
    .replace(
      /APLICA[ÇC][ÃA]O\s+(?:SOB\s+CONSULTA\s+T[ÉE]CNICA|CONFORME\s+CAT[ÁA]LOGO(?:\s*\/\s*ESPECIFICA[ÇC][ÃA]O\s+T[ÉE]CNICA\s+DA\s+PE[ÇC]A)?)\.?/gi,
      ''
    )
    .replace(/^[\s.\-;|/]+|[\s.\-;|/]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return cleaned;
}

function isGenericAutoSku(sku: string): boolean {
  const trimmed = sku.trim().toUpperCase();
  return (
    !trimmed ||
    /^PE[CÇ]A-\d+$/.test(trimmed) ||
    /^ITEM-\d+$/.test(trimmed) ||
    trimmed === 'PEÇA-SOLICITADA' ||
    trimmed === 'COT-MURAL' ||
    trimmed === 'COTACAO-LP'
  );
}

export interface ResolvedVehicleFields {
  model: string;
  engine: string;
  year: string;
  licensePlate: string;
  chassis: string;
}

/**
 * Extrai campos individuais do veículo (Modelo, Motor, Ano, Placa, Chassis)
 * priorizando os campos estruturados e usando fallback inteligente a partir
 * da string combinada `vehicleInfo` para orçamentos legados.
 */
export function resolveStructuredVehicleFields(input: {
  vehicleInfo?: string;
  vehicleModel?: string;
  vehicleEngine?: string;
  vehicleYear?: string;
  licensePlate?: string;
  chassis?: string;
}): ResolvedVehicleFields {
  let model = String(input.vehicleModel || '').trim();
  let engine = String(input.vehicleEngine || '').trim();
  let year = String(input.vehicleYear || '').trim();
  let licensePlate = String(input.licensePlate || '').trim();
  let chassis = String(input.chassis || '').trim();

  const rawSummary = String(input.vehicleInfo || '').trim();
  if (rawSummary && (!model || !engine || !year || !licensePlate || !chassis)) {
    const segments = rawSummary
      .split(/\s*[·|]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);

    const modelSegments: string[] = [];
    for (const seg of segments) {
      const motorMatch = seg.match(/^motor\s*:?\s*(.+)$/i);
      if (motorMatch) {
        if (!engine) engine = motorMatch[1].trim();
        continue;
      }
      const yearMatch = seg.match(/^ano\s*:?\s*(.+)$/i);
      if (yearMatch) {
        if (!year) year = yearMatch[1].trim();
        continue;
      }
      const plateMatch = seg.match(/^placa\s*:?\s*(.+)$/i);
      if (plateMatch) {
        if (!licensePlate) licensePlate = plateMatch[1].trim();
        continue;
      }
      const chassisMatch = seg.match(/^chass[is]+\s*:?\s*(.+)$/i);
      if (chassisMatch) {
        if (!chassis) chassis = chassisMatch[1].trim();
        continue;
      }
      modelSegments.push(seg);
    }

    if (!model && modelSegments.length > 0) {
      model = modelSegments.join(' · ');
    }
  }

  return {
    model,
    engine,
    year,
    licensePlate: licensePlate.toUpperCase(),
    chassis: chassis.toUpperCase(),
  };
}

/**
 * Constrói o modelo estruturado do documento PDF de orçamento (puro e testável),
 * organizando peças primeiro e serviços em seguida, com quantidades formatadas (01, 02...)
 * e totais separados de Peças, Serviços e Total Geral.
 */
export function buildQuotePdfDocumentModel(
  input: QuotePdfInput
): QuotePdfDocumentModel {
  const mergedCompany: CompanyProfile = {
    ...DEFAULT_COMPANY_PROFILE,
    ...(input.companyProfile || {}),
  };
  const company: CompanyProfile = {
    ...mergedCompany,
    companyName: toPdfUpper(mergedCompany.companyName),
    cnpj: toPdfUpper(mergedCompany.cnpj),
    stateRegistration: toPdfUpper(mergedCompany.stateRegistration),
    municipalRegistration: toPdfUpper(mergedCompany.municipalRegistration),
    addressLine1: toPdfUpper(mergedCompany.addressLine1),
    addressLine2: toPdfUpper(mergedCompany.addressLine2),
    phones: toPdfUpper(mergedCompany.phones),
    defaultSeller: toPdfUpper(mergedCompany.defaultSeller),
    defaultInvoicePaymentType: toPdfUpper(mergedCompany.defaultInvoicePaymentType),
    defaultInvoiceDescription: toPdfUpper(mergedCompany.defaultInvoiceDescription),
    footerMessage: toPdfUpper(mergedCompany.footerMessage),
  };

  const partsRaw: QuotePdfLineInput[] = [];
  const servicesRaw: QuotePdfLineInput[] = [];

  for (const item of Array.isArray(input.items) ? input.items : []) {
    if (item.itemType === 'service') {
      servicesRaw.push(item);
    } else {
      partsRaw.push(item);
    }
  }

  const orderedItems = [...partsRaw, ...servicesRaw];

  const rows: QuotePdfRowModel[] = orderedItems.map((item) => {
    const isService = item.itemType === 'service';
    const qty = parseFlexibleQuantity(item.quantity, 1);
    const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
    const lineTotal = fromCents(Math.round(toCents(unitPrice) * qty));
    const rawCleanTitle = toPdfUpper(
      String(item.name || (isService ? 'SERVIÇO' : 'PEÇA')).replace(
        /^\d+[\.\)\-]\s*/,
        ''
      )
    );
    const itemTitle = toPdfUpper(stripMadeToOrderFromText(rawCleanTitle)) || (isService ? 'SERVIÇO' : 'PEÇA');
    const cleanDetail = toPdfUpper(sanitizePdfItemDescription(item.description));

    const rawCode = String(item.catalogSku || item.sku || '').trim();
    const displayCode = isGenericAutoSku(rawCode) ? '' : toPdfUpper(rawCode);
    const displayType = isService ? 'SERVIÇO' : 'PEÇA';
    const isMadeToOrder = !isService && Boolean(item.madeToOrder);

    const combinedDescription = cleanDetail
      ? `${itemTitle}\n${cleanDetail}`
      : itemTitle;

    return {
      description: combinedDescription,
      itemTitle,
      itemDescription: cleanDetail,
      code: displayCode,
      brand: displayType,
      quantityFormatted: formatPdfQuantity(qty),
      quantity: qty,
      unitPrice,
      unitPriceFormatted: formatMoney(unitPrice),
      lineTotal,
      lineTotalFormatted: formatMoney(lineTotal),
      isService,
      madeToOrder: isMadeToOrder,
    };
  });

  const financials = calculateProposalFinancials(
    orderedItems.map((it, idx) => ({
      lineId: `pdf-line-${idx + 1}`,
      sku: it.sku || `ITEM-${idx + 1}`,
      name: it.name,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      unitCost: 0,
      madeToOrder: it.itemType === 'service',
      itemType: it.itemType === 'service' ? 'service' : 'part',
    })),
    input.discountPercent ?? 0,
    input.freightCost ?? 0
  );

  const resolvedVehicle = resolveStructuredVehicleFields({
    vehicleInfo: input.vehicleInfo,
    vehicleModel: input.vehicleModel,
    vehicleEngine: input.vehicleEngine,
    vehicleYear: input.vehicleYear,
    licensePlate: input.licensePlate,
    chassis: input.chassis,
  });

  const plateClean = toPdfUpper(resolvedVehicle.licensePlate);
  const composedStructuredTitle = input.vehicleModel?.trim()
    ? [resolvedVehicle.model, resolvedVehicle.engine, resolvedVehicle.year]
        .filter(Boolean)
        .join(' ')
    : '';
  const vehicleClean = toPdfUpper(
    composedStructuredTitle ||
      String(input.vehicleInfo || '').trim() ||
      resolvedVehicle.model ||
      'VEÍCULO NÃO INFORMADO'
  );

  const fileIdentifier =
    sanitizeFileSegment(plateClean) ||
    sanitizeFileSegment(input.protocol) ||
    sanitizeFileSegment(input.customerName) ||
    'CLIENTE';

  const zip = toPdfUpper(input.customerZipCode);
  const cityState = toPdfUpper(input.cityState);
  const cepCityState = toPdfUpper(
    [zip, cityState].filter(Boolean).join(zip && cityState ? ' - ' : '')
  );

  const dateTimeLabel = toPdfUpper(
    input.createdAt && input.createdAt.trim()
      ? input.createdAt.trim()
      : formatCurrentDateTimePtBr()
  );

  const validityLabel = toPdfUpper(
    formatValidityDatePtBr(input.validityDate, DEFAULT_QUOTE_VALIDITY_DAYS)
  );

  const rawPaymentTerms = String(input.paymentTerms || '').trim();
  const paymentType = toPdfUpper(input.invoicePaymentType);
  const effectiveDetailType = paymentType || rawPaymentTerms;
  const safeInstallments = sanitizePaymentInstallments(
    input.paymentInstallments,
    effectiveDetailType
  );
  const safeCardBrand =
    sanitizeCardBrand(input.paymentCardBrand, effectiveDetailType) || '';
  const paymentDescription = toPdfUpper(input.invoiceDescription);

  const formattedPaymentTerms = toPdfUpper(
    formatPaymentDetailsSummary({
      paymentTerms: rawPaymentTerms,
      invoicePaymentType: paymentType,
      paymentInstallments:
        typeof input.paymentInstallments === 'number' &&
        input.paymentInstallments >= 1
          ? safeInstallments
          : undefined,
      paymentCardBrand: safeCardBrand || undefined,
      finalTotal: financials.finalTotal,
    })
  );

  const nfeStatus: NfeStatus = input.nfeStatus || 'nao_emitida';

  return {
    filename: `ORCAMENTO_${fileIdentifier}.pdf`,
    company,
    protocol: toPdfUpper(input.protocol),
    dateTimeLabel,
    validityLabel,
    vehicleTitle: vehicleClean,
    vehicleModel: toPdfUpper(resolvedVehicle.model),
    vehicleEngine: toPdfUpper(resolvedVehicle.engine),
    vehicleYear: toPdfUpper(resolvedVehicle.year),
    licensePlate: plateClean,
    chassis: toPdfUpper(resolvedVehicle.chassis),
    customerName: toPdfUpper(input.customerName),
    customerDocument: toPdfUpper(input.customerDocument),
    customerContact: toPdfUpper(input.customerContact),
    customerPhone: toPdfUpper(input.customerPhone),
    customerAddress: toPdfUpper(input.customerAddress),
    customerNeighborhood: toPdfUpper(input.customerNeighborhood),
    customerZipCode: zip,
    cepCityState,
    sellerName: toPdfUpper(input.sellerName || company.defaultSeller || ''),
    paymentTerms: formattedPaymentTerms,
    paymentType,
    ...(typeof input.paymentInstallments === 'number' &&
    input.paymentInstallments >= 1 &&
    safeInstallments
      ? { paymentInstallments: safeInstallments }
      : {}),
    paymentCardBrand: toPdfUpper(safeCardBrand),
    paymentDescription,
    nfeNumber: toPdfUpper(input.nfeNumber),
    nfeStatus,
    nfeStatusLabel: toPdfUpper(NFE_STATUS_LABELS[nfeStatus] || 'NÃO EMITIDA'),
    deliveryLeadTime: toPdfUpper(input.deliveryLeadTime),
    notes: toPdfUpper(input.notes),
    rows,
    partsSubtotal: financials.partsSubtotal,
    servicesSubtotal: financials.servicesSubtotal,
    discountPercent: financials.discountPercent,
    discountAmount: financials.discountAmount,
    freightCost: financials.freightCost,
    finalTotal: financials.finalTotal,
  };
}

/**
 * Gera e inicia o download direto do PDF oficial de orçamento no formato A4
 * (layout espelhado do modelo da oficina com cabeçalho da empresa, placa, veículo,
 * grade de dados do cliente, tabela de peças + serviços, quadro de pagamento/NF-e,
 * totais separados de Peças/Serviços/Geral e rodapé institucional).
 */
export function generateQuoteClientPdf(
  input: QuotePdfInput
): {
  filename: string;
  partsSubtotal: number;
  servicesSubtotal: number;
  finalTotal: number;
} {
  const model = buildQuotePdfDocumentModel(input);
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 297mm
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2; // 186mm
  const centerX = pageWidth / 2;

  let cursorY = 10;

  // 1. Caixa Retangular com o Nome da Empresa Centralizado (igual ao modelo Doblo)
  const titleBoxHeight = 9.5;
  doc.setDrawColor(70, 70, 70);
  doc.setLineWidth(0.3);
  doc.rect(marginX, cursorY, contentWidth, titleBoxHeight);

  doc.setTextColor(0, 0, 0);
  doc.setFont('times', 'normal');
  doc.setFontSize(15.5);
  doc.text(
    toPdfUpper(model.company.companyName),
    centerX,
    cursorY + 6.6,
    { align: 'center' }
  );
  cursorY += titleBoxHeight + 4.3;

  // 2. Bloco de Dados da Empresa Alinhado à Esquerda + Protocolo à Direita
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(15, 23, 42);

  const taxLine = [
    model.company.cnpj ? `CNPJ: ${model.company.cnpj}` : '',
    model.company.stateRegistration
      ? `INSCR. EST.: ${model.company.stateRegistration}`
      : '',
    model.company.municipalRegistration
      ? `INSCR. MUN.: ${model.company.municipalRegistration}`
      : '',
  ]
    .filter(Boolean)
    .join(' - ');

  if (taxLine) {
    doc.text(toPdfUpper(taxLine), marginX, cursorY);
    cursorY += 4.1;
  }

  if (model.company.addressLine1) {
    doc.text(toPdfUpper(model.company.addressLine1), marginX, cursorY);
    cursorY += 4.1;
  }

  if (model.company.addressLine2) {
    doc.text(toPdfUpper(model.company.addressLine2), marginX, cursorY);
    cursorY += 4.4;
  }

  // Linha do Telefone à esquerda e Protocolo do Orçamento à direita (sem colisão nem repetição de placa)
  let protocolWidth = 0;
  if (model.protocol) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(0, 0, 0);
    const protocolText = toPdfUpper(`ORÇAMENTO ${model.protocol}`);
    protocolWidth = doc.getTextWidth(protocolText);
    doc.text(protocolText, pageWidth - marginX, cursorY, { align: 'right' });
  }
  let phoneLinesUsed = 1;
  if (model.company.phones) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    const maxPhoneWidth =
      protocolWidth > 0 ? Math.max(60, contentWidth - protocolWidth - 6) : contentWidth;
    const wrappedPhones = doc.splitTextToSize(
      toPdfUpper(`FONE: ${model.company.phones}`),
      maxPhoneWidth
    );
    phoneLinesUsed = wrappedPhones.length;
    doc.text(wrappedPhones, marginX, cursorY);
  }
  cursorY += (phoneLinesUsed - 1) * 3.8 + 1.8;

  // Linha separadora abaixo do cabeçalho da empresa
  doc.setDrawColor(40, 40, 40);
  doc.setLineWidth(0.35);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 4.8;

  // 3. Barra DATA/HORA e VALIDADE (sem repetir dados do veículo)
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.6);
  doc.setTextColor(0, 0, 0);
  doc.text(`DATA/HORA: ${model.dateTimeLabel}`, marginX, cursorY);
  doc.text(`VALIDADE: ${model.validityLabel}`, pageWidth - marginX, cursorY, {
    align: 'right',
  });
  cursorY += 2.2;

  // 4. Grade Fixa de Dados do Cliente, Vendedor e Veículo (sempre exibida mesmo com campos opcionais em branco, sem duplicações)
  const customerVehicleRows: Array<
    Array<string | { content: string; colSpan?: number; styles?: Record<string, unknown> }>
  > = [
    [
      `CLIENTE: ${model.customerName}`,
      `CPF/CNPJ: ${model.customerDocument}`,
    ],
    [
      `CONTATO: ${model.customerContact}`,
      `WHATSAPP / FONE: ${model.customerPhone}`,
    ],
    [
      `ENDEREÇO: ${model.customerAddress}`,
      `BAIRRO: ${model.customerNeighborhood}`,
    ],
    [
      `CEP/CIDADE/UF: ${model.cepCityState}`,
      `VENDEDOR: ${model.sellerName}`,
    ],
    [
      `MODELO: ${model.vehicleModel}`,
      `ANO: ${model.vehicleYear}`,
    ],
    [
      `MOTOR: ${model.vehicleEngine}`,
      `PLACA: ${model.licensePlate}`,
    ],
    [
      {
        content: `CHASSIS: ${model.chassis}`,
        colSpan: 2,
      },
    ],
  ];

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.2,
      cellPadding: { top: 1.5, right: 2.2, bottom: 1.5, left: 2.2 },
      lineColor: [75, 85, 99],
      lineWidth: 0.25,
      textColor: [0, 0, 0],
      fillColor: [255, 255, 255],
      valign: 'middle',
      overflow: 'linebreak',
    },
    columnStyles: {
      0: { cellWidth: contentWidth * 0.61 },
      1: { cellWidth: contentWidth * 0.39 },
    },
    body: customerVehicleRows,
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cursorY = ((doc as any).lastAutoTable?.finalY ?? cursorY + 28) + 3;

  // 5. Tabela Principal de Peças e Serviços (direto de "Ajustar Preço / Peças e Serviços")
  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 16 },
    theme: 'grid',
    showHead: 'everyPage',
    head: [
      [
        'DESCRIÇÃO (PEÇAS E SERVIÇOS)',
        'CÓDIGO',
        'TIPO',
        'QTDE',
        'PREÇO UNITÁR.',
        'PREÇO TOTAL',
      ],
    ],
    body: model.rows.map((row) => [
      row.description,
      row.code,
      row.brand,
      row.quantityFormatted,
      row.unitPriceFormatted,
      row.lineTotalFormatted,
    ]),
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [0, 0, 0],
      font: 'helvetica',
      fontStyle: 'bold',
      fontSize: 8.2,
      lineColor: [75, 85, 99],
      lineWidth: 0.25,
      halign: 'center',
      cellPadding: { top: 1.8, right: 2, bottom: 1.8, left: 2 },
    },
    styles: {
      font: 'times',
      fontSize: 9.5,
      cellPadding: { top: 1.6, right: 2, bottom: 1.6, left: 2 },
      lineColor: [90, 90, 90],
      lineWidth: 0.25,
      textColor: [0, 0, 0],
      fillColor: [255, 255, 255],
      valign: 'middle',
      overflow: 'linebreak',
    },
    columnStyles: {
      0: { cellWidth: 77, halign: 'left' },
      1: { cellWidth: 20, halign: 'center' },
      2: { cellWidth: 22, halign: 'center' },
      3: { cellWidth: 15, halign: 'center' },
      4: { cellWidth: 26, halign: 'right' },
      5: { cellWidth: 26, halign: 'right' },
    },
    didParseCell: (hookData) => {
      if (hookData.section === 'body') {
        const rowModel = model.rows[hookData.row.index];
        if (hookData.column.index === 0 && rowModel && !rowModel.itemDescription) {
          hookData.cell.styles.fontStyle = 'bold';
        }
        if (rowModel?.isService && hookData.column.index === 2) {
          hookData.cell.styles.fontStyle = 'bold';
        }
      }
    },
    willDrawCell: (hookData) => {
      if (hookData.section === 'body' && hookData.column.index === 0) {
        const rowModel = model.rows[hookData.row.index];
        if (rowModel?.itemDescription) {
          hookData.cell.text = [];
        }
      }
    },
    didDrawCell: (hookData) => {
      if (hookData.section === 'body' && hookData.column.index === 0) {
        const rowModel = model.rows[hookData.row.index];
        if (rowModel?.itemDescription) {
          const padLeft = hookData.cell.padding('left');
          const padRight = hookData.cell.padding('right');
          const padTop = hookData.cell.padding('top');
          const maxWidth = Math.max(10, hookData.cell.width - padLeft - padRight);
          const x = hookData.cell.x + padLeft;

          doc.setFont('times', 'bold');
          doc.setFontSize(9.5);
          doc.setTextColor(0, 0, 0);
          const titleLines = doc.splitTextToSize(rowModel.itemTitle, maxWidth) as string[];

          doc.setFont('times', 'normal');
          doc.setFontSize(8.4);
          const descLines = doc.splitTextToSize(rowModel.itemDescription, maxWidth) as string[];

          const titleLineHeight = 3.8;
          const descLineHeight = 3.4;
          const totalTextHeight =
            titleLines.length * titleLineHeight +
            descLines.length * descLineHeight +
            0.8;
          const startY =
            hookData.cell.y +
            Math.max(padTop + 2.6, (hookData.cell.height - totalTextHeight) / 2 + 2.6);

          doc.setFont('times', 'bold');
          doc.setFontSize(9.5);
          doc.setTextColor(0, 0, 0);
          let lineY = startY;
          for (const tLine of titleLines) {
            doc.text(tLine, x, lineY);
            lineY += titleLineHeight;
          }

          lineY += 0.5;
          doc.setFont('times', 'normal');
          doc.setFontSize(8.4);
          doc.setTextColor(45, 55, 72);
          for (const dLine of descLines) {
            doc.text(dLine, x, lineY);
            lineY += descLineHeight;
          }
          doc.setTextColor(0, 0, 0);
        }
      }
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cursorY = ((doc as any).lastAutoTable?.finalY ?? cursorY + 40) + 5;

  // Garante espaço limpo para Condições Comerciais + Resumo Financeiro + Rodapé
  if (cursorY > pageHeight - 76) {
    doc.addPage();
    cursorY = 20;
  }

  // 6. Condições Comerciais e Informações Complementares (NF-e e Natureza de Operação ficam fora do PDF)
  const commercialRows: Array<
    Array<string | { content: string; colSpan?: number; styles?: Record<string, unknown> }>
  > = [
    [
      toPdfUpper(`FORMA DE PAGAMENTO: ${model.paymentTerms}`),
      toPdfUpper(`PRAZO DE ENTREGA: ${model.deliveryLeadTime || 'A COMBINAR'}`),
    ],
    [
      {
        content: model.notes
          ? `INFORMAÇÕES COMPLEMENTARES:\n${toPdfUpper(model.notes)}`
          : 'INFORMAÇÕES COMPLEMENTARES:',
        colSpan: 2,
        styles: {
          minCellHeight: model.notes ? 10 : 12,
          valign: 'top',
        },
      },
    ],
  ];

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    head: [
      [
        {
          content: 'CONDIÇÕES COMERCIAIS E INFORMAÇÕES COMPLEMENTARES',
          colSpan: 2,
        },
      ],
    ],
    body: commercialRows,
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [0, 0, 0],
      font: 'helvetica',
      fontStyle: 'bold',
      fontSize: 8.2,
      halign: 'left',
      lineColor: [90, 90, 90],
      lineWidth: 0.25,
      cellPadding: { top: 1.6, right: 2.2, bottom: 1.6, left: 2.2 },
    },
    styles: {
      font: 'helvetica',
      fontSize: 8.3,
      cellPadding: { top: 1.8, right: 2.2, bottom: 1.8, left: 2.2 },
      lineColor: [90, 90, 90],
      lineWidth: 0.25,
      textColor: [0, 0, 0],
      fillColor: [255, 255, 255],
      valign: 'middle',
      overflow: 'linebreak',
    },
    columnStyles: {
      0: { cellWidth: contentWidth * 0.5 },
      1: { cellWidth: contentWidth * 0.5 },
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cursorY = ((doc as any).lastAutoTable?.finalY ?? cursorY + 18) + 5;

  // 7. Resumo Financeiro do Orçamento (espelhando os totais de "Ajustar Preço / Peças e Serviços")
  const summaryRows: Array<[string, string]> = [];
  if (model.partsSubtotal > 0 || model.servicesSubtotal === 0) {
    summaryRows.push(['TOTAL DE PEÇAS', formatMoney(model.partsSubtotal)]);
  }
  if (model.servicesSubtotal > 0) {
    summaryRows.push(['VALOR SERVIÇOS', formatMoney(model.servicesSubtotal)]);
  }
  if (model.discountAmount > 0) {
    summaryRows.push([
      `DESCONTO (${model.discountPercent}%)`,
      `- ${formatMoney(model.discountAmount)}`,
    ]);
  }
  if (model.freightCost > 0) {
    summaryRows.push(['FRETE / ENVIO', formatMoney(model.freightCost)]);
  }
  summaryRows.push(['TOTAL GERAL', formatMoney(model.finalTotal)]);

  const summaryBoxWidth = 92;
  const summaryStartX = pageWidth - marginX - summaryBoxWidth;

  if (cursorY + summaryRows.length * 7 > pageHeight - 26) {
    doc.addPage();
    cursorY = 20;
  }

  autoTable(doc, {
    startY: cursorY,
    margin: { left: summaryStartX, right: marginX },
    tableWidth: summaryBoxWidth,
    theme: 'grid',
    head: [[{ content: 'RESUMO DO ORÇAMENTO', colSpan: 2 }]],
    body: summaryRows,
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [0, 0, 0],
      font: 'helvetica',
      fontStyle: 'bold',
      fontSize: 8.2,
      halign: 'center',
      lineColor: [75, 85, 99],
      lineWidth: 0.25,
      cellPadding: 1.7,
    },
    styles: {
      font: 'helvetica',
      fontSize: 9,
      cellPadding: { top: 1.8, right: 2.5, bottom: 1.8, left: 2.5 },
      lineColor: [90, 90, 90],
      lineWidth: 0.25,
      textColor: [0, 0, 0],
      fillColor: [255, 255, 255],
      valign: 'middle',
    },
    columnStyles: {
      0: { cellWidth: summaryBoxWidth * 0.54, halign: 'left' },
      1: { cellWidth: summaryBoxWidth * 0.46, halign: 'right' },
    },
    didParseCell: (hookData) => {
      if (
        hookData.section === 'body' &&
        hookData.row.index === summaryRows.length - 1
      ) {
        hookData.cell.styles.fontStyle = 'bold';
        hookData.cell.styles.fontSize = 10.5;
        hookData.cell.styles.fillColor = [241, 245, 249];
      }
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cursorY = (doc as any).lastAutoTable?.finalY ?? cursorY + 26;

  // 10. Mensagem Institucional Centralizada em Negrito (nunca sobrepõe a tabela de resumo)
  if (model.company.footerMessage) {
    doc.setPage(doc.getNumberOfPages());
    doc.setFont('times', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(0, 0, 0);
    const footerLines = doc.splitTextToSize(
      toPdfUpper(model.company.footerMessage),
      contentWidth - 24
    );
    const footerBlockHeight = footerLines.length * 4.5;
    let footerY = cursorY + 9;
    if (footerY + footerBlockHeight > pageHeight - 13) {
      doc.addPage();
      footerY = 20;
    }
    doc.text(footerLines, centerX, footerY, { align: 'center' });
  }

  // Numeração discreta no rodapé (calculada após eventual nova página da mensagem final)
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(120, 120, 120);
    doc.text(
      `PÁGINA ${p} DE ${totalPages}`,
      pageWidth - marginX,
      pageHeight - 6,
      { align: 'right' }
    );
  }

  // Download direto sem window.open (compatível com iframe e desktop/mobile)
  doc.save(model.filename);

  return {
    filename: model.filename,
    partsSubtotal: model.partsSubtotal,
    servicesSubtotal: model.servicesSubtotal,
    finalTotal: model.finalTotal,
  };
}

/**
 * Monta um resumo estruturado e copiável pronto para conferência/lançamento
 * no emissor fiscal (NF-e de Peças + NFS-e de Serviços, como Matrix ou emissor SEFAZ).
 * Inclui Natureza de Operação e CFOP exclusivamente para fins fiscais (fora do PDF do cliente).
 */
export function buildNfeSummaryText(input: NfeSummaryInput): string {
  const model = buildQuotePdfDocumentModel(input);
  const partsRows = model.rows.filter((r) => !r.isService);
  const serviceRows = model.rows.filter((r) => r.isService);
  const natureDesc = String(input.operationNatureDescription || '').trim();
  const natureCfop = String(input.operationCfop || '').trim();
  const natureTypeMap: Record<'peca' | 'servico' | 'ambos', string> = {
    peca: 'Peças (NF-e)',
    servico: 'Serviços (NFS-e)',
    ambos: 'Peças e Serviços',
  };
  const natureTypeLabel = input.operationNatureType
    ? natureTypeMap[input.operationNatureType]
    : '';
  const natureLine =
    natureDesc || natureCfop
      ? `Natureza de Operação: ${natureDesc || 'Não informada'}${natureCfop ? ` | CFOP: ${natureCfop}` : ''}${natureTypeLabel ? ` (${natureTypeLabel})` : ''}`
      : '';

  const readablePaymentTerms = formatPaymentDetailsSummary({
    paymentTerms: String(input.paymentTerms || '').trim(),
    invoicePaymentType: String(input.invoicePaymentType || '').trim(),
    paymentInstallments: model.paymentInstallments,
    paymentCardBrand: sanitizeCardBrand(
      input.paymentCardBrand,
      String(input.invoicePaymentType || input.paymentTerms || '').trim()
    ),
    finalTotal: model.finalTotal,
  });
  const readableNotes = String(input.notes || '').trim();
  const readableNfeStatusLabel =
    NFE_STATUS_LABELS[model.nfeStatus] || 'Não Emitida';

  const rawPartsItems = (Array.isArray(input.items) ? input.items : []).filter(
    (it) => it.itemType !== 'service'
  );
  const lines: string[] = [
    `=== DADOS PARA EMISSÃO DE NF-e / NFS-e ===`,
    `Orçamento: ${model.protocol || '—'} | Data: ${model.dateTimeLabel}`,
    `Cliente: ${model.customerName || '—'}`,
    `CPF/CNPJ: ${model.customerDocument || 'Não informado'}`,
    `Telefone: ${model.customerPhone || '—'} | Contato: ${model.customerContact || '—'}`,
    `Endereço: ${[model.customerAddress, model.customerNeighborhood, model.cepCityState].filter(Boolean).join(' - ') || 'Não informado'}`,
    `Vendedor: ${model.sellerName || 'Não informado'}`,
    `Veículo: Modelo: ${model.vehicleModel || model.vehicleTitle} | Motor: ${model.vehicleEngine || '—'} | Ano: ${model.vehicleYear || '—'} | Placa: ${model.licensePlate || '—'} | Chassi: ${model.chassis || '—'}`,
    ...(natureLine ? [natureLine] : []),
    `Pagamento / NF-e: ${
      model.paymentInstallments || model.paymentCardBrand
        ? readablePaymentTerms
        : model.paymentType || readablePaymentTerms
    }${model.paymentDescription ? ` — ${model.paymentDescription}` : ''}`,
    `Status NF-e: ${readableNfeStatusLabel}${model.nfeNumber ? ` | Nº ${model.nfeNumber}` : ''}`,
    ``,
    `--- PEÇAS (NF-e Produtos — ${partsRows.length} item(ns)) ---`,
    ...(partsRows.length > 0
      ? partsRows.map((r, i) => {
          const rawBrand = toPdfUpper(rawPartsItems[i]?.brand);
          const brandTag =
            rawBrand && rawBrand !== 'NOVO' && rawBrand !== 'PEÇA'
              ? ` | Marca: ${rawBrand}`
              : '';
          return `${i + 1}. ${r.itemTitle}${r.itemDescription ? ` (${r.itemDescription})` : ''}${r.code ? ` [Cód: ${r.code}]` : ''}${brandTag} | Qtd: ${r.quantityFormatted} | Unit: ${r.unitPriceFormatted} | Total: ${r.lineTotalFormatted}`;
        })
      : ['Nenhuma peça lançada.']),
    `Subtotal Peças: ${formatMoney(model.partsSubtotal)}`,
    ``,
    `--- SERVIÇOS (NFS-e Mão de Obra — ${serviceRows.length} item(ns)) ---`,
    ...(serviceRows.length > 0
      ? serviceRows.map(
          (r, i) =>
            `${i + 1}. ${r.itemTitle}${r.itemDescription ? ` (${r.itemDescription})` : ''}${r.code ? ` [Cód: ${r.code}]` : ''} | Qtd: ${r.quantityFormatted} | Unit: ${r.unitPriceFormatted} | Total: ${r.lineTotalFormatted}`
        )
      : ['Nenhum serviço lançado.']),
    `Subtotal Serviços: ${formatMoney(model.servicesSubtotal)}`,
    ``,
    ...(model.discountAmount > 0
      ? [`Desconto (${model.discountPercent}%): - ${formatMoney(model.discountAmount)}`]
      : []),
    ...(model.freightCost > 0 ? [`Frete: ${formatMoney(model.freightCost)}`] : []),
    `TOTAL GERAL: ${formatMoney(model.finalTotal)}`,
    ...(readableNotes ? [``, `Informações Complementares: ${readableNotes}`] : []),
  ];

  return lines.join('\n');
}

export interface BatchSummaryPdfVehicleInput {
  index: number;
  protocol: string;
  vehicleModel?: string;
  vehicleEngine?: string;
  vehicleYear?: string;
  licensePlate?: string;
  chassis?: string;
  vehicleInfo: string;
  itemsCount: number;
  partsSubtotal: number;
  servicesSubtotal: number;
  freightCost: number;
  discountAmount: number;
  finalTotal: number;
  statusLabel: string;
  isCanceled?: boolean;
}

export interface BatchSummaryPdfInput {
  batchCode: string;
  batchLabel?: string;
  createdAt?: string;
  customerName: string;
  customerDocument?: string;
  customerContact?: string;
  customerPhone?: string;
  cityState?: string;
  sellerName?: string;
  vehicles: BatchSummaryPdfVehicleInput[];
  companyProfile?: CompanyProfile;
}

export interface BatchSummaryPdfModel {
  filename: string;
  company: CompanyProfile;
  batchCode: string;
  batchLabel: string;
  dateTimeLabel: string;
  customerName: string;
  customerDocument: string;
  customerContact: string;
  customerPhone: string;
  cityState: string;
  sellerName: string;
  vehiclesCount: number;
  activeVehiclesCount: number;
  partsGrandTotal: number;
  servicesGrandTotal: number;
  grandTotal: number;
  rows: Array<{
    indexLabel: string;
    protocol: string;
    vehicleDescription: string;
    itemsCountLabel: string;
    statusLabel: string;
    totalFormatted: string;
    isCanceled: boolean;
  }>;
}

export function buildBatchSummaryPdfModel(
  input: BatchSummaryPdfInput
): BatchSummaryPdfModel {
  const company: CompanyProfile = {
    ...DEFAULT_COMPANY_PROFILE,
    ...(input.companyProfile || {}),
  };

  const batchCodeClean = toPdfUpper(
    String(input.batchCode || '#LOTE').trim() || '#LOTE'
  );
  const batchLabelClean = toPdfUpper(String(input.batchLabel || '').trim());
  const dateTimeLabel = toPdfUpper(
    String(input.createdAt || '').trim() ||
      new Date().toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
  );

  let partsGrandTotalCents = 0;
  let servicesGrandTotalCents = 0;
  let grandTotalCents = 0;
  let activeVehiclesCount = 0;

  const rows = input.vehicles.map((v, idx) => {
    const isCanceled = Boolean(v.isCanceled);
    if (!isCanceled) {
      activeVehiclesCount += 1;
      partsGrandTotalCents += toCents(v.partsSubtotal || 0);
      servicesGrandTotalCents += toCents(v.servicesSubtotal || 0);
      grandTotalCents += toCents(v.finalTotal || 0);
    }

    const structured = resolveStructuredVehicleFields({
      vehicleInfo: v.vehicleInfo,
      vehicleModel: v.vehicleModel,
      vehicleEngine: v.vehicleEngine,
      vehicleYear: v.vehicleYear,
      licensePlate: v.licensePlate,
      chassis: v.chassis,
    });

    const vehicleDescription = toPdfUpper(
      [
        structured.model || v.vehicleInfo || `VEÍCULO ${v.index || idx + 1}`,
        structured.engine ? `MOTOR ${structured.engine}` : '',
        structured.year ? `ANO ${structured.year}` : '',
        structured.licensePlate ? `PLACA ${structured.licensePlate}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    );

    return {
      indexLabel: `V${v.index || idx + 1}`,
      protocol: toPdfUpper(v.protocol || `V${v.index || idx + 1}`),
      vehicleDescription,
      itemsCountLabel: String(Math.max(1, Math.floor(v.itemsCount || 1))),
      statusLabel: toPdfUpper(v.statusLabel || 'EM ANÁLISE'),
      totalFormatted: isCanceled
        ? 'CANCELADO'
        : v.finalTotal > 0
          ? formatMoney(v.finalTotal)
          : 'A COTAR',
      isCanceled,
    };
  });

  const sanitizeFileSlug = (raw: string): string =>
    raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');

  const codeSlug = sanitizeFileSlug(batchCodeClean.replace(/^#/, '')) || 'LOTE';
  const clientSlug = sanitizeFileSlug(input.customerName || 'CLIENTE').slice(0, 32);
  const filename = `Resumo_Lote_${codeSlug}_${clientSlug || 'CLIENTE'}.pdf`;

  return {
    filename,
    company,
    batchCode: batchCodeClean,
    batchLabel: batchLabelClean,
    dateTimeLabel,
    customerName: toPdfUpper(input.customerName || 'CLIENTE'),
    customerDocument: toPdfUpper(input.customerDocument || ''),
    customerContact: toPdfUpper(input.customerContact || ''),
    customerPhone: toPdfUpper(input.customerPhone || ''),
    cityState: toPdfUpper(input.cityState || ''),
    sellerName: toPdfUpper(input.sellerName || ''),
    vehiclesCount: input.vehicles.length,
    activeVehiclesCount,
    partsGrandTotal: fromCents(partsGrandTotalCents),
    servicesGrandTotal: fromCents(servicesGrandTotalCents),
    grandTotal: fromCents(grandTotalCents),
    rows,
  };
}

/**
 * Gera o PDF opcional de Resumo Geral / Folha de Rosto do Lote Multi-Veículo,
 * consolidando todos os veículos e o total geral para acompanhar os PDFs individuais.
 */
export function generateBatchSummaryPdf(input: BatchSummaryPdfInput): {
  filename: string;
  vehiclesCount: number;
  grandTotal: number;
} {
  const model = buildBatchSummaryPdfModel(input);
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2;
  const centerX = pageWidth / 2;

  let cursorY = 10;

  // 1. Cabeçalho Corporativo
  const titleBoxHeight = 9.5;
  doc.setDrawColor(70, 70, 70);
  doc.setLineWidth(0.3);
  doc.rect(marginX, cursorY, contentWidth, titleBoxHeight);
  doc.setTextColor(0, 0, 0);
  doc.setFont('times', 'normal');
  doc.setFontSize(15.5);
  doc.text(toPdfUpper(model.company.companyName), centerX, cursorY + 6.6, {
    align: 'center',
  });
  cursorY += titleBoxHeight + 4.3;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(15, 23, 42);

  const taxLine = [
    model.company.cnpj ? `CNPJ: ${model.company.cnpj}` : '',
    model.company.stateRegistration
      ? `INSCR. EST.: ${model.company.stateRegistration}`
      : '',
  ]
    .filter(Boolean)
    .join(' - ');
  if (taxLine) {
    doc.text(toPdfUpper(taxLine), marginX, cursorY);
    cursorY += 4.1;
  }
  if (model.company.addressLine1) {
    doc.text(toPdfUpper(model.company.addressLine1), marginX, cursorY);
    cursorY += 4.1;
  }
  if (model.company.phones) {
    doc.text(toPdfUpper(`FONE: ${model.company.phones}`), marginX, cursorY);
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(0, 0, 0);
  doc.text(
    toPdfUpper(`RESUMO DO LOTE ${model.batchCode}`),
    pageWidth - marginX,
    cursorY,
    { align: 'right' }
  );
  cursorY += 2.2;

  doc.setDrawColor(40, 40, 40);
  doc.setLineWidth(0.35);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 5;

  // 2. Identificação do Atendimento / Cliente
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(
    toPdfUpper(
      `FOLHA DE ROSTO — ATENDIMENTO MULTI-VEÍCULO (${model.vehiclesCount} VEÍCULO${
        model.vehiclesCount === 1 ? '' : 'S'
      })`
    ),
    marginX,
    cursorY
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.4);
  doc.text(`EMISSÃO: ${model.dateTimeLabel}`, pageWidth - marginX, cursorY, {
    align: 'right',
  });
  cursorY += 3;

  const clientRows: Array<Array<string | { content: string; colSpan?: number }>> = [
    [`CLIENTE: ${model.customerName}`, `CPF/CNPJ: ${model.customerDocument}`],
    [`CONTATO: ${model.customerContact}`, `WHATSAPP / FONE: ${model.customerPhone}`],
    [`CIDADE/UF: ${model.cityState}`, `VENDEDOR: ${model.sellerName}`],
    ...(model.batchLabel
      ? [[{ content: `REFERÊNCIA DO LOTE: ${model.batchLabel}`, colSpan: 2 }]]
      : []),
  ];

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.2,
      cellPadding: { top: 1.6, right: 2.2, bottom: 1.6, left: 2.2 },
      textColor: [15, 23, 42],
      lineColor: [148, 163, 184],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { cellWidth: contentWidth * 0.56 },
      1: { cellWidth: contentWidth * 0.44 },
    },
    body: clientRows,
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cursorY = ((doc as any).lastAutoTable?.finalY ?? cursorY + 20) + 5;

  // 3. Tabela Consolidada de Veículos do Lote
  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.2,
      halign: 'left',
    },
    styles: {
      font: 'helvetica',
      fontSize: 8,
      cellPadding: { top: 2, right: 2.2, bottom: 2, left: 2.2 },
      textColor: [15, 23, 42],
      lineColor: [148, 163, 184],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { cellWidth: 12, halign: 'center', fontStyle: 'bold' },
      1: { cellWidth: 28, fontStyle: 'bold' },
      2: { cellWidth: 74 },
      3: { cellWidth: 14, halign: 'center' },
      4: { cellWidth: 28 },
      5: { cellWidth: 30, halign: 'right', fontStyle: 'bold' },
    },
    head: [['VEÍC.', 'PROTOCOLO', 'VEÍCULO / MOTOR / PLACA', 'ITENS', 'STATUS', 'TOTAL']],
    body: model.rows.map((r) => [
      r.indexLabel,
      r.protocol,
      r.vehicleDescription,
      r.itemsCountLabel,
      r.statusLabel,
      r.totalFormatted,
    ]),
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cursorY = ((doc as any).lastAutoTable?.finalY ?? cursorY + 30) + 5;

  // 4. Totais Consolidados
  const summaryRows = [
    ['TOTAL PEÇAS (VEÍCULOS ATIVOS)', formatMoney(model.partsGrandTotal)],
    ['TOTAL SERVIÇOS (VEÍCULOS ATIVOS)', formatMoney(model.servicesGrandTotal)],
    ['TOTAL GERAL CONSOLIDADO DO LOTE', formatMoney(model.grandTotal)],
  ];

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX + contentWidth * 0.42, right: marginX },
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.8,
      cellPadding: { top: 2, right: 2.5, bottom: 2, left: 2.5 },
      textColor: [15, 23, 42],
      lineColor: [148, 163, 184],
      lineWidth: 0.25,
    },
    columnStyles: {
      0: { cellWidth: contentWidth * 0.36 },
      1: { cellWidth: contentWidth * 0.22, halign: 'right', fontStyle: 'bold' },
    },
    body: summaryRows,
    didParseCell(hookData) {
      if (hookData.section === 'body' && hookData.row.index === summaryRows.length - 1) {
        hookData.cell.styles.fontStyle = 'bold';
        hookData.cell.styles.fontSize = 10;
        hookData.cell.styles.fillColor = [241, 245, 249];
      }
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cursorY = ((doc as any).lastAutoTable?.finalY ?? cursorY + 22) + 8;

  // 5. Observação informativa sobre os PDFs individuais
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);
  const noteText =
    'ESTE DOCUMENTO APRESENTA O RESUMO CONSOLIDADO DO ATENDIMENTO. AS ESPECIFICAÇÕES TÉCNICAS, PEÇAS, SERVIÇOS E CONDIÇÕES DETALHADAS DE CADA VEÍCULO SEGUEM EM SEUS RESPECTIVOS PDFS INDIVIDUAIS.';
  const wrappedNote = doc.splitTextToSize(noteText, contentWidth);
  doc.text(wrappedNote, marginX, Math.min(cursorY, pageHeight - 24));

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(120, 120, 120);
    doc.text(`PÁGINA ${p} DE ${totalPages}`, pageWidth - marginX, pageHeight - 6, {
      align: 'right',
    });
  }

  doc.save(model.filename);

  return {
    filename: model.filename,
    vehiclesCount: model.vehiclesCount,
    grandTotal: model.grandTotal,
  };
}

/**
 * Emite sequencialmente 1 PDF individual para cada veículo do lote, respeitando
 * um pequeno intervalo entre downloads para compatibilidade com navegadores.
 */
export async function generateBatchIndividualPdfs(
  inputs: QuotePdfInput[],
  delayMs = 240
): Promise<Array<{ filename: string; finalTotal: number }>> {
  const results: Array<{ filename: string; finalTotal: number }> = [];
  for (let i = 0; i < inputs.length; i += 1) {
    const res = generateQuoteClientPdf(inputs[i]);
    results.push({ filename: res.filename, finalTotal: res.finalTotal });
    if (i < inputs.length - 1 && delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return results;
}

