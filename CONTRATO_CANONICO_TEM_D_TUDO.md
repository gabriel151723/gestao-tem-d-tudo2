# Contrato Técnico Canônico v2 — Adequação do Repositório `Tem-d-tudo`

**Projeto Integrado**: `Tem-d-tudo` (Loja Pública / Landing Page) ↔ `gestao-tem-de-tudo` (ERP Administrativo)  
**Firebase Project ID**: `amazing-descent-8bvhw`  
**Firestore Database ID**: `ai-studio-mangueirasengenh-32e9732f-8e30-4eaf-bc45-b518026cd7f1`  
**Versão do Contrato (`schemaVersion`)**: `2`

---

## 1. Arquitetura e Fonte Única de Verdade

1. **Coleção Canônica Principal**: `solicitacoes_orcamento/{canonicalId}`
2. **Coleção Espelho (Compatibilidade Legada)**: `orders/{canonicalId}`
   - Gerenciada **exclusivamente pelo ERP** via transação atômica com o **mesmo `canonicalId`**.
   - **Ação obrigatória no `Tem-d-tudo`**: remover qualquer escrita duplicada que crie um segundo documento independente em `orders` com ID aleatório (`#PED-...`).
3. **ID Canônico Determinístico**:
   - Formato: `COT-YYYYMMDD-XXXXXX` (compatível com `^[a-zA-Z0-9_-]{1,128}$`).
   - Protocolo exibido ao cliente: `#COT-YYYYMMDD-XXXXXX`.
   - Utilizar `setDoc(doc(db, 'solicitacoes_orcamento', canonicalId), payload)` (idempotente em caso de clique duplo ou retry de rede).
4. **Sincronização entre Aplicações em Origens Diferentes**:
   - **Proibido** depender de `BroadcastChannel` para comunicação entre `Tem-d-tudo` e `gestao-tem-de-tudo`. Toda comunicação ocorre exclusivamente via Firestore.

---

## 2. Máquina de Estados Comercial (8 Etapas Explícitas)

| `canonicalStatus` | Rótulo Comercial | Projeção `status` (`solicitacoes_orcamento`) | Projeção `status` (`orders`) | Terminal? |
| :--- | :--- | :--- | :--- | :---: |
| `novo_pedido` | Novo pedido | `pendente` | `Pendente de Análise` | Não |
| `em_analise` | Em análise | `pendente` | `Pendente de Análise` | Não |
| `proposta_preparada` | Proposta preparada | `pendente` | `Pendente de Análise` | Não |
| `proposta_disponibilizada` | Proposta disponibilizada | `respondido` | `Orçamento Respondido no WhatsApp` | Não |
| `proposta_enviada_confirmada` | Proposta enviada e confirmada pelo operador | `respondido` | `Orçamento Respondido no WhatsApp` | Não |
| `aguardando_cliente` | Aguardando cliente | `respondido` | `Orçamento Respondido no WhatsApp` | Não |
| `venda_concluida` | Venda concluída | `fechado` | `Venda Concluída` | Sim |
| `cancelado` | Cancelado | `cancelado` | `Cancelado` | Sim |

### Transições Privilegiadas (Somente Admin com Motivo + Auditoria)
- Cancelar após proposta preparada/disponibilizada/enviada ou em negociação (`proposta_*` / `aguardando_cliente` → `cancelado`).
- Concluir venda direta sem confirmação prévia de envio (`novo_pedido` / `em_analise` / `proposta_preparada` / `proposta_disponibilizada` → `venda_concluida`).
- Reabrir pedido terminal (`venda_concluida` → `em_analise` ou `cancelado` → `em_analise`).

---

## 3. Tipos TypeScript Compartilhados (Copiar para `Tem-d-tudo`)

```ts
export const CANONICAL_SCHEMA_VERSION = 2;

export type CanonicalQuoteStatus =
  | 'novo_pedido'
  | 'em_analise'
  | 'proposta_preparada'
  | 'proposta_disponibilizada'
  | 'proposta_enviada_confirmada'
  | 'aguardando_cliente'
  | 'venda_concluida'
  | 'cancelado';

export interface CanonicalSiteCreatePayload {
  id: string;
  canonicalId: string;
  protocol: string;
  protocolo: string;
  schemaVersion: 2;
  version: 1;
  origin: 'site_landing';
  origem: 'site_landing';
  canonicalStatus: 'novo_pedido';
  legacyStatus: 'pendente';
  status: 'pendente';
  customer: {
    name: string;
    phone: string;
    phoneNormalized55: string;
    email?: string;
    cityState: string;
  };
  vehicle: {
    summary: string;
    model?: string;
    year?: string;
    licensePlate?: string;
    chassis?: string;
  };
  items: Array<{
    sku: string;
    name: string;
    quantity: number;
    unitPrice: 0;
    catalogProductId?: string;
    catalogSku?: string;
  }>;
  itemsCount: number;
  catalogLinks: Array<{
    productId: string;
    sku: string;
    itemName: string;
    quantity: number;
  }>;
  // Aliases de retrocompatibilidade v1
  nome_cliente: string;
  whatsapp: string;
  cidade: string;
  dados_veiculo: string;
  peca_solicitada: string;
  observacoes?: string;
  createdAt: string;
  createdAtMs: number;
  updatedAt: string;
  updatedAtMs: number;
  data_criacao: string;
  timestamp_ms: number;
}

export function generateCanonicalQuoteId(now: Date = new Date()): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `COT-${yyyy}${mm}${dd}-${rand}`;
}
```

---

## 4. Payload Exato de Criação Pública (`solicitacoes_orcamento/{canonicalId}`)

```json
{
  "id": "COT-20261129-A9F2K1",
  "canonicalId": "COT-20261129-A9F2K1",
  "protocol": "#COT-20261129-A9F2K1",
  "protocolo": "#COT-20261129-A9F2K1",
  "schemaVersion": 2,
  "version": 1,
  "origin": "site_landing",
  "origem": "site_landing",
  "canonicalStatus": "novo_pedido",
  "legacyStatus": "pendente",
  "status": "pendente",
  "customer": {
    "name": "Transportadora Exemplo LTDA",
    "phone": "(11) 99999-9999",
    "phoneNormalized55": "5511999999999",
    "cityState": "São Paulo / SP"
  },
  "vehicle": {
    "summary": "Scania R440 · Ano 2019 · Placa ABC1D23",
    "model": "Scania R440",
    "year": "2019",
    "licensePlate": "ABC1D23"
  },
  "items": [
    {
      "sku": "01",
      "name": "Mangueira Hidráulica Alta Pressão",
      "quantity": 2,
      "unitPrice": 0,
      "catalogProductId": "01",
      "catalogSku": "01"
    }
  ],
  "itemsCount": 2,
  "catalogLinks": [
    {
      "productId": "01",
      "sku": "01",
      "itemName": "Mangueira Hidráulica Alta Pressão",
      "quantity": 2
    }
  ],
  "nome_cliente": "Transportadora Exemplo LTDA",
  "whatsapp": "(11) 99999-9999",
  "cidade": "São Paulo / SP",
  "dados_veiculo": "Scania R440 · Ano 2019 · Placa ABC1D23",
  "peca_solicitada": "Mangueira Hidráulica Alta Pressão",
  "createdAt": "2026-11-29T12:30:00.000Z",
  "createdAtMs": 1795869000000,
  "updatedAt": "2026-11-29T12:30:00.000Z",
  "updatedAtMs": 1795869000000,
  "data_criacao": "2026-11-29T12:30:00.000Z",
  "timestamp_ms": 1795869000000
}
```

---

## 5. Regras de Segurança (`firestore.rules`) e Campos Proibidos na Criação Pública

Visitantes anônimos do site `Tem-d-tudo`:
- **PODEM** executar `create` em `solicitacoes_orcamento/{canonicalId}` **somente** quando:
  - `canonicalId` obedece `^[a-zA-Z0-9_-]{1,128}$`
  - `status == 'pendente'`
  - `canonicalStatus == 'novo_pedido'` (ou omitido em clientes v1 legados)
  - `items.size() <= 100` e `catalogLinks.size() <= 100`
- **NÃO PODEM** enviar campos financeiros ou administrativos:
  - `custo_fornecedor`, `margem_lucro`, `preco_final`, `proposal`
  - `frete`, `freightCost`, `desconto`, `desconto_percentual`, `discountPercent`
  - `estoque_baixado`, `stockDeducted`
  - `changeHistory`, `migrationMeta`, `syncMeta`, `recognizedDuplicateIds`
- **NÃO PODEM** executar `get`, `list`, `update` ou `delete` em `solicitacoes_orcamento` ou `orders`.

---

## 6. Checklist de Adequação no Repositório `Tem-d-tudo`

1. **Remover escrita dupla**: parar de gravar simultaneamente em `orders` e `solicitacoes_orcamento`. Gravar apenas em `solicitacoes_orcamento/{canonicalId}`.
2. **Adotar ID determinístico idempotente**: gerar `canonicalId = generateCanonicalQuoteId()` antes do envio e usar `setDoc` (se o usuário clicar duas vezes ou houver retry de rede, o mesmo ID evita duplicidade).
3. **Vincular peças do catálogo**: quando o item vier do catálogo (`products`), preencher `catalogProductId` e `catalogSku` em `items[]` e replicar em `catalogLinks[]` para habilitar baixa automática e idempotente de estoque no ERP.
4. **Preservar compatibilidade de leitura do catálogo (`products`)**: suportar tanto códigos sequenciais (`01`, `02`, ...) quanto códigos legados alfanuméricos, e todos os 14 sistemas automotivos cadastrados no ERP.
5. **Remover qualquer `BroadcastChannel`** de sincronização entre loja e ERP.
6. **Validar com as `firestore.rules` unificadas** publicadas neste projeto (`amazing-descent-8bvhw`), garantindo que criações públicas sem campos financeiros sejam aceitas e tentativas com campos financeiros ou status diferentes de `novo_pedido`/`pendente` sejam rejeitadas.
