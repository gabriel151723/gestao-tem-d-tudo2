import React, { useEffect, useRef, useState } from 'react';
import {
  formatDecimalForEdit,
  parseBrazilianDecimalInput,
  sanitizeDecimalInputDraft,
} from '../erp/numericInputUtils';
import { roundQuantity } from '../erp/pricingAndWhatsApp';

export interface DecimalNumericInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'type' | 'value' | 'onChange' | 'min' | 'max' | 'step'
  > {
  value: number;
  onValueChange: (nextValue: number) => void;
  min?: number;
  max?: number;
  /** Casas decimais máximas ao arredondar (ex.: 2 para R$, 4 para quantidades) */
  maxDecimals?: number;
  /** Se definido, formata sempre com N casas fixas ao sair do campo (ex.: 2 para R$) */
  fixedDecimals?: number;
  /** Valor restaurado ao sair do campo caso fique vazio ou abaixo do mínimo */
  emptyFallback?: number;
  /** Exibe vazio (mostrando placeholder) quando o valor numérico for 0 e o campo não estiver focado */
  blankWhenZero?: boolean;
  /** Seleciona todo o texto ao focar, permitindo digitar 30 ou 100 direto sem apagar antes */
  selectOnFocus?: boolean;
  'data-testid'?: string;
}

/**
 * Campo numérico amigável para o padrão brasileiro:
 * - Permite digitar inteiros (30, 100) ou decimais com vírgula ou ponto (1,5 / 0,5 / 38,40)
 * - Não "luta" contra o usuário ao apagar com Backspace (só aplica fallback no onBlur)
 * - Seleciona o conteúdo ao focar para substituição instantânea
 */
export const DecimalNumericInput: React.FC<DecimalNumericInputProps> = ({
  value,
  onValueChange,
  min = 0,
  max,
  maxDecimals = 2,
  fixedDecimals,
  emptyFallback,
  blankWhenZero = false,
  selectOnFocus = true,
  onFocus,
  onBlur,
  onKeyDown,
  ...rest
}) => {
  const isFocusedRef = useRef(false);
  const formatOpts = { fixedDecimals, maxDecimals, blankWhenZero };
  const [draft, setDraft] = useState<string>(() =>
    formatDecimalForEdit(value, formatOpts)
  );

  // Sincroniza quando o valor externo muda (ex.: clique nos botões +/-, troca de item ou reset)
  useEffect(() => {
    if (!isFocusedRef.current) {
      setDraft(formatDecimalForEdit(value, { fixedDecimals, maxDecimals, blankWhenZero }));
    }
  }, [value, fixedDecimals, maxDecimals, blankWhenZero]);

  const clampValue = (n: number): number => {
    let safe = roundQuantity(n, maxDecimals);
    if (safe < min) safe = min;
    if (typeof max === 'number' && safe > max) safe = max;
    return safe;
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextDraft = sanitizeDecimalInputDraft(e.target.value);
    setDraft(nextDraft);

    if (nextDraft === '') {
      if (min <= 0 && (emptyFallback ?? 0) === 0) {
        onValueChange(0);
      }
      return;
    }

    const parsed = parseBrazilianDecimalInput(nextDraft);
    if (parsed !== null) {
      const clamped = clampValue(parsed);
      if (parsed >= min && (typeof max !== 'number' || parsed <= max)) {
        onValueChange(clamped);
      } else if (typeof max === 'number' && parsed > max) {
        onValueChange(max);
      }
    }
  };

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    isFocusedRef.current = true;
    if (selectOnFocus) {
      e.currentTarget.select();
    }
    onFocus?.(e);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    isFocusedRef.current = false;
    const parsed = parseBrazilianDecimalInput(draft);
    const fallback = typeof emptyFallback === 'number' ? emptyFallback : min;
    const finalValue =
      parsed === null || parsed < min ? clampValue(fallback) : clampValue(parsed);

    if (finalValue !== value) {
      onValueChange(finalValue);
    }
    setDraft(
      formatDecimalForEdit(finalValue, {
        fixedDecimals,
        maxDecimals,
        blankWhenZero,
      })
    );
    onBlur?.(e);
  };

  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      value={draft}
      onChange={handleChange}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onKeyDown={onKeyDown}
    />
  );
};
