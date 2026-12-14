import { DEFAULT_DATA_URLS, readCache, refresh, createDetector } from '../vendor/lmfpd-sdk.mjs';
import { modelNames } from './results.mjs';

const checkInterval = 24 * 60 * 60 * 1000;

export function createReference(cache, now, changed) {
  let current, details, checkedAt, pending, error = '', message = '';
  function activate(data, version) {
    const bank = data.bank;
    current = createDetector(data);
    details = {
      version, builtAt: bank.built_at, count: bank.models.length,
      names: [...new Set(bank.models.flatMap(m => modelNames(m.id, m.display_name)))]
    };
  }
  const ready = readCache(cache).then(cached => {
    if (cached) {
      activate(cached.data, cached.version);
      checkedAt = cached.checkedAt;
    }
  });
  function info() {
    return { ...details, checkedAt, checking: !!pending, error, message };
  }
  async function update() {
    await ready;
    const data = await refresh(DEFAULT_DATA_URLS, cache, details?.version, details?.builtAt);
    if (data) activate(data, data.bank.files['shared_detector.bin'].sha256);
    checkedAt = now();
    message = data ? '已加载新指纹库' : '指纹库已是最新版本';
  }
  function check() {
    if (!pending) {
      error = message = '';
      pending = update().catch(e => {
        error = e.message;
      }).finally(() => {
        pending = undefined;
        changed();
      });
      changed();
    }
    return pending;
  }
  async function detector() {
    await ready;
    if (pending || !current || now() - checkedAt >= checkInterval) await check();
    // Keep the previous SDK offline behavior, with the failed check visible in the UI.
    if (!current) throw new Error(error);
    return current;
  }
  return { ready, info, check, detector };
}
