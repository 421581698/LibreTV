import { beforeEach, describe, expect, it, vi } from 'vitest';

const { lookup, resolve4, resolve6 } = vi.hoisted(() => ({
  lookup: vi.fn(),
  resolve4: vi.fn(),
  resolve6: vi.fn(),
}));

vi.mock('node:dns/promises', () => ({ lookup, resolve4, resolve6 }));

import { isBlockedByDNS } from './ssrf';

function dnsError(code: string) {
  return Object.assign(new Error(code), { code });
}

function notImplemented() {
  return new Error('Lookup is not implemented on this runtime');
}

describe('isBlockedByDNS', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    // 默认模拟没有系统解析器的运行时（Cloudflare Workers），走 resolve4/resolve6 分支。
    lookup.mockRejectedValue(notImplemented());
  });

  it('允许解析到公网 IPv4、且 IPv6 无记录的域名', async () => {
    resolve4.mockResolvedValue(['8.8.8.8']);
    resolve6.mockRejectedValue(dnsError('ENODATA'));
    await expect(isBlockedByDNS('https://public.example')).resolves.toBe(false);
  });

  it('兼容某一地址族返回 ENOTFOUND、另一地址族为公网记录', async () => {
    resolve4.mockResolvedValue(['8.8.8.8']);
    resolve6.mockRejectedValue(dnsError('ENOTFOUND'));
    await expect(isBlockedByDNS('https://a-only.example')).resolves.toBe(false);
  });

  it('A 和 AAAA 都是 ENOTFOUND 时仍拒绝无地址域名', async () => {
    resolve4.mockRejectedValue(dnsError('ENOTFOUND'));
    resolve6.mockRejectedValue(dnsError('ENOTFOUND'));
    await expect(isBlockedByDNS('https://not-found.example')).resolves.toBe(true);
  });

  it('只要任一地址族返回私有地址就拒绝', async () => {
    resolve4.mockResolvedValue(['8.8.8.8']);
    resolve6.mockResolvedValue(['fd00::1234']);
    await expect(isBlockedByDNS('https://mixed.example')).resolves.toBe(true);
  });

  it('DNS 临时故障时 fail-closed', async () => {
    resolve4.mockRejectedValue(dnsError('ETIMEOUT'));
    resolve6.mockRejectedValue(dnsError('ETIMEOUT'));
    await expect(isBlockedByDNS('https://timeout.example')).resolves.toBe(true);
  });

  it('没有任何 A/AAAA 记录时拒绝', async () => {
    resolve4.mockRejectedValue(dnsError('ENODATA'));
    resolve6.mockRejectedValue(dnsError('ENODATA'));
    await expect(isBlockedByDNS('https://empty.example')).resolves.toBe(true);
  });

  it('允许解析到公网 IPv6、且 IPv4 无记录的域名', async () => {
    resolve4.mockRejectedValue(dnsError('ENODATA'));
    resolve6.mockResolvedValue(['2606:4700:4700::1111']);
    await expect(isBlockedByDNS('https://ipv6.example')).resolves.toBe(false);
  });
});

describe('isBlockedByDNS 系统解析器（dns.lookup）优先路径', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('系统解析器可用时直接采用其结果，不再调用 c-ares 的 resolve4/resolve6', async () => {
    lookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }]);
    await expect(isBlockedByDNS('https://public.example')).resolves.toBe(false);
    expect(lookup).toHaveBeenCalledWith('public.example', { all: true, verbatim: true });
    expect(resolve4).not.toHaveBeenCalled();
    expect(resolve6).not.toHaveBeenCalled();
  });

  it('系统解析器返回任一私有地址时拒绝', async () => {
    lookup.mockResolvedValue([
      { address: '172.66.44.92', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ]);
    await expect(isBlockedByDNS('https://mixed.example')).resolves.toBe(true);
  });

  it('系统解析器判定域名不存在时直接拒绝（fail-closed）', async () => {
    lookup.mockRejectedValue(dnsError('ENOTFOUND'));
    await expect(isBlockedByDNS('https://missing.example')).resolves.toBe(true);
    expect(resolve4).not.toHaveBeenCalled();
  });

  it('运行时不支持 dns.lookup 时回退到 resolve4/resolve6', async () => {
    lookup.mockRejectedValue(notImplemented());
    resolve4.mockResolvedValue(['8.8.8.8']);
    resolve6.mockRejectedValue(dnsError('ENODATA'));
    await expect(isBlockedByDNS('https://a-only.example')).resolves.toBe(false);
    expect(resolve4).toHaveBeenCalled();
  });
});
