import { describe, it, before, after, beforeEach } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

const PROJECT_ID = 'gestao-tem-de-tudo-rules-test';
const BOOTSTRAPPED_ADMIN_EMAIL = 'gabriel.gold1709@gmail.com';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

let testEnv: RulesTestEnvironment;

function parseEmulatorHost(): { host: string; port: number } {
  const raw = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  const [host, portStr] = raw.split(':');
  return {
    host: host || '127.0.0.1',
    port: Number(portStr) || 8080,
  };
}

function makeValidProduct(id = 'MNG-AUD-001') {
  return {
    id,
    sku: id,
    name: 'Mangueira Hidráulica Alta Pressão SAE 100R2AT',
    oem: 'DIN-EN853-2SN',
    category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
    system: 'Mangueiras e Conexões',
    application: 'Aplicação linha pesada diesel e implementos hidráulicos.',
    stock: 15,
    demo: false,
  };
}

function makeValidPublicQuoteV2(canonicalId = 'COT-20261201-ABC123') {
  return {
    id: canonicalId,
    canonicalId,
    schemaVersion: 2,
    protocol: `#${canonicalId}`,
    origin: 'site_landing',
    status: 'pendente',
    canonicalStatus: 'novo_pedido',
    nome_cliente: 'Transportadora Alfa Ltda',
    whatsapp: '5511988887777',
    cidade: 'São Paulo / SP',
    dados_veiculo: 'Scania R450 2021',
    peca_solicitada: '2x Mangueira SAE 100R2AT 1/2',
    items: [
      {
        lineId: 'line_1',
        sku: 'MNG-AUD-001',
        name: 'Mangueira SAE 100R2AT 1/2',
        quantity: 2,
      },
    ],
    itemsCount: 2,
    timestamp_ms: Date.now(),
  };
}

before(async () => {
  const { host, port } = parseEmulatorHost();
  const rules = fs.readFileSync(RULES_PATH, 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host,
      port,
      rules,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'products', 'MNG-AUD-001'), makeValidProduct('MNG-AUD-001'));
    await setDoc(
      doc(db, 'product_internal_costs', 'MNG-AUD-001'),
      {
        productId: 'MNG-AUD-001',
        costPrice: 180.5,
        updatedAt: '2026-12-01T12:00:00.000Z',
        updatedByUid: 'admin-uid-1',
        updatedByEmail: BOOTSTRAPPED_ADMIN_EMAIL,
      }
    );
    await setDoc(
      doc(db, 'solicitacoes_orcamento', 'COT-20261201-SEED01'),
      makeValidPublicQuoteV2('COT-20261201-SEED01')
    );
    await setDoc(doc(db, 'orders', 'COT-20261201-SEED01'), {
      id: 'COT-20261201-SEED01',
      canonicalId: 'COT-20261201-SEED01',
      customerName: 'Transportadora Alfa Ltda',
      customerPhone: '5511988887777',
      itemsCount: 2,
      status: 'Pendente de Análise',
      canonicalStatus: 'novo_pedido',
      origin: 'site_landing',
    });
    await setDoc(doc(db, 'erp_metadata', 'product_counter'), {
      lastCode: 100,
      updatedAt: '2026-12-01T12:00:00.000Z',
    });
  });
});

describe('Firestore Security Rules — Real Firebase Emulator Audit (Missão 08/08)', () => {

  it('permite leitura pública de catálogo (/products com ou sem filtro) e healthcheck (/test/connection), mas bloqueia mutação anônima e custos internos (/product_internal_costs)', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();

    await assertSucceeds(getDoc(doc(anonDb, 'test', 'connection')));
    await assertFails(getDoc(doc(anonDb, 'test', 'other')));
    await assertFails(setDoc(doc(anonDb, 'test', 'connection'), { ok: true }));

    await assertSucceeds(getDoc(doc(anonDb, 'products', 'MNG-AUD-001')));
    await assertSucceeds(getDocs(collection(anonDb, 'products')));
    await assertSucceeds(
      getDocs(query(collection(anonDb, 'products'), where('stock', '>=', 0)))
    );

    await assertFails(
      setDoc(doc(anonDb, 'products', 'MNG-HACK-1'), makeValidProduct('MNG-HACK-1'))
    );
    await assertFails(deleteDoc(doc(anonDb, 'products', 'MNG-AUD-001')));

    // Split collection de custos internos é estritamente privada
    await assertFails(getDoc(doc(anonDb, 'product_internal_costs', 'MNG-AUD-001')));
    await assertFails(
      getDocs(
        query(collection(anonDb, 'product_internal_costs'), where('costPrice', '>=', 0))
      )
    );
  });

  it('permite leitura e incremento monotônico estrito em erp_metadata/quote_counter para a Landing Page, mantendo product_counter/security_settings/company_profile privados', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();

    // Criação inicial pública de quote_counter dentro do limite seguro (1..1000)
    await assertSucceeds(
      setDoc(doc(anonDb, 'erp_metadata', 'quote_counter'), {
        lastCode: 1,
        updatedAt: '2026-12-07T12:00:00.000Z',
        source: 'site_landing',
      })
    );
    await assertSucceeds(getDoc(doc(anonDb, 'erp_metadata', 'quote_counter')));

    // Incremento monotônico +1 e lote multi-veículo (+3) com metadados opcionais permitidos
    await assertSucceeds(
      updateDoc(doc(anonDb, 'erp_metadata', 'quote_counter'), {
        lastCode: 2,
        updatedAt: '2026-12-07T12:01:00.000Z',
        lastProtocol: '#COT-0002',
      })
    );
    await assertSucceeds(
      updateDoc(doc(anonDb, 'erp_metadata', 'quote_counter'), {
        lastCode: 5,
        updatedAt: '2026-12-07T12:02:00.000Z',
        updatedAtMs: Date.now(),
      })
    );

    // Regressão, repetição, salto abusivo (> +50) e exclusão bloqueados
    await assertFails(
      updateDoc(doc(anonDb, 'erp_metadata', 'quote_counter'), {
        lastCode: 4,
        updatedAt: '2026-12-07T12:03:00.000Z',
      })
    );
    await assertFails(
      updateDoc(doc(anonDb, 'erp_metadata', 'quote_counter'), {
        lastCode: 5,
        updatedAt: '2026-12-07T12:03:00.000Z',
      })
    );
    await assertFails(
      updateDoc(doc(anonDb, 'erp_metadata', 'quote_counter'), {
        lastCode: 500,
        updatedAt: '2026-12-07T12:03:00.000Z',
      })
    );
    await assertFails(deleteDoc(doc(anonDb, 'erp_metadata', 'quote_counter')));

    // Outros metadados do ERP continuam estritamente privados
    await assertFails(getDoc(doc(anonDb, 'erp_metadata', 'product_counter')));
    await assertFails(getDoc(doc(anonDb, 'erp_metadata', 'company_profile')));
    await assertFails(getDoc(doc(anonDb, 'erp_metadata', 'security_settings')));
    await assertFails(getDocs(collection(anonDb, 'erp_metadata')));
  });

  it('bloqueia qualquer leitura, listagem, atualização ou exclusão anônima de PII (solicitacoes_orcamento, orders, backups, stock_operations)', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();

    await assertFails(getDoc(doc(anonDb, 'solicitacoes_orcamento', 'COT-20261201-SEED01')));
    await assertFails(
      getDocs(
        query(
          collection(anonDb, 'solicitacoes_orcamento'),
          where('status', 'in', ['pendente', 'respondido', 'fechado', 'cancelado'])
        )
      )
    );
    await assertFails(getDoc(doc(anonDb, 'orders', 'COT-20261201-SEED01')));
    await assertFails(
      getDocs(query(collection(anonDb, 'orders'), where('itemsCount', '>=', 1)))
    );
    await assertFails(
      updateDoc(doc(anonDb, 'solicitacoes_orcamento', 'COT-20261201-SEED01'), {
        status: 'fechado',
      })
    );
    await assertFails(deleteDoc(doc(anonDb, 'orders', 'COT-20261201-SEED01')));
    await assertFails(getDoc(doc(anonDb, 'stock_operations', 'OP-1')));
    await assertFails(getDoc(doc(anonDb, 'erp_backups', 'BKP-1')));
  });

  it('permite criação pública legítima de orçamento (v2 canônico e v1 legado) e rejeita payloads abusivos ou forjados', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();

    // 1. Payload canônico v2 legítimo do site Tem-d-tudo
    await assertSucceeds(
      setDoc(
        doc(anonDb, 'solicitacoes_orcamento', 'COT-20261201-SITE01'),
        makeValidPublicQuoteV2('COT-20261201-SITE01')
      )
    );

    // 1b. Payload canônico v2 multi-veículo com version: 1, motor, segmento e batch metadata
    await assertSucceeds(
      setDoc(doc(anonDb, 'solicitacoes_orcamento', 'COT-0042-V1'), {
        ...makeValidPublicQuoteV2('COT-0042-V1'),
        version: 1,
        protocol: '#COT-0042-V1',
        protocolo: '#COT-0042-V1',
        batchId: 'BATCH-COT-0042',
        batchCode: '#COT-0042',
        batchIndex: 1,
        batchTotal: 2,
        batchLabel: 'Frota Transportadora Alfa',
        segmento: 'Máquinas Agrícolas & Linha Amarela',
        isBatch: true,
        vehiclesCount: 2,
        motor: 'DC13 450cv',
        vehicle: {
          summary: 'Scania R450 · Motor DC13 450cv · Ano 2021',
          model: 'Scania R450',
          engine: 'DC13 450cv',
          year: '2021',
        },
      })
    );

    // 2. Payload legado v1 mínimo legítimo do site
    await assertSucceeds(
      setDoc(doc(anonDb, 'solicitacoes_orcamento', 'legacy_site_01'), {
        status: 'pendente',
        nome_cliente: 'Oficina Central',
        whatsapp: '11977776666',
        peca_solicitada: 'Filtro de óleo diesel',
      })
    );

    // 3. Payload legado legítimo em orders
    await assertSucceeds(
      setDoc(doc(anonDb, 'orders', 'legacy_ord_01'), {
        id: 'legacy_ord_01',
        customerName: 'Oficina Central',
        customerPhone: '11977776666',
        itemsCount: 1,
        status: 'Pendente de Análise',
        origin: 'site_landing',
      })
    );

    // 4. Rejeita state shortcutting (status fechado / venda_concluida)
    await assertFails(
      setDoc(doc(anonDb, 'solicitacoes_orcamento', 'COT-20261201-HACK01'), {
        ...makeValidPublicQuoteV2('COT-20261201-HACK01'),
        status: 'fechado',
        canonicalStatus: 'venda_concluida',
      })
    );

    // 5. Rejeita injeção de campos comerciais/financeiros (preco_final, precos_itens, condicoes_pagamento, origin falsificado)
    await assertFails(
      setDoc(doc(anonDb, 'solicitacoes_orcamento', 'COT-20261201-HACK02'), {
        ...makeValidPublicQuoteV2('COT-20261201-HACK02'),
        preco_final: 1,
      })
    );
    await assertFails(
      setDoc(doc(anonDb, 'solicitacoes_orcamento', 'COT-20261201-HACK03'), {
        ...makeValidPublicQuoteV2('COT-20261201-HACK03'),
        precos_itens: { line_1: 0.01 },
      })
    );
    await assertFails(
      setDoc(doc(anonDb, 'solicitacoes_orcamento', 'COT-20261201-HACK04'), {
        ...makeValidPublicQuoteV2('COT-20261201-HACK04'),
        condicoes_pagamento: 'GRATIS',
      })
    );
    await assertFails(
      setDoc(doc(anonDb, 'solicitacoes_orcamento', 'COT-20261201-HACK05'), {
        ...makeValidPublicQuoteV2('COT-20261201-HACK05'),
        origin: 'erp_manual',
      })
    );

    // 6. Rejeita mismatch de ID/canonicalId com o caminho do documento
    await assertFails(
      setDoc(doc(anonDb, 'solicitacoes_orcamento', 'COT-20261201-PATHA'), {
        ...makeValidPublicQuoteV2('COT-20261201-PATHB'),
      })
    );

    // 7. Rejeita spam vazio (sem peça em solicitacoes_orcamento e sem cliente em orders)
    await assertFails(
      setDoc(doc(anonDb, 'solicitacoes_orcamento', 'COT-20261201-SPAM01'), {
        status: 'pendente',
      })
    );
    await assertFails(
      setDoc(doc(anonDb, 'orders', 'spam_ord_01'), {
        itemsCount: 1,
      })
    );

    // 8. Rejeita ID malformado (ID poisoning)
    await assertFails(
      setDoc(
        doc(anonDb, 'solicitacoes_orcamento', 'invalid..id$$$'),
        makeValidPublicQuoteV2('COT-20261201-OK0001')
      )
    );

    // 9. Rejeita map-bloat DoS (> 20 chaves em cliente)
    const bloatedMap: Record<string, string> = {};
    for (let i = 0; i < 25; i++) {
      bloatedMap[`k${i}`] = 'v';
    }
    await assertFails(
      setDoc(doc(anonDb, 'solicitacoes_orcamento', 'COT-20261201-BLOAT1'), {
        ...makeValidPublicQuoteV2('COT-20261201-BLOAT1'),
        cliente: bloatedMap,
      })
    );
  });

  it('bloqueia spoofing de e-mail não verificado e bloqueia usuário autenticado não-admin (inclusive autoescalação)', async () => {
    const spoofedDb = testEnv
      .authenticatedContext('spoof-uid', {
        email: BOOTSTRAPPED_ADMIN_EMAIL,
        email_verified: false,
      })
      .firestore();

    await assertFails(
      getDocs(query(collection(spoofedDb, 'orders'), where('itemsCount', '>=', 1)))
    );
    await assertFails(
      setDoc(doc(spoofedDb, 'products', 'MNG-SPOOF'), makeValidProduct('MNG-SPOOF'))
    );

    const commonUserDb = testEnv
      .authenticatedContext('regular-user-1', {
        email: 'cliente@empresa.com',
        email_verified: true,
      })
      .firestore();

    await assertFails(
      getDoc(doc(commonUserDb, 'solicitacoes_orcamento', 'COT-20261201-SEED01'))
    );
    await assertFails(
      getDoc(doc(commonUserDb, 'product_internal_costs', 'MNG-AUD-001'))
    );
    await assertFails(
      setDoc(doc(commonUserDb, 'admins', 'regular-user-1'), {
        uid: 'regular-user-1',
        email: 'cliente@empresa.com',
        role: 'admin',
      })
    );
  });

  it('permite operações administrativas válidas e bloqueia shadow fields, mutação de canonicalId, falsificação de actorUid e regressão do contador', async () => {
    const adminUid = 'admin-uid-1';
    const adminDb = testEnv
      .authenticatedContext(adminUid, {
        email: BOOTSTRAPPED_ADMIN_EMAIL,
        email_verified: true,
      })
      .firestore();

    // Leitura e listagem admin permitidas
    await assertSucceeds(
      getDoc(doc(adminDb, 'solicitacoes_orcamento', 'COT-20261201-SEED01'))
    );
    await assertSucceeds(
      getDocs(query(collection(adminDb, 'orders'), where('itemsCount', '>=', 1)))
    );
    await assertSucceeds(getDoc(doc(adminDb, 'product_internal_costs', 'MNG-AUD-001')));

    // Produto válido vs shadow field
    await assertSucceeds(
      setDoc(doc(adminDb, 'products', 'MNG-NEW-002'), makeValidProduct('MNG-NEW-002'))
    );
    await assertFails(
      setDoc(doc(adminDb, 'products', 'MNG-SHADOW-003'), {
        ...makeValidProduct('MNG-SHADOW-003'),
        isVerified: true,
      })
    );

    // Custo interno isolado: actorUid válido vs falsificado
    await assertSucceeds(
      setDoc(doc(adminDb, 'product_internal_costs', 'MNG-NEW-002'), {
        productId: 'MNG-NEW-002',
        costPrice: 210,
        updatedAt: '2026-12-01T12:10:00.000Z',
        updatedByUid: adminUid,
        updatedByEmail: BOOTSTRAPPED_ADMIN_EMAIL,
      })
    );
    await assertFails(
      setDoc(doc(adminDb, 'product_internal_costs', 'MNG-NEW-002'), {
        productId: 'MNG-NEW-002',
        costPrice: 210,
        updatedAt: '2026-12-01T12:10:00.000Z',
        updatedByUid: 'other-admin-uid',
      })
    );

    // Stock operation append-only + actorUid integrity
    await assertSucceeds(
      setDoc(doc(adminDb, 'stock_operations', 'OP-DED-001'), {
        operationId: 'OP-DED-001',
        type: 'deduction',
        canonicalQuoteId: 'COT-20261201-SEED01',
        protocol: '#COT-20261201-SEED01',
        actorUid: adminUid,
        actorEmail: BOOTSTRAPPED_ADMIN_EMAIL,
        createdAt: '2026-12-01T12:15:00.000Z',
        items: [{ productId: 'MNG-AUD-001', quantity: 2 }],
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'stock_operations', 'OP-DED-001'), {
        reason: 'tamper',
      })
    );
    await assertFails(
      setDoc(doc(adminDb, 'stock_operations', 'OP-DED-SPOOF'), {
        operationId: 'OP-DED-SPOOF',
        type: 'deduction',
        canonicalQuoteId: 'COT-20261201-SEED01',
        protocol: '#COT-20261201-SEED01',
        actorUid: 'forged-uid',
        actorEmail: BOOTSTRAPPED_ADMIN_EMAIL,
        createdAt: '2026-12-01T12:15:00.000Z',
        items: [],
      })
    );

    // Imutabilidade de canonicalId em atualização de orçamento
    await assertSucceeds(
      updateDoc(doc(adminDb, 'solicitacoes_orcamento', 'COT-20261201-SEED01'), {
        canonicalStatus: 'em_analise',
        status: 'pendente',
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'solicitacoes_orcamento', 'COT-20261201-SEED01'), {
        canonicalId: 'COT-20261201-CHANGED',
      })
    );

    // Contador sequencial: avanço permitido, regressão e exclusão bloqueadas
    await assertSucceeds(
      updateDoc(doc(adminDb, 'erp_metadata', 'product_counter'), {
        lastCode: 101,
        updatedAt: '2026-12-01T12:20:00.000Z',
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'erp_metadata', 'product_counter'), {
        lastCode: 50,
        updatedAt: '2026-12-01T12:21:00.000Z',
      })
    );
    await assertFails(deleteDoc(doc(adminDb, 'erp_metadata', 'product_counter')));

    // Regressão: cotação v1 criada pelo site com escrita dupla + campos legados extras (ex: linha, legacyExtraKey)
    const uuidQuoteId = 'COT-91F4E63E-1CF8-454D-B83B-22504EF9A4E6';
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const rootDb = ctx.firestore();
      await setDoc(doc(rootDb, 'solicitacoes_orcamento', uuidQuoteId), {
        id: `#${uuidQuoteId}`,
        status: 'pendente',
        nome_cliente: 'Andressa dos Santos',
        whatsapp: '(71) 98290-1653',
        dados_veiculo: 'chevrolet camaro 3.0 6v biturbo · Ano 2023',
        peca_solicitada: '[Linha Leve] correia dentada (Qtd: 1)',
        linha: 'Linha Leve',
        legacyExtraKey: 'from-site-v1',
      });
      await setDoc(doc(rootDb, 'orders', uuidQuoteId), {
        name: 'Andressa dos Santos',
        whatsapp: '(71) 98290-1653',
        vehicle: 'chevrolet camaro 3.0 6v biturbo · Ano 2023',
        itemsSummary: '[Linha Leve] correia dentada (Qtd: 1)',
        itemsCount: 1,
        status: 'Pendente de Análise',
        origin: 'site_landing',
        linha: 'Linha Leve',
        legacyExtraKey: 'from-site-v1',
      });
    });

    await assertSucceeds(
      setDoc(doc(adminDb, 'orders', uuidQuoteId), {
        id: uuidQuoteId,
        canonicalId: uuidQuoteId,
        solicitacaoId: uuidQuoteId,
        schemaVersion: 2,
        version: 2,
        lastMutationId: 'status-v1-to-v2',
        protocol: `#${uuidQuoteId}`,
        origin: 'site_landing',
        createdAt: '2026-12-05T13:52:43.000Z',
        timestamp_ms: 1796478763000,
        updatedAt: '2026-12-05T14:00:00.000Z',
        updatedAtMs: 1796479200000,
        customerName: 'Andressa dos Santos',
        customerPhone: '(71) 98290-1653',
        cityState: 'Solicitação Direta / Loja',
        vehicleInfo: 'chevrolet camaro 3.0 6v biturbo · Ano 2023',
        itemsCount: 1,
        items: [
          {
            lineId: 'line-1',
            sku: 'PECA-1',
            name: '[Linha Leve] correia dentada (Qtd: 1)',
            quantity: 1,
            unitPrice: 0,
          },
        ],
        catalogLinks: [],
        canonicalStatus: 'em_analise',
        legacyStatus: 'pendente',
        status: 'Pendente de Análise',
        freightCost: 0,
        discountPercent: 0,
        finalTotal: 0,
        stockDeducted: false,
        recognizedDuplicateIds: [],
      })
    );

    // Shadow field em update continua estritamente bloqueado
    await assertFails(
      updateDoc(doc(adminDb, 'orders', uuidQuoteId), {
        isVerified: true,
      })
    );
  });
});

describe('Missão 02 — Isolamento Definitivo dos Custos Internos (Regras Firestore)', () => {
  it('usuário anônimo consulta catálogo público (/products) sem costPrice e é bloqueado em qualquer operação em /product_internal_costs', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();

    // Leitura pública preservada (documento novo sem costPrice)
    const snap = await assertSucceeds(getDoc(doc(anonDb, 'products', 'MNG-AUD-001')));
    if (snap.data() && 'costPrice' in snap.data()!) {
      throw new Error('Documento público /products/MNG-AUD-001 não deve conter costPrice');
    }
    await assertSucceeds(getDocs(collection(anonDb, 'products')));
    await assertSucceeds(
      getDocs(query(collection(anonDb, 'products'), where('stock', '>=', 0)))
    );

    // Qualquer consulta ou escrita anônima em /product_internal_costs é bloqueada
    await assertFails(getDoc(doc(anonDb, 'product_internal_costs', 'MNG-AUD-001')));
    await assertFails(getDocs(collection(anonDb, 'product_internal_costs')));
    await assertFails(
      getDocs(
        query(collection(anonDb, 'product_internal_costs'), where('costPrice', '>=', 0))
      )
    );
    await assertFails(
      setDoc(doc(anonDb, 'product_internal_costs', 'MNG-AUD-001'), {
        productId: 'MNG-AUD-001',
        costPrice: 1,
        updatedAt: '2026-12-14T12:00:00.000Z',
        updatedByUid: 'anon',
      })
    );
    await assertFails(
      updateDoc(doc(anonDb, 'product_internal_costs', 'MNG-AUD-001'), {
        costPrice: 1,
      })
    );
    await assertFails(deleteDoc(doc(anonDb, 'product_internal_costs', 'MNG-AUD-001')));

    // Escrita, atualização e exclusão anônimas em /products são bloqueadas
    await assertFails(
      setDoc(doc(anonDb, 'products', 'MNG-ANON-NEW'), makeValidProduct('MNG-ANON-NEW'))
    );
    await assertFails(
      updateDoc(doc(anonDb, 'products', 'MNG-AUD-001'), {
        stock: 999,
      })
    );
    await assertFails(deleteDoc(doc(anonDb, 'products', 'MNG-AUD-001')));
  });

  it('usuário autenticado comum (não-admin) e usuário com e-mail administrativo NÃO verificado são bloqueados em custos internos e mutações de catálogo', async () => {
    const commonUid = 'common-verified-user-42';
    const commonDb = testEnv
      .authenticatedContext(commonUid, {
        email: 'visitante@oficina.com.br',
        email_verified: true,
      })
      .firestore();

    // Pode consultar catálogo público
    await assertSucceeds(getDoc(doc(commonDb, 'products', 'MNG-AUD-001')));
    await assertSucceeds(
      getDocs(query(collection(commonDb, 'products'), where('stock', '>=', 0)))
    );

    // Bloqueado em todas as operações de custos internos (inclusive list sem filtro)
    await assertFails(getDoc(doc(commonDb, 'product_internal_costs', 'MNG-AUD-001')));
    await assertFails(getDocs(collection(commonDb, 'product_internal_costs')));
    await assertFails(
      getDocs(
        query(collection(commonDb, 'product_internal_costs'), where('costPrice', '>=', 0))
      )
    );
    await assertFails(
      setDoc(doc(commonDb, 'product_internal_costs', 'MNG-AUD-001'), {
        productId: 'MNG-AUD-001',
        costPrice: 99,
        updatedAt: '2026-12-14T12:00:00.000Z',
        updatedByUid: commonUid,
        updatedByEmail: 'visitante@oficina.com.br',
      })
    );
    await assertFails(
      updateDoc(doc(commonDb, 'product_internal_costs', 'MNG-AUD-001'), {
        costPrice: 50,
        updatedAt: '2026-12-14T12:05:00.000Z',
        updatedByUid: commonUid,
      })
    );
    await assertFails(deleteDoc(doc(commonDb, 'product_internal_costs', 'MNG-AUD-001')));

    // Também não pode criar, atualizar nem excluir catálogo público
    await assertFails(
      setDoc(doc(commonDb, 'products', 'MNG-COMMON-1'), makeValidProduct('MNG-COMMON-1'))
    );
    await assertFails(
      updateDoc(doc(commonDb, 'products', 'MNG-AUD-001'), {
        stock: 0,
      })
    );
    await assertFails(deleteDoc(doc(commonDb, 'products', 'MNG-AUD-001')));

    // Usuário com e-mail administrativo porém email_verified = false -> BLOQUEADO em custos e catálogo
    const unverifiedAdminUid = 'unverified-admin-uid-99';
    const unverifiedAdminDb = testEnv
      .authenticatedContext(unverifiedAdminUid, {
        email: BOOTSTRAPPED_ADMIN_EMAIL,
        email_verified: false,
      })
      .firestore();

    await assertFails(
      getDoc(doc(unverifiedAdminDb, 'product_internal_costs', 'MNG-AUD-001'))
    );
    await assertFails(getDocs(collection(unverifiedAdminDb, 'product_internal_costs')));
    await assertFails(
      getDocs(
        query(
          collection(unverifiedAdminDb, 'product_internal_costs'),
          where('costPrice', '>=', 0)
        )
      )
    );
    await assertFails(
      setDoc(doc(unverifiedAdminDb, 'product_internal_costs', 'MNG-UNVER-01'), {
        productId: 'MNG-UNVER-01',
        costPrice: 120,
        updatedAt: '2026-12-14T12:06:00.000Z',
        updatedByUid: unverifiedAdminUid,
        updatedByEmail: BOOTSTRAPPED_ADMIN_EMAIL,
      })
    );
    await assertFails(
      updateDoc(doc(unverifiedAdminDb, 'product_internal_costs', 'MNG-AUD-001'), {
        costPrice: 1,
        updatedAt: '2026-12-14T12:07:00.000Z',
        updatedByUid: unverifiedAdminUid,
      })
    );
    await assertFails(
      deleteDoc(doc(unverifiedAdminDb, 'product_internal_costs', 'MNG-AUD-001'))
    );
    await assertFails(
      updateDoc(doc(unverifiedAdminDb, 'products', 'MNG-AUD-001'), {
        stock: 1,
      })
    );
    await assertFails(deleteDoc(doc(unverifiedAdminDb, 'products', 'MNG-AUD-001')));
  });

  it('administrador autorizado (principal e secundário via /admins/{uid}) gerencia custos e catálogo saneado, respeitando validações estritas', async () => {
    const adminUid = 'admin-uid-1';
    const secondaryAdminUid = 'secondary-admin-uid-2';

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const rootDb = ctx.firestore();
      await setDoc(doc(rootDb, 'admins', secondaryAdminUid), {
        uid: secondaryAdminUid,
        email: 'gerente@temdetudo.com.br',
        role: 'admin',
        addedAt: '2026-12-14T10:00:00.000Z',
        addedByEmail: BOOTSTRAPPED_ADMIN_EMAIL,
      });
    });

    const adminDb = testEnv
      .authenticatedContext(adminUid, {
        email: BOOTSTRAPPED_ADMIN_EMAIL,
        email_verified: true,
      })
      .firestore();

    const secondaryAdminDb = testEnv
      .authenticatedContext(secondaryAdminUid, {
        email: 'gerente@temdetudo.com.br',
        email_verified: true,
      })
      .firestore();

    // Admin principal e secundário leem e listam custos internos
    await assertSucceeds(getDoc(doc(adminDb, 'product_internal_costs', 'MNG-AUD-001')));
    await assertSucceeds(
      getDocs(
        query(collection(adminDb, 'product_internal_costs'), where('costPrice', '>=', 0))
      )
    );
    await assertSucceeds(
      getDoc(doc(secondaryAdminDb, 'product_internal_costs', 'MNG-AUD-001'))
    );
    await assertSucceeds(
      getDocs(
        query(
          collection(secondaryAdminDb, 'product_internal_costs'),
          where('costPrice', '>=', 0)
        )
      )
    );

    // Admin secundário cria, atualiza e exclui custo privado válido
    await assertSucceeds(
      setDoc(doc(secondaryAdminDb, 'product_internal_costs', 'MNG-SEC-01'), {
        productId: 'MNG-SEC-01',
        costPrice: 145.9,
        updatedAt: '2026-12-14T12:10:00.000Z',
        updatedByUid: secondaryAdminUid,
        updatedByEmail: 'gerente@temdetudo.com.br',
      })
    );
    await assertSucceeds(
      updateDoc(doc(secondaryAdminDb, 'product_internal_costs', 'MNG-SEC-01'), {
        costPrice: 152.3,
        updatedAt: '2026-12-14T12:15:00.000Z',
        updatedByUid: secondaryAdminUid,
      })
    );

    // Bloqueia custo negativo, campos extras e mutação do campo imutável productId
    await assertFails(
      setDoc(doc(adminDb, 'product_internal_costs', 'MNG-NEG-01'), {
        productId: 'MNG-NEG-01',
        costPrice: -10,
        updatedAt: '2026-12-14T12:16:00.000Z',
        updatedByUid: adminUid,
      })
    );
    await assertFails(
      setDoc(doc(adminDb, 'product_internal_costs', 'MNG-EXTRA-01'), {
        productId: 'MNG-EXTRA-01',
        costPrice: 50,
        updatedAt: '2026-12-14T12:16:00.000Z',
        updatedByUid: adminUid,
        secretMargin: 45,
      })
    );
    await assertFails(
      updateDoc(doc(secondaryAdminDb, 'product_internal_costs', 'MNG-SEC-01'), {
        productId: 'MNG-HACKED-ID',
        costPrice: 160,
        updatedAt: '2026-12-14T12:17:00.000Z',
        updatedByUid: secondaryAdminUid,
      })
    );
    await assertFails(
      updateDoc(doc(secondaryAdminDb, 'product_internal_costs', 'MNG-SEC-01'), {
        costPrice: 160,
        updatedAt: '2026-12-14T12:17:00.000Z',
        updatedByUid: secondaryAdminUid,
        unexpectedExtraField: true,
      })
    );

    await assertSucceeds(
      deleteDoc(doc(secondaryAdminDb, 'product_internal_costs', 'MNG-SEC-01'))
    );

    // Novo produto SEM costPrice em /products -> PERMITIDO
    await assertSucceeds(
      setDoc(doc(adminDb, 'products', 'MNG-CLEAN-002'), makeValidProduct('MNG-CLEAN-002'))
    );

    // updateDoc válido de administrador em produto público já saneado -> PERMITIDO
    await assertSucceeds(
      updateDoc(doc(adminDb, 'products', 'MNG-CLEAN-002'), {
        stock: 42,
        referencePrice: 319.9,
      })
    );

    // Novo produto COM costPrice em /products -> BLOQUEADO (mesmo para admin)
    await assertFails(
      setDoc(doc(adminDb, 'products', 'MNG-LEAK-003'), {
        ...makeValidProduct('MNG-LEAK-003'),
        costPrice: 99.9,
      })
    );

    // Update tentando injetar costPrice em /products -> BLOQUEADO (mesmo para admin)
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'MNG-CLEAN-002'), {
        costPrice: 88.5,
      })
    );

    // deleteDoc administrativo em /products -> PERMITIDO
    await assertSucceeds(deleteDoc(doc(adminDb, 'products', 'MNG-CLEAN-002')));
  });

  it('valida documentos antigos (legados com costPrice) vs novos: bloqueia update que preserva costPrice e permite saneamento completo Etapa 2', async () => {
    const adminUid = 'admin-uid-1';
    const legacyId = 'MNG-LEGACY-COST-01';

    // Simula documento legado antigo pré-existente no Firestore com costPrice em /products
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const rootDb = ctx.firestore();
      await setDoc(doc(rootDb, 'products', legacyId), {
        ...makeValidProduct(legacyId),
        costPrice: 77.5,
      });
    });

    const adminDb = testEnv
      .authenticatedContext(adminUid, {
        email: BOOTSTRAPPED_ADMIN_EMAIL,
        email_verified: true,
      })
      .firestore();
    const anonDb = testEnv.unauthenticatedContext().firestore();

    // Etapa 1: copia o custo legado para a coleção privada
    await assertSucceeds(
      setDoc(doc(adminDb, 'product_internal_costs', legacyId), {
        productId: legacyId,
        costPrice: 77.5,
        updatedAt: '2026-12-14T12:20:00.000Z',
        updatedByUid: adminUid,
        updatedByEmail: BOOTSTRAPPED_ADMIN_EMAIL,
        notes: 'Migração Etapa 1',
      })
    );

    // Atualização parcial no doc legado mantendo costPrice em /products -> BLOQUEADA pelas novas regras
    await assertFails(
      updateDoc(doc(adminDb, 'products', legacyId), {
        stock: 25,
      })
    );

    // Etapa 2: regravação completa do doc público SEM costPrice -> PERMITIDA
    await assertSucceeds(
      setDoc(doc(adminDb, 'products', legacyId), {
        ...makeValidProduct(legacyId),
        stock: 25,
      })
    );

    // Visitante anônimo lê o produto higienizado sem nenhum costPrice
    const cleanedSnap = await assertSucceeds(getDoc(doc(anonDb, 'products', legacyId)));
    if (cleanedSnap.data() && 'costPrice' in cleanedSnap.data()!) {
      throw new Error('Documento público saneado não pode mais expor costPrice');
    }

    // Visitante anônimo continua bloqueado de ler o custo migrado em /product_internal_costs
    await assertFails(getDoc(doc(anonDb, 'product_internal_costs', legacyId)));
  });
});

describe('Missão 03 — RBAC Real por Cargo (7 Cargos), Anti-Autoescalação e /audit_logs Imutável', () => {
  const ROLES = [
    { uid: 'uid-owner', email: BOOTSTRAPPED_ADMIN_EMAIL, role: 'proprietario' },
    { uid: 'uid-gerente', email: 'gerente@temdetudo.com.br', role: 'gerente' },
    { uid: 'uid-vendedor', email: 'vendedor@temdetudo.com.br', role: 'vendedor' },
    { uid: 'uid-estoquista', email: 'estoquista@temdetudo.com.br', role: 'estoquista' },
    { uid: 'uid-mecanico', email: 'mecanico@temdetudo.com.br', role: 'mecanico' },
    { uid: 'uid-financeiro', email: 'financeiro@temdetudo.com.br', role: 'financeiro' },
    { uid: 'uid-licitacoes', email: 'licitacoes@temdetudo.com.br', role: 'licitacoes' },
  ] as const;

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const rootDb = ctx.firestore();
      for (const member of ROLES) {
        await setDoc(doc(rootDb, 'admins', member.uid), {
          uid: member.uid,
          email: member.email,
          role: member.role,
          addedAt: '2026-12-14T08:00:00.000Z',
          addedByEmail: BOOTSTRAPPED_ADMIN_EMAIL,
        });
      }
      await setDoc(doc(rootDb, 'financial_entries', 'FIN-001'), {
        id: 'FIN-001',
        type: 'receivable',
        status: 'pending',
        description: 'Fatura Cliente Alfa',
        amount: 1500,
        dueDate: '2026-12-30',
        createdAt: '2026-12-14T08:00:00.000Z',
        updatedAt: '2026-12-14T08:00:00.000Z',
      });
      await setDoc(doc(rootDb, 'service_orders', 'OS-001'), {
        id: 'OS-001',
        number: 'OS-0001',
        status: 'aberta',
        customerName: 'Transportadora Alfa',
        vehicleInfo: 'Scania R450',
        createdAt: '2026-12-14T08:00:00.000Z',
        updatedAt: '2026-12-14T08:00:00.000Z',
      });
      await setDoc(doc(rootDb, 'public_bids', 'BID-001'), {
        id: 'BID-001',
        title: 'Pregão Eletrônico 01/2026',
        agencyName: 'Prefeitura Teste',
        modality: 'pregao_eletronico',
        status: 'em_analise',
        createdAt: '2026-12-14T08:00:00.000Z',
        updatedAt: '2026-12-14T08:00:00.000Z',
      });
    });
  });

  function dbFor(role: (typeof ROLES)[number]['role']) {
    const entry = ROLES.find((r) => r.role === role)!;
    return testEnv
      .authenticatedContext(entry.uid, {
        email: entry.email,
        email_verified: true,
      })
      .firestore();
  }

  it('isola /product_internal_costs e /financial_entries: vendedor, estoquista e mecânico são bloqueados no servidor', async () => {
    for (const blockedRole of ['vendedor', 'estoquista', 'mecanico'] as const) {
      const db = dbFor(blockedRole);
      await assertFails(getDoc(doc(db, 'product_internal_costs', 'MNG-AUD-001')));
      await assertFails(getDocs(collection(db, 'product_internal_costs')));
      await assertFails(getDoc(doc(db, 'financial_entries', 'FIN-001')));
      await assertFails(getDocs(collection(db, 'financial_entries')));
    }

    // Financeiro, Gerente e Proprietário leem custos internos (inclusive sem where costPrice>=0) e financeiro
    for (const allowedRole of ['proprietario', 'gerente', 'financeiro'] as const) {
      const db = dbFor(allowedRole);
      await assertSucceeds(getDoc(doc(db, 'product_internal_costs', 'MNG-AUD-001')));
      await assertSucceeds(getDocs(collection(db, 'product_internal_costs')));
      await assertSucceeds(getDoc(doc(db, 'financial_entries', 'FIN-001')));
    }

    // Licitações lê custos internos (para compor lance), mas NÃO edita custos e NÃO acessa financeiro
    const licDb = dbFor('licitacoes');
    await assertSucceeds(getDoc(doc(licDb, 'product_internal_costs', 'MNG-AUD-001')));
    await assertFails(
      updateDoc(doc(licDb, 'product_internal_costs', 'MNG-AUD-001'), {
        costPrice: 99,
        updatedAt: '2026-12-14T09:00:00.000Z',
        updatedByUid: 'uid-licitacoes',
      })
    );
    await assertFails(getDoc(doc(licDb, 'financial_entries', 'FIN-001')));
    await assertSucceeds(getDoc(doc(licDb, 'public_bids', 'BID-001')));
  });

  it('aplica anti-autoescalação em /admins: apenas proprietário altera cargos de terceiros, nunca o próprio documento', async () => {
    const ownerDb = dbFor('proprietario');
    const gerenteDb = dbFor('gerente');
    const vendedorDb = dbFor('vendedor');

    // Vendedor tentando se promover -> BLOQUEADO
    await assertFails(
      updateDoc(doc(vendedorDb, 'admins', 'uid-vendedor'), {
        role: 'proprietario',
      })
    );

    // Gerente tentando alterar cargo de vendedor ou criar admin -> BLOQUEADO
    await assertFails(
      updateDoc(doc(gerenteDb, 'admins', 'uid-vendedor'), {
        role: 'gerente',
      })
    );
    await assertFails(
      setDoc(doc(gerenteDb, 'admins', 'uid-novo'), {
        uid: 'uid-novo',
        email: 'novo@temdetudo.com.br',
        role: 'vendedor',
      })
    );

    // Proprietário tentando alterar o próprio documento -> BLOQUEADO (anti-autoescalação)
    await assertFails(
      updateDoc(doc(ownerDb, 'admins', 'uid-owner'), {
        role: 'gerente',
      })
    );

    // Proprietário alterando cargo de vendedor para financeiro -> PERMITIDO
    await assertSucceeds(
      updateDoc(doc(ownerDb, 'admins', 'uid-vendedor'), {
        role: 'financeiro',
        updatedAt: '2026-12-14T10:00:00.000Z',
        updatedByEmail: BOOTSTRAPPED_ADMIN_EMAIL,
      })
    );

    // Cargo inválido (não pertencente aos 7 canônicos) -> BLOQUEADO mesmo para proprietário
    await assertFails(
      updateDoc(doc(ownerDb, 'admins', 'uid-vendedor'), {
        role: 'superadmin_fake',
      })
    );
  });

  it('garante /audit_logs imutável (append-only), exige actorUid/actorRole/serverTimestamp autênticos e restringe leitura a proprietário/gerente', async () => {
    const ownerDb = dbFor('proprietario');
    const gerenteDb = dbFor('gerente');
    const vendedorDb = dbFor('vendedor');

    // Vendedor cria log legítimo com seu próprio UID, cargo real e serverTimestamp -> PERMITIDO
    await assertSucceeds(
      setDoc(doc(vendedorDb, 'audit_logs', 'LOG-VALID-001'), {
        id: 'LOG-VALID-001',
        actorUid: 'uid-vendedor',
        actorEmail: 'vendedor@temdetudo.com.br',
        actorRole: 'vendedor',
        createdAt: serverTimestamp(),
        createdAtClientIso: '2026-12-14T10:00:00.000Z',
        operation: 'proposal_saved',
        entity: 'solicitacoes_orcamento',
        recordId: 'COT-20261201-SEED01',
        category: 'Orçamentos',
        action: 'Proposta Salva',
        description: 'Proposta comercial atualizada pelo vendedor.',
      })
    );

    // Spoofing de actorUid -> BLOQUEADO
    await assertFails(
      setDoc(doc(vendedorDb, 'audit_logs', 'LOG-SPOOF-UID'), {
        id: 'LOG-SPOOF-UID',
        actorUid: 'uid-owner',
        actorEmail: BOOTSTRAPPED_ADMIN_EMAIL,
        actorRole: 'vendedor',
        createdAt: serverTimestamp(),
        createdAtClientIso: '2026-12-14T10:00:00.000Z',
        operation: 'proposal_saved',
        entity: 'solicitacoes_orcamento',
        recordId: 'COT-1',
        category: 'Orçamentos',
        action: 'Fake',
        description: 'Tentativa de spoofing de UID.',
      })
    );

    // Spoofing de actorRole -> BLOQUEADO
    await assertFails(
      setDoc(doc(vendedorDb, 'audit_logs', 'LOG-SPOOF-ROLE'), {
        id: 'LOG-SPOOF-ROLE',
        actorUid: 'uid-vendedor',
        actorEmail: 'vendedor@temdetudo.com.br',
        actorRole: 'proprietario',
        createdAt: serverTimestamp(),
        createdAtClientIso: '2026-12-14T10:00:00.000Z',
        operation: 'proposal_saved',
        entity: 'solicitacoes_orcamento',
        recordId: 'COT-1',
        category: 'Orçamentos',
        action: 'Fake',
        description: 'Tentativa de spoofing de cargo.',
      })
    );

    // Timestamp forjado no cliente (não serverTimestamp) -> BLOQUEADO
    await assertFails(
      setDoc(doc(vendedorDb, 'audit_logs', 'LOG-SPOOF-TIME'), {
        id: 'LOG-SPOOF-TIME',
        actorUid: 'uid-vendedor',
        actorEmail: 'vendedor@temdetudo.com.br',
        actorRole: 'vendedor',
        createdAt: '2020-01-01T00:00:00.000Z',
        createdAtClientIso: '2026-12-14T10:00:00.000Z',
        operation: 'proposal_saved',
        entity: 'solicitacoes_orcamento',
        recordId: 'COT-1',
        category: 'Orçamentos',
        action: 'Fake',
        description: 'Timestamp falsificado.',
      })
    );

    // Leitura permitida para proprietário e gerente; bloqueada para vendedor
    await assertSucceeds(getDoc(doc(ownerDb, 'audit_logs', 'LOG-VALID-001')));
    await assertSucceeds(getDoc(doc(gerenteDb, 'audit_logs', 'LOG-VALID-001')));
    await assertFails(getDoc(doc(vendedorDb, 'audit_logs', 'LOG-VALID-001')));

    // Imutabilidade absoluta: nem mesmo o proprietário pode atualizar ou apagar /audit_logs
    await assertFails(
      updateDoc(doc(ownerDb, 'audit_logs', 'LOG-VALID-001'), {
        description: 'Tentativa de adulteração',
      })
    );
    await assertFails(deleteDoc(doc(ownerDb, 'audit_logs', 'LOG-VALID-001')));
  });
});


