import type { ErpRole } from './rbac';
import type {
  ProductCostIsolationAuditReport,
  Stage1MigrationResult,
} from './productInternalCostMigration';

export type MigrationUiAction = 'dry_run' | 'stage1' | 'stage2';

export interface Stage2ButtonEvaluation {
  enabled: boolean;
  stage1Confirmed: boolean;
  allPublicCostsAlreadyClean: boolean;
  reason: string;
}

/**
 * O painel de isolamento de custos internos (Missão 02) é estritamente
 * exclusivo do cargo Proprietário.
 */
export function canViewProductCostMigrationCard(
  role: ErpRole | null | undefined
): boolean {
  return role === 'proprietario';
}

/**
 * Avalia se o botão "Executar Etapa 2 (Remover Custos Públicos)" pode ser
 * habilitado. A Etapa 2 só é liberada após a execução real (não dry-run)
 * da Etapa 1 confirmar integridade total e a auditoria pós-Etapa 1 atestar
 * que todos os custos legados foram copiados para /product_internal_costs
 * sem pendências, conflitos ou valores inválidos.
 */
export function evaluateStage2ButtonState(params: {
  stage1Result: Stage1MigrationResult | null;
  auditReport: ProductCostIsolationAuditReport | null;
  busyAction: MigrationUiAction | null;
}): Stage2ButtonEvaluation {
  const { stage1Result, auditReport, busyAction } = params;

  if (busyAction !== null) {
    return {
      enabled: false,
      stage1Confirmed: false,
      allPublicCostsAlreadyClean: false,
      reason: 'Aguarde a conclusão da operação em andamento.',
    };
  }

  if (!stage1Result || stage1Result.dryRun) {
    return {
      enabled: false,
      stage1Confirmed: false,
      allPublicCostsAlreadyClean: Boolean(
        auditReport &&
          auditReport.paginationCompleted &&
          auditReport.productsWithPublicCostCount === 0 &&
          auditReport.isFullyIsolated
      ),
      reason:
        'Execute primeiro a Etapa 1 (real) para copiar e confirmar todos os custos em /product_internal_costs.',
    };
  }

  if (stage1Result.interrupted) {
    return {
      enabled: false,
      stage1Confirmed: false,
      allPublicCostsAlreadyClean: false,
      reason:
        'A Etapa 1 foi interrompida antes da conclusão. Reexecute a Etapa 1 até completar sem falhas.',
    };
  }

  if (
    !stage1Result.ok ||
    !stage1Result.integrityVerified ||
    stage1Result.failedWrites.length > 0 ||
    stage1Result.integrityErrors.length > 0
  ) {
    return {
      enabled: false,
      stage1Confirmed: false,
      allPublicCostsAlreadyClean: false,
      reason: `A Etapa 1 apresentou falhas de gravação (${stage1Result.failedWrites.length}) ou integridade (${stage1Result.integrityErrors.length}). Corrija e execute a Etapa 1 novamente.`,
    };
  }

  if (
    stage1Result.conflictsSkippedCount > 0 ||
    stage1Result.invalidLegacySkippedCount > 0
  ) {
    return {
      enabled: false,
      stage1Confirmed: false,
      allPublicCostsAlreadyClean: false,
      reason: `A Etapa 1 ignorou ${stage1Result.conflictsSkippedCount} conflito(s) e ${stage1Result.invalidLegacySkippedCount} custo(s) legado(s) inválido(s). Resolva antes de remover custos públicos.`,
    };
  }

  if (!auditReport || !auditReport.paginationCompleted) {
    return {
      enabled: false,
      stage1Confirmed: false,
      allPublicCostsAlreadyClean: false,
      reason:
        'A auditoria pós-Etapa 1 ainda não confirmou todas as páginas das coleções.',
    };
  }

  if (auditReport.pendingMigrationCount > 0) {
    return {
      enabled: false,
      stage1Confirmed: false,
      allPublicCostsAlreadyClean: false,
      reason: `Ainda existem ${auditReport.pendingMigrationCount} produto(s) com costPrice legado pendente de cópia para /product_internal_costs.`,
    };
  }

  if (
    auditReport.conflictMismatchCount > 0 ||
    auditReport.invalidLegacyCostCount > 0
  ) {
    return {
      enabled: false,
      stage1Confirmed: false,
      allPublicCostsAlreadyClean: false,
      reason: `Auditoria encontrou ${auditReport.conflictMismatchCount} divergência(s) e ${auditReport.invalidLegacyCostCount} custo(s) inválido(s). Resolva antes da Etapa 2.`,
    };
  }

  if (auditReport.productsWithPublicCostCount === 0) {
    return {
      enabled: false,
      stage1Confirmed: true,
      allPublicCostsAlreadyClean: true,
      reason:
        'Nenhum documento em /products possui costPrice público restante. Isolamento concluído.',
    };
  }

  return {
    enabled: true,
    stage1Confirmed: true,
    allPublicCostsAlreadyClean: false,
    reason: `Etapa 1 confirmada: pronto para remover costPrice público de ${auditReport.productsWithPublicCostCount} produto(s) com segurança transacional.`,
  };
}
