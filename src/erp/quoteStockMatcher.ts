import type { OrderItem, Product } from './erpLogic';
import {
  normalizeCompactCode,
  normalizeSearchText,
  smartSearchProducts,
  tokenizeSearchQuery,
} from './smartSearch';

export interface QuoteVehicleContext {
  vehicleModel?: string;
  vehicleYear?: string;
  vehicleEngine?: string;
  vehicleInfo?: string;
  licensePlate?: string;
  chassis?: string;
}

export interface StockMatchCandidate {
  product: Product;
  score: number;
  partCoverage: number;
  vehicleCompatible: boolean;
  vehicleBoosted: boolean;
  reason: string;
}

export type StockAutoMatchConfidence = 'high' | 'medium' | 'none';

export interface StockMatchEvaluation {
  confidence: StockAutoMatchConfidence;
  bestMatch: StockMatchCandidate | null;
  suggestions: StockMatchCandidate[];
}

const GENERIC_NON_CATALOG_SKU_PREFIXES = ['pcav', 'svrav', 'sol', 'avulso', 'item'];

const VEHICLE_NOISE_TOKENS = new Set([
  'veiculo',
  'carro',
  'caminhao',
  'maquina',
  'motor',
  'ano',
  'modelo',
  'placa',
  'chassi',
  'diesel',
  'flex',
  'gasolina',
  'turbo',
  'cabine',
  'simples',
  'dupla',
  'todos',
  'universal',
  'geral',
  'linha',
  'pesada',
  'leve',
  'nao',
  'informado',
]);

/**
 * Extrai intervalos de anos (4 dígitos entre 1950 e 2099) presentes em um texto.
 * Exemplos: "2014/2018" -> [{min:2014, max:2018}], "2017" -> [{min:2017, max:2017}], "2015 a 2020" -> [{min:2015, max:2020}].
 */
export function extractYearRanges(raw: string): Array<{ min: number; max: number }> {
  const text = String(raw || '');
  const ranges: Array<{ min: number; max: number }> = [];
  const consumedIndices = new Set<number>();

  // Intervalos explícitos: 2014/2018, 2014-2018, 2014 a 2018, 2014/18
  const rangeRegex = /\b(19[5-9]\d|20\d{2})\s*(?:\/|-|a|ate|até)\s*(19[5-9]\d|20\d{2}|\d{2})\b/gi;
  let match: RegExpExecArray | null;
  while ((match = rangeRegex.exec(text)) !== null) {
    const startYear = Number(match[1]);
    let endYear = Number(match[2]);
    if (match[2].length === 2) {
      const century = Math.floor(startYear / 100) * 100;
      endYear = century + endYear;
      if (endYear < startYear) endYear += 100;
    }
    const min = Math.min(startYear, endYear);
    const max = Math.max(startYear, endYear);
    ranges.push({ min, max });
    for (let i = match.index; i < match.index + match[0].length; i++) {
      consumedIndices.add(i);
    }
  }

  // Anos isolados de 4 dígitos
  const singleRegex = /\b(19[5-9]\d|20\d{2})\b/g;
  while ((match = singleRegex.exec(text)) !== null) {
    if (consumedIndices.has(match.index)) continue;
    const yr = Number(match[1]);
    ranges.push({ min: yr, max: yr });
  }

  return ranges;
}

export function doYearRangesOverlap(
  a: Array<{ min: number; max: number }>,
  b: Array<{ min: number; max: number }>
): boolean {
  if (a.length === 0 || b.length === 0) return true;
  for (const ra of a) {
    for (const rb of b) {
      if (ra.min <= rb.max && rb.min <= ra.max) {
        return true;
      }
    }
  }
  return false;
}

function isRealPartCode(rawSku: string | undefined): boolean {
  const compact = normalizeCompactCode(rawSku || '');
  if (compact.length < 4) return false;
  if (GENERIC_NON_CATALOG_SKU_PREFIXES.some((p) => compact.startsWith(p))) {
    return false;
  }
  // Evita confundir palavras comuns curtas sem dígitos com código técnico
  const hasDigit = /\d/.test(compact);
  return hasDigit || compact.length >= 6;
}

function extractMeaningfulVehicleTokens(raw: string): string[] {
  return tokenizeSearchQuery(raw).filter(
    (tok) =>
      tok.length >= 2 &&
      !VEHICLE_NOISE_TOKENS.has(tok) &&
      !/^(19[5-9]\d|20\d{2})$/.test(tok)
  );
}

function isGenericVehicleLabel(raw: string): boolean {
  const norm = normalizeSearchText(raw);
  if (!norm) return true;
  return (
    norm === 'universal' ||
    norm === 'todos' ||
    norm === 'geral' ||
    norm === 'multiplos' ||
    norm === 'varios' ||
    norm === 'nao informado' ||
    norm === 'linha pesada' ||
    norm === 'linha leve'
  );
}

/**
 * Avalia automaticamente qual peça do estoque corresponde a uma linha solicitada
 * na Landing Page, cruzando nome/descrição/código da peça + dados do veículo do pedido.
 *
 * Política de segurança contra falso positivo:
 * - `confidence: 'high'` (pré-seleciona como "Auto — conferir"):
 *   1) Match exato por SKU ou código OEM real (não `PC-AV-*` / `SOL-*`), OU
 *   2) Alta cobertura dos termos da peça (>= 65%), compatibilidade de modelo/ano
 *      (sem conflito de ano ou modelo distinto) e margem clara de liderança sobre
 *      o segundo colocado.
 * - `confidence: 'medium'`: exibe sugestões clicáveis sem selecionar sozinho.
 * - `confidence: 'none'`: deixa vazio (gera `PC-AV-XX` no PDF normalmente).
 */
export function matchQuoteItemToCatalogStock(
  item: Pick<OrderItem, 'name' | 'description' | 'sku' | 'brand' | 'itemType'>,
  vehicle: QuoteVehicleContext | null | undefined,
  catalogProducts: Product[]
): StockMatchEvaluation {
  if (
    item.itemType === 'service' ||
    !Array.isArray(catalogProducts) ||
    catalogProducts.length === 0
  ) {
    return { confidence: 'none', bestMatch: null, suggestions: [] };
  }

  const itemName = String(item.name || '').trim();
  const itemDesc = String(item.description || '').trim();
  const itemSku = String(item.sku || '').trim();
  const itemBrand = String(item.brand || '').trim();

  // 1) Verificação de match exato por SKU ou OEM real
  if (isRealPartCode(itemSku)) {
    const compactItemSku = normalizeCompactCode(itemSku);
    const exactCodeMatches = catalogProducts.filter((prod) => {
      const prodSku = normalizeCompactCode(prod.sku || '');
      const prodOem = normalizeCompactCode(prod.oem || '');
      return (
        (prodSku.length >= 4 && prodSku === compactItemSku) ||
        (prodOem.length >= 4 && prodOem === compactItemSku)
      );
    });

    if (exactCodeMatches.length === 1) {
      const candidate: StockMatchCandidate = {
        product: exactCodeMatches[0],
        score: 1000,
        partCoverage: 1,
        vehicleCompatible: true,
        vehicleBoosted: true,
        reason: 'Código SKU/OEM exato no estoque',
      };
      return {
        confidence: 'high',
        bestMatch: candidate,
        suggestions: [candidate],
      };
    }
  }

  const rawPartText = [itemName, itemDesc, itemBrand].filter(Boolean).join(' ').trim();
  const partTokens = tokenizeSearchQuery(rawPartText);
  if (partTokens.length === 0) {
    return { confidence: 'none', bestMatch: null, suggestions: [] };
  }

  const orderVehicleText = [
    vehicle?.vehicleModel,
    vehicle?.vehicleEngine,
    vehicle?.vehicleYear,
    vehicle?.vehicleInfo,
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  const orderVehicleModelTokens = extractMeaningfulVehicleTokens(
    [vehicle?.vehicleModel, vehicle?.vehicleEngine, vehicle?.vehicleInfo]
      .filter(Boolean)
      .join(' ')
  );
  const orderYears = extractYearRanges(orderVehicleText);

  // Busca ampla combinada via smartSearchProducts (peça + veículo) e somente peça
  const combinedQuery = [itemName, itemDesc, vehicle?.vehicleModel, vehicle?.vehicleYear]
    .filter(Boolean)
    .join(' ')
    .trim();

  const candidateMap = new Map<string, Product>();
  for (const res of smartSearchProducts(catalogProducts, rawPartText).slice(0, 18)) {
    candidateMap.set(res.product.id, res.product);
  }
  if (combinedQuery && combinedQuery !== rawPartText) {
    for (const res of smartSearchProducts(catalogProducts, combinedQuery).slice(0, 18)) {
      candidateMap.set(res.product.id, res.product);
    }
  }

  if (candidateMap.size === 0) {
    return { confidence: 'none', bestMatch: null, suggestions: [] };
  }

  const scored: StockMatchCandidate[] = [];

  for (const prod of candidateMap.values()) {
    const prodPartText = [
      prod.name,
      prod.sku,
      prod.oem,
      prod.brand,
      prod.category,
      prod.system,
      prod.application,
    ]
      .filter(Boolean)
      .join(' ');

    const prodPartNormalized = normalizeSearchText(prodPartText);
    const prodPartTokens = new Set(tokenizeSearchQuery(prodPartText));
    const prodNameNormalized = normalizeSearchText(prod.name);

    // Cobertura dos termos da peça solicitada (usando busca inteligente por termo)
    let matchedPartTokens = 0;
    for (const tok of partTokens) {
      if (
        prodPartTokens.has(tok) ||
        prodPartNormalized.includes(tok) ||
        smartSearchProducts([prod], tok).length > 0
      ) {
        matchedPartTokens += 1;
      }
    }
    const partCoverage = matchedPartTokens / partTokens.length;
    if (partCoverage < 0.35) continue;

    // Pontuação base da peça
    let score = partCoverage * 110;
    const itemNameNorm = normalizeSearchText(itemName);
    if (itemNameNorm && prodNameNormalized === itemNameNorm) {
      score += 70;
    } else if (
      itemNameNorm.length >= 5 &&
      (prodNameNormalized.includes(itemNameNorm) ||
        itemNameNorm.includes(prodNameNormalized))
    ) {
      score += 35;
    }

    // Avaliar compatibilidade do veículo (modelo + ano)
    const prodVehicleRaw = [prod.vehicleModel, prod.vehicleYear, prod.name]
      .filter(Boolean)
      .join(' ');
    const prodModelTokens = extractMeaningfulVehicleTokens(
      [prod.vehicleModel, prod.name].filter(Boolean).join(' ')
    );
    const prodExplicitModelTokens = isGenericVehicleLabel(prod.vehicleModel)
      ? []
      : extractMeaningfulVehicleTokens(prod.vehicleModel);
    const prodYears = extractYearRanges(
      [prod.vehicleYear, prod.vehicleModel, prod.name].filter(Boolean).join(' ')
    );

    let vehicleCompatible = true;
    let vehicleBoosted = false;
    const reasons: string[] = [];

    if (partCoverage >= 0.85) {
      reasons.push('Peça correspondente');
    } else if (partCoverage >= 0.5) {
      reasons.push('Nome parecido');
    }

    // Checagem de ano
    if (orderYears.length > 0 && prodYears.length > 0) {
      if (doYearRangesOverlap(orderYears, prodYears)) {
        score += 35;
        vehicleBoosted = true;
        reasons.push('ano compatível');
      } else {
        vehicleCompatible = false;
        score -= 75;
      }
    }

    // Checagem de modelo do veículo
    if (orderVehicleModelTokens.length > 0 && prodExplicitModelTokens.length > 0) {
      const prodModelSet = new Set(prodModelTokens);
      const overlappingModelTokens = orderVehicleModelTokens.filter(
        (tok) =>
          prodModelSet.has(tok) ||
          normalizeSearchText(prodVehicleRaw).includes(tok)
      );

      if (overlappingModelTokens.length > 0) {
        const modelCoverage =
          overlappingModelTokens.length /
          Math.min(orderVehicleModelTokens.length, prodExplicitModelTokens.length);
        score += 30 + Math.round(modelCoverage * 35);
        vehicleBoosted = true;
        reasons.push('veículo compatível');
      } else {
        // Produto é específico de OUTRO veículo (não é universal)
        vehicleCompatible = false;
        score -= 70;
      }
    } else if (
      orderVehicleModelTokens.length > 0 &&
      isGenericVehicleLabel(prod.vehicleModel)
    ) {
      // Peça universal não conflita, mas recebe bônus menor que peça específica do veículo
      const overlappingInName = orderVehicleModelTokens.filter((tok) =>
        prodNameNormalized.includes(tok)
      );
      if (overlappingInName.length > 0) {
        score += 35;
        vehicleBoosted = true;
        reasons.push('veículo compatível');
      }
    }

    // Pequeno desempate positivo se houver saldo disponível em estoque
    if (!prod.madeToOrder && prod.stock > 0) {
      score += 5;
    }

    if (score >= 40) {
      scored.push({
        product: prod,
        score: Math.round(score),
        partCoverage,
        vehicleCompatible,
        vehicleBoosted,
        reason:
          reasons.length > 0
            ? reasons.join(' + ')
            : 'Correspondência no catálogo',
      });
    }
  }

  if (scored.length === 0) {
    return { confidence: 'none', bestMatch: null, suggestions: [] };
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  const second = scored[1];
  const leadMargin = second ? top.score - second.score : 999;

  // Regra rigorosa de Alta Confiança para pré-seleção automática ("Auto — conferir")
  const hasOrderVehicleContext =
    orderVehicleModelTokens.length > 0 || orderYears.length > 0;
  const isStrongHighConfidence =
    top.vehicleCompatible &&
    top.partCoverage >= 0.65 &&
    ((top.vehicleBoosted && top.score >= 130 && leadMargin >= 18) ||
      (!hasOrderVehicleContext && top.partCoverage >= 0.85 && top.score >= 140 && leadMargin >= 25) ||
      (isGenericVehicleLabel(top.product.vehicleModel) &&
        top.partCoverage >= 0.9 &&
        top.score >= 150 &&
        leadMargin >= 30));

  if (isStrongHighConfidence) {
    return {
      confidence: 'high',
      bestMatch: top,
      suggestions: scored.slice(0, 5),
    };
  }

  const compatibleSuggestions = scored
    .filter((c) => c.vehicleCompatible || c.score >= 60)
    .slice(0, 5);

  if (compatibleSuggestions.length > 0) {
    return {
      confidence: 'medium',
      bestMatch: null,
      suggestions: compatibleSuggestions,
    };
  }

  return {
    confidence: 'none',
    bestMatch: null,
    suggestions: [],
  };
}
