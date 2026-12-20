import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Banknote,
  Check,
  CheckCircle2,
  Copy,
  FileCheck2,
  FileDown,
  FileSpreadsheet,
  History,
  Loader2,
  Lock,
  MessageCircle,
  Minus,
  Package,
  Plus,
  Receipt,
  Search,
  ShoppingCart,
  Trash2,
  Unlock,
  Wrench,
  X,
} from 'lucide-react';
import {
  downloadCsvFile,
  formatCurrencyBRL,
  formatQuantityBr,
  type Product,
} from '../erp/erpLogic';
import type { SellerItem } from '../erp/auxiliaryRegistrations';
import type {
  CustomerItem,
  PlateVehicleMatch,
} from '../erp/customerSupplierRegistrations';
import {
  getTodayIsoDate,
  type FinancialEntry,
} from '../erp/financialModule';
import { parseBrazilianDecimalInput } from '../erp/numericInputUtils';
import { fromCents, roundQuantity, toCents } from '../erp/pricingAndWhatsApp';
import type { CompanyProfile, ServiceItem } from '../erp/serviceCatalog';
import {
  POS_PAYMENT_METHODS_ORDER,
  POS_PAYMENT_METHOD_LABELS,
  buildFinancialEntryFromCashMovement,
  buildPosSaleWhatsAppReceipt,
  calculatePosCartTotals,
  calculatePosPaymentSettlement,
  computeCashShiftSummary,
  createNewCashShift,
  formatIsoDateTimeBr,
  formatPosPaymentSummaryText,
  generateCashShiftCsv,
  loadPosCashShifts,
  savePosCashShifts,
  type CashDrawerMovement,
  type CashMovementType,
  type CashRegisterShift,
  type PosCartItem,
  type PosPaymentMethod,
  type PosPaymentSplit,
  type PosSaleRecord,
} from '../erp/posCashRegisterModule';
import {
  downloadCashShiftClosingPdf,
  downloadPosReceiptPdf,
} from '../erp/posPdfGenerators';
import { VehiclePlateLookupInput } from './VehiclePlateLookupInput';

export interface PosSaleSubmissionPayload {
  shiftId: string;
  shiftCode: string;
  customerId?: string;
  customerName: string;
  customerDocument?: string;
  customerPhone?: string;
  vehiclePlate?: string;
  vehicleModel?: string;
  sellerName?: string;
  items: PosCartItem[];
  subtotal: number;
  discountValue: number;
  total: number;
  payments: PosPaymentSplit[];
  appliedByMethod: Record<PosPaymentMethod, number>;
  cashTendered: number;
  cashChange: number;
  notes?: string;
}

export interface PosCashRegisterViewProps {
  products: Product[];
  services: ServiceItem[];
  customers: CustomerItem[];
  sellers: SellerItem[];
  companyProfile: CompanyProfile;
  operatorName: string;
  operatorEmail?: string;
  canWriteFinance?: boolean;
  onCompletePosSale: (
    payload: PosSaleSubmissionPayload
  ) => Promise<{
    ok: boolean;
    saleRecord?: PosSaleRecord;
    errorMessage?: string;
  }>;
  onSaveCashMovementFinancial?: (entry: FinancialEntry) => Promise<void>;
  onNavigateToFiscal?: () => void;
  onNavigateToVehicleDossier?: (plate: string) => void;
}

type PosSubTab = 'pos' | 'drawer' | 'history';

function createInitialPaymentSplit(
  method: PosPaymentMethod = 'pix',
  amount = 0
): PosPaymentSplit {
  return {
    id: `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    method,
    amount,
  };
}

export const PosCashRegisterView: React.FC<PosCashRegisterViewProps> = ({
  products,
  services,
  customers,
  sellers,
  companyProfile,
  operatorName,
  operatorEmail,
  canWriteFinance = false,
  onCompletePosSale,
  onSaveCashMovementFinancial,
  onNavigateToFiscal,
  onNavigateToVehicleDossier,
}) => {
  const [subTab, setSubTab] = useState<PosSubTab>('pos');
  const [shifts, setShifts] = useState<CashRegisterShift[]>(() =>
    loadPosCashShifts()
  );

  const openShift = useMemo(
    () => shifts.find((s) => s.status === 'open') || null,
    [shifts]
  );
  const closedShifts = useMemo(
    () => shifts.filter((s) => s.status === 'closed'),
    [shifts]
  );

  // Estado de abertura de turno
  const [openingFloatInput, setOpeningFloatInput] = useState('200,00');
  const [openingOperatorInput, setOpeningOperatorInput] = useState(
    operatorName || 'Operador Balcão'
  );

  // Estado do Carrinho PDV
  const [catalogQuery, setCatalogQuery] = useState('');
  const [cartItems, setCartItems] = useState<PosCartItem[]>([]);
  const [showAdhocForm, setShowAdhocForm] = useState(false);
  const [adhocType, setAdhocType] = useState<'part' | 'service'>('part');
  const [adhocName, setAdhocName] = useState('');
  const [adhocQty, setAdhocQty] = useState('1');
  const [adhocPrice, setAdhocPrice] = useState('');

  // Cliente / Placa / Vendedor (opcional)
  const [showCustomerExtras, setShowCustomerExtras] = useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerDocument, setCustomerDocument] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [vehicleModel, setVehicleModel] = useState('');
  const [sellerName, setSellerName] = useState(
    () => sellers.find((s) => s.active)?.name || ''
  );
  const [saleNotes, setSaleNotes] = useState('');

  // Desconto & Pagamento Misto
  const [discountInput, setDiscountInput] = useState('');
  const [paymentSplits, setPaymentSplits] = useState<PosPaymentSplit[]>([
    createInitialPaymentSplit('pix', 0),
  ]);
  const [paymentInputs, setPaymentInputs] = useState<Record<string, string>>({});

  // Finalização & Pós-venda imediato
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [lastCompletedSale, setLastCompletedSale] =
    useState<PosSaleRecord | null>(null);
  const [copiedReceiptId, setCopiedReceiptId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Sangria / Reforço
  const [movType, setMovType] = useState<CashMovementType>('sangria');
  const [movAmountInput, setMovAmountInput] = useState('');
  const [movReason, setMovReason] = useState('');
  const [movSyncFinance, setMovSyncFinance] = useState(false);
  const [isSavingMovement, setIsSavingMovement] = useState(false);

  // Fechamento de caixa
  const [countedCashInput, setCountedCashInput] = useState('');
  const [closingNotes, setClosingNotes] = useState('');

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const showFeedback = (
    message: string,
    type: 'success' | 'error' = 'success'
  ) => {
    setFeedback({ type, message });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, type === 'error' ? 6000 : 4500);
  };

  const updateShifts = (updater: (prev: CashRegisterShift[]) => CashRegisterShift[]) => {
    setShifts((prev) => savePosCashShifts(updater(prev)));
  };

  // Busca instantânea unificada (Peças + Serviços)
  const catalogMatches = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    if (!q) return [];

    const partMatches = products
      .filter((p) => {
        const hay = `${p.sku} ${p.name} ${p.oem || ''} ${p.brand || ''} ${p.category || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 8)
      .map((p) => ({
        kind: 'part' as const,
        id: p.id,
        sku: p.sku,
        name: p.name,
        brand: p.brand,
        price: Number(p.referencePrice || 0),
        cost: Number(p.costPrice || 0),
        stock: Number(p.stock ?? 0),
        subtitle: `${p.sku}${p.brand ? ` · ${p.brand}` : ''} · Estoque: ${formatQuantityBr(p.stock ?? 0)}`,
      }));

    const svcMatches = services
      .filter((s) => {
        if (!s.active) return false;
        const hay = `${s.code} ${s.name} ${s.category}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 4)
      .map((s) => ({
        kind: 'service' as const,
        id: s.id,
        sku: s.code,
        name: s.name,
        brand: undefined,
        price: Number(s.defaultPrice || 0),
        cost: 0,
        stock: undefined,
        subtitle: `Serviço · ${s.code} · ${s.category}`,
      }));

    return [...partMatches, ...svcMatches].slice(0, 10);
  }, [catalogQuery, products, services]);

  const discountNumeric = useMemo(() => {
    const parsed = parseBrazilianDecimalInput(discountInput);
    return typeof parsed === 'number' && parsed > 0 ? parsed : 0;
  }, [discountInput]);

  const cartTotals = useMemo(
    () => calculatePosCartTotals(cartItems, discountNumeric),
    [cartItems, discountNumeric]
  );

  // Mantém linha única sincronizada com o total se houver 1 forma de pagamento e o usuário ainda não digitou valor customizado
  const effectivePaymentSplits = useMemo(() => {
    if (paymentSplits.length === 1 && paymentInputs[paymentSplits[0].id] === undefined) {
      return [{ ...paymentSplits[0], amount: cartTotals.total }];
    }
    return paymentSplits;
  }, [paymentSplits, paymentInputs, cartTotals.total]);

  const settlement = useMemo(
    () => calculatePosPaymentSettlement(cartTotals.total, effectivePaymentSplits),
    [cartTotals.total, effectivePaymentSplits]
  );

  const openShiftSummary = useMemo(
    () => (openShift ? computeCashShiftSummary(openShift) : null),
    [openShift]
  );

  // Adicionar item ao carrinho
  const handleAddCatalogMatch = (match: (typeof catalogMatches)[number]) => {
    setLastCompletedSale(null);
    setCartItems((prev) => {
      const existing = prev.find(
        (it) =>
          it.itemType === match.kind &&
          (match.kind === 'part'
            ? it.catalogProductId === match.id
            : it.catalogServiceId === match.id)
      );
      if (existing) {
        return prev.map((it) =>
          it.lineId === existing.lineId
            ? { ...it, quantity: roundQuantity(it.quantity + 1, 4) }
            : it
        );
      }
      return [
        ...prev,
        {
          lineId: `pos_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          itemType: match.kind,
          catalogProductId: match.kind === 'part' ? match.id : undefined,
          catalogServiceId: match.kind === 'service' ? match.id : undefined,
          sku: match.sku,
          name: match.name,
          brand: match.brand,
          quantity: 1,
          unitPrice: match.price,
          unitCost: match.cost > 0 ? match.cost : undefined,
          availableStock: match.stock,
        },
      ];
    });
    setCatalogQuery('');
    searchInputRef.current?.focus();
  };

  const handleAddAdhocItem = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = adhocName.trim();
    const qty = parseBrazilianDecimalInput(adhocQty) ?? 1;
    const price = parseBrazilianDecimalInput(adhocPrice) ?? 0;
    if (!cleanName || qty <= 0 || price < 0) {
      showFeedback('Informe descrição, quantidade válida e valor do item avulso.', 'error');
      return;
    }
    setLastCompletedSale(null);
    setCartItems((prev) => [
      ...prev,
      {
        lineId: `adhoc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        itemType: adhocType,
        name: cleanName,
        quantity: roundQuantity(qty, 4),
        unitPrice: fromCents(toCents(price)),
      },
    ]);
    setAdhocName('');
    setAdhocQty('1');
    setAdhocPrice('');
    setShowAdhocForm(false);
  };

  const handleUpdateQty = (lineId: string, nextQty: number) => {
    if (nextQty <= 0) {
      setCartItems((prev) => prev.filter((it) => it.lineId !== lineId));
      return;
    }
    setCartItems((prev) =>
      prev.map((it) =>
        it.lineId === lineId ? { ...it, quantity: roundQuantity(nextQty, 4) } : it
      )
    );
  };

  const handleUpdatePrice = (lineId: string, raw: string) => {
    const parsed = parseBrazilianDecimalInput(raw);
    if (parsed === null || parsed < 0) return;
    setCartItems((prev) =>
      prev.map((it) =>
        it.lineId === lineId ? { ...it, unitPrice: fromCents(toCents(parsed)) } : it
      )
    );
  };

  // Pagamentos mistos
  const handleSelectQuickSingleMethod = (method: PosPaymentMethod) => {
    const split = createInitialPaymentSplit(method, cartTotals.total);
    setPaymentSplits([split]);
    setPaymentInputs({});
  };

  const handleAddPaymentSplit = (method: PosPaymentMethod) => {
    const currentSplits = effectivePaymentSplits;
    const currentSettlement = calculatePosPaymentSettlement(
      cartTotals.total,
      currentSplits
    );
    const defaultAmt =
      currentSettlement.remainingAmount > 0
        ? currentSettlement.remainingAmount
        : 0;
    const newSplit = createInitialPaymentSplit(method, defaultAmt);
    const nextSplits = [...currentSplits, newSplit];
    setPaymentSplits(nextSplits);
    setPaymentInputs((prev) => {
      const next = { ...prev };
      for (const s of nextSplits) {
        if (next[s.id] === undefined) {
          next[s.id] = s.amount.toFixed(2).replace('.', ',');
        }
      }
      return next;
    });
  };

  const handleUpdateSplitAmount = (id: string, raw: string) => {
    setPaymentInputs((prev) => ({ ...prev, [id]: raw }));
    const parsed = parseBrazilianDecimalInput(raw);
    const num = typeof parsed === 'number' && parsed >= 0 ? parsed : 0;
    setPaymentSplits((prev) =>
      prev.map((s) => (s.id === id ? { ...s, amount: num } : s))
    );
  };

  const handleUpdateSplitMethod = (id: string, method: PosPaymentMethod) => {
    setPaymentSplits((prev) =>
      prev.map((s) => (s.id === id ? { ...s, method } : s))
    );
  };

  const handleRemoveSplit = (id: string) => {
    if (paymentSplits.length <= 1) return;
    setPaymentSplits((prev) => prev.filter((s) => s.id !== id));
    setPaymentInputs((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const handleQuickCashPreset = (splitId: string, cashValue: number) => {
    const formatted = cashValue.toFixed(2).replace('.', ',');
    setPaymentInputs((prev) => ({ ...prev, [splitId]: formatted }));
    setPaymentSplits((prev) =>
      prev.map((s) => (s.id === splitId ? { ...s, amount: cashValue } : s))
    );
  };

  const handleApplyPlateMatch = (match: PlateVehicleMatch) => {
    setSelectedCustomerId(match.customer.id);
    setCustomerName(match.customer.name);
    setCustomerDocument(match.customer.document || '');
    setCustomerPhone(match.customer.phone || '');
    setVehiclePlate(
      (match.vehicle.licensePlate || match.normalizedPlate).toUpperCase()
    );
    setVehicleModel(match.vehicle.model || '');
  };

  const resetCartForNextSale = () => {
    setCartItems([]);
    setDiscountInput('');
    setSelectedCustomerId('');
    setCustomerName('');
    setCustomerDocument('');
    setCustomerPhone('');
    setVehiclePlate('');
    setVehicleModel('');
    setSaleNotes('');
    setShowCustomerExtras(false);
    setPaymentSplits([createInitialPaymentSplit('pix', 0)]);
    setPaymentInputs({});
    searchInputRef.current?.focus();
  };

  // Abertura de turno de caixa
  const handleOpenCashShift = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedFloat = parseBrazilianDecimalInput(openingFloatInput) ?? 0;
    const newShift = createNewCashShift({
      existingShifts: shifts,
      operatorName: openingOperatorInput.trim() || operatorName || 'Operador Balcão',
      operatorEmail,
      openingFloat: Math.max(0, parsedFloat),
    });
    updateShifts((prev) => [newShift, ...prev]);
    showFeedback(
      `Caixa ${newShift.shiftCode} aberto com fundo inicial de ${formatCurrencyBRL(newShift.openingFloat)}.`
    );
  };

  // Finalizar venda no PDV
  const handleFinalizeSale = async () => {
    if (!openShift) {
      showFeedback('Abra o caixa do turno antes de finalizar vendas no balcão.', 'error');
      return;
    }
    if (cartItems.length === 0) {
      showFeedback('Adicione ao menos 1 peça ou serviço ao carrinho.', 'error');
      return;
    }
    if (!settlement.isSettled) {
      if (settlement.nonCashExcess > 0) {
        showFeedback(
          `Pagamentos em PIX/Cartão/Faturado excedem o total em ${formatCurrencyBRL(settlement.nonCashExcess)}.`,
          'error'
        );
      } else {
        showFeedback(
          `Faltam ${formatCurrencyBRL(settlement.remainingAmount)} para completar o pagamento da venda.`,
          'error'
        );
      }
      return;
    }

    setIsFinalizing(true);
    try {
      const result = await onCompletePosSale({
        shiftId: openShift.id,
        shiftCode: openShift.shiftCode,
        customerId: selectedCustomerId || undefined,
        customerName: customerName.trim() || 'Consumidor Balcão',
        customerDocument: customerDocument.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        vehiclePlate: vehiclePlate.trim().toUpperCase() || undefined,
        vehicleModel: vehicleModel.trim() || undefined,
        sellerName: sellerName.trim() || openShift.operatorName,
        items: cartItems,
        subtotal: cartTotals.subtotal,
        discountValue: cartTotals.discountValue,
        total: cartTotals.total,
        payments: effectivePaymentSplits.filter((p) => p.amount > 0),
        appliedByMethod: settlement.appliedByMethod,
        cashTendered: settlement.cashTendered,
        cashChange: settlement.cashChange,
        notes: saleNotes.trim() || undefined,
      });

      if (!result.ok || !result.saleRecord) {
        showFeedback(
          result.errorMessage || 'Não foi possível finalizar a venda no PDV.',
          'error'
        );
        return;
      }

      const completed = result.saleRecord;
      updateShifts((prev) =>
        prev.map((s) =>
          s.id === openShift.id
            ? { ...s, sales: [completed, ...s.sales] }
            : s
        )
      );
      setLastCompletedSale(completed);
      resetCartForNextSale();
      showFeedback(
        `Venda ${completed.protocol} concluída (${formatCurrencyBRL(completed.total)}) — estoque baixado e caixa atualizado!`
      );
    } finally {
      setIsFinalizing(false);
    }
  };

  // Sangria / Reforço
  const handleAddCashMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openShift) return;
    const amount = parseBrazilianDecimalInput(movAmountInput) ?? 0;
    const cleanReason = movReason.trim();
    if (amount <= 0 || cleanReason.length < 3) {
      showFeedback('Informe um valor válido e o motivo da movimentação.', 'error');
      return;
    }

    setIsSavingMovement(true);
    try {
      const movement: CashDrawerMovement = {
        id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        shiftId: openShift.id,
        type: movType,
        amount: fromCents(toCents(amount)),
        reason: cleanReason,
        operatorName: openShift.operatorName,
        createdAtIso: new Date().toISOString(),
        syncedToFinance: false,
      };

      if (movSyncFinance && canWriteFinance && onSaveCashMovementFinancial) {
        const entry = buildFinancialEntryFromCashMovement({
          movement,
          shiftCode: openShift.shiftCode,
          dateIso: getTodayIsoDate(),
        });
        await onSaveCashMovementFinancial(entry);
        movement.syncedToFinance = true;
      }

      updateShifts((prev) =>
        prev.map((s) =>
          s.id === openShift.id
            ? { ...s, movements: [movement, ...s.movements] }
            : s
        )
      );
      setMovAmountInput('');
      setMovReason('');
      showFeedback(
        `${movType === 'sangria' ? 'Sangria' : 'Reforço'} de ${formatCurrencyBRL(movement.amount)} registrado no caixa.`
      );
    } catch (err) {
      showFeedback(
        err instanceof Error
          ? err.message
          : 'Erro ao lançar movimentação no financeiro.',
        'error'
      );
    } finally {
      setIsSavingMovement(false);
    }
  };

  // Fechar turno de caixa
  const handleCloseCashShift = (e: React.FormEvent) => {
    e.preventDefault();
    if (!openShift || !openShiftSummary) return;
    const counted = parseBrazilianDecimalInput(countedCashInput);
    if (counted === null || counted < 0) {
      showFeedback('Informe o valor em dinheiro contado na gaveta para fechar o caixa.', 'error');
      return;
    }

    const closedShift: CashRegisterShift = {
      ...openShift,
      status: 'closed',
      closedAtIso: new Date().toISOString(),
      countedCashAmount: fromCents(toCents(counted)),
      closingNotes: closingNotes.trim() || undefined,
    };

    updateShifts((prev) =>
      prev.map((s) => (s.id === openShift.id ? closedShift : s))
    );
    setCountedCashInput('');
    setClosingNotes('');
    downloadCashShiftClosingPdf({ shift: closedShift, companyProfile });
    showFeedback(
      `Caixa ${closedShift.shiftCode} encerrado com sucesso! Relatório PDF de fechamento baixado.`
    );
    setSubTab('history');
  };

  const countedCashPreview = useMemo(() => {
    if (!openShiftSummary) return null;
    const parsed = parseBrazilianDecimalInput(countedCashInput);
    if (parsed === null || parsed < 0) return null;
    return fromCents(
      toCents(parsed) - toCents(openShiftSummary.expectedCashInDrawer)
    );
  }, [countedCashInput, openShiftSummary]);

  const lastSaleWa = useMemo(
    () =>
      lastCompletedSale
        ? buildPosSaleWhatsAppReceipt({
            sale: lastCompletedSale,
            companyName: companyProfile.companyName,
          })
        : null,
    [lastCompletedSale, companyProfile.companyName]
  );

  return (
    <div className="space-y-5" data-testid="pos-cash-register-view">
      {/* Cabeçalho + Sub-abas */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white tracking-tight">
            Balcão Rápido (PDV) &amp; Fechamento de Caixa Diário
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Venda expressa com pagamento misto, troco automático, baixa de estoque imediata, lançamento no financeiro e conferência de gaveta por turno.
          </p>
        </div>

        <div
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#090D16] border border-slate-800 self-start lg:self-auto"
          role="tablist"
          aria-label="Seções do Balcão PDV e Caixa"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'pos'}
            data-testid="pos-subtab-balcao"
            onClick={() => setSubTab('pos')}
            className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${
              subTab === 'pos'
                ? 'bg-slate-800 text-white ring-1 ring-inset ring-slate-700'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <ShoppingCart
              className={`w-3.5 h-3.5 ${subTab === 'pos' ? 'text-orange-400' : 'text-slate-500'}`}
            />
            <span>Balcão Rápido</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'drawer'}
            data-testid="pos-subtab-drawer"
            onClick={() => setSubTab('drawer')}
            className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${
              subTab === 'drawer'
                ? 'bg-slate-800 text-white ring-1 ring-inset ring-slate-700'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Banknote
              className={`w-3.5 h-3.5 ${subTab === 'drawer' ? 'text-orange-400' : 'text-slate-500'}`}
            />
            <span>Caixa &amp; Fechamento</span>
            <span
              className={`font-mono text-[11px] ${
                openShift ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              · {openShift ? 'Aberto' : 'Fechado'}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'history'}
            data-testid="pos-subtab-history"
            onClick={() => setSubTab('history')}
            className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${
              subTab === 'history'
                ? 'bg-slate-800 text-white ring-1 ring-inset ring-slate-700'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <History
              className={`w-3.5 h-3.5 ${subTab === 'history' ? 'text-orange-400' : 'text-slate-500'}`}
            />
            <span>Turnos Anteriores</span>
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              {closedShifts.length}
            </span>
          </button>
        </div>
      </div>

      {/* Faixa de Status do Turno de Caixa */}
      {openShift && openShiftSummary ? (
        <div className="bg-[#111827] border border-slate-800 rounded-xl px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
            <span className="font-semibold text-emerald-400 inline-flex items-center gap-1.5">
              <Unlock className="w-3.5 h-3.5" />
              <span>Caixa Aberto</span>
            </span>
            <span className="text-slate-600">&middot;</span>
            <span className="font-mono font-bold text-white">
              {openShift.shiftCode}
            </span>
            <span className="text-slate-600">&middot;</span>
            <span className="text-slate-300">
              Operador: {openShift.operatorName}
            </span>
            <span className="text-slate-600">&middot;</span>
            <span className="font-mono tabular-nums text-slate-300">
              {openShiftSummary.salesCount} venda(s) ·{' '}
              {formatCurrencyBRL(openShiftSummary.netSalesTotal)}
            </span>
            <span className="text-slate-600">&middot;</span>
            <span className="font-mono tabular-nums text-orange-300 font-semibold">
              Gaveta: {formatCurrencyBRL(openShiftSummary.expectedCashInDrawer)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSubTab('drawer')}
              className="px-3 py-1.5 rounded-lg bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowDownCircle className="w-3.5 h-3.5 text-amber-400" />
              <span>Sangria / Reforço</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('drawer')}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5 text-orange-400" />
              <span>Conferir &amp; Fechar Caixa</span>
            </button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={handleOpenCashShift}
          data-testid="open-cash-shift-form"
          className="bg-[#111827] border border-amber-500/40 rounded-xl p-4 flex flex-col lg:flex-row lg:items-end justify-between gap-4"
        >
          <div className="space-y-1">
            <div className="text-sm font-bold text-white inline-flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-400" />
              <span>Nenhum caixa aberto no momento</span>
            </div>
            <p className="text-xs text-slate-400">
              Informe o fundo de troco inicial em dinheiro na gaveta para abrir o turno e registrar vendas no Balcão Rápido.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                Operador do Turno
              </label>
              <input
                type="text"
                value={openingOperatorInput}
                onChange={(e) => setOpeningOperatorInput(e.target.value)}
                className="w-44 bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                Fundo de Troco (R$)
              </label>
              <input
                type="text"
                data-testid="opening-float-input"
                value={openingFloatInput}
                onChange={(e) => setOpeningFloatInput(e.target.value)}
                placeholder="200,00"
                className="w-32 bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs font-mono tabular-nums text-white outline-none"
              />
            </div>

            <button
              type="submit"
              data-testid="open-cash-shift-btn"
              className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Unlock className="w-4 h-4" />
              <span>Abrir Caixa do Turno</span>
            </button>
          </div>
        </form>
      )}

      {feedback && (
        <div
          role="status"
          className={`rounded-lg px-4 py-2.5 text-xs flex items-center justify-between border ${
            feedback.type === 'error'
              ? 'bg-rose-950/60 border-rose-700/70 text-rose-200'
              : 'bg-emerald-950/50 border-emerald-800/70 text-emerald-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-300 hover:text-white cursor-pointer"
            aria-label="Fechar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Banner Pós-Venda Concluída (Recibo PDF / WhatsApp / Fiscal) */}
      {lastCompletedSale && subTab === 'pos' && (
        <div
          data-testid="pos-sale-completed-banner"
          className="bg-emerald-950/40 border border-emerald-500/40 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
        >
          <div className="space-y-1">
            <div className="text-sm font-bold text-emerald-300 inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              <span>
                Venda {lastCompletedSale.protocol} concluída —{' '}
                {formatCurrencyBRL(lastCompletedSale.total)}
              </span>
            </div>
            <p className="text-xs text-emerald-100/80">
              {lastCompletedSale.customerName} ·{' '}
              {formatPosPaymentSummaryText(lastCompletedSale.appliedByMethod)}
              {lastCompletedSale.cashChange > 0
                ? ` · Troco: ${formatCurrencyBRL(lastCompletedSale.cashChange)}`
                : ''}
              {lastCompletedSale.stockDeducted ? ' · Estoque baixado' : ''}
              {lastCompletedSale.financialSynced ? ' · Lançado no Financeiro' : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="pos-download-receipt-btn"
              onClick={() =>
                downloadPosReceiptPdf({
                  sale: lastCompletedSale,
                  companyProfile,
                })
              }
              className="px-3 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>Recibo PDF</span>
            </button>

            {lastSaleWa?.url && (
              <a
                href={lastSaleWa.url}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-2 rounded-lg bg-emerald-600/25 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 font-semibold text-xs inline-flex items-center gap-1.5"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>WhatsApp</span>
              </a>
            )}

            {lastSaleWa && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(lastSaleWa.message);
                    setCopiedReceiptId(lastCompletedSale.id);
                    window.setTimeout(() => setCopiedReceiptId(null), 2500);
                  } catch {
                    // ignore
                  }
                }}
                className="px-3 py-2 rounded-lg bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedReceiptId === lastCompletedSale.id ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copiar Recibo</span>
                  </>
                )}
              </button>
            )}

            {onNavigateToFiscal && (
              <button
                type="button"
                onClick={onNavigateToFiscal}
                className="px-3 py-2 rounded-lg bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-sky-300 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                <span>Emitir NF-e</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setLastCompletedSale(null)}
              className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Fechar confirmação"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* SUB-ABA 1: BALCÃO RÁPIDO (PDV)                                      */}
      {/* =================================================================== */}
      {subTab === 'pos' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Coluna Esquerda (7 cols): Busca Ultra-Rápida + Carrinho */}
          <div className="xl:col-span-7 space-y-4">
            {/* Barra de Busca de Peças & Serviços */}
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="pos-catalog-search"
                  className="text-xs font-bold text-white"
                >
                  Adicionar Peça ou Serviço (SKU, OEM ou Nome)
                </label>
                <button
                  type="button"
                  onClick={() => setShowAdhocForm((v) => !v)}
                  className="text-xs font-semibold text-orange-400 hover:text-orange-300 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{showAdhocForm ? 'Fechar Avulso' : 'Item Avulso'}</span>
                </button>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="pos-catalog-search"
                  ref={searchInputRef}
                  type="text"
                  data-testid="pos-catalog-search-input"
                  value={catalogQuery}
                  onChange={(e) => setCatalogQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && catalogMatches.length > 0) {
                      e.preventDefault();
                      handleAddCatalogMatch(catalogMatches[0]);
                    }
                  }}
                  placeholder="Digite código SKU, OEM ou nome da peça e pressione Enter para adicionar..."
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg pl-9 pr-3 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none"
                />
              </div>

              {/* Resultados da Busca */}
              {catalogMatches.length > 0 && (
                <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-[#0B0F17] max-h-64 overflow-y-auto">
                  {catalogMatches.map((m) => (
                    <button
                      key={`${m.kind}-${m.id}`}
                      type="button"
                      onClick={() => handleAddCatalogMatch(m)}
                      className="w-full px-3 py-2.5 text-left hover:bg-slate-800/70 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate flex items-center gap-1.5">
                          {m.kind === 'service' ? (
                            <Wrench className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                          ) : (
                            <Package className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                          )}
                          <span className="truncate">{m.name}</span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                          {m.subtitle}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xs font-bold font-mono tabular-nums text-emerald-400">
                          {formatCurrencyBRL(m.price)}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          + Adicionar
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {/* Formulário de Item Avulso */}
              {showAdhocForm && (
                <form
                  onSubmit={handleAddAdhocItem}
                  className="rounded-lg bg-[#0B0F17] border border-slate-800 p-3 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
                >
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Tipo
                    </label>
                    <select
                      value={adhocType}
                      onChange={(e) =>
                        setAdhocType(e.target.value as 'part' | 'service')
                      }
                      className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                    >
                      <option value="part">Peça</option>
                      <option value="service">Serviço</option>
                    </select>
                  </div>
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Descrição
                    </label>
                    <input
                      type="text"
                      value={adhocName}
                      onChange={(e) => setAdhocName(e.target.value)}
                      placeholder="Ex.: Abraçadeira inox 2 pol."
                      className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Qtd.
                    </label>
                    <input
                      type="text"
                      value={adhocQty}
                      onChange={(e) => setAdhocQty(e.target.value)}
                      className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-white outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Unit. (R$)
                    </label>
                    <input
                      type="text"
                      value={adhocPrice}
                      onChange={(e) => setAdhocPrice(e.target.value)}
                      placeholder="0,00"
                      className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-white outline-none"
                    />
                  </div>
                  <div className="sm:col-span-1">
                    <button
                      type="submit"
                      className="w-full py-1.5 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs cursor-pointer"
                    >
                      OK
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Carrinho da Venda */}
            <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 bg-[#0D131F] flex items-center justify-between">
                <span className="text-xs font-bold text-white">
                  Carrinho da Venda ({cartTotals.itemsCount} item(ns) ·{' '}
                  {formatQuantityBr(cartTotals.totalUnits)} un.)
                </span>
                {cartItems.length > 0 && (
                  <button
                    type="button"
                    onClick={resetCartForNextSale}
                    className="text-[11px] font-semibold text-rose-400 hover:text-rose-300 cursor-pointer"
                  >
                    Limpar carrinho
                  </button>
                )}
              </div>

              {cartItems.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <ShoppingCart className="w-8 h-8 text-slate-600 mx-auto" />
                  <p className="text-sm font-semibold text-slate-200">
                    Carrinho pronto para nova venda
                  </p>
                  <p className="text-xs text-slate-400">
                    Busque uma peça pelo código ou nome acima, ou adicione um item avulso.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-800 bg-[#0B0F17] text-[11px] font-semibold text-slate-400">
                        <th className="py-2.5 px-4">Item</th>
                        <th className="py-2.5 px-2 text-center">Qtd.</th>
                        <th className="py-2.5 px-2 text-right">Unitário (R$)</th>
                        <th className="py-2.5 px-4 text-right">Subtotal</th>
                        <th className="py-2.5 px-2 w-9" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80 text-xs">
                      {cartItems.map((it) => {
                        const sub = fromCents(
                          Math.round(toCents(it.unitPrice) * it.quantity)
                        );
                        const overStock =
                          it.itemType === 'part' &&
                          typeof it.availableStock === 'number' &&
                          it.quantity > it.availableStock;
                        return (
                          <tr key={it.lineId} className="hover:bg-slate-800/25">
                            <td className="py-2.5 px-4">
                              <div className="font-semibold text-white">
                                {it.name}
                              </div>
                              <div className="text-[11px] font-mono text-slate-400">
                                {it.sku || (it.itemType === 'service' ? 'Serviço' : 'Avulso')}
                                {typeof it.availableStock === 'number'
                                  ? ` · Estoque: ${formatQuantityBr(it.availableStock)}`
                                  : ''}
                              </div>
                              {overStock && (
                                <div className="text-[11px] text-amber-300 font-semibold mt-0.5">
                                  Atenção: quantidade acima do saldo ({formatQuantityBr(it.availableStock!)})
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-2 whitespace-nowrap">
                              <div className="inline-flex items-center gap-1 bg-[#0B0F17] border border-slate-700 rounded-lg p-0.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateQty(it.lineId, it.quantity - 1)
                                  }
                                  className="p-1 text-slate-300 hover:text-white cursor-pointer"
                                  aria-label="Diminuir quantidade"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="px-1.5 font-mono tabular-nums text-white font-semibold">
                                  {formatQuantityBr(it.quantity)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateQty(it.lineId, it.quantity + 1)
                                  }
                                  className="p-1 text-slate-300 hover:text-white cursor-pointer"
                                  aria-label="Aumentar quantidade"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            </td>
                            <td className="py-2.5 px-2 text-right whitespace-nowrap">
                              <input
                                type="text"
                                defaultValue={it.unitPrice
                                  .toFixed(2)
                                  .replace('.', ',')}
                                onBlur={(e) =>
                                  handleUpdatePrice(it.lineId, e.target.value)
                                }
                                aria-label={`Preço unitário de ${it.name}`}
                                className="w-24 text-right bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-md px-2 py-1 text-xs font-mono tabular-nums text-white outline-none"
                              />
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-white whitespace-nowrap">
                              {formatCurrencyBRL(sub)}
                            </td>
                            <td className="py-2.5 px-2 text-center">
                              <button
                                type="button"
                                onClick={() =>
                                  setCartItems((prev) =>
                                    prev.filter((row) => row.lineId !== it.lineId)
                                  )
                                }
                                className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                                aria-label={`Remover ${it.name}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Coluna Direita (5 cols): Cliente Opcional + Pagamento Misto + Fechar Venda */}
          <div className="xl:col-span-5 space-y-4">
            {/* Cliente, Placa & Vendedor (Opcional) */}
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-white">
                    Cliente &amp; Placa (Opcional)
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {customerName.trim()
                      ? `${customerName}${vehiclePlate ? ` · Placa ${vehiclePlate}` : ''}`
                      : 'Padrão: Consumidor Balcão (venda sem cadastro)'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCustomerExtras((v) => !v)}
                  className="text-xs font-semibold text-orange-400 hover:text-orange-300 cursor-pointer"
                >
                  {showCustomerExtras ? 'Recolher' : 'Identificar cliente / placa'}
                </button>
              </div>

              {showCustomerExtras && (
                <div className="space-y-2.5 pt-2 border-t border-slate-800">
                  {customers.length > 0 && (
                    <VehiclePlateLookupInput
                      customers={customers}
                      testId="pos-plate-lookup-input"
                      label="Puxar pela Placa"
                      placeholder="Digite a placa para preencher cliente e veículo..."
                      onMatchSelected={handleApplyPlateMatch}
                      onPlateNotFound={(plate) => setVehiclePlate(plate)}
                    />
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Cliente
                      </label>
                      <input
                        type="text"
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="Consumidor Balcão"
                        className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        WhatsApp / Telefone
                      </label>
                      <input
                        type="text"
                        value={customerPhone}
                        onChange={(e) => setCustomerPhone(e.target.value)}
                        placeholder="(71) 99999-9999"
                        className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        CPF / CNPJ
                      </label>
                      <input
                        type="text"
                        value={customerDocument}
                        onChange={(e) => setCustomerDocument(e.target.value)}
                        placeholder="Opcional"
                        className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Placa do Veículo
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={vehiclePlate}
                          onChange={(e) =>
                            setVehiclePlate(e.target.value.toUpperCase())
                          }
                          placeholder="ABC1D23"
                          className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs font-mono uppercase text-white outline-none"
                        />
                        {onNavigateToVehicleDossier &&
                          vehiclePlate.trim().length >= 5 && (
                            <button
                              type="button"
                              onClick={() =>
                                onNavigateToVehicleDossier(vehiclePlate.trim())
                              }
                              title="Abrir Prontuário da Placa"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 cursor-pointer shrink-0"
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>
                          )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Vendedor
                  </label>
                  <select
                    value={sellerName}
                    onChange={(e) => setSellerName(e.target.value)}
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                  >
                    <option value="">
                      {openShift?.operatorName || operatorName}
                    </option>
                    {sellers
                      .filter((s) => s.active)
                      .map((s) => (
                        <option key={s.id} value={s.name}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Desconto (R$)
                  </label>
                  <input
                    type="text"
                    value={discountInput}
                    onChange={(e) => setDiscountInput(e.target.value)}
                    placeholder="0,00"
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums text-white outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Pagamento Misto & Troco */}
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-white">
                  Pagamento (Único ou Misto)
                </span>
                <button
                  type="button"
                  data-testid="pos-add-split-payment-btn"
                  onClick={() => handleAddPaymentSplit('dinheiro')}
                  className="text-xs font-semibold text-orange-400 hover:text-orange-300 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Dividir Pagamento</span>
                </button>
              </div>

              {/* Atalhos rápidos de forma única */}
              <div className="flex flex-wrap gap-1.5">
                {POS_PAYMENT_METHODS_ORDER.map((m) => {
                  const isSingleActive =
                    effectivePaymentSplits.length === 1 &&
                    effectivePaymentSplits[0].method === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => handleSelectQuickSingleMethod(m)}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        isSingleActive
                          ? 'bg-orange-500 text-slate-950'
                          : 'bg-[#0B0F17] border border-slate-700 text-slate-300 hover:text-white'
                      }`}
                    >
                      {POS_PAYMENT_METHOD_LABELS[m]}
                    </button>
                  );
                })}
              </div>

              {/* Linhas de Pagamento */}
              <div className="space-y-2.5">
                {effectivePaymentSplits.map((split, idx) => {
                  const rawVal =
                    paymentInputs[split.id] !== undefined
                      ? paymentInputs[split.id]
                      : split.amount > 0
                        ? split.amount.toFixed(2).replace('.', ',')
                        : '';
                  return (
                    <div
                      key={split.id}
                      className="rounded-lg bg-[#0B0F17] border border-slate-800 p-2.5 space-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <select
                          value={split.method}
                          onChange={(e) =>
                            handleUpdateSplitMethod(
                              split.id,
                              e.target.value as PosPaymentMethod
                            )
                          }
                          aria-label={`Forma de pagamento ${idx + 1}`}
                          className="flex-1 bg-[#111827] border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                        >
                          {POS_PAYMENT_METHODS_ORDER.map((m) => (
                            <option key={m} value={m}>
                              {POS_PAYMENT_METHOD_LABELS[m]}
                            </option>
                          ))}
                        </select>

                        <input
                          type="text"
                          data-testid={`pos-payment-amount-${idx}`}
                          value={rawVal}
                          onChange={(e) =>
                            handleUpdateSplitAmount(split.id, e.target.value)
                          }
                          placeholder="0,00"
                          className="w-28 text-right bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold tabular-nums text-white outline-none"
                        />

                        {effectivePaymentSplits.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveSplit(split.id)}
                            className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                            aria-label="Remover forma de pagamento"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {split.method === 'dinheiro' && cartTotals.total > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-slate-400 mr-1">
                            Recebido:
                          </span>
                          {[
                            {
                              label: 'Exato',
                              val: Math.max(
                                0,
                                fromCents(
                                  toCents(cartTotals.total) -
                                    toCents(settlement.nonCashTotal)
                                )
                              ),
                            },
                            { label: 'R$ 50', val: 50 },
                            { label: 'R$ 100', val: 100 },
                            { label: 'R$ 200', val: 200 },
                          ].map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() =>
                                handleQuickCashPreset(split.id, preset.val)
                              }
                              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-mono text-slate-200 cursor-pointer"
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Resumo de Totais + Troco */}
              <div className="pt-3 border-t border-slate-800 space-y-1.5 text-xs">
                <div className="flex items-center justify-between text-slate-400">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrencyBRL(cartTotals.subtotal)}
                  </span>
                </div>
                {cartTotals.discountValue > 0 && (
                  <div className="flex items-center justify-between text-amber-300">
                    <span>Desconto</span>
                    <span className="font-mono tabular-nums">
                      -{formatCurrencyBRL(cartTotals.discountValue)}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between text-base font-bold text-white pt-1">
                  <span>Total a Pagar</span>
                  <span
                    data-testid="pos-total-due"
                    className="font-mono tabular-nums text-orange-400"
                  >
                    {formatCurrencyBRL(cartTotals.total)}
                  </span>
                </div>

                {settlement.remainingAmount > 0 && cartTotals.total > 0 && (
                  <div className="flex items-center justify-between text-amber-300 font-semibold">
                    <span>Falta receber</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrencyBRL(settlement.remainingAmount)}
                    </span>
                  </div>
                )}

                {settlement.cashChange > 0 && (
                  <div
                    data-testid="pos-cash-change"
                    className="flex items-center justify-between text-emerald-400 font-bold text-sm pt-1"
                  >
                    <span>Troco ao Cliente</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrencyBRL(settlement.cashChange)}
                    </span>
                  </div>
                )}
              </div>

              <button
                type="button"
                data-testid="pos-finalize-sale-btn"
                disabled={
                  isFinalizing ||
                  !openShift ||
                  cartItems.length === 0 ||
                  !settlement.isSettled
                }
                onClick={() => void handleFinalizeSale()}
                className="w-full py-3 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-45 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                {isFinalizing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Finalizando Venda &amp; Baixando Estoque...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      Finalizar Venda ({formatCurrencyBRL(cartTotals.total)})
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* SUB-ABA 2: CAIXA DO TURNO, SANGRIAS & FECHAMENTO                    */}
      {/* =================================================================== */}
      {subTab === 'drawer' && (
        <div className="space-y-4">
          {!openShift || !openShiftSummary ? (
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-10 text-center space-y-2">
              <Banknote className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-200">
                Abra um turno de caixa acima para acompanhar a gaveta, lançar sangrias/reforços e fazer o fechamento diário.
              </p>
            </div>
          ) : (
            <>
              {/* 4 KPIs do Turno */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Fundo de Troco Inicial
                  </div>
                  <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">
                    {formatCurrencyBRL(openShift.openingFloat)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    Aberto em {formatIsoDateTimeBr(openShift.openedAtIso)}
                  </div>
                </div>

                <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Total Vendido no Turno
                  </div>
                  <div className="text-xl font-bold font-mono tabular-nums text-emerald-400 mt-1">
                    {formatCurrencyBRL(openShiftSummary.netSalesTotal)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
                    {openShiftSummary.salesCount} venda(s) · Ticket médio{' '}
                    {formatCurrencyBRL(openShiftSummary.averageTicket)}
                  </div>
                </div>

                <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Dinheiro Esperado na Gaveta
                  </div>
                  <div className="text-xl font-bold font-mono tabular-nums text-orange-400 mt-1">
                    {formatCurrencyBRL(openShiftSummary.expectedCashInDrawer)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    Fundo + Dinheiro + Reforços - Sangrias
                  </div>
                </div>

                <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Reforços / Sangrias
                  </div>
                  <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">
                    +{formatCurrencyBRL(openShiftSummary.totalReforcos)} / -
                    {formatCurrencyBRL(openShiftSummary.totalSangrias)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    {openShift.movements.length} movimentação(ões) manual(is)
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
                {/* Coluna Esquerda: Resumo por Pagamento + Sangria/Reforço */}
                <div className="xl:col-span-6 space-y-4">
                  {/* Resumo por Forma de Pagamento */}
                  <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-800 bg-[#0D131F] flex items-center justify-between">
                      <span className="text-xs font-bold text-white">
                        Vendas por Forma de Pagamento
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          downloadCashShiftClosingPdf({
                            shift: openShift,
                            companyProfile,
                          })
                        }
                        className="text-xs font-semibold text-sky-400 hover:text-sky-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <FileDown className="w-3.5 h-3.5" />
                        <span>Parcial PDF</span>
                      </button>
                    </div>
                    <div className="divide-y divide-slate-800/80 text-xs">
                      {POS_PAYMENT_METHODS_ORDER.map((m) => (
                        <div
                          key={m}
                          className="px-4 py-2.5 flex items-center justify-between"
                        >
                          <span className="text-slate-300">
                            {POS_PAYMENT_METHOD_LABELS[m]}
                          </span>
                          <span className="font-mono font-bold tabular-nums text-white">
                            {formatCurrencyBRL(openShiftSummary.salesByMethod[m])}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Formulário Sangria / Reforço */}
                  <form
                    onSubmit={(e) => void handleAddCashMovement(e)}
                    className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3"
                  >
                    <div className="text-xs font-bold text-white">
                      Registrar Sangria ou Reforço de Caixa
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Tipo
                        </label>
                        <select
                          value={movType}
                          onChange={(e) =>
                            setMovType(e.target.value as CashMovementType)
                          }
                          className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                        >
                          <option value="sangria">Sangria (Retirada -)</option>
                          <option value="reforco">Reforço (Suprimento +)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Valor (R$)
                        </label>
                        <input
                          type="text"
                          value={movAmountInput}
                          onChange={(e) => setMovAmountInput(e.target.value)}
                          placeholder="0,00"
                          className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs font-mono tabular-nums text-white outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Motivo
                        </label>
                        <input
                          type="text"
                          value={movReason}
                          onChange={(e) => setMovReason(e.target.value)}
                          placeholder="Ex.: Depósito cofre / Troco"
                          className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      {canWriteFinance && onSaveCashMovementFinancial ? (
                        <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={movSyncFinance}
                            onChange={(e) => setMovSyncFinance(e.target.checked)}
                            className="rounded border-slate-600 bg-[#0B0F17]"
                          />
                          <span>Lançar também no Financeiro</span>
                        </label>
                      ) : (
                        <span />
                      )}

                      <button
                        type="submit"
                        disabled={isSavingMovement}
                        className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {movType === 'sangria' ? (
                          <ArrowDownCircle className="w-3.5 h-3.5 text-rose-400" />
                        ) : (
                          <ArrowUpCircle className="w-3.5 h-3.5 text-emerald-400" />
                        )}
                        <span>
                          {movType === 'sangria'
                            ? 'Registrar Sangria'
                            : 'Registrar Reforço'}
                        </span>
                      </button>
                    </div>
                  </form>
                </div>

                {/* Coluna Direita: Conferência & Encerramento do Caixa */}
                <form
                  onSubmit={handleCloseCashShift}
                  className="xl:col-span-6 bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5 space-y-4"
                >
                  <div>
                    <h3 className="text-sm font-bold text-white">
                      Conferência de Gaveta &amp; Fechamento do Turno
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Conte o dinheiro físico na gaveta, informe abaixo para verificar sobra ou falta e gere o relatório oficial de fechamento em PDF.
                    </p>
                  </div>

                  <div className="rounded-lg bg-[#0B0F17] border border-slate-800 p-3.5 flex items-center justify-between">
                    <span className="text-xs text-slate-300">
                      Dinheiro esperado na gaveta pelo sistema:
                    </span>
                    <span className="text-base font-bold font-mono tabular-nums text-orange-400">
                      {formatCurrencyBRL(openShiftSummary.expectedCashInDrawer)}
                    </span>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-200 mb-1">
                      Dinheiro Contado na Gaveta (R$)
                    </label>
                    <input
                      type="text"
                      data-testid="closing-counted-cash-input"
                      value={countedCashInput}
                      onChange={(e) => setCountedCashInput(e.target.value)}
                      placeholder={openShiftSummary.expectedCashInDrawer
                        .toFixed(2)
                        .replace('.', ',')}
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2.5 text-sm font-mono font-bold tabular-nums text-white outline-none"
                    />
                  </div>

                  {countedCashPreview !== null && (
                    <div className="rounded-lg bg-[#0B0F17] border border-slate-800 px-3.5 py-2.5 flex items-center justify-between text-xs">
                      <span className="text-slate-400">Diferença apurada:</span>
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          countedCashPreview === 0
                            ? 'text-emerald-400'
                            : countedCashPreview > 0
                              ? 'text-sky-400'
                              : 'text-rose-400'
                        }`}
                      >
                        {countedCashPreview === 0
                          ? 'Caixa Batido (R$ 0,00)'
                          : countedCashPreview > 0
                            ? `Sobra de +${formatCurrencyBRL(countedCashPreview)}`
                            : `Falta de ${formatCurrencyBRL(countedCashPreview)}`}
                      </span>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">
                      Observações do Fechamento (opcional)
                    </label>
                    <input
                      type="text"
                      value={closingNotes}
                      onChange={(e) => setClosingNotes(e.target.value)}
                      placeholder="Ex.: Comprovantes de cartão anexados ao envelope do dia"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    data-testid="close-cash-shift-btn"
                    className="w-full py-2.5 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Lock className="w-4 h-4" />
                    <span>Encerrar Turno &amp; Baixar PDF de Fechamento</span>
                  </button>
                </form>
              </div>

              {/* Relação de Vendas & Movimentações do Turno Atual */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800 bg-[#0D131F] flex items-center justify-between">
                  <span className="text-xs font-bold text-white">
                    Vendas do Turno Atual ({openShift.sales.length})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsvFile(
                        generateCashShiftCsv(openShift),
                        `caixa_${openShift.shiftCode}.csv`
                      )
                    }
                    className="text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-sky-400" />
                    <span>Exportar CSV</span>
                  </button>
                </div>

                {openShift.sales.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400">
                    Nenhuma venda registrada neste turno ainda.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-800 bg-[#0B0F17] text-[11px] font-semibold text-slate-400">
                          <th className="py-2.5 px-4">Hora</th>
                          <th className="py-2.5 px-3">Protocolo</th>
                          <th className="py-2.5 px-3">Cliente / Placa</th>
                          <th className="py-2.5 px-3">Pagamento</th>
                          <th className="py-2.5 px-4 text-right">Total</th>
                          <th className="py-2.5 px-4 text-right">Recibo</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80 text-xs">
                        {openShift.sales.map((s) => (
                          <tr key={s.id} className="hover:bg-slate-800/25">
                            <td className="py-2.5 px-4 font-mono tabular-nums text-slate-400">
                              {s.createdAtIso.slice(11, 16)}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-orange-300">
                              {s.protocol}
                            </td>
                            <td className="py-2.5 px-3 text-white">
                              {s.customerName}
                              {s.vehiclePlate ? (
                                <span className="font-mono text-orange-300 ml-1.5">
                                  [{s.vehiclePlate}]
                                </span>
                              ) : null}
                            </td>
                            <td className="py-2.5 px-3 text-slate-300">
                              {formatPosPaymentSummaryText(s.appliedByMethod)}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-white">
                              {formatCurrencyBRL(s.total)}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  downloadPosReceiptPdf({
                                    sale: s,
                                    companyProfile,
                                  })
                                }
                                className="text-xs font-semibold text-sky-400 hover:text-sky-300 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Receipt className="w-3.5 h-3.5" />
                                <span>PDF</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* SUB-ABA 3: HISTÓRICO DE TURNOS FECHADOS                             */}
      {/* =================================================================== */}
      {subTab === 'history' && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
          {closedShifts.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <History className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-200">
                Nenhum turno de caixa encerrado ainda
              </p>
              <p className="text-xs text-slate-400">
                Quando você encerrar o caixa do dia, o resumo completo com conferência de gaveta e PDF ficará arquivado aqui.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 bg-[#0D131F] text-[11px] font-semibold text-slate-400">
                    <th className="py-3 px-4">Turno</th>
                    <th className="py-3 px-3">Operador</th>
                    <th className="py-3 px-3">Abertura / Fechamento</th>
                    <th className="py-3 px-3 text-right">Vendas</th>
                    <th className="py-3 px-3 text-right">Total Vendido</th>
                    <th className="py-3 px-3 text-right">Gaveta Esperado / Contado</th>
                    <th className="py-3 px-3 text-right">Diferença</th>
                    <th className="py-3 px-4 text-right">Relatórios</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 text-xs">
                  {closedShifts.map((shift) => {
                    const sum = computeCashShiftSummary(shift);
                    return (
                      <tr key={shift.id} className="hover:bg-slate-800/30">
                        <td className="py-3 px-4 font-mono font-bold text-orange-300 whitespace-nowrap">
                          {shift.shiftCode}
                        </td>
                        <td className="py-3 px-3 text-white">
                          {shift.operatorName}
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-slate-300 whitespace-nowrap">
                          {formatIsoDateTimeBr(shift.openedAtIso)} →{' '}
                          {formatIsoDateTimeBr(shift.closedAtIso)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300">
                          {sum.salesCount}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold tabular-nums text-emerald-400">
                          {formatCurrencyBRL(sum.netSalesTotal)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">
                          {formatCurrencyBRL(sum.expectedCashInDrawer)} /{' '}
                          {sum.countedCashAmount !== null
                            ? formatCurrencyBRL(sum.countedCashAmount)
                            : '—'}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                            sum.cashDifference === 0
                              ? 'text-emerald-400'
                              : (sum.cashDifference || 0) > 0
                                ? 'text-sky-400'
                                : 'text-rose-400'
                          }`}
                        >
                          {sum.cashDifference === null
                            ? '—'
                            : sum.cashDifference === 0
                              ? 'Batido'
                              : sum.cashDifference > 0
                                ? `+${formatCurrencyBRL(sum.cashDifference)}`
                                : formatCurrencyBRL(sum.cashDifference)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                downloadCashShiftClosingPdf({
                                  shift,
                                  companyProfile,
                                })
                              }
                              className="text-xs font-semibold text-sky-400 hover:text-sky-300 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <FileDown className="w-3.5 h-3.5" />
                              <span>PDF</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                downloadCsvFile(
                                  generateCashShiftCsv(shift),
                                  `caixa_${shift.shiftCode}.csv`
                                )
                              }
                              className="text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                            >
                              <FileSpreadsheet className="w-3.5 h-3.5" />
                              <span>CSV</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
