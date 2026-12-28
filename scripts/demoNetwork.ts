import type { NetworkInterfaceInfo } from 'node:os';

export type NetworkInterfacesMap = NodeJS.Dict<NetworkInterfaceInfo[]>;

export interface LanIpCandidate {
  readonly interfaceName: string;
  readonly address: string;
}

export type LanIpSelectionResult =
  | {
      readonly ok: true;
      readonly selected: LanIpCandidate;
      readonly alternatives: readonly LanIpCandidate[];
    }
  | {
      readonly ok: false;
      readonly reason: string;
    };

/**
 * Prefiksy nazw interfejsów sieciowych (VPN, mostki, interfejsy wirtualne i Apple AWDL/LLW),
 * które pomijamy przy automatycznym wykrywaniu lokalnego adresu IP.
 */
const IGNORED_INTERFACE_PREFIXES = [
  'utun',
  'bridge',
  'awdl',
  'llw',
  'vmnet',
  'tun',
  'tap',
  'tailscale',
  'wg',
  'docker',
  'veth',
  'vboxnet',
  'virbr',
  'lo',
  'anpi',
  'ppp',
  'ipsec',
  'zt',
  'ham',
  'vethernet',
] as const;

const IGNORED_INTERFACE_SUBSTRINGS = ['wsl', 'hyper-v', 'virtualbox', 'vmware', 'vpn'] as const;

export function isIgnoredInterfaceName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  if (!lower) {
    return true;
  }
  if (IGNORED_INTERFACE_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return true;
  }
  return IGNORED_INTERFACE_SUBSTRINGS.some((fragment) => lower.includes(fragment));
}

export function isValidIpv4(value: string): boolean {
  const trimmed = value.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 4) {
    return false;
  }
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) {
      return false;
    }
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 255) {
      return false;
    }
  }
  return true;
}

export function isUsableHostIpv4(value: string): boolean {
  if (!isValidIpv4(value)) {
    return false;
  }
  const trimmed = value.trim();
  return trimmed !== '0.0.0.0' && trimmed !== '255.255.255.255';
}

export function isLoopbackIpv4(address: string): boolean {
  return address.startsWith('127.');
}

export function isLinkLocalIpv4(address: string): boolean {
  return address.startsWith('169.254.');
}

export function isPrivateRfc1918Ipv4(address: string): boolean {
  if (!isValidIpv4(address)) {
    return false;
  }
  const [a, b] = address.split('.').map(Number);
  if (a === 10) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) {
    return true;
  }
  return false;
}

function getInterfaceNamePriority(name: string): number {
  const lower = name.trim().toLowerCase();
  if (lower === 'en0' || lower === 'wlan0' || lower === 'wi-fi' || lower === 'wifi') {
    return 0;
  }
  if (
    lower.startsWith('en') ||
    lower.startsWith('wlan') ||
    lower.startsWith('wlp') ||
    lower.startsWith('eth') ||
    lower.startsWith('enp') ||
    lower.startsWith('ethernet') ||
    lower.startsWith('wi-fi')
  ) {
    return 1;
  }
  return 2;
}

function isIpv4Family(family: string | number): boolean {
  return family === 'IPv4' || family === 4;
}

export function selectLanIp(interfaces: NetworkInterfacesMap): LanIpSelectionResult {
  const seenAddresses = new Set<string>();
  const candidates: LanIpCandidate[] = [];

  for (const [interfaceName, entries] of Object.entries(interfaces)) {
    if (!entries || isIgnoredInterfaceName(interfaceName)) {
      continue;
    }

    for (const entry of entries) {
      if (entry.internal) {
        continue;
      }
      if (!isIpv4Family(entry.family)) {
        continue;
      }
      const address = entry.address.trim();
      if (!isUsableHostIpv4(address) || isLoopbackIpv4(address) || isLinkLocalIpv4(address)) {
        continue;
      }
      if (seenAddresses.has(address)) {
        continue;
      }
      seenAddresses.add(address);
      candidates.push({ interfaceName, address });
    }
  }

  if (candidates.length === 0) {
    return {
      ok: false,
      reason:
        'Nie wykryto aktywnego adresu IPv4 w sieci lokalnej (brak połączenia z Wi-Fi lub hotspotem). ' +
        'Połącz komputer z siecią lokalną albo podaj adres ręcznie: npm run demo -- --ip <adres>',
    };
  }

  candidates.sort((left, right) => {
    const leftPrivate = isPrivateRfc1918Ipv4(left.address) ? 0 : 1;
    const rightPrivate = isPrivateRfc1918Ipv4(right.address) ? 0 : 1;
    if (leftPrivate !== rightPrivate) {
      return leftPrivate - rightPrivate;
    }

    const leftIface = getInterfaceNamePriority(left.interfaceName);
    const rightIface = getInterfaceNamePriority(right.interfaceName);
    if (leftIface !== rightIface) {
      return leftIface - rightIface;
    }

    const ifaceCmp = left.interfaceName.localeCompare(right.interfaceName);
    if (ifaceCmp !== 0) {
      return ifaceCmp;
    }
    return left.address.localeCompare(right.address);
  });

  const [selected, ...alternatives] = candidates;
  return {
    ok: true,
    selected: selected!,
    alternatives,
  };
}
