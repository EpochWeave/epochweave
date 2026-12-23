import { BlockList, isIP } from 'node:net';

/**
 * Where outbound requests may never go, by purpose. Each entry is "address/prefix" (RFC 6890 and
 * related special-purpose registries). Requests to these would reach this host, the private
 * network, or cloud metadata (169.254.169.254) instead of the outside system meant.
 */
const SPECIAL_PURPOSE: Readonly<Record<string, readonly string[]>> = {
  'this host and network': ['0.0.0.0/8', '::/128'],
  loopback: ['127.0.0.0/8', '::1/128'],
  'private networks': ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'],
  'link-local and cloud metadata': ['169.254.0.0/16', 'fe80::/10'],
  'shared address space (carrier NAT)': ['100.64.0.0/10'],
  'protocol assignments and relays': ['192.0.0.0/24', '192.88.99.0/24'],
  'documentation and benchmarks': ['192.0.2.0/24', '198.51.100.0/24', '203.0.113.0/24', '198.18.0.0/15', '2001:db8::/32'],
  'discard-only': ['100::/64'],
  'multicast and reserved': ['224.0.0.0/4', '240.0.0.0/4', 'ff00::/8'],
};

const refused = new BlockList();
for (const cidr of Object.values(SPECIAL_PURPOSE).flat()) {
  const [address, bits] = cidr.split('/');
  if (address === undefined || bits === undefined) throw new Error(`bad range ${cidr}`);
  refused.addSubnet(address, Number(bits), address.includes(':') ? 'ipv6' : 'ipv4');
}

/** An IPv4 address carried inside an IPv6 one: IPv4-mapped (::ffff:x) or NAT64 (64:ff9b::/96). */
function carriedV4(ip: string): string | undefined {
  const m = /^(?:::ffff:|64:ff9b::)(.+)$/i.exec(ip);
  const tail = m?.[1];
  if (tail === undefined) return undefined;
  if (isIP(tail) === 4) return tail;
  const words = tail.split(':');
  if (words.length !== 2 || !words.every((w) => /^[0-9a-f]{1,4}$/i.test(w))) return undefined;
  const [hi, lo] = words.map((w) => parseInt(w, 16)) as [number, number];
  return `${hi >>> 8}.${hi & 0xff}.${lo >>> 8}.${lo & 0xff}`;
}

/** True when an outbound connection to this IP address must be refused (and for non-addresses). */
export function isForbiddenAddress(ip: string): boolean {
  switch (isIP(ip)) {
    case 4:
      return refused.check(ip, 'ipv4');
    case 6: {
      const v4 = carriedV4(ip);
      if (v4 !== undefined) return refused.check(v4, 'ipv4');
      // Any other IPv4-mapped form we cannot read is refused rather than guessed.
      return /^::ffff:/i.test(ip) || refused.check(ip, 'ipv6');
    }
    default:
      return true;
  }
}
