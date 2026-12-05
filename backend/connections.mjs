import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import toml from '../vendor/smol-toml.cjs';
import { buildRequest } from '../vendor/lmfpd-sdk.mjs';

const unique = values => [...new Set(values.filter(v => typeof v === 'string' && v.trim()).map(v => v.trim()))];
export function sourceScope(profileId, baseUrl, api, keyId = '') {
  return createHash('sha256').update(JSON.stringify([profileId, baseUrl.replace(/\/$/, ''), api, keyId])).digest('hex').slice(0, 24);
}
export function systemPaths(env = process.env, home = homedir()) {
  const stateDir = env.CODEX_PLUS_STATE_DIR || join(home, '.codex-session-delete');
  let settings = join(stateDir, 'settings.json');
  const pointer = join(home, 'settings.path');
  if (!env.CODEX_PLUS_STATE_DIR && existsSync(pointer)) {
    const target = readFileSync(pointer, 'utf8').trim();
    if (isAbsolute(target)) settings = target;
  }
  return { settings, gateway: join(stateDir, 'gateway.json'), codexHome: env.CODEX_HOME || join(home, '.codex') };
}
export function createConnections(paths = systemPaths()) {
  function readCatalog(profile, extraModels = []) {
    let config;
    try { config = toml.parse(profile.configContents || ''); }
    catch { throw new Error(`API「${profile.name}」的 TOML 配置解析失败，请在 Codex++ 中检查该配置。`); }
    const provider = config.model_providers?.[config.model_provider] || {};
    const selected = profile.apiKeys?.find(k => k.id === profile.activeApiKeyId) || profile.apiKeys?.[0];
    let auth = {};
    if (profile.authContents) {
      try { auth = JSON.parse(profile.authContents); }
      catch { throw new Error(`API「${profile.name}」的鉴权配置不是有效 JSON。`); }
    }
    const api = ({ responses: 'responses', chat: 'chat_completions', chat_completions: 'chat_completions', anthropic: 'messages', messages: 'messages', gemini: 'gemini' })[profile.protocol || provider.wire_api || 'responses'];
    const baseUrl = profile.upstreamBaseUrl || provider.base_url || profile.baseUrl || '';
    const apiKey = selected?.apiKey || provider.experimental_bearer_token || (provider.env_key ? process.env[provider.env_key] : '') || auth.OPENAI_API_KEY || '';
    const configured = unique([config.model, ...(profile.modelList || '').split(/[\s,]+/)]);
    let localModels = [];
    if (config.model_catalog_json) {
      const file = isAbsolute(config.model_catalog_json) ? config.model_catalog_json : join(paths.codexHome, config.model_catalog_json);
      if (existsSync(file)) {
        const catalog = JSON.parse(readFileSync(file, 'utf8'));
        localModels = (catalog.models || []).map(m => typeof m === 'string' ? m : m.slug || m.id);
      }
    }
    let unavailable = '';
    if (profile.relayMode === 'official' && !profile.officialMixApiKey) unavailable = '该档案使用账号登录，未提供可供指纹 SDK 直接调用的 API Key。';
    else if (!api) unavailable = '此 API 的协议尚未受指纹 SDK 支持。';
    else if (!baseUrl || !apiKey) unavailable = '此 API 缺少地址或可用密钥，请先在 Codex++ 中完成配置。';
    const models = unique([...configured, ...localModels, ...extraModels]);
    return {
      profileId: profile.id, profileName: profile.name, baseUrl, api, apiKey,
      scope: sourceScope(profile.id, baseUrl, api, selected?.id),
      defaultModel: config.model || configured[0] || '', configured, models,
      effort: config.model_reasoning_effort || '', unavailable,
    };
  }
  function catalog() {
    const settings = JSON.parse(readFileSync(paths.settings, 'utf8'));
    const gateway = existsSync(paths.gateway) ? JSON.parse(readFileSync(paths.gateway, 'utf8')) : { providers: [] };
    const connections = new Map();
    for (const p of settings.relayProfiles || []) {
      const linked = (gateway.providers || []).find(g => g.enabled && g.linkedCodexRelay === p.id);
      const extra = linked ? [...(linked.upstreamNew || []), ...(linked.relay?.modelList || '').split(/[\s,]+/)] : [];
      connections.set('profile:' + p.id, readCatalog(p, extra));
    }
    for (const g of gateway.providers || []) {
      if (!g.enabled || !g.relay || connections.has('profile:' + g.linkedCodexRelay)) continue;
      connections.set('gateway:' + g.relay.id, readCatalog(g.relay, g.upstreamNew || []));
    }
    const active = connections.get('profile:' + settings.activeRelayId);
    if (active) connections.set('current', active);
    const publicSources = [...connections].map(([id, c]) => ({
      id, label: id === 'current' ? 'Codex 当前使用' : c.profileName==='系统默认' ? '当前使用（固定 API）' : c.profileName,
      profileName: id === 'current' ? 'Codex 当前使用' : c.profileName==='系统默认' ? '当前使用（固定 API）' : c.profileName, profileId: c.profileId, scope: c.scope,
      baseUrl: c.baseUrl, api: c.api, models: c.models, configured: c.configured,
      defaultModel: c.defaultModel, effort: c.effort, unavailable: c.unavailable,
    }));
    publicSources.sort((a, b) => a.id === 'current' ? -1 : b.id === 'current' ? 1 : 0);
    return { connections, sources: publicSources };
  }
  function resolve(selection, custom) {
    if (selection === 'custom') {
      if (!custom) throw new Error('请在检测页填写自定义 API 信息。');
      const { baseUrl, apiKey, api } = custom;
      return { profileId: 'custom', profileName: '自定义 API', baseUrl, apiKey, api, models: [], configured: [], defaultModel: '', effort: '', scope: sourceScope('custom', baseUrl, api), unavailable: '' };
    }
    const c = catalog().connections.get(selection);
    if (!c) throw new Error('所选 API 已不存在，请在检测页重新选择。');
    if (c.unavailable) throw new Error(c.unavailable);
    return c;
  }
  async function discover(selection, custom) {
    const c = resolve(selection, custom);
    const request = buildRequest({ ...c, model: c.defaultModel || 'catalog' }, '');
    if ('error' in request) throw new Error(request.error);
    const url = new URL(request.url);
    url.pathname = c.api === 'gemini' ? url.pathname.replace(/\/models\/.*$/, '/models') : url.pathname.replace(/\/(responses|chat\/completions|messages)\/?$/, '/models');
    url.search = '';
    const response = await fetch(url, { headers: request.headers, signal: AbortSignal.timeout(15000), redirect: 'error' });
    if (!response.ok) throw new Error(`模型目录请求失败：HTTP ${response.status}。`);
    const data = await response.json();
    const list = c.api === 'gemini' ? data.models : data.data;
    if (!Array.isArray(list)) throw new Error('模型目录响应缺少模型数组。');
    const models = unique(list.map(m => c.api === 'gemini' ? m.name?.replace(/^models\//, '') : m.id));
    return { scope: c.scope, models, checkedAt: new Date().toISOString() };
  }
  return { catalog: () => ({ sources: catalog().sources }), resolve, discover };
}
