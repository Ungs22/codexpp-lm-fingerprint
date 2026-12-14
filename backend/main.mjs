import { createReference } from './reference.mjs';
import { runDetection } from './results.mjs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { generateChallenges, buildRequest } from '../vendor/lmfpd-sdk.mjs';
import { createConnections, sourceScope } from './connections.mjs';
import { createStore, summarize, fingerprintChange } from './history.mjs';

const activeStates = new Set(['queued', 'loading', 'running', 'cancelling']);
export default function createBackend({ dataDir, emit = () => {}, sessionQuery }, dependencies = {}) {
  const connections = dependencies.connections || createConnections();
  const now = dependencies.now || Date.now;
  const store = createStore(dataDir);
  let prefs = store.preferences();
  let current = null;
  let pumping = false;
  let activity = null;
  let foreground = '';
  let customKey = '';
  let revision = 0;
  const queue = [], runtime = new Map();
  const iso = () => new Date(now()).toISOString();
  const all = () => [...store.records.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  const cache = join(dataDir, 'reference-data.bin');
  const reference = createReference(cache, now, () => {
    revision++;
    emit('reference-changed', reference.info());
  });
  const detector = dependencies.load ? () => dependencies.load({ cache }) : reference.detector;
  function save(record) { store.save(record); revision++; }
  function publicSource(c, selection) {
    return { selection, scope: c.scope, profileId: c.profileId, label: selection === 'current' ? 'Codex 当前使用' : c.profileName, baseUrl: c.baseUrl, api: c.api };
  }
  function selectedConnection(selection = prefs.selection) {
    return connections.resolve(selection, selection === 'custom' ? { ...prefs.custom, apiKey: customKey } : undefined);
  }
  function catalog() {
    const data = connections.catalog();
    for (const c of data.sources) {
      const discovered = prefs.discovered[c.scope];
      if (discovered) c.models = [...new Set([...c.configured, ...discovered.models])];
    }
    data.sources.push({ id: 'custom', label: '自定义 API', profileName: '自定义 API', baseUrl: prefs.custom.baseUrl, api: prefs.custom.api,
      scope: sourceScope('custom', prefs.custom.baseUrl, prefs.custom.api), models: [...new Set([...(prefs.selectedModels.custom || []), ...(prefs.discovered[sourceScope('custom', prefs.custom.baseUrl, prefs.custom.api)]?.models || [])])], configured: [], defaultModel: '', unavailable: '' });
    return data;
  }
  function status() {
    const records = all();
    const latest = {};
    for (const r of records) {
      if (activeStates.has(r.state)) continue;
      const key = r.source.scope + '\n' + r.model;
      if (!latest[key]) latest[key] = summarize(r);
    }
    const focused = current ? { ...summarize(current), samples: current.samples } : null;
    return { revision, reference: reference.info(), preferences: prefs, current: focused,
      queue: queue.map(id => summarize(store.records.get(id))),
      latest: Object.values(latest), history: records.slice(0, 60).map(summarize), historyTotal: records.length,
      automatic: { ...prefs.automatic, activeModel: activity?.model || '', lastActivity: activity?.at || null, busy: activity?.busy || false } };
  }
  function finishedBatch(batchId) {
    const records = [...store.records.values()].filter(r => r.batchId === batchId);
    if (records.some(r => activeStates.has(r.state))) return;
    const completed = records.filter(r => r.state === 'done').length;
    const failed = records.filter(r => r.state === 'failed').length;
    const cancelled = records.filter(r => r.state === 'cancelled').length;
    emit('batch-complete', { batchId, completed, failed, cancelled, total: records.length, models: records.map(r => r.model) });
  }
  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (queue.length) {
        const id = queue.shift();
        const record = store.records.get(id), config = runtime.get(id);
        if (record.state !== 'queued') continue;
        current = record;
        const controller = new AbortController(); config.controller = controller;
        record.state = 'loading'; record.startedAt = iso(); save(record);
        try {
          const d = await detector();
          if (controller.signal.aborted) throw new Error('cancelled');
          record.builtAt = d.builtAt; record.state = 'running'; save(record);
          record.result = record.kind === 'manual'
            ? { analysis: d.analyze(config.outputs, { strict: record.options.strict }), error: null }
            : await runDetection(d, record, config.detect, { signal:controller.signal, save, iso, wait:dependencies.wait,
              onSample(index, sample) { record.samples[index] = {state:sample.state,count:sample.count,expected_count:sample.expected_count,error:sample.error}; revision++; } });
          if (controller.signal.aborted) throw new Error('cancelled');
          record.error = record.attempts?.at(-1)?.error || record.result.error;
          record.state = record.error ? 'failed' : 'done';
          const previous = all().find(r => r.id !== record.id && r.state === 'done' && r.source.scope === record.source.scope && r.model === record.model && r.result?.analysis?.decision === 'scored');
          record.alert = fingerprintChange(record, previous);
        } catch (error) {
          record.state = controller.signal.aborted ? 'cancelled' : 'failed';
          record.error = controller.signal.aborted ? null : error.message;
          if (controller.signal.aborted) record.result = null;
        }
        record.finishedAt = iso();
        save(record); runtime.delete(id); current = null;
        emit('record-complete', summarize(record));
        finishedBatch(record.batchId);
      }
    } finally { pumping = false; }
  }
  function enqueue({ models, selection = prefs.selection, trigger = 'manual', options = prefs.detection }) {
    if (!Array.isArray(models) || !models.length || models.some(m => typeof m !== 'string' || !m.trim())) throw new Error('请至少选择一个模型。');
    const connection = selectedConnection(selection);
    const source = publicSource(connection, selection);
    const selected = [...new Set(models.map(m => m.trim()))];
    const added = [], skipped = [], planned = [];
    for (const model of selected) {
      if ([...store.records.values()].some(r => activeStates.has(r.state) && r.source.scope === source.scope && r.model === model)) { skipped.push(model); continue; }
      const confirmed = all().find(r => r.state === 'done' && r.source.scope === source.scope && r.model === model && r.protocolCorrection);
      const detect = { baseUrl: connection.baseUrl, apiKey: connection.apiKey, api: confirmed?.effectiveApi || connection.api, model, ...options, count: 3, parallel: 3 };
      const valid = buildRequest(detect, 'validate configuration');
      if ('error' in valid) throw new Error(valid.error);
      planned.push({ model, detect });
    }
    const batchId = randomUUID();
    for (const { model, detect } of planned) {
      const record = { id: randomUUID(), batchId, kind: 'online', trigger, model, source, options: { ...options },
        state: 'queued', createdAt: iso(), startedAt: null, finishedAt: null, builtAt: null, samples: [], result: null, error: null, alert: null };
      save(record); runtime.set(record.id, { detect }); queue.push(record.id); added.push(record.id);
    }
    void pump();
    return { added, skipped, batchId, status: status() };
  }
  function automatic() {
    if (!activity?.completed || activity.consumed || activity.sessionId !== foreground) return {queued:false};
    activity.consumed = true;
    if (!prefs.automatic.enabled) return {queued:false};
    let c;
    try { c = selectedConnection(); } catch(e) { return {queued:false,error:e.message}; }
    const last = all().filter(r => r.kind === 'online' && r.source.scope === c.scope && r.model === activity.model && r.finishedAt)
      .sort((a,b)=>b.finishedAt.localeCompare(a.finishedAt))[0];
    if (last && now()-Date.parse(last.finishedAt) < prefs.automatic.intervalMinutes*60000) return {queued:false};
    const result = enqueue({models:[activity.model],trigger:'automatic'});
    return {queued:result.added.length>0,...result};
  }
  function configure(input) {
    const next = structuredClone(prefs);
    if (input.selection !== undefined) {
      if (!catalog().sources.some(s => s.id === input.selection)) throw new Error('请选择列表中的 API。');
      next.selection = input.selection;
    }
    if (input.custom) {
      next.custom = { baseUrl: String(input.custom.baseUrl || '').trim(), api: input.custom.api };
      if (input.custom.apiKey !== undefined) customKey = input.custom.apiKey;
    }
    if (input.selectedModels) next.selectedModels[next.selection] = [...new Set(input.selectedModels)];
    if (input.detection) {
      next.detection = {...next.detection,...input.detection};
      if (!Number.isFinite(next.detection.timeout) || next.detection.timeout <= 0) throw new Error('请求超时必须大于 0 秒。');
      if (!Number.isInteger(next.detection.retries) || next.detection.retries<0 || next.detection.retries>3) throw new Error('重试次数请选择 0–3 次。');
      if (!Number.isFinite(next.detection.lowConfidenceThreshold) || next.detection.lowConfidenceThreshold<0 || next.detection.lowConfidenceThreshold>100) throw new Error('置信度阈值请输入 0–100。');
    }
    if (input.automatic) {
      const minutes = Number(input.automatic.intervalMinutes ?? input.automatic.intervalHours*60);
      if (!Number.isFinite(minutes) || minutes<0) throw new Error('自动检测间隔请输入大于或等于 0 的时间。');
      next.automatic = {enabled:!!input.automatic.enabled,intervalMinutes:minutes};
    }
    prefs = store.savePreferences(next); revision++;
    return { ...catalog(), status: status() };
  }
  return {
    async bootstrap() {
      await reference.ready;
      return { ...catalog(), status: status() };
    },
    checkReference() {
      reference.check();
      return status();
    },
    status,
    configure,
    enqueue,
    async refreshModels() {
      const result = await connections.discover(prefs.selection, prefs.selection === 'custom' ? { ...prefs.custom, apiKey: customKey } : undefined);
      prefs.discovered[result.scope] = result; prefs = store.savePreferences(prefs); revision++;
      return { ...catalog(), status: status() };
    },
    record({ id }) { const r = store.records.get(id); if (!r) throw new Error('检测记录不存在。'); return structuredClone(r); },
    history({ offset = 0, limit = 60, scope = '', model = '' } = {}) { const list = all().filter(r => (!scope || r.source.scope === scope) && (!model || r.model === model)); return { total: list.length, items: list.slice(offset, offset + limit).map(summarize) }; },
    challenges: () => generateChallenges(3),
    analyze({ outputs, strict = false, model = '手动回答' }) {
      const record = { id: randomUUID(), batchId: randomUUID(), kind: 'manual', trigger: 'manual', model,
        source: { selection: 'manual', scope: 'manual', profileId: 'manual', label: '手动评分', baseUrl: '', api: '' },
        options: { strict }, state: 'queued', createdAt: iso(), startedAt: null, finishedAt: null, builtAt: null, samples: [], result: null, error: null, alert: null };
      save(record); runtime.set(record.id, { outputs }); queue.push(record.id); void pump(); return { added: [record.id], status: status() };
    },
    cancel() {
      const batches = new Set();
      for (const id of queue.splice(0)) {
        const r = store.records.get(id); r.state = 'cancelled'; r.finishedAt = iso(); save(r); runtime.delete(id); batches.add(r.batchId);
      }
      if (current) { current.state = 'cancelling'; runtime.get(current.id).controller.abort(); save(current); }
      for (const id of batches) finishedBatch(id);
      return status();
    },
    focus({ sessionId }) { foreground = sessionId || ''; return true; },
    async activity({ sessionId, model, busy, aborted = false }) {
      if (sessionId !== foreground) return { queued: false };
      if (!model && sessionQuery) {
        const sessions = await sessionQuery.filterSessions({ id: sessionId, limit: 1 });
        model = sessions[0]?.model;
      }
      if (!model) return { queued: false, error: '当前会话未返回模型名称。' };
      const completed = !busy && !aborted && activity?.busy && activity.sessionId === sessionId;
      activity = { sessionId, model:completed ? activity.model : model, busy:!!busy, completed, consumed:false, at:now() };
      return automatic();
    },
    automatic,
  };
}
