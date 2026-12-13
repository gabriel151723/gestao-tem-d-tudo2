import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  DEFAULT_COMPANY_PROFILE,
  type CompanyProfile,
} from './serviceCatalog';
import { toPdfUpper } from './quotePdfGenerator';
import {
  BID_MODALITY_LABELS,
  calculateBidFinancials,
  formatIsoDateToPtBr,
  numberToPortugueseCurrencyWords,
  type PublicBidItem,
} from './biddingModule';
import { formatPdfQuantity, parseFlexibleQuantity } from './numericInputUtils';
import { fromCents, toCents } from './pricingAndWhatsApp';

export interface BidProposalPdfRow {
  itemNumber: string;
  description: string;
  brandModel: string;
  unit: string;
  quantityFormatted: string;
  unitPriceFormatted: string;
  lineTotalFormatted: string;
}

export interface BidProposalPdfModel {
  filename: string;
  company: CompanyProfile;
  processNumber: string;
  modalityLabel: string;
  uasgOrPortal: string;
  objectSummary: string;
  agencyName: string;
  agencyCnpj: string;
  agencyCityState: string;
  agencyContact: string;
  agencyPhone: string;
  sessionDateLabel: string;
  validityDays: number;
  contractNumber: string;
  commitmentNumber: string;
  deliveryDeadlineLabel: string;
  rows: BidProposalPdfRow[];
  offeredTotal: number;
  offeredTotalFormatted: string;
  offeredTotalWords: string;
  referenceTotal: number;
  discountVsReferencePercent: number;
  notes: string;
  issuedDatePtBr: string;
}

function formatMoneyBRL(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `R$ ${safe.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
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

/**
 * Constrói o modelo estruturado (100% MAIÚSCULO, jurídico) da Proposta Comercial
 * Oficial para Licitação / Pregão / Dispensa / Empenho (Lei nº 14.133/2021).
 */
export function buildBidProposalPdfModel(
  bid: PublicBidItem,
  companyProfile?: CompanyProfile
): BidProposalPdfModel {
  const mergedCompany: CompanyProfile = {
    ...DEFAULT_COMPANY_PROFILE,
    ...(companyProfile || {}),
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

  const financials = calculateBidFinancials(bid.items);

  const rows: BidProposalPdfRow[] = bid.items.map((item, idx) => {
    const qty = parseFlexibleQuantity(item.quantity, 1);
    const unitVal = Math.max(0, Number(item.bidUnitPrice) || 0);
    const lineTotal = fromCents(Math.round(toCents(unitVal) * qty));
    return {
      itemNumber: toPdfUpper(item.itemNumber || String(idx + 1).padStart(2, '0')),
      description: toPdfUpper(item.description),
      brandModel: toPdfUpper(
        item.brandModel || (item.itemType === 'service' ? 'SERVIÇO' : 'CONFORME EDITAL')
      ),
      unit: toPdfUpper(item.unit || 'UN'),
      quantityFormatted: formatPdfQuantity(qty),
      unitPriceFormatted: formatMoneyBRL(unitVal),
      lineTotalFormatted: formatMoneyBRL(lineTotal),
    };
  });

  const fileId =
    sanitizeFileSegment(bid.processNumber) ||
    sanitizeFileSegment(bid.agencyName) ||
    'PROCESSO';

  return {
    filename: `PROPOSTA_LICITACAO_${fileId}.pdf`,
    company,
    processNumber: toPdfUpper(bid.processNumber),
    modalityLabel: toPdfUpper(BID_MODALITY_LABELS[bid.modality]),
    uasgOrPortal: toPdfUpper(bid.uasgOrPortal),
    objectSummary: toPdfUpper(bid.objectSummary),
    agencyName: toPdfUpper(bid.agencyName),
    agencyCnpj: toPdfUpper(bid.agencyCnpj),
    agencyCityState: toPdfUpper(bid.agencyCityState),
    agencyContact: toPdfUpper(bid.agencyContact),
    agencyPhone: toPdfUpper(bid.agencyPhone),
    sessionDateLabel: toPdfUpper(formatIsoDateToPtBr(bid.sessionDate)),
    validityDays: Math.max(1, Math.floor(Number(bid.proposalValidityDays) || 60)),
    contractNumber: toPdfUpper(bid.contractNumber),
    commitmentNumber: toPdfUpper(bid.commitmentNumber),
    deliveryDeadlineLabel: toPdfUpper(formatIsoDateToPtBr(bid.deliveryDeadlineDate)),
    rows,
    offeredTotal: financials.offeredTotal,
    offeredTotalFormatted: formatMoneyBRL(financials.offeredTotal),
    offeredTotalWords: numberToPortugueseCurrencyWords(financials.offeredTotal),
    referenceTotal: financials.referenceTotal,
    discountVsReferencePercent: financials.discountVsReferencePercent,
    notes: toPdfUpper(bid.notes),
    issuedDatePtBr: new Date().toLocaleDateString('pt-BR'),
  };
}

/**
 * Gera e faz download do PDF A4 da Proposta Comercial Oficial para Licitação Pública.
 */
export function generateBidProposalPdf(
  bid: PublicBidItem,
  companyProfile?: CompanyProfile
): { filename: string; offeredTotal: number } {
  const model = buildBidProposalPdfModel(bid, companyProfile);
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

  // 1. Cabeçalho Institucional da Proponente
  doc.setDrawColor(50, 50, 50);
  doc.setLineWidth(0.35);
  doc.rect(marginX, cursorY, contentWidth, 9.5);
  doc.setFont('times', 'bold');
  doc.setFontSize(14.5);
  doc.setTextColor(0, 0, 0);
  doc.text(model.company.companyName, centerX, cursorY + 6.5, {
    align: 'center',
  });
  cursorY += 13.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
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
    doc.text(taxLine, marginX, cursorY);
    cursorY += 4;
  }
  if (model.company.addressLine1) {
    doc.text(model.company.addressLine1, marginX, cursorY);
    cursorY += 4;
  }
  if (model.company.addressLine2) {
    doc.text(model.company.addressLine2, marginX, cursorY);
    cursorY += 4;
  }
  const dateLabel = `DATA DE EMISSÃO: ${model.issuedDatePtBr}`;
  doc.setFont('helvetica', 'bold');
  const dateLabelWidth = doc.getTextWidth(dateLabel);
  const phonesMaxWidth = Math.max(60, contentWidth - dateLabelWidth - 6);

  let phoneLinesCount = 1;
  if (model.company.phones) {
    doc.setFont('helvetica', 'normal');
    const wrappedPhones = doc.splitTextToSize(
      `CONTATO / FONE: ${model.company.phones}`,
      phonesMaxWidth
    );
    phoneLinesCount = wrappedPhones.length;
    doc.text(wrappedPhones, marginX, cursorY);
  }
  doc.setFont('helvetica', 'bold');
  doc.text(dateLabel, pageWidth - marginX, cursorY, { align: 'right' });
  cursorY += Math.max(1, phoneLinesCount) * 3.8 + 1.2;

  doc.setDrawColor(30, 30, 30);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 5.5;

  // 2. Título Formal da Proposta
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(
    `PROPOSTA COMERCIAL — ${model.modalityLabel} Nº ${model.processNumber}`,
    centerX,
    cursorY,
    { align: 'center' }
  );
  cursorY += 4;

  // 3. Quadro de Identificação do Órgão e Processo
  const processRows: Array<
    Array<string | { content: string; colSpan?: number }>
  > = [
    [
      `ÓRGÃO COMPRADOR: ${model.agencyName}`,
      `CNPJ DO ÓRGÃO: ${model.agencyCnpj || 'NÃO INFORMADO'}`,
    ],
    [
      `MODALIDADE: ${model.modalityLabel}`,
      `PROCESSO / EDITAL: ${model.processNumber}`,
    ],
    [
      `PORTAL / UASG: ${model.uasgOrPortal || 'NÃO INFORMADO'}`,
      `CIDADE / UF: ${model.agencyCityState || 'NÃO INFORMADO'}`,
    ],
    [
      `DATA DA SESSÃO: ${model.sessionDateLabel || 'A DEFINIR'}`,
      `VALIDADE DA PROPOSTA: ${model.validityDays} DIAS`,
    ],
  ];

  if (model.commitmentNumber || model.contractNumber) {
    processRows.push([
      `NOTA DE EMPENHO (NE): ${model.commitmentNumber || '—'}`,
      `CONTRATO / ATA (ARP): ${model.contractNumber || '—'}`,
    ]);
  }

  processRows.push([
    {
      content: `OBJETO: ${model.objectSummary}`,
      colSpan: 2,
    },
  ]);

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8,
      cellPadding: { top: 1.5, right: 2, bottom: 1.5, left: 2 },
      lineColor: [75, 85, 99],
      lineWidth: 0.25,
      textColor: [0, 0, 0],
      fillColor: [255, 255, 255],
      overflow: 'linebreak',
    },
    columnStyles: {
      0: { cellWidth: contentWidth * 0.6 },
      1: { cellWidth: contentWidth * 0.4 },
    },
    body: processRows,
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cursorY = ((doc as any).lastAutoTable?.finalY ?? cursorY + 30) + 3.5;

  // 4. Tabela de Itens Ofertados
  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 18 },
    theme: 'grid',
    showHead: 'everyPage',
    head: [
      [
        'ITEM',
        'DESCRIÇÃO DO OBJETO / PEÇA / SERVIÇO',
        'MARCA / MODELO',
        'UN.',
        'QTDE',
        'VALOR UNIT.',
        'VALOR TOTAL',
      ],
    ],
    body:
      model.rows.length > 0
        ? model.rows.map((r) => [
            r.itemNumber,
            r.description,
            r.brandModel,
            r.unit,
            r.quantityFormatted,
            r.unitPriceFormatted,
            r.lineTotalFormatted,
          ])
        : [['01', model.objectSummary, 'CONFORME EDITAL', 'UN', '01', model.offeredTotalFormatted, model.offeredTotalFormatted]],
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [0, 0, 0],
      font: 'helvetica',
      fontStyle: 'bold',
      fontSize: 7.8,
      lineColor: [75, 85, 99],
      lineWidth: 0.25,
      halign: 'center',
    },
    styles: {
      font: 'helvetica',
      fontSize: 8.2,
      cellPadding: { top: 1.6, right: 1.8, bottom: 1.6, left: 1.8 },
      lineColor: [90, 90, 90],
      lineWidth: 0.25,
      textColor: [0, 0, 0],
      fillColor: [255, 255, 255],
      valign: 'middle',
      overflow: 'linebreak',
    },
    columnStyles: {
      0: { cellWidth: 14, halign: 'center' },
      1: { cellWidth: 68, halign: 'left' },
      2: { cellWidth: 32, halign: 'center' },
      3: { cellWidth: 11, halign: 'center' },
      4: { cellWidth: 13, halign: 'center' },
      5: { cellWidth: 24, halign: 'right' },
      6: { cellWidth: 24, halign: 'right', fontStyle: 'bold' },
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cursorY = ((doc as any).lastAutoTable?.finalY ?? cursorY + 30) + 3.5;

  // 5. Quadro de Valor Global + Valor por Extenso
  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: 2.2,
      lineColor: [55, 65, 81],
      lineWidth: 0.3,
      textColor: [0, 0, 0],
      fillColor: [248, 250, 252],
      overflow: 'linebreak',
    },
    body: [
      [
        {
          content: `VALOR GLOBAL DA PROPOSTA: ${model.offeredTotalFormatted}\nPOR EXTENSO: ${model.offeredTotalWords}`,
          styles: { fontStyle: 'bold' },
        },
      ],
    ],
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cursorY = ((doc as any).lastAutoTable?.finalY ?? cursorY + 14) + 5;

  // Verifica espaço para declarações + assinatura
  if (cursorY > pageHeight - 68) {
    doc.addPage();
    cursorY = 16;
  }

  // 6. Declarações Obrigatórias (Lei nº 14.133/2021)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('DECLARAÇÕES LEGAIS E CONDIÇÕES DA PROPOSTA (LEI Nº 14.133/2021):', marginX, cursorY);
  cursorY += 4.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  const declarations = [
    `1. VALIDADE DA PROPOSTA: ESTA PROPOSTA TEM VALIDADE DE ${model.validityDays} DIAS CORRIDOS A CONTAR DA DATA DE SUA APRESENTAÇÃO.`,
    '2. COMPOSIÇÃO DE PREÇOS: NOS PREÇOS PROPOSTOS ESTÃO INCLUSOS TODOS OS CUSTOS DIRETOS E INDIRETOS, TRIBUTOS, ENCARGOS SOCIAIS, TRABALHISTAS, PREVIDENCIÁRIOS, FRETE, SEGURO E ENTREGA NO LOCAL INDICADO PELO ÓRGÃO.',
    '3. CONFORMIDADE E GARANTIA: DECLARAMOS PLENA CONCORDÂNCIA COM TODOS OS TERMOS DO EDITAL, TERMO DE REFERÊNCIA E ANEXOS, COMPROMETENDO-NOS A FORNECER PEÇAS NOVAS, DE PRIMEIRA LINHA E SERVIÇOS COM GARANTIA LEGAL.',
    ...(model.deliveryDeadlineLabel
      ? [`4. PRAZO DE ENTREGA / EXECUÇÃO: ATÉ ${model.deliveryDeadlineLabel}, CONFORME CRONOGRAMA DO EMPENHO/ORDEM DE FORNECIMENTO.`]
      : []),
    ...(model.notes ? [`OBSERVAÇÕES COMPLEMENTARES: ${model.notes}`] : []),
  ];

  for (const line of declarations) {
    const wrapped = doc.splitTextToSize(line, contentWidth);
    const blockHeight = wrapped.length * 3.6 + 1.4;
    if (cursorY + blockHeight > pageHeight - 16) {
      doc.addPage();
      cursorY = 16;
    }
    doc.text(wrapped, marginX, cursorY);
    cursorY += blockHeight;
  }

  cursorY += 12;
  if (cursorY > pageHeight - 28) {
    doc.addPage();
    cursorY = 28;
  }

  // 7. Assinatura do Representante Legal
  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.3);
  doc.line(centerX - 48, cursorY, centerX + 48, cursorY);
  cursorY += 4.2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(model.company.companyName, centerX, cursorY, { align: 'center' });
  cursorY += 3.8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(
    `CNPJ: ${model.company.cnpj} — REPRESENTANTE LEGAL`,
    centerX,
    cursorY,
    { align: 'center' }
  );

  doc.save(model.filename);
  return {
    filename: model.filename,
    offeredTotal: model.offeredTotal,
  };
}
