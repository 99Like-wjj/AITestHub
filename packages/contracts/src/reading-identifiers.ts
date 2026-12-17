// The runtime namespaces external functions for dispatch. Only connection
// and call numbers belong on a human-readable surface.
export function readableToolNames(text:string):string {
  return text.replace(/ext_([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})_([a-zA-Z0-9_]{1,12})_[0-9a-f]{12}(?![0-9a-f])/gi,
    '外部工具 $6 · $1-$2-$3-$4-$5');
}