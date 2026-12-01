# Estratégia de Backups Corporativos e Recuperação Segura — ERP Tem de Tudo Auto Peças

## 1. Visão Geral e Princípios

O ERP **gestao-tem-de-tudo** não considera `localStorage` um backup de produção. Todos os pontos de recuperação oficiais são armazenados de forma **independente do dispositivo** na coleção protegida `erp_backups` do Cloud Firestore, complementados por exportação e importação portável em arquivo `.JSON` versão 2 (`schemaVersion: 2`).

### Garantias Operacionais
- **Independência de dispositivo**: trocar de computador, limpar cache ou usar aba anônima não apaga os backups persistidos no Firestore.
- **Imutabilidade dos snapshots**: as regras de segurança (`firestore.rules`) bloqueiam alterações (`allow update: if false`) em snapshots já gravados; apenas administradores autenticados podem criar, listar ou remover backups expirados.
- **Integridade verificável**: todo snapshot v2 gera um checksum determinístico FNV-1a duplo (`fnv2-...`) sobre os registros normalizados de produtos e cotações canônicas. Arquivos alterados ou corrompidos são rejeitados automaticamente antes da restauração.
- **Sem duplicação de espelhos**: os orçamentos são consolidados pela chave canônica (`canonicalId`), evitando duplicidade entre `solicitacoes_orcamento` e o espelho `orders`.

---

## 2. Política de Armazenamento e Retenção

| Parâmetro | Política Adotada |
|---|---|
| Coleção Firestore | `/erp_backups/{backupId}` |
| Retenção automática | **14 dias** (`BACKUP_RETENTION_DAYS = 14`), com limpeza automática de snapshots vencidos ao listar/atualizar na nuvem |
| Tipos de snapshot | `daily` (diário automático), `manual` (sob demanda pelo operador), `pre_restore` (ponto de segurança automático antes de qualquer restauração) |
| Limite seguro por documento | `780 KB` (margem de segurança abaixo do limite de 1 MB do Firestore); bases maiores podem ser exportadas integralmente via `.JSON` v2 |
| Controle de acesso | Restrito a administradores verificados (`isAdmin()` / `isBootstrappedAdmin()`) em `firestore.rules` |
| Retrocompatibilidade | Arquivos `.JSON` v1 legados são aceitos na leitura e convertidos em memória para prévia segura antes de qualquer gravação |

---

## 3. Procedimento Seguro de Restauração

O assistente de restauração (aba **Configurações & Backups**) segue obrigatoriamente 4 etapas verificáveis:

1. **Validação e Prévia (Diff)**:
   - Verifica integridade do checksum (ou sinaliza formato legado v1).
   - Compara cada produto e orçamento do backup contra o estado atual persistido no Firestore, classificando cada item em:
     - **Novos a recriar** (`create_new`): ausentes no banco atual.
     - **Atualizações seguras** (`update_from_backup`): registro do backup mais recente que o banco atual.
     - **Conflitos — atual mais recente** (`conflict_live_newer`): versão ou timestamp atual no Firestore é superior ao backup.
     - **Idênticos ignorados** (`skip_identical`): nenhuma gravação necessária.
2. **Proteção de Dados Mais Recentes**:
   - Por padrão, todos os itens classificados como `conflict_live_newer` são **preservados automaticamente**.
   - Caso o administrador realmente deseje sobrescrever registros mais recentes, precisa marcar explicitamente a autorização **e digitar `SUBSTITUIR`** no campo de confirmação.
3. **Ponto de Segurança Pré-Restauração + Progresso Real**:
   - Antes de gravar o primeiro documento, o motor captura automaticamente um snapshot `pre_restore` do estado atual (persistido em `erp_backups` e retido em sessão como fallback).
   - Cada item é persistido sequencialmente com barra de progresso real (`processed / total`) e relatório individual de sucesso ou falha (nenhuma confirmação enganosa).
4. **Reversão (Rollback) em 1 Clique**:
   - Ao final da restauração, o relatório exibe o botão **Reverter Restauração (Rollback)**, que reaplica o ponto de segurança `pre_restore` capturado imediatamente antes da operação.

---

## 4. Verificação Contínua (Testes Automatizados)

A rotina de backup, integridade, retenção de 14 dias, detecção de conflitos, proteção de dados mais recentes, confirmação explícita de sobrescrita, falha parcial por item e reversão (rollback) é coberta pela suíte automatizada em `src/erp/mission06.navigationDashboardBackup.test.ts`.
