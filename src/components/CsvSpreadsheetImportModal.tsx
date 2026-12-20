import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  HelpCircle,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { downloadCsvFile } from '../erp/erpLogic';
import type { Product } from '../erp/erpLogic';
import type {
  CustomerItem,
  SupplierItem,
} from '../erp/customerSupplierRegistrations';
import type {
  FinancialEntry,
  FinancialEntryType,
} from '../erp/financialModule';
import {
  CSV_ENTITY_FIELDS,
  CSV_ENTITY_LABELS,
  MATRIX_IBEXPERT_SQL_HINTS,
  autoDetectColumnMapping,
  buildCsvImportPreview,
  generateCsvTemplate,
  parseSpreadsheetFileBuffer,
  parseSpreadsheetText,
  type CsvColumnMapping,
  type CsvDuplicatePolicy,
  type CsvImportEntityType,
  type CsvImportExecutionResult,
  type CsvImportPlan,
  type ParsedCsvTable,
} from '../erp/csvSpreadsheetImporter';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

export interface CsvSpreadsheetImportModalProps {
  isOpen: boolean;
  initialEntityType: CsvImportEntityType;
  products: Product[];
  productCodeLastNumber: number;
  customers: CustomerItem[];
  suppliers: SupplierItem[];
  financialEntries: FinancialEntry[];
  canEditInternalCosts?: boolean;
  onClose: () => void;
  onExecuteImport: (
    plan: CsvImportPlan,
    onProgress: (info: { processed: number; total: number; phase: string }) => void
  ) => Promise<CsvImportExecutionResult>;
}

const DELIMITER_LABELS: Record<ParsedCsvTable['delimiter'], string> = {
  ';': 'Ponto e vírgula (;)',
  ',': 'Vírgula (,)',
  '\t': 'Tabulação (TAB)',
  '|': 'Barra vertical (|)',
};

export const CsvSpreadsheetImportModal: React.FC<
  CsvSpreadsheetImportModalProps
> = ({
  isOpen,
  initialEntityType,
  products,
  productCodeLastNumber,
  customers,
  suppliers,
  financialEntries,
  canEditInternalCosts = true,
  onClose,
  onExecuteImport,
}) => {
  const [entityType, setEntityType] =
    useState<CsvImportEntityType>(initialEntityType);
  const [duplicatePolicy, setDuplicatePolicy] =
    useState<CsvDuplicatePolicy>('update_existing');
  const [defaultFinancialType, setDefaultFinancialType] =
    useState<FinancialEntryType>('receivable');

  const [sourceName, setSourceName] = useState<string>('');
  const [parsedTable, setParsedTable] = useState<ParsedCsvTable | null>(null);
  const [mapping, setMapping] = useState<CsvColumnMapping>({});
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [showIbexpertGuide, setShowIbexpertGuide] = useState(false);
  const [copiedHintId, setCopiedHintId] = useState<string | null>(null);
  const [previewFilter, setPreviewFilter] = useState<'all' | 'errors'>('all');
  const [parseError, setParseError] = useState<string | null>(null);

  const [isImporting, setIsImporting] = useState(false);
  const [progressInfo, setProgressInfo] = useState<{
    processed: number;
    total: number;
    phase: string;
  } | null>(null);
  const [executionResult, setExecutionResult] =
    useState<CsvImportExecutionResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setEntityType(initialEntityType);
      setExecutionResult(null);
      setParseError(null);
      setProgressInfo(null);
    }
  }, [isOpen, initialEntityType]);

  // Recalcula o auto-mapeamento quando a entidade ou os cabeçalhos mudam
  useEffect(() => {
    if (parsedTable && parsedTable.headers.length > 0) {
      setMapping(autoDetectColumnMapping(entityType, parsedTable.headers));
      setExecutionResult(null);
    }
  }, [entityType, parsedTable]);

  const dialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen,
    onClose: () => {
      if (!isImporting) onClose();
    },
    disableEscape: isImporting,
  });

  const handleLoadTable = (table: ParsedCsvTable, label: string) => {
    if (table.headers.length === 0 || table.rows.length === 0) {
      setParseError(
        'O arquivo ou texto informado não possui cabeçalho e linhas de dados válidas.'
      );
      setParsedTable(null);
      return;
    }
    setParseError(null);
    setSourceName(label);
    setParsedTable(table);
    setMapping(autoDetectColumnMapping(entityType, table.headers));
    setExecutionResult(null);
    setPreviewFilter('all');
  };

  const handleFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const buffer = await file.arrayBuffer();
      const table = await parseSpreadsheetFileBuffer(buffer, file.name);
      handleLoadTable(table, file.name);
      setShowPasteBox(false);
    } catch (err) {
      setParseError(
        err instanceof Error
          ? `Não foi possível ler o arquivo: ${err.message}`
          : 'Erro ao ler o arquivo selecionado.'
      );
    }
  };

  const handleParsePastedText = () => {
    if (!pasteText.trim()) {
      setParseError('Cole os dados copiados do IBExpert ou Excel antes de analisar.');
      return;
    }
    const table = parseSpreadsheetText(pasteText, 'utf-8');
    handleLoadTable(table, 'Texto colado (IBExpert / Excel)');
    setShowPasteBox(false);
  };

  const handleDownloadTemplate = () => {
    const template = generateCsvTemplate(entityType);
    downloadCsvFile(template.content, template.filename);
  };

  const handleCopySql = async (id: string, sql: string) => {
    try {
      await navigator.clipboard.writeText(sql);
      setCopiedHintId(id);
      setTimeout(() => setCopiedHintId(null), 2500);
    } catch {
      // Fallback silencioso caso clipboard esteja bloqueado no iframe
    }
  };

  const fields = CSV_ENTITY_FIELDS[entityType];
  const missingRequiredFields = useMemo(
    () =>
      fields.filter(
        (f) =>
          f.required &&
          (mapping[f.key] === null || mapping[f.key] === undefined)
      ),
    [fields, mapping]
  );

  const previewPlan: CsvImportPlan | null = useMemo(() => {
    if (!parsedTable || parsedTable.rows.length === 0) return null;
    if (missingRequiredFields.length > 0) return null;
    return buildCsvImportPreview({
      entityType,
      rows: parsedTable.rows,
      mapping,
      duplicatePolicy,
      defaultFinancialType,
      products,
      productCodeLastNumber,
      customers,
      suppliers,
      financialEntries,
    });
  }, [
    parsedTable,
    missingRequiredFields.length,
    entityType,
    mapping,
    duplicatePolicy,
    defaultFinancialType,
    products,
    productCodeLastNumber,
    customers,
    suppliers,
    financialEntries,
  ]);

  const actionableCount = previewPlan
    ? previewPlan.stats.createCount + previewPlan.stats.updateCount
    : 0;

  const visiblePreviewRows = useMemo(() => {
    if (!previewPlan) return [];
    const list =
      previewFilter === 'errors'
        ? previewPlan.rows.filter((r) => r.status === 'error')
        : previewPlan.rows;
    return list.slice(0, 100);
  }, [previewPlan, previewFilter]);

  const handleConfirmImport = async () => {
    if (!previewPlan || actionableCount === 0 || isImporting) return;
    setIsImporting(true);
    setProgressInfo({
      processed: 0,
      total: actionableCount,
      phase: 'Preparando lotes para gravação no Firestore...',
    });
    try {
      const result = await onExecuteImport(previewPlan, (info) =>
        setProgressInfo(info)
      );
      setExecutionResult(result);
    } finally {
      setIsImporting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="csv-importer-title"
      data-testid="csv-spreadsheet-import-modal"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-5xl max-h-[92vh] bg-[#0F172A] border border-slate-800 rounded-xl shadow-2xl flex flex-col overflow-hidden focus:outline-none"
      >
        {/* Cabeçalho */}
        <div className="px-5 py-4 bg-[#111827] border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <FileSpreadsheet
                className="w-5 h-5 text-orange-400 shrink-0"
                aria-hidden="true"
              />
              <h2
                id="csv-importer-title"
                className="text-base sm:text-lg font-bold text-white truncate"
              >
                Importador de Planilhas CSV / XLSX (Matrix · IBExpert · Excel)
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Importe estoque/peças, clientes, fornecedores e contas exportados do Matrix/IBExpert ou Excel (.CSV, .XLSX, .TXT) com deduplicação automática.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isImporting}
            aria-label="Fechar importador"
            className="min-h-[40px] min-w-[40px] rounded-lg border border-slate-800 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white inline-flex items-center justify-center cursor-pointer disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Corpo com rolagem */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* 1. Seleção de Módulo + Botões de Apoio */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div
              className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0F17] border border-slate-800 overflow-x-auto"
              role="tablist"
              aria-label="Tipo de cadastro a importar"
            >
              {(
                ['products', 'customers', 'suppliers', 'financial'] as const
              ).map((key) => {
                const active = entityType === key;
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    disabled={isImporting}
                    onClick={() => setEntityType(key)}
                    data-testid={`csv-entity-tab-${key}`}
                    className={`px-3 py-2 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                      active
                        ? 'bg-orange-500 text-slate-950 font-bold'
                        : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                    }`}
                  >
                    {CSV_ENTITY_LABELS[key]}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowIbexpertGuide((v) => !v)}
                className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Database className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                <span>
                  {showIbexpertGuide
                    ? 'Ocultar Guia IBExpert / Matrix'
                    : 'Como exportar do Matrix (IBExpert)'}
                </span>
              </button>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Baixar Planilha Modelo (.CSV)</span>
              </button>
            </div>
          </div>

          {/* Guia IBExpert / Matrix (Firebird) */}
          {showIbexpertGuide && (
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <HelpCircle className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
                <div className="text-xs text-slate-300 space-y-1">
                  <p className="font-bold text-white">
                    Passo a passo rápido no IBExpert (Firebird do Matrix):
                  </p>
                  <p>
                    1. Abra o banco do Matrix (<span className="font-mono text-slate-200">.FDB / .GDB</span>) no IBExpert → clique em <strong>Tables</strong> → dê duplo clique na tabela desejada (ex: Produtos, Clientes, Fornecedores) → abra a aba <strong>Data</strong>.
                  </p>
                  <p>
                    2. Clique com o botão direito dentro da tabela → <strong>Export Data</strong> → escolha <strong>CSV</strong>, separador ponto-e-vírgula (<span className="font-mono">;</span>) e salve o arquivo. O importador reconhece acentos do Windows (<span className="font-mono">Windows-1252</span>) e <span className="font-mono">UTF-8</span> automaticamente.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                {MATRIX_IBEXPERT_SQL_HINTS.map((hint) => (
                  <div
                    key={hint.id}
                    className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 flex flex-col justify-between gap-2"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-white">
                          {hint.title}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopySql(hint.id, hint.sql)}
                          className="px-2.5 py-1 rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          {copiedHintId === hint.id ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              <span className="text-emerald-300">Copiado</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3 text-slate-400" />
                              <span>Copiar SQL</span>
                            </>
                          )}
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1">
                        {hint.description}
                      </p>
                    </div>
                    <pre className="text-[11px] font-mono text-slate-300 bg-slate-950 border border-slate-800/80 rounded p-2 overflow-x-auto leading-relaxed">
                      {hint.sql}
                    </pre>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2. Seleção de Arquivo ou Colagem Direta */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.txt,.tsv"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
              data-testid="csv-file-input"
            />

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-300">
                {parsedTable ? (
                  <div className="space-y-0.5">
                    <div className="font-semibold text-white">
                      Arquivo carregado: {sourceName}
                    </div>
                    <div className="text-slate-400 font-mono">
                      {parsedTable.rows.length} linha(s) ·{' '}
                      {parsedTable.headers.length} coluna(s) ·{' '}
                      {parsedTable.sourceFormat === 'xlsx'
                        ? `Planilha Excel (.XLSX${parsedTable.sheetName ? ` · Aba: ${parsedTable.sheetName}` : ''})`
                        : `Separador: ${DELIMITER_LABELS[parsedTable.delimiter]} · Codificação: ${parsedTable.encodingUsed.toUpperCase()}`}
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="font-semibold text-white">
                      Selecione o arquivo .CSV, .XLSX ou .TXT exportado do Matrix / Excel
                    </div>
                    <div className="text-slate-400 mt-0.5">
                      Suporta planilhas Excel <span className="font-mono">.XLSX</span>, CSV (<span className="font-mono">;</span>,{' '}
                      <span className="font-mono">,</span>, <span className="font-mono">TAB</span>), números brasileiros (<span className="font-mono">1.250,50</span>) e datas <span className="font-mono">DD/MM/AAAA</span>.
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isImporting}
                  onClick={() => setShowPasteBox((v) => !v)}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <ClipboardPaste className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>Colar Texto / Planilha</span>
                </button>
                <button
                  type="button"
                  disabled={isImporting}
                  onClick={() => fileInputRef.current?.click()}
                  data-testid="csv-select-file-btn"
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-4 h-4 shrink-0" />
                  <span>
                    {parsedTable ? 'Trocar Planilha' : 'Selecionar CSV / XLSX'}
                  </span>
                </button>
              </div>
            </div>

            {showPasteBox && (
              <div className="pt-2 border-t border-slate-800 space-y-2">
                <label
                  htmlFor="csv-paste-textarea"
                  className="block text-xs font-semibold text-slate-300"
                >
                  Cole abaixo a tabela copiada do IBExpert, LibreOffice ou Excel (com a linha de cabeçalho):
                </label>
                <textarea
                  id="csv-paste-textarea"
                  rows={5}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder="CODPROD;DESCRICAO;ESTOQUE;PRECOCUSTO;PRECOVENDA&#10;101;MANGUEIRA HIDRAULICA 1/2;15;42,00;79,90"
                  className="w-full rounded-lg bg-[#0B0F17] border border-slate-700 px-3 py-2 text-xs font-mono text-slate-200 focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPasteBox(false)}
                    className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleParsePastedText}
                    data-testid="csv-parse-pasted-btn"
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 text-xs font-bold cursor-pointer"
                  >
                    Analisar Dados Colados
                  </button>
                </div>
              </div>
            )}

            {parseError && (
              <div className="rounded-lg bg-rose-950/60 border border-rose-800 px-3.5 py-2.5 text-xs text-rose-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{parseError}</span>
              </div>
            )}
          </div>

          {/* 3. Mapeamento de Colunas + Regras de Duplicidade */}
          {parsedTable && (
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-white">
                    Conferência de Colunas ({CSV_ENTITY_LABELS[entityType]})
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    O sistema vinculou automaticamente as colunas parecidas. Ajuste apenas se alguma coluna do Matrix tiver outro nome.
                  </p>
                </div>

                {missingRequiredFields.length > 0 && (
                  <div className="text-xs font-semibold text-amber-300">
                    Falta mapear: {missingRequiredFields.map((f) => f.label).join(', ')}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {fields.map((field) => {
                  const selectedCol = mapping[field.key];
                  const sampleVal =
                    selectedCol !== null &&
                    selectedCol !== undefined &&
                    parsedTable.rows[0]
                      ? parsedTable.rows[0][selectedCol] || ''
                      : '';
                  return (
                    <div
                      key={field.key}
                      className="bg-[#0B0F17] border border-slate-800 rounded-lg p-2.5 space-y-1.5"
                    >
                      <label
                        htmlFor={`map-${field.key}`}
                        className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-200"
                      >
                        <span>
                          {field.label}
                          {field.required && (
                            <span className="text-orange-400 ml-1">*</span>
                          )}
                        </span>
                        {sampleVal && (
                          <span
                            className="text-[11px] font-mono text-slate-400 truncate max-w-[130px]"
                            title={`Exemplo da linha 2: ${sampleVal}`}
                          >
                            ex: {sampleVal}
                          </span>
                        )}
                      </label>
                      <select
                        id={`map-${field.key}`}
                        disabled={isImporting}
                        value={
                          selectedCol === null || selectedCol === undefined
                            ? ''
                            : String(selectedCol)
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          setMapping((prev) => ({
                            ...prev,
                            [field.key]: val === '' ? null : Number(val),
                          }));
                          setExecutionResult(null);
                        }}
                        className="w-full rounded-md bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-orange-500"
                      >
                        <option value="">— Não importar / padrão —</option>
                        {parsedTable.headers.map((header, idx) => (
                          <option key={`${header}-${idx}`} value={idx}>
                            {header}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>

              {/* Política de Duplicados & Tipo Padrão Financeiro */}
              <div className="pt-3 border-t border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <span className="font-semibold text-slate-300">
                    Quando o registro já existir no ERP:
                  </span>
                  <label className="inline-flex items-center gap-2 text-slate-200 cursor-pointer">
                    <input
                      type="radio"
                      name="csv-dup-policy"
                      checked={duplicatePolicy === 'update_existing'}
                      onChange={() => setDuplicatePolicy('update_existing')}
                      disabled={isImporting}
                      className="accent-orange-500"
                    />
                    <span>Atualizar existentes e cadastrar novos</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-slate-200 cursor-pointer">
                    <input
                      type="radio"
                      name="csv-dup-policy"
                      checked={duplicatePolicy === 'skip_existing'}
                      onChange={() => setDuplicatePolicy('skip_existing')}
                      disabled={isImporting}
                      className="accent-orange-500"
                    />
                    <span>Somente novos (preservar existentes)</span>
                  </label>
                </div>

                {entityType === 'financial' && (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-300 whitespace-nowrap">
                      Tipo padrão (se não houver coluna):
                    </span>
                    <select
                      value={defaultFinancialType}
                      disabled={isImporting}
                      onChange={(e) =>
                        setDefaultFinancialType(
                          e.target.value as FinancialEntryType
                        )
                      }
                      className="rounded-md bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-orange-500"
                    >
                      <option value="receivable">Contas a Receber</option>
                      <option value="payable">Contas a Pagar</option>
                    </select>
                  </div>
                )}
              </div>

              {entityType === 'products' && (
                <div className="rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-2 text-[11px] text-slate-300">
                  {canEditInternalCosts ? (
                    <span>
                      Deduplicação automática por <strong className="text-slate-100">SKU</strong>, <strong className="text-slate-100">EAN/Código de Barras</strong> ou <strong className="text-slate-100">Nome normalizado</strong>. O <span className="font-mono text-emerald-300">Preço de Custo</span> será gravado exclusivamente na coleção privada <span className="font-mono text-slate-200">/product_internal_costs</span> (nunca em <span className="font-mono text-slate-200">/products</span>).
                    </span>
                  ) : (
                    <span className="text-amber-300">
                      Seu cargo atual pode importar catálogo/estoque/fiscal em <span className="font-mono">/products</span>, mas não grava custos privados em <span className="font-mono">/product_internal_costs</span>. A coluna Preço de Custo será ignorada com segurança.
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 4. Prévia dos Dados Validados */}
          {previewPlan && (
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-bold text-white">
                    Prévia da Importação
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="font-mono text-emerald-400 font-semibold tabular-nums">
                    {previewPlan.stats.createCount} novo(s)
                  </span>
                  <span className="text-slate-600">·</span>
                  <span className="font-mono text-sky-400 font-semibold tabular-nums">
                    {previewPlan.stats.updateCount} atualização(ões)
                  </span>
                  <span className="text-slate-600">·</span>
                  <span className="font-mono text-slate-400 tabular-nums">
                    {previewPlan.stats.skipCount} ignorado(s)
                  </span>
                  <span className="text-slate-600">·</span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      previewPlan.stats.errorCount > 0
                        ? 'text-rose-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {previewPlan.stats.errorCount} erro(s)
                  </span>
                </div>

                {previewPlan.stats.errorCount > 0 && (
                  <div className="flex items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setPreviewFilter('all')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        previewFilter === 'all'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Todas ({previewPlan.stats.totalRows})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewFilter('errors')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        previewFilter === 'errors'
                          ? 'bg-rose-950 text-rose-200 border border-rose-800'
                          : 'text-rose-400 hover:text-rose-300'
                      }`}
                    >
                      Somente erros ({previewPlan.stats.errorCount})
                    </button>
                  </div>
                )}
              </div>

              <div className="border border-slate-800 rounded-lg overflow-hidden">
                <div className="max-h-64 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#0B0F17] text-slate-400 uppercase text-[11px] sticky top-0">
                      <tr>
                        <th className="px-3 py-2 w-14 font-semibold">Linha</th>
                        <th className="px-3 py-2 w-28 font-semibold">Ação</th>
                        <th className="px-3 py-2 font-semibold">Registro</th>
                        <th className="px-3 py-2 font-semibold">
                          Dados / Motivo
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {visiblePreviewRows.map((row) => (
                        <tr
                          key={row.rowNumber}
                          className="hover:bg-slate-900/60"
                        >
                          <td className="px-3 py-2 font-mono text-slate-400 tabular-nums">
                            {row.rowNumber}
                          </td>
                          <td className="px-3 py-2 font-semibold whitespace-nowrap">
                            {row.status === 'create' && (
                              <span className="text-emerald-400">Novo</span>
                            )}
                            {row.status === 'update' && (
                              <span className="text-sky-400">Atualizar</span>
                            )}
                            {row.status === 'skip' && (
                              <span className="text-slate-400">Ignorado</span>
                            )}
                            {row.status === 'error' && (
                              <span className="text-rose-400">Erro</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-100 font-medium">
                            {row.label}
                          </td>
                          <td className="px-3 py-2 text-slate-400">
                            {row.reason ? (
                              <span className="text-rose-300">{row.reason}</span>
                            ) : (
                              row.secondaryLabel
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {previewPlan.rows.length > 100 && (
                  <div className="px-3 py-1.5 bg-[#0B0F17] border-t border-slate-800 text-[11px] text-slate-400">
                    Exibindo as primeiras 100 linhas de {previewPlan.rows.length} — todos os {actionableCount} registros válidos serão gravados ao confirmar.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Barra de Progresso e Resultado Final */}
          {progressInfo && isImporting && (
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-white inline-flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-orange-400" />
                  <span>{progressInfo.phase}</span>
                </span>
                <span className="font-mono text-slate-300 tabular-nums">
                  {progressInfo.processed} / {progressInfo.total}
                </span>
              </div>
              <div className="w-full h-2 rounded bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-orange-500 transition-all duration-200"
                  style={{
                    width: `${
                      progressInfo.total > 0
                        ? Math.min(
                            100,
                            Math.round(
                              (progressInfo.processed / progressInfo.total) *
                                100
                            )
                          )
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          {executionResult && (
            <div
              data-testid="csv-import-result-banner"
              className={`rounded-xl border p-4 text-xs flex items-start gap-3 ${
                executionResult.ok && executionResult.failedCount === 0
                  ? 'bg-emerald-950/40 border-emerald-800 text-emerald-100'
                  : 'bg-amber-950/40 border-amber-800 text-amber-100'
              }`}
            >
              {executionResult.ok && executionResult.failedCount === 0 ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <div className="font-bold text-sm">
                  {executionResult.ok
                    ? 'Importação concluída no ERP!'
                    : 'Importação finalizada com alertas'}
                </div>
                <div>
                  {executionResult.createdCount} cadastrado(s) ·{' '}
                  {executionResult.updatedCount} atualizado(s) ·{' '}
                  {executionResult.skippedCount} ignorado(s) ·{' '}
                  {executionResult.failedCount} falha(s).
                </div>
                {executionResult.errorMessage && (
                  <div className="text-rose-300">
                    {executionResult.errorMessage}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="px-5 py-4 bg-[#111827] border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-400">
            {previewPlan
              ? actionableCount > 0
                ? `${actionableCount} registro(s) pronto(s) para gravação em lote no Firestore.`
                : 'Nenhum registro novo ou para atualizar com os filtros atuais.'
              : 'Carregue um CSV/TXT ou cole os dados do IBExpert para visualizar a prévia.'}
          </div>

          <div className="flex items-center justify-end gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={isImporting}
              className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-40"
            >
              {executionResult ? 'Fechar' : 'Cancelar'}
            </button>
            <button
              type="button"
              disabled={
                isImporting || !previewPlan || actionableCount === 0
              }
              onClick={() => void handleConfirmImport()}
              data-testid="csv-confirm-import-btn"
              className="min-h-[40px] px-5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-slate-950 font-bold text-xs inline-flex items-center gap-2 cursor-pointer"
            >
              {isImporting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Importando...</span>
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  <span>
                    Importar {actionableCount > 0 ? `(${actionableCount})` : ''}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
