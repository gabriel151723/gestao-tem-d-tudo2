/**
 * Consultas automáticas brasileiras (100% gratuitas, sem API Key):
 * - CEP: ViaCEP com fallback automático para BrasilAPI.
 * - CNPJ (Empresas privadas e Órgãos Públicos): BrasilAPI com fallback para MinhaReceita.
 *
 * Inclui formatação de máscaras, validação local de dígitos verificadores de CNPJ/CPF,
 * detecção automática de Órgão Público pela natureza jurídica e cache em memória de sessão.
 */

export interface CepLookupResult {
  cep: string;
  address: string;
  neighborhood: string;
  city: string;
  state: string;
  cityState: string;
  source: 'viacep' | 'brasilapi';
}

export interface CnpjLookupResult {
  cnpj: string;
  razaoSocial: string;
  nomeFantasia: string;
  isPublicAgency: boolean;
  naturezaJuridica: string;
  situacaoCadastral: string;
  phone: string;
  email: string;
  zipCode: string;
  address: string;
  neighborhood: string;
  city: string;
  state: string;
  cityState: string;
  source: 'brasilapi' | 'minhareceita';
}

export interface LookupOutcome<T> {
  ok: boolean;
  data?: T;
  error?: string;
  fromCache?: boolean;
}

const cepSessionCache = new Map<string, CepLookupResult>();
const cnpjSessionCache = new Map<string, CnpjLookupResult>();

export function clearBrazilLookupCache(): void {
  cepSessionCache.clear();
  cnpjSessionCache.clear();
}

export function onlyDigits(raw: string): string {
  return String(raw || '').replace(/\D/g, '');
}

export function formatCepInput(raw: string): string {
  const digits = onlyDigits(raw).slice(0, 8);
  if (digits.length <= 5) return digits;
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

export function isValidCepDigits(raw: string): boolean {
  return onlyDigits(raw).length === 8;
}

export function formatCpfCnpjInput(raw: string): string {
  const digits = onlyDigits(raw).slice(0, 14);
  if (digits.length <= 11) {
    // CPF: 000.000.000-00
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
    if (digits.length <= 9) {
      return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
    }
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  }
  // CNPJ: 00.000.000/0000-00
  if (digits.length <= 12) {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8)}`;
  }
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
}

export function isValidCpf(raw: string): boolean {
  const cpf = onlyDigits(raw);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(cpf[i]) * (10 - i);
  }
  let rem = (sum * 10) % 11;
  if (rem === 10) rem = 0;
  if (rem !== Number(cpf[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(cpf[i]) * (11 - i);
  }
  rem = (sum * 10) % 11;
  if (rem === 10) rem = 0;
  return rem === Number(cpf[10]);
}

export function isValidCnpj(raw: string): boolean {
  const cnpj = onlyDigits(raw);
  if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false;

  const calcDigit = (base: string, weights: number[]): number => {
    let total = 0;
    for (let i = 0; i < weights.length; i++) {
      total += Number(base[i]) * weights[i];
    }
    const mod = total % 11;
    return mod < 2 ? 0 : 11 - mod;
  };

  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const d1 = calcDigit(cnpj.slice(0, 12), w1);
  if (d1 !== Number(cnpj[12])) return false;

  const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const d2 = calcDigit(cnpj.slice(0, 13), w2);
  return d2 === Number(cnpj[13]);
}

function normalizeAsciiUpper(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

/**
 * Identifica se um CNPJ pertence à Administração Pública (Prefeituras, Secretarias,
 * Estados, União, Autarquias, Câmaras, Consórcios Públicos, Fundações Públicas).
 * Na tabela oficial do IBGE/CONCLA, códigos de natureza jurídica 1xx-x são Administração Pública.
 */
export function isPublicAgencyNaturezaJuridica(
  naturezaJuridica: string,
  codigoNatureza?: string | number | null,
  razaoSocial?: string
): boolean {
  const codeStr = onlyDigits(String(codigoNatureza ?? ''));
  if (codeStr.length === 4 && codeStr.startsWith('1')) {
    return true;
  }

  const normalizedNature = normalizeAsciiUpper(naturezaJuridica);
  const publicNatureKeywords = [
    'ADMINISTRACAO PUBLICA',
    'ORGAO PUBLICO',
    'MUNICIPIO',
    'ESTADO OU DISTRITO FEDERAL',
    'UNIAO',
    'AUTARQUIA',
    'FUNDACAO PUBLICA',
    'CONSORCIO PUBLICO',
    'FUNDO PUBLICO',
    'PODER EXECUTIVO',
    'PODER LEGISLATIVO',
    'PODER JUDICIARIO',
  ];
  if (publicNatureKeywords.some((kw) => normalizedNature.includes(kw))) {
    return true;
  }

  const normalizedName = normalizeAsciiUpper(razaoSocial || '');
  const publicNamePrefixes = [
    'MUNICIPIO DE ',
    'PREFEITURA MUNICIPAL',
    'ESTADO DA ',
    'ESTADO DE ',
    'ESTADO DO ',
    'GOVERNO DO ESTADO',
    'SECRETARIA DE ESTADO',
    'SECRETARIA MUNICIPAL',
    'CAMARA MUNICIPAL',
    'FUNDO MUNICIPAL',
    'FUNDO ESTADUAL',
    'AUTARQUIA MUNICIPAL',
  ];
  return publicNamePrefixes.some((prefix) => normalizedName.startsWith(prefix));
}

export function formatPhoneBrazil(raw: string): string {
  const digits = onlyDigits(raw).slice(0, 11);
  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return raw.trim();
}

function buildCityState(city: string, state: string): string {
  const c = String(city || '').trim();
  const s = String(state || '').trim().toUpperCase();
  if (c && s) return `${c} - ${s}`;
  return c || s;
}

function buildStreetLine(parts: {
  tipoLogradouro?: string;
  logradouro?: string;
  numero?: string;
  complemento?: string;
}): string {
  const tipo = String(parts.tipoLogradouro || '').trim();
  const logr = String(parts.logradouro || '').trim();
  const num = String(parts.numero || '').trim();
  const comp = String(parts.complemento || '').trim();

  let street = logr;
  if (tipo && logr && !normalizeAsciiUpper(logr).startsWith(normalizeAsciiUpper(tipo))) {
    street = `${tipo} ${logr}`;
  } else if (!logr && tipo) {
    street = tipo;
  }

  const segments: string[] = [];
  if (street) segments.push(street);
  if (num) segments.push(num);
  if (comp) segments.push(comp);
  return segments.join(', ').slice(0, 200);
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; status: number; data?: Record<string, unknown> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, status: response.status };
    }
    const json = (await response.json()) as Record<string, unknown>;
    return { ok: true, status: response.status, data: json };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

export function parseViaCepResponse(
  raw: Record<string, unknown>,
  fallbackCepDigits: string
): CepLookupResult | null {
  if (raw.erro === true || raw.erro === 'true') return null;
  const city = String(raw.localidade || '').trim();
  const state = String(raw.uf || '').trim().toUpperCase();
  const address = String(raw.logradouro || '').trim();
  const neighborhood = String(raw.bairro || '').trim();
  if (!city && !state && !address) return null;

  return {
    cep: formatCepInput(String(raw.cep || fallbackCepDigits)),
    address: address.slice(0, 200),
    neighborhood: neighborhood.slice(0, 120),
    city: city.slice(0, 100),
    state: state.slice(0, 2),
    cityState: buildCityState(city, state).slice(0, 120),
    source: 'viacep',
  };
}

export function parseBrasilApiCepResponse(
  raw: Record<string, unknown>,
  fallbackCepDigits: string
): CepLookupResult | null {
  const city = String(raw.city || '').trim();
  const state = String(raw.state || '').trim().toUpperCase();
  const address = String(raw.street || '').trim();
  const neighborhood = String(raw.neighborhood || '').trim();
  if (!city && !state && !address) return null;

  return {
    cep: formatCepInput(String(raw.cep || fallbackCepDigits)),
    address: address.slice(0, 200),
    neighborhood: neighborhood.slice(0, 120),
    city: city.slice(0, 100),
    state: state.slice(0, 2),
    cityState: buildCityState(city, state).slice(0, 120),
    source: 'brasilapi',
  };
}

export function parseCnpjApiResponse(
  raw: Record<string, unknown>,
  fallbackCnpjDigits: string,
  source: 'brasilapi' | 'minhareceita'
): CnpjLookupResult | null {
  const razaoSocial = String(raw.razao_social || '').trim();
  if (!razaoSocial) return null;

  const nomeFantasia = String(raw.nome_fantasia || '').trim();
  const naturezaJuridica = String(raw.natureza_juridica || '').trim();
  const codigoNatureza =
    typeof raw.codigo_natureza_juridica === 'number' ||
    typeof raw.codigo_natureza_juridica === 'string'
      ? raw.codigo_natureza_juridica
      : undefined;
  const situacaoCadastral = String(
    raw.descricao_situacao_cadastral || raw.situacao_cadastral || ''
  ).trim();

  const rawPhone = String(raw.ddd_telefone_1 || raw.ddd_telefone_2 || '').trim();
  const phone = rawPhone ? formatPhoneBrazil(rawPhone).slice(0, 40) : '';
  const email = String(raw.email || '').trim().toLowerCase().slice(0, 200);
  const zipCode = formatCepInput(String(raw.cep || ''));
  const city = String(raw.municipio || '').trim();
  const state = String(raw.uf || '').trim().toUpperCase();
  const neighborhood = String(raw.bairro || '').trim().slice(0, 120);
  const address = buildStreetLine({
    tipoLogradouro: String(raw.descricao_tipo_de_logradouro || ''),
    logradouro: String(raw.logradouro || ''),
    numero: String(raw.numero || ''),
    complemento: String(raw.complemento || ''),
  });

  const isPublicAgency = isPublicAgencyNaturezaJuridica(
    naturezaJuridica,
    codigoNatureza,
    razaoSocial
  );

  return {
    cnpj: formatCpfCnpjInput(String(raw.cnpj || fallbackCnpjDigits)),
    razaoSocial: razaoSocial.slice(0, 160),
    nomeFantasia: nomeFantasia.slice(0, 160),
    isPublicAgency,
    naturezaJuridica: naturezaJuridica.slice(0, 160),
    situacaoCadastral: situacaoCadastral.slice(0, 60),
    phone,
    email,
    zipCode,
    address,
    neighborhood,
    city: city.slice(0, 100),
    state: state.slice(0, 2),
    cityState: buildCityState(city, state).slice(0, 120),
    source,
  };
}

/**
 * Consulta endereço brasileiro pelo CEP usando ViaCEP com fallback para BrasilAPI.
 */
export async function lookupCep(
  rawCep: string,
  options?: { bypassCache?: boolean; fetchImpl?: typeof fetch }
): Promise<LookupOutcome<CepLookupResult>> {
  const digits = onlyDigits(rawCep);
  if (digits.length !== 8) {
    return { ok: false, error: 'Informe um CEP com 8 dígitos para consultar.' };
  }

  if (!options?.bypassCache && cepSessionCache.has(digits)) {
    return { ok: true, data: cepSessionCache.get(digits)!, fromCache: true };
  }

  const fetchImpl = options?.fetchImpl || fetch;

  // 1) Tenta ViaCEP
  const viaCepRes = await fetchJsonWithTimeout(
    `https://viacep.com.br/ws/${digits}/json/`,
    7000,
    fetchImpl
  );
  if (viaCepRes.ok && viaCepRes.data) {
    if (viaCepRes.data.erro === true || viaCepRes.data.erro === 'true') {
      return { ok: false, error: 'CEP não encontrado na base dos Correios.' };
    }
    const parsed = parseViaCepResponse(viaCepRes.data, digits);
    if (parsed) {
      cepSessionCache.set(digits, parsed);
      return { ok: true, data: parsed };
    }
  }

  // 2) Fallback: BrasilAPI CEP v2
  const brasilRes = await fetchJsonWithTimeout(
    `https://brasilapi.com.br/api/cep/v2/${digits}`,
    7000,
    fetchImpl
  );
  if (brasilRes.ok && brasilRes.data) {
    const parsed = parseBrasilApiCepResponse(brasilRes.data, digits);
    if (parsed) {
      cepSessionCache.set(digits, parsed);
      return { ok: true, data: parsed };
    }
  }

  if (brasilRes.status === 404) {
    return { ok: false, error: 'CEP não encontrado. Preencha o endereço manualmente.' };
  }

  return {
    ok: false,
    error: 'Não foi possível consultar o CEP agora. Você pode preencher o endereço manualmente.',
  };
}

/**
 * Consulta dados públicos da Receita Federal pelo CNPJ (empresas privadas e órgãos públicos)
 * usando BrasilAPI com fallback automático para MinhaReceita.
 */
export async function lookupCnpj(
  rawCnpj: string,
  options?: { bypassCache?: boolean; fetchImpl?: typeof fetch }
): Promise<LookupOutcome<CnpjLookupResult>> {
  const digits = onlyDigits(rawCnpj);
  if (digits.length !== 14) {
    return { ok: false, error: 'Informe um CNPJ completo com 14 dígitos.' };
  }

  if (!isValidCnpj(digits)) {
    return { ok: false, error: 'CNPJ inválido — confira os dígitos digitados.' };
  }

  if (!options?.bypassCache && cnpjSessionCache.has(digits)) {
    return { ok: true, data: cnpjSessionCache.get(digits)!, fromCache: true };
  }

  const fetchImpl = options?.fetchImpl || fetch;

  // 1) Tenta BrasilAPI
  const brasilRes = await fetchJsonWithTimeout(
    `https://brasilapi.com.br/api/cnpj/v1/${digits}`,
    9000,
    fetchImpl
  );
  if (brasilRes.ok && brasilRes.data) {
    const parsed = parseCnpjApiResponse(brasilRes.data, digits, 'brasilapi');
    if (parsed) {
      cnpjSessionCache.set(digits, parsed);
      return { ok: true, data: parsed };
    }
  }

  // 2) Fallback: MinhaReceita (mesmo formato da Receita Federal aberta)
  const minhaRes = await fetchJsonWithTimeout(
    `https://minhareceita.org/${digits}`,
    9000,
    fetchImpl
  );
  if (minhaRes.ok && minhaRes.data) {
    const parsed = parseCnpjApiResponse(minhaRes.data, digits, 'minhareceita');
    if (parsed) {
      cnpjSessionCache.set(digits, parsed);
      return { ok: true, data: parsed };
    }
  }

  if (brasilRes.status === 404 || minhaRes.status === 404) {
    return {
      ok: false,
      error: 'CNPJ não encontrado na Receita Federal. Confira os números ou preencha manualmente.',
    };
  }

  return {
    ok: false,
    error: 'Serviço da Receita temporariamente indisponível. Preencha os dados manualmente.',
  };
}
