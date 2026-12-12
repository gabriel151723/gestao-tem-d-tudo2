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
} from './quotePdfGenerator';

/**
 * Gera e baixa o PDF oficial da Ordem de Serviço (OS) para impressão na oficina,
 * entrega ao cliente e assinatura de retirada / garantia.
 */
export function generateServiceOrderPdf(
  os: ServiceOrderRecord,
  companyProfile: CompanyProfile
): { filename: string; total: number } {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;
  const fin = calculateServiceOrderFinancials(os.items, os.discountValue || 0);

  // Cabeçalho institucional
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(
    (companyProfile.companyName || 'TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA').toUpperCase(),
    margin,
    14
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const companyMeta = [
    companyProfile.cnpj ? `CNPJ: ${companyProfile.cnpj}` : '',
    companyProfile.stateRegistration
      ? `IE: ${companyProfile.stateRegistration}`
      : '',
    companyProfile.phones ? `TEL: ${companyProfile.phones}` : '',
  ]
    .filter(Boolean)
    .join('  |  ');
  doc.text(companyMeta, margin, 19);
  doc.text(
    `${companyProfile.addressLine1 || ''} ${companyProfile.addressLine2 || ''}`.trim(),
    margin,
    23.5
  );

  // Bloco número da OS à direita
  doc.setDrawColor(40, 40, 40);
  doc.setLineWidth(0.4);
  doc.rect(pageWidth - margin - 52, 9, 52, 16);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('ORDEM DE SERVIÇO', pageWidth - margin - 26, 14.5, {
    align: 'center',
  });
  doc.setFontSize(12);
  doc.text(os.osNumber.toUpperCase(), pageWidth - margin - 26, 20.5, {
    align: 'center',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(
    SERVICE_ORDER_STATUS_LABELS[os.status].toUpperCase(),
    pageWidth - margin - 26,
    24,
    { align: 'center' }
  );

  doc.setDrawColor(160, 160, 160);
  doc.line(margin, 28, pageWidth - margin, 28);

  // Bloco Cliente e Veículo
  let y = 33;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('DADOS DO CLIENTE E VEÍCULO / MÁQUINA', margin, y);
  y += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `CLIENTE: ${os.customerName.toUpperCase()}${os.customerDocument ? `   |   CPF/CNPJ: ${os.customerDocument}` : ''}`,
    margin,
    y
  );
  y += 4.5;
  doc.text(
    `TELEFONE: ${os.customerPhone || 'NÃO INFORMADO'}   |   ENTRADA: ${formatIsoDateBr(os.entryDate)}${os.promisedDate ? `   |   PREVISÃO: ${formatIsoDateBr(os.promisedDate)}` : ''}`,
    margin,
    y
  );
  y += 4.5;
  doc.text(
    `VEÍCULO / MÁQUINA: ${os.vehicleModel.toUpperCase()}${os.vehiclePlate ? `   |   PLACA: ${os.vehiclePlate.toUpperCase()}` : ''}${os.vehicleYear ? `   |   ANO: ${os.vehicleYear}` : ''}${os.vehicleMileage ? `   |   KM/HR: ${os.vehicleMileage}` : ''}`,
    margin,
    y
  );
  y += 4.5;
  doc.text(
    `MECÂNICO / RESPONSÁVEL: ${(os.mechanicName || 'EQUIPE TÉCNICA').toUpperCase()}   |   GARANTIA: ${os.warrantyDays} DIAS`,
    margin,
    y
  );

  // Defeito relatado e diagnóstico técnico
  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.text('DEFEITO RELATADO / SOLICITAÇÃO:', margin, y);
  y += 4;
  doc.setFont('helvetica', 'normal');
  const defectLines = doc.splitTextToSize(
    os.reportedDefect.toUpperCase(),
    pageWidth - margin * 2
  );
  doc.text(defectLines, margin, y);
  y += defectLines.length * 4 + 3;

  if (os.technicalDiagnosis?.trim()) {
    doc.setFont('helvetica', 'bold');
    doc.text('DIAGNÓSTICO TÉCNICO / SERVIÇO EXECUTADO:', margin, y);
    y += 4;
    doc.setFont('helvetica', 'normal');
    const diagLines = doc.splitTextToSize(
      os.technicalDiagnosis.toUpperCase(),
      pageWidth - margin * 2
    );
    doc.text(diagLines, margin, y);
    y += diagLines.length * 4 + 3;
  }

  // Tabela de Peças e Serviços
  const tableRows = os.items.map((item, idx) => {
    const qty = parseFlexibleQuantity(item.quantity, 1);
    const lineTotal = fromCents(Math.round(toCents(item.unitPrice) * qty));
    const cleanDesc = (
      sanitizePdfItemDescription(item.description) ||
      stripMadeToOrderFromText(item.description)
    ).toUpperCase();
    return [
      String(idx + 1).padStart(2, '0'),
      item.itemType === 'service' ? 'SERVIÇO' : 'PEÇA',
      item.sku || '—',
      cleanDesc,
      formatPdfQuantity(qty),
      formatCurrencyBRL(item.unitPrice),
      formatCurrencyBRL(lineTotal),
    ];
  });

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['ITEM', 'TIPO', 'CÓDIGO', 'DESCRIÇÃO', 'QTD', 'UNIT.', 'TOTAL']],
    body:
      tableRows.length > 0
        ? tableRows
        : [['—', '—', '—', 'NENHUMA PEÇA OU SERVIÇO LANÇADO ATÉ O MOMENTO', '—', '—', '—']],
    styles: {
      fontSize: 8,
      cellPadding: 2,
      textColor: [25, 25, 25],
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    columnStyles: {
      0: { cellWidth: 11, halign: 'center' },
      1: { cellWidth: 18, halign: 'center' },
      2: { cellWidth: 22 },
      4: { cellWidth: 13, halign: 'center' },
      5: { cellWidth: 24, halign: 'right' },
      6: { cellWidth: 26, halign: 'right' },
    },
  });

  const finalY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY || y + 25;

  let summaryY = finalY + 7;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    `PEÇAS: ${formatCurrencyBRL(fin.partsSubtotal)}   |   SERVIÇOS: ${formatCurrencyBRL(fin.servicesSubtotal)}${fin.discountValue > 0 ? `   |   DESCONTO: -${formatCurrencyBRL(fin.discountValue)}` : ''}`,
    margin,
    summaryY
  );
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`TOTAL DA OS: ${formatCurrencyBRL(fin.total)}`, pageWidth - margin, summaryY, {
    align: 'right',
  });

  if (os.notes?.trim()) {
    summaryY += 7;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('OBSERVAÇÕES:', margin, summaryY);
    summaryY += 4;
    doc.setFont('helvetica', 'normal');
    const noteLines = doc.splitTextToSize(
      os.notes.toUpperCase(),
      pageWidth - margin * 2
    );
    doc.text(noteLines, margin, summaryY);
    summaryY += noteLines.length * 4;
  }

  // Termo de garantia e assinaturas
  const sigY = Math.min(265, Math.max(summaryY + 18, 232));
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(
    `GARANTIA LEGAL DE ${os.warrantyDays} DIAS SOBRE OS SERVIÇOS EXECUTADOS E PEÇAS FORNECIDAS CONFORME CÓDIGO DE DEFESA DO CONSUMIDOR.`,
    margin,
    sigY - 8
  );

  doc.setDrawColor(90, 90, 90);
  doc.line(margin, sigY + 10, margin + 78, sigY + 10);
  doc.line(pageWidth - margin - 78, sigY + 10, pageWidth - margin, sigY + 10);

  doc.setFontSize(8);
  doc.text('ASSINATURA DO CLIENTE / RETIRADA', margin + 39, sigY + 14.5, {
    align: 'center',
  });
  doc.text(
    'RESPONSÁVEL TÉCNICO / OFICINA',
    pageWidth - margin - 39,
    sigY + 14.5,
    { align: 'center' }
  );

  const safeFilename = `${os.osNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_${os.customerName
    .slice(0, 24)
    .replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
  doc.save(safeFilename);
  return { filename: safeFilename, total: fin.total };
}
