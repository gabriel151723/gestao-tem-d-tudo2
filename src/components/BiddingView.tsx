import React, { useMemo, useState } from 'react';
import {
  Landmark,
  FileCheck2,
  Plus,
  Search,
  FileText,
  Pencil,
  Trash2,
  X,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  ShoppingCart,
  Calendar,
  Building2,
  ClipboardList,
  Sparkles,
  Package,
  Wrench,
  Clock,
  ChevronDown,
  ChevronUp,
  Bell,
  BellRing,
  Download,
  Globe,
  Loader2,
  Link2,
} from 'lucide-react';
import {
  formatCurrencyBRL,
  MIN_LINE_QUANTITY,
  type Product,
} from '../erp/erpLogic';
import { parseFlexibleQuantity } from '../erp/numericInputUtils';
import { DecimalNumericInput } from './DecimalNumericInput';
import type { CompanyProfile, ServiceItem } from '../erp/serviceCatalog';
import {
  CUSTOMER_TYPE_LABELS,
  type CustomerItem,
} from '../erp/customerSupplierRegistrations';
import {
  BID_MODALITY_LABELS,
  BID_STATUS_LABELS,
  BID_STATUS_ORDER,
  MAX_BID_ITEMS,
  calculateBidFinancials,
  formatIsoDateToPtBr,
  generateBidLineId,
  getCertificateExpiryStatus,
  getDeliveryDeadlineStatus,
  isTerminalBidStatus,
  validateCertificateDraft,
  validatePublicBidDraft,
  type BidLineItem,
  type BidModality,
  type BidStatus,
  type CompanyCertificateItem,
  type PublicBidItem,
} from '../erp/biddingModule';
import { generateBidProposalPdf } from '../erp/biddingPdfGenerator';
import { getTodayIsoDate } from '../erp/financialModule';
import {
  formatCfopInput,
  inferOperationDirectionFromCfop,
  normalizeRegistrationDocId,
  type OperationNatureItem,
  type OperationNatureType,
} from '../erp/auxiliaryRegistrations';
import {
  BRAZIL_UF_LIST,
  fetchPncpItemsForSummary,
  fetchPncpProcurementByIdentifier,
  formatPncpClosingDateTimePtBr,
  searchOpenPncpProcurements,
  type PncpImportedProcurement,
  type PncpSearchSummaryItem,
} from '../erp/pncpClient';
import {
  DEFAULT_BROWSER_NOTIFICATION_SETTINGS,
  dispatchBiddingAndCertificateNotifications,
  evaluateBiddingAndCertificateAlerts,
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  type BrowserNotificationSettings,
} from '../erp/browserNotifications';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import { CnpjLookupField } from './BrazilLookupInputs';
import { UnifiedCatalogSmartSearch } from './UnifiedCatalogSmartSearch';
import { BiddingGoogleCalendarPanel } from './BiddingGoogleCalendarPanel';

export interface BiddingViewProps {
  bids: PublicBidItem[];
  certificates: CompanyCertificateItem[];
  customers: CustomerItem[];
  products: Product[];
  services: ServiceItem[];
  companyProfile: CompanyProfile;
  operationNatures?: OperationNatureItem[];
  onSaveBid: (bid: PublicBidItem, isNew: boolean) => Promise<void> | void;
  onUpdateBidStatus: (bidId: string, nextStatus: BidStatus) => Promise<void> | void;
  onDeleteBid: (bidId: string) => Promise<void> | void;
  onCreateOrderFromBid: (bid: PublicBidItem) => Promise<{ ok: boolean; orderId?: string; message?: string }>;
  onOpenOrdersTab: (linkedOrderId?: string) => void;
  onSaveCertificate: (cert: CompanyCertificateItem, isNew: boolean) => Promise<void> | void;
  onToggleCertificateActive: (certId: string) => Promise<void> | void;
  onDeleteCertificate: (certId: string) => Promise<void> | void;
  onSeedSuggestedCertificates: () => Promise<number> | number;
  browserNotificationSettings?: BrowserNotificationSettings;
  onUpdateBrowserNotificationSettings?: (next: BrowserNotificationSettings) => void;
}

type BiddingSubTab = 'bids' | 'certificates' | 'calendar';
type PncpModalTab = 'direct' | 'search';

interface BidFormState {
  id: string;
  processNumber: string;
  modality: BidModality;
  status: BidStatus;
  uasgOrPortal: string;
  objectSummary: string;
  customerId: string;
  agencyName: string;
  agencyCnpj: string;
  agencyCityState: string;
  agencyContact: string;
  agencyPhone: string;
  sessionDate: string;
  proposalValidityDays: string;
  contractNumber: string;
  contractEndDate: string;
  commitmentNumber: string;
  commitmentDate: string;
  deliveryDeadlineDate: string;
  nfeNumber: string;
  operationNatureId: string;
  operationNatureDescription: string;
  operationCfop: string;
  operationNatureType: OperationNatureType | '';
  paymentForecastDate: string;
  linkedOrderId: string;
  items: BidLineItem[];
  notes: string;
  createdAt: string;
}

interface CertFormState {
  id: string;
  name: string;
  issuer: string;
  certificateNumber: string;
  issueDate: string;
  expiryDate: string;
  portalUrl: string;
  notes: string;
  active: boolean;
  createdAt: string;
}

function isSafeHttpUrl(url?: string): boolean {
  const clean = String(url || '').trim();
  return /^https?:\/\/[^\s]+$/i.test(clean);
}

function getBidStatusAccent(status: BidStatus): string {
  switch (status) {
    case 'captado':
    case 'em_montagem':
      return 'text-slate-300';
    case 'proposta_enviada':
    case 'em_disputa':
      return 'text-sky-400';
    case 'homologado_aguardando_empenho':
      return 'text-amber-400';
    case 'empenhado':
    case 'em_entrega':
      return 'text-orange-400';
    case 'faturado_aguardando_pagamento':
      return 'text-cyan-400';
    case 'pago_concluido':
      return 'text-emerald-400';
    case 'perdido_desclassificado':
    case 'cancelado':
      return 'text-rose-400';
  }
}

function createEmptyBidForm(): BidFormState {
  return {
    id: normalizeRegistrationDocId(`LIC-${Date.now().toString(36).toUpperCase()}`, 'LIC'),
    processNumber: '',
    modality: 'pregao_eletronico',
    status: 'captado',
    uasgOrPortal: '',
    objectSummary: '',
    customerId: '',
    agencyName: '',
    agencyCnpj: '',
    agencyCityState: '',
    agencyContact: '',
    agencyPhone: '',
    sessionDate: '',
    proposalValidityDays: '60',
    contractNumber: '',
    contractEndDate: '',
    commitmentNumber: '',
    commitmentDate: '',
    deliveryDeadlineDate: '',
    nfeNumber: '',
    operationNatureId: '',
    operationNatureDescription: '',
    operationCfop: '',
    operationNatureType: '',
    paymentForecastDate: '',
    linkedOrderId: '',
    items: [],
    notes: '',
    createdAt: new Date().toISOString(),
  };
}

function bidToFormState(bid: PublicBidItem): BidFormState {
  return {
    id: bid.id,
    processNumber: bid.processNumber,
    modality: bid.modality,
    status: bid.status,
    uasgOrPortal: bid.uasgOrPortal || '',
    objectSummary: bid.objectSummary,
    customerId: bid.customerId || '',
    agencyName: bid.agencyName,
    agencyCnpj: bid.agencyCnpj || '',
    agencyCityState: bid.agencyCityState || '',
    agencyContact: bid.agencyContact || '',
    agencyPhone: bid.agencyPhone || '',
    sessionDate: bid.sessionDate || '',
    proposalValidityDays: String(bid.proposalValidityDays || 60),
    contractNumber: bid.contractNumber || '',
    contractEndDate: bid.contractEndDate || '',
    commitmentNumber: bid.commitmentNumber || '',
    commitmentDate: bid.commitmentDate || '',
    deliveryDeadlineDate: bid.deliveryDeadlineDate || '',
    nfeNumber: bid.nfeNumber || '',
    operationNatureId: bid.operationNatureId || '',
    operationNatureDescription: bid.operationNatureDescription || '',
    operationCfop: bid.operationCfop || '',
    operationNatureType: bid.operationNatureType || '',
    paymentForecastDate: bid.paymentForecastDate || '',
    linkedOrderId: bid.linkedOrderId || '',
    items: bid.items.map((item) => ({ ...item })),
    notes: bid.notes || '',
    createdAt: bid.createdAt,
  };
}

function createEmptyCertForm(): CertFormState {
  return {
    id: normalizeRegistrationDocId(`CERT-${Date.now().toString(36).toUpperCase()}`, 'CERT'),
    name: '',
    issuer: '',
    certificateNumber: '',
    issueDate: getTodayIsoDate(),
    expiryDate: '',
    portalUrl: '',
    notes: '',
    active: true,
    createdAt: new Date().toISOString(),
  };
}

function certToFormState(cert: CompanyCertificateItem): CertFormState {
  return {
    id: cert.id,
    name: cert.name,
    issuer: cert.issuer,
    certificateNumber: cert.certificateNumber || '',
    issueDate: cert.issueDate || '',
    expiryDate: cert.expiryDate || '',
    portalUrl: cert.portalUrl || '',
    notes: cert.notes || '',
    active: cert.active,
    createdAt: cert.createdAt,
  };
}

export const BiddingView: React.FC<BiddingViewProps> = ({
  bids,
  certificates,
  customers,
  products,
  services,
  companyProfile,
  operationNatures = [],
  onSaveBid,
  onUpdateBidStatus,
  onDeleteBid,
  onCreateOrderFromBid,
  onOpenOrdersTab,
  onSaveCertificate,
  onToggleCertificateActive,
  onDeleteCertificate,
  onSeedSuggestedCertificates,
  browserNotificationSettings,
  onUpdateBrowserNotificationSettings,
}) => {
  const activeOutboundNatures = useMemo(
    () =>
      operationNatures.filter((n) => {
        if (!n.active) return false;
        const dir = n.direction || inferOperationDirectionFromCfop(n.cfop);
        return dir === 'saida';
      }),
    [operationNatures]
  );
  const [subTab, setSubTab] = useState<BiddingSubTab>('bids');

  // Filtros de licitações
  const [bidSearch, setBidSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | BidStatus>('ALL');
  const [modalityFilter, setModalityFilter] = useState<'ALL' | BidModality>('ALL');

  // Feedback global da tela
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Confirmação de exclusão inline
  const [confirmDeleteBidId, setConfirmDeleteBidId] = useState<string | null>(null);
  const [confirmDeleteCertId, setConfirmDeleteCertId] = useState<string | null>(null);
  const [convertingBidId, setConvertingBidId] = useState<string | null>(null);

  // Modal de Processo / Licitação
  const [bidModalOpen, setBidModalOpen] = useState(false);
  const [editingBidIsNew, setEditingBidIsNew] = useState(true);
  const [bidForm, setBidForm] = useState<BidFormState>(() => createEmptyBidForm());
  const [bidErrors, setBidErrors] = useState<Record<string, string>>({});
  const [savingBid, setSavingBid] = useState(false);
  const [showCatalogPicker, setShowCatalogPicker] = useState(false);

  // Modal de Certidão
  const [certModalOpen, setCertModalOpen] = useState(false);
  const [editingCertIsNew, setEditingCertIsNew] = useState(true);
  const [certForm, setCertForm] = useState<CertFormState>(() => createEmptyCertForm());
  const [certErrors, setCertErrors] = useState<Record<string, string>>({});
  const [savingCert, setSavingCert] = useState(false);

  // Modal de Busca e Importação Automática do PNCP
  const [pncpModalOpen, setPncpModalOpen] = useState(false);
  const [pncpTab, setPncpTab] = useState<PncpModalTab>('search');
  const [pncpDirectInput, setPncpDirectInput] = useState('');
  const [pncpLoading, setPncpLoading] = useState(false);
  const [pncpError, setPncpError] = useState<string | null>(null);
  const [pncpImportedPreview, setPncpImportedPreview] =
    useState<PncpImportedProcurement | null>(null);
  const [pncpSearchUf, setPncpSearchUf] = useState('BA');
  const [pncpSearchModality, setPncpSearchModality] =
    useState<BidModality>('pregao_eletronico');
  const [pncpSearchKeyword, setPncpSearchKeyword] = useState('');
  const [pncpIncludeClosed, setPncpIncludeClosed] = useState(false);
  const [pncpSearchResults, setPncpSearchResults] = useState<
    PncpSearchSummaryItem[]
  >([]);
  const [pncpSearchExecuted, setPncpSearchExecuted] = useState(false);
  const [pncpImportingCode, setPncpImportingCode] = useState<string | null>(null);

  const pncpSearchStats = useMemo(() => {
    let openCount = 0;
    let closedCount = 0;
    for (const item of pncpSearchResults) {
      if (item.isOpen) openCount += 1;
      else closedCount += 1;
    }
    const visible = pncpIncludeClosed
      ? pncpSearchResults
      : pncpSearchResults.filter((item) => item.isOpen);
    return { openCount, closedCount, visible };
  }, [pncpSearchResults, pncpIncludeClosed]);

  // Alertas Nativos no Celular / PC
  const [notifPermission, setNotifPermission] = useState(() =>
    getBrowserNotificationPermission()
  );
  const [dispatchingAlerts, setDispatchingAlerts] = useState(false);
  const effectiveNotifSettings =
    browserNotificationSettings || DEFAULT_BROWSER_NOTIFICATION_SETTINGS;

  const activeAlertsList = useMemo(
    () => evaluateBiddingAndCertificateAlerts(bids, certificates),
    [bids, certificates]
  );

  const bidModalRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: bidModalOpen,
    onClose: () => {
      if (!savingBid) setBidModalOpen(false);
    },
    disableEscape: savingBid,
  });

  const certModalRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: certModalOpen,
    onClose: () => {
      if (!savingCert) setCertModalOpen(false);
    },
    disableEscape: savingCert,
  });

  const pncpModalRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: pncpModalOpen,
    onClose: () => {
      if (!pncpLoading && !pncpImportingCode) setPncpModalOpen(false);
    },
    disableEscape: pncpLoading || Boolean(pncpImportingCode),
  });

  const showNotice = (type: 'success' | 'error', message: string) => {
    setFeedback({ type, message });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, 5500);
  };

  const openPncpModal = (initialTab: PncpModalTab = 'search') => {
    setPncpTab(initialTab);
    setPncpError(null);
    setPncpModalOpen(true);
  };

  const applyPncpProcurementToBidForm = (imported: PncpImportedProcurement) => {
    const empty = createEmptyBidForm();
    // Se já houver órgão público salvo com o mesmo CNPJ, vincula automaticamente
    const cleanDigits = imported.agencyCnpj.replace(/\D/g, '');
    const matchingCustomer = cleanDigits
      ? customers.find(
          (c) => (c.document || '').replace(/\D/g, '') === cleanDigits
        )
      : undefined;

    setBidForm({
      ...empty,
      processNumber: imported.processNumber,
      modality: imported.modality,
      status: 'captado',
      uasgOrPortal: imported.uasgOrPortal,
      objectSummary: imported.objectSummary,
      customerId: matchingCustomer?.id || '',
      agencyName: imported.agencyName,
      agencyCnpj: imported.agencyCnpj,
      agencyCityState:
        imported.agencyCityState || matchingCustomer?.cityState || '',
      agencyContact: matchingCustomer?.contactName || '',
      agencyPhone: matchingCustomer?.phone || '',
      sessionDate: imported.sessionDate,
      items: imported.items,
      notes: `Importado do PNCP (${imported.identifier.canonicalCode}) · Portal: ${imported.portalUrl}`,
    });
    setBidErrors({});
    setEditingBidIsNew(true);
    setShowCatalogPicker(false);
    setPncpModalOpen(false);
    setBidModalOpen(true);
    showNotice(
      'success',
      `Edital ${imported.processNumber} carregado do PNCP com ${imported.items.length} item(ns) (${imported.matchedItemsCount} vinculado(s) automaticamente ao estoque). Revise e clique em Salvar Processo.`
    );
  };

  const handleFetchPncpDirect = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!pncpDirectInput.trim()) {
      setPncpError(
        'Cole o link do edital no PNCP, o código PNCP (ex.: 00394460000141-1-000012/2026) ou CNPJ/ANO/SEQUENCIAL.'
      );
      return;
    }
    setPncpLoading(true);
    setPncpError(null);
    setPncpImportedPreview(null);
    try {
      const imported = await fetchPncpProcurementByIdentifier(
        pncpDirectInput,
        products,
        services
      );
      setPncpImportedPreview(imported);
    } catch (err) {
      setPncpError(
        err instanceof Error
          ? err.message
          : 'Erro ao consultar o edital no PNCP.'
      );
    } finally {
      setPncpLoading(false);
    }
  };

  const handleSearchPncpOpenBids = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setPncpLoading(true);
    setPncpError(null);
    setPncpSearchExecuted(true);
    try {
      // Carrega o lote completo (abertos ordenados por urgência + encerrados) para alternância instantânea
      const list = await searchOpenPncpProcurements({
        uf: pncpSearchUf,
        modality: pncpSearchModality,
        keyword: pncpSearchKeyword,
        includeClosed: true,
      });
      setPncpSearchResults(list);
    } catch (err) {
      setPncpError(
        err instanceof Error
          ? err.message
          : 'Não foi possível consultar as propostas abertas no PNCP.'
      );
    } finally {
      setPncpLoading(false);
    }
  };

  const handleImportFromSearchResult = async (summary: PncpSearchSummaryItem) => {
    setPncpImportingCode(summary.identifier.canonicalCode);
    setPncpError(null);
    try {
      const imported = await fetchPncpItemsForSummary(
        summary,
        products,
        services
      );
      applyPncpProcurementToBidForm(imported);
    } catch {
      // Caso a rota de itens do órgão oscile, carrega com os dados já obtidos do cabeçalho da busca
      applyPncpProcurementToBidForm({
        identifier: summary.identifier,
        processNumber: summary.processNumber,
        modality: summary.modality,
        agencyName: summary.agencyName,
        agencyCnpj: summary.agencyCnpj,
        agencyCityState: summary.agencyCityState,
        uasgOrPortal: summary.uasgCode
          ? `PNCP ${summary.identifier.canonicalCode} · UASG ${summary.uasgCode}`
          : `PNCP ${summary.identifier.canonicalCode}`,
        objectSummary: summary.objectSummary,
        sessionDate: summary.sessionDate,
        estimatedTotal: summary.estimatedTotal,
        portalUrl: summary.portalUrl,
        items: [],
        matchedItemsCount: 0,
        itemMatches: {},
      });
    } finally {
      setPncpImportingCode(null);
    }
  };

  const handleEnableOrDispatchBrowserAlerts = async (forceTest: boolean) => {
    setDispatchingAlerts(true);
    try {
      const permRes = await requestBrowserNotificationPermission();
      setNotifPermission(permRes.permission);
      if (!permRes.ok) {
        showNotice('error', permRes.message);
        return;
      }
      const nextSettings: BrowserNotificationSettings = {
        ...effectiveNotifSettings,
        enabled: true,
      };
      onUpdateBrowserNotificationSettings?.(nextSettings);

      const dispatchRes = await dispatchBiddingAndCertificateNotifications({
        bids,
        certificates,
        settings: nextSettings,
        forceManual: forceTest,
        onNavigateToBidding: (targetSub) => setSubTab(targetSub),
      });
      showNotice(
        dispatchRes.dispatchedCount > 0 || dispatchRes.evaluatedCount === 0
          ? 'success'
          : 'error',
        dispatchRes.message
      );
    } finally {
      setDispatchingAlerts(false);
    }
  };

  // KPIs consolidados
  const kpis = useMemo(() => {
    let activeCount = 0;
    let committedValue = 0;
    let committedCount = 0;
    let invoicedPendingValue = 0;
    let invoicedPendingCount = 0;

    for (const bid of bids) {
      const fin = calculateBidFinancials(bid.items);
      if (!isTerminalBidStatus(bid.status)) {
        activeCount += 1;
      }
      if (
        bid.status === 'empenhado' ||
        bid.status === 'em_entrega' ||
        bid.status === 'faturado_aguardando_pagamento' ||
        bid.status === 'pago_concluido'
      ) {
        committedCount += 1;
        committedValue += fin.offeredTotal;
      }
      if (bid.status === 'faturado_aguardando_pagamento') {
        invoicedPendingCount += 1;
        invoicedPendingValue += fin.offeredTotal;
      }
    }

    let expiredCerts = 0;
    let expiringSoonCerts = 0;
    for (const cert of certificates) {
      if (!cert.active) continue;
      const st = getCertificateExpiryStatus(cert.expiryDate);
      if (st.status === 'expired') expiredCerts += 1;
      else if (st.status === 'expiring_soon') expiringSoonCerts += 1;
    }

    return {
      activeCount,
      committedValue,
      committedCount,
      invoicedPendingValue,
      invoicedPendingCount,
      expiredCerts,
      expiringSoonCerts,
      certAlertsTotal: expiredCerts + expiringSoonCerts,
    };
  }, [bids, certificates]);

  const filteredBids = useMemo(() => {
    const q = bidSearch.trim().toLowerCase();
    return [...bids]
      .filter((bid) => {
        if (statusFilter !== 'ALL' && bid.status !== statusFilter) return false;
        if (modalityFilter !== 'ALL' && bid.modality !== modalityFilter) return false;
        if (!q) return true;
        const hay = [
          bid.processNumber,
          bid.agencyName,
          bid.agencyCnpj || '',
          bid.agencyCityState || '',
          bid.objectSummary,
          bid.uasgOrPortal || '',
          bid.commitmentNumber || '',
          bid.contractNumber || '',
          bid.nfeNumber || '',
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }, [bids, bidSearch, statusFilter, modalityFilter]);

  const sortedCertificates = useMemo(() => {
    const rank = (c: CompanyCertificateItem): number => {
      if (!c.active) return 4;
      const st = getCertificateExpiryStatus(c.expiryDate);
      if (st.status === 'expired') return 0;
      if (st.status === 'expiring_soon') return 1;
      if (st.status === 'valid') return 2;
      return 3;
    };
    return [...certificates].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      return (a.expiryDate || '9999-99-99').localeCompare(b.expiryDate || '9999-99-99');
    });
  }, [certificates]);

  // Clientes ordenados priorizando Órgãos Públicos
  const sortedCustomersForAgency = useMemo(() => {
    return [...customers]
      .filter((c) => c.active)
      .sort((a, b) => {
        const aPub = a.customerType === 'orgao_publico' ? 0 : 1;
        const bPub = b.customerType === 'orgao_publico' ? 0 : 1;
        if (aPub !== bPub) return aPub - bPub;
        return a.name.localeCompare(b.name, 'pt-BR');
      });
  }, [customers]);

  // Handlers de modal de Licitação
  const openCreateBid = () => {
    setBidForm(createEmptyBidForm());
    setBidErrors({});
    setEditingBidIsNew(true);
    setShowCatalogPicker(false);
    setBidModalOpen(true);
  };

  const openEditBid = (bid: PublicBidItem) => {
    setBidForm(bidToFormState(bid));
    setBidErrors({});
    setEditingBidIsNew(false);
    setShowCatalogPicker(false);
    setBidModalOpen(true);
  };

  const handleSelectSavedCustomer = (customerId: string) => {
    if (!customerId) {
      setBidForm((prev) => ({ ...prev, customerId: '' }));
      return;
    }
    const found = customers.find((c) => c.id === customerId);
    if (!found) return;
    setBidForm((prev) => ({
      ...prev,
      customerId: found.id,
      agencyName: found.name,
      agencyCnpj: found.document || prev.agencyCnpj,
      agencyCityState: found.cityState || prev.agencyCityState,
      agencyContact: found.contactName || prev.agencyContact,
      agencyPhone: found.phone || prev.agencyPhone,
    }));
  };

  const handleAddManualBidItem = (itemType: 'part' | 'service') => {
    if (bidForm.items.length >= MAX_BID_ITEMS) return;
    const nextIdx = bidForm.items.length + 1;
    const nextItem: BidLineItem = {
      id: generateBidLineId(),
      itemNumber: String(nextIdx).padStart(2, '0'),
      description: '',
      brandModel: itemType === 'service' ? 'SERVIÇO' : '',
      unit: itemType === 'service' ? 'SV' : 'UN',
      quantity: 1,
      referenceUnitPrice: 0,
      costUnitPrice: 0,
      bidUnitPrice: 0,
      itemType,
    };
    setBidForm((prev) => ({ ...prev, items: [...prev.items, nextItem] }));
  };

  const handleAddProductToBid = (product: Product, quantity: number) => {
    if (bidForm.items.length >= MAX_BID_ITEMS) return;
    const nextIdx = bidForm.items.length + 1;
    const refPrice = Number(product.referencePrice) || 0;
    const costPrice = Number(product.costPrice) || 0;
    const nextItem: BidLineItem = {
      id: generateBidLineId(),
      itemNumber: String(nextIdx).padStart(2, '0'),
      description: product.name,
      brandModel: product.brand || '',
      unit: (product.fiscalUnit || 'UN').toUpperCase(),
      quantity: parseFlexibleQuantity(quantity, 1),
      referenceUnitPrice: refPrice,
      costUnitPrice: costPrice,
      bidUnitPrice: refPrice,
      itemType: 'part',
      catalogProductId: product.id,
      catalogSku: product.sku,
    };
    setBidForm((prev) => ({ ...prev, items: [...prev.items, nextItem] }));
  };

  const handleAddServiceToBid = (service: ServiceItem, quantity: number) => {
    if (bidForm.items.length >= MAX_BID_ITEMS) return;
    const nextIdx = bidForm.items.length + 1;
    const price = Number(service.defaultPrice) || 0;
    const nextItem: BidLineItem = {
      id: generateBidLineId(),
      itemNumber: String(nextIdx).padStart(2, '0'),
      description: service.name,
      brandModel: 'SERVIÇO',
      unit: 'SV',
      quantity: parseFlexibleQuantity(quantity, 1),
      referenceUnitPrice: price,
      costUnitPrice: 0,
      bidUnitPrice: price,
      itemType: 'service',
      serviceId: service.id,
    };
    setBidForm((prev) => ({ ...prev, items: [...prev.items, nextItem] }));
  };

  const updateBidLine = (
    lineId: string,
    patch: Partial<BidLineItem>
  ) => {
    setBidForm((prev) => ({
      ...prev,
      items: prev.items.map((item) =>
        item.id === lineId ? { ...item, ...patch } : item
      ),
    }));
  };

  const removeBidLine = (lineId: string) => {
    setBidForm((prev) => ({
      ...prev,
      items: prev.items.filter((item) => item.id !== lineId),
    }));
  };

  const bidFormFinancials = useMemo(
    () => calculateBidFinancials(bidForm.items),
    [bidForm.items]
  );

  const handleSubmitBid = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedItems = bidForm.items.filter((i) => i.description.trim().length > 0);
    const validation = validatePublicBidDraft({
      processNumber: bidForm.processNumber,
      agencyName: bidForm.agencyName,
      objectSummary: bidForm.objectSummary,
      modality: bidForm.modality,
      status: bidForm.status,
      items: cleanedItems,
    });
    if (!validation.valid) {
      setBidErrors(validation.errors);
      return;
    }

    setSavingBid(true);
    try {
      const nowIso = new Date().toISOString();
      const payload: PublicBidItem = {
        id: bidForm.id,
        processNumber: bidForm.processNumber.trim(),
        modality: bidForm.modality,
        status: bidForm.status,
        ...(bidForm.uasgOrPortal.trim() ? { uasgOrPortal: bidForm.uasgOrPortal.trim() } : {}),
        objectSummary: bidForm.objectSummary.trim(),
        ...(bidForm.customerId.trim() ? { customerId: bidForm.customerId.trim() } : {}),
        agencyName: bidForm.agencyName.trim(),
        ...(bidForm.agencyCnpj.trim() ? { agencyCnpj: bidForm.agencyCnpj.trim() } : {}),
        ...(bidForm.agencyCityState.trim() ? { agencyCityState: bidForm.agencyCityState.trim() } : {}),
        ...(bidForm.agencyContact.trim() ? { agencyContact: bidForm.agencyContact.trim() } : {}),
        ...(bidForm.agencyPhone.trim() ? { agencyPhone: bidForm.agencyPhone.trim() } : {}),
        ...(bidForm.sessionDate.trim() ? { sessionDate: bidForm.sessionDate.trim() } : {}),
        proposalValidityDays: Math.min(
          365,
          Math.max(1, Math.floor(Number(bidForm.proposalValidityDays) || 60))
        ),
        ...(bidForm.contractNumber.trim() ? { contractNumber: bidForm.contractNumber.trim() } : {}),
        ...(bidForm.contractEndDate.trim() ? { contractEndDate: bidForm.contractEndDate.trim() } : {}),
        ...(bidForm.commitmentNumber.trim() ? { commitmentNumber: bidForm.commitmentNumber.trim() } : {}),
        ...(bidForm.commitmentDate.trim() ? { commitmentDate: bidForm.commitmentDate.trim() } : {}),
        ...(bidForm.deliveryDeadlineDate.trim() ? { deliveryDeadlineDate: bidForm.deliveryDeadlineDate.trim() } : {}),
        ...(bidForm.nfeNumber.trim() ? { nfeNumber: bidForm.nfeNumber.trim() } : {}),
        ...(bidForm.operationNatureId.trim()
          ? { operationNatureId: bidForm.operationNatureId.trim() }
          : {}),
        ...(bidForm.operationNatureDescription.trim()
          ? {
              operationNatureDescription:
                bidForm.operationNatureDescription.trim(),
            }
          : {}),
        ...(formatCfopInput(bidForm.operationCfop).length === 4
          ? { operationCfop: formatCfopInput(bidForm.operationCfop) }
          : {}),
        ...(bidForm.operationNatureType
          ? { operationNatureType: bidForm.operationNatureType }
          : {}),
        ...(bidForm.paymentForecastDate.trim() ? { paymentForecastDate: bidForm.paymentForecastDate.trim() } : {}),
        ...(bidForm.linkedOrderId.trim() ? { linkedOrderId: bidForm.linkedOrderId.trim() } : {}),
        items: cleanedItems,
        ...(bidForm.notes.trim() ? { notes: bidForm.notes.trim() } : {}),
        createdAt: bidForm.createdAt || nowIso,
        updatedAt: nowIso,
      };
      await onSaveBid(payload, editingBidIsNew);
      setBidModalOpen(false);
      showNotice(
        'success',
        editingBidIsNew
          ? `Processo ${payload.processNumber} cadastrado com sucesso.`
          : `Processo ${payload.processNumber} atualizado.`
      );
    } catch {
      showNotice('error', 'Não foi possível salvar o processo licitatório.');
    } finally {
      setSavingBid(false);
    }
  };

  const handleDownloadBidPdf = (bid: PublicBidItem) => {
    try {
      const res = generateBidProposalPdf(bid, companyProfile);
      showNotice(
        'success',
        `Proposta oficial baixada: ${res.filename} (${formatCurrencyBRL(res.offeredTotal)}).`
      );
    } catch {
      showNotice('error', 'Erro ao gerar o PDF da proposta oficial.');
    }
  };

  const handleConvertBidToOrder = async (bid: PublicBidItem) => {
    setConvertingBidId(bid.id);
    try {
      const res = await onCreateOrderFromBid(bid);
      if (res.ok) {
        showNotice(
          'success',
          res.message ||
            `Pedido ${res.orderId || ''} criado em Orçamentos & Pedidos para baixa de estoque e faturamento.`
        );
      } else {
        showNotice('error', res.message || 'Não foi possível gerar o pedido a partir desta licitação.');
      }
    } finally {
      setConvertingBidId(null);
    }
  };

  // Handlers de modal de Certidão
  const openCreateCert = () => {
    setCertForm(createEmptyCertForm());
    setCertErrors({});
    setEditingCertIsNew(true);
    setCertModalOpen(true);
  };

  const openEditCert = (cert: CompanyCertificateItem) => {
    setCertForm(certToFormState(cert));
    setCertErrors({});
    setEditingCertIsNew(false);
    setCertModalOpen(true);
  };

  const handleSubmitCert = async (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateCertificateDraft({
      name: certForm.name,
      issuer: certForm.issuer,
      expiryDate: certForm.expiryDate,
    });
    if (!validation.valid) {
      setCertErrors(validation.errors);
      return;
    }

    setSavingCert(true);
    try {
      const nowIso = new Date().toISOString();
      const payload: CompanyCertificateItem = {
        id: certForm.id,
        name: certForm.name.trim(),
        issuer: certForm.issuer.trim(),
        ...(certForm.certificateNumber.trim()
          ? { certificateNumber: certForm.certificateNumber.trim() }
          : {}),
        ...(certForm.issueDate.trim() ? { issueDate: certForm.issueDate.trim() } : {}),
        expiryDate: certForm.expiryDate.trim(),
        ...(certForm.portalUrl.trim() ? { portalUrl: certForm.portalUrl.trim() } : {}),
        ...(certForm.notes.trim() ? { notes: certForm.notes.trim() } : {}),
        active: certForm.active,
        createdAt: certForm.createdAt || nowIso,
        updatedAt: nowIso,
      };
      await onSaveCertificate(payload, editingCertIsNew);
      setCertModalOpen(false);
      showNotice(
        'success',
        editingCertIsNew
          ? `Certidão "${payload.name}" cadastrada.`
          : `Certidão "${payload.name}" atualizada.`
      );
    } catch {
      showNotice('error', 'Não foi possível salvar a certidão.');
    } finally {
      setSavingCert(false);
    }
  };

  const handleSeedCertsClick = async () => {
    try {
      const added = await onSeedSuggestedCertificates();
      if (added > 0) {
        showNotice(
          'success',
          `${added} certidão(ões) padrão da Lei 14.133/2021 carregada(s). Atualize as datas de validade conforme suas emissões reais.`
        );
      } else {
        showNotice(
          'success',
          'Todas as 7 certidões padrão da Lei 14.133/2021 já estão cadastradas.'
        );
      }
    } catch (err) {
      showNotice(
        'error',
        err instanceof Error && err.message
          ? err.message
          : 'Não foi possível carregar as certidões padrão.'
      );
    }
  };

  return (
    <div className="space-y-5" data-testid="bidding-view">
      {/* Feedback de Ação */}
      {feedback && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 text-xs font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-100'
              : 'bg-rose-950/70 border-rose-500/40 text-rose-100'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
            )}
            <span className="break-words">{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fechar aviso"
            className="p-1 text-slate-300 hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Faixa Superior de 4 KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-medium">Processos Ativos</span>
            <Landmark className="w-4 h-4 text-orange-400" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-bold text-white font-mono tabular-nums">
            {kpis.activeCount}
          </p>
          <p className="mt-1 text-[11px] text-slate-400 font-mono tabular-nums">
            {bids.length} processo(s) no total
          </p>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-medium">Total Empenhado / Contratado</span>
            <ClipboardList className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-400 font-mono tabular-nums">
            {formatCurrencyBRL(kpis.committedValue)}
          </p>
          <p className="mt-1 text-[11px] text-slate-400 font-mono tabular-nums">
            {kpis.committedCount} processo(s) com NE / contrato
          </p>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-medium">Faturado (A Receber)</span>
            <Clock className="w-4 h-4 text-cyan-400" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-bold text-cyan-400 font-mono tabular-nums">
            {formatCurrencyBRL(kpis.invoicedPendingValue)}
          </p>
          <p className="mt-1 text-[11px] text-slate-400 font-mono tabular-nums">
            {kpis.invoicedPendingCount} NF-e aguardando liquidação
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSubTab('certificates')}
          className={`bg-[#111827] border rounded-xl p-4 text-left transition-colors cursor-pointer ${
            kpis.certAlertsTotal > 0
              ? 'border-amber-500/50 hover:border-amber-400'
              : 'border-slate-800 hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-medium">Certidões (CNDs) em Alerta</span>
            <FileCheck2
              className={`w-4 h-4 ${
                kpis.expiredCerts > 0
                  ? 'text-rose-400'
                  : kpis.expiringSoonCerts > 0
                    ? 'text-amber-400'
                    : 'text-emerald-400'
              }`}
              aria-hidden="true"
            />
          </div>
          <p
            className={`mt-2 text-2xl font-bold font-mono tabular-nums ${
              kpis.expiredCerts > 0
                ? 'text-rose-400'
                : kpis.expiringSoonCerts > 0
                  ? 'text-amber-400'
                  : 'text-emerald-400'
            }`}
          >
            {kpis.certAlertsTotal}
          </p>
          <p className="mt-1 text-[11px] text-slate-400 font-mono tabular-nums">
            {kpis.expiredCerts} vencida(s) · {kpis.expiringSoonCerts} vence(m) em ≤15d
          </p>
        </button>
      </div>

      {/* Faixa de Automação: Alertas Nativos no Celular/PC + Integração PNCP */}
      <div
        data-testid="bidding-automation-bar"
        className="bg-[#111827] border border-slate-800 rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
      >
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div
            className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
              notifPermission === 'granted' && effectiveNotifSettings.enabled
                ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-400'
                : 'bg-amber-950/60 border-amber-500/40 text-amber-400'
            }`}
          >
            {notifPermission === 'granted' && effectiveNotifSettings.enabled ? (
              <BellRing className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Bell className="w-4 h-4" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
              <span className="font-bold text-white">
                Automação de Alertas (Celular &amp; PC) + PNCP
              </span>
              <span className="text-slate-600" aria-hidden="true">&middot;</span>
              <span
                className={`font-mono font-semibold ${
                  notifPermission === 'granted' && effectiveNotifSettings.enabled
                    ? 'text-emerald-400'
                    : 'text-amber-400'
                }`}
              >
                {notifPermission === 'granted' && effectiveNotifSettings.enabled
                  ? 'Notificações Ativas'
                  : 'Notificações Desativadas'}
              </span>
              <span className="text-slate-600" aria-hidden="true">&middot;</span>
              <span className="font-mono text-slate-300 tabular-nums">
                {activeAlertsList.length} alerta(s) ativo(s) hoje
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Monitora certidões a 15 ou 5 dias e vencidas, pregão no dia da sessão e entregas urgentes de empenho, além de importar editais e itens do PNCP vinculados ao seu estoque.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="bidding-enable-or-test-alerts-btn"
            disabled={dispatchingAlerts}
            onClick={() => void handleEnableOrDispatchBrowserAlerts(true)}
            className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50 transition-colors"
          >
            <BellRing className="w-3.5 h-3.5 text-orange-400 shrink-0" aria-hidden="true" />
            <span>
              {dispatchingAlerts
                ? 'Disparando...'
                : notifPermission === 'granted' && effectiveNotifSettings.enabled
                  ? `Disparar Alertas Agora (${activeAlertsList.length})`
                  : 'Ativar Alertas no Celular / PC'}
            </span>
          </button>

          <button
            type="button"
            data-testid="open-google-calendar-top-btn"
            onClick={() => setSubTab('calendar')}
            className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Google Agenda</span>
          </button>

          <button
            type="button"
            data-testid="open-pncp-modal-top-btn"
            onClick={() => openPncpModal('search')}
            className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Buscar Editais no PNCP</span>
          </button>
        </div>
      </div>

      {/* Navegação Segmentada: Processos & Empenhos | Certidões (CNDs) | Google Agenda */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg self-start"
          role="tablist"
          aria-label="Seções de Licitações"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'bids'}
            data-testid="bidding-subtab-bids"
            onClick={() => setSubTab('bids')}
            className={`px-3.5 py-2 rounded-md text-xs font-bold transition-colors inline-flex items-center gap-2 cursor-pointer ${
              subTab === 'bids'
                ? 'bg-orange-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Landmark className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Processos &amp; Empenhos ({bids.length})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'certificates'}
            data-testid="bidding-subtab-certificates"
            onClick={() => setSubTab('certificates')}
            className={`px-3.5 py-2 rounded-md text-xs font-bold transition-colors inline-flex items-center gap-2 cursor-pointer ${
              subTab === 'certificates'
                ? 'bg-orange-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <FileCheck2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              Certidões &amp; Habilitação ({certificates.length})
              {kpis.certAlertsTotal > 0 ? ` · ${kpis.certAlertsTotal} alerta` : ''}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'calendar'}
            data-testid="bidding-subtab-calendar"
            onClick={() => setSubTab('calendar')}
            className={`px-3.5 py-2 rounded-md text-xs font-bold transition-colors inline-flex items-center gap-2 cursor-pointer ${
              subTab === 'calendar'
                ? 'bg-orange-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Google Agenda</span>
          </button>
        </div>

        {subTab === 'bids' ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="open-pncp-modal-btn"
              onClick={() => openPncpModal('direct')}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-300 font-bold text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Importar por Link / Código PNCP</span>
            </button>
            <button
              type="button"
              data-testid="new-bid-btn"
              onClick={openCreateBid}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Novo Processo / Licitação</span>
            </button>
          </div>
        ) : subTab === 'certificates' ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="seed-certificates-btn"
              onClick={() => void handleSeedCertsClick()}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5 text-orange-400 shrink-0" aria-hidden="true" />
              <span>Carregar Checklist Lei 14.133 (7 CNDs)</span>
            </button>
            <button
              type="button"
              data-testid="new-certificate-btn"
              onClick={openCreateCert}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Nova Certidão</span>
            </button>
          </div>
        ) : null}
      </div>

      {/* ===================================================================== */}
      {/* SUB-ABA 1: PROCESSOS LICITATÓRIOS & EMPENHOS                          */}
      {/* ===================================================================== */}
      {subTab === 'bids' && (
        <div className="space-y-4">
          {/* Barra de Filtros */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-3.5 grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-6 relative">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                data-testid="bidding-search-input"
                value={bidSearch}
                onChange={(e) => setBidSearch(e.target.value)}
                placeholder="Buscar por nº processo, órgão, CNPJ, objeto, empenho (NE), contrato ou NF-e..."
                className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
              />
            </div>

            <div className="md:col-span-3">
              <select
                aria-label="Filtrar por modalidade"
                value={modalityFilter}
                onChange={(e) =>
                  setModalityFilter(e.target.value as 'ALL' | BidModality)
                }
                className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-slate-200 outline-none"
              >
                <option value="ALL">Todas as Modalidades</option>
                {(Object.keys(BID_MODALITY_LABELS) as BidModality[]).map((mod) => (
                  <option key={mod} value={mod}>
                    {BID_MODALITY_LABELS[mod]}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <select
                aria-label="Filtrar por etapa do processo"
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'ALL' | BidStatus)
                }
                className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-slate-200 outline-none"
              >
                <option value="ALL">Todas as Etapas</option>
                {BID_STATUS_ORDER.map((st) => (
                  <option key={st} value={st}>
                    {BID_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Lista de Processos */}
          {filteredBids.length === 0 ? (
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-10 text-center space-y-3">
              <Landmark className="w-9 h-9 text-slate-600 mx-auto" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-white">
                  {bids.length === 0
                    ? 'Nenhum processo licitatório cadastrado ainda'
                    : 'Nenhum processo encontrado para os filtros aplicados'}
                </p>
                <p className="text-xs text-slate-400 max-w-lg mx-auto">
                  Cadastre Pregões Eletrônicos, Dispensas, Atas de Registro de Preços e Notas de Empenho para controlar margens, prazos de entrega e gerar a Proposta Comercial Oficial em PDF.
                </p>
              </div>
              {bids.length === 0 && (
                <button
                  type="button"
                  onClick={openCreateBid}
                  className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Cadastrar Primeiro Processo</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3" data-testid="bidding-list">
              {filteredBids.map((bid) => {
                const fin = calculateBidFinancials(bid.items);
                const deadline = getDeliveryDeadlineStatus(
                  bid.deliveryDeadlineDate,
                  bid.status
                );
                const isConfirmingDelete = confirmDeleteBidId === bid.id;

                return (
                  <article
                    key={bid.id}
                    data-testid={`bid-card-${bid.id}`}
                    className="bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5 space-y-3.5"
                  >
                    {/* Linha 1: Identificação do Processo + Seletor Rápido de Etapa */}
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className="font-mono font-bold text-orange-400">
                            {bid.processNumber}
                          </span>
                          <span className="text-slate-600" aria-hidden="true">&middot;</span>
                          <span className="font-semibold text-slate-200">
                            {BID_MODALITY_LABELS[bid.modality]}
                          </span>
                          {bid.uasgOrPortal && (
                            <>
                              <span className="text-slate-600" aria-hidden="true">&middot;</span>
                              <span className="text-slate-400 font-mono">
                                {bid.uasgOrPortal}
                              </span>
                            </>
                          )}
                          {deadline.label && (
                            <>
                              <span className="text-slate-600" aria-hidden="true">&middot;</span>
                              <span
                                className={`font-mono font-bold ${
                                  deadline.overdue
                                    ? 'text-rose-400'
                                    : deadline.urgent
                                      ? 'text-amber-400'
                                      : 'text-slate-300'
                                }`}
                              >
                                {deadline.label}
                              </span>
                            </>
                          )}
                        </div>

                        <h3 className="text-sm sm:text-base font-bold text-white break-words">
                          {bid.agencyName}
                        </h3>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-400">
                          {bid.agencyCnpj && (
                            <span className="font-mono text-slate-300">
                              CNPJ: {bid.agencyCnpj}
                            </span>
                          )}
                          {bid.agencyCityState && (
                            <>
                              {bid.agencyCnpj && <span aria-hidden="true">&middot;</span>}
                              <span>{bid.agencyCityState}</span>
                            </>
                          )}
                          {bid.agencyContact && (
                            <>
                              <span aria-hidden="true">&middot;</span>
                              <span>Contato: {bid.agencyContact}</span>
                            </>
                          )}
                          {bid.agencyPhone && (
                            <>
                              <span aria-hidden="true">&middot;</span>
                              <span className="font-mono">{bid.agencyPhone}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <label
                          htmlFor={`bid-status-${bid.id}`}
                          className="sr-only"
                        >
                          Etapa do processo {bid.processNumber}
                        </label>
                        <select
                          id={`bid-status-${bid.id}`}
                          value={bid.status}
                          onChange={(e) =>
                            void onUpdateBidStatus(
                              bid.id,
                              e.target.value as BidStatus
                            )
                          }
                          className={`bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs font-bold outline-none cursor-pointer ${getBidStatusAccent(
                            bid.status
                          )}`}
                        >
                          {BID_STATUS_ORDER.map((st) => (
                            <option
                              key={st}
                              value={st}
                              className="text-slate-100 bg-[#0B0F17]"
                            >
                              {BID_STATUS_LABELS[st]}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Objeto */}
                    <p className="text-xs text-slate-300 leading-relaxed break-words">
                      <span className="text-slate-500 font-semibold">Objeto: </span>
                      {bid.objectSummary}
                    </p>

                    {/* Metadados de Empenho / Contrato / Prazos / NF-e */}
                    {(bid.sessionDate ||
                      bid.contractNumber ||
                      bid.commitmentNumber ||
                      bid.deliveryDeadlineDate ||
                      bid.nfeNumber ||
                      bid.operationCfop ||
                      bid.operationNatureDescription ||
                      bid.paymentForecastDate) && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 bg-[#0B0F17] border border-slate-800/90 rounded-lg p-3 text-xs">
                        {bid.sessionDate && (
                          <div>
                            <span className="block text-[10px] uppercase tracking-wider text-slate-500">
                              Sessão / Abertura
                            </span>
                            <span className="font-mono text-slate-200 tabular-nums">
                              {formatIsoDateToPtBr(bid.sessionDate)}
                            </span>
                          </div>
                        )}
                        {bid.contractNumber && (
                          <div>
                            <span className="block text-[10px] uppercase tracking-wider text-slate-500">
                              Contrato / ARP
                            </span>
                            <span className="font-mono text-slate-200 break-words">
                              {bid.contractNumber}
                            </span>
                          </div>
                        )}
                        {bid.commitmentNumber && (
                          <div>
                            <span className="block text-[10px] uppercase tracking-wider text-slate-500">
                              Nota de Empenho
                            </span>
                            <span className="font-mono font-semibold text-orange-300 break-words">
                              {bid.commitmentNumber}
                            </span>
                          </div>
                        )}
                        {bid.deliveryDeadlineDate && (
                          <div>
                            <span className="block text-[10px] uppercase tracking-wider text-slate-500">
                              Prazo Entrega
                            </span>
                            <span className="font-mono text-slate-200 tabular-nums">
                              {formatIsoDateToPtBr(bid.deliveryDeadlineDate)}
                            </span>
                          </div>
                        )}
                        {bid.nfeNumber && (
                          <div>
                            <span className="block text-[10px] uppercase tracking-wider text-slate-500">
                              NF-e Emitida
                            </span>
                            <span className="font-mono text-cyan-300 break-words">
                              {bid.nfeNumber}
                            </span>
                          </div>
                        )}
                        {(bid.operationCfop || bid.operationNatureDescription) && (
                          <div>
                            <span className="block text-[10px] uppercase tracking-wider text-slate-500">
                              CFOP / Natureza
                            </span>
                            <span
                              className="font-mono text-sky-300 break-words"
                              title={bid.operationNatureDescription || ''}
                            >
                              {bid.operationCfop ? `CFOP ${bid.operationCfop}` : ''}
                              {bid.operationCfop && bid.operationNatureDescription ? ' · ' : ''}
                              {bid.operationNatureDescription || ''}
                            </span>
                          </div>
                        )}
                        {bid.paymentForecastDate && (
                          <div>
                            <span className="block text-[10px] uppercase tracking-wider text-slate-500">
                              Prev. Pagamento
                            </span>
                            <span className="font-mono text-emerald-300 tabular-nums">
                              {formatIsoDateToPtBr(bid.paymentForecastDate)}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Resumo Financeiro + Ações */}
                    <div className="pt-2 border-t border-slate-800 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums">
                        <span className="text-slate-400">
                          Itens:{' '}
                          <strong className="text-white">{bid.items.length}</strong>
                        </span>
                        {fin.referenceTotal > 0 && (
                          <span className="text-slate-400">
                            Edital:{' '}
                            <span className="text-slate-200">
                              {formatCurrencyBRL(fin.referenceTotal)}
                            </span>
                          </span>
                        )}
                        <span className="text-slate-300">
                          Proposta:{' '}
                          <strong className="text-emerald-400">
                            {formatCurrencyBRL(fin.offeredTotal)}
                          </strong>
                        </span>
                        {fin.referenceTotal > 0 && (
                          <span className="text-slate-400">
                            Desc. Edital:{' '}
                            <span
                              className={
                                fin.discountVsReferencePercent >= 0
                                  ? 'text-sky-400'
                                  : 'text-rose-400'
                              }
                            >
                              {fin.discountVsReferencePercent.toFixed(1)}%
                            </span>
                          </span>
                        )}
                        {fin.costTotal > 0 && (
                          <span className="text-slate-400">
                            Margem:{' '}
                            <strong
                              className={
                                fin.marginPercent >= 15
                                  ? 'text-emerald-400'
                                  : fin.marginPercent > 0
                                    ? 'text-amber-400'
                                    : 'text-rose-400'
                              }
                            >
                              {fin.marginPercent.toFixed(1)}% (
                              {formatCurrencyBRL(fin.grossProfit)})
                            </strong>
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          data-testid={`bid-pdf-btn-${bid.id}`}
                          onClick={() => handleDownloadBidPdf(bid)}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                        >
                          <FileText className="w-3.5 h-3.5 text-orange-400 shrink-0" aria-hidden="true" />
                          <span>Proposta Oficial (PDF)</span>
                        </button>

                        {bid.linkedOrderId ? (
                          <button
                            type="button"
                            onClick={() => onOpenOrdersTab(bid.linkedOrderId)}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-950/60 hover:bg-emerald-900/60 border border-emerald-500/40 text-emerald-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                          >
                            <ShoppingCart className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                            <span>Pedido {bid.linkedOrderId}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            data-testid={`bid-convert-order-btn-${bid.id}`}
                            disabled={convertingBidId === bid.id}
                            onClick={() => void handleConvertBidToOrder(bid)}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/40 text-orange-300 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50 transition-colors"
                          >
                            <ShoppingCart className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              {convertingBidId === bid.id
                                ? 'Gerando Pedido...'
                                : 'Gerar Pedido p/ Estoque'}
                            </span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => openEditBid(bid)}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Editar</span>
                        </button>

                        {isConfirmingDelete ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                void onDeleteBid(bid.id);
                                setConfirmDeleteBidId(null);
                                showNotice('success', `Processo ${bid.processNumber} excluído.`);
                              }}
                              className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                            >
                              Confirmar Exclusão
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteBidId(null)}
                              className="min-h-[36px] px-2 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteBidId(bid.id)}
                            aria-label={`Excluir processo ${bid.processNumber}`}
                            className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-slate-800/60 hover:bg-rose-950/70 border border-slate-700 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 text-xs inline-flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-ABA 2: CERTIDÕES NEGATIVAS (CNDs) & HABILITAÇÃO                   */}
      {/* ===================================================================== */}
      {subTab === 'certificates' && (
        <div className="space-y-4">
          {kpis.certAlertsTotal > 0 && (
            <div className="rounded-xl bg-amber-950/50 border border-amber-500/40 p-4 flex items-start gap-3">
              <AlertTriangle
                className="w-5 h-5 text-amber-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="text-xs space-y-0.5">
                <p className="font-bold text-amber-200">
                  Atenção à Regularidade Fiscal (Lei nº 14.133/2021):
                </p>
                <p className="text-amber-100/90">
                  Você possui{' '}
                  <strong className="font-mono">{kpis.expiredCerts}</strong>{' '}
                  certidão(ões) vencida(s) e{' '}
                  <strong className="font-mono">{kpis.expiringSoonCerts}</strong>{' '}
                  vencendo nos próximos 15 dias. Órgãos públicos exigem CNDs válidas tanto para habilitação quanto para liberar pagamentos de notas fiscais.
                </p>
              </div>
            </div>
          )}

          {sortedCertificates.length === 0 ? (
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-10 text-center space-y-3">
              <FileCheck2 className="w-9 h-9 text-slate-600 mx-auto" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-white">
                  Nenhuma certidão cadastrada ainda
                </p>
                <p className="text-xs text-slate-400 max-w-lg mx-auto">
                  Carregue o checklist padrão da Lei 14.133/2021 (CND Federal, FGTS, Trabalhista, Estadual, Municipal, Falência e SICAF) em 1 clique ou adicione manualmente.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleSeedCertsClick()}
                  className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Carregar 7 CNDs Padrão</span>
                </button>
                <button
                  type="button"
                  onClick={openCreateCert}
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Cadastrar Manualmente</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5" data-testid="certificates-list">
              {sortedCertificates.map((cert) => {
                const exp = getCertificateExpiryStatus(cert.expiryDate);
                const statusColor = !cert.active
                  ? 'text-slate-500'
                  : exp.status === 'expired'
                    ? 'text-rose-400'
                    : exp.status === 'expiring_soon'
                      ? 'text-amber-400'
                      : exp.status === 'valid'
                        ? 'text-emerald-400'
                        : 'text-slate-400';
                const isConfirming = confirmDeleteCertId === cert.id;

                return (
                  <div
                    key={cert.id}
                    data-testid={`cert-card-${cert.id}`}
                    className={`bg-[#111827] border rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                      !cert.active
                        ? 'border-slate-800/60 opacity-65'
                        : exp.status === 'expired'
                          ? 'border-rose-500/40'
                          : exp.status === 'expiring_soon'
                            ? 'border-amber-500/40'
                            : 'border-slate-800'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span className={`font-mono font-bold ${statusColor}`}>
                          {!cert.active ? 'Inativa' : exp.label}
                        </span>
                        <span className="text-slate-600" aria-hidden="true">&middot;</span>
                        <span className="text-slate-400">{cert.issuer}</span>
                        {cert.certificateNumber && (
                          <>
                            <span className="text-slate-600" aria-hidden="true">&middot;</span>
                            <span className="font-mono text-slate-300">
                              Nº {cert.certificateNumber}
                            </span>
                          </>
                        )}
                      </div>

                      <h4 className="text-sm font-bold text-white break-words">
                        {cert.name}
                      </h4>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-400 font-mono tabular-nums">
                        {cert.issueDate && (
                          <span>Emissão: {formatIsoDateToPtBr(cert.issueDate)}</span>
                        )}
                        <span className="text-slate-200 font-semibold">
                          Validade: {formatIsoDateToPtBr(cert.expiryDate)}
                        </span>
                        {cert.notes && (
                          <span className="font-sans text-slate-400 break-words">
                            · {cert.notes}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {isSafeHttpUrl(cert.portalUrl) && (
                        <a
                          href={cert.portalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[34px] px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Emitir / Renovar</span>
                        </a>
                      )}

                      <button
                        type="button"
                        onClick={() => openEditCert(cert)}
                        className="min-h-[34px] px-3 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Atualizar</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void onToggleCertificateActive(cert.id)}
                        className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-slate-800/60 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs font-semibold cursor-pointer transition-colors"
                      >
                        {cert.active ? 'Desativar' : 'Ativar'}
                      </button>

                      {isConfirming ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              void onDeleteCertificate(cert.id);
                              setConfirmDeleteCertId(null);
                              showNotice('success', `Certidão "${cert.name}" removida.`);
                            }}
                            className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCertId(null)}
                            className="min-h-[34px] px-2 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCertId(cert.id)}
                          aria-label={`Excluir certidão ${cert.name}`}
                          className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-slate-800/60 hover:bg-rose-950/70 border border-slate-700 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 text-xs inline-flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-ABA 3: SINCRONIZAÇÃO COM GOOGLE AGENDA                            */}
      {/* ===================================================================== */}
      {subTab === 'calendar' && (
        <BiddingGoogleCalendarPanel
          bids={bids}
          certificates={certificates}
          onNotify={showNotice}
        />
      )}

      {/* ===================================================================== */}
      {/* MODAL: CADASTRAR / EDITAR PROCESSO LICITATÓRIO                        */}
      {/* ===================================================================== */}
      {bidModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-xs overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bid-modal-title"
          data-testid="bid-modal"
        >
          <div
            ref={bidModalRef}
            tabIndex={-1}
            className="w-full max-w-5xl max-h-[92vh] bg-[#111827] border border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <Landmark className="w-5 h-5 text-orange-400 shrink-0" aria-hidden="true" />
                <h3
                  id="bid-modal-title"
                  className="text-base font-bold text-white truncate"
                >
                  {editingBidIsNew
                    ? 'Novo Processo Licitatório / Empenho'
                    : `Editar Processo ${bidForm.processNumber}`}
                </h3>
              </div>
              <button
                type="button"
                disabled={savingBid}
                onClick={() => setBidModalOpen(false)}
                aria-label="Fechar modal de processo"
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSubmitBid(e)}
              className="flex-1 overflow-y-auto p-5 space-y-6"
            >
              {/* Seção 1: Processo & Órgão Público */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-orange-400 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>1. Identificação do Processo e Órgão Público</span>
                </h4>

                {/* Seletor de Cliente / Órgão Público já salvo */}
                {sortedCustomersForAgency.length > 0 && (
                  <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 space-y-1.5">
                    <label
                      htmlFor="bid-saved-customer"
                      className="block text-[11px] font-semibold text-slate-300"
                    >
                      Importar Órgão Público / Cliente já cadastrado (opcional)
                    </label>
                    <select
                      id="bid-saved-customer"
                      value={bidForm.customerId}
                      onChange={(e) => handleSelectSavedCustomer(e.target.value)}
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                    >
                      <option value="">— Selecionar cadastro salvo ou digitar abaixo —</option>
                      {sortedCustomersForAgency.map((c) => (
                        <option key={c.id} value={c.id}>
                          [{CUSTOMER_TYPE_LABELS[c.customerType]}] {c.name}
                          {c.document ? ` · ${c.document}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <div className="md:col-span-4 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Nº do Processo / Edital *
                    </label>
                    <input
                      type="text"
                      data-testid="bid-input-process-number"
                      value={bidForm.processNumber}
                      onChange={(e) =>
                        setBidForm((p) => ({ ...p, processNumber: e.target.value }))
                      }
                      placeholder="Ex.: PE 045/2026 ou DL 012/2026"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white font-mono outline-none"
                    />
                    {bidErrors.processNumber && (
                      <p className="text-[11px] text-rose-400">
                        {bidErrors.processNumber}
                      </p>
                    )}
                  </div>

                  <div className="md:col-span-4 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Modalidade *
                    </label>
                    <select
                      value={bidForm.modality}
                      onChange={(e) =>
                        setBidForm((p) => ({
                          ...p,
                          modality: e.target.value as BidModality,
                        }))
                      }
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                    >
                      {(Object.keys(BID_MODALITY_LABELS) as BidModality[]).map((mod) => (
                        <option key={mod} value={mod}>
                          {BID_MODALITY_LABELS[mod]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="md:col-span-4 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Etapa Atual *
                    </label>
                    <select
                      value={bidForm.status}
                      onChange={(e) =>
                        setBidForm((p) => ({
                          ...p,
                          status: e.target.value as BidStatus,
                        }))
                      }
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                    >
                      {BID_STATUS_ORDER.map((st) => (
                        <option key={st} value={st}>
                          {BID_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="md:col-span-6 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      CNPJ do Órgão (busca automática na Receita)
                    </label>
                    <CnpjLookupField
                      value={bidForm.agencyCnpj}
                      onChange={(val) =>
                        setBidForm((p) => ({ ...p, agencyCnpj: val }))
                      }
                      onCnpjFound={(data) => {
                        setBidForm((p) => ({
                          ...p,
                          agencyCnpj: data.cnpj || p.agencyCnpj,
                          agencyName: data.razaoSocial || data.nomeFantasia || p.agencyName,
                          agencyCityState: data.cityState || p.agencyCityState,
                          agencyPhone: data.phone || p.agencyPhone,
                        }));
                      }}
                      placeholder="00.000.000/0001-00"
                    />
                  </div>

                  <div className="md:col-span-6 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Órgão Público / Comprador *
                    </label>
                    <input
                      type="text"
                      data-testid="bid-input-agency-name"
                      value={bidForm.agencyName}
                      onChange={(e) =>
                        setBidForm((p) => ({ ...p, agencyName: e.target.value }))
                      }
                      placeholder="Ex.: Prefeitura Municipal / Secretaria de Infraestrutura"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                    />
                    {bidErrors.agencyName && (
                      <p className="text-[11px] text-rose-400">
                        {bidErrors.agencyName}
                      </p>
                    )}
                  </div>

                  <div className="md:col-span-4 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Portal / UASG
                    </label>
                    <input
                      type="text"
                      value={bidForm.uasgOrPortal}
                      onChange={(e) =>
                        setBidForm((p) => ({ ...p, uasgOrPortal: e.target.value }))
                      }
                      placeholder="Ex.: Compras.gov · UASG 981234"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                    />
                  </div>

                  <div className="md:col-span-3 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Cidade / UF
                    </label>
                    <input
                      type="text"
                      value={bidForm.agencyCityState}
                      onChange={(e) =>
                        setBidForm((p) => ({ ...p, agencyCityState: e.target.value }))
                      }
                      placeholder="Ex.: Belém - PA"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                    />
                  </div>

                  <div className="md:col-span-3 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Contato / Pregoeiro
                    </label>
                    <input
                      type="text"
                      value={bidForm.agencyContact}
                      onChange={(e) =>
                        setBidForm((p) => ({ ...p, agencyContact: e.target.value }))
                      }
                      placeholder="Nome do responsável"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                    />
                  </div>

                  <div className="md:col-span-2 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Telefone
                    </label>
                    <input
                      type="text"
                      value={bidForm.agencyPhone}
                      onChange={(e) =>
                        setBidForm((p) => ({ ...p, agencyPhone: e.target.value }))
                      }
                      placeholder="(00) 0000-0000"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white font-mono outline-none"
                    />
                  </div>

                  <div className="md:col-span-8 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Objeto da Licitação *
                    </label>
                    <input
                      type="text"
                      data-testid="bid-input-object"
                      value={bidForm.objectSummary}
                      onChange={(e) =>
                        setBidForm((p) => ({ ...p, objectSummary: e.target.value }))
                      }
                      placeholder="Ex.: Aquisição de mangueiras hidráulicas, filtros e peças para manutenção da frota pesada"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                    />
                    {bidErrors.objectSummary && (
                      <p className="text-[11px] text-rose-400">
                        {bidErrors.objectSummary}
                      </p>
                    )}
                  </div>

                  <div className="md:col-span-2 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Data da Sessão
                    </label>
                    <input
                      type="date"
                      value={bidForm.sessionDate}
                      onChange={(e) =>
                        setBidForm((p) => ({ ...p, sessionDate: e.target.value }))
                      }
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white font-mono outline-none"
                    />
                  </div>

                  <div className="md:col-span-2 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Validade (dias)
                    </label>
                    <DecimalNumericInput
                      value={Math.max(
                        1,
                        Math.round(Number(bidForm.proposalValidityDays) || 60)
                      )}
                      onValueChange={(nextVal) =>
                        setBidForm((p) => ({
                          ...p,
                          proposalValidityDays: String(Math.max(1, Math.round(nextVal))),
                        }))
                      }
                      min={1}
                      max={365}
                      maxDecimals={0}
                      emptyFallback={60}
                      data-testid="bid-validity-days-input"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white font-mono tabular-nums outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Seção 2: Empenho, Contrato, Entrega e Faturamento */}
              <div className="space-y-3 pt-4 border-t border-slate-800">
                <h4 className="text-xs font-bold uppercase tracking-wider text-orange-400 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>2. Contrato / ARP, Nota de Empenho (NE), Prazo &amp; Faturamento</span>
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Nº Contrato / Ata (ARP)
                    </label>
                    <input
                      type="text"
                      value={bidForm.contractNumber}
                      onChange={(e) =>
                        setBidForm((p) => ({ ...p, contractNumber: e.target.value }))
                      }
                      placeholder="Ex.: ARP 018/2026"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white font-mono outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Fim da Vigência
                    </label>
                    <input
                      type="date"
                      value={bidForm.contractEndDate}
                      onChange={(e) =>
                        setBidForm((p) => ({ ...p, contractEndDate: e.target.value }))
                      }
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white font-mono outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Nota de Empenho (NE)
                    </label>
                    <input
                      type="text"
                      value={bidForm.commitmentNumber}
                      onChange={(e) =>
                        setBidForm((p) => ({
                          ...p,
                          commitmentNumber: e.target.value,
                        }))
                      }
                      placeholder="Ex.: 2026NE000412"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white font-mono outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Data do Empenho
                    </label>
                    <input
                      type="date"
                      value={bidForm.commitmentDate}
                      onChange={(e) =>
                        setBidForm((p) => ({ ...p, commitmentDate: e.target.value }))
                      }
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white font-mono outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Prazo Limite de Entrega
                    </label>
                    <input
                      type="date"
                      value={bidForm.deliveryDeadlineDate}
                      onChange={(e) =>
                        setBidForm((p) => ({
                          ...p,
                          deliveryDeadlineDate: e.target.value,
                        }))
                      }
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white font-mono outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Nº da NF-e Emitida
                    </label>
                    <input
                      type="text"
                      value={bidForm.nfeNumber}
                      onChange={(e) =>
                        setBidForm((p) => ({ ...p, nfeNumber: e.target.value }))
                      }
                      placeholder="Ex.: NF-e 001482"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white font-mono outline-none"
                    />
                  </div>

                  <div className="space-y-1 sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Previsão de Pagamento pelo Órgão
                    </label>
                    <input
                      type="date"
                      value={bidForm.paymentForecastDate}
                      onChange={(e) =>
                        setBidForm((p) => ({
                          ...p,
                          paymentForecastDate: e.target.value,
                        }))
                      }
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white font-mono outline-none"
                    />
                  </div>

                  <div className="space-y-1 sm:col-span-2">
                    <label
                      htmlFor="bid-operation-nature"
                      className="block text-[11px] font-semibold text-slate-300"
                    >
                      Natureza de Operação para Faturamento (NF-e)
                    </label>
                    <select
                      id="bid-operation-nature"
                      data-testid="bid-operation-nature-select"
                      value={bidForm.operationNatureId}
                      onChange={(e) => {
                        const selectedId = e.target.value;
                        const found = activeOutboundNatures.find(
                          (n) => n.id === selectedId
                        );
                        if (found) {
                          setBidForm((p) => ({
                            ...p,
                            operationNatureId: found.id,
                            operationNatureDescription: found.description,
                            operationCfop: found.cfop,
                            operationNatureType: found.type,
                          }));
                        } else {
                          setBidForm((p) => ({
                            ...p,
                            operationNatureId: '',
                            operationNatureDescription: '',
                            operationCfop: '',
                            operationNatureType: '',
                          }));
                        }
                      }}
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                    >
                      <option value="">
                        {activeOutboundNatures.length > 0
                          ? 'Definir no faturamento (opcional)...'
                          : 'Cadastre Naturezas em Cadastros → Naturezas de Op.'}
                      </option>
                      {activeOutboundNatures.map((nat) => (
                        <option key={nat.id} value={nat.id}>
                          CFOP {nat.cfop} — {nat.description}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-500">
                      Herdada automaticamente ao gerar Pedido / Baixar Estoque a partir do empenho.
                    </p>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="bid-operation-cfop"
                      className="block text-[11px] font-semibold text-slate-300"
                    >
                      CFOP da Saída (4 dígitos)
                    </label>
                    <input
                      id="bid-operation-cfop"
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      value={bidForm.operationCfop}
                      onChange={(e) =>
                        setBidForm((p) => ({
                          ...p,
                          operationCfop: formatCfopInput(e.target.value),
                        }))
                      }
                      placeholder="Ex.: 5102 ou 5405"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white font-mono tabular-nums outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Seção 3: Itens & Formação de Preços */}
              <div className="space-y-3 pt-4 border-t border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-orange-400">
                    3. Itens do Edital &amp; Formação de Preços ({bidForm.items.length}/{MAX_BID_ITEMS})
                  </h4>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCatalogPicker((v) => !v)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {showCatalogPicker ? (
                        <ChevronUp className="w-3.5 h-3.5 text-orange-400" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-orange-400" />
                      )}
                      <span>Puxar do Catálogo / Serviços</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddManualBidItem('part')}
                      className="px-3 py-1.5 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/40 text-orange-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Package className="w-3.5 h-3.5" />
                      <span>+ Peça Manual</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddManualBidItem('service')}
                      className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      <span>+ Serviço Manual</span>
                    </button>
                  </div>
                </div>

                {showCatalogPicker && (
                  <UnifiedCatalogSmartSearch
                    products={products}
                    services={services}
                    onAddProduct={handleAddProductToBid}
                    onAddService={handleAddServiceToBid}
                  />
                )}

                {bidForm.items.length === 0 ? (
                  <div className="bg-[#0B0F17] border border-dashed border-slate-800 rounded-lg p-5 text-center text-xs text-slate-400">
                    Adicione os itens do Termo de Referência puxando do catálogo ou clicando em &ldquo;+ Peça Manual&rdquo; / &ldquo;+ Serviço Manual&rdquo;.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {bidForm.items.map((item) => {
                      const lineTotal =
                        Math.round(
                          parseFlexibleQuantity(item.quantity, 1) *
                            Math.max(0, Number(item.bidUnitPrice) || 0) *
                            100
                        ) / 100;
                      return (
                        <div
                          key={item.id}
                          className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 space-y-2.5"
                        >
                          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                            <div className="md:col-span-2 space-y-1">
                              <label className="block text-[10px] text-slate-400">
                                Item / Lote
                              </label>
                              <input
                                type="text"
                                value={item.itemNumber}
                                onChange={(e) =>
                                  updateBidLine(item.id, {
                                    itemNumber: e.target.value,
                                  })
                                }
                                className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2 py-1.5 text-xs text-white font-mono outline-none"
                              />
                            </div>
                            <div className="md:col-span-6 space-y-1">
                              <label className="block text-[10px] text-slate-400">
                                Descrição (conforme edital) *
                              </label>
                              <input
                                type="text"
                                value={item.description}
                                onChange={(e) =>
                                  updateBidLine(item.id, {
                                    description: e.target.value,
                                  })
                                }
                                placeholder="Descrição técnica completa do item"
                                className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2.5 py-1.5 text-xs text-white outline-none"
                              />
                            </div>
                            <div className="md:col-span-3 space-y-1">
                              <label className="block text-[10px] text-slate-400">
                                Marca / Modelo Ofertado
                              </label>
                              <input
                                type="text"
                                value={item.brandModel || ''}
                                onChange={(e) =>
                                  updateBidLine(item.id, {
                                    brandModel: e.target.value,
                                  })
                                }
                                placeholder="Ex.: Gates / Tecfil / Serviço"
                                className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2.5 py-1.5 text-xs text-white outline-none"
                              />
                            </div>
                            <div className="md:col-span-1 flex items-end justify-end">
                              <button
                                type="button"
                                onClick={() => removeBidLine(item.id)}
                                aria-label="Remover item"
                                className="p-2 rounded-md text-slate-400 hover:text-rose-400 hover:bg-rose-950/50 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end">
                            <div className="space-y-1">
                              <label className="block text-[10px] text-slate-400">
                                Un.
                              </label>
                              <input
                                type="text"
                                value={item.unit}
                                onChange={(e) =>
                                  updateBidLine(item.id, {
                                    unit: e.target.value.toUpperCase(),
                                  })
                                }
                                className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2 py-1.5 text-xs text-white font-mono outline-none"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="block text-[10px] text-slate-400">
                                Qtde
                              </label>
                              <DecimalNumericInput
                                value={item.quantity}
                                min={MIN_LINE_QUANTITY}
                                maxDecimals={4}
                                emptyFallback={1}
                                placeholder="1"
                                title="Digite qualquer quantidade (ex.: 30, 100 ou 1,5)"
                                onValueChange={(nextQty) =>
                                  updateBidLine(item.id, {
                                    quantity: nextQty,
                                  })
                                }
                                className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2 py-1.5 text-xs text-white font-mono tabular-nums outline-none"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="block text-[10px] text-slate-400">
                                Ref. Edital (R$)
                              </label>
                              <DecimalNumericInput
                                value={item.referenceUnitPrice}
                                min={0}
                                maxDecimals={2}
                                fixedDecimals={2}
                                blankWhenZero
                                placeholder="0,00"
                                onValueChange={(nextPrice) =>
                                  updateBidLine(item.id, {
                                    referenceUnitPrice: nextPrice,
                                  })
                                }
                                className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 font-mono tabular-nums outline-none"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="block text-[10px] text-slate-400">
                                Custo Unit. (R$)
                              </label>
                              <DecimalNumericInput
                                value={item.costUnitPrice}
                                min={0}
                                maxDecimals={2}
                                fixedDecimals={2}
                                blankWhenZero
                                placeholder="0,00"
                                onValueChange={(nextCost) =>
                                  updateBidLine(item.id, {
                                    costUnitPrice: nextCost,
                                  })
                                }
                                className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 font-mono tabular-nums outline-none"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="block text-[10px] text-emerald-400 font-semibold">
                                Nosso Preço (R$)
                              </label>
                              <DecimalNumericInput
                                value={item.bidUnitPrice}
                                min={0}
                                maxDecimals={2}
                                fixedDecimals={2}
                                blankWhenZero
                                placeholder="0,00"
                                onValueChange={(nextBidPrice) =>
                                  updateBidLine(item.id, {
                                    bidUnitPrice: nextBidPrice,
                                  })
                                }
                                className="w-full bg-[#111827] border border-emerald-500/50 focus:border-emerald-400 rounded-md px-2 py-1.5 text-xs text-emerald-300 placeholder:text-slate-500 font-mono font-bold tabular-nums outline-none"
                              />
                            </div>
                            <div className="text-right pb-1.5">
                              <span className="block text-[10px] text-slate-500">
                                Subtotal
                              </span>
                              <span className="text-xs font-mono font-bold text-white tabular-nums">
                                {formatCurrencyBRL(lineTotal)}
                              </span>
                            </div>
                          </div>

                          {/* Vínculo com o Estoque / Catálogo de Serviços */}
                          <div className="pt-2 border-t border-slate-800/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Link2
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  item.catalogProductId || item.serviceId
                                    ? 'text-emerald-400'
                                    : 'text-slate-500'
                                }`}
                                aria-hidden="true"
                              />
                              {item.catalogProductId ? (
                                <span className="text-emerald-300 font-mono truncate">
                                  Vinculado ao estoque: [{item.catalogSku || item.catalogProductId}]
                                </span>
                              ) : item.serviceId ? (
                                <span className="text-cyan-300 font-mono truncate">
                                  Vinculado ao catálogo de serviços: [{item.serviceId}]
                                </span>
                              ) : (
                                <span className="text-slate-400">
                                  Item sem vínculo direto ao estoque (opcional: vincular abaixo)
                                </span>
                              )}
                            </div>

                            {products.length > 0 && item.itemType === 'part' && (
                              <select
                                aria-label={`Vincular item ${item.itemNumber} a peça do estoque`}
                                value={item.catalogProductId || ''}
                                onChange={(e) => {
                                  const selectedId = e.target.value;
                                  if (!selectedId) {
                                    updateBidLine(item.id, {
                                      catalogProductId: undefined,
                                      catalogSku: undefined,
                                    });
                                    return;
                                  }
                                  const prod = products.find(
                                    (p) => p.id === selectedId
                                  );
                                  if (!prod) return;
                                  updateBidLine(item.id, {
                                    catalogProductId: prod.id,
                                    catalogSku: prod.sku,
                                    brandModel: item.brandModel || prod.brand || '',
                                    costUnitPrice:
                                      Number(prod.costPrice) || item.costUnitPrice,
                                  });
                                }}
                                className="bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2 py-1 text-[11px] text-slate-200 outline-none max-w-xs"
                              >
                                <option value="">— Vincular a peça do estoque —</option>
                                {products.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    [{p.sku}] {p.name} (Est.: {p.stock})
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    {/* Resumo Financeiro Ao Vivo do Modal */}
                    <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        <span className="text-slate-400">
                          Ref. Edital:{' '}
                          <strong className="text-slate-200">
                            {formatCurrencyBRL(bidFormFinancials.referenceTotal)}
                          </strong>
                        </span>
                        <span className="text-slate-400">
                          Custo Total:{' '}
                          <strong className="text-slate-200">
                            {formatCurrencyBRL(bidFormFinancials.costTotal)}
                          </strong>
                        </span>
                        <span className="text-slate-400">
                          Desconto s/ Edital:{' '}
                          <strong className="text-sky-400">
                            {bidFormFinancials.discountVsReferencePercent.toFixed(1)}%
                          </strong>
                        </span>
                        <span className="text-slate-400">
                          Margem:{' '}
                          <strong
                            className={
                              bidFormFinancials.marginPercent >= 15
                                ? 'text-emerald-400'
                                : bidFormFinancials.marginPercent > 0
                                  ? 'text-amber-400'
                                  : 'text-rose-400'
                            }
                          >
                            {bidFormFinancials.marginPercent.toFixed(1)}% (
                            {formatCurrencyBRL(bidFormFinancials.grossProfit)})
                          </strong>
                        </span>
                      </div>
                      <div className="text-sm font-bold text-emerald-400">
                        Total Proposta: {formatCurrencyBRL(bidFormFinancials.offeredTotal)}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Seção 4: Observações */}
              <div className="space-y-1 pt-2 border-t border-slate-800">
                <label className="block text-[11px] font-semibold text-slate-300">
                  Observações Complementares (aparece na Proposta Oficial PDF)
                </label>
                <textarea
                  rows={2}
                  value={bidForm.notes}
                  onChange={(e) =>
                    setBidForm((p) => ({ ...p, notes: e.target.value }))
                  }
                  placeholder="Ex.: Entrega inclusa no almoxarifado central do órgão; dados bancários para liquidação..."
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none resize-y"
                />
              </div>

              {/* Rodapé do Modal */}
              <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={savingBid}
                  onClick={() => setBidModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  data-testid="save-bid-submit-btn"
                  disabled={savingBid}
                  className="px-5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-50"
                >
                  {savingBid
                    ? 'Salvando...'
                    : editingBidIsNew
                      ? 'Salvar Processo'
                      : 'Salvar Alterações'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: CADASTRAR / EDITAR CERTIDÃO (CND)                              */}
      {/* ===================================================================== */}
      {certModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cert-modal-title"
          data-testid="cert-modal"
        >
          <div
            ref={certModalRef}
            tabIndex={-1}
            className="w-full max-w-xl bg-[#111827] border border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FileCheck2 className="w-5 h-5 text-orange-400" aria-hidden="true" />
                <h3 id="cert-modal-title" className="text-base font-bold text-white">
                  {editingCertIsNew ? 'Nova Certidão (CND)' : 'Atualizar Certidão'}
                </h3>
              </div>
              <button
                type="button"
                disabled={savingCert}
                onClick={() => setCertModalOpen(false)}
                aria-label="Fechar modal de certidão"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSubmitCert(e)}
              className="p-5 space-y-3.5"
            >
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-300">
                  Nome da Certidão *
                </label>
                <input
                  type="text"
                  data-testid="cert-input-name"
                  value={certForm.name}
                  onChange={(e) =>
                    setCertForm((p) => ({ ...p, name: e.target.value }))
                  }
                  placeholder="Ex.: CND Federal / CRF FGTS / CNDT"
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                />
                {certErrors.name && (
                  <p className="text-[11px] text-rose-400">{certErrors.name}</p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-300">
                    Órgão Emissor *
                  </label>
                  <input
                    type="text"
                    data-testid="cert-input-issuer"
                    value={certForm.issuer}
                    onChange={(e) =>
                      setCertForm((p) => ({ ...p, issuer: e.target.value }))
                    }
                    placeholder="Ex.: Receita Federal / Caixa / SEFAZ"
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                  />
                  {certErrors.issuer && (
                    <p className="text-[11px] text-rose-400">{certErrors.issuer}</p>
                  )}
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-300">
                    Nº / Código de Controle
                  </label>
                  <input
                    type="text"
                    value={certForm.certificateNumber}
                    onChange={(e) =>
                      setCertForm((p) => ({
                        ...p,
                        certificateNumber: e.target.value,
                      }))
                    }
                    placeholder="Código de autenticidade"
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white font-mono outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-300">
                    Data de Emissão
                  </label>
                  <input
                    type="date"
                    value={certForm.issueDate}
                    onChange={(e) =>
                      setCertForm((p) => ({ ...p, issueDate: e.target.value }))
                    }
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white font-mono outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-300">
                    Data de Validade *
                  </label>
                  <input
                    type="date"
                    data-testid="cert-input-expiry"
                    value={certForm.expiryDate}
                    onChange={(e) =>
                      setCertForm((p) => ({ ...p, expiryDate: e.target.value }))
                    }
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white font-mono outline-none"
                  />
                  {certErrors.expiryDate && (
                    <p className="text-[11px] text-rose-400">
                      {certErrors.expiryDate}
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-300">
                  Link Oficial do Portal (para renovar rápido)
                </label>
                <input
                  type="url"
                  value={certForm.portalUrl}
                  onChange={(e) =>
                    setCertForm((p) => ({ ...p, portalUrl: e.target.value }))
                  }
                  placeholder="https://..."
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-300">
                  Observações
                </label>
                <input
                  type="text"
                  value={certForm.notes}
                  onChange={(e) =>
                    setCertForm((p) => ({ ...p, notes: e.target.value }))
                  }
                  placeholder="Ex.: Renovação mensal obrigatória para recebimento"
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                />
              </div>

              <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={savingCert}
                  onClick={() => setCertModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  data-testid="save-cert-submit-btn"
                  disabled={savingCert}
                  className="px-5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-50"
                >
                  {savingCert ? 'Salvando...' : 'Salvar Certidão'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: BUSCA E IMPORTAÇÃO AUTOMÁTICA DO PNCP (LEI 14.133/2021)        */}
      {/* ===================================================================== */}
      {pncpModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-xs overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pncp-modal-title"
          data-testid="pncp-modal"
        >
          <div
            ref={pncpModalRef}
            tabIndex={-1}
            className="w-full max-w-4xl max-h-[92vh] bg-[#111827] border border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Cabeçalho */}
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <Globe className="w-5 h-5 text-cyan-400 shrink-0" aria-hidden="true" />
                <div>
                  <h3
                    id="pncp-modal-title"
                    className="text-base font-bold text-white"
                  >
                    Integração PNCP — Portal Nacional de Contratações Públicas
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Busque editais abertos por UF e palavra-chave ou importe direto por link / código PNCP puxando itens e vinculando ao seu estoque.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={pncpLoading || Boolean(pncpImportingCode)}
                onClick={() => setPncpModalOpen(false)}
                aria-label="Fechar modal do PNCP"
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Seletor de Abas do Modal PNCP */}
            <div className="px-5 pt-3.5 border-b border-slate-800 bg-[#0B0F17] flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="pncp-tab-search"
                onClick={() => {
                  setPncpTab('search');
                  setPncpError(null);
                }}
                className={`px-3.5 py-2 rounded-t-lg text-xs font-bold border-b-2 transition-colors cursor-pointer ${
                  pncpTab === 'search'
                    ? 'border-cyan-400 text-cyan-300 bg-[#111827]'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                1. Buscar Editais Abertos por UF e Palavra-chave
              </button>

              <button
                type="button"
                data-testid="pncp-tab-direct"
                onClick={() => {
                  setPncpTab('direct');
                  setPncpError(null);
                }}
                className={`px-3.5 py-2 rounded-t-lg text-xs font-bold border-b-2 transition-colors cursor-pointer ${
                  pncpTab === 'direct'
                    ? 'border-cyan-400 text-cyan-300 bg-[#111827]'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                2. Importar por Link ou Código PNCP
              </button>
            </div>

            {/* Corpo do Modal PNCP */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {pncpError && (
                <div
                  role="alert"
                  data-testid="pncp-error-banner"
                  className="rounded-xl bg-rose-950/70 border border-rose-500/40 p-3.5 flex items-start gap-2.5 text-xs text-rose-100"
                >
                  <AlertTriangle
                    className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{pncpError}</span>
                </div>
              )}

              {/* ABA 1: IMPORTAR POR LINK OU CÓDIGO PNCP */}
              {pncpTab === 'direct' && (
                <div className="space-y-4">
                  <form
                    onSubmit={(e) => void handleFetchPncpDirect(e)}
                    className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-3"
                  >
                    <label
                      htmlFor="pncp-direct-input"
                      className="block text-xs font-bold text-white"
                    >
                      Cole o Link do Edital no PNCP ou o Número de Controle PNCP
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        id="pncp-direct-input"
                        data-testid="pncp-direct-input"
                        type="text"
                        value={pncpDirectInput}
                        onChange={(e) => setPncpDirectInput(e.target.value)}
                        placeholder="Ex.: https://pncp.gov.br/app/editais/00394460000141/2026/1 ou 00394460000141-1-000001/2026"
                        className="flex-1 bg-[#111827] border border-slate-700 focus:border-cyan-400 rounded-lg px-3.5 py-2.5 text-xs text-white font-mono outline-none"
                      />
                      <button
                        type="submit"
                        data-testid="pncp-fetch-direct-btn"
                        disabled={pncpLoading}
                        className="min-h-[40px] px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        {pncpLoading ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Consultando PNCP...</span>
                          </>
                        ) : (
                          <>
                            <Download className="w-4 h-4" />
                            <span>Puxar Edital e Itens</span>
                          </>
                        )}
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Formatos aceitos: link completo do portal (<code className="text-slate-300">pncp.gov.br/app/editais/CNPJ/ANO/SEQ</code>), código de controle (<code className="text-slate-300">CNPJ-1-SEQUENCIAL/ANO</code>) ou formato curto (<code className="text-slate-300">CNPJ/ANO/SEQUENCIAL</code>).
                    </p>
                  </form>

                  {/* Pré-visualização do Edital Carregado */}
                  {pncpImportedPreview && (
                    <div
                      data-testid="pncp-imported-preview"
                      className="bg-[#0B0F17] border border-cyan-500/40 rounded-xl p-4 space-y-4"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono">
                            <span className="font-bold text-cyan-400">
                              {pncpImportedPreview.processNumber}
                            </span>
                            <span className="text-slate-600">&middot;</span>
                            <span className="text-slate-200 font-sans font-semibold">
                              {BID_MODALITY_LABELS[pncpImportedPreview.modality]}
                            </span>
                            <span className="text-slate-600">&middot;</span>
                            <span className="text-slate-400">
                              {pncpImportedPreview.identifier.canonicalCode}
                            </span>
                          </div>
                          <h4 className="text-sm font-bold text-white break-words">
                            {pncpImportedPreview.agencyName}
                          </h4>
                          <p className="text-xs text-slate-400 font-mono">
                            CNPJ: {pncpImportedPreview.agencyCnpj}
                            {pncpImportedPreview.agencyCityState
                              ? ` · ${pncpImportedPreview.agencyCityState}`
                              : ''}
                            {pncpImportedPreview.sessionDate
                              ? ` · Sessão: ${formatIsoDateToPtBr(
                                  pncpImportedPreview.sessionDate
                                )}`
                              : ''}
                          </p>
                        </div>

                        <button
                          type="button"
                          data-testid="pncp-confirm-import-btn"
                          onClick={() =>
                            applyPncpProcurementToBidForm(pncpImportedPreview)
                          }
                          className="min-h-[40px] px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Carregar no Formulário da Licitação</span>
                        </button>
                      </div>

                      <p className="text-xs text-slate-300 break-words">
                        <strong className="text-slate-400">Objeto: </strong>
                        {pncpImportedPreview.objectSummary}
                      </p>

                      {/* Lista de Itens Puxados + Vínculo com Estoque */}
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                          <span className="text-slate-300 font-bold">
                            Itens do Edital ({pncpImportedPreview.items.length})
                          </span>
                          <span className="text-emerald-400">
                            {pncpImportedPreview.matchedItemsCount} item(ns) vinculado(s) automaticamente ao estoque
                          </span>
                        </div>

                        {pncpImportedPreview.items.length === 0 ? (
                          <p className="text-xs text-slate-400 bg-[#111827] border border-slate-800 rounded-lg p-3">
                            O cabeçalho do edital foi localizado, mas o órgão não publicou itens detalhados na API ou a lista está vazia. Você poderá adicionar os itens no formulário a seguir.
                          </p>
                        ) : (
                          <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
                            {pncpImportedPreview.items.map((it) => {
                              const matchLabel =
                                pncpImportedPreview.itemMatches[it.id];
                              return (
                                <div
                                  key={it.id}
                                  className="bg-[#111827] border border-slate-800 rounded-lg p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0 space-y-0.5">
                                    <div className="flex items-center gap-2">
                                      <span className="font-mono font-bold text-orange-400">
                                        Item {it.itemNumber}
                                      </span>
                                      <span className="text-white font-semibold truncate">
                                        {it.description}
                                      </span>
                                    </div>
                                    {matchLabel ? (
                                      <p className="text-[11px] text-emerald-400 font-mono">
                                        Vinculado ao Estoque: {matchLabel} · Custo:{' '}
                                        {formatCurrencyBRL(it.costUnitPrice)}
                                      </p>
                                    ) : (
                                      <p className="text-[11px] text-slate-500">
                                        Sem correspondência direta no estoque
                                      </p>
                                    )}
                                  </div>
                                  <div className="font-mono text-right shrink-0 tabular-nums">
                                    <span className="text-slate-300">
                                      {it.quantity} {it.unit} &times; Ref.{' '}
                                      <strong className="text-white">
                                        {formatCurrencyBRL(it.referenceUnitPrice)}
                                      </strong>
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ABA 2: BUSCAR EDITAIS ABERTOS POR UF E PALAVRA-CHAVE */}
              {pncpTab === 'search' && (
                <div className="space-y-4">
                  <form
                    onSubmit={(e) => void handleSearchPncpOpenBids(e)}
                    className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-3"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-2 space-y-1">
                        <label
                          htmlFor="pncp-search-uf"
                          className="block text-[11px] font-semibold text-slate-300"
                        >
                          Estado (UF)
                        </label>
                        <select
                          id="pncp-search-uf"
                          data-testid="pncp-search-uf"
                          value={pncpSearchUf}
                          onChange={(e) => setPncpSearchUf(e.target.value)}
                          className="w-full bg-[#111827] border border-slate-700 focus:border-cyan-400 rounded-lg px-2.5 py-2 text-xs text-white font-mono outline-none"
                        >
                          <option value="ALL">Brasil (Todas)</option>
                          {BRAZIL_UF_LIST.map((uf) => (
                            <option key={uf} value={uf}>
                              {uf}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-4 space-y-1">
                        <label
                          htmlFor="pncp-search-modality"
                          className="block text-[11px] font-semibold text-slate-300"
                        >
                          Modalidade no PNCP
                        </label>
                        <select
                          id="pncp-search-modality"
                          value={pncpSearchModality}
                          onChange={(e) =>
                            setPncpSearchModality(e.target.value as BidModality)
                          }
                          className="w-full bg-[#111827] border border-slate-700 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-white outline-none"
                        >
                          <option value="pregao_eletronico">
                            Pregão Eletrônico
                          </option>
                          <option value="dispensa_eletronica">
                            Dispensa de Licitação
                          </option>
                          <option value="inexigibilidade">
                            Inexigibilidade
                          </option>
                        </select>
                      </div>

                      <div className="sm:col-span-4 space-y-1">
                        <label
                          htmlFor="pncp-search-keyword"
                          className="block text-[11px] font-semibold text-slate-300"
                        >
                          Palavra-chave no Objeto / Órgão
                        </label>
                        <input
                          id="pncp-search-keyword"
                          data-testid="pncp-search-keyword"
                          type="text"
                          value={pncpSearchKeyword}
                          onChange={(e) => setPncpSearchKeyword(e.target.value)}
                          placeholder="Opcional — ex.: peças, mangueira, hidráulica, filtro..."
                          className="w-full bg-[#111827] border border-slate-700 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-white outline-none"
                        />
                      </div>

                      <div className="sm:col-span-2 flex items-end">
                        <button
                          type="submit"
                          data-testid="pncp-search-submit-btn"
                          disabled={pncpLoading}
                          className="w-full min-h-[36px] px-3 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {pncpLoading ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Search className="w-4 h-4" />
                          )}
                          <span>Buscar</span>
                        </button>
                      </div>
                    </div>

                    {/* Linha de atalhos de palavras-chave + controle segmentado Abertos / Encerrados */}
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pt-1 border-t border-slate-800/80">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="text-slate-400">Sugestões rápidas:</span>
                        {[
                          'mangueira',
                          'hidráulica',
                          'filtro',
                          'óleo',
                          'peças',
                          'frota',
                          'conexão',
                        ].map((kw) => (
                          <button
                            key={kw}
                            type="button"
                            onClick={() => setPncpSearchKeyword(kw)}
                            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono whitespace-nowrap cursor-pointer transition-colors"
                          >
                            {kw}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setPncpSearchKeyword('')}
                          className="px-2 py-1 rounded bg-slate-800/60 hover:bg-slate-700 text-slate-400 whitespace-nowrap cursor-pointer transition-colors"
                        >
                          Todos os objetos
                        </button>
                      </div>

                      <div
                        className="inline-flex items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg self-start md:self-auto shrink-0"
                        role="group"
                        aria-label="Filtro de prazo dos editais"
                      >
                        <button
                          type="button"
                          data-testid="pncp-filter-open-only"
                          aria-pressed={!pncpIncludeClosed}
                          onClick={() => setPncpIncludeClosed(false)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                            !pncpIncludeClosed
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          Somente abertos
                        </button>
                        <button
                          type="button"
                          data-testid="pncp-filter-include-closed"
                          aria-pressed={pncpIncludeClosed}
                          onClick={() => setPncpIncludeClosed(true)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                            pncpIncludeClosed
                              ? 'bg-slate-700 text-white'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          Incluir encerrados
                        </button>
                      </div>
                    </div>
                  </form>

                  {/* Resultados da Busca no PNCP */}
                  {pncpSearchExecuted && !pncpLoading && (
                    <div className="space-y-2.5" data-testid="pncp-search-results">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                        <span className="font-mono tabular-nums">
                          {!pncpIncludeClosed ? (
                            <>
                              <strong className="text-emerald-400">
                                {pncpSearchStats.openCount}
                              </strong>{' '}
                              edital(is) aberto(s) · mais urgentes primeiro
                              {pncpSearchStats.closedCount > 0 && (
                                <span className="text-slate-500">
                                  {' '}
                                  · {pncpSearchStats.closedCount} encerrado(s)/inativo(s) oculto(s)
                                </span>
                              )}
                            </>
                          ) : (
                            <>
                              <strong className="text-emerald-400">
                                {pncpSearchStats.openCount}
                              </strong>{' '}
                              aberto(s) ·{' '}
                              <strong className="text-slate-300">
                                {pncpSearchStats.closedCount}
                              </strong>{' '}
                              encerrado(s)/inativo(s)
                            </>
                          )}
                        </span>
                      </div>

                      {pncpSearchStats.visible.length === 0 ? (
                        <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-6 text-center space-y-2.5">
                          <p className="text-xs font-bold text-white">
                            {!pncpIncludeClosed && pncpSearchStats.closedCount > 0
                              ? `Nenhum edital aberto encontrado agora com este filtro (${pncpSearchStats.closedCount} encerrado(s) recente(s) encontrado(s))`
                              : 'Nenhum edital encontrado com este filtro na consulta atual do PNCP'}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {!pncpIncludeClosed && pncpSearchStats.closedCount > 0
                              ? 'Você pode exibir os encerrados para consultar valores de referência, limpar a palavra-chave ou ampliar a UF para Brasil (Todas).'
                              : 'Experimente limpar a palavra-chave clicando em "Todos os objetos", trocar a UF para "Brasil (Todas)" ou colar o código direto do edital na Aba 2.'}
                          </p>
                          {!pncpIncludeClosed && pncpSearchStats.closedCount > 0 && (
                            <div className="pt-1">
                              <button
                                type="button"
                                onClick={() => setPncpIncludeClosed(true)}
                                className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold cursor-pointer transition-colors"
                              >
                                Exibir {pncpSearchStats.closedCount} edital(is) encerrado(s)
                              </button>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                          {pncpSearchStats.visible.map((item) => {
                            const isImportingThis =
                              pncpImportingCode === item.identifier.canonicalCode;
                            const closingLabel = formatPncpClosingDateTimePtBr(
                              item.closingDateTime,
                              item.sessionDate
                            );
                            const urgencyTone = !item.isOpen
                              ? 'text-slate-400'
                              : item.daysUntilClose === 0
                                ? 'text-rose-400'
                                : item.daysUntilClose !== null && item.daysUntilClose <= 3
                                  ? 'text-amber-400'
                                  : 'text-emerald-400';
                            const urgencyText = !item.isOpen
                              ? item.statusLabel
                              : item.daysUntilClose === 0
                                ? 'Encerra hoje'
                                : item.daysUntilClose === 1
                                  ? 'Urgente (amanhã)'
                                  : item.daysUntilClose !== null && item.daysUntilClose <= 3
                                    ? `Urgente (${item.daysUntilClose}d)`
                                    : item.daysUntilClose !== null
                                      ? `Aberto (${item.daysUntilClose}d)`
                                      : 'Aberto';

                            return (
                              <div
                                key={item.identifier.canonicalCode}
                                className={`bg-[#0B0F17] border rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 transition-colors ${
                                  item.isOpen
                                    ? 'border-slate-800 hover:border-cyan-500/40'
                                    : 'border-slate-800/70 opacity-75 hover:opacity-100'
                                }`}
                              >
                                <div className="space-y-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono tabular-nums">
                                    <span className="font-bold text-cyan-400">
                                      {item.processNumber}
                                    </span>
                                    <span className="text-slate-600" aria-hidden="true">&middot;</span>
                                    <span className="text-slate-300 font-sans">
                                      {item.modalityLabel}
                                    </span>
                                    {item.agencyCityState && (
                                      <>
                                        <span className="text-slate-600" aria-hidden="true">&middot;</span>
                                        <span className="text-slate-300 font-sans">
                                          {item.agencyCityState}
                                        </span>
                                      </>
                                    )}
                                    <span className="text-slate-600" aria-hidden="true">&middot;</span>
                                    <span className={`font-semibold ${urgencyTone}`}>
                                      {urgencyText}
                                      {closingLabel
                                        ? item.isOpen
                                          ? ` · Encerra ${closingLabel}`
                                          : ` · ${closingLabel}`
                                        : ''}
                                    </span>
                                  </div>

                                  <h5 className="text-xs font-bold text-white break-words">
                                    {item.agencyName}
                                  </h5>

                                  <p className="text-xs text-slate-300 break-words">
                                    {item.objectSummary}
                                  </p>

                                  <div className="flex flex-wrap items-center gap-x-3 text-[11px] font-mono tabular-nums text-slate-400">
                                    <span>PNCP: {item.identifier.canonicalCode}</span>
                                    {item.estimatedTotal > 0 && (
                                      <span className="text-emerald-400">
                                        Estimado:{' '}
                                        {formatCurrencyBRL(item.estimatedTotal)}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  <a
                                    href={item.portalUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                    <span>Ver no PNCP</span>
                                  </a>

                                  <button
                                    type="button"
                                    disabled={Boolean(pncpImportingCode)}
                                    onClick={() =>
                                      void handleImportFromSearchResult(item)
                                    }
                                    className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                                  >
                                    {isImportingThis ? (
                                      <>
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        <span>Puxando Itens...</span>
                                      </>
                                    ) : (
                                      <>
                                        <Download className="w-3.5 h-3.5" />
                                        <span>Importar + Vincular Estoque</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default BiddingView;
