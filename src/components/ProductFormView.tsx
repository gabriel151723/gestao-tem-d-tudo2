import React, { useState, useEffect, useMemo } from 'react';
import {
  Save,
  ArrowLeft,
  Truck,
  Lock,
  Loader2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import {
  Product,
  VEHICLE_CATEGORIES,
  AUTOMOTIVE_SYSTEMS,
  validateProductInput,
  formatLicensePlate,
  formatChassis,
  formatCurrencyBRL,
  formatQuantityBr,
  parseStrictFiniteNumber,
  roundQuantity,
} from '../erp/erpLogic';
import { formatNcmCode, normalizeNcmDigits } from '../erp/nfeXmlImporter';
import {
  FISCAL_CSOSN_OPTIONS,
  FISCAL_ORIGIN_OPTIONS,
  FISCAL_UNIT_OPTIONS,
  formatCestCode,
  formatCfopInput,
  normalizeCestDigits,
  normalizeCsosnDigits,
} from '../erp/auxiliaryRegistrations';

interface ProductFormViewProps {
  editingProduct: Product | null;
  nextAutoCode: string;
  canEditInternalCosts?: boolean;
  isSaving?: boolean;
  saveError?: string | null;
  onSaveProduct: (productData: {
    id: string;
    sku: string;
    name: string;
    brand?: string;
    ncm?: string;
    cest?: string;
    fiscalOrigin?: string;
    defaultCsosn?: string;
    defaultCfop?: string;
    fiscalUnit?: string;
    oem: string;
    category: string;
    system: string;
    vehicleModel: string;
    vehicleYear: string;
    licensePlate: string;
    chassis: string;
    application: string;
    stock: number;
    demo: boolean;
    madeToOrder?: boolean;
    costPrice?: number;
    referencePrice?: number;
  }) => Promise<{ ok: boolean; errorMessage?: string } | void> | void;
  onCancel: () => void;
}

function formatDecimalInputBR(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return '';
  }
  return value.toFixed(2).replace('.', ',');
}

export const ProductFormView: React.FC<ProductFormViewProps> = ({
  editingProduct,
  nextAutoCode,
  canEditInternalCosts = true,
  isSaving = false,
  saveError = null,
  onSaveProduct,
  onCancel,
}) => {
  const displayCode = editingProduct ? editingProduct.sku : nextAutoCode;
  const availableSystems = editingProduct?.system
    ? Array.from(new Set([...AUTOMOTIVE_SYSTEMS, editingProduct.system]))
    : AUTOMOTIVE_SYSTEMS;
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [ncm, setNcm] = useState('');
  const [cest, setCest] = useState('');
  const [fiscalOrigin, setFiscalOrigin] = useState('0');
  const [defaultCsosn, setDefaultCsosn] = useState('');
  const [defaultCfop, setDefaultCfop] = useState('');
  const [fiscalUnit, setFiscalUnit] = useState('UN');
  const [oem, setOem] = useState('');
  const [category, setCategory] = useState<string>(VEHICLE_CATEGORIES[0]);
  const [system, setSystem] = useState<string>(AUTOMOTIVE_SYSTEMS[0]);
  const [vehicleModel, setVehicleModel] = useState('');
  const [vehicleYear, setVehicleYear] = useState('');
  const [licensePlate, setLicensePlate] = useState('');
  const [chassis, setChassis] = useState('');
  const [application, setApplication] = useState('');
  const [stock, setStock] = useState<string>('10');
  const [costPrice, setCostPrice] = useState<string>('');
  const [referencePrice, setReferencePrice] = useState<string>('');
  const [madeToOrder, setMadeToOrder] = useState<boolean>(false);
  const [demo, setDemo] = useState<boolean>(false);
  const [showOptionalDetails, setShowOptionalDetails] = useState<boolean>(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const availableUnits = useMemo(() => {
    const base = [...FISCAL_UNIT_OPTIONS];
    for (const extra of ['MT', 'L', 'KG', 'RL', 'CX', 'PC', 'JG', 'KT', 'PR']) {
      if (!base.includes(extra)) base.push(extra);
    }
    if (fiscalUnit && !base.includes(fiscalUnit)) {
      base.unshift(fiscalUnit);
    }
    return base;
  }, [fiscalUnit]);

  useEffect(() => {
    if (editingProduct) {
      setName(editingProduct.name);
      setBrand(editingProduct.brand || '');
      setNcm(editingProduct.ncm ? formatNcmCode(editingProduct.ncm) : '');
      setCest(editingProduct.cest ? formatCestCode(editingProduct.cest) : '');
      setFiscalOrigin(editingProduct.fiscalOrigin || '0');
      setDefaultCsosn(editingProduct.defaultCsosn || '');
      setDefaultCfop(editingProduct.defaultCfop || '');
      setFiscalUnit(editingProduct.fiscalUnit || 'UN');
      setOem(editingProduct.oem || 'S/REF');
      setCategory(editingProduct.category);
      setSystem(editingProduct.system);
      setVehicleModel(editingProduct.vehicleModel || '');
      setVehicleYear(editingProduct.vehicleYear || '');
      setLicensePlate(editingProduct.licensePlate || '');
      setChassis(editingProduct.chassis || '');
      setApplication(editingProduct.application);
      setStock(formatQuantityBr(editingProduct.stock ?? 0, 4));
      setCostPrice(formatDecimalInputBR(editingProduct.costPrice));
      setReferencePrice(formatDecimalInputBR(editingProduct.referencePrice));
      setMadeToOrder(Boolean(editingProduct.madeToOrder));
      setDemo(false);
      setShowOptionalDetails(false);
      setErrors({});
    } else {
      setName('');
      setBrand('');
      setNcm('');
      setCest('');
      setFiscalOrigin('0');
      setDefaultCsosn('');
      setDefaultCfop('');
      setFiscalUnit('UN');
      setOem('');
      setCategory(VEHICLE_CATEGORIES[0]);
      setSystem(AUTOMOTIVE_SYSTEMS[0]);
      setVehicleModel('');
      setVehicleYear('');
      setLicensePlate('');
      setChassis('');
      setApplication('');
      setStock('10');
      setCostPrice('');
      setReferencePrice('');
      setMadeToOrder(false);
      setDemo(false);
      setShowOptionalDetails(false);
      setErrors({});
    }
  }, [editingProduct]);

  const pricingPreview = useMemo(() => {
    const parsedCost =
      costPrice.trim() !== '' ? parseStrictFiniteNumber(costPrice) : null;
    const parsedSale =
      referencePrice.trim() !== ''
        ? parseStrictFiniteNumber(referencePrice)
        : null;
    if (
      parsedCost === null ||
      parsedSale === null ||
      parsedCost <= 0 ||
      parsedSale <= 0
    ) {
      return null;
    }
    const profit = Math.round((parsedSale - parsedCost) * 100) / 100;
    const marginPercent = Math.round((profit / parsedSale) * 10000) / 100;
    const markupPercent = Math.round((profit / parsedCost) * 10000) / 100;
    return {
      profit,
      marginPercent,
      markupPercent,
      isBelowCost: profit < 0,
    };
  }, [costPrice, referencePrice]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedCode = editingProduct ? editingProduct.sku : nextAutoCode;
    const validation = validateProductInput({
      sku: resolvedCode,
      name,
      brand,
      ncm,
      cest,
      fiscalOrigin,
      defaultCsosn,
      defaultCfop,
      fiscalUnit,
      oem,
      category,
      system,
      vehicleModel,
      vehicleYear,
      licensePlate,
      chassis,
      application,
      stock,
      costPrice,
      referencePrice,
    });

    const nextErrors = { ...validation.errors };
    const parsedStock = parseStrictFiniteNumber(stock);
    let parsedCostPrice: number | undefined;
    if (costPrice.trim() !== '') {
      const normalizedCost = parseStrictFiniteNumber(costPrice);
      if (normalizedCost === null || normalizedCost < 0) {
        nextErrors.costPrice =
          'Informe um custo interno válido (maior ou igual a zero, ex.: 145,50).';
      } else {
        parsedCostPrice = Math.round(normalizedCost * 100) / 100;
      }
    }

    let parsedReferencePrice: number | undefined;
    if (referencePrice.trim() !== '') {
      const normalizedSale = parseStrictFiniteNumber(referencePrice);
      if (normalizedSale === null || normalizedSale < 0) {
        nextErrors.referencePrice =
          'Informe um preço de venda válido (maior ou igual a zero, ex.: 229,90).';
      } else if (normalizedSale > 0) {
        parsedReferencePrice = Math.round(normalizedSale * 100) / 100;
      }
    }

    if (!validation.valid || Object.keys(nextErrors).length > 0) {
      if (
        nextErrors.brand ||
        nextErrors.ncm ||
        nextErrors.cest ||
        nextErrors.fiscalOrigin ||
        nextErrors.defaultCsosn ||
        nextErrors.defaultCfop ||
        nextErrors.licensePlate ||
        nextErrors.chassis
      ) {
        setShowOptionalDetails(true);
      }
      setErrors(nextErrors);
      return;
    }

    const cleanId = editingProduct ? editingProduct.id : resolvedCode;
    const cleanNcm = normalizeNcmDigits(ncm);
    const cleanCest = normalizeCestDigits(cest);
    const cleanCsosn = normalizeCsosnDigits(defaultCsosn);
    const cleanCfop = formatCfopInput(defaultCfop);
    const cleanUnit = fiscalUnit.trim().toUpperCase().slice(0, 8);
    const safeStock = Math.min(
      1000000,
      Math.max(0, roundQuantity(parsedStock ?? 0, 4))
    );

    onSaveProduct({
      id: cleanId,
      sku: resolvedCode,
      name: name.trim(),
      ...(brand.trim() ? { brand: brand.trim().slice(0, 80) } : {}),
      ...(cleanNcm.length === 8 ? { ncm: cleanNcm } : {}),
      ...(cleanCest.length === 7 ? { cest: cleanCest } : {}),
      ...(fiscalOrigin ? { fiscalOrigin } : {}),
      ...(cleanCsosn.length >= 2 ? { defaultCsosn: cleanCsosn } : {}),
      ...(cleanCfop.length === 4 ? { defaultCfop: cleanCfop } : {}),
      ...(cleanUnit ? { fiscalUnit: cleanUnit } : {}),
      oem: oem.trim(),
      category,
      system,
      vehicleModel: vehicleModel.trim(),
      vehicleYear: vehicleYear.trim(),
      licensePlate: formatLicensePlate(licensePlate),
      chassis: formatChassis(chassis),
      application: application.trim(),
      stock: safeStock,
      demo,
      madeToOrder,
      ...(parsedCostPrice !== undefined ? { costPrice: parsedCostPrice } : {}),
      ...(parsedReferencePrice !== undefined
        ? { referencePrice: parsedReferencePrice }
        : {}),
    });
  };

  const optionalSummary = [
    brand.trim() ? `Marca: ${brand.trim()}` : null,
    ncm.trim() ? `NCM: ${ncm.trim()}` : null,
    cest.trim() ? `CEST: ${cest.trim()}` : null,
    defaultCsosn.trim() ? `CSOSN: ${defaultCsosn.trim()}` : null,
    defaultCfop.trim() ? `CFOP: ${defaultCfop.trim()}` : null,
    madeToOrder ? 'Sob encomenda' : null,
    licensePlate.trim() ? `Placa: ${licensePlate.trim()}` : null,
    chassis.trim() ? `Chassi: ${chassis.trim()}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="max-w-3xl mx-auto" data-testid="product-form-view">
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-bold text-white">
              {editingProduct
                ? `Editar Peça: ${editingProduct.sku}`
                : 'Novo Cadastro de Produto'}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Defina estoque (aceita decimais como 1,5), unidade, custo interno privado e preço de venda real.
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 rounded-lg border border-slate-700 hover:border-slate-600 text-xs font-medium text-slate-300 hover:text-white transition-colors inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Voltar</span>
          </button>
        </div>

        {saveError && (
          <div
            role="alert"
            data-testid="product-form-save-error"
            className="bg-rose-950/75 border border-rose-500/50 rounded-lg px-4 py-3 text-xs text-rose-100 flex items-start gap-2.5"
          >
            <AlertTriangle
              className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{saveError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {/* Essencial 1: Nome, Código Automático e Referência */}
          <div>
            <label
              htmlFor="form-name-input"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Nome Comercial / Técnico da Peça *
            </label>
            <input
              id="form-name-input"
              type="text"
              maxLength={200}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (errors.name) setErrors((prev) => ({ ...prev, name: '' }));
              }}
              placeholder="Ex: Mangueira Hidráulica Alta Pressão SAE 100R2AT / 2SN"
              className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none"
            />
            {errors.name && (
              <p className="text-xs text-rose-400 mt-1">{errors.name}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
            <div className="sm:col-span-4">
              <label
                htmlFor="form-auto-code-input"
                className="block text-xs font-medium text-slate-400 mb-1.5"
              >
                {editingProduct ? 'Código (Fixo)' : 'Código (Auto)'}
              </label>
              <div className="relative">
                <input
                  id="form-auto-code-input"
                  data-testid="auto-product-code-input"
                  type="text"
                  readOnly
                  aria-readonly="true"
                  value={displayCode}
                  className="w-full bg-[#0D131F] border border-slate-700/90 rounded-lg pl-3 pr-8 py-2.5 text-sm font-mono font-bold text-orange-400 tabular-nums outline-none cursor-not-allowed select-all"
                />
                <Lock
                  className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
              </div>
              {errors.sku && (
                <p className="text-xs text-rose-400 mt-1">{errors.sku}</p>
              )}
            </div>

            <div className="sm:col-span-8">
              <label
                htmlFor="form-oem-input"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Referência / OEM *
              </label>
              <input
                id="form-oem-input"
                type="text"
                maxLength={100}
                value={oem}
                onChange={(e) => {
                  setOem(e.target.value);
                  if (errors.oem) setErrors((prev) => ({ ...prev, oem: '' }));
                }}
                placeholder="Ex: DIN-2SN ou S/REF"
                className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2.5 text-sm font-mono text-white placeholder-slate-500 outline-none"
              />
              {errors.oem && (
                <p className="text-xs text-rose-400 mt-1">{errors.oem}</p>
              )}
            </div>
          </div>

          {/* Bloco Sempre Visível: Estoque, Unidade, Custo Interno Privado e Preço de Venda */}
          <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white">
                Estoque, Unidade e Precificação
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400/90">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Custo interno salvo de forma privada (só administradores)</span>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
              <div className="sm:col-span-3">
                <label
                  htmlFor="form-stock-input"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Estoque Atual *
                </label>
                <input
                  id="form-stock-input"
                  data-testid="form-stock-input"
                  type="text"
                  inputMode="decimal"
                  value={stock}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => {
                    setStock(e.target.value);
                    if (errors.stock)
                      setErrors((prev) => ({ ...prev, stock: '' }));
                  }}
                  placeholder="Ex: 10 ou 1,5"
                  className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2.5 text-sm font-mono text-white placeholder-slate-500 outline-none tabular-nums"
                />
                {errors.stock && (
                  <p className="text-xs text-rose-400 mt-1">{errors.stock}</p>
                )}
              </div>

              <div className="sm:col-span-3">
                <label
                  htmlFor="form-fiscal-unit-select"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Unidade (UN, MT, L...)
                </label>
                <select
                  id="form-fiscal-unit-select"
                  data-testid="form-fiscal-unit-select"
                  value={fiscalUnit || 'UN'}
                  onChange={(e) => setFiscalUnit(e.target.value)}
                  className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2.5 text-sm font-mono text-white outline-none"
                >
                  {availableUnits.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>

              {canEditInternalCosts && (
              <div className="sm:col-span-3">
                <label
                  htmlFor="form-cost-price-input"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Custo Interno (R$)
                </label>
                <input
                  id="form-cost-price-input"
                  data-testid="form-cost-price-input"
                  type="text"
                  inputMode="decimal"
                  value={costPrice}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => {
                    setCostPrice(e.target.value);
                    if (errors.costPrice) {
                      setErrors((prev) => ({ ...prev, costPrice: '' }));
                    }
                  }}
                  placeholder="Ex: 145,50"
                  className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2.5 text-sm font-mono text-white placeholder-slate-500 outline-none tabular-nums"
                />
                {errors.costPrice && (
                  <p className="text-xs text-rose-400 mt-1">
                    {errors.costPrice}
                  </p>
                )}
              </div>
              )}

              <div className="sm:col-span-3">
                <label
                  htmlFor="form-reference-price-input"
                  className="block text-xs font-medium text-emerald-300 mb-1.5"
                >
                  Preço de Venda (R$)
                </label>
                <input
                  id="form-reference-price-input"
                  data-testid="form-reference-price-input"
                  type="text"
                  inputMode="decimal"
                  value={referencePrice}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => {
                    setReferencePrice(e.target.value);
                    if (errors.referencePrice) {
                      setErrors((prev) => ({ ...prev, referencePrice: '' }));
                    }
                  }}
                  placeholder="Opcional (Sob consulta)"
                  className="w-full bg-[#111827] border border-emerald-500/40 focus:border-emerald-400 rounded-lg px-3 py-2.5 text-sm font-mono text-white placeholder-slate-500 outline-none tabular-nums"
                />
                {errors.referencePrice && (
                  <p className="text-xs text-rose-400 mt-1">
                    {errors.referencePrice}
                  </p>
                )}
              </div>
            </div>

            {canEditInternalCosts && pricingPreview && (
              <div
                data-testid="product-form-margin-preview"
                className={`rounded-lg px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 border ${
                  pricingPreview.isBelowCost
                    ? 'bg-rose-950/60 border-rose-500/40 text-rose-200'
                    : 'bg-emerald-950/40 border-emerald-500/30 text-emerald-200'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 font-medium">
                  {pricingPreview.isBelowCost ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  ) : (
                    <TrendingUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  )}
                  <span>
                    {pricingPreview.isBelowCost
                      ? 'Atenção: preço de venda abaixo do custo interno'
                      : 'Margem estimada sobre o preço de venda'}
                  </span>
                </span>
                <span className="font-mono font-semibold tabular-nums">
                  Lucro: {formatCurrencyBRL(pricingPreview.profit)} · Margem:{' '}
                  {pricingPreview.marginPercent.toFixed(1).replace('.', ',')}% ·
                  Markup:{' '}
                  {pricingPreview.markupPercent.toFixed(1).replace('.', ',')}%
                </span>
              </div>
            )}
          </div>

          {/* Essencial 2: Categoria, Sistema, Veículo e Aplicação */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label
                htmlFor="form-category-select"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Categoria *
              </label>
              <select
                id="form-category-select"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2.5 text-sm text-white outline-none"
              >
                {VEHICLE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              {errors.category && (
                <p className="text-xs text-rose-400 mt-1">{errors.category}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="form-system-select"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Sistema *
              </label>
              <select
                id="form-system-select"
                value={system}
                onChange={(e) => setSystem(e.target.value)}
                className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2.5 text-sm text-white outline-none"
              >
                {availableSystems.map((sys) => (
                  <option key={sys} value={sys}>
                    {sys}
                  </option>
                ))}
              </select>
              {errors.system && (
                <p className="text-xs text-rose-400 mt-1">{errors.system}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="sm:col-span-2">
              <label
                htmlFor="form-vehicle-model-input"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Modelo do Veículo / Máquina *
              </label>
              <input
                id="form-vehicle-model-input"
                type="text"
                value={vehicleModel}
                onChange={(e) => {
                  setVehicleModel(e.target.value);
                  if (errors.vehicleModel)
                    setErrors((prev) => ({ ...prev, vehicleModel: '' }));
                }}
                placeholder="Ex: Scania R440, Mercedes 1620, Hilux 2.8"
                className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2.5 text-sm text-white placeholder-slate-500 outline-none"
              />
              {errors.vehicleModel && (
                <p className="text-xs text-rose-400 mt-1">
                  {errors.vehicleModel}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="form-vehicle-year-input"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Ano Compatível *
              </label>
              <input
                id="form-vehicle-year-input"
                type="text"
                value={vehicleYear}
                onChange={(e) => {
                  setVehicleYear(e.target.value);
                  if (errors.vehicleYear)
                    setErrors((prev) => ({ ...prev, vehicleYear: '' }));
                }}
                placeholder="Ex: 2018-2024"
                className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2.5 text-sm font-mono text-white placeholder-slate-500 outline-none tabular-nums"
              />
              {errors.vehicleYear && (
                <p className="text-xs text-rose-400 mt-1">
                  {errors.vehicleYear}
                </p>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor="form-application-textarea"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Aplicação Detalhada (Motores, Medidas e Especificações) *
            </label>
            <textarea
              id="form-application-textarea"
              rows={2}
              maxLength={600}
              value={application}
              onChange={(e) => {
                setApplication(e.target.value);
                if (errors.application)
                  setErrors((prev) => ({ ...prev, application: '' }));
              }}
              placeholder="Ex: Compatível com motores diesel OM 366, Scania Série R, tratores Case IH..."
              className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-500 outline-none"
            />
            {errors.application && (
              <p className="text-xs text-rose-400 mt-1">{errors.application}</p>
            )}
          </div>

          {/* Bloco Opcional em 1 clique: Marca, Dados Fiscais SEFAZ, Sob Encomenda, Placa e Chassi */}
          <div className="bg-[#0B0F17] border border-slate-800 rounded-xl px-4 py-3 space-y-4">
            <button
              type="button"
              data-testid="toggle-product-optional-btn"
              onClick={() => setShowOptionalDetails((prev) => !prev)}
              className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200 shrink-0">
                  <Truck className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                  <span>Dados Opcionais (Marca, Fiscal SEFAZ, Encomenda, Placa e Chassi)</span>
                </span>
                {!showOptionalDetails && optionalSummary && (
                  <span className="text-[11px] text-orange-300 font-mono truncate">
                    · {optionalSummary}
                  </span>
                )}
              </div>
              {showOptionalDetails ? (
                <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
              )}
            </button>

            {showOptionalDetails && (
              <div className="space-y-4 pt-3 border-t border-slate-800">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label
                      htmlFor="form-brand-input"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Marca / Fabricante
                    </label>
                    <input
                      id="form-brand-input"
                      data-testid="form-brand-input"
                      type="text"
                      maxLength={80}
                      value={brand}
                      onChange={(e) => {
                        setBrand(e.target.value);
                        if (errors.brand)
                          setErrors((prev) => ({ ...prev, brand: '' }));
                      }}
                      placeholder="Ex: Parker, Gates, Bosch"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-500 outline-none"
                    />
                    {errors.brand && (
                      <p className="text-xs text-rose-400 mt-1">{errors.brand}</p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="form-ncm-input"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      NCM Fiscal (8 dígitos)
                    </label>
                    <input
                      id="form-ncm-input"
                      data-testid="form-ncm-input"
                      type="text"
                      inputMode="numeric"
                      maxLength={10}
                      value={ncm}
                      onChange={(e) => {
                        setNcm(formatNcmCode(e.target.value));
                        if (errors.ncm)
                          setErrors((prev) => ({ ...prev, ncm: '' }));
                      }}
                      placeholder="Ex: 4009.21.10"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm font-mono text-white placeholder-slate-500 outline-none tabular-nums"
                    />
                    {errors.ncm && (
                      <p className="text-xs text-rose-400 mt-1">{errors.ncm}</p>
                    )}
                  </div>
                </div>

                {/* Bloco de Dados Fiscais SEFAZ (NF-e / NFC-e) */}
                <div className="pt-3 border-t border-slate-800 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-sky-300">
                      Dados Fiscais para Emissão de NF-e (SEFAZ)
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Preenchido automaticamente ao importar XML de compra
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label
                        htmlFor="form-cest-input"
                        className="block text-xs font-medium text-slate-300 mb-1.5"
                      >
                        CEST (7 dígitos · Autopeças ST)
                      </label>
                      <input
                        id="form-cest-input"
                        data-testid="form-cest-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={9}
                        value={cest}
                        onChange={(e) => {
                          setCest(formatCestCode(e.target.value));
                          if (errors.cest)
                            setErrors((prev) => ({ ...prev, cest: '' }));
                        }}
                        placeholder="Ex: 01.001.00"
                        className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm font-mono text-white placeholder-slate-500 outline-none tabular-nums"
                      />
                      {errors.cest && (
                        <p className="text-xs text-rose-400 mt-1">{errors.cest}</p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="form-default-cfop-input"
                        className="block text-xs font-medium text-slate-300 mb-1.5"
                      >
                        CFOP Padrão de Venda
                      </label>
                      <input
                        id="form-default-cfop-input"
                        data-testid="form-default-cfop-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={4}
                        value={defaultCfop}
                        onChange={(e) => {
                          setDefaultCfop(formatCfopInput(e.target.value));
                          if (errors.defaultCfop)
                            setErrors((prev) => ({ ...prev, defaultCfop: '' }));
                        }}
                        placeholder="Ex: 5102 ou 5405"
                        className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm font-mono text-white placeholder-slate-500 outline-none tabular-nums"
                      />
                      {errors.defaultCfop && (
                        <p className="text-xs text-rose-400 mt-1">
                          {errors.defaultCfop}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label
                        htmlFor="form-csosn-select"
                        className="block text-xs font-medium text-slate-300 mb-1.5"
                      >
                        CSOSN / CST ICMS Padrão
                      </label>
                      <select
                        id="form-csosn-select"
                        data-testid="form-csosn-select"
                        value={defaultCsosn}
                        onChange={(e) => {
                          setDefaultCsosn(e.target.value);
                          if (errors.defaultCsosn)
                            setErrors((prev) => ({ ...prev, defaultCsosn: '' }));
                        }}
                        className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                      >
                        <option value="">Definido na Natureza de Operação</option>
                        {FISCAL_CSOSN_OPTIONS.map((opt) => (
                          <option key={opt.code} value={opt.code}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      {errors.defaultCsosn && (
                        <p className="text-xs text-rose-400 mt-1">
                          {errors.defaultCsosn}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="form-fiscal-origin-select"
                        className="block text-xs font-medium text-slate-300 mb-1.5"
                      >
                        Origem da Mercadoria (ICMS)
                      </label>
                      <select
                        id="form-fiscal-origin-select"
                        data-testid="form-fiscal-origin-select"
                        value={fiscalOrigin}
                        onChange={(e) => setFiscalOrigin(e.target.value)}
                        className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                      >
                        {FISCAL_ORIGIN_OPTIONS.map((opt) => (
                          <option key={opt.code} value={opt.code}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-slate-800">
                  <div>
                    <label
                      htmlFor="form-license-plate-input"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Placa do Veículo (Mercosul / Antiga)
                    </label>
                    <input
                      id="form-license-plate-input"
                      type="text"
                      value={licensePlate}
                      onChange={(e) => {
                        setLicensePlate(formatLicensePlate(e.target.value));
                        if (errors.licensePlate)
                          setErrors((prev) => ({ ...prev, licensePlate: '' }));
                      }}
                      placeholder="Ex: ABC1D23"
                      maxLength={8}
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm font-mono text-white placeholder-slate-500 outline-none tabular-nums"
                    />
                    {errors.licensePlate && (
                      <p className="text-xs text-rose-400 mt-1">
                        {errors.licensePlate}
                      </p>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="form-chassis-input"
                        className="block text-xs font-medium text-slate-300"
                      >
                        Chassi / VIN
                      </label>
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {chassis.length}/17
                      </span>
                    </div>
                    <input
                      id="form-chassis-input"
                      type="text"
                      value={chassis}
                      onChange={(e) => {
                        setChassis(formatChassis(e.target.value));
                        if (errors.chassis)
                          setErrors((prev) => ({ ...prev, chassis: '' }));
                      }}
                      placeholder="Ex: 9BSR6X400E3849102"
                      maxLength={17}
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm font-mono text-white placeholder-slate-500 outline-none tabular-nums"
                    />
                    {errors.chassis && (
                      <p className="text-xs text-rose-400 mt-1">
                        {errors.chassis}
                      </p>
                    )}
                  </div>
                </div>

                <label
                  htmlFor="form-made-to-order-checkbox"
                  className="flex items-start gap-2.5 cursor-pointer bg-[#111827] border border-slate-800 rounded-lg p-3"
                >
                  <input
                    id="form-made-to-order-checkbox"
                    data-testid="form-made-to-order-checkbox"
                    type="checkbox"
                    checked={madeToOrder}
                    onChange={(e) => setMadeToOrder(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-600 bg-[#0B0F17] text-orange-500 focus:ring-orange-500 accent-orange-500 cursor-pointer"
                  />
                  <div className="space-y-0.5">
                    <span className="block text-xs font-semibold text-white">
                      Vendido sob encomenda
                    </span>
                    <span className="block text-[11px] text-slate-400 leading-snug">
                      Não exige saldo imediato e não baixa estoque físico ao fechar vendas.
                    </span>
                  </div>
                </label>
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-800 flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={isSaving}
              onClick={onCancel}
              className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-700 text-slate-300 hover:text-white disabled:opacity-50 text-xs font-semibold transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              data-testid="submit-product-form-btn"
              disabled={isSaving}
              className="min-h-[40px] px-5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-slate-950 text-xs font-bold transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="w-4 h-4" aria-hidden="true" />
              )}
              <span>
                {isSaving
                  ? 'Salvando...'
                  : editingProduct
                    ? 'Salvar Alterações'
                    : 'Cadastrar Peça'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
