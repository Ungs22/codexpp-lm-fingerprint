import { identity, explanation, markCoverage } from './results.mjs';
import { mkdirSync, readFileSync, writeFileSync, renameSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
export function createStore(dataDir) {
  const directory = join(dataDir, 'records'); mkdirSync(directory, { recursive: true });
  function write(path, value) { const temp = path + '.tmp'; writeFileSync(temp, JSON.stringify(value, null, 2), 'utf8'); renameSync(temp, path); }
  const prefsFile = join(dataDir, 'preferences.json');
  let preferences = existsSync(prefsFile) ? JSON.parse(readFileSync(prefsFile, 'utf8')) : {
    selection: 'current', selectedModels: {}, discovered: {}, custom: { baseUrl: '', api: 'responses' },
    detection: { strict: false, stream: true, effort: '', timeout: 120 },
    automatic: { enabled: true, intervalHours: 24 },
  };
  preferences = { selectedModels:{}, discovered:{}, custom:{baseUrl:'',api:'responses'}, ...preferences,
    detection:{strict:false,stream:true,effort:'',timeout:120,retries:2,lowConfidenceThreshold:80,...preferences.detection},
    automatic:{enabled:preferences.automatic?.enabled ?? true, intervalMinutes:preferences.automatic?.intervalMinutes ?? (preferences.automatic?.intervalHours ?? 24)*60} };
  const records = new Map();
  for (const file of readdirSync(directory).filter(f => f.endsWith('.json'))) {
    const record = JSON.parse(readFileSync(join(directory, file), 'utf8'));
    if (['queued', 'loading', 'running', 'cancelling'].includes(record.state)) {
      record.state = 'interrupted'; record.finishedAt = new Date().toISOString();
      record.error = '检测在拓展重载或宿主退出时中断，未自动重新发送请求。';
      write(join(directory, file), record);
    }
    // Derive coverage for older records in memory only, from their original bank.
    markCoverage(record);
    records.set(record.id, record);
  }
  return {
    preferences: () => structuredClone(preferences),
    savePreferences(value) { write(prefsFile, value); preferences = structuredClone(value); return this.preferences(); },
    records,
    save(record) { write(join(directory, record.id + '.json'), record); records.set(record.id, record); },
  };
}
export function fingerprintChange(record, previous) {
  if (record.quality?.supported === false || previous?.quality?.supported === false) return null;
  const a = record.result?.analysis, b = previous?.result?.analysis;
  if (!a || !b || a.decision !== 'scored' || b.decision !== 'scored') return null;
  if (record.builtAt !== previous.builtAt || JSON.stringify(a.model_version) !== JSON.stringify(b.model_version)) return null;
  if ((record.effectiveApi || record.source.api) !== (previous.effectiveApi || previous.source.api)) return null;
  if (['strict', 'stream', 'effort', 'timeout'].some(key => record.options[key] !== previous.options[key])) return null;
  if (!a.prediction || a.prediction === b.prediction) return null;
  return { kind: 'fingerprint_changed', previousId: previous.id, previous: b.prediction_name, current: a.prediction_name,
    message: `模型指纹变化：${b.prediction_name} → ${a.prediction_name}。` };
}
export function summarize(record) {
  const a = record.result?.analysis;
  return { id: record.id, batchId: record.batchId, kind: record.kind, trigger: record.trigger, model: record.model,
    source: record.source, state: record.state, createdAt: record.createdAt, startedAt: record.startedAt,
    finishedAt: record.finishedAt, builtAt: record.builtAt, error: record.error ? (record.attempts?.at(-1)?.error || explanation(record.result) || record.error) : null, alert: record.alert,
    quality: record.quality || {matched:identity(record.model,a),lowConfidence:a?.probability != null && a.probability < .8,threshold:80,inconsistent:false}, attempts:record.attempts?.length || 1, effectiveApi:record.effectiveApi || record.source.api,
    prediction: a?.prediction_name || '', family: a?.family_prediction_name || '', decision: a?.decision || '',
    probability: a?.probability ?? null, usedOutputs: a?.used_outputs || 0, options: record.options };
}
