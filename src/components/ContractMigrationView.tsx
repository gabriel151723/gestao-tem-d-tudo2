import React, { useMemo, useState } from 'react';
import {
  GitCompareArrows,
  ShieldCheck,
  Database,
  RefreshCw,
  RotateCcw,
  Eye,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Download,
  FileCode2,
  X,
  Layers,
  Lock,
  ArrowRight,
  Loader2,
} from 'lucide-react';
import {
  CANONICAL_QUOTE_STATUSES,
  CANONICAL_STATUS_METADATA,
  ALLOWED_STATUS_TRANSITIONS,
  TEM_D_TUDO_CONTRACT_JSON,
  TEM_D_TUDO_TECHNICAL_CONTRACT_MD,
  type MigrationInventoryItem,
  type MigrationInventoryReport,
  buildMigratedCanonicalDocument,
  serializeCanonicalToSolicitacaoDoc,
} from '../erp/canonicalContract';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

interface ContractMigrationViewProps {
  inventory: MigrationInventoryReport;
  rawSolicitacoes: Array<{ docId: string; raw: Record<string, unknown> }>;
  rawOrders: Array<{ docId: string; raw: Record<string, unknown> }>;
  busyDocId: string | null;
  actionFeedback: { type: 'success' | 'error' | 'info'; message: string } | null;
  onDismissFeedback?: () => void;
  onMigrateSingle: (item: MigrationInventoryItem) => Promise<void>;
  onMigrateAllLegacy: () => Promise<void>;
  onRollbackSingle: (canonicalId: string) => Promise<void>;
  onRecoverMirror: (canonicalId: string) => Promise<void>;
}

type FilterMode =
  | 'all'
  | 'legacy'
  | 'duplicates'
  | 'pending_recovery'
  | 'reversible';

export const ContractMigrationView: React.FC<ContractMigrationViewProps> = ({
  inventory,
  rawSolicitacoes,
  rawOrders,
  busyDocId,
  actionFeedback,
  onDismissFeedback,
  onMigrateSingle,
  onMigrateAllLegacy,
  onRollbackSingle,
  onRecoverMirror,
}) => {
  const [subTab, setSubTab] = useState<'inventory' | 'contract'>('inventory');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [confirmBatchOpen, setConfirmBatchOpen] = useState<boolean>(false);
  const [previewItem, setPreviewItem] = useState<MigrationInventoryItem | null>(
    null
  );
  const [copiedType, setCopiedType] = useState<'md' | 'json' | null>(null);
  const previewDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: Boolean(previewItem),
    onClose: () => setPreviewItem(null),
  });

  const rawByKey = useMemo(() => {
    const map = new Map<string, Record<string, unknown>>();
    for (const s of rawSolicitacoes) {
      map.set(`solicitacoes_orcamento:${s.docId}`, s.raw);
    }
    for (const o of rawOrders) {
      map.set(`orders:${o.docId}`, o.raw);
    }
    return map;
  }, [rawSolicitacoes, rawOrders]);

  const filteredItems = useMemo(() => {
    return inventory.items.filter((item) => {
      if (filterMode === 'legacy') {
        return (
          item.classification === 'legacy_solicitacao_v1' ||
          item.classification === 'standalone_legacy_order'
        );
      }
      if (filterMode === 'duplicates') {
        return (
          item.classification === 'recognized_duplicate_order' ||
          item.recognizedDuplicateIds.length > 0
        );
      }
      if (filterMode === 'pending_recovery') {
        return item.mirrorStatus === 'pending_recovery';
      }
      if (filterMode === 'reversible') {
        return item.canRollback;
      }
      return true;
    });
  }, [inventory.items, filterMode]);

  const migratableCount = useMemo(
    () => inventory.items.filter((it) => it.canMigrate).length,
    [inventory.items]
  );

  const previewPayload = useMemo(() => {
    if (!previewItem) return null;
    const rawDoc =
      rawByKey.get(`${previewItem.sourceCollection}:${previewItem.docId}`) || {};
    const migratedRecord = buildMigratedCanonicalDocument(
      previewItem.docId,
      rawDoc,
      previewItem.sourceCollection,
      { uid: 'dry-run', email: 'admin@temdetudo' },
      previewItem.recognizedDuplicateIds
    );
    const serialized = serializeCanonicalToSolicitacaoDoc(migratedRecord);
    return {
      before: rawDoc,
      after: serialized,
    };
  }, [previewItem, rawByKey]);

  const legacyStatusEntries = useMemo(
    () =>
      Object.entries(inventory.legacyStatusBreakdown).sort((a, b) => b[1] - a[1]),
    [inventory.legacyStatusBreakdown]
  );

  const handleCopyText = async (content: string, type: 'md' | 'json') => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedType(type);
      setTimeout(() => setCopiedType(null), 3000);
    } catch {
      setCopiedType(null);
    }
  };

  const handleDownloadContractMd = () => {
    const blob = new Blob([TEM_D_TUDO_TECHNICAL_CONTRACT_MD], {
      type: 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'CONTRATO_CANONICO_TEM_D_TUDO.md';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const renderClassificationLabel = (
    classification: MigrationInventoryItem['classification']
  ) => {
    switch (classification) {
      case 'canonical_v2':
        return (
          <span className="text-xs font-semibold text-emerald-400">
            Canônico v2
          </span>
        );
      case 'legacy_solicitacao_v1':
        return (
          <span className="text-xs font-semibold text-orange-400">
            Legado v1 (Solicitação)
          </span>
        );
      case 'standalone_legacy_order':
        return (
          <span className="text-xs font-semibold text-amber-400">
            Legado v1 (Order Avulsa)
          </span>
        );
      case 'recognized_duplicate_order':
        return (
          <span className="text-xs font-semibold text-sky-400">
            Duplicado Reconhecido (Preservado)
          </span>
        );
    }
  };

  const renderMirrorStatus = (status: MigrationInventoryItem['mirrorStatus']) => {
    if (status === 'synced') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-mono text-emerald-400">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>Sincronizado</span>
        </span>
      );
    }
    if (status === 'pending_recovery') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-mono text-rose-400 font-semibold">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>Pendente Recup.</span>
        </span>
      );
    }
    return (
      <span className="text-xs font-mono text-slate-400">Sem espelho v2</span>
    );
  };

  return (
    <div className="space-y-6" data-testid="contract-migration-view">
      {/* Cabeçalho e Navegação Interna */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono text-orange-400">
            <GitCompareArrows className="w-4 h-4 shrink-0" />
            <span>CONTRATO CANÔNICO V2 &middot; SINCRONIZAÇÃO SITE ↔ ERP</span>
          </div>
          <h3 className="text-base font-bold text-white">
            Inventário de Estruturas, Migração Reversível e Especificação{' '}
            <code className="font-mono text-orange-400">Tem-d-tudo</code>
          </h3>
          <p className="text-xs text-slate-400">
            Fonte canônica única em{' '}
            <code className="font-mono text-slate-200">
              solicitacoes_orcamento/&#123;canonicalId&#125;
            </code>{' '}
            com espelho determinístico em{' '}
            <code className="font-mono text-slate-200">
              orders/&#123;canonicalId&#125;
            </code>
            .
          </p>
        </div>

        <div className="flex items-center gap-1.5 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg shrink-0">
          <button
            type="button"
            data-testid="subtab-inventory"
            onClick={() => setSubTab('inventory')}
            className={`px-3.5 py-2 rounded-md text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              subTab === 'inventory'
                ? 'bg-orange-500 text-slate-950 font-bold'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Database className="w-3.5 h-3.5 shrink-0" />
            <span>Inventário &amp; Migração ({inventory.items.length})</span>
          </button>
          <button
            type="button"
            data-testid="subtab-contract"
            onClick={() => setSubTab('contract')}
            className={`px-3.5 py-2 rounded-md text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              subTab === 'contract'
                ? 'bg-orange-500 text-slate-950 font-bold'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5 shrink-0" />
            <span>Contrato Técnico Tem-d-tudo</span>
          </button>
        </div>
      </div>

      {/* Feedback de Ação */}
      {actionFeedback && (
        <div
          role="status"
          data-testid="migration-action-feedback"
          className={`rounded-xl px-4 py-3 border flex items-center justify-between gap-3 text-xs ${
            actionFeedback.type === 'success'
              ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-100'
              : actionFeedback.type === 'error'
              ? 'bg-rose-950/70 border-rose-500/40 text-rose-100'
              : 'bg-sky-950/70 border-sky-500/40 text-sky-100'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{actionFeedback.message}</span>
          </div>
          {onDismissFeedback && (
            <button
              type="button"
              onClick={onDismissFeedback}
              aria-label="Fechar aviso"
              className="p-1 text-slate-300 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {subTab === 'inventory' ? (
        <div className="space-y-5">
          {/* Aviso Explícito de Segurança Não-Destrutiva */}
          <div className="bg-[#111827] border border-emerald-500/30 rounded-xl px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div className="text-xs text-slate-300 space-y-0.5">
                <p className="font-bold text-white">
                  Garantia de Migração Não-Destrutiva e Reversível
                </p>
                <p>
                  Nenhuma exclusão ou alteração destrutiva automática é executada
                  no Firestore. Cada migração grava integralmente o documento
                  original em{' '}
                  <code className="font-mono text-emerald-300">
                    migrationMeta.legacySnapshot
                  </code>
                  , permitindo Rollback imediato a qualquer momento.
                </p>
              </div>
            </div>
          </div>

          {/* KPI Strip do Inventário */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
              <span className="text-xs text-slate-400 font-medium">
                Canônicos v2
              </span>
              <div className="text-2xl font-bold font-mono text-emerald-400 tabular-nums">
                {inventory.summary.canonicalV2Count}
              </div>
              <span className="text-[11px] text-slate-500">
                de {inventory.summary.totalSolicitacoes} solicitações
              </span>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
              <span className="text-xs text-slate-400 font-medium">
                Legados v1 (A Migrar)
              </span>
              <div className="text-2xl font-bold font-mono text-orange-400 tabular-nums">
                {inventory.summary.legacyV1Count +
                  inventory.summary.standaloneLegacyOrdersCount}
              </div>
              <span className="text-[11px] text-slate-500 tabular-nums">
                {inventory.summary.legacyV1Count} sol. &middot;{' '}
                {inventory.summary.standaloneLegacyOrdersCount} orders avulsas
              </span>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
              <span className="text-xs text-slate-400 font-medium">
                Duplicados Reconhecidos
              </span>
              <div className="text-2xl font-bold font-mono text-sky-400 tabular-nums">
                {inventory.summary.recognizedDuplicatesCount}
              </div>
              <span className="text-[11px] text-slate-500">
                Vinculados sem exclusão
              </span>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
              <span className="text-xs text-slate-400 font-medium">
                Espelhos Pendentes
              </span>
              <div className="text-2xl font-bold font-mono text-rose-400 tabular-nums">
                {inventory.summary.pendingRecoveryCount}
              </div>
              <span className="text-[11px] text-slate-500">
                Prontos p/ reconciliação
              </span>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
              <span className="text-xs text-slate-400 font-medium">
                Reversíveis (Snapshot)
              </span>
              <div className="text-2xl font-bold font-mono text-white tabular-nums">
                {inventory.summary.reversibleMigratedCount}
              </div>
              <span className="text-[11px] text-slate-500">
                Com rollback disponível
              </span>
            </div>
          </div>

          {/* Comparativo Lado a Lado: Estruturas Antigas vs Contrato Canônico v2 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-orange-400" />
                  <span>Estruturas Antigas Encontradas (Status Legado)</span>
                </h4>
                <span className="text-xs font-mono text-slate-400 tabular-nums">
                  {inventory.summary.totalSolicitacoes +
                    inventory.summary.totalOrders}{' '}
                  docs lidos
                </span>
              </div>

              {legacyStatusEntries.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">
                  Nenhum documento encontrado nas coleções até o momento.
                </p>
              ) : (
                <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg bg-[#0B0F17]">
                  {legacyStatusEntries.map(([legacyStatus, count]) => (
                    <div
                      key={legacyStatus}
                      className="px-4 py-2.5 flex items-center justify-between text-xs"
                    >
                      <code className="font-mono text-slate-200">
                        {legacyStatus}
                      </code>
                      <span className="font-mono font-bold text-orange-400 tabular-nums">
                        {count} {count === 1 ? 'registro' : 'registros'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <GitCompareArrows className="w-4 h-4 text-emerald-400" />
                  <span>Projeção no Contrato Canônico v2 (8 Etapas)</span>
                </h4>
                <span className="text-xs font-mono text-emerald-400">
                  Mapeamento Lossless
                </span>
              </div>

              <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg bg-[#0B0F17]">
                {CANONICAL_QUOTE_STATUSES.map((code) => {
                  const meta = CANONICAL_STATUS_METADATA[code];
                  const count = inventory.canonicalStatusBreakdown[code] || 0;
                  return (
                    <div
                      key={code}
                      className="px-4 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <code className="font-mono text-[11px] text-slate-400 shrink-0">
                          {code}
                        </code>
                        <span className="text-slate-600">&middot;</span>
                        <span className="text-slate-200 truncate">
                          {meta.label}
                        </span>
                      </div>
                      <span
                        className={`font-mono font-bold tabular-nums shrink-0 ${
                          count > 0 ? 'text-emerald-400' : 'text-slate-500'
                        }`}
                      >
                        {count}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Barra de Filtros e Ação Assistida em Lote */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
                {(
                  [
                    ['all', `Todos (${inventory.items.length})`],
                    [
                      'legacy',
                      `Legados v1 (${
                        inventory.summary.legacyV1Count +
                        inventory.summary.standaloneLegacyOrdersCount
                      })`,
                    ],
                    [
                      'duplicates',
                      `Duplicados (${inventory.summary.recognizedDuplicatesCount})`,
                    ],
                    [
                      'pending_recovery',
                      `Espelho Pendente (${inventory.summary.pendingRecoveryCount})`,
                    ],
                    [
                      'reversible',
                      `Com Rollback (${inventory.summary.reversibleMigratedCount})`,
                    ],
                  ] as Array<[FilterMode, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilterMode(key)}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      filterMode === key
                        ? 'bg-orange-500 text-slate-950 font-bold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {confirmBatchOpen ? (
                  <div className="flex items-center gap-2 bg-orange-950/60 border border-orange-500/50 rounded-lg px-3 py-1.5">
                    <span className="text-xs text-orange-100 font-medium">
                      Confirmar migração reversível de {migratableCount}{' '}
                      documento(s)?
                    </span>
                    <button
                      type="button"
                      data-testid="confirm-batch-migrate-btn"
                      disabled={busyDocId !== null}
                      onClick={async () => {
                        setConfirmBatchOpen(false);
                        await onMigrateAllLegacy();
                      }}
                      className="px-3 py-1 rounded-md bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs cursor-pointer"
                    >
                      Executar Agora
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmBatchOpen(false)}
                      className="px-2.5 py-1 rounded-md bg-slate-800 text-slate-300 hover:text-white text-xs cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="open-batch-migrate-btn"
                    disabled={migratableCount === 0 || busyDocId !== null}
                    onClick={() => setConfirmBatchOpen(true)}
                    className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-slate-950 font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    {busyDocId === '__BATCH__' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>
                      Migrar Legados p/ Canônico v2 ({migratableCount})
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* Tabela de Documentos do Inventário */}
            <div className="overflow-x-auto border border-slate-800 rounded-lg bg-[#0B0F17]">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] font-mono text-slate-400 uppercase">
                    <th className="py-3 px-4">Protocolo / ID</th>
                    <th className="py-3 px-4">Coleção &amp; Cliente</th>
                    <th className="py-3 px-4">Schema</th>
                    <th className="py-3 px-4">Legado → Canônico</th>
                    <th className="py-3 px-4">Espelho orders</th>
                    <th className="py-3 px-4">Duplicados</th>
                    <th className="py-3 px-4 text-right">Ações Assistidas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 text-xs">
                  {filteredItems.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="py-10 px-4 text-center text-slate-400"
                      >
                        Nenhum documento encontrado para o filtro selecionado.
                      </td>
                    </tr>
                  ) : (
                    filteredItems.map((item) => {
                      const isRowBusy =
                        busyDocId === item.docId ||
                        busyDocId === item.canonicalId ||
                        busyDocId === '__BATCH__';

                      return (
                        <tr
                          key={`${item.sourceCollection}:${item.docId}`}
                          className="hover:bg-slate-900/60 transition-colors"
                        >
                          <td className="py-3 px-4 align-top">
                            <div className="font-mono font-bold text-orange-400">
                              {item.protocol}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500">
                              {item.docId}
                            </div>
                          </td>
                          <td className="py-3 px-4 align-top">
                            <div className="font-semibold text-white">
                              {item.customerName}
                            </div>
                            <div className="text-[11px] font-mono text-slate-400">
                              {item.sourceCollection} &middot;{' '}
                              {renderClassificationLabel(item.classification)}
                            </div>
                          </td>
                          <td className="py-3 px-4 align-top font-mono tabular-nums">
                            <span
                              className={
                                item.currentSchemaVersion >= 2
                                  ? 'text-emerald-400 font-bold'
                                  : 'text-orange-400 font-bold'
                              }
                            >
                              v{item.currentSchemaVersion}
                            </span>
                            {item.missingCanonicalFields.length > 0 && (
                              <div className="text-[10px] text-slate-500">
                                -{item.missingCanonicalFields.length} campos v2
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 align-top">
                            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                              <span className="text-slate-400">
                                {item.currentRawStatus}
                              </span>
                              <ArrowRight className="w-3 h-3 text-slate-600 shrink-0" />
                              <span className="text-emerald-400 font-semibold">
                                {
                                  CANONICAL_STATUS_METADATA[
                                    item.targetCanonicalStatus
                                  ].shortLabel
                                }
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-4 align-top">
                            {renderMirrorStatus(item.mirrorStatus)}
                          </td>
                          <td className="py-3 px-4 align-top font-mono text-[11px]">
                            {item.recognizedDuplicateIds.length > 0 ? (
                              <span className="text-sky-400">
                                {item.recognizedDuplicateIds.join(', ')}
                              </span>
                            ) : (
                              <span className="text-slate-600">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 align-top">
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setPreviewItem(item)}
                                className="px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Eye className="w-3 h-3" />
                                <span>Dry-Run</span>
                              </button>

                              {item.canMigrate && (
                                <button
                                  type="button"
                                  disabled={isRowBusy}
                                  onClick={() => onMigrateSingle(item)}
                                  className="px-2.5 py-1.5 rounded-md bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-slate-950 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  {isRowBusy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <RefreshCw className="w-3 h-3" />
                                  )}
                                  <span>Migrar v2</span>
                                </button>
                              )}

                              {item.mirrorStatus === 'pending_recovery' && (
                                <button
                                  type="button"
                                  disabled={isRowBusy}
                                  onClick={() =>
                                    onRecoverMirror(item.canonicalId)
                                  }
                                  className="px-2.5 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <RefreshCw className="w-3 h-3" />
                                  <span>Reconciliar Espelho</span>
                                </button>
                              )}

                              {item.canRollback && (
                                <button
                                  type="button"
                                  disabled={isRowBusy}
                                  onClick={() =>
                                    onRollbackSingle(item.canonicalId)
                                  }
                                  className="px-2.5 py-1.5 rounded-md bg-rose-950/70 hover:bg-rose-600 border border-rose-500/40 disabled:opacity-40 text-rose-200 hover:text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Rollback</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        /* ABA 2: CONTRATO TÉCNICO TEM-D-TUDO */
        <div className="space-y-5" data-testid="tem-d-tudo-contract-panel">
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <h4 className="text-sm font-bold text-white">
                Especificação Oficial para Adequação do Repositório{' '}
                <code className="font-mono text-orange-400">Tem-d-tudo</code>
              </h4>
              <p className="text-xs text-slate-400">
                Documento técnico versionado (também salvo na raiz em{' '}
                <code className="font-mono text-slate-200">
                  CONTRATO_CANONICO_TEM_D_TUDO.md
                </code>
                ) contendo o contrato de payload, IDs determinísticos, 8 estados
                e restrições de segurança das{' '}
                <code className="font-mono text-slate-200">firestore.rules</code>.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="copy-contract-md-btn"
                onClick={() =>
                  handleCopyText(TEM_D_TUDO_TECHNICAL_CONTRACT_MD, 'md')
                }
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedType === 'md' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-orange-400" />
                )}
                <span>
                  {copiedType === 'md' ? 'Markdown Copiado!' : 'Copiar (.MD)'}
                </span>
              </button>

              <button
                type="button"
                data-testid="copy-contract-json-btn"
                onClick={() =>
                  handleCopyText(
                    JSON.stringify(TEM_D_TUDO_CONTRACT_JSON, null, 2),
                    'json'
                  )
                }
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedType === 'json' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-sky-400" />
                )}
                <span>
                  {copiedType === 'json' ? 'JSON Copiado!' : 'Copiar JSON'}
                </span>
              </button>

              <button
                type="button"
                data-testid="download-contract-md-btn"
                onClick={handleDownloadContractMd}
                className="px-3.5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar CONTRATO_CANONICO_TEM_D_TUDO.md</span>
              </button>
            </div>
          </div>

          {/* Matriz da Máquina de Estados (8 Etapas e Governança) */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
            <h4 className="text-sm font-bold text-white">
              Matriz da Máquina de Estados Comercial (8 Etapas + Governança)
            </h4>
            <div className="overflow-x-auto border border-slate-800 rounded-lg bg-[#0B0F17]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 font-mono text-[11px] text-slate-400 uppercase">
                    <th className="py-2.5 px-3.5">Estado Canônico</th>
                    <th className="py-2.5 px-3.5">Projeção Legada</th>
                    <th className="py-2.5 px-3.5">Transições Permitidas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {CANONICAL_QUOTE_STATUSES.map((code) => {
                    const meta = CANONICAL_STATUS_METADATA[code];
                    const rules = ALLOWED_STATUS_TRANSITIONS[code] || [];
                    return (
                      <tr key={code}>
                        <td className="py-2.5 px-3.5 align-top">
                          <div className="font-semibold text-white">
                            {meta.label}
                          </div>
                          <code className="font-mono text-[11px] text-orange-400">
                            {code}
                          </code>
                        </td>
                        <td className="py-2.5 px-3.5 align-top font-mono text-[11px] text-slate-400">
                          <div>solicitacoes: {meta.legacySolicitacaoStatus}</div>
                          <div>orders: {meta.legacyOrderStatus}</div>
                        </td>
                        <td className="py-2.5 px-3.5 align-top">
                          <div className="flex flex-wrap gap-2">
                            {rules.map((rule) => (
                              <span
                                key={rule.to}
                                className={`inline-flex items-center gap-1 font-mono text-[11px] ${
                                  rule.requiresAuthorization
                                    ? 'text-amber-400'
                                    : 'text-emerald-400'
                                }`}
                              >
                                {rule.requiresAuthorization && (
                                  <Lock className="w-3 h-3 shrink-0" />
                                )}
                                <span>
                                  {CANONICAL_STATUS_METADATA[rule.to].shortLabel}
                                </span>
                                <span className="text-slate-600">&middot;</span>
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                Transições marcadas com cadeado exigem autorização explícita de
                administrador e motivo obrigatório (mín. 5 caracteres) gravado
                em <code className="font-mono">changeHistory</code>.
              </span>
            </p>
          </div>

          {/* Especificação Markdown Completa */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-2.5">
            <h4 className="text-sm font-bold text-white">
              Contrato Técnico Completo (Markdown)
            </h4>
            <pre className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 text-xs font-mono text-slate-200 overflow-x-auto max-h-[520px] leading-relaxed whitespace-pre-wrap">
              {TEM_D_TUDO_TECHNICAL_CONTRACT_MD}
            </pre>
          </div>
        </div>
      )}

      {/* Modal de Pré-Visualização Dry-Run (Antes vs Depois) */}
      {previewItem && previewPayload && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="dry-run-preview-title"
          data-testid="dry-run-preview-modal"
          className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setPreviewItem(null);
            }
          }}
        >
          <div
            ref={previewDialogRef}
            tabIndex={-1}
            className="bg-[#111827] border border-slate-700 rounded-xl max-w-5xl w-full p-6 space-y-4 my-8 shadow-2xl focus:outline-none"
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-3">
              <div>
                <span className="text-xs font-mono text-orange-400">
                  PRÉ-VISUALIZAÇÃO DRY-RUN (NENHUMA ALTERAÇÃO GRAVADA)
                </span>
                <h4
                  id="dry-run-preview-title"
                  className="text-base font-bold text-white mt-0.5"
                >
                  {previewItem.protocol} &mdash; {previewItem.customerName}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                aria-label="Fechar pré-visualização"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-orange-400">
                  Estrutura Atual ({previewItem.sourceCollection}/
                  {previewItem.docId})
                </span>
                <pre className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 text-[11px] font-mono text-slate-300 overflow-auto max-h-96">
                  {JSON.stringify(previewPayload.before, null, 2)}
                </pre>
              </div>
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-emerald-400">
                  Estrutura Canônica v2 Destino (solicitacoes_orcamento/
                  {previewItem.canonicalId})
                </span>
                <pre className="bg-[#0B0F17] border border-emerald-500/30 rounded-lg p-3.5 text-[11px] font-mono text-emerald-100 overflow-auto max-h-96">
                  {JSON.stringify(previewPayload.after, null, 2)}
                </pre>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Fechar
              </button>
              {previewItem.canMigrate && (
                <button
                  type="button"
                  disabled={busyDocId !== null}
                  onClick={async () => {
                    const target = previewItem;
                    setPreviewItem(null);
                    await onMigrateSingle(target);
                  }}
                  className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Executar Migração Reversível</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
