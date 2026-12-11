'use strict';
// Reading ZIP archives: stored and deflate entries (the browser does the inflating).
// zipEntries(bytes) -> [{ name, dir, read: () => Promise<Uint8Array> }]; name is without folders,
// dir is the folder it lies in ('' or ending with «/»).
function zipEntries(d) {
  const u16 = (i) => d[i] | (d[i + 1] << 8);
  const u32 = (i) => (u16(i) | (u16(i + 2) << 16)) >>> 0;
  // the «end of central directory» record is at the end, possibly followed by a comment
  let end = d.length - 22;
  while (end >= 0 && u32(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a ZIP archive, or it is damaged');
  const list = [];
  let at = u32(end + 16);
  for (let k = u16(end + 10); k > 0; k--) {
    if (at + 46 > d.length || u32(at) !== 0x02014b50) throw new Error('the archive is damaged');
    const flags = u16(at + 8), method = u16(at + 10), packed = u32(at + 20), size = u32(at + 24);
    const nameLen = u16(at + 28), local = u32(at + 42);
    const raw = d.subarray(at + 46, at + 46 + nameLen);
    const path = new TextDecoder(flags & 0x800 ? 'utf-8' : 'ibm866').decode(raw); // old Russian archives
    at += 46 + nameLen + u16(at + 30) + u16(at + 32);
    if (path.endsWith('/') || path.startsWith('__MACOSX/')) continue;
    const name = path.split('/').pop();
    list.push({
      name,
      dir: path.slice(0, path.length - name.length),
      read: async () => {
        if (flags & 1) throw new Error(name + ': the archive is password protected');
        if (size > 64 << 20) throw new Error(name + ': the file is too big');
        const start = local + 30 + u16(local + 26) + u16(local + 28);
        const data = d.subarray(start, start + packed);
        if (method === 0) return data.slice();
        if (method !== 8) throw new Error(name + ': this compression method is not supported');
        const s = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(s).arrayBuffer());
      },
    });
  }
  return list;
}
if (typeof module !== 'undefined') module.exports = { zipEntries };
