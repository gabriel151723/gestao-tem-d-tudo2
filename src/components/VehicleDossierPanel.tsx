import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  Check,
  Copy,
  FileDown,
  FileSpreadsheet,
  Gauge,
  History,
  MessageCircle,
  Package,
  Plus,
  Search,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  downloadCsvFile,
  formatCurrencyBRL,
  formatQuantityBr,
  type Order,
} from '../erp/erpLogic';
import {
  normalizeLicensePlateKey,
  type CustomerItem,
} from '../erp/customerSupplierRegistrations';
import { formatIsoDateBr, getTodayIsoDate } from '../erp/financialModule';
import type { CompanyProfile } from '../erp/serviceCatalog';
import type { ServiceOrderRecord } from '../erp/serviceOrderModule';
import {
  addDaysToIsoDate,
  buildVehicleDossiers,
  formatMileageKm,
  generateVehicleDossiersCsv,
  loadVehicleRevisionReminders,
  removeVehicleRevisionReminder,
  upsertVehicleRevisionReminder,
  type VehicleDossierSummary,
  type VehicleRevisionReminder,
  type VehicleRevisionStatus,
} from '../erp/vehicleDossierModule';
import { downloadVehicleDossierPdf } from '../erp/vehicleDossierPdfGenerator';

export interface VehicleDossierPanelProps {
  customers: CustomerItem[];
  serviceOrders: ServiceOrderRecord[];
  orders: Order[];
  companyProfile: CompanyProfile;
  initialPlate?: string | null;
  onClearInitialPlate?: () => void;
  onOpenNewOsForVehicle: (dossier: VehicleDossierSummary) => void;
  onOpenNewQuoteForVehicle?: (dossier: VehicleDossierSummary) => void;
}

type DossierListFilter = 'all' | 'alerts' | 'warranty' | 'history';
type DossierInnerTab = 'timeline' | 'parts' | 'mileage';

const REVISION_STATUS_LABEL: Record<VehicleRevisionStatus, string> = {
  vencida: 'Revisão vencida',
  proxima: 'Revisão próxima',
  agendada: 'Revisão agendada',
  sem_agendamento: 'Sem agendamento',
};

const REVISION_STATUS_TEXT_CLASS: Record<VehicleRevisionStatus, string> = {
  vencida: 'text-rose-400',
  proxima: 'text-amber-300',
  agendada: 'text-emerald-400',
  sem_agendamento: 'text-slate-500',
};

export const VehicleDossierPanel: React.FC<VehicleDossierPanelProps> = ({
  customers,
  serviceOrders,
  orders,
  companyProfile,
  initialPlate = null,
  onClearInitialPlate,
  onOpenNewOsForVehicle,
  onOpenNewQuoteForVehicle,
}) => {
  const [revisionReminders, setRevisionReminders] = useState<
    Record<string, VehicleRevisionReminder>
  >(() => loadVehicleRevisionReminders());
  const [searchTerm, setSearchTerm] = useState('');
  const [listFilter, setListFilter] = useState<DossierListFilter>('all');
  const [selectedPlateKey, setSelectedPlateKey] = useState<string>('');
  const [innerTab, setInnerTab] = useState<DossierInnerTab>('timeline');

  // Editor de revisão preventiva
  const [isEditingRevision, setIsEditingRevision] = useState(false);
  const [revDate, setRevDate] = useState('');
  const [revKm, setRevKm] = useState('');
  const [revSummary, setRevSummary] = useState('');
  const [revNotes, setRevNotes] = useState('');

  // Feedback local (cópia de mensagem / salvamento / PDF)
  const [copiedPlateKey, setCopiedPlateKey] = useState<string | null>(null);
  const [panelFeedback, setPanelFeedback] = useState<string | null>(null);

  const todayIso = getTodayIsoDate();

  const { dossiers, metrics } = useMemo(
    () =>
      buildVehicleDossiers({
        customers,
        serviceOrders,
        orders,
        revisionReminders,
        todayIso,
        companyName: companyProfile.companyName,
      }),
    [customers, serviceOrders, orders, revisionReminders, todayIso, companyProfile.companyName]
  );

  // Seleciona automaticamente a placa recebida por atalho externo (OS, Orçamento ou Clientes)
  useEffect(() => {
    if (!initialPlate) return;
    const key = normalizeLicensePlateKey(initialPlate);
    if (!key) return;
    setListFilter('all');
    const exists = dossiers.some((d) => d.plateKey === key);
    if (exists) {
      setSelectedPlateKey(key);
      setSearchTerm('');
    } else {
      setSearchTerm(initialPlate.toUpperCase());
    }
    setIsEditingRevision(false);
    setInnerTab('timeline');
    onClearInitialPlate?.();
  }, [initialPlate, dossiers, onClearInitialPlate]);

  const alertCount = metrics.revisionsOverdueCount + metrics.revisionsDueSoonCount;

  const filteredDossiers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const qPlate = normalizeLicensePlateKey(searchTerm);

    return dossiers.filter((d) => {
      if (
        listFilter === 'alerts' &&
        d.revisionStatus !== 'vencida' &&
        d.revisionStatus !== 'proxima'
      ) {
        return false;
      }
      if (listFilter === 'warranty' && d.activeWarranties.length === 0) {
        return false;
      }
      if (listFilter === 'history' && d.totalVisits === 0) {
        return false;
      }
      if (!q) return true;
      return (
        d.plateDisplay.toLowerCase().includes(q) ||
        (qPlate.length >= 2 && d.plateKey.includes(qPlate)) ||
        d.vehicleModel.toLowerCase().includes(q) ||
        d.customerName.toLowerCase().includes(q) ||
        (d.vehicleChassis || '').toLowerCase().includes(q) ||
        (d.customerPhone || '').toLowerCase().includes(q)
      );
    });
  }, [dossiers, listFilter, searchTerm]);

  const selectedDossier = useMemo(() => {
    if (filteredDossiers.length === 0) return null;
    return (
      filteredDossiers.find((d) => d.plateKey === selectedPlateKey) ||
      filteredDossiers[0]
    );
  }, [filteredDossiers, selectedPlateKey]);

  const showTempNote = (message: string) => {
    setPanelFeedback(message);
    window.setTimeout(() => {
      setPanelFeedback((prev) => (prev === message ? null : prev));
    }, 4000);
  };

  const openRevisionEditor = (dossier: VehicleDossierSummary) => {
    setRevDate(
      dossier.revisionReminder?.nextRevisionDate ||
        dossier.suggestedNextRevisionDate ||
        addDaysToIsoDate(todayIso, 180)
    );
    setRevKm(
      dossier.revisionReminder?.nextRevisionKm
        ? String(dossier.revisionReminder.nextRevisionKm)
        : dossier.suggestedNextRevisionKm
          ? String(dossier.suggestedNextRevisionKm)
          : ''
    );
    setRevSummary(
      dossier.revisionReminder?.serviceSummary ||
        'Troca de óleo, filtros e revisão preventiva geral'
    );
    setRevNotes(dossier.revisionReminder?.notes || '');
    setIsEditingRevision(true);
  };

  const handleSaveRevision = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDossier) return;
    const parsedKm = Number.parseInt(revKm.replace(/\D/g, ''), 10);
    const nextKm =
      Number.isFinite(parsedKm) && parsedKm > 0 ? parsedKm : undefined;
    const nextDate = /^\d{4}-\d{2}-\d{2}$/.test(revDate) ? revDate : undefined;

    if (!nextDate && !nextKm) {
      showTempNote('Informe ao menos a data ou a quilometragem da próxima revisão.');
      return;
    }

    const updated = upsertVehicleRevisionReminder(revisionReminders, {
      plateKey: selectedDossier.plateKey,
      nextRevisionDate: nextDate,
      nextRevisionKm: nextKm,
      serviceSummary:
        revSummary.trim() || 'Revisão preventiva periódica',
      notes: revNotes.trim() || undefined,
    });
    setRevisionReminders(updated);
    setIsEditingRevision(false);
    showTempNote(
      `Revisão preventiva da placa ${selectedDossier.plateDisplay} salva com sucesso.`
    );
  };

  const handleRemoveRevision = () => {
    if (!selectedDossier) return;
    const updated = removeVehicleRevisionReminder(
      revisionReminders,
      selectedDossier.plateKey
    );
    setRevisionReminders(updated);
    setIsEditingRevision(false);
    showTempNote(
      `Agendamento de revisão removido da placa ${selectedDossier.plateDisplay}.`
    );
  };

  const handleCopyWhatsAppMessage = async (dossier: VehicleDossierSummary) => {
    try {
      await navigator.clipboard.writeText(dossier.whatsappReminderMessage);
      setCopiedPlateKey(dossier.plateKey);
      window.setTimeout(() => {
        setCopiedPlateKey((prev) => (prev === dossier.plateKey ? null : prev));
      }, 2500);
    } catch {
      showTempNote('Não foi possível copiar a mensagem automaticamente.');
    }
  };

  const handleExportCsv = () => {
    if (filteredDossiers.length === 0) return;
    const csv = generateVehicleDossiersCsv(filteredDossiers);
    downloadCsvFile(csv, `prontuario_veiculos_${todayIso}.csv`);
    showTempNote(`CSV exportado com ${filteredDossiers.length} veículo(s).`);
  };

  const handleDownloadPdf = (dossier: VehicleDossierSummary) => {
    const filename = downloadVehicleDossierPdf({
      dossier,
      companyProfile,
      issueDateIso: todayIso,
    });
    showTempNote(`PDF gerado: ${filename}`);
  };

  return (
    <div className="space-y-5" data-testid="vehicle-dossier-panel">
      {/* 4 KPIs do Prontuário & Frota */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Veículos Rastreados
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">
            {metrics.totalVehicles}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {metrics.vehiclesWithHistory} com histórico de OS ou vendas
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Revisões em Alerta
          </div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              metrics.revisionsOverdueCount > 0
                ? 'text-rose-400'
                : metrics.revisionsDueSoonCount > 0
                  ? 'text-amber-300'
                  : 'text-emerald-400'
            }`}
          >
            {alertCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
            {metrics.revisionsOverdueCount} vencida(s) ·{' '}
            {metrics.revisionsDueSoonCount} próxima(s)
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Garantias Ativas
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-400 mt-1">
            {metrics.activeWarrantyVehiclesCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Veículos cobertos por OS concluída
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Faturamento na Frota
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-orange-400 mt-1">
            {formatCurrencyBRL(metrics.totalFleetRevenue)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            OS concluídas + vendas por placa
          </div>
        </div>
      </div>

      {panelFeedback && (
        <div
          role="status"
          className="rounded-lg px-4 py-2.5 text-xs flex items-center justify-between border bg-emerald-950/50 border-emerald-800/70 text-emerald-200"
        >
          <span>{panelFeedback}</span>
          <button
            type="button"
            onClick={() => setPanelFeedback(null)}
            className="text-emerald-400 hover:text-white cursor-pointer"
            aria-label="Fechar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Barra de Filtros + Busca + CSV */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg"
            role="tablist"
            aria-label="Filtrar veículos do prontuário"
          >
            {(
              [
                { id: 'all', label: `Todos (${metrics.totalVehicles})` },
                { id: 'alerts', label: `Revisões em Alerta (${alertCount})` },
                {
                  id: 'warranty',
                  label: `Garantia Ativa (${metrics.activeWarrantyVehiclesCount})`,
                },
                {
                  id: 'history',
                  label: `Com Histórico (${metrics.vehiclesWithHistory})`,
                },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={listFilter === f.id}
                onClick={() => setListFilter(f.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  listFilter === f.id
                    ? 'bg-orange-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={filteredDossiers.length === 0}
            onClick={handleExportCsv}
            className="px-3 py-2 rounded-lg bg-[#111827] hover:bg-slate-800 disabled:opacity-40 border border-slate-800 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-sky-400" />
            <span>Exportar CSV</span>
          </button>
        </div>

        <div className="relative w-full lg:w-80">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            data-testid="dossier-search-input"
            placeholder="Buscar placa, modelo, cliente ou chassi..."
            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none"
          />
        </div>
      </div>

      {/* Conteúdo Principal: Master-Detail */}
      {filteredDossiers.length === 0 ? (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-10 text-center space-y-2">
          <History className="w-8 h-8 text-slate-600 mx-auto" />
          <p className="text-sm font-semibold text-slate-200">
            Nenhum veículo encontrado para este filtro.
          </p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Cadastre placas na frota dos clientes ou registre Ordens de Serviço e Orçamentos com placa para montar o prontuário automático.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Coluna Esquerda: Lista de Veículos por Placa */}
          <div className="xl:col-span-4 bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-800 bg-[#0D131F] flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Placas ({filteredDossiers.length})</span>
              <span>Ordenado por urgência</span>
            </div>
            <div className="divide-y divide-slate-800/80 max-h-[700px] overflow-y-auto">
              {filteredDossiers.map((d) => {
                const isSelected = selectedDossier?.plateKey === d.plateKey;
                return (
                  <button
                    key={d.plateKey}
                    type="button"
                    data-testid={`dossier-list-item-${d.plateKey}`}
                    onClick={() => {
                      setSelectedPlateKey(d.plateKey);
                      setIsEditingRevision(false);
                    }}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-slate-800/80 ring-1 ring-inset ring-orange-500/60'
                        : 'hover:bg-slate-800/35'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-bold text-orange-300 tracking-wide">
                        {d.plateDisplay}
                      </span>
                      <span
                        className={`text-[11px] font-semibold ${
                          d.revisionStatus !== 'sem_agendamento'
                            ? REVISION_STATUS_TEXT_CLASS[d.revisionStatus]
                            : d.activeWarranties.length > 0
                              ? 'text-emerald-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {d.revisionStatus !== 'sem_agendamento'
                          ? REVISION_STATUS_LABEL[d.revisionStatus]
                          : d.activeWarranties.length > 0
                            ? `Garantia ativa (${d.activeWarranties.length})`
                            : 'Sem alerta'}
                      </span>
                    </div>

                    <div className="text-xs font-semibold text-white truncate mt-0.5">
                      {d.vehicleModel}
                      {d.vehicleYear ? (
                        <span className="text-slate-400 font-normal ml-1.5">
                          {d.vehicleYear}
                        </span>
                      ) : null}
                    </div>

                    <div className="text-[11px] text-slate-400 truncate mt-0.5">
                      {d.customerName}
                    </div>

                    <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-1 flex flex-wrap items-center gap-x-1.5">
                      <span>{d.osCount} OS</span>
                      <span className="text-slate-600">&middot;</span>
                      <span>{d.ordersCount} Pedido(s)</span>
                      {d.lastMileage ? (
                        <>
                          <span className="text-slate-600">&middot;</span>
                          <span>{formatMileageKm(d.lastMileage)}</span>
                        </>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Coluna Direita: Prontuário Detalhado da Placa Selecionada */}
          {selectedDossier && (
            <div className="xl:col-span-8 space-y-4">
              {/* Cabeçalho do Veículo + Ações Rápidas */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span
                        data-testid="dossier-active-plate"
                        className="font-mono text-lg font-bold text-orange-300 tracking-wider"
                      >
                        {selectedDossier.plateDisplay}
                      </span>
                      <span className="text-slate-600">&middot;</span>
                      <h3 className="text-base font-bold text-white truncate">
                        {selectedDossier.vehicleModel}
                      </h3>
                    </div>

                    <div className="text-xs text-slate-300 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-semibold text-slate-100">
                        {selectedDossier.customerName}
                      </span>
                      {selectedDossier.customerPhone && (
                        <>
                          <span className="text-slate-600">&middot;</span>
                          <span className="font-mono tabular-nums text-slate-300">
                            {selectedDossier.customerPhone}
                          </span>
                        </>
                      )}
                      {selectedDossier.customerDocument && (
                        <>
                          <span className="text-slate-600">&middot;</span>
                          <span className="font-mono tabular-nums text-slate-400">
                            {selectedDossier.customerDocument}
                          </span>
                        </>
                      )}
                      {selectedDossier.customerCityState && (
                        <>
                          <span className="text-slate-600">&middot;</span>
                          <span className="text-slate-400">
                            {selectedDossier.customerCityState}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="text-[11px] font-mono tabular-nums text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5">
                      {selectedDossier.vehicleEngine && (
                        <>
                          <span>Motor {selectedDossier.vehicleEngine}</span>
                          <span className="text-slate-600">&middot;</span>
                        </>
                      )}
                      {selectedDossier.vehicleYear && (
                        <>
                          <span>Ano {selectedDossier.vehicleYear}</span>
                          <span className="text-slate-600">&middot;</span>
                        </>
                      )}
                      {selectedDossier.vehicleChassis && (
                        <>
                          <span>Chassi {selectedDossier.vehicleChassis}</span>
                          <span className="text-slate-600">&middot;</span>
                        </>
                      )}
                      <span>Último KM: {formatMileageKm(selectedDossier.lastMileage)}</span>
                      <span className="text-slate-600">&middot;</span>
                      <span className="text-orange-300 font-semibold">
                        Investido: {formatCurrencyBRL(selectedDossier.totalSpent)}
                      </span>
                    </div>
                  </div>

                  {/* Ações Rápidas */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      data-testid="dossier-new-os-btn"
                      onClick={() => onOpenNewOsForVehicle(selectedDossier)}
                      className="px-3 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      <span>Nova OS</span>
                    </button>

                    {onOpenNewQuoteForVehicle && (
                      <button
                        type="button"
                        data-testid="dossier-new-quote-btn"
                        onClick={() => onOpenNewQuoteForVehicle(selectedDossier)}
                        className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShoppingCart className="w-3.5 h-3.5 text-orange-400" />
                        <span>Novo Orçamento</span>
                      </button>
                    )}

                    {selectedDossier.whatsappReminderUrl ? (
                      <a
                        href={selectedDossier.whatsappReminderUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-testid="dossier-whatsapp-link"
                        className="px-3 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 font-semibold text-xs inline-flex items-center gap-1.5"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>WhatsApp</span>
                      </a>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => void handleCopyWhatsAppMessage(selectedDossier)}
                      title="Copiar texto de lembrete para WhatsApp"
                      className="px-2.5 py-2 rounded-lg bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedPlateKey === selectedDossier.plateKey ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copiar Msg</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      data-testid="dossier-pdf-btn"
                      onClick={() => handleDownloadPdf(selectedDossier)}
                      className="px-3 py-2 rounded-lg bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileDown className="w-3.5 h-3.5 text-sky-400" />
                      <span>PDF Prontuário</span>
                    </button>
                  </div>
                </div>

                {/* Garantias Automáticas + Revisão Preventiva */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-slate-800">
                  {/* Garantias Automáticas */}
                  <div className="rounded-lg bg-[#0B0F17] border border-slate-800 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white inline-flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-400" />
                        <span>Garantias Automáticas das OS</span>
                      </span>
                      {selectedDossier.expiredWarrantiesCount > 0 && (
                        <span className="text-[11px] font-mono text-slate-500">
                          {selectedDossier.expiredWarrantiesCount} encerrada(s)
                        </span>
                      )}
                    </div>

                    {selectedDossier.activeWarranties.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        Nenhuma OS concluída com garantia vigente nesta placa.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {selectedDossier.activeWarranties.map((w) => (
                          <div
                            key={w.osId}
                            className="text-xs border-t first:border-t-0 border-slate-800/80 pt-1.5 first:pt-0 space-y-0.5"
                          >
                            <div className="flex items-center justify-between gap-2 font-mono tabular-nums">
                              <span className="font-bold text-emerald-300">
                                {w.osNumber} ({w.warrantyDays}d)
                              </span>
                              <span className="text-emerald-400 font-semibold">
                                até {formatIsoDateBr(w.expiresDateIso)} · resta{' '}
                                {w.daysRemaining}d
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-400 truncate">
                              {w.summary}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Revisão Preventiva */}
                  <div className="rounded-lg bg-[#0B0F17] border border-slate-800 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white inline-flex items-center gap-1.5">
                        <CalendarClock className="w-4 h-4 text-orange-400" />
                        <span>Revisão Preventiva</span>
                      </span>
                      <button
                        type="button"
                        data-testid="dossier-edit-revision-btn"
                        onClick={() => openRevisionEditor(selectedDossier)}
                        className="text-[11px] font-semibold text-orange-400 hover:text-orange-300 cursor-pointer"
                      >
                        {selectedDossier.revisionReminder
                          ? 'Editar revisão'
                          : '+ Agendar revisão'}
                      </button>
                    </div>

                    {selectedDossier.revisionReminder ? (
                      <div className="space-y-1 text-xs">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-semibold">
                          <span
                            className={
                              REVISION_STATUS_TEXT_CLASS[
                                selectedDossier.revisionStatus
                              ]
                            }
                          >
                            {REVISION_STATUS_LABEL[selectedDossier.revisionStatus]}
                          </span>
                          {selectedDossier.revisionReminder.nextRevisionDate && (
                            <>
                              <span className="text-slate-600">&middot;</span>
                              <span className="font-mono tabular-nums text-slate-200">
                                {formatIsoDateBr(
                                  selectedDossier.revisionReminder.nextRevisionDate
                                )}
                                {selectedDossier.revisionDaysDelta !== null
                                  ? selectedDossier.revisionDaysDelta < 0
                                    ? ` (${Math.abs(selectedDossier.revisionDaysDelta)}d atraso)`
                                    : ` (em ${selectedDossier.revisionDaysDelta}d)`
                                  : ''}
                              </span>
                            </>
                          )}
                          {selectedDossier.revisionReminder.nextRevisionKm && (
                            <>
                              <span className="text-slate-600">&middot;</span>
                              <span className="font-mono tabular-nums text-slate-200">
                                {formatMileageKm(
                                  selectedDossier.revisionReminder.nextRevisionKm
                                )}
                                {selectedDossier.revisionKmRemaining !== null
                                  ? selectedDossier.revisionKmRemaining <= 0
                                    ? ' (atingido)'
                                    : ` (faltam ${selectedDossier.revisionKmRemaining.toLocaleString('pt-BR')} km)`
                                  : ''}
                              </span>
                            </>
                          )}
                        </div>
                        <p className="text-slate-300">
                          {selectedDossier.revisionReminder.serviceSummary}
                        </p>
                        {selectedDossier.revisionReminder.notes && (
                          <p className="text-[11px] text-slate-400">
                            {selectedDossier.revisionReminder.notes}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-1 text-xs text-slate-400">
                        <p>Nenhuma revisão manual agendada ainda.</p>
                        {(selectedDossier.suggestedNextRevisionDate ||
                          selectedDossier.suggestedNextRevisionKm) && (
                          <p className="text-[11px] text-slate-300 font-mono tabular-nums">
                            Sugestão automática:{' '}
                            {[
                              selectedDossier.suggestedNextRevisionDate
                                ? formatIsoDateBr(
                                    selectedDossier.suggestedNextRevisionDate
                                  )
                                : '',
                              selectedDossier.suggestedNextRevisionKm
                                ? formatMileageKm(
                                    selectedDossier.suggestedNextRevisionKm
                                  )
                                : '',
                            ]
                              .filter(Boolean)
                              .join(' ou ')}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Formulário Inline de Agendamento / Edição de Revisão */}
                {isEditingRevision && (
                  <form
                    onSubmit={handleSaveRevision}
                    className="rounded-lg bg-[#0B0F17] border border-orange-500/40 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">
                        Configurar Próxima Revisão — {selectedDossier.plateDisplay}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setRevDate(addDaysToIsoDate(todayIso, 90))}
                          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200 cursor-pointer"
                        >
                          +3 meses
                        </button>
                        <button
                          type="button"
                          onClick={() => setRevDate(addDaysToIsoDate(todayIso, 180))}
                          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200 cursor-pointer"
                        >
                          +6 meses
                        </button>
                        <button
                          type="button"
                          onClick={() => setRevDate(addDaysToIsoDate(todayIso, 365))}
                          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200 cursor-pointer"
                        >
                          +12 meses
                        </button>
                        {selectedDossier.lastMileage ? (
                          <button
                            type="button"
                            onClick={() =>
                              setRevKm(String((selectedDossier.lastMileage || 0) + 10_000))
                            }
                            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-orange-300 cursor-pointer"
                          >
                            +10.000 km
                          </button>
                        ) : null}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                          Data Prevista
                        </label>
                        <input
                          type="date"
                          value={revDate}
                          onChange={(e) => setRevDate(e.target.value)}
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                          Quilometragem Prevista (km)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step={500}
                          value={revKm}
                          onChange={(e) => setRevKm(e.target.value)}
                          placeholder="Ex.: 135000"
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums text-white outline-none"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                          Serviço Previsto
                        </label>
                        <input
                          type="text"
                          maxLength={200}
                          value={revSummary}
                          onChange={(e) => setRevSummary(e.target.value)}
                          placeholder="Ex.: Troca de óleo motor, filtros e inspeção de mangueiras"
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Observações Internas (opcional)
                      </label>
                      <input
                        type="text"
                        maxLength={400}
                        value={revNotes}
                        onChange={(e) => setRevNotes(e.target.value)}
                        placeholder="Ex.: Cliente pediu aviso 1 semana antes por WhatsApp"
                        className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div>
                        {selectedDossier.revisionReminder && (
                          <button
                            type="button"
                            onClick={handleRemoveRevision}
                            className="px-3 py-1.5 rounded-lg border border-rose-700/60 text-rose-300 hover:bg-rose-950/60 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remover Agendamento</span>
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setIsEditingRevision(false)}
                          className="px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:text-white text-xs font-semibold cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          data-testid="dossier-save-revision-btn"
                          className="px-3.5 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Salvar Revisão</span>
                        </button>
                      </div>
                    </div>
                  </form>
                )}
              </div>

              {/* Sub-abas Internas do Prontuário */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-800 bg-[#0D131F] flex flex-wrap items-center gap-2">
                  {(
                    [
                      {
                        id: 'timeline',
                        label: `Linha do Tempo (${selectedDossier.events.length})`,
                        icon: History,
                      },
                      {
                        id: 'parts',
                        label: `Peças & Serviços (${selectedDossier.partsHistory.length})`,
                        icon: Package,
                      },
                      {
                        id: 'mileage',
                        label: `Evolução de KM (${selectedDossier.mileageHistory.length})`,
                        icon: Gauge,
                      },
                    ] as const
                  ).map((tab) => {
                    const Icon = tab.icon;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setInnerTab(tab.id)}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          innerTab === tab.id
                            ? 'bg-slate-800 text-white ring-1 ring-inset ring-slate-700'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <Icon
                          className={`w-3.5 h-3.5 ${
                            innerTab === tab.id ? 'text-orange-400' : 'text-slate-500'
                          }`}
                        />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Aba 1: Linha do Tempo Cronológica */}
                {innerTab === 'timeline' && (
                  <div className="divide-y divide-slate-800/80">
                    {selectedDossier.events.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-400">
                        Nenhuma OS ou Pedido registrado ainda para a placa{' '}
                        <strong className="font-mono text-orange-300">
                          {selectedDossier.plateDisplay}
                        </strong>
                        . Use os botões acima para abrir a primeira OS ou orçamento.
                      </div>
                    ) : (
                      selectedDossier.events.map((ev) => (
                        <div key={ev.id} className="p-4 space-y-2">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono">
                              <span className="text-slate-400 tabular-nums">
                                {formatIsoDateBr(ev.dateIso)}
                              </span>
                              <span className="text-slate-600">&middot;</span>
                              <span
                                className={`font-bold ${
                                  ev.eventType === 'os'
                                    ? 'text-orange-400'
                                    : 'text-sky-400'
                                }`}
                              >
                                {ev.referenceCode}
                              </span>
                              <span className="text-slate-600">&middot;</span>
                              <span className="font-sans font-semibold text-slate-200">
                                {ev.eventType === 'os'
                                  ? `Oficina · ${ev.statusLabel}`
                                  : `Venda/Orçamento · ${ev.statusLabel}`}
                              </span>
                              {ev.mileageNumber ? (
                                <>
                                  <span className="text-slate-600">&middot;</span>
                                  <span className="text-slate-300 tabular-nums">
                                    {formatMileageKm(ev.mileageNumber)}
                                  </span>
                                </>
                              ) : null}
                              {ev.responsibleName && (
                                <>
                                  <span className="text-slate-600">&middot;</span>
                                  <span className="font-sans text-slate-400">
                                    {ev.eventType === 'os' ? 'Mecânico: ' : 'Vendedor: '}
                                    {ev.responsibleName}
                                  </span>
                                </>
                              )}
                            </div>

                            <div className="text-sm font-bold font-mono tabular-nums text-white shrink-0">
                              {formatCurrencyBRL(ev.totalValue)}
                            </div>
                          </div>

                          {ev.linkedToOsNumber && (
                            <p className="text-[11px] text-slate-400">
                              Faturamento vinculado à{' '}
                              <span className="font-mono text-orange-300">
                                {ev.linkedToOsNumber}
                              </span>{' '}
                              (não somado em duplicidade no total acumulado).
                            </p>
                          )}

                          {ev.reportedDefect && (
                            <p className="text-xs text-slate-300">
                              <strong className="text-slate-400">Relato:</strong>{' '}
                              {ev.reportedDefect}
                            </p>
                          )}
                          {ev.technicalDiagnosis && (
                            <p className="text-xs text-slate-300">
                              <strong className="text-slate-400">Diagnóstico:</strong>{' '}
                              {ev.technicalDiagnosis}
                            </p>
                          )}

                          {ev.warrantyActive && ev.warrantyExpiresIso && (
                            <p className="text-[11px] font-semibold text-emerald-400">
                              Garantia ativa de {ev.warrantyDays} dias — válida até{' '}
                              {formatIsoDateBr(ev.warrantyExpiresIso)} (restam{' '}
                              {ev.warrantyDaysRemaining} dia(s))
                            </p>
                          )}

                          {ev.items.length > 0 && (
                            <div className="rounded-lg bg-[#0B0F17] border border-slate-800/90 overflow-hidden mt-2">
                              <div className="divide-y divide-slate-800/70">
                                {ev.items.map((line, idx) => (
                                  <div
                                    key={`${ev.id}-line-${idx}`}
                                    className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                                  >
                                    <div className="min-w-0 truncate text-slate-200">
                                      <span className="font-mono text-slate-400 mr-1.5">
                                        {formatQuantityBr(line.quantity)}x
                                      </span>
                                      <span
                                        className={
                                          line.itemType === 'service'
                                            ? 'text-cyan-300'
                                            : 'text-slate-200'
                                        }
                                      >
                                        {line.name}
                                      </span>
                                      {line.sku && (
                                        <span className="font-mono text-slate-500 ml-1.5">
                                          [{line.sku}]
                                        </span>
                                      )}
                                    </div>
                                    <span className="font-mono tabular-nums text-slate-300 shrink-0">
                                      {formatCurrencyBRL(line.subtotal)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {/* Aba 2: Peças & Serviços Consolidados */}
                {innerTab === 'parts' && (
                  <div>
                    {selectedDossier.partsHistory.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-400">
                        Nenhuma peça ou serviço registrado nesta placa ainda.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-800 bg-[#0B0F17] text-[11px] font-semibold text-slate-400">
                              <th className="py-2.5 px-4">Tipo</th>
                              <th className="py-2.5 px-4">Item / Serviço</th>
                              <th className="py-2.5 px-3 text-right">Qtd. Total</th>
                              <th className="py-2.5 px-3 text-right">Vezes</th>
                              <th className="py-2.5 px-3">Última Troca</th>
                              <th className="py-2.5 px-4 text-right">Último Unit.</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/80 text-xs">
                            {selectedDossier.partsHistory.map((row) => (
                              <tr
                                key={row.key}
                                className="hover:bg-slate-800/30 transition-colors"
                              >
                                <td className="py-2.5 px-4 whitespace-nowrap">
                                  <span
                                    className={`text-[11px] font-semibold ${
                                      row.itemType === 'service'
                                        ? 'text-cyan-300'
                                        : 'text-orange-300'
                                    }`}
                                  >
                                    {row.itemType === 'service' ? 'Serviço' : 'Peça'}
                                  </span>
                                </td>
                                <td className="py-2.5 px-4">
                                  <div className="font-medium text-white">
                                    {row.name}
                                  </div>
                                  {row.sku && (
                                    <div className="text-[11px] font-mono text-slate-500">
                                      SKU {row.sku}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">
                                  {formatQuantityBr(row.totalQty)}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
                                  {row.occurrences}x
                                </td>
                                <td className="py-2.5 px-3 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                                  {formatIsoDateBr(row.lastDateIso)}{' '}
                                  <span className="text-slate-500">
                                    ({row.lastReferenceCode})
                                  </span>
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">
                                  {formatCurrencyBRL(row.lastUnitPrice)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {/* Aba 3: Evolução de Quilometragem */}
                {innerTab === 'mileage' && (
                  <div>
                    {selectedDossier.mileageHistory.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-400">
                        Nenhuma leitura de KM registrada nas OS desta placa. Informe a quilometragem ao abrir uma OS para acompanhar a evolução.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-800 bg-[#0B0F17] text-[11px] font-semibold text-slate-400">
                              <th className="py-2.5 px-4">Data</th>
                              <th className="py-2.5 px-4">Ordem de Serviço</th>
                              <th className="py-2.5 px-4 text-right">Quilometragem</th>
                              <th className="py-2.5 px-4 text-right">Rodado desde anterior</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/80 text-xs">
                            {selectedDossier.mileageHistory.map((pt, idx) => {
                              const prevPt =
                                selectedDossier.mileageHistory[idx + 1];
                              const delta =
                                prevPt && pt.mileage >= prevPt.mileage
                                  ? pt.mileage - prevPt.mileage
                                  : null;
                              return (
                                <tr
                                  key={`${pt.osNumber}-${pt.dateIso}-${idx}`}
                                  className="hover:bg-slate-800/30"
                                >
                                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-300">
                                    {formatIsoDateBr(pt.dateIso)}
                                  </td>
                                  <td className="py-2.5 px-4 font-mono font-semibold text-orange-300">
                                    {pt.osNumber}
                                  </td>
                                  <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-white">
                                    {formatMileageKm(pt.mileage)}
                                  </td>
                                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-400">
                                    {delta !== null
                                      ? `+${delta.toLocaleString('pt-BR')} km`
                                      : '—'}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
