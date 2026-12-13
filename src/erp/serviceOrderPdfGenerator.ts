import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatCurrencyBRL } from './erpLogic';
import type { CompanyProfile } from './serviceCatalog';
import { formatIsoDateBr } from './financialModule';
import {
  SERVICE_ORDER_STATUS_LABELS,
  calculateServiceOrderFinancials,
  type ServiceOrderRecord,
} from './serviceOrderModule';
import { formatPdfQuantity, parseFlexibleQuantity } from './numericInputUtils';
import { fromCents, toCents } from './pricingAndWhatsApp';
import {
  sanitizePdfItemDescription,
  stripMadeToOrderFromText,
  toPdfUpper,
} from './quotePdfGenerator';

export interface ServiceOrderPdfRowModel {
  itemNumber: string;
  itemTypeLabel: 'PEÇA' | 'SERVIÇO';
  code: string;
  description: string;
  quantityFormatted: string;
  unitPriceFormatted: string;
  lineTotalFormatted: string;
}

export interface ServiceOrderPdfModel {
  filename: string;
  companyName: string;
  taxLine: string;
  addressLines: string[];
  phonesLine: string;
  osNumber: string;
  statusLabel: string;
  entryDateLabel: string;
  promisedDateLabel: string;
  warrantyDays: number;
  customerName: string;
  customerDocument: string;
  customerContact: string;
  customerPhone: string;
  customerAddress: string;
  customerNeighborhood: string;
  cepCityState: string;
  mechanicName: string;
  vehicleModel: string;
  vehicleYear: string;
  vehicleEngine: string;
  vehiclePlate: string;
  vehicleChassis: string;
  vehicleMileage: string;
  reportedDefect: string;
  technicalDiagnosis: string;
  notes: string;
  rows: ServiceOrderPdfRowModel[];
  partsSubtotal: number;
  servicesSubtotal: number;
  discountValue: number;
  total: number;
}

/**
 * Monta o modelo puro e testável da Ordem de Serviço (OS) em PDF,
 * garantindo formatação padronizada, remoção de "(Sob Encomenda)" e metadados internos,
 * e preenchimento estruturado de endereço, contato, motor e chassis.
 */
export function buildServiceOrderPdfModel(
  os: ServiceOrderRecord,
  companyProfile: CompanyProfile
): ServiceOrderPdfModel {
  const fin = calculateServiceOrderFinancials(os.items, os.discountValue || 0);

  const companyName = toPdfUpper(
    companyProfile.companyName || 'TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA'
  );

  const taxLine = toPdfUpper(
    [
      companyProfile.cnpj ? `CNPJ: ${companyProfile.cnpj}` : '',
      companyProfile.stateRegistration
        ? `INSCR. EST.: ${companyProfile.stateRegistration}`
        : '',
      companyProfile.municipalRegistration
        ? `INSCR. MUN.: ${companyProfile.municipalRegistration}`
        : '',
    ]
      .filter(Boolean)
      .join(' - ')
  );

  const addressLines = [
    toPdfUpper(companyProfile.addressLine1),
    toPdfUpper(companyProfile.addressLine2),
  ].filter(Boolean);

  const phonesLine = companyProfile.phones
    ? toPdfUpper(`FONE: ${companyProfile.phones}`)
    : '';

  const zip = toPdfUpper(os.customerZipCode);
  const cityState = toPdfUpper(os.cityState);
  const cepCityState = [zip, cityState]
    .filter(Boolean)
    .join(zip && cityState ? ' - ' : '');

  const rows: ServiceOrderPdfRowModel[] = os.items.map((item, idx) => {
    const qty = parseFlexibleQuantity(item.quantity, 1);
    const lineTotal = fromCents(Math.round(toCents(item.unitPrice) * qty));
    const cleanDesc = toPdfUpper(
      sanitizePdfItemDescription(item.description) ||
        stripMadeToOrderFromText(item.description) ||
        item.description
    );
    return {
      itemNumber: String(idx + 1).padStart(2, '0'),
      itemTypeLabel: item.itemType === 'service' ? 'SERVIÇO' : 'PEÇA',
      code: toPdfUpper(item.sku) || '—',
      description: cleanDesc,
      quantityFormatted: formatPdfQuantity(qty),
      unitPriceFormatted: formatCurrencyBRL(item.unitPrice),
      lineTotalFormatted: formatCurrencyBRL(lineTotal),
    };
  });

  const safeFilename = `${os.osNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_${os.customerName
    .slice(0, 24)
    .replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;

  return {
    filename: safeFilename,
    companyName,
    taxLine,
    addressLines,
    phonesLine,
    osNumber: toPdfUpper(os.osNumber),
    statusLabel: toPdfUpper(SERVICE_ORDER_STATUS_LABELS[os.status]),
    entryDateLabel: formatIsoDateBr(os.entryDate),
    promisedDateLabel: os.promisedDate ? formatIsoDateBr(os.promisedDate) : '',
    warrantyDays: Math.max(0, Math.floor(Number(os.warrantyDays) || 0)),
    customerName: toPdfUpper(os.customerName),
    customerDocument: toPdfUpper(os.customerDocument),
    customerContact: toPdfUpper(os.customerContact),
    customerPhone: toPdfUpper(os.customerPhone),
    customerAddress: toPdfUpper(os.customerAddress),
    customerNeighborhood: toPdfUpper(os.customerNeighborhood),
    cepCityState,
    mechanicName: toPdfUpper(os.mechanicName || 'EQUIPE TÉCNICA'),
    vehicleModel: toPdfUpper(os.vehicleModel),
    vehicleYear: toPdfUpper(os.vehicleYear),
    vehicleEngine: toPdfUpper(os.vehicleEngine),
    vehiclePlate: toPdfUpper(os.vehiclePlate),
    vehicleChassis: toPdfUpper(os.vehicleChassis),
    vehicleMileage: toPdfUpper(os.vehicleMileage),
    reportedDefect: toPdfUpper(os.reportedDefect),
    technicalDiagnosis: toPdfUpper(os.technicalDiagnosis),
    notes: toPdfUpper(os.notes),
    rows,
    partsSubtotal: fin.partsSubtotal,
    servicesSubtotal: fin.servicesSubtotal,
    discountValue: fin.discountValue,
    total: fin.total,
  };
}

/**
 * Gera e baixa o PDF oficial da Ordem de Serviço (OS) para impressão na oficina,
 * entrega ao cliente e assinatura de retirada / garantia — com layout alinhado
 * em grade e paginação dinâmica à prova de sobreposição de texto.
 */
export function generateServiceOrderPdf(
  os: ServiceOrderRecord,
  companyProfile: CompanyProfile
): { filename: string; total: number } {
  const model = buildServiceOrderPdfModel(os, companyProfile);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 297mm
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2; // 186mm
  const centerX = pageWidth / 2;

  let cursorY = 10;

  // 1. Caixa Retangular com Nome da Empresa Centralizado (mesmo padrão oficial do Orçamento)
  const titleBoxHeight = 9.5;
  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.3);
  doc.rect(marginX, cursorY, contentWidth, titleBoxHeight);

  doc.setTextColor(0, 0, 0);
  doc.setFont('times', 'normal');
  doc.setFontSize(15);
  doc.text(model.companyName, centerX, cursorY + 6.5, { align: 'center' });
  cursorY += titleBoxHeight + 3.5;

  // 2. Cabeçalho em duas colunas isoladas: Dados da empresa à esquerda, Caixa da OS à direita
  const osBoxWidth = 52;
  const osBoxHeight = 17.5;
  const osBoxX = pageWidth - marginX - osBoxWidth;
  const osBoxTopY = cursorY - 0.5;
  const leftMaxWidth = contentWidth - osBoxWidth - 5; // 129mm livres sem jamais invadir a caixa da OS

  let leftY = cursorY + 2.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(20, 25, 35);

  if (model.taxLine) {
    const taxWrapped = doc.splitTextToSize(model.taxLine, leftMaxWidth);
    doc.text(taxWrapped, marginX, leftY);
    leftY += taxWrapped.length * 3.8;
  }

  for (const addrLine of model.addressLines) {
    const addrWrapped = doc.splitTextToSize(addrLine, leftMaxWidth);
    doc.text(addrWrapped, marginX, leftY);
    leftY += addrWrapped.length * 3.8;
  }

  if (model.phonesLine) {
    const phoneWrapped = doc.splitTextToSize(model.phonesLine, leftMaxWidth);
    doc.text(phoneWrapped, marginX, leftY);
    leftY += phoneWrapped.length * 3.8;
  }

  // Caixa da OS à direita (com borda limpa e textos centralizados sem sobreposição)
  doc.setDrawColor(45, 55, 72);
  doc.setFillColor(248, 250, 252);
  doc.setLineWidth(0.35);
  doc.rect(osBoxX, osBoxTopY, osBoxWidth, osBoxHeight, 'FD');

  const osBoxCenterX = osBoxX + osBoxWidth / 2;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text('ORDEM DE SERVIÇO', osBoxCenterX, osBoxTopY + 5, { align: 'center' });

  doc.setFontSize(12);
  doc.text(model.osNumber, osBoxCenterX, osBoxTopY + 11.2, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(51, 65, 85);
  doc.text(model.statusLabel, osBoxCenterX, osBoxTopY + 15.5, {
    align: 'center',
  });

  cursorY = Math.max(leftY + 1, osBoxTopY + osBoxHeight + 2);

  // Linha divisória abaixo do cabeçalho
  doc.setDrawColor(40, 40, 40);
  doc.setLineWidth(0.35);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 4.6;

  // 3. Barra de Datas e Garantia (sem título "DADOS DO CLIENTE..." duplicado)
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.4);
  doc.setTextColor(0, 0, 0);
  const datesBarLeft = [
    `ENTRADA: ${model.entryDateLabel}`,
    model.promisedDateLabel ? `PREVISÃO: ${model.promisedDateLabel}` : '',
  ]
    .filter(Boolean)
    .join('   |   ');
  doc.text(datesBarLeft, marginX, cursorY);
  doc.text(
    `GARANTIA: ${model.warrantyDays} DIAS`,
    pageWidth - marginX,
    cursorY,
    { align: 'right' }
  );
  cursorY += 2.2;

  // 4. Grade Estruturada de Dados (Cliente, Contato, Endereço, Veículo, Motor, Placa e Chassis)
  const customerVehicleRows: Array<Array<string>> = [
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
      `MECÂNICO / RESP.: ${model.mechanicName}`,
    ],
    [
      `MODELO: ${model.vehicleModel}`,
      `ANO: ${model.vehicleYear}`,
    ],
    [
      `MOTOR: ${model.vehicleEngine}`,
      `PLACA: ${model.vehiclePlate}`,
    ],
    [
      `CHASSIS: ${model.vehicleChassis}`,
      `KM / HORÍMETRO: ${model.vehicleMileage}`,
    ],
  ];

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.1,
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
  cursorY = ((doc as any).lastAutoTable?.finalY ?? cursorY + 34) + 2.5;

  // 5. Quadro de Defeito Relatado e Diagnóstico Técnico (com quebra automática de texto)
  const techRows: Array<Array<{ content: string; styles?: Record<string, unknown> }>> = [
    [
      {
        content: `DEFEITO RELATADO / SOLICITAÇÃO: ${model.reportedDefect}`,
        styles: { fontStyle: 'normal' },
      },
    ],
  ];
  if (model.technicalDiagnosis) {
    techRows.push([
      {
        content: `DIAGNÓSTICO TÉCNICO / SERVIÇO EXECUTADO: ${model.technicalDiagnosis}`,
        styles: { fontStyle: 'normal' },
      },
    ]);
  }

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.1,
      cellPadding: { top: 1.6, right: 2.2, bottom: 1.6, left: 2.2 },
      lineColor: [75, 85, 99],
      lineWidth: 0.25,
      textColor: [15, 23, 42],
      fillColor: [248, 250, 252],
      overflow: 'linebreak',
    },
    body: techRows,
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cursorY = ((doc as any).lastAutoTable?.finalY ?? cursorY + 14) + 3;

  // 6. Tabela de Peças e Serviços (cabeçalho repetido em cada página + margem inferior segura)
  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, top: 14, bottom: 16 },
    theme: 'grid',
    showHead: 'everyPage',
    head: [['ITEM', 'TIPO', 'CÓDIGO', 'DESCRIÇÃO', 'QTD', 'UNIT.', 'TOTAL']],
    body:
      model.rows.length > 0
        ? model.rows.map((row) => [
            row.itemNumber,
            row.itemTypeLabel,
            row.code,
            row.description,
            row.quantityFormatted,
            row.unitPriceFormatted,
            row.lineTotalFormatted,
          ])
        : [
            [
              '—',
              '—',
              '—',
              'NENHUMA PEÇA OU SERVIÇO LANÇADO ATÉ O MOMENTO',
              '—',
              '—',
              '—',
            ],
          ],
    styles: {
      font: 'helvetica',
      fontSize: 8,
      cellPadding: { top: 1.8, right: 1.8, bottom: 1.8, left: 1.8 },
      lineColor: [100, 116, 139],
      lineWidth: 0.22,
      textColor: [20, 20, 20],
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      halign: 'center',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 11, halign: 'center' },
      1: { cellWidth: 18, halign: 'center' },
      2: { cellWidth: 22, halign: 'center' },
      3: { cellWidth: 73, halign: 'left' },
      4: { cellWidth: 12, halign: 'center' },
      5: { cellWidth: 24, halign: 'right' },
      6: { cellWidth: 26, halign: 'right' },
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cursorY = ((doc as any).lastAutoTable?.finalY ?? cursorY + 25) + 4;

  const ensurePageSpace = (neededHeightMm: number) => {
    if (cursorY + neededHeightMm > pageHeight - 15) {
      doc.addPage();
      cursorY = 16;
    }
  };

  // 7. Bloco de Totais da OS (com proteção contra quebra no fim da página)
  const summaryBoxHeight = 11;
  ensurePageSpace(summaryBoxHeight + 4);

  doc.setDrawColor(60, 70, 85);
  doc.setFillColor(248, 250, 252);
  doc.setLineWidth(0.3);
  doc.rect(marginX, cursorY, contentWidth, summaryBoxHeight, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  const subtotalsText = [
    `PEÇAS: ${formatCurrencyBRL(model.partsSubtotal)}`,
    `SERVIÇOS: ${formatCurrencyBRL(model.servicesSubtotal)}`,
    model.discountValue > 0
      ? `DESCONTO: -${formatCurrencyBRL(model.discountValue)}`
      : '',
  ]
    .filter(Boolean)
    .join('   |   ');
  doc.text(subtotalsText, marginX + 3, cursorY + 6.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(
    `TOTAL DA OS: ${formatCurrencyBRL(model.total)}`,
    pageWidth - marginX - 3,
    cursorY + 6.9,
    { align: 'right' }
  );

  cursorY += summaryBoxHeight + 5;

  // 8. Observações (se preenchidas — fluxo dinâmico sem jamais colidir com assinaturas)
  if (model.notes) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    const noteLines = doc.splitTextToSize(model.notes, contentWidth - 6);
    const notesBoxHeight = 6.5 + noteLines.length * 3.9 + 2.5;
    ensurePageSpace(notesBoxHeight + 4);

    doc.setDrawColor(100, 116, 139);
    doc.setFillColor(255, 255, 255);
    doc.setLineWidth(0.25);
    doc.rect(marginX, cursorY, contentWidth, notesBoxHeight, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 23, 42);
    doc.text('OBSERVAÇÕES:', marginX + 3, cursorY + 4.8);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.text(noteLines, marginX + 3, cursorY + 9);

    cursorY += notesBoxHeight + 5;
  }

  // 9. Termo de Garantia e Assinaturas (bloco indivisível — pula de página se não couber!)
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  const warrantyText = `GARANTIA LEGAL DE ${model.warrantyDays} DIAS SOBRE OS SERVIÇOS EXECUTADOS E PEÇAS FORNECIDAS CONFORME CÓDIGO DE DEFESA DO CONSUMIDOR.`;
  const warrantyLines = doc.splitTextToSize(warrantyText, contentWidth);
  const warrantyHeight = warrantyLines.length * 3.7;
  const sigBlockTotalHeight = warrantyHeight + 25;

  ensurePageSpace(sigBlockTotalHeight);

  // Se houver bastante espaço livre no fim da página, dá um respiro elegante sem colar no rodapé
  doc.setTextColor(40, 48, 60);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.text(warrantyLines, marginX, cursorY + 2);

  const sigLineY = cursorY + warrantyHeight + 17;
  doc.setDrawColor(70, 70, 70);
  doc.setLineWidth(0.3);
  doc.line(marginX, sigLineY, marginX + 80, sigLineY);
  doc.line(pageWidth - marginX - 80, sigLineY, pageWidth - marginX, sigLineY);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text('ASSINATURA DO CLIENTE / RETIRADA', marginX + 40, sigLineY + 4.5, {
    align: 'center',
  });
  doc.text(
    'RESPONSÁVEL TÉCNICO / OFICINA',
    pageWidth - marginX - 40,
    sigLineY + 4.5,
    { align: 'center' }
  );

  // 10. Numeração de páginas discreta no rodapé de todas as páginas
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${model.osNumber} · PÁGINA ${p} DE ${totalPages}`,
      pageWidth - marginX,
      pageHeight - 7,
      { align: 'right' }
    );
  }

  doc.save(model.filename);
  return { filename: model.filename, total: model.total };
}
