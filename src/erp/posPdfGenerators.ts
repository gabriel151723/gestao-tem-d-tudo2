import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatCurrencyBRL, formatQuantityBr } from './erpLogic';
import type { CompanyProfile } from './serviceCatalog';
import { getTodayIsoDate } from './financialModule';
import { fromCents, toCents } from './pricingAndWhatsApp';
import {
  POS_PAYMENT_METHODS_ORDER,
  POS_PAYMENT_METHOD_LABELS,
  computeCashShiftSummary,
  formatIsoDateTimeBr,
  formatPosPaymentSummaryText,
  type CashRegisterShift,
  type PosSaleRecord,
} from './posCashRegisterModule';

/**
 * Gera e faz download seguro em PDF do Comprovante / Recibo de Venda Balcão (PDV).
 */
export function downloadPosReceiptPdf(params: {
  sale: PosSaleRecord;
  companyProfile: CompanyProfile;
}): string {
  const { sale, companyProfile } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;

  // Cabeçalho corporativo
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 28, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(
    (
      companyProfile.companyName || 'TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA'
    ).toUpperCase(),
    margin,
    10.5
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const compLine = [
    companyProfile.cnpj ? `CNPJ: ${companyProfile.cnpj}` : '',
    companyProfile.phones || '',
  ]
    .filter(Boolean)
    .join('  |  ');
  doc.text(compLine.slice(0, 95), margin, 16.5);

  const addrLine = [companyProfile.addressLine1, companyProfile.addressLine2]
    .filter(Boolean)
    .join(' - ');
  if (addrLine) {
    doc.text(addrLine.slice(0, 95), margin, 22);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(251, 146, 60);
  doc.text('RECIBO DE VENDA BALCÃO', pageWidth - margin, 10.5, {
    align: 'right',
  });
  doc.setFontSize(11);
  doc.setTextColor(255, 255, 255);
  doc.text(sale.protocol, pageWidth - margin, 17, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text(formatIsoDateTimeBr(sale.createdAtIso), pageWidth - margin, 22.5, {
    align: 'right',
  });

  let y = 35;

  // Ficha do Cliente & Atendimento
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 20, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `Cliente: ${sale.customerName}${
      sale.customerDocument ? ` · Doc: ${sale.customerDocument}` : ''
    }`,
    margin + 3,
    y + 6.5
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text(
    [
      sale.customerPhone ? `Telefone: ${sale.customerPhone}` : '',
      sale.vehiclePlate ? `Placa: ${sale.vehiclePlate}` : '',
      sale.vehicleModel ? `Veículo: ${sale.vehicleModel}` : '',
      sale.sellerName ? `Vendedor: ${sale.sellerName}` : '',
    ]
      .filter(Boolean)
      .join('  |  ') || 'Atendimento Balcão Rápido (PDV)',
    margin + 3,
    y + 13.5
  );

  y += 26;

  // Tabela de itens
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    styles: { fontSize: 8, cellPadding: 2.5, textColor: [30, 41, 59] },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    head: [['SKU', 'Descrição do Item / Serviço', 'Qtd.', 'Unitário', 'Subtotal']],
    body: sale.items.map((it) => {
      const sub = fromCents(Math.round(toCents(it.unitPrice) * it.quantity));
      return [
        it.sku || (it.itemType === 'service' ? 'SERV' : 'AVULSO'),
        it.name,
        formatQuantityBr(it.quantity),
        formatCurrencyBRL(it.unitPrice),
        formatCurrencyBRL(sub),
      ];
    }),
    columnStyles: {
      0: { cellWidth: 24 },
      2: { cellWidth: 16, halign: 'right' },
      3: { cellWidth: 26, halign: 'right' },
      4: { cellWidth: 28, halign: 'right', fontStyle: 'bold' },
    },
  });

  const tableEndY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY || y + 30;
  y = tableEndY + 8;

  // Resumo Financeiro & Pagamento Misto
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 34, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('FORMA(S) DE PAGAMENTO', margin + 3, y + 6.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  const payLines = POS_PAYMENT_METHODS_ORDER.filter(
    (m) => (sale.appliedByMethod[m] || 0) > 0
  ).map(
    (m) => `• ${POS_PAYMENT_METHOD_LABELS[m]}: ${formatCurrencyBRL(sale.appliedByMethod[m])}`
  );
  if (sale.cashChange > 0) {
    payLines.push(
      `• Dinheiro recebido: ${formatCurrencyBRL(sale.cashTendered)}  |  Troco devolvido: ${formatCurrencyBRL(sale.cashChange)}`
    );
  }
  doc.text(payLines.slice(0, 5), margin + 3, y + 12.5);

  // Totais à direita
  const rightX = pageWidth - margin - 3;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(`Subtotal: ${formatCurrencyBRL(sale.subtotal)}`, rightX, y + 8, {
    align: 'right',
  });
  if (sale.discountValue > 0) {
    doc.text(
      `Desconto: -${formatCurrencyBRL(sale.discountValue)}`,
      rightX,
      y + 14,
      { align: 'right' }
    );
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(`TOTAL: ${formatCurrencyBRL(sale.total)}`, rightX, y + 24, {
    align: 'right',
  });

  y += 42;

  if (sale.notes) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(`Observações: ${sale.notes}`, margin, y);
    y += 8;
  }

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'Documento auxiliar sem valor fiscal. A nota fiscal (NF-e / NFS-e) pode ser solicitada e emitida pela Central Fiscal do ERP.',
    margin,
    y
  );

  const safeProto = sale.protocol.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `Recibo_Balcao_${safeProto}.pdf`;
  doc.save(filename);
  return filename;
}

/**
 * Gera e faz download seguro em PDF do Relatório Oficial de Fechamento de Caixa Diário / Turno.
 */
export function downloadCashShiftClosingPdf(params: {
  shift: CashRegisterShift;
  companyProfile: CompanyProfile;
}): string {
  const { shift, companyProfile } = params;
  const summary = computeCashShiftSummary(shift);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;

  // Cabeçalho
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 28, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(
    (
      companyProfile.companyName || 'TEM DE TUDO AUTO PEÇAS E SERVIÇOS LTDA'
    ).toUpperCase(),
    margin,
    10.5
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(
    [companyProfile.cnpj ? `CNPJ: ${companyProfile.cnpj}` : '', companyProfile.phones || '']
      .filter(Boolean)
      .join('  |  '),
    margin,
    16.5
  );
  doc.text(
    `Operador: ${shift.operatorName}${shift.operatorEmail ? ` (${shift.operatorEmail})` : ''}`,
    margin,
    22
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(251, 146, 60);
  doc.text('FECHAMENTO DE CAIXA', pageWidth - margin, 10.5, { align: 'right' });
  doc.setFontSize(11);
  doc.setTextColor(255, 255, 255);
  doc.text(shift.shiftCode, pageWidth - margin, 17, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text(
    shift.status === 'closed' ? 'TURNO ENCERRADO' : 'PARCIAL (TURNO ABERTO)',
    pageWidth - margin,
    22.5,
    { align: 'right' }
  );

  let y = 35;

  // Bloco 1: Período e Conferência de Gaveta
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 26, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `Abertura: ${formatIsoDateTimeBr(shift.openedAtIso)}   |   Fechamento: ${
      shift.closedAtIso ? formatIsoDateTimeBr(shift.closedAtIso) : 'Em aberto'
    }`,
    margin + 3,
    y + 6.5
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Vendas realizadas: ${summary.salesCount}   |   Total Líquido Vendido: ${formatCurrencyBRL(
      summary.netSalesTotal
    )}   |   Ticket Médio: ${formatCurrencyBRL(summary.averageTicket)}`,
    margin + 3,
    y + 13
  );

  const diffText =
    summary.cashDifference === null
      ? 'Não conferido'
      : summary.cashDifference === 0
        ? 'BATIDO (R$ 0,00)'
        : summary.cashDifference > 0
          ? `SOBRA +${formatCurrencyBRL(summary.cashDifference)}`
          : `FALTA ${formatCurrencyBRL(summary.cashDifference)}`;

  doc.setFont('helvetica', 'bold');
  doc.text(
    `Esperado em Gaveta (Dinheiro): ${formatCurrencyBRL(
      summary.expectedCashInDrawer
    )}   |   Contado: ${
      summary.countedCashAmount !== null
        ? formatCurrencyBRL(summary.countedCashAmount)
        : '—'
    }   |   Diferença: ${diffText}`,
    margin + 3,
    y + 20
  );

  y += 32;

  // Bloco 2: Resumo Financeiro por Forma de Pagamento + Gaveta
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('RESUMO DO CAIXA POR FORMA DE PAGAMENTO E GAVETA', margin, y);
  y += 3;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    styles: { fontSize: 8, cellPadding: 2.2, textColor: [30, 41, 59] },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    head: [['Descrição', 'Valor (R$)']],
    body: [
      ['Fundo de Troco Inicial (Abertura)', formatCurrencyBRL(shift.openingFloat)],
      ...POS_PAYMENT_METHODS_ORDER.map((m) => [
        `Vendas — ${POS_PAYMENT_METHOD_LABELS[m]}`,
        formatCurrencyBRL(summary.salesByMethod[m]),
      ]),
      ['(+) Total de Reforços de Caixa', formatCurrencyBRL(summary.totalReforcos)],
      ['(-) Total de Sangrias / Retiradas', `-${formatCurrencyBRL(summary.totalSangrias)}`],
      ['(=) Dinheiro Esperado na Gaveta', formatCurrencyBRL(summary.expectedCashInDrawer)],
      [
        'Dinheiro Contado no Fechamento',
        summary.countedCashAmount !== null
          ? formatCurrencyBRL(summary.countedCashAmount)
          : '—',
      ],
      ['Diferença de Caixa (Contado - Esperado)', diffText],
    ],
    columnStyles: {
      1: { cellWidth: 42, halign: 'right', fontStyle: 'bold' },
    },
  });

  y =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY || y + 40) + 7;

  // Bloco 3: Sangrias e Reforços
  if (shift.movements.length > 0) {
    if (y > 235) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`SANGRIAS E REFORÇOS (${shift.movements.length})`, margin, y);
    y += 3;

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59] },
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
      },
      head: [['Data/Hora', 'Tipo', 'Motivo', 'Operador', 'Valor']],
      body: shift.movements.map((mov) => [
        formatIsoDateTimeBr(mov.createdAtIso),
        mov.type === 'sangria' ? 'Sangria (-)' : 'Reforço (+)',
        mov.reason,
        mov.operatorName,
        `${mov.type === 'sangria' ? '-' : '+'}${formatCurrencyBRL(mov.amount)}`,
      ]),
      columnStyles: {
        0: { cellWidth: 28 },
        1: { cellWidth: 22 },
        4: { cellWidth: 26, halign: 'right', fontStyle: 'bold' },
      },
    });
    y =
      ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
        ?.finalY || y + 20) + 7;
  }

  // Bloco 4: Relação de Vendas do Turno
  if (shift.sales.length > 0) {
    if (y > 230) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`VENDAS REALIZADAS NO TURNO (${shift.sales.length})`, margin, y);
    y += 3;

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59] },
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
      },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      head: [['Hora', 'Protocolo', 'Cliente / Placa', 'Forma Pagamento', 'Total']],
      body: shift.sales.map((s) => [
        s.createdAtIso.slice(11, 16),
        s.protocol,
        `${s.customerName}${s.vehiclePlate ? ` [${s.vehiclePlate}]` : ''}`.slice(0, 42),
        formatPosPaymentSummaryText(s.appliedByMethod).slice(0, 45),
        formatCurrencyBRL(s.total),
      ]),
      columnStyles: {
        0: { cellWidth: 14 },
        1: { cellWidth: 26, fontStyle: 'bold' },
        4: { cellWidth: 24, halign: 'right', fontStyle: 'bold' },
      },
    });
    y =
      ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
        ?.finalY || y + 20) + 8;
  }

  if (shift.closingNotes) {
    if (y > 255) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text(`Observações do Fechamento: ${shift.closingNotes}`, margin, y);
    y += 10;
  }

  // Linhas de Assinatura
  if (y > 260) {
    doc.addPage();
    y = 30;
  } else {
    y = Math.max(y + 10, 250);
  }
  doc.setDrawColor(148, 163, 184);
  doc.line(margin, y, margin + 75, y);
  doc.line(pageWidth - margin - 75, y, pageWidth - margin, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Operador: ${shift.operatorName}`, margin, y + 4.5);
  doc.text('Conferência / Gerência', pageWidth - margin - 75, y + 4.5);

  const safeCode = shift.shiftCode.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `Fechamento_Caixa_${safeCode}_${getTodayIsoDate()}.pdf`;
  doc.save(filename);
  return filename;
}
