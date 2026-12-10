
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { FileText, Maximize2, Columns, Eye, MonitorCheck, Plus, X, FolderOpen, ArrowRight, AlertTriangle, Loader2, PlusCircle } from 'lucide-react';
import { RibbonTabType, FileState, AppSettings, ChatMessage, FileSystemItem } from './types';
import Editor from './components/Editor';
import Ribbon from './components/Ribbon';
import StatusBar from './components/StatusBar';
import TableModal from './components/TableModal';
import AiResultModal from './components/AiResultModal';
import AiChatModal from './components/AiChatModal';
import AiConfigModal from './components/AiConfigModal';
import AboutModal from './components/AboutModal';
import FloatingAiMenu from './components/FloatingAiMenu';
import TaskSidebar from './components/TaskSidebar';
import SourceManagerModal from './components/SourceManagerModal'; 
import SaveAsModal from './components/SaveAsModal';
import { exportToPdf, exportToOdt, downloadFile } from './services/fileService';
import { requestAiHelp, requestAiChat, getUserApiKey } from './services/aiService';
import { encodeFilePathToFileUrl, getElectronFilePath } from './utils/markdownImage';

interface ElectronFilesBridge {
  getPathForFile?: (file: File) => string;
  openProjectFolder?: () => Promise<{
    ok: boolean;
    canceled?: boolean;
    rootName?: string;
    items?: FileSystemItem[];
    error?: string;
  }>;
  refreshProjectFolder?: () => Promise<{
    ok: boolean;
    rootName?: string;
    items?: FileSystemItem[];
    error?: string;
  }>;
  readProjectFile?: (relativePath: string) => Promise<{ ok: boolean; content?: string; error?: string }>;
  createProjectFile?: (
    relativePath: string,
    content: string
  ) => Promise<{ ok: boolean; error?: string }>;
  writeProjectFile?: (
    relativePath: string,
    content: string
  ) => Promise<{ ok: boolean; error?: string }>;
}

const getElectronFilesBridge = (): ElectronFilesBridge | undefined =>
  (window as unknown as { electronFiles?: ElectronFilesBridge }).electronFiles;

const sortProjectItems = (items: FileSystemItem[]): FileSystemItem[] =>
  [...items].sort((a, b) =>
    a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'folder' ? -1 : 1
  );

const App: React.FC = () => {
  // -- Estados de Projeto --
  const [isProjectLoaded, setIsProjectLoaded] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isLoadingProject, setIsLoadingProject] = useState(false);
  
  const [activeTab, setActiveTab] = useState<RibbonTabType>('Início');
  const [editorMode, setEditorMode] = useState<'editor' | 'dual' | 'preview'>('dual');
  const [showTableModal, setShowTableModal] = useState(false);
  const [showAiModal, setShowAiModal] = useState(false);
  const [showAiChat, setShowAiChat] = useState(false);
  const [showAiConfig, setShowAiConfig] = useState(false);
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [showSourceManagerModal, setShowSourceManagerModal] = useState(false); 
  const [showSaveAsModal, setShowSaveAsModal] = useState(false);
  const [aiResult, setAiResult] = useState("");
  const [isTaskSidebarOpen, setIsTaskSidebarOpen] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  
  const [splitWidth, setSplitWidth] = useState(50); 
  const isResizing = useRef(false);

  // -- Gerenciamento de Arquivos --
  const [projectFiles, setProjectFiles] = useState<FileSystemItem[]>([]);
  const [openTabs, setOpenTabs] = useState<FileState[]>([]);
  const [activeFileId, setActiveFileId] = useState<string | null>(null);

  // Refs para inputs
  const dirInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<{ insertFormat: (p: string, s: string) => void, insertText: (text: string) => void, getSelection: () => string }>(null);

  const activeFile = activeFileId ? openTabs.find(t => t.id === activeFileId) : null;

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

  const isElectronProjectRef = useRef(false);

  const processLegacyInputFiles = (files: FileList) => {
    const items: FileSystemItem[] = [];
    const folderMap = new Map<string, string>();

    if (!files || files.length === 0) return items;

    Array.from(files).forEach(file => {
      if (!file.name.endsWith('.md') && !file.name.endsWith('.txt')) return;
      
      const pathParts = file.webkitRelativePath.split('/');
      pathParts.pop(); 
      
      let parentId: string | null = null;
      let currentPath = '';

      pathParts.forEach((part, index) => {
        const prevPath = currentPath;
        currentPath = currentPath ? `${currentPath}/${part}` : part;
        
        if (!folderMap.has(currentPath)) {
           const folderId = crypto.randomUUID();
           folderMap.set(currentPath, folderId);
           const pId = index === 0 ? null : folderMap.get(prevPath) || null;
           
           items.push({
             id: folderId,
             name: part,
             type: 'folder',
             parentId: pId,
             isOpen: true,
             relativePath: index === 0 ? '' : pathParts.slice(1, index + 1).join('/')
           });
        }
        parentId = folderMap.get(currentPath) || null;
      });

      const relSubParts = file.webkitRelativePath.split('/').slice(1);
      items.push({
        id: crypto.randomUUID(),
        name: file.name,
        type: 'file',
        parentId: parentId,
        content: '',
        relativePath: relSubParts.join('/') || file.name,
        handle: file
      });
    });

    return sortProjectItems(items);
  };

  const scanWebDirectoryHandle = async (rootHandle: any): Promise<FileSystemItem[]> => {
    const rootId = 'web-root';
    const items: FileSystemItem[] = [
      {
        id: rootId,
        name: rootHandle.name || 'Projeto',
        type: 'folder',
        parentId: null,
        isOpen: true,
        relativePath: '',
        handle: rootHandle,
      },
    ];

    const walk = async (dirHandle: any, parentId: string, relPrefix: string, depth: number) => {
      if (depth > 8 || items.length >= 1500) return;
      for await (const [name, entryHandle] of dirHandle.entries()) {
        if (items.length >= 1500) break;
        if (name.startsWith('.')) continue;
        const relPath = relPrefix ? `${relPrefix}/${name}` : name;
        if (entryHandle.kind === 'directory') {
          if (['node_modules', 'dist', 'release', '.git'].includes(name)) continue;
          const folderId = `dir:${relPath}`;
          items.push({
            id: folderId,
            name,
            type: 'folder',
            parentId,
            isOpen: depth < 1,
            relativePath: relPath,
            handle: entryHandle,
          });
          await walk(entryHandle, folderId, relPath, depth + 1);
        } else if (entryHandle.kind === 'file') {
          if (!name.toLowerCase().endsWith('.md') && !name.toLowerCase().endsWith('.txt')) continue;
          items.push({
            id: `file:${relPath}`,
            name,
            type: 'file',
            parentId,
            content: '',
            relativePath: relPath,
            handle: entryHandle,
          });
        }
      }
    };

    await walk(rootHandle, rootId, '', 0);
    return sortProjectItems(items);
  };

  const mergeProjectFilesPreservingOpenState = (nextFiles: FileSystemItem[]) => {
    setProjectFiles(prev => {
      const openById = new Set(prev.filter(f => f.type === 'folder' && f.isOpen).map(f => f.id));
      const openByName = new Set(prev.filter(f => f.type === 'folder' && f.isOpen).map(f => f.name));
      return nextFiles.map(f => {
        if (f.type === 'folder' && (openById.has(f.id) || openByName.has(f.name))) {
          return { ...f, isOpen: true };
        }
        return f;
      });
    });
  };

  const handleOpenProjectFolder = async () => {
    setErrorMsg(null);
    const electronFiles = getElectronFilesBridge();

    // 1. Electron AppImage: native folder picker with real disk read/create/save
    if (electronFiles?.openProjectFolder) {
      setIsLoadingProject(true);
      try {
        const res = await electronFiles.openProjectFolder();
        if (!res.ok) {
          setErrorMsg(res.error || 'Não foi possível abrir a pasta do projeto.');
          setIsLoadingProject(false);
          return;
        }
        if (res.canceled) {
          setIsLoadingProject(false);
          return;
        }
        isElectronProjectRef.current = true;
        const files = sortProjectItems(res.items || []);
        if (isProjectLoaded) {
          mergeProjectFilesPreservingOpenState(files);
          setIsLoadingProject(false);
        } else {
          await finalizeProjectLoad(files, res.rootName || 'Projeto');
        }
      } catch {
        setErrorMsg('Erro ao abrir pasta do projeto.');
        setIsLoadingProject(false);
      }
      return;
    }

    // 2. Modern standalone Web browser: File System Access API (real disk create/save)
    const canUseDirPicker =
      'showDirectoryPicker' in window &&
      typeof (window as any).showDirectoryPicker === 'function' &&
      window.self === window.top;

    if (canUseDirPicker) {
      setIsLoadingProject(true);
      try {
        const dirHandle = await (window as any).showDirectoryPicker({ mode: 'readwrite' });
        isElectronProjectRef.current = false;
        const files = await scanWebDirectoryHandle(dirHandle);
        if (isProjectLoaded) {
          mergeProjectFilesPreservingOpenState(files);
          setIsLoadingProject(false);
        } else {
          await finalizeProjectLoad(files, dirHandle.name || 'Projeto');
        }
        return;
      } catch (err: any) {
        setIsLoadingProject(false);
        if (err?.name === 'AbortError') return;
      }
    }

    // 3. Fallback: <input webkitdirectory />
    dirInputRef.current?.click();
  };

  const handleStartWithoutProject = () => {
    isElectronProjectRef.current = false;
    setIsProjectLoaded(true);
    setProjectFiles([]);
    const newId = crypto.randomUUID();
    const welcomeTab: FileState = {
      id: newId,
      name: 'Novo Documento.md',
      content: '# Novo Documento\n\nComece a escrever seu texto aqui...',
      isDirty: false
    };
    setOpenTabs([welcomeTab]);
    setActiveFileId(newId);
  };

  const openFileFromExplorer = async (item: FileSystemItem) => {
    if (item.type === 'folder') return;
    
    const alreadyOpen = openTabs.find(t => t.id === item.id);
    if (alreadyOpen) {
      setActiveFileId(alreadyOpen.id);
      return;
    }

    let content = item.content || '';
    const electronFiles = getElectronFilesBridge();

    if (content === '' && isElectronProjectRef.current && item.relativePath && electronFiles?.readProjectFile) {
      try {
        const res = await electronFiles.readProjectFile(item.relativePath);
        if (res.ok && typeof res.content === 'string') {
          content = res.content;
          setProjectFiles(prev => prev.map(f => f.id === item.id ? { ...f, content } : f));
        } else {
          content = `**Erro ao ler arquivo:** ${res.error || 'Arquivo inacessível.'}`;
        }
      } catch (err) {
        console.error("Erro leitura Electron:", err);
        content = "**Erro ao ler arquivo.**";
      }
    } else if (content === '' && item.handle) {
      try {
        if (item.handle.getFile) {
           const file = await item.handle.getFile();
           content = await file.text();
        } else if (item.handle instanceof File) {
           content = await item.handle.text();
        }
        setProjectFiles(prev => prev.map(f => f.id === item.id ? { ...f, content } : f));
      } catch (err) {
        console.error("Erro leitura:", err);
        content = "**Erro ao ler arquivo.**";
      }
    }

    setOpenTabs(prev => [...prev, { 
      id: item.id, 
      name: item.name, 
      content, 
      isDirty: false,
      relativePath: item.relativePath,
      handle: item.handle 
    }]);
    setActiveFileId(item.id);
  };

  const finalizeProjectLoad = async (files: FileSystemItem[], projectName: string) => {
    setProjectFiles(files);
    setIsProjectLoaded(true);
    setIsLoadingProject(false);

    const readme = files.find(f => f.type === 'file' && f.name.toLowerCase() === 'readme.md');
    if (readme) {
      await openFileFromExplorer(readme);
    } else {
      const newId = crypto.randomUUID();
      const welcomeTab: FileState = {
        id: newId,
        name: 'Bem-vindo.md',
        content: `# Projeto: ${projectName}\n\nSelecione um arquivo na barra lateral para começar a editar ou clique em **Novo Arquivo** na coluna do projeto.`,
        isDirty: false
      };
      setOpenTabs([welcomeTab]);
      setActiveFileId(newId);
    }
  };

  const handleDirInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setIsLoadingProject(true);
    isElectronProjectRef.current = false;
    try {
      const files = processLegacyInputFiles(e.target.files as FileList);
      let rootName = "Meu Projeto";
      
      if (e.target.files && e.target.files.length > 0) {
        rootName = e.target.files[0].webkitRelativePath.split('/')[0] || "Projeto";
      }
      
      if (isProjectLoaded) {
          mergeProjectFilesPreservingOpenState(files);
          setIsLoadingProject(false);
      } else {
          await finalizeProjectLoad(files, rootName);
      }
    } catch (err) {
      setErrorMsg("Erro ao processar arquivos da pasta.");
      setIsLoadingProject(false);
    } finally {
      e.target.value = '';
    }
  };

  const handleRefreshProject = useCallback(async () => {
    const electronFiles = getElectronFilesBridge();
    if (isElectronProjectRef.current && electronFiles?.refreshProjectFolder) {
      const res = await electronFiles.refreshProjectFolder();
      if (res.ok && res.items) {
        mergeProjectFilesPreservingOpenState(sortProjectItems(res.items));
        return;
      }
    }
    const webRoot = projectFiles.find(f => f.parentId === null && f.type === 'folder' && f.handle?.entries);
    if (webRoot?.handle) {
      try {
        const scanned = await scanWebDirectoryHandle(webRoot.handle);
        mergeProjectFilesPreservingOpenState(scanned);
        return;
      } catch {
        // fall through to re-pick
      }
    }
    handleOpenProjectFolder();
  }, [projectFiles]);

  const handleCreateProjectFile = useCallback(
    async (parentFolderId: string | null, rawFileName: string): Promise<string | null> => {
      const trimmed = rawFileName.trim();
      if (!trimmed) {
        return 'Informe um nome para o arquivo.';
      }
      if (/[\\/:*?"<>|\0]/.test(trimmed) || trimmed === '.' || trimmed === '..' || trimmed.includes('..')) {
        return 'Nome inválido. Evite barras ou caracteres especiais (/, \\, :, *, ?, ", <, >, |).';
      }

      const hasDot = trimmed.lastIndexOf('.') > 0;
      let finalName = trimmed;
      if (!hasDot) {
        finalName = `${trimmed}.md`;
      } else {
        const ext = trimmed.slice(trimmed.lastIndexOf('.')).toLowerCase();
        if (ext !== '.md' && ext !== '.txt') {
          return 'Use extensão .md ou .txt (ou deixe sem extensão para criar .md).';
        }
      }

      // Resolve target folder: explicit folder, or single top-level root folder if present
      let targetParentId = parentFolderId;
      if (!targetParentId) {
        const rootFolders = projectFiles.filter(f => f.parentId === null && f.type === 'folder');
        if (rootFolders.length === 1) {
          targetParentId = rootFolders[0].id;
        }
      }

      const duplicate = projectFiles.some(
        f =>
          f.type === 'file' &&
          f.parentId === targetParentId &&
          f.name.toLowerCase() === finalName.toLowerCase()
      );
      if (duplicate) {
        return `Já existe um arquivo chamado "${finalName}" nesta pasta.`;
      }

      const parentFolder = targetParentId
        ? projectFiles.find(f => f.id === targetParentId && f.type === 'folder')
        : undefined;

      const headingTitle = finalName.replace(/\.(md|txt)$/i, '').replace(/[_-]+/g, ' ').trim();
      const initialContent = finalName.toLowerCase().endsWith('.md')
        ? `# ${headingTitle || 'Novo Documento'}\n\n`
        : '';

      const parentRel = parentFolder?.relativePath?.replace(/^\/+|\/+$/g, '') || '';
      const relativePath = parentRel ? `${parentRel}/${finalName}` : finalName;

      let fileHandle: any = undefined;
      const electronFiles = getElectronFilesBridge();

      // Persist immediately on disk when Electron project is active
      if (isElectronProjectRef.current && electronFiles?.createProjectFile) {
        const res = await electronFiles.createProjectFile(relativePath, initialContent);
        if (!res.ok) {
          return res.error || 'Não foi possível criar o arquivo na pasta do projeto.';
        }
      } else if (parentFolder?.handle && typeof parentFolder.handle.getFileHandle === 'function') {
        try {
          fileHandle = await parentFolder.handle.getFileHandle(finalName, { create: true });
          const writable = await fileHandle.createWritable();
          await writable.write(initialContent);
          await writable.close();
        } catch (err: any) {
          return err?.message || 'Não foi possível criar o arquivo na pasta selecionada.';
        }
      }

      const newId = isElectronProjectRef.current
        ? `file:${relativePath}`
        : crypto.randomUUID();

      const newItem: FileSystemItem = {
        id: newId,
        name: finalName,
        type: 'file',
        parentId: targetParentId,
        content: initialContent,
        relativePath,
        handle: fileHandle,
      };

      setProjectFiles(prev => {
        const expanded = prev.map(f =>
          f.id === targetParentId && f.type === 'folder' ? { ...f, isOpen: true } : f
        );
        return sortProjectItems([...expanded, newItem]);
      });

      setOpenTabs(prev => [
        ...prev,
        {
          id: newId,
          name: finalName,
          content: initialContent,
          isDirty: !isElectronProjectRef.current && !fileHandle,
          relativePath,
          handle: fileHandle,
        },
      ]);
      setActiveFileId(newId);
      return null;
    },
    [projectFiles]
  );

  const handleContentChange = (newContent: string) => {
    if (!activeFileId) return;
    setOpenTabs(tabs => tabs.map(t => t.id === activeFileId ? { ...t, content: newContent, isDirty: true } : t));
    setProjectFiles(files => files.map(f => f.id === activeFileId ? { ...f, content: newContent } : f));
  };

  const createNewTab = useCallback(() => {
    const newId = crypto.randomUUID();
    const newName = `Novo Arquivo ${openTabs.filter(t => t.name.startsWith('Novo')).length + 1}.md`;
    setOpenTabs(prev => [...prev, { id: newId, name: newName, content: '', isDirty: false }]);
    setActiveFileId(newId);
  }, [openTabs]);

  const closeTab = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const newTabs = openTabs.filter(t => t.id !== id);
    setOpenTabs(newTabs);
    if (activeFileId === id) setActiveFileId(newTabs.length > 0 ? newTabs[newTabs.length - 1].id : null);
  };

  const handleConfirmSaveAs = useCallback((filename: string) => {
    if (!activeFile) return;
    downloadFile(activeFile.content, filename);
    setOpenTabs(tabs => tabs.map(t => t.id === activeFileId ? {
      ...t,
      name: filename,
      isDirty: false
    } : t));
    setShowSaveAsModal(false);
  }, [activeFile, activeFileId]);

  const handleSaveAs = useCallback(async () => {
    if (!activeFile) return;

    const canUseNativePicker =
      'showSaveFilePicker' in window &&
      typeof (window as any).showSaveFilePicker === 'function' &&
      window.self === window.top;

    if (canUseNativePicker) {
      try {
        // @ts-ignore
        const handle = await window.showSaveFilePicker({ 
            suggestedName: activeFile.name,
            types: [{
                description: 'Markdown File',
                accept: {'text/markdown': ['.md', '.txt']},
            }],
        });
        const writable = await handle.createWritable();
        await writable.write(activeFile.content);
        await writable.close();
        
        setOpenTabs(tabs => tabs.map(t => t.id === activeFileId ? { 
            ...t, 
            name: handle.name, 
            isDirty: false, 
            handle: handle 
        } : t));
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      }
    }

    setShowSaveAsModal(true);
  }, [activeFile, activeFileId]);

  const handleSave = useCallback(async () => {
    if (!activeFile) return;

    const electronFiles = getElectronFilesBridge();
    if (isElectronProjectRef.current && activeFile.relativePath && electronFiles?.writeProjectFile) {
      const res = await electronFiles.writeProjectFile(activeFile.relativePath, activeFile.content);
      if (res.ok) {
        setOpenTabs(tabs => tabs.map(t => t.id === activeFileId ? { ...t, isDirty: false } : t));
        return;
      }
    }

    if (activeFile.handle && activeFile.handle.createWritable) {
      try {
        const writable = await activeFile.handle.createWritable();
        await writable.write(activeFile.content);
        await writable.close();
        setOpenTabs(tabs => tabs.map(t => t.id === activeFileId ? { ...t, isDirty: false } : t));
        return;
      } catch (err) {
        downloadFile(activeFile.content, activeFile.name);
        setOpenTabs(tabs => tabs.map(t => t.id === activeFileId ? { ...t, isDirty: false } : t));
        return;
      }
    }

    if (window.self !== window.top) {
      downloadFile(activeFile.content, activeFile.name);
      setOpenTabs(tabs => tabs.map(t => t.id === activeFileId ? { ...t, isDirty: false } : t));
    } else {
      handleSaveAs();
    }
  }, [activeFile, activeFileId, handleSaveAs]);

  const handleFormat = useCallback((type: 'bold' | 'italic' | 'list' | 'list-num' | 'table' | 'image' | 'h1' | 'h2' | 'h3' | 'code-block') => {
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
  }, []);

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

  // Atalhos de Teclado
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) {
        const key = e.key.toLowerCase();
        
        if (key === 's') {
          e.preventDefault();
          handleSave();
        } else if (key === 'b') {
          e.preventDefault();
          handleFormat('bold');
        } else if (key === 'i') {
          e.preventDefault();
          handleFormat('italic');
        } else if (key === '1') {
          e.preventDefault();
          handleFormat('h1');
        } else if (key === '2') {
          e.preventDefault();
          handleFormat('h2');
        } else if (key === '3') {
          e.preventDefault();
          handleFormat('h3');
        } else if (key === 't') {
          e.preventDefault();
          handleFormat('table');
        } else if (key === 'o' && !e.shiftKey) {
          e.preventDefault();
          handleOpenProjectFolder();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleSave, handleFormat]);

  const askAiHelp = async (type: 'completar' | 'corrigir' | 'explicar' | 'chat') => {
    if (type === 'chat') { 
        setChatMessages([]);
        setShowAiChat(true); 
        return; 
    }
    if (!getUserApiKey()) {
      setShowAiConfig(true);
      return;
    }
    setIsProcessing(true);
    setAiResult("");
    setShowAiModal(true);
    try {
      const selection = editorRef.current?.getSelection() || "";
      const context = selection || (activeFile ? activeFile.content : "");
      const text = await requestAiHelp(type, context);
      setAiResult(text);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro ao conectar com a Blue IA.";
      setAiResult(msg);
    } finally { setIsProcessing(false); }
  };

  const handleSendMessage = async (text: string) => {
      if (!getUserApiKey()) {
        setShowAiConfig(true);
        return;
      }
      const newMessages = [...chatMessages, { role: 'user' as const, text }];
      setChatMessages(newMessages);
      setIsProcessing(true);
      try {
        const reply = await requestAiChat(text, chatMessages);
        setChatMessages([...newMessages, { role: 'model', text: reply }]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Erro na IA.";
        setChatMessages([...newMessages, { role: 'model', text: msg }]);
      } finally { setIsProcessing(false); }
  };

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;

    const cleanAlt = selectedFile.name.replace(/[\[\]]/g, '');
    const localPath = getElectronFilePath(selectedFile);

    if (localPath) {
      const fileUrl = encodeFilePathToFileUrl(localPath);
      editorRef.current?.insertFormat(`\n![${cleanAlt}](${fileUrl})\n`, '');
    } else {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          editorRef.current?.insertFormat(`\n![${cleanAlt}](${reader.result})\n`, '');
        }
      };
      reader.readAsDataURL(selectedFile);
    }

    e.target.value = '';
  };

  if (!isProjectLoaded) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center bg-[var(--theme-bg)] text-[var(--theme-text)] gap-8 p-4">
        <input type="file" ref={dirInputRef} className="hidden" webkitdirectory="" directory="" multiple onChange={handleDirInputChange} />
        <div className="flex flex-col items-center gap-4 animate-in fade-in zoom-in duration-500">
           <div className="w-24 h-24 rounded-3xl bg-[var(--theme-accent)] flex items-center justify-center text-white shadow-xl shadow-indigo-500/30 mb-2">
                <FileText size={48} />
           </div>
           <h1 className="text-3xl font-bold tracking-tight text-center">Blue Eyes Writer</h1>
           <p className="text-gray-500 max-w-md text-center">Seu editor Markdown profissional. Comece um novo texto ou abra um projeto.</p>
        </div>
        
        {errorMsg && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg max-w-md flex items-start gap-3">
             <AlertTriangle size={20} className="shrink-0 mt-0.5" />
             <span className="text-xs font-medium">{errorMsg}</span>
          </div>
        )}

        <div className="flex flex-col gap-3 w-full max-w-xs">
            {/* Opção 1: Iniciar sem projeto */}
            <button 
                onClick={handleStartWithoutProject}
                className="group relative flex items-center justify-between w-full px-6 py-4 bg-white border border-[var(--theme-border)] rounded-xl shadow-md hover:shadow-lg hover:border-[var(--theme-accent)] transition-all duration-300"
            >
                <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-indigo-50 flex items-center justify-center text-[var(--theme-accent)]">
                        <PlusCircle size={20} />
                    </div>
                    <div className="flex flex-col items-start">
                        <span className="text-sm font-bold text-gray-800">Iniciar sem Projeto</span>
                        <span className="text-[10px] text-gray-500">Criar documento avulso</span>
                    </div>
                </div>
                <ArrowRight size={18} className="text-gray-300 group-hover:text-[var(--theme-accent)]" />
            </button>

            {/* Opção 2: Abrir Pasta do Projeto */}
            <button 
                onClick={handleOpenProjectFolder} 
                disabled={isLoadingProject} 
                className="group relative flex items-center justify-between w-full px-6 py-4 bg-white border border-[var(--theme-border)] rounded-xl shadow-md hover:shadow-lg transition-all duration-300"
            >
                <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-blue-50 flex items-center justify-center text-blue-600">
                        {isLoadingProject ? <Loader2 size={20} className="animate-spin" /> : <FolderOpen size={20} />}
                    </div>
                    <div className="flex flex-col items-start">
                        <span className="text-sm font-bold text-gray-800">Abrir Pasta do Projeto</span>
                        <span className="text-[10px] text-gray-500">Explorar diretório local</span>
                    </div>
                </div>
                <ArrowRight size={18} className="text-gray-300 group-hover:text-blue-600" />
            </button>
        </div>

        <div className="absolute bottom-8 text-xs text-gray-400">Versão 1.6 • Blue Eyes Team</div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col relative" style={{ backgroundColor: 'var(--theme-bg)' }}>
      <input type="file" ref={fileInputRef} className="hidden" accept=".md,.txt" onChange={(e) => {
          if (e.target.files?.[0]) {
             const f = e.target.files[0];
             const reader = new FileReader();
             reader.onload = (ev) => {
                 const newId = crypto.randomUUID();
                 setOpenTabs([...openTabs, { id: newId, name: f.name, content: ev.target?.result as string, isDirty: false }]);
                 setActiveFileId(newId);
             };
             reader.readAsText(f);
          }
      }} />
      <input type="file" ref={imageInputRef} className="hidden" accept="image/*" onChange={handleImageSelect} />
      <input type="file" ref={dirInputRef} className="hidden" webkitdirectory="" directory="" multiple onChange={handleDirInputChange} />

      <TableModal isOpen={showTableModal} onClose={() => setShowTableModal(false)} onConfirm={(rows, cols) => {
          let tableMd = '\n| ' + Array(cols).fill('Header').join(' | ') + ' |\n| ' + Array(cols).fill('---').join(' | ') + ' |\n';
          for (let i = 0; i < rows; i++) tableMd += '| ' + Array(cols).fill('...').join(' | ') + ' |\n';
          editorRef.current?.insertFormat(tableMd, '');
          setShowTableModal(false);
      }} />
      <AiResultModal isOpen={showAiModal} content={aiResult} isLoading={isProcessing} onClose={() => setShowAiModal(false)} onInsert={(c) => editorRef.current?.insertFormat(c, "")} />
      <AiChatModal isOpen={showAiChat} onClose={() => setShowAiChat(false)} messages={chatMessages} isProcessing={isProcessing} onSendMessage={handleSendMessage} onInsertAtCursor={(t) => editorRef.current?.insertFormat(t, "")} />
      <AiConfigModal isOpen={showAiConfig} onClose={() => setShowAiConfig(false)} />
      <AboutModal isOpen={showAboutModal} onClose={() => setShowAboutModal(false)} />
      <SourceManagerModal isOpen={showSourceManagerModal} onClose={() => setShowSourceManagerModal(false)} onInsert={(t) => editorRef.current?.insertFormat(t, "")} />
      <SaveAsModal isOpen={showSaveAsModal} defaultFilename={activeFile?.name || 'Documento.md'} onClose={() => setShowSaveAsModal(false)} onConfirm={handleConfirmSaveAs} />

      {!settings.isFocusMode && (
        <div className="bg-[var(--theme-bg)] h-12 flex items-center px-4 justify-between text-xs select-none shrink-0 border-b border-[var(--theme-border)] gap-4">
          <div className="flex items-center gap-3 text-[var(--theme-text)] shrink-0">
            <div className="w-8 h-8 rounded-xl bg-[var(--theme-accent)] flex items-center justify-center text-white shadow-md">
                <FileText size={18} />
            </div>
            <span className="font-bold text-sm tracking-tight hidden sm:block">Blue Eyes Writer</span>
          </div>
          <div className="flex items-center gap-1 overflow-x-auto overflow-y-hidden scrollbar-none flex-1 h-full pt-2">
            {openTabs.map(tab => (
              <div key={tab.id} onClick={() => setActiveFileId(tab.id)} className={`group relative flex items-center gap-2 px-3 h-full rounded-t-lg text-[11px] font-medium cursor-pointer transition-all min-w-[120px] max-w-[200px] border-t border-x ${activeFileId === tab.id ? 'bg-white border-[var(--theme-border)] text-[var(--theme-text)] shadow-sm z-10' : 'bg-transparent border-transparent text-[var(--theme-text-secondary)]'}`}>
                <FileText size={12} className={activeFileId === tab.id ? 'text-[var(--theme-accent)]' : 'opacity-50'} />
                <span className="truncate flex-1">{tab.name}{tab.isDirty ? '*' : ''}</span>
                <button onClick={(e) => closeTab(e, tab.id)} className={`p-0.5 rounded-md hover:bg-black/10 opacity-0 group-hover:opacity-100 transition-all ${activeFileId === tab.id ? 'opacity-100' : ''}`}><X size={10} /></button>
              </div>
            ))}
             <button onClick={createNewTab} className="p-1.5 rounded-md hover:bg-black/5 text-[var(--theme-text-secondary)] transition-colors mb-1" title="Nova Aba"><Plus size={14} /></button>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button onClick={() => setSettings(s => ({...s, isFullWidth: !s.isFullWidth}))} className={`p-1.5 rounded hover:bg-black/5 ${settings.isFullWidth ? 'text-[var(--theme-accent)]' : 'text-gray-400'}`}><MonitorCheck size={16} /></button>
            <div className="flex items-center gap-1 bg-white/50 p-1 rounded-lg border border-[var(--theme-border)]">
              <button onClick={() => setEditorMode('editor')} className={`p-1 px-2 rounded ${editorMode === 'editor' ? 'bg-white shadow-sm' : ''}`}><Maximize2 size={12}/></button>
              <button onClick={() => setEditorMode('dual')} className={`p-1 px-2 rounded ${editorMode === 'dual' ? 'bg-white shadow-sm' : ''}`}><Columns size={12}/></button>
              <button onClick={() => setEditorMode('preview')} className={`p-1 px-2 rounded ${editorMode === 'preview' ? 'bg-white shadow-sm' : ''}`}><Eye size={12}/></button>
            </div>
          </div>
        </div>
      )}

      {!settings.isFocusMode && (
        <Ribbon 
          activeTab={activeTab} setActiveTab={setActiveTab} 
          onNew={createNewTab} onSave={handleSave} onSaveAs={handleSaveAs} onRefresh={handleRefreshProject}
          onOpen={handleOpenProjectFolder}
          onExport={(f) => {
            if (!activeFile) return;
            const n = activeFile.name.split('.')[0];
            if (f === 'pdf') exportToPdf(activeFile.content, n);
            else if (f === 'odt') exportToOdt(activeFile.content, n);
            else downloadFile(activeFile.content, activeFile.name);
          }} 
          onFormat={handleFormat} settings={settings} setSettings={setSettings} 
          onAiPrompt={askAiHelp} isProcessing={isProcessing} 
          editorMode={editorMode} setEditorMode={setEditorMode}
          onToggleFocus={() => setSettings(s => ({...s, isFocusMode: !s.isFocusMode}))}
          onAbout={() => setShowAboutModal(true)}
          onOpenAiChat={() => { setChatMessages([]); setShowAiChat(true); }}
          onOpenAiConfig={() => setShowAiConfig(true)}
        />
      )}

      <div className="flex-1 overflow-hidden flex flex-row relative z-10">
        <TaskSidebar 
          isOpen={isTaskSidebarOpen} onToggle={() => setIsTaskSidebarOpen(!isTaskSidebarOpen)} 
          onOpenSourcesModal={() => setShowSourceManagerModal(true)}
          fileSystem={projectFiles} onFileSelect={openFileFromExplorer} activeFileId={activeFileId}
          onToggleFolder={(id) => setProjectFiles(files => files.map(f => f.id === id ? { ...f, isOpen: !f.isOpen } : f))}
          onRefreshProject={handleRefreshProject}
          onCreateProjectFile={handleCreateProjectFile}
          activeDocument={activeFile ? { name: activeFile.name, content: activeFile.content } : null}
          onInsertText={(text) => {
            if (!activeFile) return;
            if (editorRef.current) {
              editorRef.current.insertText(text);
            } else {
              handleContentChange(activeFile.content ? `${activeFile.content}\n\n${text}` : text);
            }
          }}
        />
        <div className="flex-1 flex flex-col transition-colors overflow-hidden relative">
          <div className={`flex flex-1 h-full relative overflow-hidden ${settings.isFullWidth ? 'w-full px-2' : 'max-w-[1200px] mx-auto w-full px-8'} py-6 gap-6`}>
            {activeFile ? (
                <>
                {(editorMode === 'editor' || editorMode === 'dual') && (
                  <div className="flex h-full overflow-hidden" style={{ width: editorMode === 'dual' ? `${splitWidth}%` : '100%' }}>
                    <div className="paper-shadow flex-1 overflow-hidden border border-[var(--theme-border)]/50">
                      <Editor key={activeFileId} ref={editorRef} content={activeFile.content} onChange={handleContentChange} fontSize={settings.fontSize} isPreview={false} isLive={settings.isLive} />
                    </div>
                  </div>
                )}
                {editorMode === 'dual' && <div onMouseDown={startResizing} className="w-1 cursor-col-resize hover:bg-[var(--theme-accent)] transition-colors mx-2" />}
                {(editorMode === 'preview' || editorMode === 'dual') && (
                  <div className="flex h-full overflow-hidden" style={{ width: editorMode === 'dual' ? `${100 - splitWidth}%` : '100%' }}>
                    <div className="paper-shadow flex-1 overflow-hidden border border-[var(--theme-border)]/50 bg-[var(--theme-paper-bg)]">
                      <Editor content={activeFile.content} onChange={() => {}} fontSize={settings.fontSize} isPreview={true} />
                    </div>
                  </div>
                )}
                </>
            ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-gray-400 gap-4">
                    <FileText size={48} className="opacity-20" />
                    <p>Selecione um arquivo na barra lateral para editar.</p>
                </div>
            )}
          </div>
          <FloatingAiMenu onAction={askAiHelp} disabled={settings.isFocusMode || !activeFile} />
        </div>
      </div>
      {activeFile && (
          <StatusBar file={activeFile} isFocusMode={settings.isFocusMode} onToggleFocus={() => setSettings(s => ({...s, isFocusMode: !s.isFocusMode}))} editorMode={editorMode} onSetEditorMode={setEditorMode} />
      )}
    </div>
  );
};

export default App;
