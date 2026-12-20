import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatCurrencyBRL, formatQuantityBr } from './erpLogic';
import type { CompanyProfile } from './serviceCatalog';
import { formatIsoDateBr, getTodayIsoDate } from './financialModule';
import {
  formatMileageKm,
  type VehicleDossierSummary,
} from './vehicleDossierModule';

/**
 * Gera e faz download seguro em PDF do Prontuário Histórico Completo do Veículo por Placa,
 * incluindo garantias ativas, plano de revisão preventiva, linha do tempo de OS/Vendas e peças aplicadas.
 */
export function downloadVehicleDossierPdf(params: {
  dossier: VehicleDossierSummary;
  companyProfile: CompanyProfile;
  issueDateIso?: string;
}): string {
  const { dossier, companyProfile } = params;
  const issueDateIso = params.issueDateIso || getTodayIsoDate();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;

  // Cabeçalho Corporativo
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
  const compDetails = [
    companyProfile.cnpj ? `CNPJ: ${companyProfile.cnpj}` : '',
    companyProfile.phones || '',
  ]
    .filter(Boolean)
    .join('  |  ');
  doc.text(compDetails.slice(0, 95), margin, 16.5);

  const addrLine = [companyProfile.addressLine1, companyProfile.addressLine2]
    .filter(Boolean)
    .join(' - ');
  if (addrLine) {
    doc.text(addrLine.slice(0, 95), margin, 22);
  }

  // Título à direita
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(251, 146, 60);
  doc.text('PRONTUÁRIO DO VEÍCULO', pageWidth - margin, 10.5, {
    align: 'right',
  });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(255, 255, 255);
  doc.text(`PLACA: ${dossier.plateDisplay}`, pageWidth - margin, 17, {
    align: 'right',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text(
    `Emitido em ${formatIsoDateBr(issueDateIso)}`,
    pageWidth - margin,
    22.5,
    { align: 'right' }
  );

  let y = 35;

  // Bloco 1: Ficha do Veículo & Proprietário
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 26, 2, 2, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(
    `${dossier.vehicleModel}${dossier.vehicleEngine ? ` · ${dossier.vehicleEngine}` : ''}${
      dossier.vehicleYear ? ` (${dossier.vehicleYear})` : ''
    }`,
    margin + 3,
    y + 6
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Proprietário: ${dossier.customerName}${
      dossier.customerDocument ? ` · Doc: ${dossier.customerDocument}` : ''
    }`,
    margin + 3,
    y + 12
  );
  doc.text(
    [
      dossier.customerPhone ? `Fone: ${dossier.customerPhone}` : '',
      dossier.customerCityState || '',
      dossier.vehicleChassis ? `Chassi: ${dossier.vehicleChassis}` : '',
    ]
      .filter(Boolean)
      .join('  |  ')
      .slice(0, 105),
    margin + 3,
    y + 17.5
  );
  doc.text(
    [
      `Atendimentos: ${dossier.osCount} OS · ${dossier.ordersCount} Pedido(s)`,
      `Último KM: ${formatMileageKm(dossier.lastMileage)}`,
      `Total Acumulado: ${formatCurrencyBRL(dossier.totalSpent)}`,
    ].join('  |  '),
    margin + 3,
    y + 23
  );

  y += 32;

  // Bloco 2: Garantias Ativas & Revisão Preventiva
  const warrantySummary =
    dossier.activeWarranties.length > 0
      ? dossier.activeWarranties
          .map(
            (w) =>
              `${w.osNumber} (até ${formatIsoDateBr(w.expiresDateIso)} · resta ${w.daysRemaining}d)`
          )
          .join('; ')
      : 'Nenhuma garantia ativa no momento.';

  const revSummary = dossier.revisionReminder
    ? [
        dossier.revisionReminder.serviceSummary,
        dossier.revisionReminder.nextRevisionDate
          ? `Data: ${formatIsoDateBr(dossier.revisionReminder.nextRevisionDate)}`
          : '',
        dossier.revisionReminder.nextRevisionKm
          ? `KM: ${formatMileageKm(dossier.revisionReminder.nextRevisionKm)}`
          : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : dossier.suggestedNextRevisionDate || dossier.suggestedNextRevisionKm
      ? `Sugestão automática: ${[
          dossier.suggestedNextRevisionDate
            ? formatIsoDateBr(dossier.suggestedNextRevisionDate)
            : '',
          dossier.suggestedNextRevisionKm
            ? formatMileageKm(dossier.suggestedNextRevisionKm)
            : '',
        ]
          .filter(Boolean)
          .join(' ou ')}`
      : 'Sem revisão agendada.';

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('GARANTIAS & REVISÃO PREVENTIVA', margin, y);
  y += 4.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  const wLines = doc.splitTextToSize(`Garantias ativas: ${warrantySummary}`, pageWidth - margin * 2);
  doc.text(wLines, margin, y);
  y += wLines.length * 4 + 1.5;

  const rLines = doc.splitTextToSize(`Próxima revisão: ${revSummary}`, pageWidth - margin * 2);
  doc.text(rLines, margin, y);
  y += rLines.length * 4 + 4;

  // Bloco 3: Linha do Tempo de Atendimentos (OS e Vendas)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `HISTÓRICO CRONOLÓGICO DE ATENDIMENTOS (${dossier.events.length})`,
    margin,
    y
  );
  y += 3;

  if (dossier.events.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Nenhum atendimento registrado para esta placa até o momento.', margin, y + 4);
    y += 10;
  } else {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      styles: { fontSize: 7.5, cellPadding: 2.2, textColor: [30, 41, 59] },
      headStyles: {
        fillColor: [15, 23, 42],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
      },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      head: [['Data', 'Doc.', 'Status', 'KM', 'Descrição / Itens', 'Valor']],
      body: dossier.events.map((ev) => {
        const descParts: string[] = [];
        if (ev.reportedDefect) descParts.push(`Relato: ${ev.reportedDefect}`);
        if (ev.technicalDiagnosis) descParts.push(`Diag.: ${ev.technicalDiagnosis}`);
        if (ev.items.length > 0) {
          descParts.push(
            ev.items
              .slice(0, 4)
              .map((it) => `${formatQuantityBr(it.quantity)}x ${it.name}`)
              .join(', ') + (ev.items.length > 4 ? ` (+${ev.items.length - 4})` : '')
          );
        }
        if (ev.warrantyActive && ev.warrantyExpiresIso) {
          descParts.push(
            `Garantia ativa até ${formatIsoDateBr(ev.warrantyExpiresIso)}`
          );
        }
        return [
          formatIsoDateBr(ev.dateIso),
          `${ev.referenceCode}${ev.eventType === 'os' ? ' (OS)' : ''}`,
          ev.statusLabel,
          ev.mileageNumber ? formatMileageKm(ev.mileageNumber) : '—',
          descParts.join(' | ').slice(0, 180) || '—',
          formatCurrencyBRL(ev.totalValue),
        ];
      }),
      columnStyles: {
        0: { cellWidth: 19 },
        1: { cellWidth: 24, fontStyle: 'bold' },
        2: { cellWidth: 24 },
        3: { cellWidth: 20 },
        5: { cellWidth: 22, halign: 'right', fontStyle: 'bold' },
      },
    });
    const lastY = (doc as unknown as { lastAutoTable?: { finalY?: number } })
      .lastAutoTable?.finalY;
    y = (lastY || y + 20) + 7;
  }

  // Bloco 4: Peças e Serviços já Aplicados
  if (dossier.partsHistory.length > 0) {
    if (y > 245) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      `PEÇAS E SERVIÇOS APLICADOS NO VEÍCULO (${dossier.partsHistory.length})`,
      margin,
      y
    );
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
      head: [['Tipo', 'SKU', 'Item / Serviço', 'Qtd. Total', 'Última Troca', 'Doc.']],
      body: dossier.partsHistory.map((p) => [
        p.itemType === 'service' ? 'Serviço' : 'Peça',
        p.sku || '—',
        p.name.slice(0, 75),
        formatQuantityBr(p.totalQty),
        formatIsoDateBr(p.lastDateIso),
        p.lastReferenceCode,
      ]),
      columnStyles: {
        0: { cellWidth: 16 },
        1: { cellWidth: 22 },
        3: { cellWidth: 18, halign: 'right' },
        4: { cellWidth: 22 },
        5: { cellWidth: 22 },
      },
    });
  }

  // Rodapé com numeração
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `Prontuário gerado pelo ERP ${companyProfile.companyName || 'Tem de Tudo Auto Peças'} · Página ${i} de ${pageCount}`,
      pageWidth / 2,
      doc.internal.pageSize.getHeight() - 8,
      { align: 'center' }
    );
  }

  const filename = `Prontuario_${dossier.plateKey}_${issueDateIso}.pdf`;
  doc.save(filename);
  return filename;
}
