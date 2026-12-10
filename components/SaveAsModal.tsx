import React, { useState, useEffect } from 'react';
import { X, FileInput, Download } from 'lucide-react';

interface SaveAsModalProps {
  isOpen: boolean;
  defaultFilename: string;
  onClose: () => void;
  onConfirm: (filename: string) => void;
}

const SaveAsModal: React.FC<SaveAsModalProps> = ({ isOpen, defaultFilename, onClose, onConfirm }) => {
  const [baseName, setBaseName] = useState('');
  const [extension, setExtension] = useState<'.md' | '.txt'>('.md');

  useEffect(() => {
    if (isOpen) {
      if (defaultFilename.toLowerCase().endsWith('.txt')) {
        setBaseName(defaultFilename.slice(0, -4));
        setExtension('.txt');
      } else if (defaultFilename.toLowerCase().endsWith('.md')) {
        setBaseName(defaultFilename.slice(0, -3));
        setExtension('.md');
      } else {
        setBaseName(defaultFilename || 'Documento');
        setExtension('.md');
      }
    }
  }, [isOpen, defaultFilename]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = baseName.trim() || 'Documento';
    const hasExt = cleaned.toLowerCase().endsWith('.md') || cleaned.toLowerCase().endsWith('.txt');
    const finalName = hasExt ? cleaned : `${cleaned}${extension}`;
    onConfirm(finalName);
  };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-lg shadow-2xl w-full max-w-sm overflow-hidden border office-border"
      >
        <div className="office-blue p-3 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <FileInput size={18} />
            <span className="text-sm font-semibold">Salvar Como</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="hover:opacity-70 p-1 rounded transition-opacity"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6 flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <label className="text-xs font-bold text-gray-500 uppercase">Nome do Arquivo</label>
            <input
              type="text"
              autoFocus
              value={baseName}
              onChange={(e) => setBaseName(e.target.value)}
              placeholder="Meu Documento"
              className="border p-2 rounded text-sm text-gray-800 outline-none focus:border-[var(--theme-accent)] transition-colors"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-xs font-bold text-gray-500 uppercase">Formato</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setExtension('.md')}
                className={`py-2 px-3 rounded text-xs font-semibold border transition-all ${
                  extension === '.md'
                    ? 'bg-[var(--theme-accent)] text-[var(--theme-on-accent)] border-[var(--theme-accent)] shadow-sm'
                    : 'bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100'
                }`}
              >
                Markdown (.md)
              </button>
              <button
                type="button"
                onClick={() => setExtension('.txt')}
                className={`py-2 px-3 rounded text-xs font-semibold border transition-all ${
                  extension === '.txt'
                    ? 'bg-[var(--theme-accent)] text-[var(--theme-on-accent)] border-[var(--theme-accent)] shadow-sm'
                    : 'bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100'
                }`}
              >
                Texto (.txt)
              </button>
            </div>
          </div>
        </div>

        <div className="bg-gray-50 p-3 flex justify-end gap-2 border-t office-border">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-200 rounded transition-colors"
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-[var(--theme-accent)] text-[var(--theme-on-accent)] hover:opacity-90 rounded transition-colors shadow-sm"
          >
            <Download size={14} />
            Salvar
          </button>
        </div>
      </form>
    </div>
  );
};

export default SaveAsModal;
