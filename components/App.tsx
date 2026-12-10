
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { FileText, Maximize2, Columns, Eye, MonitorCheck } from 'lucide-react';
import { RibbonTabType, FileState, AppSettings, ChatMessage } from '../types';
import Editor from './Editor';
import Ribbon from './Ribbon';
import StatusBar from './StatusBar';
import TableModal from './TableModal';
import AiResultModal from './AiResultModal';
import AiChatModal from './AiChatModal';
import AboutModal from './AboutModal';
import FloatingAiMenu from './FloatingAiMenu';
import TaskSidebar from './TaskSidebar';
import SourceManagerModal from './SourceManagerModal'; 
import { exportToPdf, exportToOdt, downloadFile } from '../services/fileService';
import { requestAiHelp, requestAiChat } from '../services/aiService';

const INITIAL_CONTENT = `# Bem-vindo ao Blue Eyes Writer 🖋️

O **Modo Vivo** agora está disponível! Ative-o na aba Início para ver o Markdown ser renderizado enquanto você digita.

---

## 🚀 Novidades
1. **Atalhos de Teclado**: 
   - Ctrl+1/2/3 para Títulos
   - Ctrl+N para Negrito, Ctrl+I para Itálico
   - Ctrl+Shift+C para Bloco de Código
   - Ctrl+T para Tabela
2. **Modo Vivo**: Digite Markdown e veja o resultado no próprio editor.
3. **Widescreen**: Use o botão de monitor no topo para ocupar a tela toda.
`;

const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<RibbonTabType>('Início');
  const [editorMode, setEditorMode] = useState<'editor' | 'dual' | 'preview'>('dual');
  const [showTableModal, setShowTableModal] = useState(false);
  const [showAiModal, setShowAiModal] = useState(false);
  const [showAiChat, setShowAiChat] = useState(false);
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [showSourceManagerModal, setShowSourceManagerModal] = useState(false); 
  const [aiResult, setAiResult] = useState("");
  const [isTaskSidebarOpen, setIsTaskSidebarOpen] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  
  const [splitWidth, setSplitWidth] = useState(50); 
  const isResizing = useRef(false);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);

  const [file, setFile] = useState<FileState>({
    name: 'Documento.md',
    content: INITIAL_CONTENT,
    isDirty: false
  });

  const fileRef = useRef(file); 
  useEffect(() => { fileRef.current = file; }, [file]);

  const [settings, setSettings] = useState<AppSettings>(() => {
    const saved = localStorage.getItem('BLUE_EYES_SETTINGS');
    if (saved) {
      try {
        return { ...JSON.parse(saved), theme: 'macos' };
      } catch {}
    }
    return {
      showPreview: true,
      spellCheck: true,
      autoSave: true,
      fontSize: 16,
      isFullWidth: false,
      isFocusMode: false,
      theme: 'macos',
      isLive: false
    };
  });

  useEffect(() => {
    localStorage.setItem('BLUE_EYES_SETTINGS', JSON.stringify(settings));
    document.body.setAttribute('data-theme', 'macos');
  }, [settings]);

  const startResizing = useCallback(() => { isResizing.current = true; document.body.style.cursor = 'col-resize'; }, []);
  const stopResizing = useCallback(() => { isResizing.current = false; document.body.style.cursor = 'default'; }, []);
  const resize = useCallback((e: MouseEvent) => {
    if (!isResizing.current) return;
    const percentage = (e.clientX / window.innerWidth) * 100;
    if (percentage > 20 && percentage < 80) setSplitWidth(percentage);
  }, []);

  useEffect(() => {
    window.addEventListener('mousemove', resize);
    window.addEventListener('mouseup', stopResizing);
    return () => {
      window.removeEventListener('mousemove', resize);
      window.removeEventListener('mouseup', stopResizing);
    };
  }, [resize, stopResizing]);

  const handleContentChange = (newContent: string) => {
    setFile(prev => ({ ...prev, content: newContent, isDirty: true }));
  };

  const askAiHelp = async (type: 'completar' | 'corrigir' | 'explicar' | 'chat') => {
    if (type === 'chat') { 
      setChatMessages([]);
      setShowAiChat(true); 
      return; 
    }

    setIsProcessing(true);
    setAiResult("");
    setShowAiModal(true);
    try {
      const selection = editorRef.current?.getSelection() || "";
      const context = selection || file.content;
      const text = await requestAiHelp(type, context);
      setAiResult(text || "Sem resposta da IA.");
    } catch (err) {
      console.error(err);
      const msg = err instanceof Error ? err.message : "Erro ao conectar com a Blue IA.";
      setAiResult(msg);
    } finally { setIsProcessing(false); }
  };

  const handleSendMessage = useCallback(async (text: string) => {
    if (!text.trim()) return;

    const newMessages: ChatMessage[] = [...chatMessages, { role: 'user', text }];
    setChatMessages(newMessages);
    setIsProcessing(true);

    try {
      const reply = await requestAiChat(text, chatMessages);
      setChatMessages(prev => [...prev, { role: 'model', text: reply || "Sem resposta." }]);
    } catch (err) {
      console.error(err);
      const msg = err instanceof Error ? err.message : "Erro ao processar mensagem.";
      setChatMessages(prev => [...prev, { role: 'model', text: msg }]);
    } finally {
      setIsProcessing(false);
    }
  }, [chatMessages]);

  const handleFormat = (type: 'bold' | 'italic' | 'list' | 'list-num' | 'table' | 'image' | 'h1' | 'h2' | 'h3' | 'code-block') => {
    if (!editorRef.current) return;
    switch(type) {
      case 'bold': editorRef.current.insertFormat('**', '**'); break;
      case 'italic': editorRef.current.insertFormat('*', '*'); break;
      case 'list': editorRef.current.insertFormat('\n- ', ''); break;
      case 'list-num': editorRef.current.insertFormat('\n1. ', ''); break;
      case 'h1': editorRef.current.insertFormat('# ', ''); break;
      case 'h2': editorRef.current.insertFormat('## ', ''); break;
      case 'h3': editorRef.current.insertFormat('### ', ''); break;
      case 'code-block': editorRef.current.insertFormat('```\n', '\n```'); break;
      case 'table': setShowTableModal(true); break;
      case 'image': imageInputRef.current?.click(); break;
    }
  };

  // Efeito para atalhos de teclado
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) {
        if (showTableModal || showAiModal || showAiChat || showAboutModal || showSourceManagerModal) return;

        const key = e.key.toLowerCase();
        switch(key) {
          case '1': e.preventDefault(); handleFormat('h1'); break;
          case '2': e.preventDefault(); handleFormat('h2'); break;
          case '3': e.preventDefault(); handleFormat('h3'); break;
          case 'i': e.preventDefault(); handleFormat('italic'); break;
          case 'n': e.preventDefault(); handleFormat('bold'); break; 
          case 'l': e.preventDefault(); handleFormat('list'); break;
          case 't': e.preventDefault(); handleFormat('table'); break;
          case 'c': 
            if (e.shiftKey) { e.preventDefault(); handleFormat('code-block'); }
            break;
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showTableModal, showAiModal, showAiChat, showAboutModal, showSourceManagerModal]);

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;
    const imagePath = (selectedFile as any).path || selectedFile.name;
    editorRef.current?.insertFormat(`\n![${selectedFile.name}](${imagePath})\n`, '');
    e.target.value = '';
  };

  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<{ insertFormat: (p: string, s: string) => void, getSelection: () => string }>(null);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col relative" style={{ backgroundColor: 'var(--theme-bg)' }}>
      <input type="file" ref={fileInputRef} className="hidden" accept=".md,.txt" onChange={(e) => {
         const selectedFile = e.target.files?.[0];
         if (!selectedFile) return;
         const reader = new FileReader();
         reader.onload = (event) => setFile({ name: selectedFile.name, content: event.target?.result as string, isDirty: false });
         reader.readAsText(selectedFile);
      }} />
      <input type="file" ref={imageInputRef} className="hidden" accept="image/*" onChange={handleImageSelect} />

      <TableModal isOpen={showTableModal} onClose={() => setShowTableModal(false)} onConfirm={(rows, cols) => {
          let tableMd = '\n| ' + Array(cols).fill('Header').join(' | ') + ' |\n| ' + Array(cols).fill('---').join(' | ') + ' |\n';
          for (let i = 0; i < rows; i++) tableMd += '| ' + Array(cols).fill('...').join(' | ') + ' |\n';
          editorRef.current?.insertFormat(tableMd, '');
          setShowTableModal(false);
      }} />
      
      <AiResultModal isOpen={showAiModal} content={aiResult} isLoading={isProcessing} onClose={() => setShowAiModal(false)} onInsert={(c) => editorRef.current?.insertFormat(c, "")} />
      <AiChatModal isOpen={showAiChat} onClose={() => setShowAiChat(false)} messages={chatMessages} isProcessing={isProcessing} onSendMessage={handleSendMessage} onInsertAtCursor={(t) => editorRef.current?.insertFormat(t, "")} />
      <AboutModal isOpen={showAboutModal} onClose={() => setShowAboutModal(false)} />
      <SourceManagerModal isOpen={showSourceManagerModal} onClose={() => setShowSourceManagerModal(false)} onInsert={(t) => editorRef.current?.insertFormat(t, "")} />

      {!settings.isFocusMode && (
        <div className="bg-[var(--theme-bg)] h-12 flex items-center px-6 justify-between text-xs select-none shrink-0 transition-colors z-50">
          <div className="flex items-center gap-4 text-[var(--theme-text)]">
            <div className="w-8 h-8 rounded-xl bg-[var(--theme-accent)] flex items-center justify-center text-white shadow-md shadow-indigo-500/30">
                <FileText size={18} />
            </div>
            <div>
                 <span className="font-bold text-sm tracking-tight">Blue Eyes Writer</span>
                 <p className="text-[10px] text-[var(--theme-text-secondary)] opacity-80">{file.name}{file.isDirty ? '*' : ''}</p>
            </div>
            
            <div className="flex items-center gap-2 relative z-[60] ml-4 bg-white/50 p-1 rounded-lg border border-[var(--theme-border)]">
              <button 
                onClick={() => setSettings(s => ({...s, isFullWidth: !s.isFullWidth}))}
                className={`p-1.5 hover:bg-black/5 rounded-md transition-colors flex items-center gap-1.5 ${settings.isFullWidth ? 'text-[var(--theme-accent)]' : 'text-gray-500'}`}
                title="Widescreen Total"
              >
                <MonitorCheck size={14} />
              </button>
            </div>
          </div>
          
          {/* Header Controls */}
          <div className="flex items-center gap-1 bg-white/50 p-1 rounded-lg border border-[var(--theme-border)]">
            <button onClick={() => setEditorMode('editor')} className={`p-1.5 px-3 rounded-md transition-all ${editorMode === 'editor' ? 'bg-white shadow-sm text-black' : 'text-gray-500 hover:text-black'}`}><Maximize2 size={14} /></button>
            <button onClick={() => setEditorMode('dual')} className={`p-1.5 px-3 rounded-md transition-all ${editorMode === 'dual' ? 'bg-white shadow-sm text-black' : 'text-gray-500 hover:text-black'}`}><Columns size={14} /></button>
            <button onClick={() => setEditorMode('preview')} className={`p-1.5 px-3 rounded-md transition-all ${editorMode === 'preview' ? 'bg-white shadow-sm text-black' : 'text-gray-500 hover:text-black'}`}><Eye size={14} /></button>
          </div>
        </div>
      )}

      {!settings.isFocusMode && (
        <Ribbon 
          activeTab={activeTab} setActiveTab={setActiveTab} 
          onNew={() => setFile({ id: 'doc', name: 'Novo.md', content: '', isDirty: false })} 
          onSave={() => downloadFile(file.content, file.name)} 
          onSaveAs={() => downloadFile(file.content, file.name)}
          onRefresh={() => {}}
          onOpen={() => fileInputRef.current?.click()} 
          onExport={(f) => {
            const n = file.name.split('.')[0];
            if (f === 'pdf') exportToPdf(file.content, n);
            else if (f === 'odt') exportToOdt(file.content, n);
            else downloadFile(file.content, file.name);
          }} 
          onFormat={handleFormat} settings={settings} setSettings={setSettings} 
          onAiPrompt={askAiHelp} isProcessing={isProcessing} 
          editorMode={editorMode} setEditorMode={setEditorMode}
          onToggleFocus={() => setSettings(s => ({...s, isFocusMode: !s.isFocusMode}))}
          onAbout={() => setShowAboutModal(true)}
          onOpenAiChat={() => askAiHelp('chat')}
          onOpenAiConfig={() => {}}
        />
      )}

      <div className="flex-1 overflow-hidden flex flex-row relative z-10">
        <TaskSidebar 
          isOpen={isTaskSidebarOpen} 
          onToggle={() => setIsTaskSidebarOpen(!isTaskSidebarOpen)} 
          onOpenSourcesModal={() => setShowSourceManagerModal(true)}
        />
        
        <div className="flex-1 flex flex-col transition-colors overflow-hidden relative">
          
          <div className={`flex flex-1 h-full relative overflow-hidden ${settings.isFullWidth ? 'w-full px-2' : 'max-w-[1200px] mx-auto w-full px-8'} py-6 gap-6`}>
            
            {(editorMode === 'editor' || editorMode === 'dual') && (
              <div 
                className="flex flex-col h-full overflow-hidden transition-all duration-300" 
                style={{ width: editorMode === 'dual' ? `${splitWidth}%` : '100%' }}
              >
                <div className="paper-shadow flex-1 overflow-hidden flex flex-col relative border border-[var(--theme-border)]/50">
                    <Editor 
                        ref={editorRef} 
                        content={file.content} 
                        onChange={handleContentChange} 
                        fontSize={settings.fontSize} 
                        isPreview={false}
                        isLive={settings.isLive} 
                    />
                </div>
              </div>
            )}

            {editorMode === 'dual' && (
              <div 
                onMouseDown={startResizing}
                className="w-4 hover:scale-110 cursor-col-resize flex-shrink-0 transition-all z-20 group relative flex items-center justify-center"
              >
                <div className="w-1 h-12 bg-gray-300 rounded-full group-hover:bg-[var(--theme-accent)] transition-colors"></div>
              </div>
            )}

            {(editorMode === 'preview' || editorMode === 'dual') && (
              <div 
                className="flex flex-col h-full overflow-hidden transition-all duration-300" 
                style={{ width: editorMode === 'dual' ? `${100 - splitWidth}%` : '100%' }}
              >
                <div className="paper-shadow flex-1 overflow-hidden border border-[var(--theme-border)]/50 bg-[var(--theme-paper-bg)]">
                  <Editor content={file.content} onChange={() => {}} fontSize={settings.fontSize} isPreview={true} />
                </div>
              </div>
            )}
          </div>
          
          <FloatingAiMenu onAction={askAiHelp} disabled={settings.isFocusMode} />
        </div>
      </div>
      <StatusBar 
        file={file} 
        isFocusMode={settings.isFocusMode} 
        onToggleFocus={() => setSettings(s => ({...s, isFocusMode: !s.isFocusMode}))} 
        editorMode={editorMode}
        onSetEditorMode={setEditorMode}
      />
    </div>
  );
};

export default App;
