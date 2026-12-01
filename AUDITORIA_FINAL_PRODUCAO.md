# Auditoria Final de Integração, Segurança e Prontidão para Produção — `gestao-tem-de-tudo` (Missão 08/08)

**Data da auditoria:** 01/12/2026  
**Projeto auditado (identificado automaticamente):** `gestao-tem-de-tudo` (ERP administrativo em React 19, Vite 8 e Firebase Auth/Firestore)  
**Repositório complementar (`Tem-d-tudo`):** **Não presente neste workspace.** A integração foi validada por testes de contrato simulando payloads reais v1/v2 da landing page e acompanhada de lista explícita de validações cross-repo pendentes.  
**Política de segurança aplicada:** Nenhuma alteração de regras em produção, nenhum deployment e nenhuma migração destrutiva foram executados. Todas as correções de código e de `firestore.rules` foram aplicadas **somente localmente**.

---

## Veredito de Prontidão para Produção

**Status atual: APROVADO COM RESSALVAS (CONDICIONAL PARA PUBLICAÇÃO)**

O núcleo de código do ERP (`gestao-tem-de-tudo`) passou com **53/53 testes automatizados aprovados**, **0 erros de TypeScript**, **0 erros no lint de regras Firestore** e **build de produção limpo sem o arquivo legado `admin.html`**. Contudo, a publicação definitiva em produção **ainda exige 4 pré-condições externas obrigatórias** antes do go-live:
1. Executar o workflow `.github/workflows/ci.yml` em runner com Java 21 para validar a suíte real `tests/firestore.rules.emulator.test.ts` no Firebase Firestore Emulator.
2. Revisar e autorizar explicitamente o deploy das regras endurecidas (`firestore.rules`) no projeto Firebase de produção.
3. Isolar o campo `costPrice` de `/products/{productId}` para a coleção administrativa `/product_internal_costs/{productId}` após a publicação das novas regras (enquanto `costPrice` permanecer em `/products`, leitores públicos do catálogo da loja podem enxergar o custo interno).
4. Executar validação integrada ponta a ponta em ambiente de homologação com o repositório real `Tem-d-tudo`.

---

## 1. Problemas Corrigidos

| # | Severidade | Área | Problema Identificado | Correção Aplicada (Local) |
|---|---|---|---|---|
| 1 | **Crítica** | Segurança / Superfície Legada | Existia o arquivo legado `/public/admin.html` servido publicamente sem autenticação Firebase, usando interpolação HTML não sanitizada (`innerHTML`), precificação por SKU e marcação automática de proposta respondida ao copiar. | Removido definitivamente `/public/admin.html`; validado que `dist/admin.html` não é mais gerado no build; adicionados bloqueio em teste de regressão e guarda obrigatória no CI. |
| 2 | **Alta** | Segurança / Regras Firestore | `isPublicSafeSolicitacaoCreate` permitia que clientes anônimos enviassem campos comerciais/internos (`precos_itens`, `itens_proposta`, `condicoes_pagamento`, `paymentTerms`, `prazo_entrega`, `deliveryLeadTime`, `linkedOrderId`, `version`, `lastMutationId`, `origin: 'erp_manual'`) e documentos vazios sem peças; `isPublicSafeOrderCreate` permitia pedidos spam contendo apenas `{ itemsCount: 1 }`. | Endurecidas localmente `isPublicSafeSolicitacaoCreate` e `isPublicSafeOrderCreate` em `firestore.rules`: bloqueio explícito de todos os campos comerciais/internos, exigência de `origin == 'site_landing'` (quando informado), correspondência estrita de `id`/`canonicalId` com o path e exigência de identificador mínimo de peça/cliente. |
| 3 | **Alta** | Segurança / Integridade de Identidade e Imutabilidade | `stock_operations` e `erp_backups` não validavam `actorUid == request.auth.uid`; mapas aninhados (`cliente`, `customer`, `veiculo`, `proposal`, `summary`, etc.) não possuíam limite de chaves; updates em `orders`/`solicitacoes_orcamento` não impediam mutação de `canonicalId`/`id` já gravados. | Adicionados `data.actorUid == request.auth.uid`, limites `.keys().size()` em todos os mapas e travas de imutabilidade de `canonicalId` e `id` em `firestore.rules` (sem deploy em produção). |
| 4 | **Alta** | Segurança / Isolamento de Custos Internos | `/products/{productId}` é público para a loja (`Tem-d-tudo`), mas o campo `costPrice` (custo de fornecedor) estava no mesmo documento. | Criado contrato e regra da Split Collection restrita a administradores `/product_internal_costs/{productId}` em `firebase-blueprint.json`, `firestore.rules` e na suíte do Firebase Emulator (pronto para rollout em 2 etapas após deploy autorizado das regras, evitando quebrar o preview atual). |
| 5 | **Alta** | Operação Comercial / CSV | A auditoria E2E de 12 etapas revelou um bug residual em `generateOrdersCsv` (`src/erp/erpLogic.ts`): o cálculo ainda montava `priceMap[item.sku]`, causando colisão de preço e distorção do total exportado (`R$ 3.444,94` em vez de `R$ 3.174,90`) quando um pedido tinha duas linhas com o mesmo SKU. | Refatorado `generateOrdersCsv` para indexar preços por `lineId` único (`ensureQuoteLineId(item.lineId, idx)`), validado com teste automatizado exato (`3174,90`). |
| 6 | **Média** | Segurança / Exportação CSV | `escapeCsvCell` não neutralizava prefixos de fórmula de planilha (`=`, `+`, `-`, `@`, `\t`) provenientes de campos submetidos por visitantes anônimos (`nome_cliente`, `dados_veiculo`, `peca_solicitada`). | Adicionada neutralização segura em `escapeCsvCell` (prefixo `'` em células textuais perigosas, preservando números negativos puros) e cobertura em teste automatizado. |
| 7 | **Média** | Precificação Comercial | `normalizeFirestoreProduct` usava `raw.costPrice` como fallback de `referencePrice` quando o preço de venda não estava preenchido, podendo sugerir venda a preço de custo (margem 0%). | Removido `raw.costPrice` da cadeia de fallback de `referencePrice` em `src/erp/erpLogic.ts`, coberto por teste de regressão. |
| 8 | **Média** | Interface / Acessibilidade e Bundle | O modal de pré-visualização dry-run em `ContractMigrationView.tsx` não possuía focus trap, fechamento por `Escape` nem `aria-labelledby`; o build Vite concentrava todas as bibliotecas no bundle principal. | Integrado `useAccessibleDialog`, `tabIndex={-1}` e `aria-labelledby` em `ContractMigrationView.tsx`; configurado `manualChunks` (`vendor-firebase`, `vendor-charts`, `vendor-icons`, `vendor-react`) em `vite.config.ts`. |

---

## 2. Arquivos Alterados

### Removidos
- `public/admin.html` (arquivo legado administrativo inseguro)

### Criados
- `firebase.json` (configuração local de regras e porta do Firebase Firestore Emulator)
- `tests/firestore.rules.emulator.test.ts` (suíte real de regras Firestore via `@firebase/rules-unit-testing`)
- `src/erp/mission08.e2eProductionAudit.test.ts` (teste integrado isolado de 12 etapas + bloqueio de estoque + regressões de segurança/precificação/CSV)
- `.github/workflows/ci.yml` (pipeline GitHub Actions bloqueante de release com TypeScript, testes, lint de regras, Firebase Emulator com Java 21, guarda anti-legado/anti-segredos e build Vite)
- `AUDITORIA_FINAL_PRODUCAO.md` (este relatório)

### Modificados
- `firestore.rules` (endurecimento local — **não publicado em produção**)
- `firebase-blueprint.json` (adição da entidade `ProductInternalCost` e caminho `/product_internal_costs/{productId}`)
- `security_spec.md` (atualização dos invariantes e 18 payloads adversariais)
- `src/erp/erpLogic.ts` (correção de fallback `referencePrice`, correção de colisão por SKU em `generateOrdersCsv`, proteção contra injeção de fórmulas em `escapeCsvCell`)
- `src/components/ContractMigrationView.tsx` (focus trap, Escape e `aria-labelledby` no modal dry-run)
- `vite.config.ts` (chunk splitting de produção `vendor-firebase`, `vendor-charts`, `vendor-icons`, `vendor-react`)
- `package.json` (adição de `@firebase/rules-unit-testing` em `devDependencies` e scripts `test`, `test:rules:lint`, `test:rules:emulator`, `verify:ci`)

---

## 3. Testes Executados e Resultados

| Verificação | Comando Executado | Resultado | Detalhes |
|---|---|---|---|
| Lint de Regras Firestore | `npm run test:rules:lint` (`eslint firestore.rules`) | **PASSOU** | 0 erros, 0 avisos (`@firebase/eslint-plugin-security-rules`) |
| Verificação TypeScript (ERP) | `npm run lint` (`tsc --noEmit`) | **PASSOU** | 0 erros |
| Verificação TypeScript (Suíte Emulator) | `npx tsc --ignoreConfig --noEmit tests/firestore.rules.emulator.test.ts --target es2022 --module esnext --moduleResolution bundler --types node --skipLibCheck` | **PASSOU** | 0 erros |
| Testes Unitários, Contrato, Integração e E2E 12 Etapas | `npm test` (`node --import tsx --test src/erp/*.test.ts`) | **PASSOU** | **53/53 testes aprovados**, 0 falhas, 0 ignorados (`1849.9 ms`) |
| Build de Produção Vite | `npm run build` (`vite build`) | **PASSOU** | Compilado em `989 ms`, `2301` módulos, `dist/admin.html` ausente |
| Varredura de Segredos Privados | `grep -rnE 'BEGIN (RSA \|EC \|OPENSSH )?PRIVATE KEY\|"type":\s*"service_account"' ...` | **PASSOU** | `NO_PRIVATE_SECRETS_FOUND` |
| Auditoria de Dependências | `bun audit` | **ALERTA (2 transitivos)** | 1 high + 1 low em `@grpc/grpc-js@1.9.16` (dependência transitiva do SDK Firebase) |

### Detalhamento das 5 Suítes Executadas em `npm test` (53 testes)
1. `src/erp/canonicalContract.integration.test.ts`: contrato canônico v2, retrocompatibilidade v1, máquina de estados, concorrência otimista, idempotência, migração reversível e recuperação de falhas parciais.
2. `src/erp/erpLogic.test.ts`: catálogo, contador sequencial, normalização, filtros, validações e exportações.
3. `src/erp/mission05.pricingStockWhatsApp.test.ts`: precificação em centavos por `lineId`, bloqueio de negativos/não finitos, proteção de margem/prejuízo, versionamento de propostas, estoque transacional concorrente, sob encomenda, simulação, estorno atômico, validação de telefone BR e confirmação explícita do WhatsApp.
4. `src/erp/mission06.navigationDashboardBackup.test.ts`: 8 indicadores persistidos do Dashboard, deduplicação de espelhos, exclusão de simulações, SLA > 24h, navegação com histórico Voltar/Avançar, backup independente do dispositivo com retenção de 14 dias, prévia de conflitos, restauração segura e rollback.
5. `src/erp/mission08.e2eProductionAudit.test.ts`: fluxo integrado essencial de 12 etapas (site -> DB -> ERP -> proposta com SKUs repetidos -> WhatsApp -> confirmação explícita -> venda -> estoque transacional -> histórico/Dashboard/CSV/backup -> replay idempotente + cancelamento autorizado com estorno idempotente), bloqueio atômico de venda sem estoque e regressões de segurança/precificação/CSV.

---

## 4. Evidências Verificáveis

### Resumo real da execução dos testes (`npm test`)
```text
# tests 53
# suites 4
# pass 53
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 1849.911502
```

### Artefatos reais do build de produção (`npm run build` — Vite v8.4.0)
```text
dist/index.html                             1.94 kB │ gzip:   0.76 kB
dist/assets/index-ZKMFnqr5.css             53.43 kB │ gzip:   9.55 kB
dist/assets/rolldown-runtime-BLXQ4ufn.js    0.77 kB │ gzip:   0.44 kB
dist/assets/vendor-icons-CjzzoWHX.js       16.05 kB │ gzip:   5.59 kB
dist/assets/vendor-react-DAl2hT93.js      394.88 kB │ gzip: 120.54 kB
dist/assets/vendor-charts-CerODq2d.js     485.97 kB │ gzip: 139.05 kB
dist/assets/index-BMgCAU9K.js             544.99 kB │ gzip: 111.24 kB
dist/assets/vendor-firebase-CGpyX2-l.js   571.37 kB │ gzip: 171.79 kB
✓ built in 989ms
```
Conteúdo de `dist/`: apenas `index.html` e `assets/` (`admin.html` confirmado ausente).

### Saída real do `bun audit`
```text
@grpc/grpc-js@1.9.16
  firebase > @firebase/firestore-compat > @firebase/firestore > @grpc/grpc-js
  high: @grpc/grpc-js: In certain configurations, getAuthContext can return unauthorized certificates as though they were authorized (<1.13.6) - GHSA-m9gg-hp2v-232j
  low: @grpc/grpc-js: The server transmits some error messages thrown by method handlers to the client in status messages (<1.13.6) - GHSA-f596-whhp-79r4
2 vulnerabilities (1 high, 1 low)
```

### Saída real da tentativa local do Firebase Emulator
```text
i  emulators: Shutting down emulators.
Error: Could not spawn `java -version`. Please make sure Java is installed and on your system PATH.
```

---

## 5. Testes Não Executados (Com Justificativa Técnica)

1. **Execução real de `tests/firestore.rules.emulator.test.ts` no Firebase Emulator neste container**:
   - **Motivo**: o ambiente sandbox atual não possui JVM (`java: not found`).
   - **Mitigação implementada**: `firebase.json`, a suíte real em `@firebase/rules-unit-testing` e o job `security-rules-and-contracts` com `actions/setup-java@v4` (Temurin Java 21) em `.github/workflows/ci.yml` estão prontos e compilam sem erros de TypeScript.
2. **Testes E2E em navegador real (Playwright/Cypress) e testes visuais multi-viewport (320px–1920px)**:
   - **Motivo**: não há navegador headless/Playwright configurado no ambiente atual. A acessibilidade (ARIA, `useAccessibleDialog`, focus trap, Escape, labels) e responsividade foram auditadas via inspeção estática de código e testes de lógica de navegação.
3. **Teste integrado real cross-repo (`Tem-d-tudo` -> Firebase real -> `gestao-tem-de-tudo`)**:
   - **Motivo**: o repositório `Tem-d-tudo` não está presente neste workspace e a auditoria proíbe alterar/testar contra produção.
4. **Geração de proposta em PDF**:
   - **Motivo / Lacuna funcional identificada**: o ERP `gestao-tem-de-tudo` não possui módulo de geração de PDF de proposta (opera com resumo estruturado para WhatsApp e exportação CSV). Registrado como lacuna funcional conhecida, não simulada.
5. **Experiência 3D**:
   - **Motivo**: não aplicável ao ERP administrativo (`gestao-tem-de-tudo`); pertence ao site comercial `Tem-d-tudo`.
6. **Configuração Vercel**:
   - **Motivo**: não aplicável conforme escopo confirmado (CI/CD direcionado para GitHub Actions + Vite + Firebase; nenhum `vercel.json` presente no repositório).

---

## 6. Validações Pendentes com o Repositório `Tem-d-tudo`

Antes de liberar ambos os sistemas em produção conjunta, validar no repositório `Tem-d-tudo`:
1. Confirmar que o formulário do site grava em `solicitacoes_orcamento/{COT-YYYYMMDD-XXXXXX}` (ou envia `status: 'pendente'`, `origin: 'site_landing'` e ao menos um campo de peça: `peca_solicitada`, `items`, `itens`, `peca` ou `descricao`) e **nunca** envia campos internos bloqueados (`preco_final`, `precos_itens`, `condicoes_pagamento`, `version`, `lastMutationId`, etc.).
2. Confirmar que o site usa `where('stock', '>=', 0)` ao listar `/products` e não depende de `costPrice`.
3. Confirmar que o site não possui referência ou link para `/admin.html`.
4. Executar o teste ponta a ponta real em projeto Firebase de homologação (staging) criando um pedido real no site `Tem-d-tudo` e concluindo a venda no ERP `gestao-tem-de-tudo`.

---

## 7. Riscos Residuais

1. **Exposição temporária de `costPrice` em `/products/{productId}`**: enquanto as novas regras com `/product_internal_costs/{productId}` não forem publicadas e o cliente ERP migrado para gravar `costPrice` exclusivamente nessa coleção, qualquer documento em `/products` que contenha `costPrice` permanecerá legível por visitantes públicos da loja.
2. **Listagem restrita ao admin principal (`isBootstrappedAdmin()`)**: as regras `allow list` de `orders`, `solicitacoes_orcamento`, `stock_operations`, `erp_backups` e `product_internal_costs` utilizam `isBootstrappedAdmin()` (e não `exists(/admins/uid)`) para respeitar o limite de segurança/custo do Firestore contra consultas `exists()` dentro de `allow list`. Caso administradores secundários sejam cadastrados em `/admins/{uid}`, eles conseguirão `get`/`create`/`update`, mas precisarão de custom claims (via backend/Admin SDK) para executar `list`.
3. **Abuso / Spam em criação anônima de orçamentos**: regras Firestore mitigam campos forjados, documentos vazios, IDs malformados e inflação de mapas/arrays, porém **não aplicam rate limiting por IP nem CAPTCHA**. Recomenda-se habilitar Firebase App Check (reCAPTCHA Enterprise) antes de tráfego público intenso.
4. **Vulnerabilidade transitiva `@grpc/grpc-js@1.9.16`**: relatada pelo `bun audit` via `@firebase/firestore-compat > @firebase/firestore`. Como o ERP é uma SPA de navegador (usa transporte WebChannel/HTTP, não servidor gRPC Node), o risco explorável no navegador é baixo, mas deve ser acompanhado em futuras atualizações do SDK `firebase`.
5. **Dependências não utilizadas em `package.json`**: `@google/genai`, `express` e `dotenv` não são importados em `src/`; mantidos para não interferir no template do ambiente, mas candidatos à remoção em repositório de produção dedicado.
6. **Tamanho de chunks**: `index-*.js` (`544.99 kB` / `111.24 kB` gzip) e `vendor-firebase-*.js` (`571.37 kB` / `171.79 kB` gzip) superam o aviso padrão de `500 kB` minificado; recomenda-se lazy loading (`React.lazy`) das abas administrativas secundárias (`ContractMigrationView`, `SettingsBackupsView`, `EventLogView`) em próxima iteração.

---

## 8. Dependências Externas

- **Firebase Authentication** (provedor Google com verificação de e-mail obrigatória `email_verified == true` e conta administrativa `gabriel.gold1709@gmail.com`).
- **Cloud Firestore** (banco `ai-studio-mangueirasengenh-32e9732f-8e30-4eaf-bc45-b518026cd7f1`).
- **GitHub Actions Runner** com Node.js 22 e Java 21 (Temurin) para execução obrigatória do Firebase Emulator.
- **WhatsApp Web / App (`https://wa.me/...`)** para abertura assistida da mensagem comercial (confirmação de envio estritamente manual pelo operador).
- **Repositório `Tem-d-tudo`** operando sobre o contrato documentado em `CONTRATO_CANONICO_TEM_D_TUDO.md`.

---

## 9. Checklist de Publicação em Produção

- [x] Arquivo legado `public/admin.html` removido e ausente em `dist/`
- [x] `npm run lint` (`tsc --noEmit`) com 0 erros
- [x] `npm test` com 53/53 testes aprovados (incluindo fluxo E2E de 12 etapas)
- [x] `npm run test:rules:lint` com 0 erros e 0 avisos
- [x] `npm run build` concluído sem erros
- [x] Pipeline bloqueante `.github/workflows/ci.yml` criado sem exposição de segredos
- [ ] **Executar CI no GitHub Actions com Java 21** e confirmar aprovação de `tests/firestore.rules.emulator.test.ts` no Firebase Emulator real
- [ ] **Autorizar explicitamente e publicar `firestore.rules`** no projeto Firebase (somente após revisão humana das regras)
- [ ] **Migrar `costPrice`** dos documentos de `/products` para `/product_internal_costs/{productId}` após o deploy das regras
- [ ] **Habilitar Firebase App Check** para proteção anti-spam/rate-limit no formulário público do site
- [ ] **Executar teste integrado real** entre `Tem-d-tudo` e `gestao-tem-de-tudo` em ambiente de homologação
- [ ] Validar manualmente em dispositivos reais (mobile 360px, tablet e desktop) após deploy de homologação
