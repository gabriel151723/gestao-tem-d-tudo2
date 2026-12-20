import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCheck2,
  FileCode2,
  FileText,
  Loader2,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  formatCurrencyBRL,
  parseSolicitacaoItems,
  type Order,
  type Product,
} from '../erp/erpLogic';
import type { CustomerItem } from '../erp/customerSupplierRegistrations';
import type { ServiceOrderRecord } from '../erp/serviceOrderModule';
import {
  FISCAL_MODE_LABELS,
  incrementNextFiscalNumber,
  loadFiscalConfig,
  onlyDigits,
  type FiscalConfig,
} from '../erp/fiscalConfigService';
import {
  parseCityUf,
  validateAndBuildNfePayload,
  validateAndBuildNfsePayload,
  type FiscalDocumentKind,
  type FiscalEmissionResult,
  type NfeEmissionInput,
  type NfseEmissionInput,
} from '../erp/focusNfeEngine';
import {
  consultFiscalDocumentViaBackend,
  downloadFiscalArtifact,
  emitNfeViaBackend,
  emitNfseViaBackend,
  getFiscalHistoryForEntity,
  upsertFiscalHistoryEntry,
  type StoredFiscalHistoryEntry,
} from '../erp/fiscalApiClient';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

export interface FiscalEmissionModalProps {
  isOpen: boolean;
  onClose: () => void;
  kind: FiscalDocumentKind;
  order?: Order | null;
  serviceOrder?: ServiceOrderRecord | null;
  catalogProducts?: Product[];
  customers?: CustomerItem[];
  onAuthorized?: (result: FiscalEmissionResult) => void;
  onHistoryUpdated?: () => void;
}

function findMatchingCustomer(
  customers: CustomerItem[],
  name?: string,
  document?: string
): CustomerItem | undefined {
  const targetDoc = onlyDigits(document);
  if (targetDoc.length >= 11) {
    const byDoc = customers.find((c) => onlyDigits(c.document) === targetDoc);
    if (byDoc) return byDoc;
  }
  const targetName = String(name || '').trim().toUpperCase();
  if (targetName.length >= 3) {
    return customers.find(
      (c) => String(c.name || '').trim().toUpperCase() === targetName
    );
  }
  return undefined;
}

function findCatalogProductForLine(
  products: Product[],
  line: { catalogProductId?: string; catalogSku?: string; sku?: string }
): Product | undefined {
  if (line.catalogProductId) {
    const byId = products.find((p) => p.id === line.catalogProductId);
    if (byId) return byId;
  }
  const skuKey = String(line.catalogSku || line.sku || '')
    .trim()
    .toUpperCase();
  if (skuKey) {
    return products.find(
      (p) => String(p.sku || '').trim().toUpperCase() === skuKey
    );
  }
  return undefined;
}

const STATUS_BADGE_STYLES: Record<
  FiscalEmissionResult['status'],
  { label: string; className: string }
> = {
  autorizado: {
    label: 'Autorizado SEFAZ',
    className:
      'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
  },
  processando_autorizacao: {
    label: 'Em Processamento',
    className: 'bg-sky-500/15 border-sky-500/40 text-sky-300',
  },
  rejeitado: {
    label: 'Rejeitado',
    className: 'bg-rose-500/15 border-rose-500/40 text-rose-300',
  },
  erro_autorizacao: {
    label: 'Erro de Autorização',
    className: 'bg-rose-500/15 border-rose-500/40 text-rose-300',
  },
  cancelado: {
    label: 'Cancelado',
    className: 'bg-slate-700/60 border-slate-600 text-slate-300',
  },
};

export const FiscalEmissionModal: React.FC<FiscalEmissionModalProps> = ({
  isOpen,
  onClose,
  kind,
  order,
  serviceOrder,
  catalogProducts = [],
  customers = [],
  onAuthorized,
  onHistoryUpdated,
}) => {
  const [config, setConfig] = useState<FiscalConfig>(() => loadFiscalConfig());
  const [additionalInfo, setAdditionalInfo] = useState('');
  const [isEmitting, setIsEmitting] = useState(false);
  const [consultingRef, setConsultingRef] = useState<string | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<FiscalEmissionResult | null>(
    null
  );
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [history, setHistory] = useState<StoredFiscalHistoryEntry[]>([]);

  const entityType: 'order' | 'service_order' = order
    ? 'order'
    : 'service_order';
  const entityId = order
    ? order.canonicalId || order.id || ''
    : serviceOrder?.id || '';
  const entityLabel = order
    ? order.protocol || order.id || 'Pedido'
    : serviceOrder?.osNumber || 'OS';

  const dialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen,
    onClose: () => {
      if (!isEmitting) onClose();
    },
    disableEscape: isEmitting,
  });

  useEffect(() => {
    if (!isOpen) return;
    setConfig(loadFiscalConfig());
    setLastResult(null);
    setErrorBanner(null);
    setAdditionalInfo('');
    if (entityId) {
      setHistory(getFiscalHistoryForEntity(entityType, entityId));
    } else {
      setHistory([]);
    }
  }, [isOpen, entityType, entityId]);

  const nfeInput: NfeEmissionInput | null = useMemo(() => {
    if (kind !== 'nfe') return null;

    if (order) {
      const matchedCustomer = findMatchingCustomer(
        customers,
        order.customerName,
        order.customerDocument
      );
      const effectiveItems =
        order.items.length === 1 && order.items[0].name.includes('|')
          ? parseSolicitacaoItems(
              order.items[0].name,
              undefined,
              order.items[0].unitPrice ?? 0
            )
          : order.items;

      const partItems = effectiveItems.filter((it) => it.itemType !== 'service');
      const { city, uf } = parseCityUf(
        order.cityState || matchedCustomer?.cityState,
        config.municipio,
        config.uf
      );

      const mappedItems = partItems.map((it) => {
        const catProd = findCatalogProductForLine(catalogProducts, it);
        return {
          sku: it.catalogSku || it.sku,
          description: it.name,
          quantity: Number(it.quantity) || 1,
          unitPrice: Number(it.unitPrice ?? catProd?.referencePrice ?? 0),
          unit: catProd?.fiscalUnit || 'UN',
          ncm: catProd?.ncm || '',
          cest: catProd?.cest || '',
          cfop:
            order.operationCfop ||
            catProd?.defaultCfop ||
            (uf !== config.uf
              ? config.defaultCfopInterstate
              : config.defaultCfopInternal),
          csosn: catProd?.defaultCsosn || config.defaultCsosn,
          icmsOrigem: catProd?.fiscalOrigin || '0',
        };
      });

      const partsGross = mappedItems.reduce(
        (acc, it) => acc + it.quantity * it.unitPrice,
        0
      );
      const discountPct = Number(order.discountPercent || 0);
      const discountVal =
        discountPct > 0 ? Number(((partsGross * discountPct) / 100).toFixed(2)) : 0;

      return {
        orderId: order.canonicalId || order.id,
        protocol: order.protocol,
        naturezaOperacao:
          order.operationNatureDescription || config.defaultNaturezaOperacao,
        customer: {
          name: order.customerName,
          document: order.customerDocument || matchedCustomer?.document || '',
          stateRegistration: matchedCustomer?.stateRegistration || '',
          phone: order.customerPhone || matchedCustomer?.phone || '',
          address: order.customerAddress || matchedCustomer?.address || '',
          neighborhood:
            order.customerNeighborhood || matchedCustomer?.neighborhood || '',
          city,
          uf,
          zipCode: order.customerZipCode || matchedCustomer?.zipCode || '',
        },
        items: mappedItems,
        freightCost: Number(order.freightCost || 0),
        discountValue: discountVal,
        paymentTerms: order.paymentTerms,
        additionalInfo: additionalInfo.trim() || undefined,
        fiscalConfig: config,
      };
    }

    if (serviceOrder) {
      const matchedCustomer = findMatchingCustomer(
        customers,
        serviceOrder.customerName,
        serviceOrder.customerDocument
      );
      const partItems = (serviceOrder.items || []).filter(
        (it) => it.itemType === 'part'
      );
      const { city, uf } = parseCityUf(
        serviceOrder.cityState || matchedCustomer?.cityState,
        config.municipio,
        config.uf
      );

      const mappedItems = partItems.map((it) => {
        const catProd = findCatalogProductForLine(catalogProducts, {
          catalogProductId: it.catalogProductId,
          sku: it.sku,
        });
        return {
          sku: it.sku || catProd?.sku,
          description: it.description,
          quantity: Number(it.quantity) || 1,
          unitPrice: Number(it.unitPrice ?? catProd?.referencePrice ?? 0),
          unit: catProd?.fiscalUnit || 'UN',
          ncm: catProd?.ncm || '',
          cest: catProd?.cest || '',
          cfop:
            catProd?.defaultCfop ||
            (uf !== config.uf
              ? config.defaultCfopInterstate
              : config.defaultCfopInternal),
          csosn: catProd?.defaultCsosn || config.defaultCsosn,
          icmsOrigem: catProd?.fiscalOrigin || '0',
        };
      });

      const partsGross = mappedItems.reduce(
        (acc, it) => acc + it.quantity * it.unitPrice,
        0
      );
      const servicesGross = (serviceOrder.items || [])
        .filter((it) => it.itemType === 'service')
        .reduce((acc, it) => acc + (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0), 0);
      const totalGross = partsGross + servicesGross;
      const totalDiscount = Number(serviceOrder.discountValue || 0);
      const proportionalPartDiscount =
        totalGross > 0 && totalDiscount > 0
          ? Number(((totalDiscount * partsGross) / totalGross).toFixed(2))
          : 0;

      const vehicleNote = [
        `OS Oficina: ${serviceOrder.osNumber}`,
        serviceOrder.vehicleModel,
        serviceOrder.vehiclePlate ? `Placa ${serviceOrder.vehiclePlate}` : '',
        additionalInfo.trim(),
      ]
        .filter(Boolean)
        .join(' · ');

      return {
        orderId: serviceOrder.id,
        protocol: serviceOrder.osNumber,
        naturezaOperacao: config.defaultNaturezaOperacao,
        customer: {
          name: serviceOrder.customerName,
          document:
            serviceOrder.customerDocument || matchedCustomer?.document || '',
          stateRegistration: matchedCustomer?.stateRegistration || '',
          phone: serviceOrder.customerPhone || matchedCustomer?.phone || '',
          address:
            serviceOrder.customerAddress || matchedCustomer?.address || '',
          neighborhood:
            serviceOrder.customerNeighborhood ||
            matchedCustomer?.neighborhood ||
            '',
          city,
          uf,
          zipCode:
            serviceOrder.customerZipCode || matchedCustomer?.zipCode || '',
        },
        items: mappedItems,
        freightCost: 0,
        discountValue: proportionalPartDiscount,
        paymentTerms: 'PIX',
        additionalInfo: vehicleNote || undefined,
        fiscalConfig: config,
      };
    }

    return null;
  }, [kind, order, serviceOrder, customers, catalogProducts, config, additionalInfo]);

  const nfseInput: NfseEmissionInput | null = useMemo(() => {
    if (kind !== 'nfse') return null;

    if (serviceOrder) {
      const matchedCustomer = findMatchingCustomer(
        customers,
        serviceOrder.customerName,
        serviceOrder.customerDocument
      );
      const { city, uf } = parseCityUf(
        serviceOrder.cityState || matchedCustomer?.cityState,
        config.municipio,
        config.uf
      );
      const serviceLines = (serviceOrder.items || [])
        .filter((it) => it.itemType === 'service')
        .map((it) => ({
          description: it.description,
          quantity: Number(it.quantity) || 1,
          unitPrice: Number(it.unitPrice) || 0,
        }));

      const servicesGross = serviceLines.reduce(
        (acc, it) => acc + it.quantity * it.unitPrice,
        0
      );
      const partsGross = (serviceOrder.items || [])
        .filter((it) => it.itemType === 'part')
        .reduce((acc, it) => acc + (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0), 0);
      const totalGross = partsGross + servicesGross;
      const totalDiscount = Number(serviceOrder.discountValue || 0);
      const proportionalServiceDiscount =
        totalGross > 0 && totalDiscount > 0
          ? Number(((totalDiscount * servicesGross) / totalGross).toFixed(2))
          : 0;

      return {
        serviceOrderId: serviceOrder.id,
        osNumber: serviceOrder.osNumber,
        customer: {
          name: serviceOrder.customerName,
          document:
            serviceOrder.customerDocument || matchedCustomer?.document || '',
          phone: serviceOrder.customerPhone || matchedCustomer?.phone || '',
          address:
            serviceOrder.customerAddress || matchedCustomer?.address || '',
          neighborhood:
            serviceOrder.customerNeighborhood ||
            matchedCustomer?.neighborhood ||
            '',
          city,
          uf,
          zipCode:
            serviceOrder.customerZipCode || matchedCustomer?.zipCode || '',
        },
        serviceItems: serviceLines,
        discountValue: proportionalServiceDiscount,
        vehicleSummary: [
          serviceOrder.vehicleModel,
          serviceOrder.vehiclePlate ? `Placa ${serviceOrder.vehiclePlate}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
        additionalInfo: additionalInfo.trim() || undefined,
        fiscalConfig: config,
      };
    }

    if (order) {
      const matchedCustomer = findMatchingCustomer(
        customers,
        order.customerName,
        order.customerDocument
      );
      const effectiveItems =
        order.items.length === 1 && order.items[0].name.includes('|')
          ? parseSolicitacaoItems(
              order.items[0].name,
              undefined,
              order.items[0].unitPrice ?? 0
            )
          : order.items;
      const serviceLines = effectiveItems
        .filter((it) => it.itemType === 'service')
        .map((it) => ({
          description: it.name,
          quantity: Number(it.quantity) || 1,
          unitPrice: Number(it.unitPrice) || 0,
        }));
      const servicesGross = serviceLines.reduce(
        (acc, it) => acc + it.quantity * it.unitPrice,
        0
      );
      const discountPct = Number(order.discountPercent || 0);
      const discountVal =
        discountPct > 0
          ? Number(((servicesGross * discountPct) / 100).toFixed(2))
          : 0;
      const { city, uf } = parseCityUf(
        order.cityState || matchedCustomer?.cityState,
        config.municipio,
        config.uf
      );

      return {
        serviceOrderId: order.canonicalId || order.id,
        osNumber: order.protocol || order.id,
        customer: {
          name: order.customerName,
          document: order.customerDocument || matchedCustomer?.document || '',
          phone: order.customerPhone || matchedCustomer?.phone || '',
          address: order.customerAddress || matchedCustomer?.address || '',
          neighborhood:
            order.customerNeighborhood || matchedCustomer?.neighborhood || '',
          city,
          uf,
          zipCode: order.customerZipCode || matchedCustomer?.zipCode || '',
        },
        serviceItems: serviceLines,
        discountValue: discountVal,
        vehicleSummary: order.vehicleInfo || undefined,
        additionalInfo: additionalInfo.trim() || undefined,
        fiscalConfig: config,
      };
    }

    return null;
  }, [kind, order, serviceOrder, customers, config, additionalInfo]);

  const preflight = useMemo(() => {
    if (kind === 'nfe' && nfeInput) {
      return validateAndBuildNfePayload(nfeInput);
    }
    if (kind === 'nfse' && nfseInput) {
      return validateAndBuildNfsePayload(nfseInput);
    }
    return null;
  }, [kind, nfeInput, nfseInput]);

  if (!isOpen) return null;

  const persistHistoryFromResult = (res: FiscalEmissionResult) => {
    const customerName =
      kind === 'nfe' ? nfeInput?.customer.name : nfseInput?.customer.name;
    const customerDocument =
      kind === 'nfe'
        ? nfeInput?.customer.document
        : nfseInput?.customer.document;
    const entry: StoredFiscalHistoryEntry = {
      ref: res.ref,
      entityType,
      entityId,
      entityLabel,
      customerName: customerName || undefined,
      customerDocument: customerDocument || undefined,
      kind: res.kind,
      mode: res.mode,
      status: res.status,
      statusSefaz: res.statusSefaz,
      mensagemSefaz: res.mensagemSefaz,
      numero: res.numero,
      serie: res.serie,
      chaveAcesso: res.chaveAcesso,
      codigoVerificacao: res.codigoVerificacao,
      protocolo: res.protocolo,
      dataEmissao: res.dataEmissao,
      valorTotal: res.valorTotal,
      xmlUrl: res.xmlUrl,
      danfeUrl: res.danfeUrl,
      updatedAt: new Date().toISOString(),
    };
    upsertFiscalHistoryEntry(entry);
    setHistory(getFiscalHistoryForEntity(entityType, entityId));
    onHistoryUpdated?.();
  };

  const handleEmit = async () => {
    setErrorBanner(null);
    setLastResult(null);
    setIsEmitting(true);
    try {
      const uniqueRef = `${kind.toUpperCase()}-${entityLabel.replace(/[^A-Za-z0-9]/g, '')}-${Date.now()
        .toString()
        .slice(-6)}`;

      const result =
        kind === 'nfe' && nfeInput
          ? await emitNfeViaBackend({ ...nfeInput, ref: uniqueRef })
          : kind === 'nfse' && nfseInput
            ? await emitNfseViaBackend({ ...nfseInput, ref: uniqueRef })
            : null;

      if (!result) {
        setErrorBanner('Registro de origem inválido para emissão fiscal.');
        return;
      }

      setLastResult(result);
      persistHistoryFromResult(result);

      if (result.ok) {
        const incremented = incrementNextFiscalNumber(kind, config);
        setConfig(incremented);
        if (result.status === 'autorizado') {
          onAuthorized?.(result);
        }
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : 'Erro de comunicação com o servidor fiscal.'
      );
    } finally {
      setIsEmitting(false);
    }
  };

  const handleConsult = async (entry: StoredFiscalHistoryEntry) => {
    setErrorBanner(null);
    setConsultingRef(entry.ref);
    try {
      const res = await consultFiscalDocumentViaBackend({
        ref: entry.ref,
        kind: entry.kind,
        mode: entry.mode,
      });
      const merged: FiscalEmissionResult = {
        ...res,
        numero: res.numero || entry.numero,
        serie: res.serie || entry.serie,
        valorTotal: res.valorTotal > 0 ? res.valorTotal : entry.valorTotal,
        dataEmissao: res.dataEmissao || entry.dataEmissao,
        chaveAcesso: res.chaveAcesso || entry.chaveAcesso,
        protocolo: res.protocolo || entry.protocolo,
        xmlUrl: res.xmlUrl || entry.xmlUrl,
        danfeUrl: res.danfeUrl || entry.danfeUrl,
      };
      setLastResult(merged);
      persistHistoryFromResult(merged);
      if (merged.status === 'autorizado' && entry.status !== 'autorizado') {
        onAuthorized?.(merged);
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : `Não foi possível consultar o status da referência ${entry.ref}.`
      );
    } finally {
      setConsultingRef(null);
    }
  };

  const handleDownload = async (
    entry: StoredFiscalHistoryEntry,
    format: 'xml' | 'danfe'
  ) => {
    const url = format === 'xml' ? entry.xmlUrl : entry.danfeUrl;
    if (!url) {
      setErrorBanner(
        format === 'xml'
          ? 'Link do XML ainda não disponível para esta emissão.'
          : 'Link do DANFE/NFS-e ainda não disponível para esta emissão.'
      );
      return;
    }
    const key = `${entry.ref}:${format}`;
    setDownloadingKey(key);
    setErrorBanner(null);
    try {
      const danfeExt =
        entry.kind === 'nfe' && entry.mode !== 'simulacao_sandbox'
          ? 'pdf'
          : 'html';
      await downloadFiscalArtifact({
        url,
        filename:
          format === 'xml'
            ? `${entry.kind.toUpperCase()}-${entry.numero || entry.ref}.xml`
            : `${entry.kind === 'nfse' ? 'NFSE' : 'DANFE'}-${entry.numero || entry.ref}.${danfeExt}`,
      });
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : 'Não foi possível baixar o arquivo fiscal.'
      );
    } finally {
      setDownloadingKey(null);
    }
  };

  const isPreflightValid = Boolean(preflight && preflight.ok);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fiscal-emission-modal-title"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        data-testid="fiscal-emission-modal"
        className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-[#111827] border border-slate-700 rounded-2xl shadow-2xl flex flex-col"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-start justify-between gap-4 sticky top-0 bg-[#111827] z-10">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 flex items-center justify-center shrink-0">
              <FileCheck2 className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="fiscal-emission-modal-title"
                className="text-base font-bold text-white"
              >
                {kind === 'nfe'
                  ? `Emissão NF-e Modelo 55 — ${entityLabel}`
                  : `Emissão NFS-e Salvador/BA — ${entityLabel}`}
              </h2>
              <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-slate-400">
                <span>
                  Emitente: <strong className="text-slate-200">{config.cnpj}</strong>
                </span>
                <span>&middot;</span>
                <span
                  data-testid="fiscal-modal-mode-badge"
                  className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                    config.mode === 'producao'
                      ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                      : config.mode === 'homologacao'
                        ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                        : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                  }`}
                >
                  {FISCAL_MODE_LABELS[config.mode]}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isEmitting}
            aria-label="Fechar modal fiscal"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Resumo do Destinatário/Tomador e Valores */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-3.5">
              <span className="text-slate-400 block mb-1">
                {kind === 'nfe' ? 'Destinatário' : 'Tomador do Serviço'}
              </span>
              <p className="font-bold text-white truncate">
                {kind === 'nfe'
                  ? nfeInput?.customer.name
                  : nfseInput?.customer.name}
              </p>
              <p className="font-mono text-slate-300 mt-0.5">
                Doc:{' '}
                {(kind === 'nfe'
                  ? nfeInput?.customer.document
                  : nfseInput?.customer.document) || 'Não informado'}
              </p>
            </div>

            <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-3.5">
              <span className="text-slate-400 block mb-1">
                Numeração / Regime
              </span>
              <p className="font-bold text-white font-mono">
                {kind === 'nfe'
                  ? `Série ${config.nfeSeries} · Nº ${config.nextNfeNumber}`
                  : `RPS Série ${config.nfseSeriesRps} · Nº ${config.nextRpsNumber}`}
              </p>
              <p className="text-slate-300 mt-0.5">
                {kind === 'nfe'
                  ? `CRT ${config.crt} · CFOP ${config.defaultCfopInternal}/${config.defaultCfopSt}`
                  : `LC 116 ${config.nfseServiceCode} · ISS ${config.nfseIssRate}% (Salvador)`}
              </p>
            </div>

            <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-3.5">
              <span className="text-slate-400 block mb-1">
                Total da Nota Fiscal
              </span>
              <p className="text-lg font-bold font-mono text-emerald-400 tabular-nums">
                {preflight && preflight.ok
                  ? formatCurrencyBRL(
                      kind === 'nfe'
                        ? (preflight.payload as { valor_total: number }).valor_total
                        : (
                            preflight.payload as {
                              servico: { valor_servicos: number };
                            }
                          ).servico.valor_servicos
                    )
                  : 'Validação pendente'}
              </p>
              <p className="text-slate-400 mt-0.5">
                {kind === 'nfe'
                  ? `${nfeInput?.items.length || 0} item(ns) de peça`
                  : `${nfseInput?.serviceItems.length || 0} item(ns) de serviço`}
              </p>
            </div>
          </div>

          {/* Checklist Pré-Emissão (Bloqueios Obrigatórios) */}
          {preflight && !preflight.ok ? (
            <div
              role="alert"
              data-testid="fiscal-preflight-errors"
              className="bg-rose-950/50 border border-rose-500/40 rounded-xl p-4 space-y-2"
            >
              <div className="flex items-center gap-2 text-xs font-bold text-rose-300">
                <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  Emissão bloqueada — corrija {preflight.errors.length} pendência(s) fiscal(is) no cadastro antes de transmitir:
                </span>
              </div>
              <ul className="list-disc pl-5 space-y-1 text-xs text-rose-200">
                {preflight.errors.map((err, i) => (
                  <li key={`${err.field}-${i}`}>{err.message}</li>
                ))}
              </ul>
            </div>
          ) : (
            <div
              data-testid="fiscal-preflight-ok"
              className="bg-emerald-950/40 border border-emerald-500/40 rounded-xl px-4 py-3 text-xs text-emerald-200 flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <span>
                Validação fiscal prévia aprovada (CPF/CNPJ, NCM, CFOP e totais prontos para transmissão à Focus NFe).
              </span>
            </div>
          )}

          {/* Tabela resumida dos itens fiscais */}
          {kind === 'nfe' && nfeInput && nfeInput.items.length > 0 && (
            <div className="border border-slate-800 rounded-xl overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#0B0F17] text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2">SKU</th>
                    <th className="px-3 py-2">Peça / Descrição</th>
                    <th className="px-3 py-2">NCM</th>
                    <th className="px-3 py-2">CFOP</th>
                    <th className="px-3 py-2">CSOSN</th>
                    <th className="px-3 py-2 text-right">Qtd</th>
                    <th className="px-3 py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 text-slate-200">
                  {nfeInput.items.map((it, idx) => {
                    const ncmOk = /^\d{8}$/.test(onlyDigits(it.ncm));
                    return (
                      <tr key={`${it.sku}-${idx}`}>
                        <td className="px-3 py-2 font-mono text-[11px]">{it.sku}</td>
                        <td className="px-3 py-2 max-w-[240px] truncate">{it.description}</td>
                        <td
                          className={`px-3 py-2 font-mono ${
                            ncmOk ? 'text-emerald-400' : 'text-rose-400 font-bold'
                          }`}
                        >
                          {it.ncm || 'AUSENTE'}
                        </td>
                        <td className="px-3 py-2 font-mono">{it.cfop}</td>
                        <td className="px-3 py-2 font-mono">{it.csosn}</td>
                        <td className="px-3 py-2 text-right font-mono">{it.quantity}</td>
                        <td className="px-3 py-2 text-right font-mono">
                          {formatCurrencyBRL(it.quantity * it.unitPrice)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {kind === 'nfse' && nfseInput && nfseInput.serviceItems.length > 0 && (
            <div className="border border-slate-800 rounded-xl overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#0B0F17] text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2">Serviço / Mão de Obra</th>
                    <th className="px-3 py-2">LC 116</th>
                    <th className="px-3 py-2 text-right">Qtd</th>
                    <th className="px-3 py-2 text-right">V. Unit.</th>
                    <th className="px-3 py-2 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 text-slate-200">
                  {nfseInput.serviceItems.map((it, idx) => (
                    <tr key={`srv-${idx}`}>
                      <td className="px-3 py-2">{it.description}</td>
                      <td className="px-3 py-2 font-mono">{config.nfseServiceCode}</td>
                      <td className="px-3 py-2 text-right font-mono">{it.quantity}</td>
                      <td className="px-3 py-2 text-right font-mono">
                        {formatCurrencyBRL(it.unitPrice)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">
                        {formatCurrencyBRL(it.quantity * it.unitPrice)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Informações adicionais pontuais */}
          <div>
            <label
              htmlFor="fiscal-modal-additional-info"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              Observação Complementar desta Nota (opcional)
            </label>
            <input
              id="fiscal-modal-additional-info"
              type="text"
              value={additionalInfo}
              onChange={(e) => setAdditionalInfo(e.target.value)}
              placeholder="Ex.: Veículo placa ABC1D23 · Garantia de 90 dias conforme OS"
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
            />
          </div>

          {errorBanner && (
            <div
              role="alert"
              className="bg-rose-950/60 border border-rose-500/40 rounded-lg px-3.5 py-2.5 text-xs text-rose-100 flex items-start justify-between gap-2"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{errorBanner}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                aria-label="Fechar mensagem de erro"
                className="text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Resultado da Última Transmissão */}
          {lastResult && (
            <div
              data-testid="fiscal-emission-result-card"
              className={`rounded-xl border p-4 space-y-2 text-xs ${
                lastResult.status === 'processando_autorizacao'
                  ? 'bg-sky-950/40 border-sky-500/40 text-sky-100'
                  : lastResult.ok
                    ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-100'
                    : 'bg-rose-950/50 border-rose-500/40 text-rose-100'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-sm">
                  {lastResult.status === 'processando_autorizacao'
                    ? `${lastResult.kind.toUpperCase()} Nº ${lastResult.numero || '-'} — Em Processamento na SEFAZ`
                    : lastResult.ok
                      ? `${lastResult.kind.toUpperCase()} Nº ${lastResult.numero} — ${STATUS_BADGE_STYLES[lastResult.status].label}`
                      : `Falha / Rejeição (${lastResult.statusSefaz})`}
                </strong>
                <span className="font-mono text-[11px] opacity-80">
                  Ref: {lastResult.ref}
                </span>
              </div>
              <p>{lastResult.mensagemSefaz}</p>
              {lastResult.chaveAcesso && (
                <p className="font-mono text-[11px] break-all">
                  Chave de Acesso: <strong>{lastResult.chaveAcesso}</strong>
                </p>
              )}
              {lastResult.codigoVerificacao && (
                <p className="font-mono text-[11px]">
                  Código de Verificação:{' '}
                  <strong>{lastResult.codigoVerificacao}</strong>
                </p>
              )}
              {lastResult.protocolo && (
                <p className="font-mono text-[11px]">
                  Protocolo: <strong>{lastResult.protocolo}</strong>
                </p>
              )}
              {lastResult.status === 'processando_autorizacao' && (
                <div className="pt-1">
                  <button
                    type="button"
                    disabled={consultingRef === lastResult.ref}
                    onClick={() => {
                      const existing = history.find(
                        (h) => h.ref === lastResult.ref
                      );
                      void handleConsult(
                        existing || {
                          ref: lastResult.ref,
                          entityType,
                          entityId,
                          entityLabel,
                          kind: lastResult.kind,
                          mode: lastResult.mode,
                          status: lastResult.status,
                          statusSefaz: lastResult.statusSefaz,
                          mensagemSefaz: lastResult.mensagemSefaz,
                          numero: lastResult.numero,
                          serie: lastResult.serie,
                          chaveAcesso: lastResult.chaveAcesso,
                          codigoVerificacao: lastResult.codigoVerificacao,
                          protocolo: lastResult.protocolo,
                          dataEmissao: lastResult.dataEmissao,
                          valorTotal: lastResult.valorTotal,
                          xmlUrl: lastResult.xmlUrl,
                          danfeUrl: lastResult.danfeUrl,
                          updatedAt: new Date().toISOString(),
                        }
                      );
                    }}
                    className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${consultingRef === lastResult.ref ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>Consultar Status na SEFAZ Agora</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Botão de Emissão */}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isEmitting}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              Fechar
            </button>

            <button
              type="button"
              data-testid="fiscal-emit-submit-btn"
              disabled={!isPreflightValid || isEmitting}
              onClick={() => void handleEmit()}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white font-bold text-xs inline-flex items-center gap-2 cursor-pointer"
            >
              {isEmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <FileCheck2 className="w-4 h-4" aria-hidden="true" />
              )}
              <span>
                {isEmitting
                  ? 'Transmitindo ao Servidor Fiscal...'
                  : kind === 'nfe'
                    ? 'Emitir NF-e (Modelo 55)'
                    : 'Emitir NFS-e (Salvador/BA)'}
              </span>
            </button>
          </div>

          {/* Histórico de Emissões / Acompanhamento SEFAZ deste Pedido ou OS */}
          <div className="space-y-2.5 pt-2 border-t border-slate-800">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wide">
              Histórico de Emissões e Documentos ({history.length})
            </h3>

            {history.length === 0 ? (
              <p className="text-xs text-slate-500 bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                Nenhuma nota transmitida ainda para este registro.
              </p>
            ) : (
              <div className="space-y-2">
                {history.map((entry) => {
                  const badge = STATUS_BADGE_STYLES[entry.status];
                  const isConsulting = consultingRef === entry.ref;
                  return (
                    <div
                      key={entry.ref}
                      data-testid={`fiscal-history-row-${entry.ref}`}
                      className="bg-[#0B0F17] border border-slate-800 rounded-xl p-3.5 space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-white font-mono">
                            {entry.kind.toUpperCase()} {entry.numero ? `Nº ${entry.numero}` : ''}{' '}
                            {entry.serie ? `(Série ${entry.serie})` : ''}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            {FISCAL_MODE_LABELS[entry.mode]}
                          </span>
                        </div>
                        <span className="font-mono text-slate-300">
                          {formatCurrencyBRL(entry.valorTotal)}
                        </span>
                      </div>

                      <p className="text-slate-300">{entry.mensagemSefaz}</p>

                      {entry.chaveAcesso && (
                        <p className="font-mono text-[11px] text-slate-400 break-all">
                          Chave: {entry.chaveAcesso}
                        </p>
                      )}
                      {entry.codigoVerificacao && (
                        <p className="font-mono text-[11px] text-slate-400">
                          Verificação: {entry.codigoVerificacao}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isConsulting}
                          onClick={() => void handleConsult(entry)}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 text-sky-400 ${isConsulting ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          <span>Consultar SEFAZ</span>
                        </button>

                        {entry.xmlUrl && (
                          <button
                            type="button"
                            disabled={downloadingKey === `${entry.ref}:xml`}
                            onClick={() => void handleDownload(entry, 'xml')}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            {downloadingKey === `${entry.ref}:xml` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <FileCode2 className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                            )}
                            <span>Baixar XML</span>
                          </button>
                        )}

                        {entry.danfeUrl && (
                          <button
                            type="button"
                            disabled={downloadingKey === `${entry.ref}:danfe`}
                            onClick={() => void handleDownload(entry, 'danfe')}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            {downloadingKey === `${entry.ref}:danfe` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : entry.kind === 'nfse' ? (
                              <FileText className="w-3.5 h-3.5 text-orange-400" aria-hidden="true" />
                            ) : (
                              <Download className="w-3.5 h-3.5 text-orange-400" aria-hidden="true" />
                            )}
                            <span>
                              {entry.kind === 'nfse'
                                ? 'Baixar NFS-e'
                                : 'Baixar DANFE'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
