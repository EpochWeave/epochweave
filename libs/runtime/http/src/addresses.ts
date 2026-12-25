import { BlockList, isIP } from 'node:net';

/** Parses "10.0.0.0/8,203.0.113.7". An empty setting allows every address (null). */
export function allowList(spec: string | undefined, setting: string): BlockList | null {
  if (spec === undefined || spec.trim() === '') return null;
  const list = new BlockList();
  for (const raw of spec
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const [addr = '', bits] = raw.split('/');
    if (isIP(addr) === 0) throw new Error(`${setting}: "${raw}" is not an address or range`);
    const family = isIP(addr) === 6 ? 'ipv6' : 'ipv4';
    if (bits === undefined) list.addAddress(addr, family);
    else list.addSubnet(addr, Number(bits), family);
  }
  return list;
}

export function allowed(list: BlockList | null, ip: string): boolean {
  if (list === null) return true;
  const plain = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  return list.check(plain, isIP(plain) === 6 ? 'ipv6' : 'ipv4');
}
