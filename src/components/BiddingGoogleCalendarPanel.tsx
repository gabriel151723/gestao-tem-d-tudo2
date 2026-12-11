import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CalendarCheck2,
  CalendarPlus,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearCachedGoogleCalendarAccessToken,
  connectGoogleCalendarAccess,
  getCachedGoogleCalendarAccessToken,
  subscribeGoogleCalendarToken,
} from '../firebase';
import {
  formatIsoDateToPtBr,
  type CompanyCertificateItem,
  type PublicBidItem,
} from '../erp/biddingModule';
import {
  CALENDAR_KIND_LABELS,
  GoogleCalendarAuthError,
  buildDesiredCalendarDeadlines,
  computeCalendarSyncPlan,
  deleteGoogleCalendarEvent,
  listSyncedErpCalendarEvents,
  upsertGoogleCalendarEvent,
  type BiddingCalendarEventKind,
  type CalendarSyncPlanItem,
  type SyncedGoogleCalendarEvent,
} from '../erp/googleCalendarSync';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

interface BiddingGoogleCalendarPanelProps {
  bids: PublicBidItem[];
  certificates: CompanyCertificateItem[];
  onNotify?: (type: 'success' | 'error', message: string) => void;
}

type KindFilter = 'ALL' | 'bids' | 'deliveries' | 'certificates';

type PendingConfirmation =
  | {
      mode: 'sync';
      items: CalendarSyncPlanItem[];
      title: string;
      description: string;
    }
  | {
      mode: 'delete';
      event: SyncedGoogleCalendarEvent;
      title: string;
      description: string;
    };

function getKindColorClass(kind: BiddingCalendarEventKind): string {
  switch (kind) {
    case 'bid_session':
      return 'text-orange-400';
    case 'bid_delivery':
      return 'text-rose-400';
    case 'bid_contract':
      return 'text-amber-400';
    case 'certificate_expiry':
      return 'text-cyan-400';
  }
}

export const BiddingGoogleCalendarPanel: React.FC<
  BiddingGoogleCalendarPanelProps
> = ({ bids, certificates, onNotify }) => {
  const [accessToken, setAccessToken] = useState<string | null>(() =>
    getCachedGoogleCalendarAccessToken()
  );
  const [connectedEmail, setConnectedEmail] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isLoadingEvents, setIsLoadingEvents] = useState(false);
  const [syncedEvents, setSyncedEvents] = useState<SyncedGoogleCalendarEvent[]>(
    []
  );
  const [hasLoadedRemoteOnce, setHasLoadedRemoteOnce] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [panelSuccess, setPanelSuccess] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<KindFilter>('ALL');

  // Diálogo obrigatório de confirmação antes de qualquer criação, atualização ou exclusão no Google Agenda
  const [pendingConfirm, setPendingConfirm] =
    useState<PendingConfirmation | null>(null);
  const [isExecutingMutation, setIsExecutingMutation] = useState(false);

  const confirmModalRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: Boolean(pendingConfirm),
    onClose: () => {
      if (!isExecutingMutation) setPendingConfirm(null);
    },
    disableEscape: isExecutingMutation,
  });

  useEffect(() => {
    return subscribeGoogleCalendarToken((nextToken) => {
      setAccessToken(nextToken);
      if (!nextToken) {
        setHasLoadedRemoteOnce(false);
      }
    });
  }, []);

  const desiredDeadlines = useMemo(
    () => buildDesiredCalendarDeadlines(bids, certificates),
    [bids, certificates]
  );

  const syncPlan = useMemo(
    () => computeCalendarSyncPlan(desiredDeadlines, syncedEvents),
    [desiredDeadlines, syncedEvents]
  );

  const refreshRemoteEvents = useCallback(
    async (tokenToUse: string) => {
      setIsLoadingEvents(true);
      setPanelError(null);
      try {
        const events = await listSyncedErpCalendarEvents(tokenToUse);
        setSyncedEvents(events);
        setHasLoadedRemoteOnce(true);
      } catch (err) {
        if (err instanceof GoogleCalendarAuthError) {
          clearCachedGoogleCalendarAccessToken();
          setPanelError(err.message);
        } else {
          setPanelError(
            err instanceof Error
              ? err.message
              : 'Erro ao consultar eventos no Google Agenda.'
          );
        }
      } finally {
        setIsLoadingEvents(false);
      }
    },
    []
  );

  useEffect(() => {
    if (accessToken && !hasLoadedRemoteOnce && !isLoadingEvents) {
      void refreshRemoteEvents(accessToken);
    }
  }, [accessToken, hasLoadedRemoteOnce, isLoadingEvents, refreshRemoteEvents]);

  const handleConnectGoogleCalendar = async () => {
    setIsConnecting(true);
    setPanelError(null);
    setPanelSuccess(null);
    try {
      const res = await connectGoogleCalendarAccess();
      setConnectedEmail(res.email);
      setAccessToken(res.accessToken);
      await refreshRemoteEvents(res.accessToken);
      const msg = res.email
        ? `Google Agenda conectado com a conta ${res.email}.`
        : 'Google Agenda conectado com sucesso.';
      setPanelSuccess(msg);
      onNotify?.('success', msg);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível conectar ao Google Agenda.';
      setPanelError(msg);
    } finally {
      setIsConnecting(false);
    }
  };

  const filteredPlanItems = useMemo(() => {
    return syncPlan.items.filter((item) => {
      if (kindFilter === 'ALL') return true;
      if (kindFilter === 'bids') return item.desired.kind === 'bid_session';
      if (kindFilter === 'deliveries') {
        return (
          item.desired.kind === 'bid_delivery' ||
          item.desired.kind === 'bid_contract'
        );
      }
      return item.desired.kind === 'certificate_expiry';
    });
  }, [syncPlan.items, kindFilter]);

  const pendingSyncItems = useMemo(
    () => syncPlan.items.filter((it) => it.operation !== 'up_to_date'),
    [syncPlan.items]
  );

  const requestSyncSingle = (item: CalendarSyncPlanItem) => {
    const isUpdate = item.operation === 'update';
    setPendingConfirm({
      mode: 'sync',
      items: [item],
      title: isUpdate
        ? 'Confirmar atualização no Google Agenda?'
        : 'Confirmar criação de evento no Google Agenda?',
      description: isUpdate
        ? `O evento "${item.desired.summary}" será atualizado na sua agenda principal do Google com a nova data/detalhes do ERP.`
        : `O evento "${item.desired.summary}" será criado na sua agenda principal do Google com lembretes automáticos (${item.desired.reminderLabel}).`,
    });
  };

  const requestSyncAllPending = () => {
    if (pendingSyncItems.length === 0) return;
    const createCount = pendingSyncItems.filter(
      (i) => i.operation === 'create'
    ).length;
    const updateCount = pendingSyncItems.filter(
      (i) => i.operation === 'update'
    ).length;
    const parts = [
      createCount > 0 ? `criar ${createCount} novo(s) evento(s)` : null,
      updateCount > 0
        ? `atualizar ${updateCount} evento(s) existente(s)`
        : null,
    ].filter(Boolean);

    setPendingConfirm({
      mode: 'sync',
      items: pendingSyncItems,
      title: `Sincronizar ${pendingSyncItems.length} prazo(s) com o Google Agenda?`,
      description: `Esta ação vai ${parts.join(' e ')} na sua agenda principal do Google, com lembretes automáticos configurados para cada prazo.`,
    });
  };

  const requestDeleteEvent = (event: SyncedGoogleCalendarEvent) => {
    setPendingConfirm({
      mode: 'delete',
      event,
      title: 'Remover evento do Google Agenda?',
      description: `O evento "${event.summary}" (${formatIsoDateToPtBr(event.startDate)}) será excluído permanentemente do seu Google Agenda. O registro no ERP não será apagado.`,
    });
  };

  const handleConfirmMutation = async () => {
    if (!pendingConfirm || !accessToken || isExecutingMutation) return;
    setIsExecutingMutation(true);
    setPanelError(null);
    setPanelSuccess(null);

    try {
      if (pendingConfirm.mode === 'sync') {
        let created = 0;
        let updated = 0;
        for (const item of pendingConfirm.items) {
          await upsertGoogleCalendarEvent(accessToken, item);
          if (item.operation === 'update') updated += 1;
          else created += 1;
        }
        await refreshRemoteEvents(accessToken);
        const summaryParts = [
          created > 0 ? `${created} criado(s)` : null,
          updated > 0 ? `${updated} atualizado(s)` : null,
        ].filter(Boolean);
        const msg = `Google Agenda sincronizado: ${summaryParts.join(' e ')}.`;
        setPanelSuccess(msg);
        onNotify?.('success', msg);
      } else {
        await deleteGoogleCalendarEvent(accessToken, pendingConfirm.event.id);
        await refreshRemoteEvents(accessToken);
        const msg = `Evento "${pendingConfirm.event.summary}" removido do Google Agenda.`;
        setPanelSuccess(msg);
        onNotify?.('success', msg);
      }
      setPendingConfirm(null);
    } catch (err) {
      if (err instanceof GoogleCalendarAuthError) {
        clearCachedGoogleCalendarAccessToken();
        setPendingConfirm(null);
        setPanelError(err.message);
      } else {
        const msg =
          err instanceof Error
            ? err.message
            : 'Erro ao atualizar o Google Agenda.';
        setPanelError(msg);
      }
    } finally {
      setIsExecutingMutation(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="bidding-google-calendar-panel">
      {/* Cabeçalho de Conexão Google Agenda */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
              accessToken
                ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-400'
                : 'bg-slate-900 border-slate-700 text-orange-400'
            }`}
          >
            {accessToken ? (
              <CalendarCheck2 className="w-5 h-5" aria-hidden="true" />
            ) : (
              <Calendar className="w-5 h-5" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
              <h4 className="text-sm font-bold text-white">
                Sincronização com Google Agenda
              </h4>
              <span
                className={`text-xs font-mono font-semibold ${
                  accessToken ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {accessToken ? 'Conectado' : 'Aguardando conexão'}
              </span>
              {connectedEmail && accessToken && (
                <span className="text-xs font-mono text-slate-400 truncate">
                  · {connectedEmail}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Sincronize sessões de pregão, prazos de entrega de empenhos,
              vencimentos de contratos/ARP e validade das certidões (CNDs) direto
              na sua agenda do Google com lembretes no celular e no computador.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {!accessToken ? (
            <button
              type="button"
              data-testid="connect-google-calendar-btn"
              disabled={isConnecting}
              onClick={() => void handleConnectGoogleCalendar()}
              className="min-h-[42px] px-4 py-2 rounded-lg bg-white hover:bg-slate-100 disabled:opacity-60 text-[#1F1F1F] border border-slate-300 font-semibold text-xs transition-colors inline-flex items-center gap-2.5 whitespace-nowrap cursor-pointer shadow-xs"
            >
              {isConnecting ? (
                <Loader2
                  className="w-4 h-4 animate-spin text-slate-700 shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <svg
                  className="w-4 h-4 shrink-0"
                  viewBox="0 0 48 48"
                  aria-hidden="true"
                >
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
              )}
              <span>
                {isConnecting
                  ? 'Conectando...'
                  : 'Conectar com Google Agenda'}
              </span>
            </button>
          ) : (
            <>
              <button
                type="button"
                data-testid="refresh-google-calendar-btn"
                disabled={isLoadingEvents}
                onClick={() => void refreshRemoteEvents(accessToken)}
                className="min-h-[38px] px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${isLoadingEvents ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Atualizar</span>
              </button>

              <button
                type="button"
                data-testid="sync-all-google-calendar-btn"
                disabled={isLoadingEvents || pendingSyncItems.length === 0}
                onClick={requestSyncAllPending}
                className="min-h-[38px] px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-45 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <CalendarPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  {pendingSyncItems.length > 0
                    ? `Sincronizar Pendentes (${pendingSyncItems.length})`
                    : 'Tudo Sincronizado'}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Avisos de erro ou sucesso */}
      {panelError && (
        <div
          role="alert"
          data-testid="google-calendar-error"
          className="bg-rose-950/75 border border-rose-500/40 rounded-xl px-4 py-3 text-xs text-rose-100 flex items-center justify-between gap-3"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{panelError}</span>
          </span>
          <button
            type="button"
            onClick={() => setPanelError(null)}
            aria-label="Fechar erro"
            className="text-rose-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {panelSuccess && (
        <div
          role="status"
          data-testid="google-calendar-success"
          className="bg-emerald-950/75 border border-emerald-500/40 rounded-xl px-4 py-3 text-xs text-emerald-100 flex items-center justify-between gap-3"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{panelSuccess}</span>
          </span>
          <button
            type="button"
            onClick={() => setPanelSuccess(null)}
            aria-label="Fechar aviso"
            className="text-emerald-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Faixa de KPIs de Sincronização */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-400">
            Prazos Mapeados no ERP
          </div>
          <div className="text-xl font-bold font-mono text-white tabular-nums mt-0.5">
            {desiredDeadlines.length}
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-400">Já na Google Agenda</div>
          <div className="text-xl font-bold font-mono text-emerald-400 tabular-nums mt-0.5">
            {accessToken ? syncPlan.upToDateCount : '—'}
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-400">
            Novos para Agendar
          </div>
          <div className="text-xl font-bold font-mono text-orange-400 tabular-nums mt-0.5">
            {accessToken ? syncPlan.toCreateCount : desiredDeadlines.length}
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-400">
            Atualizações Pendentes
          </div>
          <div className="text-xl font-bold font-mono text-amber-400 tabular-nums mt-0.5">
            {accessToken ? syncPlan.toUpdateCount : '—'}
          </div>
        </div>
      </div>

      {/* Filtro segmentado + Tabela de Prazos */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 bg-[#0B0F17] border border-slate-800 rounded-lg p-1">
            {(
              [
                { id: 'ALL', label: `Todos (${syncPlan.items.length})` },
                { id: 'bids', label: 'Pregões' },
                { id: 'deliveries', label: 'Entregas & Contratos' },
                { id: 'certificates', label: 'Certidões (CNDs)' },
              ] as Array<{ id: KindFilter; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setKindFilter(opt.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  kindFilter === opt.id
                    ? 'bg-orange-500 text-slate-950 font-bold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {isLoadingEvents && (
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-400" />
              <span>Consultando Google Agenda...</span>
            </span>
          )}
        </div>

        {filteredPlanItems.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-bold text-white">
              Nenhum prazo com data cadastrada neste filtro
            </p>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Cadastre a data da sessão do pregão, prazo de entrega do empenho,
              vigência do contrato ou validade das certidões para sincronizá-los
              com o Google Agenda.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0D131F] text-slate-400">
                  <th className="py-3 px-4 whitespace-nowrap">Data / Hora</th>
                  <th className="py-3 px-4">Evento &amp; Lembretes</th>
                  <th className="py-3 px-4 whitespace-nowrap">
                    Status na Agenda
                  </th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">
                    Ações
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {filteredPlanItems.map((item) => {
                  const { desired, existingEvent, operation } = item;
                  return (
                    <tr
                      key={desired.erpEventKey}
                      data-testid={`calendar-plan-row-${desired.erpEventKey}`}
                      className="hover:bg-slate-800/25 align-top"
                    >
                      <td className="py-3.5 px-4 whitespace-nowrap font-mono tabular-nums">
                        <div className="font-bold text-white">
                          {formatIsoDateToPtBr(desired.date)}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {desired.timeHHMM
                            ? `${desired.timeHHMM} (Cuiabá)`
                            : 'Dia inteiro'}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 max-w-md space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span
                            className={`text-[11px] font-bold ${getKindColorClass(desired.kind)}`}
                          >
                            {CALENDAR_KIND_LABELS[desired.kind]}
                          </span>
                          <span className="text-slate-600" aria-hidden="true">
                            &middot;
                          </span>
                          <span className="text-[11px] font-mono text-slate-400">
                            Alertas: {desired.reminderLabel}
                          </span>
                        </div>
                        <div className="font-semibold text-white leading-snug">
                          {desired.summary}
                        </div>
                        {desired.location && (
                          <div className="text-[11px] text-slate-400 truncate">
                            {desired.location}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {!accessToken ? (
                          <span className="text-slate-400 font-medium">
                            Conecte para verificar
                          </span>
                        ) : operation === 'up_to_date' ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-400 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Sincronizado</span>
                          </span>
                        ) : operation === 'update' ? (
                          <span className="inline-flex items-center gap-1.5 text-amber-400 font-semibold">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>Atualização pendente</span>
                          </span>
                        ) : (
                          <span className="text-slate-300 font-medium">
                            Não agendado
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        {!accessToken ? (
                          <span className="text-[11px] text-slate-500">
                            Aguardando conexão
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            {operation !== 'up_to_date' && (
                              <button
                                type="button"
                                onClick={() => requestSyncSingle(item)}
                                className="px-3 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1 cursor-pointer"
                              >
                                <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {operation === 'update'
                                    ? 'Atualizar'
                                    : 'Agendar'}
                                </span>
                              </button>
                            )}
                            {existingEvent?.htmlLink && (
                              <a
                                href={existingEvent.htmlLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white text-xs font-medium inline-flex items-center gap-1"
                              >
                                <ExternalLink className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                <span>Abrir</span>
                              </a>
                            )}
                            {existingEvent && (
                              <button
                                type="button"
                                onClick={() =>
                                  requestDeleteEvent(existingEvent)
                                }
                                aria-label={`Remover evento ${existingEvent.summary} do Google Agenda`}
                                className="px-2 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900/80 border border-rose-500/30 text-rose-300 hover:text-white cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Eventos antigos/órfãos ainda presentes na Google Agenda (licitação concluída/cancelada) */}
      {accessToken && syncPlan.orphanedEvents.length > 0 && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h5 className="text-xs font-bold text-white">
                Eventos antigos do ERP na Google Agenda (
                {syncPlan.orphanedEvents.length})
              </h5>
              <p className="text-[11px] text-slate-400">
                Processos já concluídos, cancelados ou removidos no ERP que
                ainda constam no seu Google Agenda.
              </p>
            </div>
          </div>
          <div className="divide-y divide-slate-800">
            {syncPlan.orphanedEvents.map((ev) => (
              <div
                key={ev.id}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono text-slate-400 mr-2 tabular-nums">
                    {formatIsoDateToPtBr(ev.startDate)}
                  </span>
                  <span className="text-slate-200 font-medium">
                    {ev.summary}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => requestDeleteEvent(ev)}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900/80 border border-rose-500/30 text-rose-300 hover:text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remover da Agenda</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal Obrigatório de Confirmação antes de qualquer alteração/exclusão no Google Agenda */}
      {pendingConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gcal-confirm-modal-title"
          data-testid="google-calendar-confirm-modal"
        >
          <div
            ref={confirmModalRef}
            tabIndex={-1}
            className="w-full max-w-lg bg-[#111827] border border-slate-700 rounded-xl overflow-hidden outline-none"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
              <h4
                id="gcal-confirm-modal-title"
                className="text-sm font-bold text-white"
              >
                {pendingConfirm.title}
              </h4>
              <button
                type="button"
                disabled={isExecutingMutation}
                onClick={() => setPendingConfirm(null)}
                aria-label="Fechar confirmação"
                className="text-slate-400 hover:text-white disabled:opacity-40 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-300">
              <p className="leading-relaxed">{pendingConfirm.description}</p>

              {pendingConfirm.mode === 'sync' && (
                <div className="max-h-56 overflow-y-auto bg-[#0B0F17] border border-slate-800 rounded-lg divide-y divide-slate-800/80">
                  {pendingConfirm.items.map((it) => (
                    <div
                      key={it.desired.erpEventKey}
                      className="px-3 py-2 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-white truncate">
                          {it.desired.summary}
                        </div>
                        <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                          {formatIsoDateToPtBr(it.desired.date)}
                          {it.desired.timeHHMM
                            ? ` às ${it.desired.timeHHMM}`
                            : ' · Dia inteiro'}
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-bold shrink-0 ${
                          it.operation === 'update'
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                        }`}
                      >
                        {it.operation === 'update' ? 'Atualizar' : 'Criar'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-800 bg-[#0D131F] flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isExecutingMutation}
                onClick={() => setPendingConfirm(null)}
                className="min-h-[38px] px-4 py-2 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white disabled:opacity-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                data-testid="google-calendar-confirm-submit-btn"
                disabled={isExecutingMutation}
                onClick={() => void handleConfirmMutation()}
                className={`min-h-[38px] px-4 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  pendingConfirm.mode === 'delete'
                    ? 'bg-rose-600 hover:bg-rose-500 text-white'
                    : 'bg-orange-500 hover:bg-orange-400 text-slate-950'
                }`}
              >
                {isExecutingMutation && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                )}
                <span>
                  {isExecutingMutation
                    ? 'Aplicando...'
                    : pendingConfirm.mode === 'delete'
                      ? 'Confirmar Exclusão'
                      : 'Confirmar no Google Agenda'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
