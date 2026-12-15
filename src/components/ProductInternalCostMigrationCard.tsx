import React, { useMemo, useState } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  Search,
  Copy,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Download,
  Lock,
  ChevronDown,
  ChevronUp,
  Database,
} from 'lucide-react';
import { db, type User } from '../firebase';
import {
  auditProductInternalCostIsolation,
  createFirestoreProductCostMigrationAdapter,
  executeStage1CopyLegacyCostsToPrivate,
  executeStage2StripLegacyCostFromPublicProducts,
  type ProductCostAuditItem,
  type ProductCostIsolationAuditReport,
  type ProductCostMigrationBackupSnapshot,
  type Stage1MigrationResult,
  type Stage2CleanupResult,
} from '../erp/productInternalCostMigration';
import {
  evaluateStage2ButtonState,
  type MigrationUiAction,
} from '../erp/productInternalCostMigrationUi';

export interface ProductInternalCostMigrationCardProps {
  currentUser: User | null;
  onAuditEvent?: (event: {
    action: string;
    description: string;
    delta?: string;
    reference?: string;
  }) => void;
}

interface ProgressLogItem {
  id: string;
  timestamp: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

const AUDIT_STATUS_META: Record<
  ProductCostAuditItem['status'],
  { label: string; badgeClass: string }
> = {
  isolated_clean: {
    label: 'Isolado',
    badgeClass: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
  },
  no_cost_registered: {
    label: 'Sem custo',
    badgeClass: 'bg-slate-800 border-slate-700 text-slate-300',
  },
  pending_migration_to_private: {
    label: 'Pendente cópia (Etapa 1)',
    badgeClass: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
  },
  pending_public_cleanup: {
    label: 'Copiado — aguardando Etapa 2',
    badgeClass: 'bg-sky-500/15 border-sky-500/40 text-sky-300',
  },
  conflict_cost_mismatch: {
    label: 'Divergência público × privado',
    badgeClass: 'bg-red-500/15 border-red-500/40 text-red-300',
  },
  invalid_legacy_cost: {
    label: 'Custo legado inválido',
    badgeClass: 'bg-red-500/15 border-red-500/40 text-red-300',
  },
  orphan_private_cost: {
    label: 'Custo privado órfão',
    badgeClass: 'bg-purple-500/15 border-purple-500/40 text-purple-300',
  },
};

function formatTimeNow(): string {
  return new Date().toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function downloadSnapshotJson(snapshot: ProductCostMigrationBackupSnapshot) {
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${snapshot.snapshotId}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const ProductInternalCostMigrationCard: React.FC<
  ProductInternalCostMigrationCardProps
> = ({ currentUser, onAuditEvent }) => {
  const [busyAction, setBusyAction] = useState<MigrationUiAction | null>(null);
  const [auditReport, setAuditReport] =
    useState<ProductCostIsolationAuditReport | null>(null);
  const [dryRunResult, setDryRunResult] =
    useState<Stage1MigrationResult | null>(null);
  const [stage1Result, setStage1Result] =
    useState<Stage1MigrationResult | null>(null);
  const [stage2Result, setStage2Result] =
    useState<Stage2CleanupResult | null>(null);
  const [lastSnapshot, setLastSnapshot] =
    useState<ProductCostMigrationBackupSnapshot | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [progressLog, setProgressLog] = useState<ProgressLogItem[]>([]);
  const [confirmingStage2, setConfirmingStage2] = useState(false);
  const [showAffectedItems, setShowAffectedItems] = useState(false);

  const appendProgress = (
    tone: ProgressLogItem['tone'],
    message: string
  ) => {
    setProgressLog((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: formatTimeNow(),
        tone,
        message,
      },
    ]);
  };

  const stage2State = useMemo(
    () =>
      evaluateStage2ButtonState({
        stage1Result,
        auditReport,
        busyAction,
      }),
    [stage1Result, auditReport, busyAction]
  );

  const affectedItems = useMemo(() => {
    if (!auditReport) return [];
    return auditReport.items.filter(
      (item) =>
        item.status !== 'isolated_clean' &&
        item.status !== 'no_cost_registered'
    );
  }, [auditReport]);

  const buildActor = () => {
    if (!currentUser?.uid) {
      throw new Error(
        'Sessão de Proprietário não identificada. Faça login novamente antes de executar a migração.'
      );
    }
    return {
      uid: currentUser.uid,
      email: currentUser.email || undefined,
    };
  };

  const handleDryRun = async () => {
    if (busyAction !== null) return;
    setErrorBanner(null);
    setConfirmingStage2(false);
    setProgressLog([]);
    setBusyAction('dry_run');

    try {
      const actor = buildActor();
      const adapter = createFirestoreProductCostMigrationAdapter(db);

      appendProgress(
        'info',
        'Iniciando simulação (Dry-Run) sem gravar alterações no Firestore...'
      );
      const report = await auditProductInternalCostIsolation(adapter);
      setAuditReport(report);

      appendProgress(
        'info',
        `Auditoria concluída: ${report.totalPublicProducts} produto(s) em /products, ${report.productsWithPublicCostCount} com costPrice legado e ${report.totalPrivateCostDocs} documento(s) em /product_internal_costs.`
      );

      const preview = await executeStage1CopyLegacyCostsToPrivate(
        adapter,
        actor,
        { dryRun: true }
      );
      setDryRunResult(preview);

      appendProgress(
        preview.conflictsSkippedCount > 0 ||
          preview.invalidLegacySkippedCount > 0
          ? 'warning'
          : 'success',
        `Simulação concluída: ${preview.copiedCount} custo(s) seriam copiados na Etapa 1, ${preview.alreadySyncedCount} já sincronizado(s), ${preview.conflictsSkippedCount} conflito(s) e ${preview.invalidLegacySkippedCount} inválido(s).`
      );
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Erro desconhecido ao simular migração de custos internos.';
      setErrorBanner(message);
      appendProgress('error', `Falha na simulação: ${message}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleExecuteStage1 = async () => {
    if (busyAction !== null) return;
    setErrorBanner(null);
    setConfirmingStage2(false);
    setProgressLog([]);
    setStage2Result(null);
    setBusyAction('stage1');

    try {
      const actor = buildActor();
      const adapter = createFirestoreProductCostMigrationAdapter(db);

      appendProgress(
        'info',
        'Etapa 1 iniciada: lendo /products e /product_internal_costs de forma paginada...'
      );

      const result = await executeStage1CopyLegacyCostsToPrivate(
        adapter,
        actor,
        {
          dryRun: false,
          onSnapshotReady: (snapshot) => {
            setLastSnapshot(snapshot);
            appendProgress(
              'info',
              `Snapshot SHA-256 gravado em /migration_snapshots (${snapshot.snapshotId}). Iniciando cópia segura para /product_internal_costs...`
            );
          },
        }
      );

      setStage1Result(result);
      setLastSnapshot(result.snapshot);

      appendProgress(
        result.ok && result.failedWrites.length === 0 ? 'success' : 'error',
        `Etapa 1 finalizada: ${result.copiedCount} copiado(s), ${result.alreadySyncedCount} já sincronizado(s), ${result.conflictsSkippedCount} conflito(s), ${result.invalidLegacySkippedCount} inválido(s), ${result.failedWrites.length} falha(s) de escrita.`
      );

      appendProgress(
        'info',
        'Executando auditoria pós-Etapa 1 para validar integridade e liberar Etapa 2...'
      );
      const postAudit = await auditProductInternalCostIsolation(adapter);
      setAuditReport(postAudit);

      if (
        result.ok &&
        result.integrityVerified &&
        postAudit.pendingMigrationCount === 0 &&
        postAudit.conflictMismatchCount === 0 &&
        postAudit.invalidLegacyCostCount === 0
      ) {
        appendProgress(
          'success',
          postAudit.productsWithPublicCostCount > 0
            ? `Integridade confirmada: todos os custos estão em /product_internal_costs. Etapa 2 liberada para limpar ${postAudit.productsWithPublicCostCount} documento(s) público(s).`
            : 'Integridade confirmada: todos os custos estão isolados e nenhum /products possui costPrice legado.'
        );
      } else {
        appendProgress(
          'warning',
          'Etapa 2 permanece bloqueada até que todas as pendências, falhas ou conflitos sejam resolvidos.'
        );
      }

      onAuditEvent?.({
        action: 'Migração de Custos Internos — Etapa 1',
        description: `Cópia para /product_internal_costs (${result.copiedCount} copiados, ${result.alreadySyncedCount} já sincronizados, ${result.failedWrites.length} falhas). Snapshot: ${result.snapshot.snapshotId}.`,
        delta: `${result.copiedCount} copiado(s)`,
        reference: result.snapshot.snapshotId,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Erro desconhecido ao executar a Etapa 1 da migração.';
      setErrorBanner(message);
      appendProgress('error', `Falha na Etapa 1: ${message}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleExecuteStage2 = async () => {
    if (busyAction !== null || !stage2State.enabled) return;
    setErrorBanner(null);
    setConfirmingStage2(false);
    setBusyAction('stage2');

    try {
      const actor = buildActor();
      const adapter = createFirestoreProductCostMigrationAdapter(db);

      appendProgress(
        'info',
        'Etapa 2 iniciada: gerando snapshot SHA-256 e removendo costPrice legado de /products via transação atômica...'
      );

      const result = await executeStage2StripLegacyCostFromPublicProducts(
        adapter,
        actor,
        {
          dryRun: false,
          onSnapshotReady: (snapshot) => {
            setLastSnapshot(snapshot);
            appendProgress(
              'info',
              `Snapshot SHA-256 pré-limpeza gravado em /migration_snapshots (${snapshot.snapshotId}). Executando transações por produto...`
            );
          },
        }
      );

      setStage2Result(result);
      setLastSnapshot(result.snapshot);

      appendProgress(
        result.ok && result.remainingPublicCostCount === 0
          ? 'success'
          : 'warning',
        `Etapa 2 finalizada: ${result.cleanedCount} produto(s) limpo(s), ${result.remainingPublicCostCount} costPrice público(s) restante(s), ${result.blockedUnmigratedCount} bloqueado(s) sem cópia privada, ${result.failedWrites.length} falha(s).`
      );

      appendProgress(
        'info',
        'Executando auditoria final pós-Etapa 2...'
      );
      const postAudit = await auditProductInternalCostIsolation(adapter);
      setAuditReport(postAudit);

      appendProgress(
        postAudit.isFullyIsolated ? 'success' : 'warning',
        postAudit.isFullyIsolated
          ? 'Isolamento de Custos Internos (Missão 02) 100% concluído em produção.'
          : `Auditoria pós-Etapa 2 encontrou ${postAudit.productsWithPublicCostCount} produto(s) ainda com costPrice público.`
      );

      onAuditEvent?.({
        action: 'Migração de Custos Internos — Etapa 2',
        description: `Remoção transacional de costPrice público em /products (${result.cleanedCount} limpos, ${result.remainingPublicCostCount} restantes, ${result.failedWrites.length} falhas). Snapshot: ${result.snapshot.snapshotId}.`,
        delta: `${result.cleanedCount} limpo(s)`,
        reference: result.snapshot.snapshotId,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Erro desconhecido ao executar a Etapa 2 da migração.';
      setErrorBanner(message);
      appendProgress('error', `Falha na Etapa 2: ${message}`);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <section
      aria-labelledby="settings-internal-cost-migration-heading"
      data-testid="internal-cost-migration-section"
      className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-5"
    >
      {/* Cabeçalho */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-400 flex items-center justify-center shrink-0">
            <Database className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3
                id="settings-internal-cost-migration-heading"
                className="text-base font-bold text-white"
              >
                Isolamento de Custos Internos (Missão 02)
              </h3>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-[10px] font-bold uppercase tracking-wider text-amber-300">
                <Lock className="w-3 h-3" aria-hidden="true" />
                Exclusivo Proprietário
              </span>
              {auditReport?.isFullyIsolated && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                  <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                  100% Isolado
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 leading-relaxed max-w-3xl">
              Executa em duas etapas seguras a migração do campo legado{' '}
              <code className="font-mono text-slate-200">costPrice</code> de{' '}
              <code className="font-mono text-slate-200">/products</code>{' '}
              (vitrine pública) para a coleção restrita{' '}
              <code className="font-mono text-slate-200">
                /product_internal_costs
              </code>
              , com snapshot SHA-256 gravado em{' '}
              <code className="font-mono text-slate-200">
                /migration_snapshots
              </code>{' '}
              antes de qualquer escrita.
            </p>
          </div>
        </div>
      </div>

      {/* Controles das 3 ações obrigatórias */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {/* Botão 1: Dry-Run */}
        <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
              Passo 1 · Diagnóstico sem escrita
            </p>
            <p className="text-xs text-slate-400 leading-relaxed">
              Audita todos os produtos e informa quantos ainda possuem{' '}
              <code className="font-mono text-slate-300">costPrice</code> legado
              e quantos já estão em{' '}
              <code className="font-mono text-slate-300">
                /product_internal_costs
              </code>
              .
            </p>
          </div>
          <button
            type="button"
            onClick={handleDryRun}
            disabled={busyAction !== null}
            data-testid="migration-dry-run-btn"
            className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg text-xs font-bold bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-200 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {busyAction === 'dry_run' ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="w-4 h-4" aria-hidden="true" />
            )}
            Simular Migração (Dry-Run)
          </button>
        </div>

        {/* Botão 2: Etapa 1 */}
        <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
              Passo 2 · Cópia protegida por Snapshot
            </p>
            <p className="text-xs text-slate-400 leading-relaxed">
              Grava snapshot SHA-256 e copia todos os custos legados para{' '}
              <code className="font-mono text-slate-300">
                /product_internal_costs
              </code>{' '}
              sem apagar nenhum dado público.
            </p>
          </div>
          <button
            type="button"
            onClick={handleExecuteStage1}
            disabled={busyAction !== null}
            data-testid="migration-stage1-btn"
            className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg text-xs font-bold bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {busyAction === 'stage1' ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Copy className="w-4 h-4" aria-hidden="true" />
            )}
            Executar Etapa 1 (Copiar Custos para Coleção Privada)
          </button>
        </div>

        {/* Botão 3: Etapa 2 */}
        <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-rose-400">
              Passo 3 · Limpeza transacional da vitrine
            </p>
            <p className="text-xs text-slate-400 leading-relaxed">
              Remove{' '}
              <code className="font-mono text-slate-300">costPrice</code> de{' '}
              <code className="font-mono text-slate-300">/products</code> via
              transação atômica somente após confirmação integral da Etapa 1.
            </p>
          </div>
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setConfirmingStage2(true)}
              disabled={!stage2State.enabled}
              data-testid="migration-stage2-btn"
              title={stage2State.reason}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg text-xs font-bold bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-200 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {busyAction === 'stage2' ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="w-4 h-4" aria-hidden="true" />
              )}
              Executar Etapa 2 (Remover Custos Públicos)
            </button>
            <p
              data-testid="migration-stage2-status-note"
              className={`text-[11px] leading-snug ${
                stage2State.enabled
                  ? 'text-emerald-300'
                  : stage2State.allPublicCostsAlreadyClean
                    ? 'text-emerald-400'
                    : 'text-slate-400'
              }`}
            >
              {stage2State.reason}
            </p>
          </div>
        </div>
      </div>

      {/* Confirmação inline da Etapa 2 (sem window.confirm) */}
      {confirmingStage2 && stage2State.enabled && (
        <div
          role="alertdialog"
          aria-labelledby="confirm-stage2-title"
          className="bg-rose-950/40 border border-rose-500/50 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert
              className="w-5 h-5 text-rose-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p
                id="confirm-stage2-title"
                className="text-xs font-bold text-rose-100"
              >
                Confirmar remoção de costPrice público em{' '}
                {auditReport?.productsWithPublicCostCount ?? 0} documento(s) de
                /products?
              </p>
              <p className="text-xs text-rose-200/80 leading-relaxed">
                Todos os custos já foram confirmados em{' '}
                <code className="font-mono">/product_internal_costs</code>. Um
                novo snapshot SHA-256 será gravado em{' '}
                <code className="font-mono">/migration_snapshots</code> antes
                das transações de limpeza.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmingStage2(false)}
              className="px-3 py-2 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleExecuteStage2}
              data-testid="migration-stage2-confirm-btn"
              className="px-3.5 py-2 rounded-lg text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
            >
              Confirmar Etapa 2
            </button>
          </div>
        </div>
      )}

      {/* Erro inesperado */}
      {errorBanner && (
        <div
          role="alert"
          className="bg-red-500/10 border border-red-500/40 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-red-200"
        >
          <AlertTriangle
            className="w-4 h-4 text-red-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="space-y-0.5">
            <p className="font-bold text-red-100">
              Erro durante a operação de migração
            </p>
            <p className="text-red-200/90 break-words">{errorBanner}</p>
          </div>
        </div>
      )}

      {/* KPIs do Inventário de Auditoria */}
      {auditReport && (
        <div className="space-y-3" data-testid="migration-audit-summary">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-3.5">
              <p className="text-[11px] font-medium text-slate-400">
                Total em /products
              </p>
              <p className="text-xl font-bold text-white tabular-nums mt-1">
                {auditReport.totalPublicProducts}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {auditReport.noCostRegisteredCount} sem custo cadastrado
              </p>
            </div>

            <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-3.5">
              <p className="text-[11px] font-medium text-slate-400">
                costPrice legado em /products
              </p>
              <p
                className={`text-xl font-bold tabular-nums mt-1 ${
                  auditReport.productsWithPublicCostCount > 0
                    ? 'text-amber-300'
                    : 'text-emerald-400'
                }`}
              >
                {auditReport.productsWithPublicCostCount}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {auditReport.pendingMigrationCount} pendente(s) ·{' '}
                {auditReport.pendingPublicCleanupCount} aguardando Etapa 2
              </p>
            </div>

            <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-3.5">
              <p className="text-[11px] font-medium text-slate-400">
                Em /product_internal_costs
              </p>
              <p className="text-xl font-bold text-emerald-300 tabular-nums mt-1">
                {auditReport.totalPrivateCostDocs}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {auditReport.isolatedCleanCount} já totalmente isolado(s)
              </p>
            </div>

            <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-3.5">
              <p className="text-[11px] font-medium text-slate-400">
                Alertas &amp; Bloqueios
              </p>
              <p
                className={`text-xl font-bold tabular-nums mt-1 ${
                  auditReport.conflictMismatchCount > 0 ||
                  auditReport.invalidLegacyCostCount > 0
                    ? 'text-rose-400'
                    : 'text-slate-200'
                }`}
              >
                {auditReport.conflictMismatchCount +
                  auditReport.invalidLegacyCostCount}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {auditReport.conflictMismatchCount} conflito(s) ·{' '}
                {auditReport.invalidLegacyCostCount} inválido(s) ·{' '}
                {auditReport.orphanPrivateCostCount} órfão(s)
              </p>
            </div>
          </div>

          {/* Lista expansível de itens pendentes / com alerta */}
          {affectedItems.length > 0 && (
            <div className="bg-[#0B0F17] border border-slate-800 rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAffectedItems((prev) => !prev)}
                className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-slate-200 hover:bg-slate-800/40 transition-colors cursor-pointer"
              >
                <span>
                  Inspecionar {affectedItems.length} produto(s) pendentes ou com
                  alerta
                </span>
                {showAffectedItems ? (
                  <ChevronUp className="w-4 h-4 text-slate-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400" />
                )}
              </button>
              {showAffectedItems && (
                <div className="border-t border-slate-800 max-h-60 overflow-y-auto divide-y divide-slate-800/80">
                  {affectedItems.map((item) => {
                    const meta = AUDIT_STATUS_META[item.status];
                    return (
                      <div
                        key={item.productId}
                        className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-200 truncate">
                            {item.name || item.productId}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500">
                            ID: {item.productId}
                            {item.sku ? ` · SKU: ${item.sku}` : ''} · Público:{' '}
                            {item.legacyPublicCost !== undefined
                              ? String(item.legacyPublicCost)
                              : item.legacyCostRawPreview ?? '—'}{' '}
                            · Privado:{' '}
                            {item.privateCost !== undefined
                              ? String(item.privateCost)
                              : '—'}
                          </p>
                        </div>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-bold shrink-0 ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Resultado do Dry-Run */}
      {dryRunResult && !stage1Result && (
        <div className="bg-sky-500/10 border border-sky-500/30 rounded-xl p-3.5 text-xs text-sky-100 space-y-1">
          <p className="font-bold flex items-center gap-1.5">
            <Search className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            Previsão da Simulação (Dry-Run — nenhuma alteração gravada)
          </p>
          <p className="text-sky-200/90">
            Etapa 1 copiaria{' '}
            <strong className="tabular-nums">{dryRunResult.copiedCount}</strong>{' '}
            produto(s) para{' '}
            <code className="font-mono">/product_internal_costs</code>, manteria{' '}
            <strong className="tabular-nums">
              {dryRunResult.alreadySyncedCount}
            </strong>{' '}
            já sincronizado(s), ignoraria{' '}
            <strong className="tabular-nums">
              {dryRunResult.conflictsSkippedCount}
            </strong>{' '}
            conflito(s) e{' '}
            <strong className="tabular-nums">
              {dryRunResult.invalidLegacySkippedCount}
            </strong>{' '}
            valor(es) legado(s) inválido(s).
          </p>
        </div>
      )}

      {/* Resultado detalhado da Etapa 1 */}
      {stage1Result && (
        <div
          data-testid="migration-stage1-result"
          className={`rounded-xl p-4 border text-xs space-y-2 ${
            stage1Result.ok &&
            stage1Result.integrityVerified &&
            stage1Result.failedWrites.length === 0
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-100'
              : 'bg-amber-500/10 border-amber-500/40 text-amber-100'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-bold flex items-center gap-1.5">
              {stage1Result.ok && stage1Result.integrityVerified ? (
                <CheckCircle2
                  className="w-4 h-4 text-emerald-400"
                  aria-hidden="true"
                />
              ) : (
                <AlertTriangle
                  className="w-4 h-4 text-amber-400"
                  aria-hidden="true"
                />
              )}
              Relatório da Etapa 1 (Cópia para /product_internal_costs)
            </p>
            <span className="font-mono text-[11px] opacity-80">
              Snapshot: {stage1Result.snapshot.snapshotId}
            </span>
          </div>
          <p className="leading-relaxed">
            Copiados: <strong className="tabular-nums">{stage1Result.copiedCount}</strong> ·
            Já sincronizados:{' '}
            <strong className="tabular-nums">{stage1Result.alreadySyncedCount}</strong> ·
            Conflitos ignorados:{' '}
            <strong className="tabular-nums">{stage1Result.conflictsSkippedCount}</strong> ·
            Inválidos ignorados:{' '}
            <strong className="tabular-nums">{stage1Result.invalidLegacySkippedCount}</strong> ·
            Falhas de escrita:{' '}
            <strong className="tabular-nums">{stage1Result.failedWrites.length}</strong> ·
            Integridade:{' '}
            <strong>
              {stage1Result.integrityVerified ? 'Verificada' : 'Falhou'}
            </strong>
          </p>
          {stage1Result.failedWrites.length > 0 && (
            <div className="bg-red-950/50 border border-red-500/40 rounded-lg p-2.5 space-y-1 text-red-200">
              <p className="font-bold">Falhas de gravação:</p>
              {stage1Result.failedWrites.map((f) => (
                <p key={f.docId} className="font-mono text-[11px]">
                  {f.docId}: {f.errorMessage}
                </p>
              ))}
            </div>
          )}
          {stage1Result.integrityErrors.length > 0 && (
            <div className="bg-red-950/50 border border-red-500/40 rounded-lg p-2.5 space-y-1 text-red-200">
              <p className="font-bold">Erros de verificação de integridade:</p>
              {stage1Result.integrityErrors.map((errMsg, idx) => (
                <p key={idx} className="text-[11px]">
                  {errMsg}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Resultado detalhado da Etapa 2 */}
      {stage2Result && (
        <div
          data-testid="migration-stage2-result"
          className={`rounded-xl p-4 border text-xs space-y-2 ${
            stage2Result.ok &&
            stage2Result.remainingPublicCostCount === 0 &&
            stage2Result.failedWrites.length === 0
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-100'
              : 'bg-amber-500/10 border-amber-500/40 text-amber-100'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-bold flex items-center gap-1.5">
              {stage2Result.ok && stage2Result.remainingPublicCostCount === 0 ? (
                <ShieldCheck
                  className="w-4 h-4 text-emerald-400"
                  aria-hidden="true"
                />
              ) : (
                <AlertTriangle
                  className="w-4 h-4 text-amber-400"
                  aria-hidden="true"
                />
              )}
              Relatório da Etapa 2 (Remoção de costPrice em /products)
            </p>
            <span className="font-mono text-[11px] opacity-80">
              Snapshot: {stage2Result.snapshot.snapshotId}
            </span>
          </div>
          <p className="leading-relaxed">
            Documentos limpos:{' '}
            <strong className="tabular-nums">{stage2Result.cleanedCount}</strong> ·
            Restantes com costPrice público:{' '}
            <strong className="tabular-nums">
              {stage2Result.remainingPublicCostCount}
            </strong>{' '}
            · Bloqueados sem cópia privada:{' '}
            <strong className="tabular-nums">
              {stage2Result.blockedUnmigratedCount}
            </strong>{' '}
            · Bloqueados por valor inválido:{' '}
            <strong className="tabular-nums">
              {stage2Result.blockedInvalidLegacyCount}
            </strong>{' '}
            · Falhas:{' '}
            <strong className="tabular-nums">
              {stage2Result.failedWrites.length}
            </strong>
          </p>
          {stage2Result.failedWrites.length > 0 && (
            <div className="bg-red-950/50 border border-red-500/40 rounded-lg p-2.5 space-y-1 text-red-200">
              <p className="font-bold">Falhas na limpeza transacional:</p>
              {stage2Result.failedWrites.map((f) => (
                <p key={f.docId} className="font-mono text-[11px]">
                  {f.docId}: {f.errorMessage}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Snapshot SHA-256 durável + download local opcional */}
      {lastSnapshot && (
        <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs font-semibold text-slate-200">
              Último Snapshot SHA-256 salvo em{' '}
              <code className="font-mono text-emerald-300">
                /migration_snapshots/{lastSnapshot.snapshotId}
              </code>
            </p>
            <p className="text-[11px] font-mono text-slate-500 truncate">
              Checksum: {lastSnapshot.checksum}
            </p>
          </div>
          <button
            type="button"
            onClick={() => downloadSnapshotJson(lastSnapshot)}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Baixar Cópia JSON
          </button>
        </div>
      )}

      {/* Progresso detalhado da execução */}
      {progressLog.length > 0 && (
        <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-3.5 space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Progresso da Execução
          </p>
          <ul className="space-y-1.5 text-xs">
            {progressLog.map((entry) => (
              <li
                key={entry.id}
                className="flex items-start gap-2 leading-relaxed"
              >
                <span className="font-mono text-[11px] text-slate-500 shrink-0">
                  [{entry.timestamp}]
                </span>
                <span
                  className={
                    entry.tone === 'error'
                      ? 'text-red-300'
                      : entry.tone === 'warning'
                        ? 'text-amber-300'
                        : entry.tone === 'success'
                          ? 'text-emerald-300'
                          : 'text-slate-300'
                  }
                >
                  {entry.message}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
