/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_MENTOROS_TOKEN?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
