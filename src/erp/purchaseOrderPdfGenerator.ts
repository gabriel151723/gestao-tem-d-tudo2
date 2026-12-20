import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatCurrencyBRL } from './erpLogic';
import type { CompanyProfile } from './serviceCatalog';
import { formatIsoDateBr, getTodayIsoDate } from './financialModule';
import { formatQuantityBr } from './pricingAndWhatsApp';
import type { SupplierPurchaseOrderGroup } from './replenishmentAndCommissions';

function sanitizeFileSegment(raw: string): string {
  return String(raw || 'FORNECEDOR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
}

/**
 * Gera e faz o download seguro em PDF da Cotação / Pedido de Compra para um fornecedor,
 * seguindo o padrão visual corporativo dos documentos PDF da Tem de Tudo Auto Peças.
 */
export function downloadSupplierPurchaseOrderPdf(params: {
  group: SupplierPurchaseOrderGroup;
  companyProfile: CompanyProfile;
  notes?: string;
  issueDateIso?: string;
}): string {
  const issueDateIso = params.issueDateIso || getTodayIsoDate();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;

  // Cabeçalho Corporativo
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 28, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(
    (
      params.companyProfile.companyName ||
      'TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA'
    ).toUpperCase(),
    margin,
    11
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const companyDetails = [
    params.companyProfile.cnpj ? `CNPJ: ${params.companyProfile.cnpj}` : '',
    params.companyProfile.stateRegistration
      ? `IE: ${params.companyProfile.stateRegistration}`
      : '',
    params.companyProfile.phones || '',
  ]
    .filter(Boolean)
    .join('  |  ');
  doc.text(companyDetails.slice(0, 95), margin, 17);

  const addressLine = [
    params.companyProfile.addressLine1,
    params.companyProfile.addressLine2,
  ]
    .filter(Boolean)
    .join(' - ');
  if (addressLine) {
    doc.text(addressLine.slice(0, 95), margin, 22.5);
  }

  // Título do Documento à direita
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(251, 146, 60);
  doc.text('COTAÇÃO / PEDIDO DE COMPRA', pageWidth - margin, 11, {
    align: 'right',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(226, 232, 240);
  doc.text(`Emissão: ${formatIsoDateBr(issueDateIso)}`, pageWidth - margin, 17, {
    align: 'right',
  });
  doc.text(
    `Itens: ${params.group.lines.length} (${formatQuantityBr(params.group.totalUnits)} un.)`,
    pageWidth - margin,
    22.5,
    { align: 'right' }
  );

  // Bloco do Fornecedor
  let cursorY = 35;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, cursorY, pageWidth - margin * 2, 20, 2, 2, 'FD');

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('FORNECEDOR DESTINATÁRIO', margin + 4, cursorY + 5.5);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(params.group.supplierName.slice(0, 75), margin + 4, cursorY + 11.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  const supMeta = [
    params.group.supplierCnpj ? `CNPJ: ${params.group.supplierCnpj}` : '',
    params.group.supplierPhone ? `Contato: ${params.group.supplierPhone}` : '',
  ]
    .filter(Boolean)
    .join('   |   ');
  doc.text(
    supMeta || 'Favor confirmar preço atualizado, disponibilidade e prazo de entrega.',
    margin + 4,
    cursorY + 16.5
  );

  cursorY += 26;

  // Tabela de Itens Solicitados
  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
    },
    bodyStyles: {
      fontSize: 8,
      textColor: [15, 23, 42],
      cellPadding: 2.5,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 26 },
      2: { cellWidth: 'auto' },
      3: { cellWidth: 18, halign: 'right' },
      4: { cellWidth: 26, halign: 'right' },
      5: { cellWidth: 28, halign: 'right' },
    },
    head: [
      [
        '#',
        'Cód. Forn. / SKU',
        'Descrição da Peça',
        'Qtd',
        'Ref. Unit.',
        'Subtotal Est.',
      ],
    ],
    body: params.group.lines.map((line, idx) => [
      String(idx + 1),
      line.supplierCode || line.sku,
      line.brand ? `${line.name} (${line.brand})` : line.name,
      `${formatQuantityBr(line.quantity)} ${line.unit}`,
      line.referenceUnitCost > 0
        ? formatCurrencyBRL(line.referenceUnitCost)
        : 'A cotar',
      line.estimatedSubtotal > 0
        ? formatCurrencyBRL(line.estimatedSubtotal)
        : 'A cotar',
    ]),
  });

  const finalY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY || cursorY + 40;

  let summaryY = finalY + 6;
  if (summaryY > 255) {
    doc.addPage();
    summaryY = 20;
  }

  // Resumo Total Estimado
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(pageWidth - margin - 78, summaryY, 78, 16, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text('TOTAL ESTIMADO (REF. ÚLT. COMPRA)', pageWidth - margin - 74, summaryY + 5.5);

  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(
    params.group.estimatedTotal > 0
      ? formatCurrencyBRL(params.group.estimatedTotal)
      : 'Sob Cotação',
    pageWidth - margin - 4,
    summaryY + 12.5,
    { align: 'right' }
  );

  // Observações de Compras
  const notesText =
    params.notes?.trim() ||
    'Favor informar confirmação de estoque, condição de pagamento, frete e previsão de faturamento/entrega.';
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text('OBSERVAÇÕES PARA O FORNECEDOR:', margin, summaryY + 5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const splitNotes = doc.splitTextToSize(notesText, pageWidth - margin * 2 - 84);
  doc.text(splitNotes, margin, summaryY + 10);

  const filename = `Pedido_Compra_${sanitizeFileSegment(
    params.group.supplierName
  )}_${issueDateIso}.pdf`;
  doc.save(filename);
  return filename;
}
