import React, { useMemo, useRef, useState } from 'react';
import { Car, CheckCircle2, Search, X } from 'lucide-react';
import {
  findCustomerVehicleByPlate,
  isCompleteBrazilLicensePlate,
  normalizeLicensePlateKey,
  searchCustomerVehiclesByPlate,
  type CustomerItem,
  type PlateVehicleMatch,
} from '../erp/customerSupplierRegistrations';

export interface VehiclePlateLookupInputProps {
  customers: CustomerItem[];
  /** Quando definido, prioriza e sugere veículos deste cliente; placas exatas de outro cliente disparam onForeignPlateDetected */
  filterCustomerId?: string;
  /** Dispara preenchimento automático assim que os 7 caracteres exatos da placa batem com um cadastro */
  autoMatchOnSevenChars?: boolean;
  /** Limpa o campo automaticamente após selecionar/puxar um veículo (útil para adicionar vários veículos em sequência) */
  clearAfterSelect?: boolean;
  label?: string;
  placeholder?: string;
  compact?: boolean;
  testId?: string;
  onMatchSelected: (match: PlateVehicleMatch) => void;
  onForeignPlateDetected?: (match: PlateVehicleMatch) => void;
  onPlateNotFound?: (normalizedPlate: string) => void;
}

export const VehiclePlateLookupInput: React.FC<VehiclePlateLookupInputProps> = ({
  customers,
  filterCustomerId,
  autoMatchOnSevenChars = true,
  clearAfterSelect = false,
  label,
  placeholder = 'Digite a placa (ex.: OUK8143 ou ABC1D23) para puxar cliente e veículo...',
  compact = false,
  testId = 'vehicle-plate-lookup-input',
  onMatchSelected,
  onForeignPlateDetected,
  onPlateNotFound,
}) => {
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [notFoundPlate, setNotFoundPlate] = useState<string | null>(null);
  const lastMatchedPlateRef = useRef<string>('');

  const suggestions = useMemo(() => {
    const restricted = searchCustomerVehiclesByPlate(customers, query, {
      customerId: filterCustomerId || undefined,
      limit: 8,
    });
    if (restricted.length > 0 || !filterCustomerId) return restricted;
    // Se não achou no cliente filtrado e o usuário digitou >= 3 chars, mostra se pertence a outro cliente para transparência
    if (normalizeLicensePlateKey(query).length >= 3) {
      return searchCustomerVehiclesByPlate(customers, query, { limit: 6 });
    }
    return [];
  }, [customers, query, filterCustomerId]);

  const selectMatch = (match: PlateVehicleMatch) => {
    if (filterCustomerId && match.customer.id !== filterCustomerId) {
      setIsOpen(false);
      setNotFoundPlate(null);
      if (onForeignPlateDetected) {
        onForeignPlateDetected(match);
      } else {
        onMatchSelected(match);
      }
      if (clearAfterSelect) {
        setQuery('');
        lastMatchedPlateRef.current = '';
      }
      return;
    }

    lastMatchedPlateRef.current = match.normalizedPlate;
    setNotFoundPlate(null);
    setIsOpen(false);
    onMatchSelected(match);
    if (clearAfterSelect) {
      setQuery('');
      lastMatchedPlateRef.current = '';
    } else {
      setQuery(match.vehicle.licensePlate || match.normalizedPlate);
    }
  };

  const handleChange = (rawValue: string) => {
    const upper = rawValue.toUpperCase();
    setQuery(upper);
    setIsOpen(true);

    const norm = normalizeLicensePlateKey(upper);
    if (norm.length < 7) {
      setNotFoundPlate(null);
      lastMatchedPlateRef.current = '';
      return;
    }

    if (autoMatchOnSevenChars && isCompleteBrazilLicensePlate(upper)) {
      if (lastMatchedPlateRef.current === norm) return;
      const exact = findCustomerVehicleByPlate(customers, upper, {
        preferredCustomerId: filterCustomerId || undefined,
      });
      if (exact) {
        selectMatch(exact);
      } else {
        setNotFoundPlate(norm);
        onPlateNotFound?.(norm);
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setIsOpen(false);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const exact = findCustomerVehicleByPlate(customers, query, {
        preferredCustomerId: filterCustomerId || undefined,
      });
      if (exact) {
        selectMatch(exact);
        return;
      }
      if (suggestions.length > 0) {
        selectMatch(suggestions[0]);
        return;
      }
      const norm = normalizeLicensePlateKey(query);
      if (norm.length >= 5) {
        setNotFoundPlate(norm);
        setIsOpen(false);
        onPlateNotFound?.(norm);
      }
    }
  };

  return (
    <div className="space-y-1">
      {label && (
        <label className="block text-[11px] font-semibold text-orange-300">
          {label}
        </label>
      )}
      <div className="relative">
        <Search
          className="w-3.5 h-3.5 text-orange-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          aria-hidden="true"
        />
        <input
          type="text"
          data-testid={testId}
          value={query}
          onFocus={() => setIsOpen(true)}
          onBlur={() => setTimeout(() => setIsOpen(false), 170)}
          onChange={(e) => handleChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          autoComplete="off"
          className={`w-full bg-[#0B0F17] border border-orange-500/45 focus:border-orange-500 rounded-lg pl-8 pr-8 ${
            compact ? 'py-1.5 text-xs' : 'py-2 text-xs'
          } font-mono uppercase text-white placeholder:font-sans placeholder:normal-case placeholder:text-slate-500 outline-none`}
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setNotFoundPlate(null);
              lastMatchedPlateRef.current = '';
            }}
            aria-label="Limpar busca por placa"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}

        {isOpen && suggestions.length > 0 && (
          <div className="absolute z-30 left-0 right-0 mt-1 rounded-lg border border-slate-700 bg-[#111827] shadow-2xl max-h-60 overflow-y-auto divide-y divide-slate-800/80">
            {suggestions.map((m) => {
              const isOtherCustomer =
                Boolean(filterCustomerId) && m.customer.id !== filterCustomerId;
              return (
                <button
                  key={`${m.customer.id}-${m.vehicle.id}`}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectMatch(m);
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-slate-800/90 transition-colors cursor-pointer flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-mono font-bold text-xs text-orange-300 tracking-wide">
                        {m.vehicle.licensePlate || m.normalizedPlate || 'SEM PLACA'}
                      </span>
                      <span className="text-xs font-semibold text-white truncate">
                        {m.vehicle.model}
                      </span>
                      {(m.vehicle.engine || m.vehicle.year) && (
                        <span className="text-[11px] text-slate-400">
                          · {[m.vehicle.engine, m.vehicle.year].filter(Boolean).join(' ')}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate mt-0.5">
                      <span className={isOtherCustomer ? 'text-amber-300 font-medium' : 'text-slate-300'}>
                        {m.customer.name}
                      </span>
                      {m.customer.document && ` · ${m.customer.document}`}
                      {m.customer.cityState && ` · ${m.customer.cityState}`}
                      {isOtherCustomer && ' · (Outro cliente)'}
                    </div>
                  </div>
                  <span className="text-[11px] text-emerald-400 inline-flex items-center gap-1 shrink-0 font-medium">
                    <Car className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Puxar</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {notFoundPlate && (
        <div
          data-testid={`${testId}-not-found`}
          className="text-[11px] text-amber-300/95 flex items-center gap-1.5"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>
            Placa <strong className="font-mono">{notFoundPlate}</strong> ainda não cadastrada em Clientes — preencha abaixo e salve em 1 clique.
          </span>
        </div>
      )}
    </div>
  );
};
