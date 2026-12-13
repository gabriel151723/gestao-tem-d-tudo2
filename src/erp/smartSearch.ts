import type { Product } from './erpLogic';
import type { ServiceItem } from './serviceCatalog';

export type UnifiedSearchScope = 'all' | 'part' | 'service';

export interface SmartSearchMatchMeta {
  score: number;
  matchedFields: string[];
}

export interface SmartProductSearchResult extends SmartSearchMatchMeta {
  type: 'part';
  product: Product;
}

export interface SmartServiceSearchResult extends SmartSearchMatchMeta {
  type: 'service';
  service: ServiceItem;
}

export type UnifiedSmartSearchResult =
  | SmartProductSearchResult
  | SmartServiceSearchResult;

export interface HighlightSegment {
  text: string;
  highlight: boolean;
}

const PORTUGUESE_STOPWORDS = new Set([
  'a',
  'as',
  'o',
  'os',
  'de',
  'da',
  'do',
  'das',
  'dos',
  'e',
  'em',
  'na',
  'no',
  'nas',
  'nos',
  'para',
  'pra',
  'com',
  'por',
  'um',
  'uma',
]);

/**
 * Sinônimos e abreviações reais de balcão de autopeças e oficina mecânica.
 * Cada termo em um grupo expande para os demais equivalentes diretos.
 */
const AUTOMOTIVE_SYNONYM_GROUPS: string[][] = [
  ['jg', 'jogo'],
  ['kit', 'conjunto'],
  ['srv', 'servico', 'servicos'],
  ['acd', 'arcondicionado', 'condicionado'],
  ['oleo', 'lubrificante'],
  ['higienizacao', 'higenizacao', 'higienizador', 'higenizador', 'limpeza'],
  ['radiador', 'arrefecimento'],
  ['palheta', 'limpador', 'parabrisa'],
  ['freio', 'freios'],
  ['filtro', 'filtros'],
  ['mangueira', 'mangueiras'],
  ['amortecedor', 'amortecedores'],
  ['eletrico', 'eletrica'],
  ['dianteiro', 'dianteira', 'diant'],
  ['traseiro', 'traseira', 'tras'],
  ['direcao', 'alinhamento', 'geometria'],
];

const SYNONYM_LOOKUP: Map<string, string[]> = (() => {
  const map = new Map<string, string[]>();
  for (const group of AUTOMOTIVE_SYNONYM_GROUPS) {
    for (const term of group) {
      const existing = map.get(term) || [];
      const merged = Array.from(
        new Set([...existing, ...group.filter((g) => g !== term)])
      );
      map.set(term, merged);
    }
  }
  return map;
})();

/**
 * Remove acentos, converte para minúsculas e normaliza pontuação em espaços.
 */
export function normalizeSearchText(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Normaliza códigos alfanuméricos removendo hífens, pontos, barras e espaços
 * (ideal para SKU, OEM, placa e chassi).
 */
export function normalizeCompactCode(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Quebra uma consulta em termos úteis de busca, ignorando preposições comuns
 * quando há palavras significativas na pesquisa.
 */
export function tokenizeSearchQuery(query: string): string[] {
  const normalized = normalizeSearchText(query);
  if (!normalized) return [];
  const rawTokens = normalized.split(/\s+/).filter(Boolean);
  const meaningful = rawTokens.filter((t) => !PORTUGUESE_STOPWORDS.has(t));
  const selected = meaningful.length > 0 ? meaningful : rawTokens;
  return Array.from(new Set(selected));
}

/**
 * Distância de Levenshtein com saída antecipada quando excede `maxDist`.
 */
export function boundedLevenshtein(
  a: string,
  b: string,
  maxDist: number
): number {
  if (a === b) return 0;
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
  if (lenA === 0) return lenB;
  if (lenB === 0) return lenA;

  let prev = new Array<number>(lenB + 1);
  let curr = new Array<number>(lenB + 1);

  for (let j = 0; j <= lenB; j++) prev[j] = j;

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const chA = a.charCodeAt(i - 1);
    for (let j = 1; j <= lenB; j++) {
      const cost = chA === b.charCodeAt(j - 1) ? 0 : 1;
      const val = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      );
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[lenB];
}

interface SearchableField {
  label: string;
  value: string;
  weight: number;
  isCode?: boolean;
}

function getAllowedTypoDistance(token: string): number {
  if (token.length >= 7) return 2;
  if (token.length >= 4) return 1;
  return 0;
}

function scoreSingleTokenInField(
  token: string,
  field: SearchableField
): number {
  if (!field.value) return 0;

  // 1. Correspondência de código compacto (SKU, OEM, Placa, Chassi)
  if (field.isCode) {
    const compactField = normalizeCompactCode(field.value);
    const compactToken = normalizeCompactCode(token);
    if (compactField && compactToken) {
      if (compactField === compactToken) return 120 * field.weight;
      if (compactField.startsWith(compactToken)) return 96 * field.weight;
      if (compactToken.length >= 2 && compactField.includes(compactToken)) {
        return 82 * field.weight;
      }
    }
  }

  const normalizedField = normalizeSearchText(field.value);
  if (!normalizedField) return 0;

  const words = normalizedField.split(/\s+/).filter(Boolean);
  let best = 0;

  // 2. Correspondência direta por palavra (exata, prefixo ou substring)
  for (const word of words) {
    if (word === token) {
      return 100 * field.weight;
    }
    if (word.startsWith(token)) {
      best = Math.max(best, 84 * field.weight);
    } else if (token.length >= 3 && word.includes(token)) {
      best = Math.max(best, 68 * field.weight);
    }
  }

  // Substring contínua na frase normalizada (cobre termos compostos sem espaço)
  if (best === 0 && token.length >= 3 && normalizedField.includes(token)) {
    best = 62 * field.weight;
  }

  // 3. Sinônimos diretos de oficina / autopeças
  if (best < 55 * field.weight) {
    const synonyms = SYNONYM_LOOKUP.get(token);
    if (synonyms && synonyms.length > 0) {
      for (const syn of synonyms) {
        if (
          words.some((w) => w === syn || w.startsWith(syn)) ||
          normalizedField.includes(syn)
        ) {
          best = Math.max(best, 56 * field.weight);
          break;
        }
      }
    }
  }

  // 4. Tolerância a erros leves de digitação (Levenshtein limitado)
  if (best === 0 && !field.isCode) {
    const maxDist = getAllowedTypoDistance(token);
    if (maxDist > 0) {
      for (const word of words) {
        if (word.length < 3) continue;
        // Para distância 2, exige primeira letra igual para evitar falsos positivos
        const dist = boundedLevenshtein(token, word, maxDist);
        if (dist <= maxDist) {
          if (dist === 1) {
            best = Math.max(best, 50 * field.weight);
          } else if (dist === 2 && word[0] === token[0]) {
            best = Math.max(best, 36 * field.weight);
          }
        } else if (
          word.length > token.length &&
          token.length >= 5 &&
          word[0] === token[0] &&
          boundedLevenshtein(token, word.slice(0, token.length), 1) <= 1
        ) {
          best = Math.max(best, 44 * field.weight);
        }
      }
    }
  }

  return best;
}

function evaluateFieldsAgainstQuery(
  fields: SearchableField[],
  query: string
): SmartSearchMatchMeta | null {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) {
    return { score: 0, matchedFields: [] };
  }

  const fullNormalized = normalizeSearchText(query);
  const fullCompact = normalizeCompactCode(query);

  let totalScore = 0;
  const matchedFieldLabels = new Set<string>();

  // Todos os termos significativos devem casar em pelo menos um campo do item
  // (busca cruzada entre Nome, Marca, Aplicação, Código, OEM, Modelo, etc.)
  for (const token of tokens) {
    let bestTokenScore = 0;
    let bestFieldLabel = '';

    for (const field of fields) {
      const s = scoreSingleTokenInField(token, field);
      if (s > bestTokenScore) {
        bestTokenScore = s;
        bestFieldLabel = field.label;
      }
    }

    if (bestTokenScore <= 0) {
      return null;
    }

    totalScore += bestTokenScore;
    if (bestFieldLabel) {
      matchedFieldLabels.add(bestFieldLabel);
    }
  }

  // Bônus se a consulta inteira aparecer exata em um campo principal ou código
  if (fullNormalized.length >= 2) {
    for (const field of fields) {
      const normField = normalizeSearchText(field.value);
      if (normField && normField.includes(fullNormalized)) {
        totalScore += 35 * field.weight;
        matchedFieldLabels.add(field.label);
        break;
      }
      if (field.isCode && fullCompact.length >= 2) {
        const compField = normalizeCompactCode(field.value);
        if (compField && compField.includes(fullCompact)) {
          totalScore += 45 * field.weight;
          matchedFieldLabels.add(field.label);
          break;
        }
      }
    }
  }

  return {
    score: Math.round(totalScore),
    matchedFields: Array.from(matchedFieldLabels),
  };
}

function buildProductSearchFields(product: Product): SearchableField[] {
  return [
    { label: 'Código/SKU', value: product.sku || '', weight: 1.5, isCode: true },
    { label: 'Código OEM', value: product.oem || '', weight: 1.4, isCode: true },
    { label: 'Nome', value: product.name || '', weight: 1.45 },
    { label: 'Marca', value: product.brand || '', weight: 1.3 },
    { label: 'Modelo', value: product.vehicleModel || '', weight: 1.2 },
    { label: 'Aplicação', value: product.application || '', weight: 1.15 },
    { label: 'Sistema', value: product.system || '', weight: 1.0 },
    { label: 'Categoria', value: product.category || '', weight: 0.95 },
    { label: 'Ano', value: product.vehicleYear || '', weight: 0.95 },
    { label: 'Placa', value: product.licensePlate || '', weight: 1.35, isCode: true },
    { label: 'Chassi', value: product.chassis || '', weight: 1.3, isCode: true },
  ];
}

function buildServiceSearchFields(service: ServiceItem): SearchableField[] {
  return [
    { label: 'Código', value: service.code || '', weight: 1.5, isCode: true },
    { label: 'Nome', value: service.name || '', weight: 1.45 },
    { label: 'Categoria', value: service.category || '', weight: 1.15 },
    { label: 'Descrição', value: service.description || '', weight: 1.05 },
    { label: 'Duração', value: service.estimatedDuration || '', weight: 0.85 },
  ];
}

/**
 * Busca inteligente exclusivamente em Peças (/products), retornando resultados
 * ordenados por relevância com a lista de campos correspondentes.
 */
export function smartSearchProducts(
  products: Product[],
  query: string
): SmartProductSearchResult[] {
  const trimmed = String(query || '').trim();
  if (!trimmed) {
    return products.map((product) => ({
      type: 'part',
      product,
      score: 0,
      matchedFields: [] as string[],
    }));
  }

  const results: SmartProductSearchResult[] = [];
  for (const product of products) {
    const match = evaluateFieldsAgainstQuery(
      buildProductSearchFields(product),
      trimmed
    );
    if (match) {
      results.push({
        type: 'part',
        product,
        score: match.score,
        matchedFields: match.matchedFields,
      });
    }
  }

  results.sort(
    (a, b) =>
      b.score - a.score ||
      a.product.name.localeCompare(b.product.name, 'pt-BR')
  );
  return results;
}

/**
 * Busca inteligente exclusivamente em Serviços (/services), retornando resultados
 * ordenados por relevância com a lista de campos correspondentes.
 */
export function smartSearchServices(
  services: ServiceItem[],
  query: string
): SmartServiceSearchResult[] {
  const trimmed = String(query || '').trim();
  if (!trimmed) {
    return services.map((service) => ({
      type: 'service',
      service,
      score: 0,
      matchedFields: [] as string[],
    }));
  }

  const results: SmartServiceSearchResult[] = [];
  for (const service of services) {
    const match = evaluateFieldsAgainstQuery(
      buildServiceSearchFields(service),
      trimmed
    );
    if (match) {
      results.push({
        type: 'service',
        service,
        score: match.score,
        matchedFields: match.matchedFields,
      });
    }
  }

  results.sort(
    (a, b) =>
      b.score - a.score ||
      a.service.name.localeCompare(b.service.name, 'pt-BR')
  );
  return results;
}

/**
 * Busca inteligente unificada de Peças + Serviços com filtro de escopo opcional
 * (`all` | `part` | `service`), ordenada por relevância.
 */
export function smartSearchCatalogUnified(
  products: Product[],
  services: ServiceItem[],
  query: string,
  scope: UnifiedSearchScope = 'all',
  options?: { activeServicesOnly?: boolean }
): UnifiedSmartSearchResult[] {
  const activeOnly = options?.activeServicesOnly ?? true;
  const eligibleServices = activeOnly
    ? services.filter((s) => s.active)
    : services;

  const partResults =
    scope === 'service' ? [] : smartSearchProducts(products, query);
  const serviceResults =
    scope === 'part' ? [] : smartSearchServices(eligibleServices, query);

  const combined: UnifiedSmartSearchResult[] = [
    ...partResults,
    ...serviceResults,
  ];

  const trimmed = String(query || '').trim();
  if (trimmed) {
    combined.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const nameA = a.type === 'part' ? a.product.name : a.service.name;
      const nameB = b.type === 'part' ? b.product.name : b.service.name;
      return nameA.localeCompare(nameB, 'pt-BR');
    });
  }

  return combined;
}

/**
 * Divide um texto em segmentos seguros (sem HTML bruto) para destacar
 * visualmente os termos encontrados pela busca, preservando acentos originais.
 */
export function getHighlightSegments(
  text: string,
  query: string
): HighlightSegment[] {
  const raw = String(text || '');
  if (!raw) return [];
  const tokens = tokenizeSearchQuery(query).filter((t) => t.length >= 2);
  if (tokens.length === 0) {
    return [{ text: raw, highlight: false }];
  }

  // Constrói mapeamento índice normalizado -> índice original no texto
  const chars = Array.from(raw);
  const normChars: string[] = [];
  const origIndexMap: number[] = [];

  for (let i = 0; i < chars.length; i++) {
    const folded = chars[i]
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    for (let k = 0; k < folded.length; k++) {
      normChars.push(folded[k]);
      origIndexMap.push(i);
    }
  }

  const normStr = normChars.join('');
  const marked = new Array<boolean>(chars.length).fill(false);

  for (const token of tokens) {
    let startPos = 0;
    while (startPos < normStr.length) {
      const idx = normStr.indexOf(token, startPos);
      if (idx === -1) break;
      const endNormIdx = idx + token.length - 1;
      const origStart = origIndexMap[idx];
      const origEnd = origIndexMap[endNormIdx];
      for (let p = origStart; p <= origEnd; p++) {
        marked[p] = true;
      }
      startPos = idx + token.length;
    }
  }

  const segments: HighlightSegment[] = [];
  let buf = '';
  let currHighlight = marked[0] || false;

  for (let i = 0; i < chars.length; i++) {
    if (marked[i] !== currHighlight) {
      if (buf) segments.push({ text: buf, highlight: currHighlight });
      buf = chars[i];
      currHighlight = marked[i];
    } else {
      buf += chars[i];
    }
  }
  if (buf) {
    segments.push({ text: buf, highlight: currHighlight });
  }

  return segments;
}
