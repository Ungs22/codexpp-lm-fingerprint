import { setTimeout as delay } from 'node:timers/promises';
const valid = s => ['complete', 'truncated'].includes(s.state);
export function modelNames(id, display) {
  const names = [id, display];
  if (id === 'gpt-6-astra' && display === 'gpt-6-astra/6.1-sol') names.push('gpt-6.1-sol');
  return names.filter(Boolean).map(n => n.toLowerCase());
}
export function identity(model, analysis) {
  if (!analysis?.prediction || !['scored', 'partial'].includes(analysis.decision)) return null;
  return modelNames(analysis.prediction, analysis.prediction_name).includes(model.toLowerCase());
}
// SDK results contain the complete ranking for the bank used by this round.
function unsupported(record) {
  const results = record.result?.analysis?.results;
  return record.kind === 'online' && !!results?.length &&
    !results.some(item => modelNames(item.model, item.display_name).includes(record.model.toLowerCase()));
}
export function markCoverage(record) {
  if (!unsupported(record)) return;
  record.quality = { ...record.quality, supported: false, matched: null };
  record.alert = null;
}
export function correction(result, api) {
  return api === 'responses' && (result.samples || []).some(s => /HTTP 400/.test(s.error || '') && /messages/.test(s.error) && /Field required|missing/.test(s.error));
}
export function explanation(result) {
  const errors = (result?.samples || []).map(s => s.error).filter(Boolean);
  if (errors.some(e => /HTTP 400/.test(e) && /messages/.test(e) && /Field required|missing/.test(e))) return '接口要求 Chat Completions 的 messages 格式。';
  const http = errors.join(' ').match(/HTTP (\d{3})/);
  if (http) return `接口返回 HTTP ${http[1]}，${http[1] === '401' || http[1] === '403' ? '请检查 API 权限。' : '详见本轮样本错误。'}`;
  if (errors.some(e => /timeout|timed out/i.test(e))) return '请求超时。';
  if (result?.error?.includes('No valid samples')) return '本轮没有有效样本。';
  return result?.error || '';
}
export function sampleResults(detector, result) {
  return (result.samples || []).map((s, index) => {
    const a = valid(s) && s.text ? detector.analyze([{text:s.text, expected_count:s.expected_count}], {strict:false}) : null;
    return { index, state:s.state, count:s.count, expectedCount:s.expected_count, error:s.error,
      prediction:a?.prediction || '', name:a?.prediction_name || '', score:a?.ranking_score ?? a?.results?.[0]?.score ?? null };
  });
}
export function quality(model, result, attempts, threshold = 80) {
  const a = result?.analysis;
  const predictions = [...new Set(attempts.flatMap(t => t.samples.map(s => s.prediction)).filter(Boolean))];
  const roundPredictions = [...new Set(attempts.map(t => t.result?.analysis?.prediction).filter(Boolean))];
  return { matched:identity(model,a), lowConfidence:a?.probability != null && a.probability * 100 < threshold,
    threshold, inconsistent:predictions.length > 1 || roundPredictions.length > 1, samplePredictions:predictions,
    roundPredictions, confidenceUnavailable:a?.probability == null };
}
function retryable(result) {
  const errors = (result.samples || []).map(s => s.error).filter(Boolean);
  if (errors.some(e => {const n=Number(e.match(/HTTP (\d{3})/)?.[1]);return n>=400 && n<500 && ![408,429].includes(n);})) return false;
  if (errors.length) return true;
  return !!result.error || result.analysis?.used_outputs < 3 || ['partial','unscorable','not_model'].includes(result.analysis?.decision);
}
export async function runDetection(d, record, config, {signal, save, onSample, iso, wait = (ms, signal) => delay(ms, undefined, {signal})}) {
  record.attempts = [];
  let api = config.api, retries = 0, corrected = false;
  while (true) {
    signal.throwIfAborted();
    const attempt = {index:record.attempts.length+1, api, startedAt:iso(), finishedAt:null, samples:[], result:null};
    record.samples = [];
    record.attempts.push(attempt); save(record);
    const roundController = new AbortController();
    const cancel = () => roundController.abort(signal.reason);
    signal.addEventListener('abort',cancel,{once:true});
    const timer = config.timeout>0 ? setTimeout(()=>{attempt.timedOut=true;roundController.abort();},config.timeout*1000) : null;
    let result;
    try { result = await d.detect({...config, api}, {signal:roundController.signal, onSample}); }
    finally { if(timer)clearTimeout(timer);signal.removeEventListener('abort',cancel); }
    if(attempt.timedOut)attempt.error='本轮检测超过 '+config.timeout+' 秒，未完成。';
    attempt.result = result; attempt.finishedAt = iso();
    attempt.samples = sampleResults(d,result);
    record.result = result; record.effectiveApi = api;
    record.quality = quality(record.model,result,record.attempts,record.options.lowConfidenceThreshold);
    markCoverage(record);
    save(record); signal.throwIfAborted();
    if (!corrected && correction(result,api)) {
      corrected = true; api = 'chat_completions';
      record.protocolCorrection = {from:'responses',to:api,reason:'HTTP 400：缺少 messages'};
      attempt.retryReason = '改用 Chat Completions'; save(record); continue;
    }
    if ((!attempt.timedOut && !retryable(result)) || retries >= (record.options.retries ?? 2)) return result;
    attempt.retryReason = attempt.error || explanation(result) || '有效样本不足或回答格式异常'; retries++; save(record);
    await wait(1000,signal);
  }
}
