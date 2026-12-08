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

describe('Firestore Security Rules — Real Firebase Emulator Audit (Missão 08/08)', () => {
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
