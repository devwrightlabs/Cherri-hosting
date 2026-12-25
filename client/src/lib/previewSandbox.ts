/**
 * Sandboxed previews (no allow-same-origin) throw a SecurityError the moment a
 * template script touches localStorage, even inside try/catch at the call site
 * the browser still reports it. Give the preview an in-memory Storage instead.
 */
const PREVIEW_STORAGE_SHIM =
  '<script>(function(){try{void window.localStorage;}catch(e){var m={};var s={getItem:function(k){return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null;},setItem:function(k,v){m[k]=String(v);},removeItem:function(k){delete m[k];},clear:function(){m={};},key:function(i){return Object.keys(m)[i]||null;}};Object.defineProperty(s,"length",{get:function(){return Object.keys(m).length;}});try{Object.defineProperty(window,"localStorage",{value:s,configurable:true});}catch(_){}}})();</script>';

export function withPreviewStorageShim(html: string): string {
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (tag) => tag + PREVIEW_STORAGE_SHIM);
  return PREVIEW_STORAGE_SHIM + html;
}
