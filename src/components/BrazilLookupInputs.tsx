import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Building2,
  UserCheck,
  Truck,
  Save,
  X,
} from 'lucide-react';
import {
  formatCepInput,
  formatCpfCnpjInput,
  isValidCnpj,
  lookupCep,
  lookupCnpj,
  onlyDigits,
  type CepLookupResult,
  type CnpjLookupResult,
} from '../erp/brazilLookup';
import {
  CUSTOMER_TYPE_LABELS,
  findCustomerVehicleByPlate,
  formatFleetVehicleSummary,
  isCompleteBrazilLicensePlate,
  normalizeLicensePlateKey,
  type CustomerFleetVehicle,
  type CustomerItem,
} from '../erp/customerSupplierRegistrations';

// ============================================================================
// CAMPO CEP COM BUSCA AUTOMÁTICA (8 DÍGITOS) + BOTÃO CONSULTAR
// ============================================================================

export interface CepLookupFieldProps {
  id?: string;
  value: string;
  onChange: (formattedValue: string) => void;
  onAddressFound: (result: CepLookupResult) => void;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  dataTestId?: string;
}

export const CepLookupField: React.FC<CepLookupFieldProps> = ({
  id,
  value,
  onChange,
  onAddressFound,
  placeholder = '00000-000',
  disabled = false,
  compact = false,
  dataTestId,
}) => {
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const lastAutoQueriedRef = useRef<string>(onlyDigits(value));
  const onAddressFoundRef = useRef(onAddressFound);
  onAddressFoundRef.current = onAddressFound;

  // Se o valor vier preenchido externamente (ex.: ao abrir edição ou selecionar cliente),
  // registra para não disparar consulta automática redundante.
  useEffect(() => {
    const digits = onlyDigits(value);
    if (digits.length < 8) {
      setStatus(null);
    }
  }, [value]);

  const executeLookup = async (rawCep: string, bypassCache = false) => {
    const digits = onlyDigits(rawCep);
    if (digits.length !== 8 || loading || disabled) return;

    lastAutoQueriedRef.current = digits;
    setLoading(true);
    setStatus(null);
    try {
      const res = await lookupCep(digits, { bypassCache });
      if (res.ok && res.data) {
        onAddressFoundRef.current(res.data);
        setStatus({
          type: 'success',
          message: `Endereço localizado (${res.data.cityState || res.data.cep}).`,
        });
      } else {
        setStatus({
          type: 'error',
          message: res.error || 'CEP não encontrado.',
        });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const formatted = formatCepInput(e.target.value);
    onChange(formatted);
    const digits = onlyDigits(formatted);
    if (digits.length === 8 && digits !== lastAutoQueriedRef.current) {
      void executeLookup(formatted, false);
    }
  };

  const digits = onlyDigits(value);

  return (
    <div className="space-y-1">
      <div className="flex items-stretch gap-1.5">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          maxLength={9}
          disabled={disabled}
          value={value}
          onChange={handleInputChange}
          placeholder={placeholder}
          data-testid={dataTestId}
          className={`flex-1 min-w-[115px] bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg text-white font-mono tabular-nums placeholder-slate-500 outline-none disabled:opacity-50 ${
            compact ? 'px-2.5 py-2 text-xs' : 'px-3 py-2 text-xs'
          }`}
        />
        <button
          type="button"
          disabled={disabled || loading || digits.length !== 8}
          onClick={() => void executeLookup(value, true)}
          title="Consultar endereço pelo CEP"
          data-testid={dataTestId ? `${dataTestId}-btn` : undefined}
          className="px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-45 border border-slate-700 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed transition-colors"
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-400" aria-hidden="true" />
          ) : (
            <Search className="w-3.5 h-3.5 text-orange-400" aria-hidden="true" />
          )}
          <span>{compact ? 'CEP' : 'Consultar'}</span>
        </button>
      </div>
      {status && (
        <p
          className={`text-[11px] flex items-center gap-1 leading-snug ${
            status.type === 'success' ? 'text-emerald-400' : 'text-amber-400'
          }`}
          role="status"
        >
          {status.type === 'success' ? (
            <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
          )}
          <span>{status.message}</span>
        </p>
      )}
    </div>
  );
};

// ============================================================================
// CAMPO CPF / CNPJ COM BUSCA AUTOMÁTICA (14 DÍGITOS) + BOTÃO CONSULTAR
// ============================================================================

export interface CnpjLookupFieldProps {
  id?: string;
  value: string;
  onChange: (formattedValue: string) => void;
  onCnpjFound: (result: CnpjLookupResult) => void;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  dataTestId?: string;
}

export const CnpjLookupField: React.FC<CnpjLookupFieldProps> = ({
  id,
  value,
  onChange,
  onCnpjFound,
  placeholder = 'CPF ou CNPJ (14 dígitos busca automático)',
  disabled = false,
  compact = false,
  dataTestId,
}) => {
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const lastAutoQueriedRef = useRef<string>(onlyDigits(value));
  const onCnpjFoundRef = useRef(onCnpjFound);
  onCnpjFoundRef.current = onCnpjFound;

  useEffect(() => {
    const digits = onlyDigits(value);
    if (digits.length < 14) {
      setStatus(null);
    }
  }, [value]);

  const executeLookup = async (rawDoc: string, bypassCache = false) => {
    const digits = onlyDigits(rawDoc);
    if (digits.length !== 14 || loading || disabled) return;

    if (!isValidCnpj(digits)) {
      setStatus({
        type: 'error',
        message: 'CNPJ inválido — verifique os dígitos digitados.',
      });
      return;
    }

    lastAutoQueriedRef.current = digits;
    setLoading(true);
    setStatus(null);
    try {
      const res = await lookupCnpj(digits, { bypassCache });
      if (res.ok && res.data) {
        onCnpjFoundRef.current(res.data);
        const tag = res.data.isPublicAgency
          ? 'Órgão Público identificado'
          : 'Dados preenchidos pela Receita';
        setStatus({
          type: 'success',
          message: `${tag}${res.data.situacaoCadastral ? ` · ${res.data.situacaoCadastral}` : ''}.`,
        });
      } else {
        setStatus({
          type: 'error',
          message: res.error || 'CNPJ não localizado.',
        });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const formatted = formatCpfCnpjInput(e.target.value);
    onChange(formatted);
    const digits = onlyDigits(formatted);
    if (digits.length === 14 && digits !== lastAutoQueriedRef.current) {
      void executeLookup(formatted, false);
    }
  };

  const digits = onlyDigits(value);

  return (
    <div className="space-y-1">
      <div className="flex items-stretch gap-1.5">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          maxLength={18}
          disabled={disabled}
          value={value}
          onChange={handleInputChange}
          placeholder={placeholder}
          data-testid={dataTestId}
          className={`flex-1 min-w-[140px] bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg text-white font-mono tabular-nums placeholder-slate-500 outline-none disabled:opacity-50 ${
            compact ? 'px-2.5 py-2 text-xs' : 'px-3 py-2 text-xs'
          }`}
        />
        <button
          type="button"
          disabled={disabled || loading || digits.length !== 14}
          onClick={() => void executeLookup(value, true)}
          title="Consultar dados da empresa ou órgão público pelo CNPJ"
          data-testid={dataTestId ? `${dataTestId}-btn` : undefined}
          className="px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-45 border border-slate-700 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed transition-colors"
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-400" aria-hidden="true" />
          ) : (
            <Building2 className="w-3.5 h-3.5 text-orange-400" aria-hidden="true" />
          )}
          <span>Consultar CNPJ</span>
        </button>
      </div>
      {status && (
        <p
          className={`text-[11px] flex items-center gap-1 leading-snug ${
            status.type === 'success' ? 'text-emerald-400' : 'text-amber-400'
          }`}
          role="status"
        >
          {status.type === 'success' ? (
            <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
          )}
          <span>{status.message}</span>
        </p>
      )}
    </div>
  );
};

// ============================================================================
// SELETOR RÁPIDO DE CLIENTE SALVO + FROTA / MÁQUINAS (PARA ORÇAMENTOS)
// ============================================================================

export interface CustomerFleetQuickPickerProps {
  customers: CustomerItem[];
  selectedCustomerId: string;
  onSelectCustomer: (customer: CustomerItem) => void;
  onClearSelectedCustomer: () => void;
  onSelectFleetVehicle: (vehicle: CustomerFleetVehicle) => void;
  onSaveCurrentToDirectory?: () => Promise<void> | void;
  isSavingToDirectory?: boolean;
  saveDirectoryFeedback?: { type: 'success' | 'error'; message: string } | null;
  canSaveCurrent?: boolean;
  saveButtonLabel?: string;
}

export const CustomerFleetQuickPicker: React.FC<CustomerFleetQuickPickerProps> = ({
  customers,
  selectedCustomerId,
  onSelectCustomer,
  onClearSelectedCustomer,
  onSelectFleetVehicle,
  onSaveCurrentToDirectory,
  isSavingToDirectory = false,
  saveDirectoryFeedback = null,
  canSaveCurrent = false,
  saveButtonLabel = 'Salvar no Cadastro de Clientes',
}) => {
  const [searchText, setSearchText] = useState('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);

  const activeCustomers = useMemo(
    () => customers.filter((c) => c.active),
    [customers]
  );

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const filteredCustomers = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const qDigits = onlyDigits(searchText);
    const qPlate = normalizeLicensePlateKey(searchText);
    const list = activeCustomers.filter((c) => {
      if (!q) return true;
      const inName =
        c.name.toLowerCase().includes(q) ||
        (c.tradeName || '').toLowerCase().includes(q);
      const inDoc =
        (c.document || '').toLowerCase().includes(q) ||
        (qDigits.length >= 3 && onlyDigits(c.document || '').includes(qDigits));
      const inPhone = (c.phone || '').toLowerCase().includes(q);
      const inCity = (c.cityState || '').toLowerCase().includes(q);
      const inFleet = c.fleet.some(
        (v) =>
          v.model.toLowerCase().includes(q) ||
          (v.licensePlate || '').toLowerCase().includes(q) ||
          (qPlate.length >= 2 &&
            normalizeLicensePlateKey(v.licensePlate).includes(qPlate)) ||
          (v.chassis || '').toLowerCase().includes(q)
      );
      return inName || inDoc || inPhone || inCity || inFleet;
    });
    return list.slice(0, 8);
  }, [activeCustomers, searchText]);

  return (
    <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-3 space-y-2.5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <UserCheck className="w-4 h-4 text-orange-400 shrink-0" aria-hidden="true" />
          <span className="text-xs font-semibold text-slate-200">
            Cliente Cadastrado &amp; Frota
          </span>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            ({activeCustomers.length} salvo{activeCustomers.length === 1 ? '' : 's'})
          </span>
        </div>

        {onSaveCurrentToDirectory && (
          <button
            type="button"
            disabled={!canSaveCurrent || isSavingToDirectory}
            onClick={() => void onSaveCurrentToDirectory()}
            data-testid="quick-save-customer-btn"
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-45 border border-slate-700 hover:border-orange-500/60 text-slate-200 hover:text-white text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed transition-colors"
          >
            {isSavingToDirectory ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-400" aria-hidden="true" />
            ) : (
              <Save className="w-3.5 h-3.5 text-orange-400" aria-hidden="true" />
            )}
            <span>{saveButtonLabel}</span>
          </button>
        )}
      </div>

      {/* Campo de busca de cliente salvo */}
      <div className="relative">
        <Search
          className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          aria-hidden="true"
        />
        <input
          type="text"
          value={searchText}
          onFocus={() => setIsDropdownOpen(true)}
          onBlur={() => {
            // Pequeno atraso para permitir clique na opção
            setTimeout(() => setIsDropdownOpen(false), 160);
          }}
          onChange={(e) => {
            const nextVal = e.target.value;
            setSearchText(nextVal);
            setIsDropdownOpen(true);
            if (isCompleteBrazilLicensePlate(nextVal)) {
              const exact = findCustomerVehicleByPlate(activeCustomers, nextVal);
              if (exact) {
                onSelectCustomer(exact.customer);
                onSelectFleetVehicle(exact.vehicle);
                setSearchText('');
                setIsDropdownOpen(false);
              }
            }
          }}
          placeholder={
            activeCustomers.length > 0
              ? 'Buscar cliente salvo por placa (puxa veículo), nome, CNPJ/CPF ou cidade...'
              : 'Nenhum cliente cadastrado ainda — digite os dados abaixo e salve em 1 clique'
          }
          data-testid="quick-customer-search-input"
          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg pl-8 pr-8 py-2 text-xs text-white placeholder-slate-500 outline-none"
        />
        {searchText && (
          <button
            type="button"
            onClick={() => setSearchText('')}
            aria-label="Limpar busca de cliente"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}

        {isDropdownOpen && activeCustomers.length > 0 && (
          <div className="absolute z-30 left-0 right-0 mt-1 rounded-lg border border-slate-700 bg-[#111827] shadow-2xl max-h-56 overflow-y-auto divide-y divide-slate-800/80">
            {filteredCustomers.length === 0 ? (
              <div className="px-3 py-2.5 text-xs text-slate-400">
                Nenhum cliente encontrado para &ldquo;{searchText}&rdquo;.
              </div>
            ) : (
              filteredCustomers.map((customer) => {
                const qPlate = normalizeLicensePlateKey(searchText);
                const matchedVehicle =
                  qPlate.length >= 2
                    ? customer.fleet.find((v) =>
                        normalizeLicensePlateKey(v.licensePlate).includes(qPlate)
                      )
                    : undefined;
                return (
                  <button
                    key={customer.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onSelectCustomer(customer);
                      if (matchedVehicle) {
                        onSelectFleetVehicle(matchedVehicle);
                      }
                      setSearchText('');
                      setIsDropdownOpen(false);
                    }}
                    className="w-full text-left px-3 py-2 hover:bg-slate-800/80 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white truncate">
                        {customer.name}
                      </span>
                      <span className="text-[11px] text-slate-400 shrink-0">
                        {CUSTOMER_TYPE_LABELS[customer.customerType]}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                      {matchedVehicle && (
                        <span className="font-mono font-bold text-orange-300">
                          {matchedVehicle.licensePlate} · {matchedVehicle.model}
                        </span>
                      )}
                      {customer.document && (
                        <span className="font-mono tabular-nums text-slate-300">
                          {matchedVehicle ? '· ' : ''}
                          {customer.document}
                        </span>
                      )}
                      {customer.cityState && <span>· {customer.cityState}</span>}
                      {customer.fleet.length > 0 && !matchedVehicle && (
                        <span className="text-orange-400 font-medium">
                          · {customer.fleet.length} veículo{customer.fleet.length === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Cliente selecionado + Seletor de Frota/Máquina */}
      {selectedCustomer && (
        <div className="pt-2 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="min-w-0 text-[11px] text-slate-300 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-emerald-400 font-semibold">Selecionado:</span>
            <span className="font-semibold text-white break-words">
              {selectedCustomer.name}
            </span>
            <span className="text-slate-400">
              · {CUSTOMER_TYPE_LABELS[selectedCustomer.customerType]}
            </span>
            <button
              type="button"
              onClick={onClearSelectedCustomer}
              className="text-slate-400 hover:text-white underline cursor-pointer"
            >
              Desvincular
            </button>
          </div>

          {selectedCustomer.fleet.length > 0 && (
            <div className="flex items-center gap-1.5 shrink-0">
              <Truck className="w-3.5 h-3.5 text-orange-400 shrink-0" aria-hidden="true" />
              <select
                defaultValue=""
                onChange={(e) => {
                  const found = selectedCustomer.fleet.find(
                    (v) => v.id === e.target.value
                  );
                  if (found) onSelectFleetVehicle(found);
                }}
                aria-label="Selecionar veículo ou máquina da frota do cliente"
                data-testid="quick-fleet-vehicle-select"
                className="bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none max-w-[260px]"
              >
                <option value="">
                  Puxar veículo da frota ({selectedCustomer.fleet.length})...
                </option>
                {selectedCustomer.fleet.map((vehicle) => (
                  <option key={vehicle.id} value={vehicle.id}>
                    {formatFleetVehicleSummary(vehicle)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {saveDirectoryFeedback && (
        <p
          className={`text-[11px] flex items-center gap-1.5 ${
            saveDirectoryFeedback.type === 'success'
              ? 'text-emerald-400'
              : 'text-rose-400'
          }`}
          role="status"
        >
          {saveDirectoryFeedback.type === 'success' ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{saveDirectoryFeedback.message}</span>
        </p>
      )}
    </div>
  );
};
