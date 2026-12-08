# Security Specification — Tem de Tudo Auto Peças ERP (`firestore.rules`)

## 1. Data Invariants (Contrato Canônico v2 + Retrocompatibilidade v1 + Auditoria Missão 08/08)

1. **Default Deny**: All unmatched paths are denied (`allow read, write: if false;`).
2. **Verified Admin Gate**: Only verified admins (`request.auth != null && request.auth.token.email_verified == true` matching bootstrapped admin email `gabriel.gold1709@gmail.com` or an existing `/admins/{uid}` document) may read/update/delete customer PII in `orders` and `solicitacoes_orcamento`, mutate catalog inventory in `products`, manage `product_internal_costs`, create immutable `stock_operations`, or manage `erp_backups`.
3. **Public Storefront Compatibility (`Tem-d-tudo`) & Abuse Prevention**:
   - `products` is publicly readable (`get` with valid ID, `list` on public catalog items with zero PII) so the commercial storefront (`Tem-d-tudo`) can display available parts with or without stock query filters.
   - `test/connection` allows read-only `get` exclusively for the `connection` sentinel document (`list`, `create`, `update`, `delete` strictly denied) for startup connectivity verification.
   - `erp_metadata/quote_counter` allows public `get` and bounded strictly monotonic `create`/`update` (`lastCode` integer `1..1000` on create, `existing.lastCode < incoming.lastCode <= existing.lastCode + 50` on update, `updatedAt` ISO string or server `timestamp`, plus optional `updatedAtMs`, `lastProtocol`, `source`) so the shared Landing Page can allocate sequential `#COT-XXXX` / `#COT-XXXX-V1..Vn` protocols directly from the browser SDK. All other `erp_metadata` docs (`product_counter`, `company_profile`, `security_settings`) and `list` remain strictly admin-only.
   - Confidential supplier costs are isolated into the admin-only Split Collection `/product_internal_costs/{productId}` (zero unauthenticated access).
   - Public storefront visitors may `create` new quote requests in `solicitacoes_orcamento` strictly with:
     - `status == 'pendente'`
     - `(!('canonicalStatus' in incoming()) || incoming().canonicalStatus == 'novo_pedido')`
     - `(!('version' in incoming()) || incoming().version == 1)`
     - `(!('origin' in incoming()) || incoming().origin in ['site_landing', 'landing_page', 'site', 'tem-d-tudo', 'tem_d_tudo', 'web_storefront'])`
     - Matching path ID (`!('id' in data) || data.id == solicitacaoId`, `!('canonicalId' in data) || data.canonicalId == solicitacaoId`)
     - At least one requested part/vehicle descriptor (`peca_solicitada`, `items`, `itens`, `peca`, `descricao`, `itemsText`, `itemsSummary`, or `vehicles`) to block empty spam documents
     - Multi-vehicle batch metadata (`batchId`, `batchCode`, `batchIndex`, `batchTotal`, `batchLabel`, `isBatch`, `vehiclesCount`, `vehicles`, `services`/`servicos`) and separated vehicle/engine/segment fields (`vehicle`, `motor`, `modelo`, `ano`, `placa`, `chassi`, `segment`/`segmento`/`linha`, `brand`/`marca`) strictly bounded in length/size
     - **Strict rejection** of all commercial/internal fields (`custo_fornecedor`, `margem_lucro`, `preco_final`, `proposal`, `proposalVersions`, `frete`, `freightCost`, `desconto`, `desconto_percentual`, `discountPercent`, `precos_itens`, `itens_proposta`, `condicoes_pagamento`, `paymentTerms`, `prazo_entrega`, `deliveryLeadTime`, `estoque_baixado`, `stockDeducted`, `activeStockOperationId`, `lastStockReversalOperationId`, `isSimulation`, `linkedOrderId`, `lastMutationId`, `changeHistory`, `migrationMeta`, `syncMeta`, `recognizedDuplicateIds`).
   - Public storefront visitors creating legacy records in `orders` must supply at least one customer identifier, cannot spoof `origin`, cannot inject commercial/internal fields, and must match the path ID if `id`/`canonicalId` is provided.
   - Public visitors can NEVER `get`, `list`, `update`, or `delete` any customer's `orders`, `solicitacoes_orcamento`, `stock_operations`, `erp_backups`, or `product_internal_costs`.
4. **Canonical State Machine, Bounded Collections & Map Size Caps**:
   - `canonicalStatus` is strictly validated against the 8-stage enum.
   - Array bounds are enforced on every list field (`items <= 100`, `itens_proposta <= 100`, `catalogLinks <= 100`, `proposalVersions <= 25`, `changeHistory <= 50`, `recognizedDuplicateIds <= 20`, `backup.products <= 500`, `backup.quotes <= 500`).
   - Map key bounds are enforced on nested maps (`<= 20` / `<= 30` / `<= 100`) to block payload bloat attacks.
5. **Identity Integrity & Immutability**:
   - `stock_operations` and `erp_backups` enforce `incoming().actorUid == request.auth.uid` on creation and disallow `update`.
   - `product_internal_costs` enforces `incoming().updatedByUid == request.auth.uid` and `incoming().productId == productId`.
   - `orders` and `solicitacoes_orcamento` updates preserve immutable `id` and `canonicalId` once set.
6. **Path Variable Hardening**: Every single-document operation (`get`, `create`, `update`, `delete`) enforces `isValidId(docId)` (`^[a-zA-Z0-9_\-]+$`, length 1..128).
7. **Legacy Surface Removal**: Unauthenticated static file `public/admin.html` has been removed and is blocked from reappearing in CI.

## 2. Adversarial Payloads (Tested Against Real Firestore Rules in Firebase Emulator)

1. **Unauthenticated PII List on `solicitacoes_orcamento`**: `list /solicitacoes_orcamento` with `auth = null` -> DENIED.
2. **Unauthenticated PII List on `orders`**: `list /orders` with `auth = null` -> DENIED.
3. **Unauthenticated PII Get on `orders/{id}`**: `get /orders/ord-1` with `auth = null` -> DENIED.
4. **Unauthenticated Read of `product_internal_costs/{id}`**: `get` or `list` with `auth = null` -> DENIED.
5. **Email Spoofing Attack**: `list /orders` with `auth = { uid: 'u1', token: { email: 'gabriel.gold1709@gmail.com', email_verified: false } }` -> DENIED.
6. **Non-Admin Authenticated PII Read**: `get /solicitacoes_orcamento/sol-1` with verified non-admin user -> DENIED.
7. **Unauthorized Catalog Tampering**: `create /products/p1` or `delete /products/p1` as non-admin -> DENIED.
8. **Self-Assigned Admin Escalation**: `create /admins/attacker` as `uid = 'attacker'` with `{ uid: 'attacker', email: 'attacker@example.com', role: 'admin' }` -> DENIED.
9. **Shadow Field Injection on `products`**: Admin `create /products/p1` with extra ghost field `{ ..., isVerified: true }` -> DENIED by `hasOnly`.
10. **State Shortcutting on Public Quote Create**: Unauthenticated `create /solicitacoes_orcamento/COT-20261129-ABC123` with `canonicalStatus: 'venda_concluida'` or `status: 'fechado'` -> DENIED.
11. **Financial & Commercial Field Forgery on Public Quote Create**: Unauthenticated `create /solicitacoes_orcamento/COT-20261129-ABC123` containing `preco_final`, `proposal`, `precos_itens`, `itens_proposta`, `condicoes_pagamento`, `origin: 'erp_manual'`, `version: 99`, or `linkedOrderId` -> DENIED.
12. **Empty Spam Order Create on `orders`**: Unauthenticated `create /orders/spam-1` with only `{ itemsCount: 1 }` (no customer info) -> DENIED.
13. **Path ID Poisoning**: `create /solicitacoes_orcamento/invalid..id$$$` -> DENIED by `isValidId()`.
14. **ID / Path Mismatch on Public Create**: Unauthenticated `create /solicitacoes_orcamento/COT-A` with `canonicalId: 'COT-B'` -> DENIED.
15. **Array Overflow DoS**: Create or update with `changeHistory` > 50 or `items` > 100 entries -> DENIED.
16. **Map Key Bloat DoS**: Public create with `cliente` map containing > 20 arbitrary keys -> DENIED.
17. **Operator Identity Spoofing on Audit Ledger & Backups**: Admin creating `stock_operations/{id}` or `erp_backups/{id}` with `actorUid: 'someone-else'` -> DENIED.
18. **Immutable `canonicalId` Mutation on Update**: Admin updating an existing quote to change its `canonicalId` -> DENIED.
19. **Quote Counter Regression / Exhaustion & Unauthorized Metadata Access**: Unauthenticated `update /erp_metadata/quote_counter` with `lastCode <= existing` or `lastCode > existing + 25`, or any unauthenticated `get/write` on `product_counter`/`security_settings`/`company_profile` or `write` on `test/connection` -> DENIED.

