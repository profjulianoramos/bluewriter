
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { 
  CheckSquare, Plus, Trash2, ChevronLeft, 
  ClipboardList, BookText, Circle,
  Folder, FileText, FilePlus, ChevronRight, ChevronDown, Files,
  RefreshCw, Maximize2, Minimize2, Rss, Check, X
} from 'lucide-react';
import { Task, FileSystemItem } from '../types';
import BrowserPanel from './BrowserPanel';
import RssPanel from './RssPanel';
import WordPressPanel from './WordPressPanel';

const WikipediaIcon: React.FC<{ size?: number; className?: string }> = ({
  size = 20,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <text
      x="12"
      y="18.2"
      textAnchor="middle"
      fill="currentColor"
      fontFamily="Georgia, 'Times New Roman', serif"
      fontWeight="700"
      fontSize="18.5"
    >
      W
    </text>
  </svg>
);

const WordPressIcon: React.FC<{ size?: number; className?: string }> = ({
  size = 20,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.75" />
    <path
      d="M6.4 9.1L9.2 16.9L11.6 10.7L14.1 16.9L16.7 9.9C17.2 8.7 16.6 7.5 15.8 7.2"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

interface TaskSidebarProps {
  isOpen: boolean;
  onToggle: () => void;
  onOpenSourcesModal: () => void;
  fileSystem: FileSystemItem[];
  onFileSelect: (file: FileSystemItem) => void;
  activeFileId: string | null;
  onToggleFolder: (id: string) => void;
  onRefreshProject: () => void;
  onCreateProjectFile?: (parentFolderId: string | null, fileName: string) => Promise<string | null> | string | null;
  onInsertText?: (text: string) => void;
  activeDocument?: { name: string; content: string } | null;
}

const TaskSidebar: React.FC<TaskSidebarProps> = ({ 
  isOpen, 
  onToggle, 
  onOpenSourcesModal,
  fileSystem,
  onFileSelect,
  activeFileId,
  onToggleFolder,
  onRefreshProject,
  onCreateProjectFile,
  onInsertText,
  activeDocument = null
}) => {
  const [activeView, setActiveView] = useState<'explorer' | 'tasks' | 'browser' | 'rss' | 'wordpress'>('explorer');
  const [browserWidth, setBrowserWidth] = useState<number>(420);
  const [isDraggingWidth, setIsDraggingWidth] = useState(false);
  const isResizingRef = useRef(false);
  const [isCreatingFile, setIsCreatingFile] = useState(false);
  const [targetFolderId, setTargetFolderId] = useState<string | null>(null);
  const [newFileName, setNewFileName] = useState('');
  const [createFileError, setCreateFileError] = useState<string | null>(null);
  const [isSubmittingFile, setIsSubmittingFile] = useState(false);
  const newFileInputRef = useRef<HTMLInputElement>(null);
  const [tasks, setTasks] = useState<Task[]>(() => {
    const saved = localStorage.getItem('BLUE_EYES_TASKS');
    return saved ? JSON.parse(saved) : [];
  });
  const [newTaskText, setNewTaskText] = useState("");

  useEffect(() => {
    localStorage.setItem('BLUE_EYES_TASKS', JSON.stringify(tasks));
  }, [tasks]);

  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (!isResizingRef.current) return;
    const minW = 320;
    const maxW = Math.max(480, window.innerWidth - 48);
    const nextWidth = Math.min(maxW, Math.max(minW, e.clientX));
    setBrowserWidth(nextWidth);
  }, []);

  const handleMouseUp = useCallback(() => {
    if (!isResizingRef.current) return;
    isResizingRef.current = false;
    setIsDraggingWidth(false);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  }, []);

  useEffect(() => {
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [handleMouseMove, handleMouseUp]);

  const startResizeBrowser = (e: React.MouseEvent) => {
    e.preventDefault();
    isResizingRef.current = true;
    setIsDraggingWidth(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  const isBrowserExpanded = browserWidth > 480;

  const toggleBrowserExpand = () => {
    if (isBrowserExpanded) {
      setBrowserWidth(420);
    } else {
      const target = Math.min(window.innerWidth - 64, Math.max(720, Math.round(window.innerWidth * 0.72)));
      setBrowserWidth(target);
    }
  };

  const addTask = () => {
    if (!newTaskText.trim()) return;
    const newTask: Task = {
      id: crypto.randomUUID(),
      text: newTaskText.trim(),
      completed: false,
      createdAt: Date.now(),
    };
    setTasks([newTask, ...tasks]);
    setNewTaskText("");
  };

  const openNewFilePrompt = (folderId: string | null = null) => {
    setTargetFolderId(folderId);
    setNewFileName('');
    setCreateFileError(null);
    setIsCreatingFile(true);
    setTimeout(() => {
      newFileInputRef.current?.focus();
    }, 0);
  };

  const cancelNewFilePrompt = () => {
    setIsCreatingFile(false);
    setTargetFolderId(null);
    setNewFileName('');
    setCreateFileError(null);
  };

  const handleConfirmCreateFile = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!onCreateProjectFile || isSubmittingFile) return;
    setCreateFileError(null);
    setIsSubmittingFile(true);
    try {
      const error = await onCreateProjectFile(targetFolderId, newFileName);
      if (error) {
        setCreateFileError(error);
        newFileInputRef.current?.focus();
      } else {
        cancelNewFilePrompt();
      }
    } finally {
      setIsSubmittingFile(false);
    }
  };

  const targetFolderLabel = (() => {
    if (targetFolderId) {
      const found = fileSystem.find((f) => f.id === targetFolderId);
      if (found) return found.name;
    }
    const rootFolders = fileSystem.filter((f) => f.parentId === null && f.type === 'folder');
    if (rootFolders.length === 1) return rootFolders[0].name;
    return 'Raiz do projeto';
  })();

  const renderTree = (parentId: string | null, level: number = 0) => {
    return fileSystem
      .filter(item => item.parentId === parentId)
      .map(item => (
        <div key={item.id} className="select-none">
          <div 
            onClick={() => item.type === 'folder' ? onToggleFolder(item.id) : onFileSelect(item)}
            className={`
              group flex items-center gap-1.5 py-1 px-2 cursor-pointer transition-colors text-[12px] relative
              ${activeFileId === item.id ? 'bg-[var(--theme-accent)]/10 text-[var(--theme-accent)] font-medium border-l-2 border-[var(--theme-accent)]' : 'hover:bg-black/5 text-[var(--theme-text-secondary)]'}
            `}
            style={{ paddingLeft: `${level * 12 + 8}px` }}
          >
            {item.type === 'folder' ? (
              <>
                {item.isOpen ? <ChevronDown size={14} className="shrink-0" /> : <ChevronRight size={14} className="shrink-0" />}
                <Folder size={14} className={`shrink-0 ${item.isOpen ? 'text-amber-400' : 'text-amber-300'}`} />
              </>
            ) : (
              <>
                <div className="w-3.5 shrink-0" />
                <FileText size={14} className="text-blue-400 shrink-0" />
              </>
            )}
            <span className="truncate flex-1">{item.name}</span>
            {item.type === 'folder' && onCreateProjectFile && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openNewFilePrompt(item.id);
                }}
                className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-black/10 text-gray-500 hover:text-[var(--theme-accent)] transition-opacity shrink-0"
                title={`Novo arquivo em "${item.name}"`}
              >
                <FilePlus size={13} />
              </button>
            )}
          </div>
          {item.type === 'folder' && item.isOpen && (
            <div className="border-l border-gray-100 ml-3.5">
              {renderTree(item.id, level + 1)}
            </div>
          )}
        </div>
      ));
  };

  // Sidebar Colapsada (Minimalista - Estilo VS Code Activity Bar)
  if (!isOpen) {
    return (
      <div className="w-12 bg-gray-50/80 backdrop-blur border-r border-[var(--theme-border)] flex flex-col items-center py-4 gap-4 shrink-0 no-print z-30 shadow-sm transition-all">
        <button 
          onClick={() => { setActiveView('explorer'); onToggle(); }} 
          className={`p-2 rounded-lg transition-all ${activeView === 'explorer' ? 'text-[var(--theme-accent)] bg-white shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
          title="Explorador"
        >
          <Files size={20} />
        </button>
        <button 
          onClick={() => { setActiveView('tasks'); onToggle(); }} 
          className={`p-2 rounded-lg transition-all ${activeView === 'tasks' ? 'text-[var(--theme-accent)] bg-white shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
          title="Tarefas"
        >
          <ClipboardList size={20} />
        </button>
        <button 
          onClick={() => { setActiveView('browser'); onToggle(); }} 
          className={`p-2 rounded-lg transition-all ${activeView === 'browser' ? 'text-[var(--theme-accent)] bg-white shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
          title="Wikipédia (PT-BR)"
        >
          <WikipediaIcon size={20} />
        </button>
        <button 
          onClick={() => { setActiveView('rss'); onToggle(); }} 
          className={`p-2 rounded-lg transition-all ${activeView === 'rss' ? 'text-[var(--theme-accent)] bg-white shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
          title="Leitor de Feeds (RSS)"
        >
          <Rss size={20} />
        </button>
        <button 
          onClick={() => { setActiveView('wordpress'); onToggle(); }} 
          className={`p-2 rounded-lg transition-all ${activeView === 'wordpress' ? 'text-[var(--theme-accent)] bg-white shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
          title="Publicar no WordPress"
        >
          <WordPressIcon size={20} />
        </button>
        <button
          onClick={onOpenSourcesModal}
          className="p-2 rounded-lg text-gray-400 hover:text-[var(--theme-accent)] hover:bg-white transition-all"
          title="Fontes Bibliográficas"
        >
          <BookText size={20} />
        </button>
      </div>
    );
  }

  // Sidebar Expandida (Explorador Estilo VS Code)
  const isWidePanelView = activeView === 'browser' || activeView === 'rss' || activeView === 'wordpress';
  const isOverlayingEditor = isWidePanelView && browserWidth > 420;

  return (
    <div className={`${isWidePanelView ? 'w-[420px] max-w-[45vw]' : 'w-64'} shrink-0 no-print h-full relative ${isWidePanelView ? 'z-40' : 'z-30'}`}>
      <div
        className={`flex h-full border-r border-[var(--theme-border)] ${
          isWidePanelView
            ? `absolute inset-y-0 left-0 bg-white ${isOverlayingEditor ? 'shadow-2xl' : 'shadow-sm'} ${isDraggingWidth ? '' : 'transition-[width,box-shadow] duration-200'}`
            : 'w-full bg-gray-50/50 transition-all'
        }`}
        style={isWidePanelView ? { width: `${browserWidth}px`, maxWidth: 'calc(100vw - 32px)' } : undefined}
      >
        <div className="w-12 border-r border-gray-200 flex flex-col items-center py-4 gap-4 shrink-0 bg-gray-100/60">
          <button 
            onClick={() => setActiveView('explorer')} 
            className={`p-2 transition-all border-l-2 ${activeView === 'explorer' ? 'border-[var(--theme-accent)] text-[var(--theme-accent)]' : 'border-transparent text-gray-400 hover:text-gray-600'}`}
            title="Explorador"
          >
            <Files size={20} />
          </button>
          <button 
            onClick={() => setActiveView('tasks')} 
            className={`p-2 transition-all border-l-2 ${activeView === 'tasks' ? 'border-[var(--theme-accent)] text-[var(--theme-accent)]' : 'border-transparent text-gray-400 hover:text-gray-600'}`}
            title="Tarefas"
          >
            <ClipboardList size={20} />
          </button>
          <button 
            onClick={() => setActiveView('browser')} 
            className={`p-2 transition-all border-l-2 ${activeView === 'browser' ? 'border-[var(--theme-accent)] text-[var(--theme-accent)]' : 'border-transparent text-gray-400 hover:text-gray-600'}`}
            title="Wikipédia (PT-BR)"
          >
            <WikipediaIcon size={20} />
          </button>
          <button 
            onClick={() => setActiveView('rss')} 
            className={`p-2 transition-all border-l-2 ${activeView === 'rss' ? 'border-[var(--theme-accent)] text-[var(--theme-accent)]' : 'border-transparent text-gray-400 hover:text-gray-600'}`}
            title="Leitor de Feeds (RSS)"
          >
            <Rss size={20} />
          </button>
          <button 
            onClick={() => setActiveView('wordpress')} 
            className={`p-2 transition-all border-l-2 ${activeView === 'wordpress' ? 'border-[var(--theme-accent)] text-[var(--theme-accent)]' : 'border-transparent text-gray-400 hover:text-gray-600'}`}
            title="Publicar no WordPress"
          >
            <WordPressIcon size={20} />
          </button>
          <button
            onClick={onOpenSourcesModal}
            className="p-2 transition-all border-l-2 border-transparent text-gray-400 hover:text-[var(--theme-accent)]"
            title="Fontes Bibliográficas"
          >
            <BookText size={20} />
          </button>
        </div>

        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Header da View Ativa */}
          <div className="px-4 h-10 flex items-center justify-between border-b border-gray-200 bg-gray-50 shrink-0">
            <h3 className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">
              {activeView === 'explorer'
                ? 'PROJETO'
                : activeView === 'tasks'
                ? 'TAREFAS'
                : activeView === 'browser'
                ? 'WIKIPÉDIA'
                : activeView === 'rss'
                ? 'FEEDS RSS'
                : 'WORDPRESS'}
            </h3>
            <div className="flex items-center gap-1">
              {isWidePanelView && (
                <button
                  onClick={toggleBrowserExpand}
                  className="p-1 rounded text-gray-400 hover:text-[var(--theme-accent)] hover:bg-gray-200/70 transition-colors"
                  title={isBrowserExpanded ? 'Restaurar largura padrão' : 'Estender sobre o editor'}
                >
                  {isBrowserExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                </button>
              )}
              <button onClick={onToggle} className="p-1 rounded text-gray-400 hover:text-gray-600 hover:bg-gray-200/70 transition-colors" title="Recolher barra">
                <ChevronLeft size={16} />
              </button>
            </div>
          </div>
          
          {/* Barra de Ferramentas do Explorador */}
          {activeView === 'explorer' && (
             <div className="px-2 py-1.5 flex items-center gap-1 border-b border-gray-200 bg-white/60 shrink-0">
                {onCreateProjectFile && (
                  <button
                    type="button"
                    onClick={() => openNewFilePrompt(null)}
                    className="flex-1 p-1.5 rounded hover:bg-blue-50 text-gray-700 hover:text-[var(--theme-accent)] transition-colors flex items-center justify-center gap-1.5"
                    title="Criar novo arquivo no projeto"
                  >
                    <FilePlus size={14} />
                    <span className="text-[10px] font-semibold">Novo Arquivo</span>
                  </button>
                )}
                <button 
                    type="button"
                    onClick={onRefreshProject} 
                    className="p-1.5 rounded hover:bg-gray-200 text-gray-600 hover:text-[var(--theme-accent)] transition-colors flex items-center justify-center gap-1"
                    title="Atualizar Pasta do Projeto"
                >
                    <RefreshCw size={13} />
                    <span className="text-[10px] font-medium">Atualizar</span>
                </button>
             </div>
          )}

          {/* Formulário inline para criação de novo arquivo */}
          {activeView === 'explorer' && isCreatingFile && (
            <form
              onSubmit={handleConfirmCreateFile}
              className="p-2 border-b border-gray-200 bg-blue-50/50 flex flex-col gap-1.5 shrink-0"
            >
              <div className="flex items-center justify-between text-[10px] text-gray-500">
                <span className="truncate">
                  Em: <strong className="text-gray-700">{targetFolderLabel}</strong>
                </span>
              </div>
              <div className="flex items-center gap-1 bg-white border border-[var(--theme-accent)]/60 rounded-md px-1.5 py-0.5 shadow-sm">
                <FileText size={12} className="text-blue-400 shrink-0" />
                <input
                  ref={newFileInputRef}
                  type="text"
                  value={newFileName}
                  onChange={(e) => {
                    setNewFileName(e.target.value);
                    if (createFileError) setCreateFileError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      cancelNewFilePrompt();
                    }
                  }}
                  placeholder="novo-arquivo.md"
                  className="flex-1 min-w-0 text-[11px] bg-transparent outline-none py-0.5 text-gray-800"
                  disabled={isSubmittingFile}
                />
                <button
                  type="submit"
                  disabled={isSubmittingFile}
                  className="p-0.5 rounded text-green-600 hover:bg-green-50 disabled:opacity-40"
                  title="Criar arquivo (Enter)"
                >
                  <Check size={13} />
                </button>
                <button
                  type="button"
                  onClick={cancelNewFilePrompt}
                  className="p-0.5 rounded text-gray-400 hover:text-gray-600 hover:bg-gray-100"
                  title="Cancelar (Esc)"
                >
                  <X size={13} />
                </button>
              </div>
              {createFileError && (
                <span className="text-[10px] text-red-600 leading-snug">{createFileError}</span>
              )}
            </form>
          )}

          <div className={`flex-1 ${isWidePanelView ? 'overflow-hidden' : 'overflow-auto scrollbar-thin'}`}>
            {activeView === 'explorer' ? (
              <div className="py-2">
                {fileSystem.length === 0 ? (
                    <div className="p-4 text-center text-gray-400 text-xs flex flex-col items-center gap-2">
                        <span>Nenhum arquivo no projeto.</span>
                        {onCreateProjectFile && (
                          <button
                            type="button"
                            onClick={() => openNewFilePrompt(null)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[var(--theme-accent)] text-white text-[11px] font-semibold hover:opacity-90 transition-opacity"
                          >
                            <FilePlus size={13} />
                            Criar primeiro arquivo
                          </button>
                        )}
                    </div>
                ) : (
                    renderTree(null)
                )}
              </div>
            ) : activeView === 'tasks' ? (
              <div className="flex flex-col h-full">
                <div className="p-3">
                  <div className="flex gap-1 items-center bg-white p-1 rounded-lg border border-gray-200 focus-within:border-[var(--theme-accent)] transition-all">
                    <input 
                       type="text" 
                       value={newTaskText} 
                       onChange={(e) => setNewTaskText(e.target.value)} 
                       onKeyDown={(e) => e.key === 'Enter' && addTask()} 
                       placeholder="Nova tarefa..." 
                       className="flex-1 text-[11px] bg-transparent p-1 outline-none" 
                    />
                    <button onClick={addTask} className="p-1 text-[var(--theme-accent)] hover:bg-gray-50 rounded"><Plus size={14} /></button>
                  </div>
                </div>
                <div className="px-3 flex flex-col gap-1 pb-4">
                  {tasks.map(task => (
                    <div key={task.id} className="group flex items-center gap-2 py-1 px-2 rounded hover:bg-black/5 text-[11px]">
                      <button onClick={() => setTasks(tasks.map(t => t.id === task.id ? {...t, completed: !t.completed} : t))} className={task.completed ? 'text-green-500' : 'text-gray-300'}>
                        {task.completed ? <CheckSquare size={14} /> : <Circle size={14} />}
                      </button>
                      <span className={`flex-1 truncate ${task.completed ? 'text-gray-400 line-through' : 'text-gray-600'}`}>{task.text}</span>
                      <button onClick={() => setTasks(tasks.filter(t => t.id !== task.id))} className="opacity-0 group-hover:opacity-100 text-red-400 hover:text-red-600"><Trash2 size={12} /></button>
                    </div>
                  ))}
                </div>
              </div>
            ) : activeView === 'browser' ? (
              <BrowserPanel
                onInsertText={(text) => onInsertText?.(text)}
                hasActiveDocument={Boolean(activeFileId)}
              />
            ) : activeView === 'rss' ? (
              <RssPanel
                onInsertText={(text) => onInsertText?.(text)}
                hasActiveDocument={Boolean(activeFileId)}
              />
            ) : (
              <WordPressPanel activeDocument={activeDocument} />
            )}
          </div>
        </div>

        {/* Alça para redimensionar o painel por cima do editor */}
        {isWidePanelView && (
          <div
            onMouseDown={startResizeBrowser}
            onDoubleClick={toggleBrowserExpand}
            title="Arraste para estender o painel por cima do editor (duplo clique para expandir/restaurar)"
            className="group absolute top-0 right-0 bottom-0 w-2 cursor-col-resize z-50 flex items-center justify-center hover:bg-[var(--theme-accent)]/20 transition-colors"
          >
            <div className="w-1 h-12 rounded-full bg-gray-300 group-hover:bg-[var(--theme-accent)] transition-colors" />
          </div>
        )}
      </div>
    </div>
  );
};

export default TaskSidebar;
