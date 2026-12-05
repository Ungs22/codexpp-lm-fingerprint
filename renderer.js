codexPlus.extension((ctx) => {
  const stateNames = { queued: '排队中', loading: '加载参考数据', running: '检测中', cancelling: '取消中', cancelled: '已取消', done: '已完成', failed: '失败', interrupted: '已中断' };
  const sampleNames = { queued: '排队', waiting: '等待', streaming: '接收中', complete: '完成', truncated: '完成', failed: '失败', cancelled: '取消' };
  const views = new Set(), slots = new Set(), decorations = new Set(), turns = new Map(), menuSurfaces = new Set(), recentDecorations = new Set();
  let historyIntent = null, popup = null, popupAnchor = null, popupModel = '', hoverTimer = null, hoverOpenTimer = null, hoverPendingAnchor = null, hoverBlockedUntil = 0, popupRequest = 0;
  let sources = [], status = null, context = null, disposed = false, polling = false, lastPoll = 0, mutation = Promise.resolve();
  const el = (tag, value, cls) => { const n = document.createElement(tag); if (value !== undefined) n.textContent = value; if (cls) n.className = cls; return n; };
  const setText = (n, value) => { if (n.textContent !== value) n.textContent = value; };
  const date = value => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '未检测';
  const source = () => sources.find(s => s.id === status?.preferences.selection);
  const latest = model => status?.latest.find(r => r.model === model && r.source.scope === source()?.scope);
  const pending = model => [status?.current, ...(status?.queue || [])].find(r => r?.model === model && r.source.scope === source()?.scope);
  const resultLabel = r => !r ? '未检测' : r.state !== 'done' ? stateNames[r.state] : r.prediction || ({ unscorable: '无法评分', not_model: '回答格式不符', partial: '部分评分' }[r.decision] || '无结果');
  const button = (label, fn, cls) => { const b = el('button', label, cls); b.type = 'button'; b.onclick = event => { event.preventDefault(); event.stopPropagation(); Promise.resolve().then(fn).catch(fail); }; return b; };
  function fail(error) { if (disposed) return; const message = error.message || String(error); for (const v of views) setText(v.root.querySelector('[data-error]'), message); ctx.toast(message, { type: 'error' }); }
  function accept(data) { if (disposed) return; if (data.sources) sources = data.sources; status = data.status || data; for (const v of views) update(v); updateSlots(); decorate(); }
  async function bootstrap() { accept(await ctx.backend.call('bootstrap')); }
  function configure(input) {
    const next = mutation.then(() => ctx.backend.call('configure', input)).then(accept);
    mutation = next.catch(() => {}); return next;
  }
  async function enqueue(models) { await mutation; const data = await ctx.backend.call('enqueue', { models }); accept(data); if (!data.added.length) ctx.toast('所选模型已在检测队列中。', { type: 'info' }); }
  function modelIds() { return [...new Set([...(source()?.models || []), ...(status?.preferences.selectedModels[status.preferences.selection] || []), ...(context?.model ? [context.model] : [])])]; }
  function mark(n) { n.setAttribute('data-codex-plus-ext', ctx.id); return n; }
  const style = mark(el('style'));
  style.textContent = `
  .lm-fingerprint{padding:24px;max-width:1100px;margin:auto;color:inherit;font:13px/1.6 system-ui;box-sizing:border-box}.lm-fingerprint *{box-sizing:border-box}.lm-fingerprint h1{font-size:24px;margin:0}.lm-fingerprint h2{font-size:16px;margin:0 0 12px}.lm-fingerprint p{margin:6px 0 12px}.lm-muted{opacity:.65}.lm-error{color:#d44;white-space:pre-wrap}.lm-card{border:1px solid #8884;border-radius:12px;padding:16px;margin:16px 0}.lm-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.lm-spread{justify-content:space-between}.lm-fingerprint input:not([type=checkbox]),.lm-fingerprint select,.lm-fingerprint textarea{border:1px solid #8885;border-radius:7px;background:transparent;color:inherit;padding:8px;min-width:0}.lm-fingerprint select option{color:CanvasText;background:Canvas}.lm-fingerprint input[type=checkbox]{appearance:auto;width:16px;height:16px;accent-color:#3879d0;flex-shrink:0}.lm-fingerprint button,.lm-compact button,.lm-menu button{border:1px solid #8885;background:transparent;color:inherit;border-radius:7px;padding:5px 10px;cursor:pointer}.lm-fingerprint button:disabled,.lm-compact button:disabled,.lm-menu button:disabled{opacity:.45;cursor:default}.lm-fingerprint .lm-primary{background:#2f6bc6;color:white;border-color:transparent}.lm-models{max-height:320px;overflow:auto;margin:12px 0}.lm-model{display:flex;gap:10px;align-items:center;padding:10px 4px;border-bottom:1px solid #8882}.lm-model-name{flex:1;min-width:0;overflow-wrap:anywhere}.lm-model small{display:block;opacity:.65}.lm-fingerprint table{width:100%;border-collapse:collapse;font-size:12px}.lm-fingerprint th,.lm-fingerprint td{padding:9px 6px;text-align:left;border-bottom:1px solid #8883;overflow-wrap:anywhere}.lm-scroll{overflow:auto}.lm-fingerprint summary{cursor:pointer}.lm-fingerprint textarea{width:100%;min-height:90px;font:12px/1.5 monospace}.lm-fingerprint pre{max-height:180px;overflow:auto;white-space:pre-wrap;word-break:break-word}.lm-fingerprint details{margin:12px 0}.lm-badge{border:1px solid #8884;border-radius:5px;padding:2px 7px}.lm-alert{padding:10px;border-left:3px solid #df9826;background:#df982614}.lm-compact{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font:11px/1.5 system-ui;padding:5px 2px;opacity:.85}.lm-compact .lm-info{max-width:650px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lm-menu{display:inline-flex;gap:6px;align-items:center;margin-left:8px;font-size:10px}.lm-menu button{font-size:10px;padding:2px 5px}.lm-menu-time{opacity:.65;white-space:nowrap}
  `;
  document.head.append(style);
  function render({ container }) {
    const root = mark(el('div', undefined, 'lm-fingerprint'));
    root.innerHTML = `<div class="lm-row lm-spread"><h1>模型指纹检测</h1><span class="lm-badge">2.1.1</span></div><p class="lm-muted">检测模型指纹，查看每次变化</p><div data-error class="lm-error" role="alert"></div>
    <section class="lm-card"><h2>检测 API</h2><div class="lm-row"><select data-source aria-label="检测 API" style="flex:1"></select><button type="button" data-refresh>刷新模型</button></div><p data-source-info class="lm-muted"></p><div data-custom hidden><div class="lm-row"><input data-url placeholder="API 地址" aria-label="API 地址" style="flex:1"><select data-protocol aria-label="协议"><option value="responses">Responses</option><option value="chat_completions">Chat Completions</option><option value="messages">Messages</option><option value="gemini">Gemini</option></select></div><div class="lm-row" style="margin-top:8px"><input data-key type="password" placeholder="API Key（仅本次运行使用）" aria-label="API Key" autocomplete="off" style="flex:1"><button data-save-custom type="button">保存连接</button></div></div></section>
    <section class="lm-card"><div class="lm-row lm-spread"><h2>选择模型</h2><span data-count class="lm-muted"></span></div><div class="lm-row"><input data-search placeholder="搜索模型" aria-label="搜索模型" style="flex:1"><button type="button" data-all>全选筛选结果</button><button type="button" data-none>清空</button></div><div data-models class="lm-models"></div><div class="lm-row"><input data-add-name placeholder="输入目录外的模型 ID" aria-label="添加模型" style="flex:1"><button data-add type="button">添加</button></div><div class="lm-row" style="margin-top:12px"><button data-run type="button" class="lm-primary">检测所选模型</button><button data-cancel type="button">停止队列</button></div><details><summary>检测参数</summary><div class="lm-row"><label><input data-strict type="checkbox"> 严格模式</label><label><input data-stream type="checkbox"> 流式响应</label><label>推理强度 <select data-effort><option value="">API 默认</option><option>low</option><option>medium</option><option>high</option><option>xhigh</option></select></label><label>超时（秒） <input data-timeout type="number" min="1" value="120" style="width:85px"></label><label>失败重试 <select data-retries><option value="0">不重试</option><option value="1">1 次</option><option value="2">2 次</option><option value="3">3 次</option></select></label><label>低置信度阈值（%） <input data-threshold type="number" min="0" max="100" style="width:85px"></label><button data-save-detection type="button">保存参数</button></div></details></section>
    <section class="lm-card"><h2>自动检测</h2><div class="lm-row"><label><input data-auto type="checkbox"> 一轮对话结束后，按间隔检测</label><input data-interval type="number" min="0" step="any" aria-label="自动检测间隔" style="width:100px"><select data-unit aria-label="间隔单位"><option value="1">分钟</option><option value="60">小时</option></select></div><p data-auto-info class="lm-muted"></p></section>
    <section class="lm-card"><h2>检测队列</h2><div data-progress></div></section>
    <section class="lm-card"><div class="lm-row lm-spread"><h2>检测记录</h2><span data-history-count class="lm-muted"></span></div><div data-history class="lm-scroll"></div><button data-more type="button" hidden>加载更早记录</button></section><section data-detail class="lm-card" hidden></section>
    <details class="lm-card"><summary>手动回答评分</summary><p class="lm-muted">生成 3 条挑战，填入对应回答后评分。</p><button data-challenges type="button">生成挑战</button><div data-manual></div><button data-analyze type="button" class="lm-primary" hidden>评分并保存</button></details>`;
    container.replaceChildren(root);
    const v = { root, selected: new Set(), sourceKey: '', modelsKey: '', historyKey: '', historyLimit: 60, challenges: [], tab: 'detect', historyModel: historyIntent || '', historyAll: false }; views.add(v);
    const q = s => root.querySelector(s);
    organize(v);
    const on = (s, fn) => q(s).onclick = () => Promise.resolve().then(fn).catch(fail);
    q('[data-source]').onchange = () => configure({ selection: q('[data-source]').value }).catch(fail);
    on('[data-refresh]', async () => { const b = q('[data-refresh]'); b.disabled = true; try { await mutation; accept(await ctx.backend.call('refreshModels')); } finally { b.disabled = false; } });
    on('[data-save-custom]', async () => { await configure({ custom: { baseUrl: q('[data-url]').value.trim(), api: q('[data-protocol]').value, apiKey: q('[data-key]').value.trim() } }); q('[data-key]').value = ''; ctx.toast('连接已保存。', { type: 'success' }); });
    q('[data-search]').oninput = () => drawModels(v);
    const saveSelection = () => configure({ selectedModels: [...v.selected] });
    on('[data-all]', () => { filtered(v).forEach(m => v.selected.add(m)); drawModels(v); return saveSelection(); });
    on('[data-none]', () => { v.selected.clear(); drawModels(v); return saveSelection(); });
    on('[data-add]', () => { const m = q('[data-add-name]').value.trim(); if (!m) return; v.selected.add(m); q('[data-add-name]').value = ''; return saveSelection(); });
    on('[data-run]', () => enqueue([...v.selected]));
    on('[data-cancel]', async () => accept(await ctx.backend.call('cancel')));
    on('[data-save-detection]', () => configure({ detection: { strict: q('[data-strict]').checked, stream: q('[data-stream]').checked, effort: q('[data-effort]').value, timeout: Number(q('[data-timeout]').value), retries: Number(q('[data-retries]').value), lowConfidenceThreshold:Number(q('[data-threshold]').value) } }));
    const auto = () => configure({ automatic: { enabled: q('[data-auto]').checked, intervalMinutes: Number(q('[data-interval]').value)*Number(q('[data-unit]').value) } }).catch(fail);
    q('[data-auto]').onchange = auto; q('[data-interval]').onchange = auto; q('[data-unit]').onchange = auto;
    on('[data-more]', async () => { v.historyLimit += 60; v.historyKey = ''; await drawHistory(v); });
    on('[data-challenges]', async () => {
      v.challenges = await ctx.backend.call('challenges'); const box = q('[data-manual]'); box.replaceChildren();
      v.challenges.forEach((c, i) => { const d = el('details'); d.append(el('summary', `挑战 ${i + 1} · ${c.expected_count} 个整数`), el('pre', c.prompt), button('复制挑战', () => navigator.clipboard.writeText(c.prompt))); const area = el('textarea'); area.dataset.reply = i; area.placeholder = `粘贴回答 ${i + 1}`; box.append(d, area); });
      q('[data-analyze]').hidden = false;
    });
    on('[data-analyze]', async () => { const outputs = v.challenges.map((c, i) => ({ expected_count: c.expected_count, text: q(`[data-reply="${i}"]`).value })); if (outputs.some(o => !o.text.trim())) throw new Error('请填入 3 条回答。'); accept(await ctx.backend.call('analyze', { outputs, strict: q('[data-strict]').checked })); });
    if (status) update(v); else bootstrap().catch(fail);
    switchTab(v, historyIntent !== null ? 'history' : 'detect'); historyIntent = null;
    return () => { views.delete(v); };
  }
  function filtered(v) { const query = v.root.querySelector('[data-search]').value.toLowerCase(); const common = new Set([context?.model,...(source()?.configured || []),...v.selected,...(status?.latest || []).filter(r=>r.source.scope===source()?.scope).map(r=>r.model)]); return modelIds().filter(m => m.toLowerCase().includes(query) && (query || v.root.querySelector('[data-model-range]').value==='all' || common.has(m))); }
  function drawModels(v) {
    const box = v.root.querySelector('[data-models]'); box.replaceChildren();
    for (const model of filtered(v)) {
      const row = el('label', undefined, 'lm-model'), check = el('input'); check.type = 'checkbox'; check.checked = v.selected.has(model); check.setAttribute('aria-label', model);
      check.onchange = () => { if (check.checked) v.selected.add(model); else v.selected.delete(model); updateCount(v); configure({ selectedModels: [...v.selected] }).catch(fail); };
      const name = el('span', model, 'lm-model-name'), r = latest(model), active = pending(model);
      const summary = visual(r); const badge = el('small', active ? stateNames[active.state] : summary.text+(r?.probability==null?'':' · '+(r.probability*100).toFixed(1)+'%'), 'lm-tone-' + summary.tone); name.append(badge); if (r) name.append(el('small', date(r.finishedAt))); row.append(check, name);
      const run = button(active ? stateNames[active.state] : r ? '重测' : '检测', () => enqueue([model])); run.disabled = !!active; row.append(run, button('记录', () => { v.historyModel=model; v.root.querySelector('[data-history-model]').value=model; switchTab(v,'history'); drawHistory(v).catch(fail); })); box.append(row);
    }
    if (!box.children.length) box.append(el('p', '没有匹配的模型，可手动添加模型 ID。', 'lm-muted'));
    updateCount(v);
  }
  function updateCount(v) { setText(v.root.querySelector('[data-count]'), `已选 ${v.selected.size} 个`); v.root.querySelector('[data-run]').disabled = !v.selected.size; }
  function update(v) {
    if (!status || !v.root.isConnected) return;
    const q = s => v.root.querySelector(s), prefs = status.preferences, s = source();
    const sourceKey = JSON.stringify([sources, prefs.selection, prefs.custom, prefs.detection, prefs.automatic, prefs.selectedModels[prefs.selection]]);
    if (v.sourceKey !== sourceKey) {
      v.sourceKey = sourceKey; q('[data-source]').replaceChildren(...sources.map(s => { const o = el('option', s.label); o.value = s.id; return o; })); q('[data-source]').value = prefs.selection;
      q('[data-custom]').hidden = prefs.selection !== 'custom'; q('[data-url]').value = prefs.custom.baseUrl; q('[data-protocol]').value = prefs.custom.api;
      q('[data-strict]').checked = prefs.detection.strict; q('[data-stream]').checked = prefs.detection.stream; q('[data-effort]').value = prefs.detection.effort; q('[data-timeout]').value = prefs.detection.timeout; q('[data-retries]').value=prefs.detection.retries ?? 2; q('[data-threshold]').value=prefs.detection.lowConfidenceThreshold ?? 80;
      q('[data-auto]').checked = prefs.automatic.enabled; const mins=prefs.automatic.intervalMinutes ?? prefs.automatic.intervalHours*60; const unit=mins>0 && mins%60===0 ? 60 : 1; q('[data-unit]').value=unit; q('[data-interval]').value=mins/unit;
      v.selected = new Set(prefs.selectedModels[prefs.selection] || []); v.modelsKey = '';
    }
    setText(q('[data-source-info]'), s ? `${s.api} · ${s.baseUrl}${s.unavailable ? ' · ' + s.unavailable : ''}` : '请选择 API');
    setText(q('[data-auto-info]'), `${prefs.automatic.enabled ? '已启用' : '已关闭'} · ${status.automatic.activeModel || '等待会话使用模型'} · 只在对话完成时检查间隔；0 表示每轮完成后检测。`);
    const historyModels=[...new Set([...modelIds(),...status.latest.map(r=>r.model),...status.history.map(r=>r.model),v.historyModel].filter(Boolean))];
    const select=q('[data-history-model]'); if (select.dataset.models!==JSON.stringify(historyModels)) { select.dataset.models=JSON.stringify(historyModels); select.replaceChildren(...['',...historyModels].map(m=>{const o=el('option',m || '全部模型');o.value=m;return o;})); select.value=v.historyModel; }
    const modelsKey = JSON.stringify([modelIds(), status.latest, status.current?.id, status.current?.state, status.queue]);
    if (modelsKey !== v.modelsKey) { v.modelsKey = modelsKey; drawModels(v); }
    q('[data-cancel]').disabled = !status.current && !status.queue.length;
    const progress = q('[data-progress]'); progress.replaceChildren();
    if (status.current) { const r = status.current; progress.append(el('p', `${r.model} · ${stateNames[r.state]}${r.attempts ? ' · 第 '+r.attempts+' 轮' : ''} · ${sourceLabel(r.source)}`)); (r.samples || []).forEach((s, i) => { if (s) progress.append(el('div', `样本 ${i + 1}：${sampleNames[s.state] || s.state} · ${s.count ?? 0}/${s.expected_count ?? '—'}`)); }); }
    else progress.append(el('p', '当前没有检测任务', 'lm-muted'));
    q('[data-queue-section]').hidden = !status.current && !status.queue.length;
    if (status.queue.length) progress.append(el('p', '等待：' + status.queue.map(r => r.model).join(' → ')));
    const historyKey = JSON.stringify([status.history.map(r => [r.id, r.state]), source()?.scope]);
    if (historyKey !== v.historyKey) { v.historyKey = historyKey; drawHistory(v).catch(fail); }
  }
  async function drawHistory(v) {
    const scope = source()?.scope || ''; const filterKey=JSON.stringify([v.historyModel,v.historyAll,v.historyLimit]); const data = await ctx.backend.call('history', { limit: v.historyLimit, model:v.historyModel, scope:v.historyAll ? '' : scope });
    if (!views.has(v) || scope !== (source()?.scope || '') || filterKey !== JSON.stringify([v.historyModel,v.historyAll,v.historyLimit])) return;
    setText(v.root.querySelector('[data-history-count]'), `${data.total} 条`);
    const box = v.root.querySelector('[data-history]'); box.replaceChildren();
    const table = el('table'), head = el('tr'); ['模型 / 时间', '结果', '来源', '记录'].forEach(t => head.append(el('th', t))); table.append(head);
    for (const r of data.items) { const tr = el('tr'), model = el('td', r.model); model.append(el('div', date(r.createdAt), 'lm-muted')); const view=visual(r); const result = el('td'); result.append(el('span',view.text,'lm-result lm-tone-'+view.tone),el('div',confidence(r),'lm-muted')); if (r.alert) result.append(el('div', r.alert.message, 'lm-alert')); const action = el('td'); action.append(button('详情', () => detail(v, r.id))); tr.append(model, result, el('td', `${sourceLabel(r.source)} · ${r.trigger === 'automatic' ? '自动' : '手动'}`), action); table.append(tr); }
    box.append(data.total ? table : el('p', '还没有检测记录。', 'lm-muted'));
    v.root.querySelector('[data-more]').hidden = data.items.length >= data.total;
  }
  async function detail(v, id) {
    const r = await ctx.backend.call('record', { id }); if (!views.has(v)) return;
    switchTab(v,'history'); v.root.querySelector('[data-history-section]').hidden=true; const box = v.root.querySelector('[data-detail]'); box.hidden = false; box.replaceChildren(el('h2', `${r.model} · 检测详情`), el('p', `${date(r.createdAt)} · ${sourceLabel(r.source)} · ${stateNames[r.state]}`));
    box.prepend(button('← 返回记录',()=>{box.hidden=true;v.root.querySelector('[data-history-section]').hidden=false;}));
    if (r.alert) box.append(el('p', r.alert.message, 'lm-alert'), button('查看上次结果', () => detail(v, r.alert.previousId)));
    if (r.error) box.append(el('p', r.result?.samples?.some(s=>/messages/.test(s.error || '') && /HTTP 400/.test(s.error || '')) ? '接口要求 messages 格式；重新检测会自动修正协议。' : (status.history.find(x=>x.id===r.id)?.error || r.error), 'lm-error'));
    const a = r.result?.analysis;
    if (a) { box.append(el('h2', a.prediction_name || '无可用排名'), el('p', `家族：${a.family_prediction_name || '—'} · 有效回答：${a.used_outputs} · 置信度：${a.probability == null ? '—' : (a.probability * 100).toFixed(1) + '%'}`)); const table = el('table'), head = el('tr'); ['候选模型', '排名分数', '库内置信度'].forEach(t => head.append(el('th', t))); table.append(head); for (const item of (a.results || []).slice(0, 10)) { const row = el('tr'); [item.display_name, Number(item.score).toFixed(4), item.probability == null ? '—' : (item.probability * 100).toFixed(1) + '%'].forEach(t => row.append(el('td', t))); table.append(row); } box.append(table); }
    if (r.quality?.lowConfidence) box.append(el('p','低置信度 · 低于 '+r.quality.threshold+'%','lm-tone-warn'));
    if (r.quality?.inconsistent) box.append(el('p','样本指纹不一致','lm-tone-warn'));
    if (r.attempts?.length) {
      box.append(el('h2','每轮样本'),el('p','置信度按 3 条样本计算。','lm-muted'));
      for (const attempt of r.attempts) {
        const section=el('div',undefined,'lm-attempt');section.append(el('strong','第 '+attempt.index+' 轮 · '+attempt.api+(attempt.timedOut?' · 超时':'')),el('p',date(attempt.finishedAt),'lm-muted'));
        for (const sample of attempt.samples) section.append(el('p','样本 '+(sample.index+1)+' · '+(sample.name || sampleNames[sample.state] || sample.state)+(sample.score==null?'':' · 排名分数 '+Number(sample.score).toFixed(4))));
        if (attempt.error) section.append(el('p',attempt.error,'lm-error'));
        if (attempt.retryReason) section.append(el('p',attempt.retryReason,'lm-tone-warn'));
        box.append(section);
      }
    }
    box.append(el('p', `参考数据：${r.builtAt || '—'}`, 'lm-muted'), button('导出 JSON', () => { const url = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' })); const link = el('a'); link.href = url; link.download = `lm-fingerprint-${r.id}.json`; link.click(); ctx.setTimeout(() => URL.revokeObjectURL(url), 1000); }));
    const raw = el('details'); raw.append(el('summary', '原始检测数据'), el('pre', JSON.stringify(r, null, 2))); box.append(raw); box.scrollIntoView({ block: 'nearest' });
  }
  style.textContent += ".lm-fingerprint{max-width:960px;padding:26px 24px;font-size:13px;line-height:1.55}.lm-fingerprint [hidden]{display:none!important}.lm-fingerprint h1{font-size:23px;letter-spacing:-.5px;font-weight:650}.lm-fingerprint h2{font-size:14px;font-weight:600}.lm-fingerprint>.lm-muted{margin:5px 0 20px}.lm-fingerprint .lm-card{margin:14px 0;padding:18px;border-color:#8883;border-radius:14px;background:color-mix(in srgb,Canvas 97%,currentColor 3%)}.lm-fingerprint .lm-api-card{padding:14px 16px}.lm-api-card h2{font-size:11px;opacity:.65;margin-bottom:8px}.lm-api-card [data-source-info]{font-size:11px;margin:7px 0 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lm-tabs{display:flex;gap:4px;border-bottom:1px solid #8883;margin:22px 0 16px;padding:0 0 8px}.lm-fingerprint .lm-tabs button{border:0;padding:7px 20px;border-radius:8px;color:inherit;opacity:.65}.lm-fingerprint .lm-tabs button[aria-selected=true]{background:#8882;opacity:1;font-weight:650}.lm-fingerprint button:hover,.lm-hover button:hover{background:#8882}.lm-fingerprint .lm-primary:hover{background:#2459ae}.lm-fingerprint .lm-model{padding:12px 4px;gap:12px}.lm-fingerprint .lm-model-name{font-weight:550}.lm-fingerprint .lm-model small{font-weight:400;font-size:11px;opacity:1;margin-top:3px}.lm-fingerprint .lm-model small:last-child:not([class]){opacity:.5}.lm-fingerprint .lm-model button{font-size:11px;padding:4px 9px}.lm-models{max-height:390px}.lm-history-filters{margin:14px 0}.lm-history-filters select:first-child{flex:1}.lm-fingerprint th{font-size:11px;font-weight:500;opacity:.65}.lm-fingerprint td{padding:14px 6px;vertical-align:top}.lm-result{font-size:12px}.lm-fingerprint [data-pane=settings] label{display:flex;align-items:center;gap:8px}.lm-fingerprint [data-pane=settings] .lm-row{gap:16px}.lm-fingerprint [data-pane=settings] summary{font-weight:600;margin-bottom:12px}.lm-attempt{border-left:2px solid #8884;padding:6px 12px;margin:12px 0}.lm-tone-good{color:#258457!important}.lm-tone-bad{color:#c65246!important}.lm-tone-warn{color:#b17a1c!important}.lm-tone-neutral{color:inherit;opacity:.7}.lm-compact{display:flex;align-items:center;gap:5px;padding:5px 2px;font:11px/1.5 system-ui;min-width:0;flex-wrap:wrap}.lm-compact button{border:0!important;border-radius:6px!important;padding:3px 7px!important;font:inherit;cursor:pointer}.lm-compact .lm-status{display:inline-flex;align-items:center;gap:6px;background:#8881;max-width:100%;text-align:left;white-space:normal;overflow-wrap:anywhere}.lm-status:before{content:'';width:5px;height:5px;background:currentColor;border-radius:50%;flex-shrink:0}.lm-compact .lm-tone-good{background:#25845712}.lm-compact .lm-tone-bad{background:#c6524612}.lm-compact .lm-tone-warn{background:#b17a1c12}.lm-compact .lm-api{opacity:.45;background:transparent;font-size:10px}.lm-compact .lm-run{opacity:.7;background:transparent}.lm-compact button:hover{background:#8882}.lm-hover{position:fixed;z-index:2147483647;background:Canvas;color:CanvasText;border:1px solid #8884;border-radius:13px;padding:17px;box-shadow:0 12px 42px #0003;font:12px/1.65 system-ui;max-height:calc(100vh - 24px);overflow:auto;box-sizing:border-box}.lm-hover strong{font-size:14px}.lm-hover p{margin:5px 0}.lm-hover h3{font-size:11px;opacity:.5;margin:14px 0 6px;font-weight:500}.lm-hover .lm-row{margin-top:12px}.lm-hover button{background:transparent;color:inherit;border:1px solid #8883;border-radius:6px;padding:5px 9px;cursor:pointer;font:inherit}.lm-hover .lm-hover-item{display:block;width:100%;text-align:left;border:0;border-top:1px solid #8882;border-radius:0;padding:8px 0;font-size:11px}.lm-menu-time{cursor:pointer}.lm-menu{font-size:10px;gap:7px}.lm-hover button:focus-visible,.lm-compact button:focus-visible{outline:2px solid #4389e0;outline-offset:2px}@media(prefers-color-scheme:dark){.lm-tone-good{color:#69bd90!important}.lm-tone-bad{color:#ed9184!important}.lm-tone-warn{color:#e6b65c!important}}@media(max-width:600px){.lm-fingerprint{padding:18px 14px}.lm-fingerprint .lm-card{padding:14px}.lm-fingerprint .lm-tabs button{padding:6px 16px}}\r\n";
  style.textContent += "\n.lm-menu{display:flex!important;align-items:center;gap:7px;margin:3px 0 0!important;line-height:16px;min-width:0;max-width:100%;font-size:10px}.lm-menu-time{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:1!important}.lm-menu-confidence{flex:none;font-size:10px;font-variant-numeric:tabular-nums;opacity:.85}.lm-menu button{flex:none;border:0!important;background:#8881!important;padding:1px 6px!important;line-height:16px;border-radius:4px!important;font-size:10px}.lm-menu-surface:has([data-model-picker-view=\"advanced\"]){width:min(340px,calc(100vw - 24px))!important;max-height:calc(100dvh - 24px)!important;overflow:hidden!important}.lm-menu-surface [data-model-picker-view=\"advanced\"]{height:var(--lm-menu-height)!important;max-height:calc(100dvh - 32px)!important}.lm-menu-surface [data-model-picker-view=\"advanced\"]>[data-active=\"true\"]{height:100%!important}.lm-menu-surface [data-model-picker-view=\"advanced\"]>[data-active=\"true\"]>div{height:100%!important;min-height:0!important}.lm-menu-surface [data-codex-plus-model-groups]{max-height:calc(var(--lm-menu-height) - 12px)!important;height:auto!important;overflow-y:auto!important;overscroll-behavior:contain}.lm-menu-surface [role=\"menuitemradio\"]:has(.lm-menu){min-height:44px;padding-top:6px!important;padding-bottom:6px!important;flex-shrink:0}.lm-menu-surface [role=\"menuitemradio\"]:has(.lm-menu) [data-menu-row-content]>.flex-1{overflow:visible!important}.lm-hover{pointer-events:auto}\n";
  style.textContent += ".codex-plus-model-recent-name:has(.lm-recent-state){display:flex;flex-direction:column;gap:2px;min-width:0;white-space:normal}.lm-recent-state{display:block;font:10px/16px system-ui;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:400}.codex-plus-model-recent-row:has(.lm-recent-state){min-height:44px;padding-top:6px!important;padding-bottom:6px!important}";
  style.textContent += ".lm-menu-wrapper:has(.lm-menu-surface [data-model-picker-view=\"advanced\"]){transform:translate(var(--lm-menu-x),var(--lm-menu-y))!important}";
  const panel = ctx.registerSidePanel({ title: '模型指纹检测', icon: '◉', width: 640, render });
  ctx.registerPage({ title: '模型指纹检测', render }, { navLabel: '模型指纹检测', icon: '◉' });
  ctx.registerComposerAction({ label: '模型指纹检测', icon: '◉', onActivate: () => panel.toggle() });
  ctx.registerSlot({ slot: 'composer.below', render({ container }) {
    const row=mark(el('div',undefined,'lm-compact')),info=button('未检测',()=>openHistory(context?.model),'lm-status'), api=button('Codex 当前使用',()=>panel.open(),'lm-api');
    const run=button('检测',()=>enqueue([context.model]),'lm-run');run.setAttribute('aria-label','检测当前模型');
    row.append(info,api,run);container.append(row);bindHover(info,()=>context?.model);
    const slot={row,info,api,run};slots.add(slot);updateSlots();return ()=>{slots.delete(slot);closeHover();};
  } });
  function updateSlots() { for (const s of slots) {
    const m=context?.model, r=m ? latest(m):null, active=m ? pending(m):null, v=visual(r);
    setText(s.info, active ? stateNames[active.state] : m ? v.text : '选择模型后可检测');
    s.info.className='lm-status lm-tone-'+(active?'neutral':v.tone);
    setText(s.api,source()?.profileName || 'Codex 当前使用');s.run.disabled=!status || !m || !!active;
    s.info.setAttribute('aria-label',(m || '')+' · '+s.info.textContent+'，查看检测记录');
  } }
  function sourceLabel(s) { return s.selection==='current' || s.label==='系统默认' ? 'Codex 当前使用' : s.label; }
  function confidence(r) { return r?.probability == null ? '置信度 —' : '置信度 '+(r.probability*100).toFixed(1)+'%'; }
  function visual(r) {
    if (!r) return {text:'未检测',tone:'neutral'};
    if (r.state!=='done') return {text:stateNames[r.state] || r.state,tone:r.state==='failed'?'bad':'neutral'};
    const q=r.quality || {}, flags=[];
    if(q.lowConfidence)flags.push('低置信度'); if(q.inconsistent)flags.push('样本不一致');
    const matched=q.matched;
    const text=matched===true ? '指纹匹配' : matched===false ? '指纹不匹配 · 检出 '+r.prediction : resultLabel(r);
    return {text:[text,...flags].join(' · '),tone:flags.length?'warn':matched===true?'good':matched===false?'bad':'neutral'};
  }
  function nextTime(r) {
    const a=status?.preferences.automatic;
    if (!a?.enabled) return '自动检测已关闭';
    const minutes=a.intervalMinutes ?? a.intervalHours*60;
    if (!minutes || !r?.finishedAt) return '下一轮对话结束后检测';
    const at=Date.parse(r.finishedAt)+minutes*60000;
    return at<=Date.now() ? '已到间隔 · 下一轮对话结束后检测' : date(at)+' 后，一轮对话结束时检测';
  }
  function switchTab(v,tab) {
    v.tab=tab;
    for(const n of v.root.querySelectorAll('[data-pane]'))n.hidden=n.dataset.pane!==tab;
    for(const n of v.root.querySelectorAll('[data-tab]'))n.setAttribute('aria-selected',String(n.dataset.tab===tab));
    if(tab==='history'){v.root.querySelector('[data-history-section]').hidden=false;v.root.querySelector('[data-detail]').hidden=true;drawHistory(v).catch(fail);}
  }
  function organize(v) {
    const root=v.root, cards=[...root.children].filter(n=>n.classList.contains('lm-card'));
    const [api,models,auto,queue,history,detail,manual]=cards;
    api.classList.add('lm-api-card');api.querySelector('h2').textContent='检测使用的 API';
    const tabs=el('nav',undefined,'lm-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','检测页面');
    for(const [id,name] of [['detect','检测'],['history','记录'],['settings','设置']]){const b=button(name,()=>switchTab(v,id));b.dataset.tab=id;b.setAttribute('role','tab');tabs.append(b);}
    api.after(tabs);
    const panes={};for(const id of ['detect','history','settings']){const p=el('div');p.dataset.pane=id;p.setAttribute('role','tabpanel');root.append(p);panes[id]=p;}
    queue.dataset.queueSection='';history.dataset.historySection='';
    const params=models.querySelector('details');params.open=true;params.classList.add('lm-card');params.querySelector('summary').textContent='请求与结果';
    panes.detect.append(queue,models);panes.history.append(history,detail);panes.settings.append(auto,params,manual);
    const range=el('select');range.dataset.modelRange='';range.setAttribute('aria-label','模型列表范围');
    for(const [value,label] of [['common','常用模型'],['all','全部模型']]){const o=el('option',label);o.value=value;range.append(o);}
    models.querySelector('[data-search]').before(range);range.onchange=()=>drawModels(v);
    const filters=el('div',undefined,'lm-row lm-history-filters'), model=el('select'), scope=el('select');model.dataset.historyModel='';model.setAttribute('aria-label','历史记录模型');scope.dataset.historyScope='';scope.setAttribute('aria-label','历史记录 API');
    for(const [value,label] of [['current','当前 API'],['all','全部 API']]){const o=el('option',label);o.value=value;scope.append(o);}
    filters.append(model,scope);history.querySelector('[data-history]').before(filters);
    model.onchange=()=>{v.historyModel=model.value;v.historyLimit=60;drawHistory(v).catch(fail);};
    scope.onchange=()=>{v.historyAll=scope.value==='all';v.historyLimit=60;drawHistory(v).catch(fail);};
    auto.append(el('p','间隔从上一次检测完成时开始计算。后台不会定时发起检测。','lm-muted'));
  }
  function openHistory(model) {
    historyIntent=model || '';closeHover();panel.open();
    for(const v of views){v.historyModel=model || '';v.root.querySelector('[data-history-model]').value=v.historyModel;switchTab(v,'history');}
    // open() can mount asynchronously; render consumes this intent on first mount.
  }
  function cancelHoverOpen() {
    if(hoverOpenTimer)clearTimeout(hoverOpenTimer);hoverOpenTimer=null;hoverPendingAnchor=null;
  }
  function closeHover() {
    cancelHoverOpen();if(hoverTimer)clearTimeout(hoverTimer);hoverTimer=null;popupRequest++;popup?.remove();popup=null;popupAnchor=null;popupModel='';
  }
  function scheduleHoverClose(){cancelHoverOpen();if(hoverTimer)clearTimeout(hoverTimer);hoverTimer=setTimeout(closeHover,300);}
  function bindHover(anchor,getModel) {
    const menu=!!anchor.closest('[data-model-picker-view]');
    const show=()=>{
      if(hoverTimer)clearTimeout(hoverTimer);
      if(popupAnchor===anchor)return;
      if(menu && Date.now()<hoverBlockedUntil)return;
      closeHover();
      const open=()=>{hoverOpenTimer=null;hoverPendingAnchor=null;if(disposed || !anchor.isConnected || anchor.closest('[inert],[aria-hidden="true"]'))return;const m=getModel();if(m)showHover(anchor,m).catch(fail);};
      if(menu){hoverPendingAnchor=anchor;hoverOpenTimer=setTimeout(open,650);}else open();
    };
    ctx.listen(anchor,'mouseenter',show);
    if(menu)ctx.listen(anchor,'mousemove',show);else ctx.listen(anchor,'focus',show);
    ctx.listen(anchor,'mouseleave',scheduleHoverClose);ctx.listen(anchor,'blur',scheduleHoverClose);
  }
  function dismissMenuHover(event) {
    if(event.target.closest?.('[data-model-picker-view],.lm-menu-surface')) {
      hoverBlockedUntil=Date.now()+700;closeHover();
    }
  }
  async function showHover(anchor,model) {
    if(popupAnchor===anchor && popupModel===model)return;
    closeHover();popupAnchor=anchor;popupModel=model;
    const ticket=++popupRequest, r=latest(model), summary=visual(r), scope=source()?.scope || '';
    popup=mark(el('div',undefined,'lm-hover'));popup.setAttribute('role','dialog');popup.setAttribute('aria-label',model+' 检测记录');
    popup.onmouseenter=()=>{if(hoverTimer)clearTimeout(hoverTimer);};popup.onmouseleave=scheduleHoverClose;
    popup.onfocusin=()=>{if(hoverTimer)clearTimeout(hoverTimer);};popup.onfocusout=event=>{if(!popup?.contains(event.relatedTarget))scheduleHoverClose();};
    popup.onkeydown=event=>{if(event.key==='Escape')closeHover();};
    popup.append(el('strong',model),el('p',summary.text,'lm-tone-'+summary.tone),el('p',confidence(r),'lm-muted'),el('div','上次检测 · '+date(r?.finishedAt)),el('div','下次自动 · '+nextTime(r)),el('h3','最近记录'));
    const list=el('div',undefined,'lm-hover-history');list.append(el('p','加载中…','lm-muted'));popup.append(list);
    const actions=el('div',undefined,'lm-row');actions.append(button('完整历史',()=>openHistory(model)),button('立即检测',()=>enqueue([model])));popup.append(actions);document.body.append(popup);
    const position=()=>{
      if(!popup)return false;
      const b=anchor.getBoundingClientRect(),menu=anchor.closest('.lm-menu-surface') || anchor.closest('[data-model-picker-view]');
      let w=Math.min(380,window.innerWidth-24),x=Math.max(12,Math.min(b.left,window.innerWidth-w-12)),y=b.top;
      if(menu){
        const m=menu.getBoundingClientRect(),left=m.left-24,right=window.innerWidth-m.right-24;
        if(left<260 && right<260){closeHover();return false;}
        const side=left>=260?'left':'right';w=Math.min(320,side==='left'?left:right);
        x=side==='left'?m.left-w-12:m.right+12;
        popup.dataset.side=side;
      }
      popup.style.width=w+'px';popup.style.left=x+'px';
      if(!menu)y-=popup.offsetHeight+8;
      popup.style.top=Math.max(12,Math.min(y,window.innerHeight-popup.offsetHeight-12))+'px';
      return true;
    };if(!position())return;
    const history=await ctx.backend.call('history',{scope,model,limit:5});if(ticket!==popupRequest || !popup)return;
    list.replaceChildren();for(const item of history.items){const v=visual(item),line=button(date(item.finishedAt || item.createdAt)+' · '+v.text,()=>{openHistory(model);for(const view of views)detail(view,item.id).catch(fail);},'lm-hover-item lm-tone-'+v.tone);list.append(line);}
    if(!history.items.length)list.append(el('p','还没有检测记录','lm-muted'));position();
  }

  function rowModel(row) {
    const known = new Set(sources.flatMap(s => s.models)); if (context?.model) known.add(context.model);
    const key = Object.getOwnPropertyNames(row).find(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')); let f = key ? row[key] : null;
    for (let i = 0; f && i < 64; i++, f = f.return) { const p = f.memoizedProps || f.pendingProps || {}; if (Array.isArray(p.models) || typeof p.onSelectModel === 'function') break; for (const candidate of [f.key, p.model, p.model?.id, p.model?.model, p.value, p.item?.model]) { if (typeof candidate === 'string' && known.has(candidate)) return candidate; } }
    return '';
  }
  function decorate() {
    if (!status) return;
    for (const d of decorations) if (!d.node.isConnected) decorations.delete(d);
    for (const row of document.querySelectorAll('[data-model-picker-view] [role="menuitemradio"]')) {
      const model = rowModel(row); if (!model) continue;
      let d = [...decorations].find(x => x.row === row);
      if (d && d.model !== model) { d.node.remove(); decorations.delete(d); d = null; }
      if (!d) { const node = mark(el('span', undefined, 'lm-menu')), label = el('span', '', 'lm-menu-time'), confidenceLabel = el('span','','lm-menu-confidence'); const run = button('检测', () => enqueue([model])); run.setAttribute('aria-label', `检测 ${model}`); for (const type of ['pointerdown', 'mousedown', 'keydown']) run.addEventListener(type, e => { e.stopPropagation(); }); node.append(label, confidenceLabel, run); (row.querySelector('[data-menu-row-content] .flex-1') || row.querySelector('[data-menu-row-content]') || row).append(node); bindHover(label,()=>model); label.tabIndex=0; label.onclick=event=>{event.preventDefault();event.stopPropagation();openHistory(model);}; label.onkeydown=event=>{if(['Enter',' '].includes(event.key)){event.preventDefault();event.stopPropagation();openHistory(model);}}; d = { row, node, label, confidenceLabel, run, model }; decorations.add(d); }
      const r=latest(model), active=pending(model), result=visual(r);
      const text=active ? stateNames[active.state] : !r ? '未检测' : r.state!=='done' ? stateNames[r.state] : r.quality?.matched===true ? '指纹匹配' : r.quality?.matched===false ? '不匹配 · '+r.prediction : resultLabel(r);
      setText(d.label,text+(r?.quality?.inconsistent?' · 样本不一致':''));
      d.label.className='lm-menu-time lm-tone-'+(active?'neutral':result.tone);
      setText(d.confidenceLabel,r?.probability==null?'':(r.probability*100).toFixed(1)+'%');
      d.confidenceLabel.className='lm-menu-confidence lm-tone-'+result.tone;
      d.label.setAttribute('aria-label',model+' · '+result.text+' · '+confidence(r)+' · 上次 '+date(r?.finishedAt));
      d.confidenceLabel.title=r?.quality?.lowConfidence?'低置信度':'置信度';
      setText(d.run,active?'检测中':r?'重测':'检测');d.run.disabled=!!active;

    }
    decorateRecents();
  }
  function decorateRecents() {
    for(const d of recentDecorations)if(!d.row.isConnected || !d.node.isConnected)recentDecorations.delete(d);
    for(const view of document.querySelectorAll('[data-model-picker-view]')) {
      const names=new Map();
      for(const row of view.querySelectorAll('[role="menuitemradio"]')) {
        const name=row.querySelector('.codex-plus-model-group-own-label')?.textContent, model=rowModel(row);
        if(name && model){const ids=names.get(name) || new Set();ids.add(model);names.set(name,ids);}
      }
      for(const row of view.querySelectorAll('.codex-plus-model-recent-row')) {
        const name=row.querySelector('.codex-plus-model-recent-name'), ids=names.get(name?.firstChild?.textContent);
        if(ids?.size!==1)continue;
        const model=[...ids][0];let d=[...recentDecorations].find(d=>d.row===row);
        if(!d){const node=mark(el('span','','lm-recent-state'));name.append(node);bindHover(node,()=>model);d={row,node,model};recentDecorations.add(d);}
        const r=latest(model), active=pending(model), v=visual(r);
        setText(d.node,(active?stateNames[active.state]:v.text)+(r?.probability==null?'':' · '+(r.probability*100).toFixed(1)+'%'));
        d.node.className='lm-recent-state lm-tone-'+(active?'neutral':v.tone);
      }
    }
  }
  function sizeModelMenus() {
    for(const old of menuSurfaces)if(!old.isConnected)menuSurfaces.delete(old);
    for(const view of document.querySelectorAll('[data-model-picker-view="advanced"]')) {
      if(!view.querySelector('.lm-menu'))continue;
      const surface=view.closest('[data-radix-menu-content]');if(!surface)continue;
      const trigger=document.getElementById(surface.getAttribute('aria-labelledby'));
      if(!trigger)continue;
      const r=trigger.getBoundingClientRect(), available=Math.max(r.top,window.innerHeight-r.bottom)-20;
      const list=view.querySelector('[data-codex-plus-model-groups]');
      const height=Math.max(48,Math.min(408,available,(list?.scrollHeight || 400)+12));
      const value=height+'px';surface.classList.add('lm-menu-surface');menuSurfaces.add(surface);
      if(surface.style.getPropertyValue('--lm-menu-height')!==value)surface.style.setProperty('--lm-menu-height',value);
      // The native popper keeps the size/position measured before extension rows mount.
      // Position this expanded view from its own trigger and restore native positioning in simple view.
      const wrapper=surface.closest('[data-radix-popper-content-wrapper]');
      if(wrapper){
        wrapper.classList.add('lm-menu-wrapper');
        const width=Math.min(342,window.innerWidth-24), outerHeight=height+2;
        const above=r.top>=outerHeight+20 || r.top>window.innerHeight-r.bottom;
        const x=Math.max(12,Math.min(r.right-width,window.innerWidth-width-12));
        const y=Math.max(12,Math.min(above?r.top-outerHeight-8:r.bottom+8,window.innerHeight-outerHeight-12));
        for(const [key,val] of [['--lm-menu-x',x+'px'],['--lm-menu-y',y+'px']])if(wrapper.style.getPropertyValue(key)!==val)wrapper.style.setProperty(key,val);
      }
    }
  }
  function readContext() {
    const id = ctx.currentSessionId() || '';
    const supplied = ctx.get('sessionContext')?.read();
    if (supplied && (!id || supplied.threadId === id)) return supplied;
    // The host label-based service returns null with the current duplicated model labels.
    // Read the composer's actual props and match its conversation ID, including split views.
    for (const button of document.querySelectorAll('[data-composer-navigation-target="reasoning"]')) {
      const key = Object.getOwnPropertyNames(button).find(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
      let fiber = key ? button[key] : null, model = '', threadId = '';
      for (let depth = 0; fiber && depth < 64; depth++, fiber = fiber.return) {
        const props = fiber.memoizedProps || fiber.pendingProps || {};
        if (!model && typeof props.model === 'string' && 'reasoningEffort' in props) model = props.model;
        if (typeof props.conversationId === 'string') { threadId = props.conversationId; break; }
      }
      if (model && threadId === id) return { threadId, model };
    }
    return { threadId: id, model: '' };
  }
  function scan() {
    if((popupAnchor && !popupAnchor.isConnected) || (hoverPendingAnchor && !hoverPendingAnchor.isConnected))closeHover();
    const next = readContext(); const id = next.threadId;
    if (id !== context?.threadId) ctx.backend.call('focus', { sessionId: id }).catch(fail);
    if (next?.model !== context?.model || id !== context?.threadId) { context = { ...next, threadId: id }; updateSlots(); for (const v of views) { v.modelsKey = ''; update(v); } }
    decorate(); sizeModelMenus();
  }
  ctx.onScan(scan, { phase: 'deferred' });
  ctx.listen(document, 'focusin', event => { if (event.target.closest?.('[data-model-picker-view]')) {decorate();sizeModelMenus();ctx.setTimeout(sizeModelMenus,50);} }, true);
  ctx.listen(document,'click',event=>{if(event.target.closest?.('[data-model-picker-view-toggle]'))ctx.setTimeout(()=>{decorate();sizeModelMenus();},50);},true);
  ctx.listen(window,'resize',()=>{closeHover();sizeModelMenus();});
  ctx.listen(document,'wheel',dismissMenuHover,{capture:true,passive:true});
  ctx.listen(document,'scroll',dismissMenuHover,{capture:true,passive:true});
  ctx.listen(document,'keydown',event=>{if(event.key==='Escape')closeHover();else if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End'].includes(event.key))dismissMenuHover(event);},true);
  ctx.listen(document,'pointerdown',event=>{if(!popup?.contains(event.target) && !popupAnchor?.contains(event.target))closeHover();},true);
  ctx.on('agent/status', ({ sessionId, status: agentState }) => {
    scan(); if (sessionId !== context?.threadId) return;
    if (agentState === 'running') { const model = turns.get(sessionId) || context?.model; if (model) turns.set(sessionId, model); ctx.backend.call('activity', { sessionId, model, busy: true }).catch(fail); }
    else if (['idle', 'aborted'].includes(agentState) && turns.has(sessionId)) { const model = turns.get(sessionId); turns.delete(sessionId); ctx.backend.call('activity', { sessionId, model, busy: false, aborted:agentState==='aborted' }).then(data => { if (data.status) accept(data); if (data.error) fail(new Error(data.error)); }).catch(fail); }
  });
  ctx.on('sessionContext/changed', scan);
  ctx.on('relayProfile/switched', () => bootstrap().catch(fail));
  ctx.on('modelCatalog/changed', () => bootstrap().catch(fail));
  ctx.backend.on('record-complete', r => { if (r.alert) ctx.toast(r.alert.message, { type: 'warn' }); else if (r.quality?.inconsistent) ctx.toast(r.model+' · 样本指纹不一致', {type:'warn'}); else if (r.quality?.matched===false) ctx.toast(r.model+' · 指纹不匹配，检出 '+r.prediction,{type:'warn'}); ctx.backend.call('status').then(accept).catch(fail); });
  ctx.backend.on('batch-complete', b => ctx.toast(`检测结束：完成 ${b.completed} 个${b.failed ? `，失败 ${b.failed} 个` : ''}${b.cancelled ? `，取消 ${b.cancelled} 个` : ''}。`, { type: b.failed ? 'warn' : 'success' }));
  ctx.setInterval(async () => { if (disposed) return; scan(); if (polling || Date.now() - lastPoll < (status?.current || status?.queue.length ? 900 : 15000)) return; polling = true; lastPoll = Date.now(); try { accept(await ctx.backend.call('status')); } catch (e) { fail(e); } finally { polling = false; } }, 1000);
  ctx.effect(() => () => { disposed = true; closeHover(); style.remove(); for (const d of decorations) d.node.remove(); decorations.clear(); for(const d of recentDecorations)d.node.remove();recentDecorations.clear(); for(const menu of menuSurfaces){menu.classList.remove('lm-menu-surface');menu.style.removeProperty('--lm-menu-height');const wrapper=menu.closest('[data-radix-popper-content-wrapper]');if(wrapper){wrapper.classList.remove('lm-menu-wrapper');wrapper.style.removeProperty('--lm-menu-x');wrapper.style.removeProperty('--lm-menu-y');}}menuSurfaces.clear(); views.clear(); slots.clear(); turns.clear(); });
  bootstrap().then(scan).catch(fail);
});
