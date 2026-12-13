import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const VALID_UFS = new Set([
  'AC',
  'AL',
  'AM',
  'AP',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MG',
  'MS',
  'MT',
  'PA',
  'PB',
  'PE',
  'PI',
  'PR',
  'RJ',
  'RN',
  'RO',
  'RR',
  'RS',
  'SC',
  'SE',
  'SP',
  'TO',
]);

function formatIsoYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseJsonSafely(rawText: string): unknown {
  try {
    return JSON.parse(rawText);
  } catch {
    // Alguns órgãos inserem caracteres de controle ASCII (0x00-0x1F) dentro de strings no PNCP
    const sanitized = rawText.replace(/[\u0000-\u001F]+/g, ' ');
    return JSON.parse(sanitized);
  }
}

async function fetchUpstreamJson(
  url: string,
  timeoutMs: number
): Promise<{ status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'TemDeTudoERP/1.0 (+https://pncp.gov.br)',
      },
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      return { status: res.status, data: null };
    }
    return { status: res.status, data: text ? parseJsonSafely(text) : null };
  } finally {
    clearTimeout(timer);
  }
}

function mapModalityToDadosAbertosCode(modalityRaw: string): number {
  switch (modalityRaw) {
    case 'dispensa_eletronica':
      return 6;
    case 'inexigibilidade':
      return 7;
    case 'pregao_eletronico':
    default:
      return 5;
  }
}

function validatePncpParams(params: {
  cnpj?: string;
  ano?: string;
  sequencial?: string;
}): { cnpj: string; ano: number; sequencial: number } | null {
  const cnpj = String(params.cnpj || '').replace(/\D/g, '');
  const ano = Number(params.ano);
  const sequencial = Number(params.sequencial);

  if (!/^\d{14}$/.test(cnpj)) return null;
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) return null;
  if (!Number.isInteger(sequencial) || sequencial < 1 || sequencial > 99999999) {
    return null;
  }
  return { cnpj, ano, sequencial };
}

async function startServer() {
  const app = express();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  /**
   * Busca rápida de editais do PNCP via API oficial de Dados Abertos (Compras.gov.br / Lei 14.133).
   * Como a API ordena do mais antigo para o mais novo, usa janela otimizada (35d por UF / 14d Brasil)
   * e busca automaticamente as páginas finais (mais recentes) quando houver múltiplas páginas.
   */
  app.get('/api/pncp/search', async (req, res) => {
    const rawUf = String(req.query.uf || 'BA').trim().toUpperCase();
    const uf = rawUf === 'ALL' ? '' : VALID_UFS.has(rawUf) ? rawUf : 'BA';
    const modality = String(req.query.modality || 'pregao_eletronico').trim();
    const codigoModalidade = mapModalityToDadosAbertosCode(modality);

    const now = new Date();
    const windowDays = uf ? 35 : 14;
    const startDate = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);
    const dataInicial = formatIsoYmd(startDate);
    const dataFinal = formatIsoYmd(now);

    const buildPageUrl = (page: number) => {
      const qs = new URLSearchParams({
        dataPublicacaoPncpInicial: dataInicial,
        dataPublicacaoPncpFinal: dataFinal,
        codigoModalidade: String(codigoModalidade),
        pagina: String(page),
        tamanhoPagina: '500',
      });
      if (uf) {
        qs.set('unidadeOrgaoUfSigla', uf);
      }
      return `https://dadosabertos.compras.gov.br/modulo-contratacoes/1_consultarContratacoes_PNCP_14133?${qs.toString()}`;
    };

    try {
      const firstPage = await fetchUpstreamJson(buildPageUrl(1), 18000);
      if (firstPage.status !== 200 || !firstPage.data) {
        res.status(502).json({
          error: 'upstream_unavailable',
          message:
            'O servidor público de Dados Abertos do PNCP não respondeu agora. Tente novamente em instantes.',
        });
        return;
      }

      const firstPayload = firstPage.data as Record<string, unknown>;
      const firstItems = Array.isArray(firstPayload.resultado)
        ? firstPayload.resultado
        : [];
      const totalPaginas = Math.max(1, Number(firstPayload.totalPaginas) || 1);

      let combinedItems: unknown[] = firstItems;

      // Em UFs volumosas (ex.: SP) ou Brasil inteiro, os editais abertos ficam nas últimas páginas (mais recentes)
      if (totalPaginas > 1) {
        const recentPages: number[] = [totalPaginas];
        if (totalPaginas - 1 > 1) {
          recentPages.push(totalPaginas - 1);
        }
        const extraResponses = await Promise.all(
          recentPages.map((p) =>
            fetchUpstreamJson(buildPageUrl(p), 16000).catch(() => ({
              status: 0,
              data: null as unknown,
            }))
          )
        );

        const fresherItems: unknown[] = [];
        for (const extra of extraResponses) {
          if (extra.status === 200 && extra.data && typeof extra.data === 'object') {
            const extraList = (extra.data as Record<string, unknown>).resultado;
            if (Array.isArray(extraList)) {
              fresherItems.push(...extraList);
            }
          }
        }
        // Se totalPaginas === 2, inclui a página 1 junto da página 2; se >2, prioriza as 2 páginas mais recentes
        if (fresherItems.length > 0) {
          combinedItems =
            totalPaginas === 2
              ? [...fresherItems, ...firstItems]
              : fresherItems;
        }
      }

      res.json({
        source: 'dadosabertos_compras_gov',
        totalRegistros:
          Number(firstPayload.totalRegistros) || combinedItems.length,
        totalPaginas,
        data: combinedItems,
      });
    } catch {
      res.status(504).json({
        error: 'upstream_timeout',
        message:
          'A consulta aos servidores do governo excedeu o tempo limite. Tente novamente em alguns segundos.',
      });
    }
  });

  /**
   * Consulta rápida dos itens de um edital no PNCP (~1s).
   */
  app.get('/api/pncp/items/:cnpj/:ano/:sequencial', async (req, res) => {
    const valid = validatePncpParams(req.params);
    if (!valid) {
      res.status(400).json({ error: 'invalid_pncp_identifier' });
      return;
    }

    const urls = [
      `https://pncp.gov.br/api/pncp/v1/orgaos/${valid.cnpj}/compras/${valid.ano}/${valid.sequencial}/itens?pagina=1&tamanhoPagina=100`,
      `https://pncp.gov.br/api/consulta/v1/orgaos/${valid.cnpj}/compras/${valid.ano}/${valid.sequencial}/itens?pagina=1&tamanhoPagina=100`,
    ];

    for (const url of urls) {
      try {
        const upstream = await fetchUpstreamJson(url, 15000);
        if (upstream.status === 200 && upstream.data) {
          const list = Array.isArray(upstream.data)
            ? upstream.data
            : Array.isArray((upstream.data as Record<string, unknown>).data)
              ? ((upstream.data as Record<string, unknown>).data as unknown[])
              : [];
          res.json({ items: list });
          return;
        }
      } catch {
        // tenta próxima rota
      }
    }

    res.json({ items: [] });
  });

  /**
   * Consulta do cabeçalho completo de um edital por CNPJ/ANO/SEQUENCIAL.
   */
  app.get('/api/pncp/header/:cnpj/:ano/:sequencial', async (req, res) => {
    const valid = validatePncpParams(req.params);
    if (!valid) {
      res.status(400).json({ error: 'invalid_pncp_identifier' });
      return;
    }

    const url = `https://pncp.gov.br/api/consulta/v1/orgaos/${valid.cnpj}/compras/${valid.ano}/${valid.sequencial}`;
    try {
      const upstream = await fetchUpstreamJson(url, 25000);
      if (upstream.status === 404) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      if (upstream.status === 200 && upstream.data) {
        res.json(upstream.data);
        return;
      }
      res.status(502).json({ error: 'upstream_error' });
    } catch {
      res.status(504).json({ error: 'upstream_timeout' });
    }
  });

  const httpServer = http.createServer(app);

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
