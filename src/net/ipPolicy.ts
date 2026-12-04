import net from "node:net";

/**
 * Clasificación de direcciones IP. Solo se admiten destinos públicos de unidifusión.
 * Se bloquean loopback, redes privadas, CGNAT, link-local (incluido 169.254.169.254,
 * metadatos de nube), multicast, documentación, reservadas y equivalentes IPv6.
 */
const blocked = new net.BlockList();
const V4: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
for (const [a, p] of V4) blocked.addSubnet(a, p, "ipv4");
const V6: [string, number][] = [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64],
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
];
for (const [a, p] of V6) blocked.addSubnet(a, p, "ipv6");

export function isPublicIp(ip: string): boolean {
  const family = net.isIP(ip);
  // Nota: BlockList también compara IPv4 con reglas ::ffff:0:0/96, por eso las mapeadas se tratan aparte.
  if (family === 4) return !blocked.check(ip, "ipv4");
  if (family === 6) {
    const lower = ip.toLowerCase();
    // IPv4 mapeada (::ffff:a.b.c.d): se evalúa la IPv4 interna.
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicIp(mapped[1]);
    const mappedHex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      return isPublicIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    if (lower.startsWith("::ffff:")) return false;
    if (blocked.check(lower, "ipv6")) return false;
    // Solo unidifusión global (2000::/3).
    const first = parseInt(lower.split(":")[0] || "0", 16);
    return first >= 0x2000 && first <= 0x3fff;
  }
  return false;
}
