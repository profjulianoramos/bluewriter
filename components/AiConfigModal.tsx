import React, { useState, useEffect } from 'react';
import { X, Key, ExternalLink, Info, Sparkles, Save, Trash2, Check, Eye, EyeOff } from 'lucide-react';
import { getUserApiKey, setUserApiKey, clearUserApiKey } from '../services/aiService';

interface AiConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const AiConfigModal: React.FC<AiConfigModalProps> = ({ isOpen, onClose }) => {
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [isSaved, setIsSaved] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setApiKey(getUserApiKey());
      setShowKey(false);
      setIsSaved(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSaveKey = (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) return;
    setUserApiKey(apiKey);
    setIsSaved(true);
    setTimeout(() => {
      onClose();
    }, 900);
  };

  const handleClearKey = () => {
    clearUserApiKey();
    setApiKey('');
    setIsSaved(false);
  };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-lg shadow-2xl w-full max-w-md flex flex-col border office-border overflow-hidden"
      >
        <div className="office-blue p-3 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Key size={18} />
            <span className="text-sm font-semibold">Configurações da Blue IA</span>
          </div>
          <button onClick={onClose} className="hover:opacity-70 p-1 rounded transition-opacity">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSaveKey} className="p-6 flex flex-col gap-4">
          <div className="flex flex-col gap-3 text-center mb-1">
            <div className="w-14 h-14 bg-blue-50 rounded-full flex items-center justify-center mx-auto text-[var(--theme-accent)]">
              <Sparkles size={28} />
            </div>
            <h3 className="font-bold text-gray-800">Use sua própria chave Gemini API</h3>
            <p className="text-xs text-gray-500 leading-relaxed px-2">
              Cada usuário utiliza sua própria chave do <strong>Google Gemini</strong>. Sua chave fica salva apenas neste navegador.
            </p>
          </div>

          <div className="p-4 bg-gray-50 border office-border rounded-lg flex flex-col gap-3">
            <label className="text-xs font-bold text-gray-600 uppercase">Sua Chave Gemini API</label>
            <div className="relative flex items-center">
              <input
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  if (isSaved) setIsSaved(false);
                }}
                placeholder="Cole sua chave Gemini API aqui (AIza...)..."
                className="w-full border p-2.5 pr-10 rounded text-sm text-gray-800 bg-white outline-none focus:border-[var(--theme-accent)] transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                className="absolute right-2.5 text-gray-400 hover:text-gray-600 p-1"
                title={showKey ? 'Ocultar chave' : 'Mostrar chave'}
              >
                {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={isSaved || !apiKey.trim()}
                className={`flex-1 py-2.5 rounded text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition-all ${
                  isSaved
                    ? 'bg-green-600 text-white'
                    : 'bg-[var(--theme-accent)] text-[var(--theme-on-accent)] hover:opacity-90'
                } disabled:opacity-60`}
              >
                {isSaved ? (
                  <>
                    <Check size={14} />
                    SALVO!
                  </>
                ) : (
                  <>
                    <Save size={14} />
                    SALVAR CHAVE
                  </>
                )}
              </button>

              {apiKey && !isSaved && (
                <button
                  type="button"
                  onClick={handleClearKey}
                  className="py-2.5 px-4 bg-red-50 text-red-600 rounded text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-red-100 border border-red-200 transition-all"
                  title="Remover chave salva"
                >
                  <Trash2 size={14} />
                  LIMPAR
                </button>
              )}
            </div>
          </div>

          <div className="p-3 border border-blue-100 bg-blue-50/50 rounded-lg flex flex-col gap-2">
            <div className="flex items-center gap-2 text-[#2b579a]">
              <Info size={16} />
              <span className="text-xs font-bold uppercase">Não tem uma chave?</span>
            </div>
            <p className="text-[11px] text-gray-600">
              Você pode gerar sua própria chave API do Gemini no Google AI Studio.
            </p>
            <a
              href="https://aistudio.google.com/app/apikey"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 w-full py-1.5 bg-white border border-[#2b579a]/30 text-[#2b579a] rounded text-[10px] font-bold hover:bg-blue-50 transition-all"
            >
              CRIAR CHAVE NO GOOGLE AI STUDIO
              <ExternalLink size={12} />
            </a>
          </div>
        </form>

        <div className="bg-gray-50 p-3 flex justify-end border-t office-border shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-6 py-2 text-xs font-bold text-gray-600 hover:bg-gray-200 rounded transition-colors"
          >
            FECHAR
          </button>
        </div>
      </div>
    </div>
  );
};

export default AiConfigModal;
