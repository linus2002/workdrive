/**
 * The visitor's address behind a reverse proxy (Caddy, nginx, Cloudflare Tunnel, Coolify's Traefik).
 *
 * A proxy adds the address it saw to the end of X-Forwarded-For; everything before that came from the visitor
 * and can be made up. So the header is believed only when the request itself came from a proxy:
 *   - with TRUSTED_PROXIES set (addresses or CIDR ranges, comma-separated), only from those, and every listed
 *     proxy at the end of the header is skipped (a chain such as Cloudflare -> Caddy -> WorkDrive);
 *   - otherwise from a loopback or private-network address (a proxy on the same machine or Docker network), and
 *     only the last entry is used.
 * A request straight from the internet to the port (when it is reachable directly) never gets to choose its
 * address, whatever it puts in the header.
 */
import net from 'node:net';

const DEFAULT_RANGES = ['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '::1/128', 'fc00::/7', 'fe80::/10'];

/** "::ffff:10.0.0.1" -> "10.0.0.1"; strips an IPv6 zone and surrounding brackets. */
const plain = (ip) => {
  let a = String(ip || '').trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(a)) a = a.slice(7);
  return a;
};

function parseList(list) {
  const out = new net.BlockList();
  let n = 0;
  for (const raw of list) {
    const entry = String(raw).trim();
    if (!entry) continue;
    const [addr, bits] = entry.split('/');
    const a = plain(addr);
    const type = net.isIPv4(a) ? 'ipv4' : net.isIPv6(a) ? 'ipv6' : null;
    if (!type) { console.warn(`TRUSTED_PROXIES: ignoring "${entry}" (not an IP address or range)`); continue; }
    if (bits !== undefined) out.addSubnet(a, Number(bits), type); else out.addAddress(a, type);
    n++;
  }
  return { list: out, n };
}

const inList = (bl, ip) => {
  const a = plain(ip);
  const type = net.isIPv4(a) ? 'ipv4' : net.isIPv6(a) ? 'ipv6' : null;
  return !!type && bl.check(a, type);
};

/**
 * enabled: TRUST_PROXY=1. trusted: TRUSTED_PROXIES (string or array), or nothing for the default ranges.
 * clientIp(socketAddress, xForwardedFor) -> the address to use for rate limits and the activity log.
 */
export function createProxyTrust(enabled, trusted) {
  const explicit = Array.isArray(trusted) ? trusted : String(trusted || '').split(',');
  const custom = parseList(explicit);
  const useCustom = custom.n > 0;
  const proxies = useCustom ? custom.list : parseList(DEFAULT_RANGES).list;
  return {
    /** The request came from a proxy we trust (so its X-Forwarded-Proto can be believed too). */
    isProxy: (socketIp) => !!enabled && inList(proxies, plain(socketIp)),
    clientIp(socketIp, header) {
      const peer = plain(socketIp);
      if (!enabled || !inList(proxies, peer)) return peer;
      const hops = String(header || '').split(',').map(plain).filter((x) => net.isIP(x));
      if (!hops.length) return peer;
      let ip = hops.pop();
      // A chain of known proxies: skip each of them (only when they were named; private ranges aren't skipped,
      // since visitors on the office network have private addresses too).
      while (useCustom && hops.length && inList(proxies, ip)) ip = hops.pop();
      return ip;
    },
  };
}
