import React, { useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { usePWAInstall, useOnlineStatus } from '../hooks/usePWAInstall';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showInstallGuide, setShowInstallGuide] = useState(false);

  const guideDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: showInstallGuide,
    onClose: () => setShowInstallGuide(false),
  });

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) {
        return;
      }
      return;
    }
    setShowInstallGuide(true);
  };

  return (
    <>
      <button
        type="button"
        data-testid={isIOS ? 'pwa-install-ios-btn' : 'pwa-install-btn'}
        onClick={() => void handleClick()}
        aria-label="Instalar aplicativo Tem de Tudo ERP"
        title="Instalar o ERP como aplicativo no celular ou computador"
        className={`min-h-[40px] px-2.5 sm:px-3 py-2 rounded-lg border text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
          isInstallable
            ? 'bg-emerald-600/20 hover:bg-emerald-600/30 border-emerald-500/40 text-emerald-300'
            : 'bg-slate-800/90 hover:bg-slate-700 border-slate-700 text-slate-200'
        }`}
      >
        {isIOS ? (
          <Smartphone
            className="w-4 h-4 text-orange-400 shrink-0"
            aria-hidden="true"
          />
        ) : (
          <Download
            className={`w-4 h-4 shrink-0 ${
              isInstallable ? 'text-emerald-300' : 'text-orange-400'
            }`}
            aria-hidden="true"
          />
        )}
        <span className="hidden sm:inline">Instalar App</span>
        <span className="sm:hidden">App</span>
      </button>

      {showInstallGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setShowInstallGuide(false);
            }
          }}
        >
          <div
            ref={guideDialogRef}
            tabIndex={-1}
            className="w-full max-w-sm rounded-xl bg-[#111827] border border-slate-700 p-6 shadow-2xl space-y-4 focus:outline-none"
          >
            <div className="flex items-start justify-between gap-3">
              <h3
                id="pwa-install-guide-title"
                className="text-base font-bold text-white"
              >
                {isIOS
                  ? 'Instalar no iPhone / iPad'
                  : 'Instalar ERP como Aplicativo'}
              </h3>
              <button
                type="button"
                onClick={() => setShowInstallGuide(false)}
                aria-label="Fechar instruções de instalação"
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-2 text-sm text-slate-300 list-decimal list-inside">
                <li>
                  Abra no <strong className="text-white">Safari</strong> e toque
                  no botão <strong className="text-white">Compartilhar</strong>.
                </li>
                <li>
                  Role para baixo e toque em{' '}
                  <strong className="text-white">
                    Adicionar à Tela de Início
                  </strong>
                  .
                </li>
                <li>
                  Confirme em <strong className="text-white">Adicionar</strong>{' '}
                  para abrir o ERP como aplicativo independente.
                </li>
              </ol>
            ) : (
              <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
                <p>
                  Se a janela automática do navegador não abriu, instale direto
                  pelo menu do Chrome ou Edge:
                </p>
                <div className="rounded-lg bg-[#0B0F17] border border-slate-800 p-3 space-y-1.5">
                  <p className="font-semibold text-white">No Android (Chrome):</p>
                  <p>
                    1. Verifique se o endereço está aberto direto no{' '}
                    <strong className="text-white">Google Chrome</strong> (e não
                    dentro do navegador do WhatsApp).
                  </p>
                  <p>
                    2. Toque nos <strong className="text-white">3 pontinhos (⋮)</strong>{' '}
                    no canto superior direito →{' '}
                    <strong className="text-white">
                      Adicionar à tela inicial
                    </strong>{' '}
                    → <strong className="text-white">Instalar</strong>.
                  </p>
                </div>
                <div className="rounded-lg bg-[#0B0F17] border border-slate-800 p-3 space-y-1.5">
                  <p className="font-semibold text-white">
                    No Windows (Chrome / Edge):
                  </p>
                  <p>
                    Clique no ícone de <strong className="text-white">Instalar</strong>{' '}
                    na barra de endereço lá em cima (ou no menu{' '}
                    <strong className="text-white">⋮</strong> →{' '}
                    <strong className="text-white">
                      Transmitir, salvar e compartilhar → Instalar página como app
                    </strong>
                    ).
                  </p>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowInstallGuide(false)}
              className="w-full py-2.5 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
            >
              Entendi
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="pwa-offline-banner"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950 shadow-xl"
    >
      <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>Sem conexão — exibindo dados em cache local.</span>
    </div>
  );
};
