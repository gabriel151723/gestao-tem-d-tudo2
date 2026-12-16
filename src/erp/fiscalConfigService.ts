/**
 * Serviço de Configuração Fiscal & Focus NFe (NF-e Modelo 55, NFS-e Salvador/BA e DistDF-e).
 *
 * Regras de segurança e domínio:
 * - Nenhum token ou credencial da Focus NFe existe ou é armazenado neste serviço client-side.
 * - As credenciais residem exclusivamente em variáveis de ambiente do servidor (`server.ts`).
 * - Somente `proprietario` e `gerente` podem visualizar/editar os parâmetros fiscais em Configurações.
 */

import type { ErpRole } from './rbac';

export type FiscalOperationMode =
  | 'simulacao_sandbox'
  | 'homologacao'
  | 'producao';

export type FiscalCrtCode = '1' | '2' | '3' | '4';

export interface FiscalConfig {
  mode: FiscalOperationMode;
  // Dados oficiais da emitente (MANGUEIRAS AUTO PEÇAS E SERVIÇOS LTDA)
  razaoSocial: string;
  nomeFantasia: string;
  cnpj: string;
  inscricaoEstadual: string;
  inscricaoMunicipal: string;
  codigoMunicipioIbge: string;
  municipio: string;
  uf: string;
  logradouro: string;
  numero: string;
  bairro: string;
  cep: string;
  telefone: string;
  // Parâmetros tributários e de numeração NF-e (modelo 55)
  crt: FiscalCrtCode;
  nfeSeries: string;
  nextNfeNumber: number;
  defaultNaturezaOperacao: string;
  defaultCfopInternal: string; // Ex: 5102 (Venda mercadoria adquirida)
  defaultCfopSt: string; // Ex: 5405 (Venda mercadoria ST)
  defaultCfopInterstate: string; // Ex: 6102
  defaultCsosn: string; // Ex: 102 ou 500 (Simples Nacional) / CST (Regime Normal)
  defaultCsosnSt: string; // Ex: 500
  // Parâmetros NFS-e (Salvador/BA)
  nfseSeriesRps: string;
  nextRpsNumber: number;
  nfseServiceCode: string; // Item Lista Serviço LC 116 (ex: 14.01)
  nfseCnae: string; // CNAE manutenção/reparação mecânica
  nfseCodigoTributarioMunicipio: string;
  nfseIssRate: number; // Alíquota ISS Salvador/BA (%)
  // Informações complementares & DistDF-e
  defaultAdditionalInfo: string;
  distDfeEnabled: boolean;
  updatedAt: string;
}

export const FISCAL_CONFIG_STORAGE_KEY = 'tem_de_tudo_fiscal_config_v1';

export const FISCAL_MODE_LABELS: Record<FiscalOperationMode, string> = {
  simulacao_sandbox: 'Simulador Local (Sandbox)',
  homologacao: 'Homologação SEFAZ (Focus NFe)',
  producao: 'Produção SEFAZ (Valor Fiscal Real)',
};

export const FISCAL_CRT_OPTIONS: ReadonlyArray<{
  code: FiscalCrtCode;
  label: string;
}> = [
  { code: '1', label: '1 — Simples Nacional' },
  { code: '2', label: '2 — Simples Nacional (Excesso de Sublimite)' },
  { code: '3', label: '3 — Regime Normal (Lucro Presumido / Real)' },
  { code: '4', label: '4 — Simples Nacional — MEI' },
];

export const DEFAULT_FISCAL_CONFIG: FiscalConfig = {
  mode: 'simulacao_sandbox',
  razaoSocial: 'MANGUEIRAS AUTO PEÇAS E SERVIÇOS LTDA',
  nomeFantasia: 'MANGUEIRAS AUTO PEÇAS E SERVIÇOS',
  cnpj: '56.994.803/0001-63',
  inscricaoEstadual: '221.754.243 ME',
  inscricaoMunicipal: '00.033.653/001-97',
  codigoMunicipioIbge: '2927408',
  municipio: 'SALVADOR',
  uf: 'BA',
  logradouro: 'AV SÃO RAFAEL',
  numero: '180',
  bairro: 'SÃO MARCOS',
  cep: '41253-190',
  telefone: '71987491709',
  crt: '1',
  nfeSeries: '1',
  nextNfeNumber: 1,
  defaultNaturezaOperacao: 'VENDA DE MERCADORIA',
  defaultCfopInternal: '5102',
  defaultCfopSt: '5405',
  defaultCfopInterstate: '6102',
  defaultCsosn: '102',
  defaultCsosnSt: '500',
  nfseSeriesRps: '1',
  nextRpsNumber: 1,
  nfseServiceCode: '14.01',
  nfseCnae: '4520001',
  nfseCodigoTributarioMunicipio: '1401',
  nfseIssRate: 5,
  defaultAdditionalInfo:
    'DOCUMENTO EMITIDO POR ME OU EPP OPTANTE PELO SIMPLES NACIONAL. NÃO GERA DIREITO A CRÉDITO FISCAL DE IPI.',
  distDfeEnabled: true,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

/**
 * RBAC: somente Proprietário e Gerente podem gerenciar os parâmetros fiscais e Focus NFe.
 */
export function canManageFiscalConfig(role?: ErpRole | string | null): boolean {
  return role === 'proprietario' || role === 'gerente';
}

export function onlyDigits(raw: unknown): string {
  return String(raw ?? '').replace(/\D/g, '');
}

export function normalizeFiscalConfig(
  raw?: Partial<FiscalConfig> | Record<string, unknown> | null
): FiscalConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_FISCAL_CONFIG };
  }
  const src = raw as Partial<FiscalConfig>;
  const mode: FiscalOperationMode =
    src.mode === 'homologacao' ||
    src.mode === 'producao' ||
    src.mode === 'simulacao_sandbox'
      ? src.mode
      : DEFAULT_FISCAL_CONFIG.mode;

  const crt: FiscalCrtCode =
    src.crt === '1' || src.crt === '2' || src.crt === '3' || src.crt === '4'
      ? src.crt
      : DEFAULT_FISCAL_CONFIG.crt;

  const pickStr = (val: unknown, fallback: string, maxLen: number): string => {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim().slice(0, maxLen);
    }
    return fallback;
  };

  const parsedNextNfe = Math.floor(Number(src.nextNfeNumber));
  const parsedNextRps = Math.floor(Number(src.nextRpsNumber));
  const parsedIss = Number(src.nfseIssRate);

  return {
    mode,
    razaoSocial: pickStr(src.razaoSocial, DEFAULT_FISCAL_CONFIG.razaoSocial, 160),
    nomeFantasia: pickStr(src.nomeFantasia, DEFAULT_FISCAL_CONFIG.nomeFantasia, 120),
    cnpj: pickStr(src.cnpj, DEFAULT_FISCAL_CONFIG.cnpj, 24),
    inscricaoEstadual: pickStr(
      src.inscricaoEstadual,
      DEFAULT_FISCAL_CONFIG.inscricaoEstadual,
      32
    ),
    inscricaoMunicipal: pickStr(
      src.inscricaoMunicipal,
      DEFAULT_FISCAL_CONFIG.inscricaoMunicipal,
      32
    ),
    codigoMunicipioIbge:
      onlyDigits(src.codigoMunicipioIbge).slice(0, 7) ||
      DEFAULT_FISCAL_CONFIG.codigoMunicipioIbge,
    municipio: pickStr(src.municipio, DEFAULT_FISCAL_CONFIG.municipio, 80),
    uf: pickStr(src.uf, DEFAULT_FISCAL_CONFIG.uf, 2).toUpperCase(),
    logradouro: pickStr(src.logradouro, DEFAULT_FISCAL_CONFIG.logradouro, 140),
    numero: pickStr(src.numero, DEFAULT_FISCAL_CONFIG.numero, 20),
    bairro: pickStr(src.bairro, DEFAULT_FISCAL_CONFIG.bairro, 80),
    cep: pickStr(src.cep, DEFAULT_FISCAL_CONFIG.cep, 16),
    telefone: pickStr(src.telefone, DEFAULT_FISCAL_CONFIG.telefone, 32),
    crt,
    nfeSeries:
      onlyDigits(src.nfeSeries).slice(0, 3) || DEFAULT_FISCAL_CONFIG.nfeSeries,
    nextNfeNumber:
      Number.isFinite(parsedNextNfe) && parsedNextNfe >= 1
        ? Math.min(999_999_999, parsedNextNfe)
        : DEFAULT_FISCAL_CONFIG.nextNfeNumber,
    defaultNaturezaOperacao: pickStr(
      src.defaultNaturezaOperacao,
      DEFAULT_FISCAL_CONFIG.defaultNaturezaOperacao,
      60
    ),
    defaultCfopInternal:
      onlyDigits(src.defaultCfopInternal).slice(0, 4) ||
      DEFAULT_FISCAL_CONFIG.defaultCfopInternal,
    defaultCfopSt:
      onlyDigits(src.defaultCfopSt).slice(0, 4) ||
      DEFAULT_FISCAL_CONFIG.defaultCfopSt,
    defaultCfopInterstate:
      onlyDigits(src.defaultCfopInterstate).slice(0, 4) ||
      DEFAULT_FISCAL_CONFIG.defaultCfopInterstate,
    defaultCsosn:
      onlyDigits(src.defaultCsosn).slice(0, 3) ||
      DEFAULT_FISCAL_CONFIG.defaultCsosn,
    defaultCsosnSt:
      onlyDigits(src.defaultCsosnSt).slice(0, 3) ||
      DEFAULT_FISCAL_CONFIG.defaultCsosnSt,
    nfseSeriesRps:
      pickStr(src.nfseSeriesRps, DEFAULT_FISCAL_CONFIG.nfseSeriesRps, 5),
    nextRpsNumber:
      Number.isFinite(parsedNextRps) && parsedNextRps >= 1
        ? Math.min(999_999_999, parsedNextRps)
        : DEFAULT_FISCAL_CONFIG.nextRpsNumber,
    nfseServiceCode: pickStr(
      src.nfseServiceCode,
      DEFAULT_FISCAL_CONFIG.nfseServiceCode,
      16
    ),
    nfseCnae:
      onlyDigits(src.nfseCnae).slice(0, 10) || DEFAULT_FISCAL_CONFIG.nfseCnae,
    nfseCodigoTributarioMunicipio: pickStr(
      src.nfseCodigoTributarioMunicipio,
      DEFAULT_FISCAL_CONFIG.nfseCodigoTributarioMunicipio,
      20
    ),
    nfseIssRate:
      Number.isFinite(parsedIss) && parsedIss >= 0 && parsedIss <= 10
        ? Number(parsedIss.toFixed(2))
        : DEFAULT_FISCAL_CONFIG.nfseIssRate,
    defaultAdditionalInfo:
      typeof src.defaultAdditionalInfo === 'string'
        ? src.defaultAdditionalInfo.trim().slice(0, 1000)
        : DEFAULT_FISCAL_CONFIG.defaultAdditionalInfo,
    distDfeEnabled:
      typeof src.distDfeEnabled === 'boolean'
        ? src.distDfeEnabled
        : DEFAULT_FISCAL_CONFIG.distDfeEnabled,
    updatedAt: pickStr(src.updatedAt, new Date().toISOString(), 80),
  };
}

export interface FiscalConfigValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

export function validateFiscalConfig(
  config: FiscalConfig
): FiscalConfigValidationResult {
  const errors: Record<string, string> = {};

  const cnpjDigits = onlyDigits(config.cnpj);
  if (cnpjDigits.length !== 14) {
    errors.cnpj = 'CNPJ do emitente deve conter 14 dígitos.';
  }

  const ieDigits = onlyDigits(config.inscricaoEstadual);
  if (ieDigits.length < 6) {
    errors.inscricaoEstadual = 'Inscrição Estadual do emitente inválida.';
  }

  const imDigits = onlyDigits(config.inscricaoMunicipal);
  if (imDigits.length < 5) {
    errors.inscricaoMunicipal =
      'Inscrição Municipal (Salvador/BA) obrigatória para NFS-e.';
  }

  const seriesDigits = onlyDigits(config.nfeSeries);
  if (!seriesDigits || Number(seriesDigits) < 1 || Number(seriesDigits) > 999) {
    errors.nfeSeries = 'Série da NF-e deve estar entre 1 e 999.';
  }

  if (
    !Number.isInteger(config.nextNfeNumber) ||
    config.nextNfeNumber < 1 ||
    config.nextNfeNumber > 999_999_999
  ) {
    errors.nextNfeNumber = 'Próximo número da NF-e deve ser um inteiro positivo.';
  }

  if (!/^[56]\d{3}$/.test(onlyDigits(config.defaultCfopInternal))) {
    errors.defaultCfopInternal =
      'CFOP estadual padrão inválido (ex.: 5102 — 4 dígitos iniciando em 5 ou 6).';
  }

  if (!/^[56]\d{3}$/.test(onlyDigits(config.defaultCfopSt))) {
    errors.defaultCfopSt =
      'CFOP ST padrão inválido (ex.: 5405 — 4 dígitos iniciando em 5 ou 6).';
  }

  if (!/^\d{2,3}$/.test(onlyDigits(config.defaultCsosn))) {
    errors.defaultCsosn =
      'CSOSN/CST padrão deve conter 2 dígitos (CST) ou 3 dígitos (CSOSN, ex.: 102).';
  }

  if (!/^\d{1,2}(\.\d{1,2})?$/.test(String(config.nfseServiceCode || '').trim())) {
    errors.nfseServiceCode =
      'Código de serviço LC 116 inválido (ex.: 14.01).';
  }

  if (
    !Number.isFinite(config.nfseIssRate) ||
    config.nfseIssRate < 0 ||
    config.nfseIssRate > 10
  ) {
    errors.nfseIssRate = 'Alíquota de ISS deve estar entre 0% e 10%.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function loadFiscalConfig(): FiscalConfig {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_FISCAL_CONFIG };
  }
  try {
    const raw = window.localStorage.getItem(FISCAL_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_FISCAL_CONFIG };
    const parsed = JSON.parse(raw) as Partial<FiscalConfig>;
    return normalizeFiscalConfig(parsed);
  } catch {
    return { ...DEFAULT_FISCAL_CONFIG };
  }
}

export function saveFiscalConfig(config: FiscalConfig): FiscalConfig {
  const normalized = normalizeFiscalConfig({
    ...config,
    updatedAt: new Date().toISOString(),
  });
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(
        FISCAL_CONFIG_STORAGE_KEY,
        JSON.stringify(normalized)
      );
    } catch {
      // ignora quota de storage
    }
  }
  return normalized;
}

export function incrementNextFiscalNumber(
  kind: 'nfe' | 'nfse',
  current?: FiscalConfig
): FiscalConfig {
  const base = current ? normalizeFiscalConfig(current) : loadFiscalConfig();
  const next: FiscalConfig =
    kind === 'nfe'
      ? { ...base, nextNfeNumber: base.nextNfeNumber + 1 }
      : { ...base, nextRpsNumber: base.nextRpsNumber + 1 };
  return saveFiscalConfig(next);
}
