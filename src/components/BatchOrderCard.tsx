import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FileDown,
  Files,
  MessageSquare,
  Plus,
  Calculator,
  Truck,
  Trash2,
  Loader2,
  BookmarkPlus,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Copy,
} from 'lucide-react';
import {
  CANONICAL_STATUS_METADATA,
  calculateQuoteTotals,
  formatCurrencyBRL,
  formatQuantityBr,
  getAllowedTransitionsForStatus,
  getEffectiveCanonicalStatus,
  parseSolicitacaoItems,
  type CanonicalQuoteStatus,
  type Order,
  type OrderItem,
} from '../erp/erpLogic';
import {
  generateBatchWhatsAppMessage,
  getOrderEffectiveTotal,
  type QuoteBatchGroup,
} from '../erp/quoteBatchEngine';
import {
  generateBatchIndividualPdfs,
  generateBatchSummaryPdf,
  generateQuoteClientPdf,
  type QuotePdfInput,
} from '../erp/quotePdfGenerator';
import {
  buildValidatedWhatsAppLink,
  validateBrazilianWhatsAppPhone,
} from '../erp/pricingAndWhatsApp';
import {
  DEFAULT_COMPANY_PROFILE,
  type CompanyProfile,
} from '../erp/serviceCatalog';

interface BatchOrderCardProps {
  batch: QuoteBatchGroup;
  isExpanded: boolean;
  onToggleExpand: () => void;
  companyProfile?: CompanyProfile;
  isHistoryMode?: boolean;
  onOpenQuoteModal: (order: Order) => void;
  onAddVehicleToBatch?: (batch: QuoteBatchGroup) => void;
  onRequestTransitionStatus?: (
    order: Order,
    targetStatus: CanonicalQuoteStatus
  ) => void;
  onRequestDeleteOrder?: (order: Order) => void;
  onDuplicateOrder?: (order: Order) => Promise<void> | void;
  duplicatingOrderId?: string | null;
  onSaveBatchVehiclesToFleet?: (
    batch: QuoteBatchGroup
  ) => Promise<{ ok: boolean; message: string }>;
  draftIds?: Set<string>;
}

function buildQuotePdfInputFromOrder(
  order: Order,
  companyProfile: CompanyProfile
): QuotePdfInput {
  const effectiveItems: OrderItem[] =
    order.items.length === 1 && order.items[0].name.includes('|')
      ? parseSolicitacaoItems(
          order.items[0].name,
          undefined,
          order.items[0].unitPrice ?? 0
        )
      : order.items;

  return {
    protocol: order.protocol,
    createdAt: order.createdAt,
    validityDate: order.validityDate,
    vehicleInfo: order.vehicleInfo,
    vehicleModel: order.vehicleModel,
    vehicleEngine: order.vehicleEngine,
    vehicleYear: order.vehicleYear,
    licensePlate: order.licensePlate,
    chassis: order.chassis,
    customerName: order.customerName,
    customerDocument: order.customerDocument,
    customerContact: order.customerContact,
    customerPhone: order.customerPhone,
    customerAddress: order.customerAddress,
    customerNeighborhood: order.customerNeighborhood,
    customerZipCode: order.customerZipCode,
    cityState: order.cityState,
    sellerName: order.sellerName,
    invoicePaymentType: order.invoicePaymentType,
    paymentInstallments: order.paymentInstallments,
    paymentCardBrand: order.paymentCardBrand,
    invoiceDescription: order.invoiceDescription,
    paymentTerms: order.paymentTerms,
    deliveryLeadTime: order.deliveryLeadTime,
    nfeNumber: order.nfeNumber,
    nfeStatus: order.nfeStatus,
    notes: order.notes,
    discountPercent: order.discountPercent ?? 0,
    freightCost: order.freightCost ?? 0,
    items: effectiveItems.map((it) => ({
      sku: it.sku,
      catalogSku: it.catalogSku,
      name: it.name,
      description: it.description,
      brand: it.brand,
      quantity: it.quantity,
      unitPrice: it.unitPrice ?? 0,
      itemType: it.itemType,
      madeToOrder: it.madeToOrder,
    })),
    companyProfile,
  };
}

function getStatusTextColorClass(status: CanonicalQuoteStatus): string {
  switch (status) {
    case 'venda_concluida':
      return 'text-emerald-400';
    case 'cancelado':
      return 'text-rose-400';
    case 'proposta_enviada_confirmada':
    case 'proposta_disponibilizada':
      return 'text-sky-400';
    case 'aguardando_cliente':
      return 'text-violet-400';
    case 'proposta_preparada':
      return 'text-indigo-400';
    case 'em_analise':
      return 'text-amber-400';
    default:
      return 'text-orange-400';
  }
}

export const BatchOrderCard: React.FC<BatchOrderCardProps> = ({
  batch,
  isExpanded,
  onToggleExpand,
  companyProfile = DEFAULT_COMPANY_PROFILE,
  isHistoryMode = false,
  onOpenQuoteModal,
  onAddVehicleToBatch,
  onRequestTransitionStatus,
  onRequestDeleteOrder,
  onDuplicateOrder,
  duplicatingOrderId,
  onSaveBatchVehiclesToFleet,
  draftIds,
}) => {
  const [isDownloadingAllPdfs, setIsDownloadingAllPdfs] = useState(false);
  const [isSavingFleet, setIsSavingFleet] = useState(false);
  const [batchFeedback, setBatchFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const phoneValidation = validateBrazilianWhatsAppPhone(batch.customerPhone);
  const batchWhatsAppLink = phoneValidation.valid
    ? buildValidatedWhatsAppLink(
        batch.customerPhone,
        generateBatchWhatsAppMessage(batch, companyProfile.companyName)
      ).url
    : '';

  const handleDownloadAllIndividualPdfs = async () => {
    setIsDownloadingAllPdfs(true);
    setBatchFeedback(null);
    try {
      const inputs = batch.orders.map((ord) =>
        buildQuotePdfInputFromOrder(ord, companyProfile)
      );
      const generated = await generateBatchIndividualPdfs(inputs);
      setBatchFeedback({
        type: 'success',
        message: `${generated.length} PDFs individuais gerados (1 por veículo).`,
      });
      setTimeout(() => setBatchFeedback(null), 4500);
    } catch (err) {
      setBatchFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Erro ao gerar os PDFs individuais do lote.',
      });
    } finally {
      setIsDownloadingAllPdfs(false);
    }
  };

  const handleDownloadSummaryPdf = () => {
    try {
      const vehicles = batch.orders.map((ord, idx) => {
        const rawItems = ord.items || [];
        const items =
          rawItems.length === 1 && rawItems[0].name.includes('|')
            ? parseSolicitacaoItems(rawItems[0].name, undefined, 0)
            : rawItems;
        const priceMap: Record<string, number> = {};
        for (const it of items) {
          priceMap[it.lineId || it.sku] = it.unitPrice ?? 0;
        }
        const totals = calculateQuoteTotals(
          items,
          priceMap,
          ord.discountPercent ?? 0,
          ord.freightCost ?? 0
        );
        const partsSubtotal = items
          .filter((it) => it.itemType !== 'service')
          .reduce((acc, it) => acc + (it.unitPrice ?? 0) * it.quantity, 0);
        const servicesSubtotal = items
          .filter((it) => it.itemType === 'service')
          .reduce((acc, it) => acc + (it.unitPrice ?? 0) * it.quantity, 0);
        const st = getEffectiveCanonicalStatus(ord);

        return {
          index: ord.batchIndex || idx + 1,
          protocol: ord.protocol,
          vehicleModel: ord.vehicleModel,
          vehicleEngine: ord.vehicleEngine,
          vehicleYear: ord.vehicleYear,
          licensePlate: ord.licensePlate,
          chassis: ord.chassis,
          vehicleInfo: ord.vehicleInfo,
          itemsCount: ord.itemsCount || items.length || 1,
          partsSubtotal,
          servicesSubtotal,
          freightCost: ord.freightCost ?? 0,
          discountAmount: totals.discountAmount,
          finalTotal: getOrderEffectiveTotal(ord),
          statusLabel: CANONICAL_STATUS_METADATA[st].label,
          isCanceled: st === 'cancelado',
        };
      });

      const res = generateBatchSummaryPdf({
        batchCode: batch.batchCode,
        batchLabel: batch.batchLabel,
        createdAt: batch.latestCreatedAt,
        customerName: batch.customerName,
        customerDocument: batch.customerDocument,
        customerContact: batch.orders[0]?.customerContact,
        customerPhone: batch.customerPhone,
        cityState: batch.cityState,
        sellerName: batch.sellerName,
        vehicles,
        companyProfile,
      });

      setBatchFeedback({
        type: 'success',
        message: `Folha de rosto do lote salva (${res.filename}).`,
      });
      setTimeout(() => setBatchFeedback(null), 4000);
    } catch (err) {
      setBatchFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Erro ao gerar o PDF de resumo do lote.',
      });
    }
  };

  const handleSaveFleetClick = async () => {
    if (!onSaveBatchVehiclesToFleet) return;
    setIsSavingFleet(true);
    setBatchFeedback(null);
    try {
      const res = await onSaveBatchVehiclesToFleet(batch);
      setBatchFeedback({
        type: res.ok ? 'success' : 'error',
        message: res.message,
      });
      setTimeout(() => setBatchFeedback(null), 4500);
    } catch (err) {
      setBatchFeedback({
        type: 'error',
        message:
          err instanceof Error && err.message
            ? err.message
            : 'Erro ao salvar veículos na frota do cliente.',
      });
    } finally {
      setIsSavingFleet(false);
    }
  };

  return (
    <article
      data-testid={`batch-order-card-${batch.batchId}`}
      className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden"
    >
      {/* Cabeçalho Consolidado do Atendimento */}
      <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="font-mono text-xs font-bold text-orange-400">
              {batch.batchCode}
            </span>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <h4 className="text-sm sm:text-base font-bold text-white truncate">
              {batch.customerName}
            </h4>
            {batch.batchLabel && (
              <>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span className="text-xs text-slate-300 truncate">
                  {batch.batchLabel}
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1 text-slate-200 font-medium">
              <Truck className="w-3.5 h-3.5 text-orange-400 shrink-0" />
              <span>
                {batch.vehiclesCount}{' '}
                {batch.vehiclesCount === 1 ? 'veículo' : 'veículos'}
              </span>
            </span>
            <span aria-hidden="true">·</span>
            <span>{batch.statusSummaryText}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {batch.itemsTotalCount}{' '}
              {batch.itemsTotalCount === 1 ? 'unidade' : 'unidades'}
            </span>
            {batch.sellerName && (
              <>
                <span aria-hidden="true">·</span>
                <span>Vendedor: {batch.sellerName}</span>
              </>
            )}
            {batch.latestCreatedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span>{batch.latestCreatedAt}</span>
              </>
            )}
            {batch.hasOverdue && !isHistoryMode && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-400 font-medium inline-flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Pendente +24h</span>
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="text-left lg:text-right">
            <div className="text-[11px] text-slate-400">Total do Lote</div>
            <div className="text-base font-bold font-mono tabular-nums text-emerald-400">
              {batch.consolidatedTotal > 0
                ? formatCurrencyBRL(batch.consolidatedTotal)
                : 'A precificar'}
            </div>
          </div>

          <button
            type="button"
            data-testid={`batch-toggle-btn-${batch.batchId}`}
            onClick={onToggleExpand}
            className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>{isExpanded ? 'Recolher veículos' : `Ver ${batch.vehiclesCount} veículos`}</span>
            {isExpanded ? (
              <ChevronUp className="w-4 h-4 text-orange-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-orange-400" />
            )}
          </button>
        </div>
      </div>

      {/* Barra de Ações do Lote */}
      <div className="px-4 sm:px-5 py-2.5 bg-[#0B0F17]/80 border-t border-slate-800/90 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDownloadAllIndividualPdfs()}
            disabled={isDownloadingAllPdfs}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            {isDownloadingAllPdfs ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-400" />
            ) : (
              <Files className="w-3.5 h-3.5 text-orange-400" />
            )}
            <span>Baixar todos os PDFs ({batch.vehiclesCount})</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadSummaryPdf}
            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5 text-sky-400" />
            <span>PDF Resumo do Lote</span>
          </button>

          {batchWhatsAppLink && (
            <a
              href={batchWhatsAppLink}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg bg-emerald-950/70 hover:bg-emerald-900/70 border border-emerald-500/40 text-xs font-semibold text-emerald-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
              <span>WhatsApp do Lote</span>
              <ExternalLink className="w-3 h-3 opacity-70" />
            </a>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onSaveBatchVehiclesToFleet && (
            <button
              type="button"
              onClick={() => void handleSaveFleetClick()}
              disabled={isSavingFleet}
              className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {isSavingFleet ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <BookmarkPlus className="w-3.5 h-3.5 text-emerald-400" />
              )}
              <span>Salvar na frota</span>
            </button>
          )}

          {!isHistoryMode && onAddVehicleToBatch && (
            <button
              type="button"
              data-testid={`batch-add-vehicle-btn-${batch.batchId}`}
              onClick={() => onAddVehicleToBatch(batch)}
              className="px-3 py-1.5 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/40 text-xs font-semibold text-orange-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Adicionar veículo</span>
            </button>
          )}
        </div>
      </div>

      {batchFeedback && (
        <div
          role="status"
          className={`px-4 py-2 border-t text-xs flex items-center gap-2 ${
            batchFeedback.type === 'success'
              ? 'bg-emerald-950/60 border-emerald-500/30 text-emerald-200'
              : 'bg-rose-950/60 border-rose-500/30 text-rose-200'
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{batchFeedback.message}</span>
        </div>
      )}

      {/* Lista Expandida dos Veículos do Lote */}
      {isExpanded && (
        <div className="border-t border-slate-800 divide-y divide-slate-800/80">
          {batch.orders.map((order, idx) => {
            const vIndex = order.batchIndex || idx + 1;
            const status = getEffectiveCanonicalStatus(order);
            const statusMeta = CANONICAL_STATUS_METADATA[status];
            const vehicleTotal = getOrderEffectiveTotal(order);
            const idKey = order.canonicalId || order.solicitacaoId || order.id;
            const hasDraft = Boolean(draftIds?.has(idKey));
            const allowedTransitions = getAllowedTransitionsForStatus(status);

            const techSpecs = [
              order.vehicleEngine ? `Motor ${order.vehicleEngine}` : '',
              order.vehicleYear ? `Ano ${order.vehicleYear}` : '',
              order.licensePlate ? `Placa ${order.licensePlate}` : '',
              order.chassis ? `Chassi ${order.chassis}` : '',
            ]
              .filter(Boolean)
              .join(' · ');

            return (
              <div
                key={order.id}
                data-testid={`batch-vehicle-row-${order.canonicalId || order.id}`}
                className="px-4 sm:px-5 py-3.5 bg-[#0D1320] hover:bg-[#11192B] transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <span className="font-mono font-bold text-orange-400">
                      V{vIndex}
                    </span>
                    <span className="font-mono text-slate-400">
                      {order.protocol}
                    </span>
                    <span aria-hidden="true" className="text-slate-600">
                      ·
                    </span>
                    <span className="text-sm font-semibold text-white truncate">
                      {order.vehicleModel || order.vehicleInfo}
                    </span>
                    <span aria-hidden="true" className="text-slate-600">
                      ·
                    </span>
                    <span
                      className={`font-semibold ${getStatusTextColorClass(status)}`}
                    >
                      {statusMeta.label}
                    </span>
                    {hasDraft && (
                      <>
                        <span aria-hidden="true" className="text-slate-600">
                          ·
                        </span>
                        <span className="text-amber-300 font-medium">
                          Rascunho salvo
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
                    {techSpecs && <span>{techSpecs}</span>}
                    {techSpecs && <span aria-hidden="true">·</span>}
                    <span>
                      {order.items.length}{' '}
                      {order.items.length === 1 ? 'item' : 'itens'} (
                      {order.items
                        .slice(0, 2)
                        .map((it) => `${formatQuantityBr(it.quantity)}x ${it.name}`)
                        .join(', ')}
                      {order.items.length > 2
                        ? ` +${order.items.length - 2}`
                        : ''}
                      )
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <span className="font-mono tabular-nums text-sm font-bold text-emerald-400 min-w-[92px] text-right mr-1">
                    {status === 'cancelado'
                      ? 'Cancelado'
                      : vehicleTotal > 0
                        ? formatCurrencyBRL(vehicleTotal)
                        : 'A cotar'}
                  </span>

                  <button
                    type="button"
                    onClick={() => onOpenQuoteModal(order)}
                    className="px-3 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Calculator className="w-3.5 h-3.5" />
                    <span>Precificar</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      generateQuoteClientPdf(
                        buildQuotePdfInputFromOrder(order, companyProfile)
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                    title="Baixar PDF individual deste veículo"
                  >
                    <FileDown className="w-3.5 h-3.5 text-orange-400" />
                    <span>PDF</span>
                  </button>

                  {onDuplicateOrder && (
                    <button
                      type="button"
                      data-testid={`duplicate-batch-order-btn-${order.id}`}
                      disabled={duplicatingOrderId === order.id}
                      onClick={() => void onDuplicateOrder(order)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center gap-1 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      title="Criar novo orçamento copiando cliente, veículo, peças e preços deste registro"
                    >
                      {duplicatingOrderId === order.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-sky-400" />
                      )}
                      <span>Duplicar</span>
                    </button>
                  )}

                  {onRequestTransitionStatus && allowedTransitions.length > 0 && (
                    <select
                      aria-label={`Alterar status de ${order.protocol}`}
                      value=""
                      onChange={(e) => {
                        const target = e.target.value as CanonicalQuoteStatus;
                        if (target) {
                          onRequestTransitionStatus(order, target);
                        }
                      }}
                      className="px-2 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-slate-200 outline-none focus:border-orange-500 cursor-pointer"
                    >
                      <option value="">Status...</option>
                      {allowedTransitions.map((rule) => (
                        <option key={rule.to} value={rule.to}>
                          {CANONICAL_STATUS_METADATA[rule.to].label}
                        </option>
                      ))}
                    </select>
                  )}

                  {onRequestDeleteOrder && (
                    <button
                      type="button"
                      onClick={() => onRequestDeleteOrder(order)}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 transition-colors cursor-pointer"
                      title="Excluir cotação deste veículo"
                      aria-label={`Excluir ${order.protocol}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </article>
  );
};
