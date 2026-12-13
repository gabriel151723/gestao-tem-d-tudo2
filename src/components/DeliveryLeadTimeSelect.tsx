import React, { useState, useEffect } from 'react';
import {
  CUSTOM_DELIVERY_LEAD_TIME_OPTION,
  DELIVERY_LEAD_TIME_OPTIONS,
  matchStandardDeliveryLeadTime,
} from '../erp/serviceCatalog';

export interface DeliveryLeadTimeSelectProps {
  id?: string;
  value: string;
  onChange: (nextValue: string) => void;
  allowEmpty?: boolean;
  emptyLabel?: string;
  placeholder?: string;
  size?: 'sm' | 'xs';
  surface?: 'dark' | 'card';
  maxLength?: number;
  disabled?: boolean;
  dataTestId?: string;
}

/**
 * Seletor padronizado de Prazo de Entrega em todo o ERP:
 * - Pronta entrega
 * - 3 dias úteis
 * - 5 dias úteis
 * - 7 dias úteis
 * - 12 dias úteis
 * - Outro (personalizado) com campo livre preservando textos legados/específicos
 */
export const DeliveryLeadTimeSelect: React.FC<DeliveryLeadTimeSelectProps> = ({
  id,
  value,
  onChange,
  allowEmpty = false,
  emptyLabel = 'Selecione o prazo...',
  placeholder = 'Digite o prazo personalizado (ex.: 15 dias úteis)',
  size = 'sm',
  surface = 'dark',
  maxLength = 120,
  disabled = false,
  dataTestId,
}) => {
  const matchedStandard = matchStandardDeliveryLeadTime(value);
  const hasCustomValue = Boolean(value.trim() && !matchedStandard);
  const [forceCustomMode, setForceCustomMode] = useState<boolean>(hasCustomValue);

  useEffect(() => {
    if (matchedStandard) {
      setForceCustomMode(false);
    } else if (value.trim()) {
      setForceCustomMode(true);
    }
  }, [matchedStandard, value]);

  const isCustomActive = forceCustomMode || hasCustomValue;
  const selectValue = isCustomActive
    ? CUSTOM_DELIVERY_LEAD_TIME_OPTION
    : matchedStandard || (allowEmpty ? '' : DELIVERY_LEAD_TIME_OPTIONS[0]);

  const bgClass = surface === 'card' ? 'bg-[#111827]' : 'bg-[#0B0F17]';
  const sizeClass =
    size === 'xs'
      ? 'px-2.5 py-2 text-xs'
      : 'px-3 py-2 text-sm';

  const handleSelectChange = (next: string) => {
    if (next === CUSTOM_DELIVERY_LEAD_TIME_OPTION) {
      setForceCustomMode(true);
      if (matchedStandard) {
        onChange('');
      }
      return;
    }
    setForceCustomMode(false);
    onChange(next);
  };

  return (
    <div className="space-y-1.5">
      <select
        id={id}
        data-testid={dataTestId}
        value={selectValue}
        disabled={disabled}
        onChange={(e) => handleSelectChange(e.target.value)}
        className={`w-full ${bgClass} border border-slate-700 focus:border-orange-500 rounded-lg ${sizeClass} text-white outline-none disabled:opacity-65`}
      >
        {allowEmpty && <option value="">{emptyLabel}</option>}
        {DELIVERY_LEAD_TIME_OPTIONS.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
        <option value={CUSTOM_DELIVERY_LEAD_TIME_OPTION}>
          Outro (personalizado)
        </option>
      </select>

      {isCustomActive && (
        <input
          type="text"
          data-testid={dataTestId ? `${dataTestId}-custom-input` : undefined}
          maxLength={maxLength}
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={`w-full ${bgClass} border border-slate-700 focus:border-orange-500 rounded-lg ${sizeClass} text-white placeholder-slate-500 outline-none disabled:opacity-65`}
        />
      )}
    </div>
  );
};
