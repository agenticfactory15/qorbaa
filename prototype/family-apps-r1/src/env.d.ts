declare module '*.css';
declare module '*.mjs';
declare module 'react-dom/server.browser' { export { renderToStaticMarkup } from 'react-dom/server'; }
interface ImportMeta { readonly env: Record<string, string | boolean | undefined> }
