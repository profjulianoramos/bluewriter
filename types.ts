
export type RibbonTabType = 'Arquivo' | 'Início' | 'Exibir' | 'Ajuda' | 'IA';
export type ThemeType = 'macos';

export interface FileState {
  id: string;
  name: string;
  content: string;
  isDirty: boolean;
  path?: string;
  relativePath?: string;
  handle?: any; // FileSystemFileHandle
}

export interface FileSystemItem {
  id: string;
  name: string;
  type: 'file' | 'folder';
  parentId: string | null;
  isOpen?: boolean; // Apenas para pastas
  content?: string; // Apenas para arquivos
  relativePath?: string; // Caminho relativo dentro da pasta do projeto
  handle?: any; // FileSystemFileHandle | FileSystemDirectoryHandle
}

export interface Task {
  id: string;
  text: string;
  completed: boolean;
  createdAt: number;
}

export interface Source {
  id: string;
  author: string;
  year?: string;
  title?: string;
  site?: string;
  fullReference: string;
  createdAt: number;
}

export interface SaveLogEntry {
  id: string;
  timestamp: number;
  summary: string;
  content: string;
}

export interface AppSettings {
  showPreview: boolean;
  spellCheck: boolean;
  autoSave?: boolean;
  fontSize: number;
  isFullWidth: boolean;
  isFocusMode: boolean;
  theme: ThemeType;
  isLive?: boolean;
}

export interface ChatMessage {
  role: 'user' | 'model';
  text: string;
}

declare module 'react' {
  interface InputHTMLAttributes<T> extends HTMLAttributes<T> {
    webkitdirectory?: string;
    directory?: string;
  }

  namespace JSX {
    interface IntrinsicElements {
      webview: React.DetailedHTMLProps<
        React.HTMLAttributes<HTMLElement> & {
          src?: string;
          webpreferences?: string;
          partition?: string;
          allowpopups?: string;
        },
        HTMLElement
      >;
    }
  }
}


