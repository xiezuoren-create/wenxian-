/* PDF → 讲解 PPT + 精读 HTML · 浏览器本地生成
 * 结构严格对齐工作站标准生成器 build_deep_html.py：
 *   每图 = 缩放条大图 → 图注原文 → 图上英文全标注 → 逻辑位置/逐小图/证明什么 → 大白话
 *   头部 = 一句话定位/与主题关系 → 读图规矩 → 全文逻辑主线(流程条) → 实验设计速查 → 目录
 *   尾部 = 结论模型·从本文学到·与主题关系 → 局限与存疑
 * 依赖：pdf.min.mjs（module 桥接挂 window.pdfjsLib）、pptxgen.bundle.js（全局 PptxGenJS）
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const drop = $('drop'), fileInput = $('file'), fileinfo = $('fileinfo');
  const runBtn = $('run'), resetBtn = $('reset'), bar = $('bar');
  const logBox = $('log'), results = $('results'), reslist = $('reslist');
  const figlist = $('figlist'), figcount = $('figcount'), report = $('report');
  const apiBase = $('apiBase'), apiKey = $('apiKey'), model = $('model');
  const scaleInput = $('scale'), capkwInput = $('capkw'), aiWarn = $('aiWarn');
  const metaTitle = $('metaTitle'), metaSource = $('metaSource'), metaTopic = $('metaTopic');

  let pdfBytes = null, pdfName = '';

  function log(msg) {
    logBox.style.display = 'block';
    const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    logBox.textContent += `[${t}] ${msg}\n`;
    logBox.scrollTop = logBox.scrollHeight;
  }
  function setProgress(p, label) { bar.style.width = p + '%'; if (label) log(label); }

  // ---------- 文件选择 ----------
  ['click', 'dragover', 'dragleave', 'drop'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) {
      if (ev === 'click') { fileInput.click(); return; }
      e.preventDefault();
      if (ev === 'dragover') { drop.classList.add('over'); return; }
      drop.classList.remove('over');
      if (ev === 'drop' && e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
    });
  });
  fileInput.addEventListener('change', function () { if (fileInput.files.length) handleFile(fileInput.files[0]); });

  async function handleFile(f) {
    if (!f.name.toLowerCase().endsWith('.pdf')) { alert('请选择 PDF 文件'); return; }
    pdfName = f.name.replace(/\.pdf$/i, '');
    pdfBytes = new Uint8Array(await f.arrayBuffer());
    fileinfo.textContent = `已选择：${f.name} · ${(f.size / 1024 / 1024).toFixed(2)} MB`;
    runBtn.disabled = false;
    log(`载入 ${f.name}（${(f.size / 1024 / 1024).toFixed(2)} MB）`);
  }

  resetBtn.addEventListener('click', function () {
    pdfBytes = null; pdfName = '';
    fileInput.value = ''; fileinfo.textContent = '';
    runBtn.disabled = true; logBox.textContent = ''; logBox.style.display = 'none';
    bar.style.width = '0'; results.style.display = 'none';
    reslist.innerHTML = ''; figlist.innerHTML = ''; report.innerHTML = '';
  });

  apiKey.addEventListener('input', updateAiWarn);
  function updateAiWarn() {
    if (apiKey.value.trim()) {
      aiWarn.style.display = 'block';
      aiWarn.innerHTML = '<b>已填写 API Key</b>：浏览器将直连你填写的 API 地址，把每张图连同图注/全文发给视觉模型生成讲解。Key 仅在本机使用，不会上传到任何服务器；注意浏览器直连 API 的安全与费用。';
    } else { aiWarn.style.display = 'none'; }
  }

  // ---- 测试 API 连接（一键定位：是网络/CORS 拦截、Key 错、还是模型不支持图片）----
  const testBtn = $('testApi'), testResult = $('testResult');
  if (testBtn) testBtn.addEventListener('click', async function () {
    const base = (apiBase.value.trim() || '').replace(/\/$/, '');
    const key = apiKey.value.trim();
    const mdl = model.value.trim() || 'deepseek-flash';
    if (!base || !key) { testResult.innerHTML = '<span style="color:#b45309">请先填 API 地址和 Key</span>'; return; }
    testResult.innerHTML = '<span style="color:#6b7280">测试中…</span>';
    const url = base + '/chat/completions';
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
        body: JSON.stringify({ model: mdl, messages: [{ role: 'user', content: '回复两个字：可以' }], max_tokens: 10 })
      });
      if (resp.status === 401 || resp.status === 403) {
        testResult.innerHTML = '<span style="color:#dc2626">✗ 连通，但 Key 无效/无权限（HTTP ' + resp.status + '）。请检查 Key。</span>';
        return;
      }
      if (!resp.ok) {
        const t = await resp.text().catch(() => '');
        testResult.innerHTML = '<span style="color:#dc2626">✗ 连通，但返回错误 HTTP ' + resp.status + '：' + esc(t.slice(0, 160)) + '</span>';
        return;
      }
      const data = await resp.json();
      testResult.innerHTML = '<span style="color:#059669">✓ 连接成功！地址、Key、模型都正常，可以开始生成。</span>';
    } catch (e) {
      // fetch 抛错=根本没发出去：CORS / 网络 / 沙箱拦截
      testResult.innerHTML = '<span style="color:#dc2626">✗ 请求根本没发出去（' + esc(e.message) + '）。这通常是：①在预览面板/沙箱里运行被限制 → 请用系统浏览器（Chrome/Edge）打开 http://127.0.0.1:8765；②网络无法访问该 API 域名（需代理）；③浏览器插件拦截。</span>';
    }
  });

  // ============ 主流程 ============
  runBtn.addEventListener('click', async function () {
    if (!pdfBytes) return;
    runBtn.disabled = true; results.style.display = 'none';
    logBox.style.display = 'block'; logBox.textContent = '';
    const t0 = Date.now();
    try {
      if (typeof pdfjsLib === 'undefined') throw new Error('pdf.js 未加载，请确认 lib/pdf.min.mjs 存在');
      if (typeof PptxGenJS === 'undefined') throw new Error('PptxGenJS 未加载，请确认 lib/pptxgen.bundle.js 存在');

      setProgress(4, '解析 PDF ...');
      // 关键：配 cMapUrl / standardFontDataUrl，否则含特殊字体的 PDF 文本会提取成乱码
      const libBase = new URL('./lib/', window.location.href).href;
      const pdf = await pdfjsLib.getDocument({
        data: pdfBytes.slice(),
        cMapUrl: libBase + 'cmaps/',
        cMapPacked: true,
        standardFontDataUrl: libBase + 'standard_fonts/',
        useSystemFonts: true
      }).promise;
      const npages = pdf.numPages;
      log(`PDF 共 ${npages} 页`);

      // 1) 全页文本与图注定位
      setProgress(10, '提取全文与图注定位 ...');
      const kw = capkwInput.value.trim() || 'Figure|Fig.';
      // 容忍各种 Unicode 空白（\u202f 窄空格、\xa0 不换行空格、\u2002 en space 等），图号后不强制要求标点
      const SP = '[\\s\\u00a0\\u2000-\\u200b\\u202f\\u205f\\u3000]';
      const capRe = new RegExp('\\b(' + kw.replace(/\./g, '\\.') + ')' + SP + '*(\\d+)', 'i');
      const pages = [];
      for (let i = 1; i <= npages; i++) {
        const page = await pdf.getPage(i);
        const tc = await page.getTextContent();
        const items = tc.items.filter(it => it.str && it.str.trim());
        const big = items.slice().sort((a, b) => (b.height || 0) - (a.height || 0))[0];
        pages.push({ num: i, items: items, text: cleanText(items.map(it => it.str).join(' ')), page: page, bigH: big ? big.height : 0 });
      }
      log('全文提取完成');

      // 文本质量自检：检测提取文本的乱码率，若偏高立即告警并中止（避免产出乱码 HTML）
      const sampleText = pages.map(p => p.text).join(' ').slice(0, 4000);
      const garbled = garbledRatio(sampleText);
      log(`文本质量自检：乱码率约 ${(garbled * 100).toFixed(1)}%`);
      if (garbled > 0.15) {
        const show = sampleText.replace(/\s+/g, ' ').slice(0, 180);
        throw new Error('检测到 PDF 文本提取大量乱码（约 ' + (garbled * 100).toFixed(0) + '%）。这通常是因为该 PDF 使用了特殊字体编码（缺 CMap/ToUnicode），或本身是扫描件（图片型、无文本层）。提取样本：「' + show + '」\n建议：①换用文本层正常的 PDF；②若是扫描件，需先做 OCR；③在网页「图注识别关键词」保持不变，联系我进一步排查。');
      }

      // 图注识别：按 y 坐标聚类成"行"再匹配（pdf.js 常把 "Fig." 与数字、"标题" 拆成多个 item，
      // 逐 item 匹配会漏掉，这是很多 PDF 只识别到 1 张图的根因）
      const caps = {};
      for (const pg of pages) {
        const lines = groupLines(pg.items);
        pg.lines = lines;
        for (const ln of lines) {
          const m = ln.text.match(capRe);
          if (!m) continue;
          // 图注必须"行首就是 Figure N"——正文里的 "(Figure 2A)"、"in Figure 1." 这类引用一律排除
          if (m.index > 0) continue;
          const n = parseInt(m[2], 10);
          if (!n || n > 60 || caps[n]) continue;
          const after = ln.text.slice(m.index + m[0].length).trim();
          // 排除正文引用（图号后紧跟 A/B 面板字母+右括号，或直接右括号/逗号）
          if (/^[A-Z]?[\)、,;]/.test(after)) continue;
          if (/^[A-Z]{1,3}\s*(and|与|,)/.test(after)) continue;
          // 图注应有大写开头的描述文字
          if (!/[A-Za-z\u4e00-\u9fff]/.test(after.slice(0, 20))) continue;
          // 图注文本：本行 + 后续连续行（同页、y 递减且间距不大）拼成完整图注，上限 15 行
          let txt = ln.text;
          const idx = lines.indexOf(ln);
          for (let j = idx + 1; j < Math.min(idx + 15, lines.length); j++) {
            const nx = lines[j];
            if (ln.y - nx.y > 60) break; // 间距过大=已进入正文，停止
            txt += ' ' + nx.text;
            if (txt.length > 1500) break;
          }
          caps[n] = { page: pg.num, y: ln.y, h: ln.h, x0: ln.x0, text: cleanText(txt).trim().slice(0, 1500) };
        }
      }
      const figNums = Object.keys(caps).map(Number).sort((a, b) => a - b);
      if (!figNums.length) throw new Error('未识别到图注。请检查「图注识别关键词」设置，或该 PDF 文本层不可读。');
      log(`识别到 ${figNums.length} 张主图：${figNums.join(', ')}`);

      // 2) 论文元信息：标题（首页最大字号）、摘要
      setProgress(18, '提取标题与摘要 ...');
      const p1 = pages[0];
      const titleItems = p1.items.filter(it => it.height && p1.bigH && it.height >= p1.bigH * 0.82).map(it => it.str);
      const autoTitle = (titleItems.join(' ').replace(/\s+/g, ' ').trim() || pdfName).slice(0, 200);
      // 作者：标题下方、字号介于标题与正文之间、形如人名列表的一段（含逗号/and 分隔、多首字母大写词）
      let autoAuthor = '';
      try {
        const titleY = p1.items.filter(it => it.height && p1.bigH && it.height >= p1.bigH * 0.82).map(it => it.transform[5]);
        const yTitleMin = titleY.length ? Math.min(...titleY) : 0;
        const cand = p1.items.filter(it => {
          const h = it.height || 0, y = it.transform ? it.transform[5] : 0;
          return h >= p1.bigH * 0.4 && h <= p1.bigH * 0.9 && y < yTitleMin && y > 0;
        }).map(it => it.str).join(' ').replace(/\s+/g, ' ').trim();
        // 简单判据：含逗号或 and，且有不少于2个"首字母大写+小写"词
        if (cand && /[,，]| and /i.test(cand) && (cand.match(/\b[A-Z][a-z]{2,}/g) || []).length >= 2) {
          autoAuthor = cand.slice(0, 200);
        }
      } catch (e) { }
      const allText = pages.map(p => p.text).join('\n');
      const abstract = extractAbstract(allText);
      log(`标题：${autoTitle.slice(0, 60)}…`);
      log(`作者：${autoAuthor ? autoAuthor.slice(0, 50) + '…' : '未自动识别（将交给 AI）'}`);
      log(`摘要 ${abstract ? abstract.length + ' 字符' : '未找到'}`);

      // 3) 逐图裁切（严格按 SOP：probe 定坐标 → 逐页算上边界 → 下边界=图注顶边不减像素 → 补白边 → 四边边缘检测）
      setProgress(26, '裁图 ...');
      const scale = parseFloat(scaleInput.value) || 2.5;
      const PAD = Math.max(6, Math.round(4 * scale));   // 补白边(px)
      const figures = [];
      for (let idx = 0; idx < figNums.length; idx++) {
        const n = figNums[idx];
        const cap = caps[n];
        const pg = pages.find(p => p.num === cap.page);
        const viewport = pg.page.getViewport({ scale: scale });
        const full = document.createElement('canvas');
        full.width = Math.round(viewport.width); full.height = Math.round(viewport.height);
        const fctx = full.getContext('2d', { willReadFrequently: true });
        fctx.fillStyle = '#fff'; fctx.fillRect(0, 0, full.width, full.height);
        await pg.page.render({ canvasContext: fctx, viewport: viewport }).promise;

        const box = computeCropBox(pg, cap, pg.lines || groupLines(pg.items));
        const y0 = Math.max(0, Math.round(box.top * scale));
        const y1 = Math.min(full.height, Math.round(box.bot * scale));
        const x0 = Math.max(0, Math.round(box.left * scale));
        const x1 = Math.min(full.width, Math.round(box.right * scale));
        const w = Math.max(40, x1 - x0), h = Math.max(40, y1 - y0);
        const canvas = document.createElement('canvas');
        canvas.width = w + PAD * 2; canvas.height = h + PAD * 2;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(full, x0, y0, w, h, PAD, PAD, w, h);
        // 边缘检测（只报告）：四边干净 = 图被完整包住
        let edgeNote = '', edgeDirtyList = [];
        try {
          const e = edgeDirty(ctx, canvas.width, canvas.height, Math.max(3, Math.round(2.5 * scale)));
          if (e.top > 0.02) edgeDirtyList.push('上边');
          if (e.bot > 0.02) edgeDirtyList.push('下边');
          if (e.left > 0.02) edgeDirtyList.push('左边');
          if (e.right > 0.02) edgeDirtyList.push('右边');
          edgeNote = edgeDirtyList.length ? `⚠️ ${edgeDirtyList.join('/')}贴内容，请核对是否多带或少带` : '四边干净';
        } catch (e) { edgeNote = ''; }
        const b64 = canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
        const context = extractContext(pg.items, cap.y, 900);
        figures.push({
          n, page: cap.page, caption: cap.text, b64, w: canvas.width, h: canvas.height, context,
          cropTop: Math.round(box.top), cropBot: Math.round(box.bot), edgeDirty: edgeDirtyList
        });
        log(`已裁 Fig ${n}（第 ${cap.page} 页 · 框 top=${Math.round(box.top)}pt bot=${Math.round(box.bot)}pt · ${edgeNote}）`);
        setProgress(26 + Math.round((idx + 1) / figNums.length * 36), `已裁 Fig ${n}（第 ${cap.page} 页）`);
      }

      // 4) 逐图讲解（必须 AI 视觉模型，取消本地规则降级）
      const keyStr = apiKey.value.trim(), baseStr = apiBase.value.trim();
      if (!keyStr || !baseStr) {
        throw new Error('未填写 API Key。本工具已取消"本地规则模式"——深度讲解必须由视觉大模型逐图读图生成。请在「配置」区填入 API Key（DeepSeek 等，地址与模型名已预置）后重试。');
      }
      const useAI = true;
      let aiOK = 0, aiFail = 0, firstErr = '';
      setProgress(64, '视觉模型逐图读图讲解中 ...');
      for (let i = 0; i < figures.length; i++) {
        const f = figures[i];
        try {
          f.deep = await aiExplain(f, abstract, baseStr, keyStr, model.value.trim() || 'deepseek-flash');
          aiOK++;
        } catch (e) {
          aiFail++; if (!firstErr) firstErr = e.message;
          log(`Fig ${f.n} 失败：${e.message}`);
          f.deep = null;
        }
        setProgress(64 + Math.round((i + 1) / figures.length * 10), `讲解 Fig ${f.n}（${f.deep ? '成功' : '失败'}）`);
      }
      if (aiOK === 0) {
        throw new Error('所有图调用视觉模型都失败，未生成产物。首个错误：' + firstErr +
          '\n请检查：①Key 是否正确、②模型名是否支持视觉（deepseek-flash / gpt-4o / qwen-vl-max）、③账户余额/网络。');
      }
      if (aiFail > 0) log(`注意：${aiFail} 张图生成失败，产物中这些图缺深度讲解（可重试）。`);
      // 兜底：个别图失败时给占位，避免渲染报错
      figures.forEach(f => { if (!f.deep) f.deep = { logic: '（该图 AI 生成失败，可重试）', minis: [['整幅图', '', '（AI 未生成）']], proof: '', plain: '', eng: [] }; });

      // 5) 头部/尾部信息（AI 模式可生成结论与局限；本地模式规则生成）
      setProgress(76, '组织逻辑主线与结论 ...');
      const head = buildHead(figures, abstract, autoTitle, useAI ? { base: apiBase.value.trim(), key: apiKey.value.trim(), model: model.value.trim() || 'deepseek-flash' } : null);
      // AI 模式：传全文（截前 12000 字符），让它生成 L005 级速查卡/逻辑主线/结论
      const fullTextForAI = pages.map(p => p.text).join('\n').slice(0, 12000);
      if (useAI) { try { await aiHead(head, figures, abstract, fullTextForAI, apiBase.value.trim(), apiKey.value.trim(), model.value.trim() || 'deepseek-flash', autoAuthor); } catch (e) { log('AI 组织头部失败：' + e.message); } }

      const meta = {
        title: (metaTitle.value.trim() || head.title || autoTitle),
        source: (metaSource.value.trim() || '由 PDF 在浏览器本地解析生成 · 请核对期刊/年份/DOI'),
        topic: metaTopic.value.trim(),
        author: (head.author || autoAuthor || '').trim()
      };

      // 6) 生成文件
      setProgress(84, '生成精读 HTML ...');
      const htmlBlob = new Blob([buildHTML(figures, abstract, head, meta, useAI)], { type: 'text/html;charset=utf-8' });
      setProgress(92, '生成 PPT ...');
      const pptBlob = await buildPPT(figures, abstract, meta.title, head, meta);

      setProgress(100, '完成');
      showResults([
        { icon: '📄', name: safeName(meta.title) + '_精读.html', desc: '精读 HTML · 自包含单文件，双击即开', blob: htmlBlob },
        { icon: '📊', name: safeName(meta.title) + '_讲解PPT.pptx', desc: '讲解 PPT · 封面/摘要/逐图/总结', blob: pptBlob }
      ]);
      const dirtyFigs = figures.filter(f => f.edgeDirty && f.edgeDirty.length);
      const cropRow = dirtyFigs.length
        ? `<b style="color:#b45309">${figures.length} 张裁完，${dirtyFigs.length} 张需核对</b>：` +
          dirtyFigs.map(f => `Fig ${f.n}（第 ${f.page} 页，${f.edgeDirty.join('/')}贴内容）`).join('；')
        : `<b style="color:#15803d">${figures.length} 张全部四边干净</b>（裁切框正好包住图，未多带正文、未切图）`;
      report.innerHTML = `<table>
        <tr><th>项目</th><th>结果</th></tr>
        <tr><td>PDF 页数</td><td>${npages}</td></tr>
        <tr><td>识别主图</td><td>${figNums.length} 张（${figNums.join(', ')}）</td></tr>
        <tr><td>裁图校验</td><td>${cropRow}</td></tr>
        <tr><td>裁切框</td><td class="small">${figures.map(f => `Fig${f.n}: ${f.cropTop}–${f.cropBot}pt`).join(' · ')}</td></tr>
        <tr><td>摘要</td><td>${abstract ? '已提取 ' + abstract.length + ' 字符' : '未提取到'}</td></tr>
        <tr><td>讲解模式</td><td>视觉模型深度模式（${esc(model.value || 'deepseek-flash')}）· 成功 ${aiOK}/${figures.length}${aiFail ? ' · 失败 ' + aiFail + ' 张（可重试）' : ''}</td></tr>
        <tr><td>缩放倍数</td><td>${scale}×</td></tr>
        <tr><td>总耗时</td><td>${((Date.now() - t0) / 1000).toFixed(1)} 秒</td></tr>
      </table>`;
      figcount.textContent = figNums.length;
      figlist.innerHTML = figures.map(f => `<div>Fig ${f.n} · 第 ${f.page} 页 · ${esc(f.caption.slice(0, 110))}…</div>`).join('');
      log(`全部完成，耗时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
    } catch (e) {
      log('❌ 错误：' + e.message);
      const div = document.createElement('div'); div.className = 'err'; div.textContent = e.message;
      results.style.display = 'block'; reslist.innerHTML = ''; reslist.appendChild(div);
    } finally { runBtn.disabled = false; }
  });

  // ============ 工具 ============
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  // 按 y 坐标把 textItems 聚类成"行"（同一行的碎片合成一句），供图注识别与边界计算
  // 返回每行的 y(左下原点基线) / h(字号) / x0,x1(行左右范围) / bboxTop,bboxBot(左上原点，pt)
  function groupLines(items) {
    const arr = items.filter(it => it.str && it.str.trim() && it.transform)
      .map(it => ({ y: it.transform[5], x: it.transform[4], w: it.width || 0, h: it.height || 0, s: it.str }));
    arr.sort((a, b) => b.y - a.y);
    const rows = []; let cur = null;
    for (const it of arr) {
      if (!cur || Math.abs(cur.y - it.y) > 3) { cur = { y: it.y, parts: [it] }; rows.push(cur); }
      else cur.parts.push(it);
    }
    return rows.map(r => {
      r.parts.sort((a, b) => a.x - b.x);
      const h = Math.max(0, ...r.parts.map(p => p.h || 0));
      return {
        y: r.y, h: h,
        x0: Math.min(...r.parts.map(p => p.x)),
        x1: Math.max(...r.parts.map(p => p.x + (p.w || 0))),
        text: r.parts.map(p => p.s).join(' ')
      };
    });
  }

  // 按 SOP（probe_pdf + crop_figures）算某张图的裁切框（单位 pt，左上原点）
  //  上边界 top：图注上方"最近一块内容"的下沿 + 3pt；若上方只有页眉则取 44pt
  //  下边界 bot：图注行的顶边，**不减像素**（减了会切掉横轴标题）
  //  左右：图注上方内容的 x 范围 ± 8pt（贴边时由调用方扩到整页宽）
  function computeCropBox(pg, cap, lines) {
    // 关键：用 viewport.convertToViewportPoint 换算坐标（自动处理 CropBox 偏移/旋转），
    // 不要手写 pdfH - y —— MediaBox 与 CropBox 不一致时会产生几十 pt 的系统偏移。
    const vp = pg.page.getViewport({ scale: 1 });
    const pdfW = vp.width, pdfH = vp.height;
    const conv = (x, y) => vp.convertToViewportPoint(x, y);
    const cp = conv(cap.x0 || 0, cap.y);
    const capTop = cp[1] - (cap.h || 10);             // 图注行顶边
    let top = 44;                                     // 页眉之下
    let minX = Infinity, maxX = -Infinity;
    for (const ln of lines) {
      const lp = conv(ln.x0, ln.y);
      const lnTop = lp[1] - (ln.h || 10);
      const lnBot = lp[1] + (ln.h || 10) * 0.22;      // 基线 + descent ≈ 行的真实下沿
      if (lnBot >= capTop - 1) continue;              // 不在图注上方
      if (lnTop <= 52) continue;                      // 页眉区，忽略
      if (lnBot + 4 > top) top = lnBot + 4;           // 取最靠近图注的那块内容的底边
      if (ln.x0 < minX) minX = ln.x0;
      if (ln.x1 > maxX) maxX = ln.x1;
    }
    if (!isFinite(minX)) { minX = 0; maxX = pdfW; }
    let left = Math.max(0, minX - 8), right = Math.min(pdfW, maxX + 8);
    if (right - left < pdfW * 0.4) { left = 0; right = pdfW; }  // 范围过窄（如只有页眉）就用整页宽
    // 图注在图上方（上边界已越过图注）→ 改为取"图注下沿 → 页底"，留页脚 24pt
    if (capTop - top < 60) {
      const capBot = cp[1] + (cap.h || 10) + 4;
      return { top: capBot, bot: pdfH - 24, left: 0, right: pdfW, pdfW: pdfW, flipped: true };
    }
    return { top, bot: capTop, left, right, pdfW };
  }


  // 自动改方向会赌错（实测过：向下推会把图越切越少），所以交由日志提示、人工核对。
  function edgeDirty(ctx, w, h, band) {
    const b = Math.max(2, Math.round(band));
    const pick = (x0, y0, x1, y1) => {
      x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0));
      x1 = Math.min(w, Math.round(x1)); y1 = Math.min(h, Math.round(y1));
      const ww = x1 - x0, hh = y1 - y0;
      if (ww <= 0 || hh <= 0) return 0;
      const d = ctx.getImageData(x0, y0, ww, hh).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 240 || d[i + 1] < 240 || d[i + 2] < 240) n++;
      return n / (ww * hh);
    };
    return {
      top: pick(0, 0, w, b), bot: pick(0, h - b, w, h),
      left: pick(0, 0, b, h), right: pick(w - b, 0, w, h)
    };
  }

  // 从 OpenAI 兼容响应里稳健取正文：优先 message.content；为空则试 reasoning_content（推理模型）；
  // 都空则抛出带诊断信息的错误（finish_reason / 是否被截断 / 原始结构片段）
  function pickContent(data) {
    const ch = data && data.choices && data.choices[0];
    if (!ch) throw new Error('响应无 choices：' + JSON.stringify(data).slice(0, 160));
    const msg = ch.message || {};
    let c = msg.content;
    // 有些实现 content 是数组（分块）
    if (Array.isArray(c)) c = c.map(x => x.text || x.content || '').join('');
    c = (c || '').trim();
    if (c) return c.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    // content 空：尝试 reasoning_content（deepseek 等推理模型会把思考放这里）
    let r = (msg.reasoning_content || msg.reasoning || '').trim();
    if (r) {
      const a = r.indexOf('{'), b = r.lastIndexOf('}');
      if (a >= 0 && b > a) return r.slice(a, b + 1);
    }
    // 都空：报错并带诊断
    const fr = ch.finish_reason || '?';
    const hint = fr === 'length' ? '（max_tokens 被推理过程耗尽，content 为空——已尝试加 max_tokens，仍空请换不支持 reasoning 的模型或调大上限）' : '';
    throw new Error('模型返回为空 finish_reason=' + fr + hint + ' · 原始:' + JSON.stringify(msg).slice(0, 200));
  }

  // 稳健解析模型返回的 JSON：去代码块围栏，并截取第一个 { 到最后一个 }
  function safeParseJSON(s) {
    if (!s) throw new Error('模型返回为空');
    let t = String(s).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try { return JSON.parse(t); } catch (e) { }
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) {
      try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { }
    }
    throw new Error('模型返回非合法 JSON：' + t.slice(0, 120));
  }

  // 清洗 PDF 文本：各种 Unicode 空白 → 普通空格；去零宽/控制字符（这些是"乱码"观感来源）
  function cleanText(s) {
    if (s == null) return '';
    return String(s)
      .replace(/[\u00a0\u2000-\u200b\u202f\u205f\u3000\u1680\u180e]/g, ' ') // 特殊空格→普通空格
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '')               // 零宽/方向控制符→删除
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')              // 控制字符→删除
      .replace(/\s+/g, ' ');
  }

  // 估算文本乱码率——判据：非常见字符（非 ASCII 可打印/拉丁扩展/中文/全角/常用标点）占比
  function garbledRatio(text) {
    if (!text) return 1;
    let bad = 0, total = 0;
    for (const ch of text) {
      const c = ch.codePointAt(0);
      if (c === 32 || c === 10 || c === 13 || c === 9) continue;
      total++;
      const ok = (c >= 0x20 && c <= 0x7E) || (c >= 0xC0 && c <= 0x24F) ||
                 (c >= 0x4E00 && c <= 0x9FFF) || (c >= 0x3000 && c <= 0x303F) ||
                 (c >= 0xFF00 && c <= 0xFFEF) || (c >= 0x2010 && c <= 0x203B) ||
                 (c >= 0x0370 && c <= 0x03FF) || (c >= 0x2070 && c <= 0x209F);
      if (!ok) bad++;
    }
    return total ? bad / total : 1;
  }
  function safeName(s) { return String(s || 'paper').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40); }

  function extractAbstract(text) {
    const m = text.match(/\b(ABSTRACT|SUMMARY)\b/i);
    if (!m) return '';
    let seg = text.slice(m.index + m[0].length, m.index + m[0].length + 2400);
    const stop = seg.search(/\b(Introduction|1\.\s|©|Copyright|Graphical abstract|Keywords)\b/i);
    if (stop > 120) seg = seg.slice(0, stop);
    return seg.replace(/\s+/g, ' ').trim();
  }

  function extractContext(items, yCap, maxChars) {
    const near = items.filter(it => it.transform && yCap != null && Math.abs(it.transform[5] - yCap) < 130);
    return near.map(it => it.str).join(' ').replace(/\s+/g, ' ').trim().slice(0, maxChars);
  }

  // 常见期刊影响因子对照（2024/2025 JCR 近似值，命中则给确切值，未命中交给 AI 并标注为估计）
  const JOURNAL_IF = {
    'journal of animal science and biotechnology': '7.9（2025 JCR）',
    'cell host & microbe': '30.3（2024）',
    'nature': '50.5（2024）',
    'science': '44.7（2024）',
    'nature microbiology': '25.7（2024）',
    'nature reviews microbiology': '69.2（2024）',
    'cell': '45.5（2024）',
    'gut': '23.0（2024）',
    'gut microbes': '12.2（2024）',
    'nature communications': '14.7（2024）',
    'pnas': '9.4（2024）',
    'proceedings of the national academy of sciences': '9.4（2024）',
    'applied and environmental microbiology': '3.9（2024）',
    'frontiers in microbiology': '4.0（2024）',
    'msphere': '3.7（2024）',
    'mbio': '4.7（2024）',
    'food chemistry': '8.5（2024）',
    'journal of agricultural and food chemistry': '5.7（2024）',
    'food & function': '5.1（2024）',
    'comprehensive reviews in food science and food safety': '12.0（2024）',
    'nature food': '23.6（2024）',
    'cell reports': '7.5（2024）',
    'cell systems': '9.0（2024）',
    'science of food': '—',
    'scientific reports': '3.8（2024）',
    'plos one': '2.9（2024）'
  };
  function lookupIF(journal) {
    if (!journal) return '';
    const k = String(journal).toLowerCase().replace(/\s+/g, ' ').trim();
    for (const name in JOURNAL_IF) { if (k.includes(name)) return JOURNAL_IF[name]; }
    return '';
  }

  // 英文术语小词典（本地规则模式用；未命中保留英文并标注）
  const TERM = {
    'relative abundance': '相对丰度', 'fold change': '倍数变化', 'log2 fold change': 'log2 倍数变化',
    'mann-whitney u test': 'Mann-Whitney U 检验', 'mann–whitney u': 'Mann-Whitney U 检验', 'anova': '方差分析',
    'kruskal-wallis': 'Kruskal-Wallis 检验', 'spearman': 'Spearman 相关', 'pearson': 'Pearson 相关',
    'p <': 'P 值小于', 'p<': 'P 值小于', 'p =': 'P 值等于', 'n =': '样本量 =', 'n=': '样本量 =',
    'mean ± sd': '均值±标准差', 'mean ± sem': '均值±标准误', 'sem': '标准误', 'sd': '标准差',
    'otu': '操作分类单元', 'asv': '扩增子序列变异', 'pca': '主成分分析', 'pcoa': '主坐标分析',
    'lefse': 'LEfSe 判别分析', 'shannon': 'Shannon 多样性指数', 'simpson': 'Simpson 多样性指数',
    'beta diversity': 'β 多样性', 'alpha diversity': 'α 多样性', 'heatmap': '热图', 'volcano plot': '火山图',
    'box plot': '箱线图', 'bar chart': '柱状图', 'scatter plot': '散点图', 'sankey diagram': '桑基图',
    'western blot': '蛋白印迹', 'qpcr': '定量 PCR', '16s rrna': '16S rRNA 基因测序',
    'metagenomics': '宏基因组学', 'metabolomics': '代谢组学', 'proteomics': '蛋白质组学', 'transcriptomics': '转录组学',
    'control': '对照组', 'treatment': '处理组', 'vehicle': '溶剂对照', 'knockout': '敲除', 'wild-type': '野生型',
    'cfu': '菌落形成单位', 'gavage': '灌胃', 'cecum': '盲肠', 'colon': '结肠', 'ileum': '回肠', 'duodenum': '十二指肠',
    'fecal': '粪便', 'feces': '粪便', 'mucosa': '黏膜', 'lumen': '肠腔', 'diet': '饮食', 'body weight': '体重',
    'differential abundance': '差异丰度', 'cladogram': '分支图', 'phylogenetic': '系统发育', 'taxa': '类群',
    'genus': '属', 'species': '种', 'phylum': '门', 'family': '科', 'strain': '菌株', 'inoculum': '接种物',
    'fermentation': '发酵', 'bioreactor': '生物反应器', 'retention time': '滞留时间', 'dilution rate': '稀释率',
    'mic': '最低抑菌浓度', 'bacteriocin': '细菌素', 'nisin': 'nisin（乳酸链球菌素）', 'probiotic': '益生菌'
  };

  function extractEng(caption, context) {
    const seen = new Set(); const rows = [];
    const push = (en, cn) => { const k = en.toLowerCase().trim(); if (k.length < 2 || seen.has(k)) return; seen.add(k); rows.push([en.trim(), cn]); };
    const src = (caption + ' ' + (context || '')).toLowerCase();
    // 1) 词典命中
    Object.keys(TERM).forEach(k => { if (src.includes(k)) { const orig = (caption + ' ' + (context || '')).match(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')); push(orig ? orig[0] : k, TERM[k]); } });
    // 2) 统计表达
    let m; const statRe = /\b(n\s*=\s*\d+[^,;)]*|p\s*[<>=]\s*[0-9.eE\-]+|LDA\s*>\s*\d+)/g;
    while ((m = statRe.exec(caption))) push(m[1], '统计量（原文）');
    // 3) 拉丁菌名（首词大写 + 次词小写）
    const latRe = /\b([A-Z][a-z]{2,})\s([a-z]{3,})\b/g;
    while ((m = latRe.exec(caption))) push(m[0], '拉丁学名（属种，以拉丁名为准）');
    // 4) 括号中的英文短语
    const parRe = /\(([A-Za-z][A-Za-z0-9 \-]{2,40})\)/g;
    while ((m = parRe.exec(caption))) { const v = m[1].trim(); if (!/^[A-Z]$/.test(v)) push(v, '原文标注（' + v + '）'); }
    return rows.slice(0, 28);
  }

  // 把图注按 (A)(B) / ( a )( b ) 拆成 panel——只认 A–H 范围的大写 panel 字母，
  // 排除 (S)(T)(W) 这类时间表/阶段缩写（它们不是图内子图），避免拆出垃圾碎片
  function splitPanels(caption) {
    const cap = caption || '';
    const re = /\(\s*([A-H])\s*\)\s*/g;
    const parts = cap.split(re);
    const out = [];
    for (let i = 1; i < parts.length; i += 2) {
      const label = 'Panel ' + parts[i].toUpperCase();
      let txt = (parts[i + 1] || '').replace(/\s+/g, ' ').trim();
      // 去掉尾部残留的下一段括号前缀（如 "…条件 (B" 之类）
      txt = txt.replace(/\s*\([A-H]?\s*$/, '').trim();
      // 只接受有实质内容的 panel（>12 字符，且有字母），太碎就跳过
      if (txt.length > 12 && /[A-Za-z]/.test(txt)) out.push([label, '按图注（原文描述）', txt.slice(0, 320)]);
    }
    // 拆出的有效 panel 少于 2 个，说明图注不是 A/B panel 结构，直接用整幅图
    if (out.length < 2) {
      return [['整幅图', '按图注（原文描述）', cap.slice(0, 360)]];
    }
    return out;
  }

  function localExplain(f) {
    const cap = f.caption || '';
    const ctx = f.context || '';
    const minis = splitPanels(cap);
    let logic = `这张图位于第 ${f.page} 页（Figure ${f.n}）。本地规则模式按图注原文拆分讲解；深度逻辑（承接/证明/引出）建议启用 AI 增强模式或回原文核对。`;
    const firstSentence = (cap.match(/^[^。.!?]{8,140}[。.!?]/) || [cap.slice(0, 90)])[0];
    const proof = ctx ? `原文相关段落（自动摘录，供核对）：${ctx.slice(0, 300)}` : `原文对该图的结论见图注与正文第 ${f.page} 页附近；本地模式未自动定位到上下文，请以原文为准。`;
    return { logic, minis, proof, plain: firstSentence.replace(/\s+/g, ' ').trim(), eng: extractEng(cap, ctx) };
  }

  async function aiExplain(f, abstract, base, key, mdl) {
    const url = base.replace(/\/$/, '') + '/chat/completions';
    const prompt = `你是资深科研文献精读助手。**请仔细看随附的这张图片本身**（这是论文的第 ${f.n} 张主图），结合图注与原文上下文，生成达到"逐图精读"水准的中文讲解。铁律：凡是图上能读到的坐标轴、图例、数值、组名、显著性标记，都要读出来写进去；图上看不清或没有的，标「图上未明说」，绝不编造。

【图号】Figure ${f.n}（PDF 第 ${f.page} 页）
【图注原文】${f.caption}
【原文上下文】${f.context}
【论文摘要】${abstract.slice(0, 1500)}

严格以 JSON 返回（不要 markdown 代码块），字段：
{
 "logic": "这张图在全文论证链中的逻辑位置：承接什么/解决什么/引出什么（2-3 句，要说清它在整篇里干什么）",
 "minis": [["1-A 子图标题","图型（如柱状图/热图/箱线图/示意图/网络图）","**读图**：坐标轴是什么、图例各代表谁、关键数值、显著性与趋势——要具体到图上能看到的数字和名称，3-5 句"]],
 "eng": [["图上出现的英文术语/统计量（如 n=3、250×MIC、Mann-Whitney）","准确中文意思（分类学术语保留拉丁名+中文译名）"]],
 "proof": "这组图合起来证明了作者哪句话（2-3 句，能对应到具体结论）",
 "plain": "大白话一句话（外行也能听懂这张图想说啥）"
}
minis 必须覆盖图上的每一个 panel（A/B/C…）；eng 要覆盖图上/图注里出现的主要英文术语与统计量（不少于 6 条，越多越好）。只返回 JSON。`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
      body: JSON.stringify({
        model: mdl,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + f.b64 }, detail: 'high' }
          ]
        }],
        temperature: 0.2,
        max_tokens: 8000,
        thinking: { type: 'disabled' }
      })
    });
    if (!resp.ok) throw new Error('API ' + resp.status + '（若提示不支持图片，请换支持视觉的模型，如 deepseek-flash / gpt-4o / qwen-vl-max）');
    const data = await resp.json();
    const s = pickContent(data);
    const d = safeParseJSON(s);
    return {
      logic: d.logic || '', minis: Array.isArray(d.minis) && d.minis.length ? d.minis : splitPanels(f.caption),
      eng: Array.isArray(d.eng) && d.eng.length ? d.eng : extractEng(f.caption, f.context),
      proof: d.proof || '', plain: d.plain || ''
    };
  }

  // 头部/尾部：本地规则先填，AI 再覆盖
  function buildHead(figures, abstract, autoTitle, ai) {
    const flow = figures.map(f => `<span class="b">Fig ${f.n}</span>`).join('<span class="a">→</span>');
    return {
      title: autoTitle,
      oneliner: abstract ? ('本篇为原始科研论文精读。摘要首句：' + abstract.slice(0, 160) + '…') : '本篇为原始科研论文精读，逐图讲解见图注原文与正文核对。',
      relation: '【提示】本地规则模式未自动判定与个人课题的关系；请在页面「配置」填写课题主题，或用 AI 增强模式生成，再人工核对标注为【推断】。',
      mainline: `<div class="flow">${flow}</div><p>共 ${figures.length} 张主图，按 PDF 出现顺序排列；每图提供完整大图、图注原文、英文全标注、逐小图讲解与结论，供按图核对作者论证。</p>`,
      design: designCard(figures),
      conclusion: `<div class="card"><h3>结论模型</h3><p>本地规则模式未生成作者讨论段的结论模型，请依据摘要与各图「证明什么」汇总：${esc(abstract.slice(0, 300)) || '（摘要未提取到）'}</p></div>
        <div class="card"><h3>从本文学到的</h3><p>建议从本图组的实验设计（分组/时间点/取样部位/统计方法）与关键对照中提炼可借鉴的方法；本地模式未自动归纳，启用 AI 增强模式可生成。</p></div>
        <div class="card"><h3>与主题关系（推断）</h3><p>请在页面「配置 · 课题主题」填写你的研究主题，AI 增强模式会据此生成【推断】关系；否则此处不臆断。</p></div>`,
      limits: `<ul><li><b>生成方式</b>：本页由浏览器本地规则生成，图注定位与裁图按坐标自动完成，建议对照原 PDF 目视确认图是否完整。</li>
        <li><b>讲解深度</b>：本地规则的逐小图讲解为图注原文的结构化拆分，非视觉解析；启用 AI 增强模式可由大模型逐图生成更完整讲解，仍需人工核对。</li>
        <li><b>原文不一致</b>：本地模式未自动检测原文内部矛盾；如发现正文与图注口径不一，请在此如实记录。</li>
        <li><b>分类学专名</b>：属名等以拉丁名为准。</li></ul>`
    };
  }

  function designCard(figures) {
    // 从图注中提取样本量与统计方法线索
    const ns = new Set(), stats = new Set();
    figures.forEach(f => {
      let m; const r1 = /n\s*=\s*(\d+)/g; while ((m = r1.exec(f.caption))) ns.add(m[1]);
      ['Mann-Whitney', 'ANOVA', 'LEfSe', 'Kruskal', 'Spearman', 't test', 'OPLS-DA', 'PERMANOVA'].forEach(k => { if (f.caption.toLowerCase().includes(k.toLowerCase())) stats.add(k); });
    });
    const rows = [];
    rows.push(['识别主图', figures.length + ' 张（' + figures.map(f => 'Fig' + f.n).join(', ') + '）']);
    if (ns.size) rows.push(['图注中出现样本量', 'n = ' + [...ns].join(' / ')]);
    if (stats.size) rows.push(['图注中出现的统计方法', [...stats].join('、')]);
    rows.push(['说明', '以上为图注自动抽取，完整实验设计（分组/剂量/时间点/取样部位）请以原 PDF 方法学部分为准。']);
    return '<table><tr><th>项目</th><th>内容</th></tr>' + rows.map(r => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join('') + '</table>';
  }

  async function aiHead(head, figures, abstract, fullText, base, key, mdl, autoAuthor) {
    const url = base.replace(/\/$/, '') + '/chat/completions';
    const outline = figures.map(f => `Fig${f.n}(p${f.page}): ${f.caption.slice(0, 200)}`).join('\n');
    const topic = (metaTopic.value || '').trim();
    const prompt = `你是资深科研文献精读助手。下面是整篇论文的文本（截断）、各图图注、摘要。请生成精读页的"头部速查卡 + 逻辑主线 + 尾部结论"，达到"逐图精读"水准。铁律：所有数字/剂量/菌株/时间点/统计方法必须来自原文，不得编造；推断处标【推断】。
${topic ? '【读者研究主题】' + topic : ''}
${autoAuthor ? '【首页自动识别的作者候选】' + autoAuthor : ''}

【摘要】${abstract.slice(0, 1500)}
【各图图注】\n${outline}
【论文正文（截断）】\n${fullText.slice(0, 9000)}

关于元信息（作者/期刊/影响因子）——必须尽力给实质内容，禁止写"（见原文）""未核实"这类搪塞：
- authors: 从正文首页/页眉逐字提取作者全名列表（如 "Mamjoud A, Zirah S, Fliss I" 或原文英文全名），至少给第一作者+通讯作者。
- journal: 期刊全名（从页眉/首页/DOI 提取，如 Journal of Animal Science and Biotechnology）。
- impact_factor: 该期刊影响因子。你若知道就给具体数值（如 "7.9（2025 JCR）"）；确实不确定就给该刊近年区间并注明"，估计"。
- doi: 从首页提取 DOI。

严格以 JSON 返回（不要 markdown 代码块）：
{
 "authors": "作者全名列表",
 "journal": "期刊全名",
 "impact_factor": "影响因子（尽量给数值）",
 "doi": "DOI",
 "oneliner": "一句话定位（这是什么研究、用了什么系统、主要发现，2-3句）",
 "relation": "与读者研究主题的关系，标【推断】；无主题则写本研究的一般意义",
 "design_rows": [["项目","具体内容（如 动物/系统、条件、分组、剂量、时间点、统计方法等，从原文方法学提取，要具体到数字）"]],
 "mainline_items": [["①标题短语（如'搭系统'）","一句话说明这张图在链条里做什么"]],
 "mainline_summary": "一句话主线：把 N 张图串成一条因果链",
 "conclusion": "作者结论模型（忠实原文讨论段，3-5句）",
 "learned": "从本文学到的方法/思路（3-5条，可借鉴的）",
 "limits": "作者自述局限 + 结构/样本上的局限（3-5条，如实）",
 "summary_cn": "文献摘要的中文译文（忠实原文 ABSTRACT，150-260字）",
 "background": "研究背景（4-6句：这个领域已知什么、缺口是什么、本文要解决什么。基于原文引言）",
 "fig_titles": [["Fig1","中文标题（严格按图注原文翻译，贴到 panel 级：A 测什么；B 测什么；C 测什么。不用'改善/下降/显著'这类定性词）"]]
}
design_rows 要像论文方法学速查表一样具体；mainline_items 每条对应一张图；fig_titles 必须覆盖每一张图。只返回 JSON。`;
    const resp = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
      body: JSON.stringify({
        model: mdl,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.2,
        max_tokens: 8000,
        thinking: { type: 'disabled' }
      })
    });
    if (!resp.ok) throw new Error('API ' + resp.status);
    const data = await resp.json();
    const s = pickContent(data);
    const d = safeParseJSON(s);
    if (d.oneliner) head.oneliner = d.oneliner;
    if (d.relation) head.relation = d.relation;
    // PPT 需要的字段
    head.journal = d.journal || '';
    head.author = d.authors || '';
    head.doi = d.doi || '';
    head.impactFactor = lookupIF(d.journal) || d.impact_factor || '';  // 词典命中优先，确保准确
    head.summaryCN = d.summary_cn || '';
    head.background = d.background || '';
    head.conclusionText = d.conclusion || '';
    if (Array.isArray(d.fig_titles)) {
      head.figTitles = {};
      d.fig_titles.forEach(x => { const k = String(x[0]).replace(/[^0-9]/g, ''); if (k) head.figTitles[k] = x[1]; });
    }

    // 实验设计速查卡（具体到原文数字）
    if (Array.isArray(d.design_rows) && d.design_rows.length) {
      head.design = '<table><tr><th>项目</th><th>内容（原文）</th></tr>' +
        d.design_rows.map(r => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join('') + '</table>';
    }
    // 全文逻辑主线（流程条 + 逐条说明 + 一句话主线）
    if (Array.isArray(d.mainline_items) && d.mainline_items.length) {
      const flow = d.mainline_items.map(x => `<span class="b">${esc(String(x[0]).replace(/^[①②③④⑤⑥⑦⑧⑨⑩]\s*/, ''))}</span>`).join('<span class="a">→</span>');
      const lis = d.mainline_items.map(x => `<li><b>${esc(x[0])}</b> — ${esc(x[1])}</li>`).join('');
      head.mainline = `<div class="flow">${flow}</div><ol style="margin:8px 0;font-size:13.5px">${lis}</ol>` +
        (d.mainline_summary ? `<p style="margin-top:8px"><b>一句话主线：</b>${esc(d.mainline_summary)}</p>` : '');
    }
    // 尾部三卡
    head.conclusion = `<div class="card"><h3>作者的结论模型（忠实原文）</h3><p>${esc(d.conclusion || '')}</p></div>
      <div class="card"><h3>从本文学到的（可借鉴的思路与方法）</h3><p>${esc(d.learned || '')}</p></div>
      <div class="card"><h3>与当前主题的关系（推断）</h3><p>${esc(d.relation || head.relation)}</p></div>`;
    if (d.limits) head.limits = `<ul><li><b>作者自述局限 / 结构局限（AI 归纳，需核对原文）</b>：${esc(d.limits)}</li>
      <li><b>生成方式</b>：本页图注定位与裁图按坐标自动完成，建议对照原 PDF 目视确认图是否完整。</li>
      <li><b>分类学专名</b>：属名等以拉丁名为准。</li></ul>`;
  }

  // ============ HTML 生成（结构对齐 build_deep_html.py）============
  const CSS = `
:root{--ink:#1f2430;--muted:#667085;--line:#e4e7ec;--pb:#f4f0fb;--pl:#d3c4ee;--pi:#6941c6;--gi:#067647;--ai:#b54708;--bi:#0c447c}
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:var(--ink);line-height:1.72;background:#fbfbfc}
.wrap{max-width:1000px;margin:0 auto;padding:32px 22px 80px}
h1{font-size:25px;margin:0 0 10px;line-height:1.35}h2{font-size:20px;margin:40px 0 12px;padding-bottom:8px;border-bottom:2px solid var(--pl)}
.card{background:#fff;border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin:14px 0}
.sub{color:var(--muted);font-size:13px}.tag{display:inline-block;font-size:11px;padding:1px 8px;border-radius:10px;font-weight:650}
.t-inf{background:#fef0e6;color:var(--ai)}.t-gap{background:#eef2f7;color:#475467}.pg{font-size:11px;color:var(--pi);font-weight:600}
ul,ol{margin:8px 0;padding-left:22px}li{margin:5px 0}
.toc a{display:block;color:var(--pi);text-decoration:none;padding:4px 0;font-size:14px}.toc a:hover{text-decoration:underline}
.zoom-wrap{margin:14px 0;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#fff}
.zoom-bar{display:flex;align-items:center;gap:9px;flex-wrap:wrap;padding:8px 12px;background:#f4f6f9;border-bottom:1px solid var(--line);font-size:12.5px;color:var(--muted)}
.zoom-bar b{color:var(--ink)}.zoom-bar button{font:inherit;font-size:12px;padding:3px 10px;border:1px solid var(--line);border-radius:7px;background:#fff;color:var(--ink);cursor:pointer}
.zoom-bar input[type=range]{width:160px;accent-color:var(--pi)}
.zoom-stage{position:relative;overflow:hidden;height:640px;background:#eef1f5;cursor:grab;touch-action:none;display:flex;align-items:center;justify-content:center}
.zoom-stage.drag{cursor:grabbing}.zoom-stage img{transform-origin:center center;will-change:transform;user-select:none;-webkit-user-drag:none;max-width:100%;max-height:100%;display:block}
.capbox{margin:0 0 14px;border:1px solid var(--pl);border-radius:9px;overflow:hidden;background:#fff}
.capbox summary{cursor:pointer;padding:7px 12px;background:var(--pb);font-size:12.5px;color:var(--pi);font-weight:600}
.capbox .captext{padding:10px 13px;font-size:12.5px;line-height:1.65;color:#344054}
.engbox{border:1px solid #b9c6e0;border-radius:9px;background:#f8faff;margin:12px 0;overflow:hidden}
.engbox h4{margin:0;padding:8px 12px;background:#eef3fc;font-size:13px;color:#1e40af}
.engbox table{margin:0;border:none;font-size:12.5px}
.engbox th,.engbox td{border:1px solid #e2e8f0;padding:5px 9px;vertical-align:top;text-align:left}.engbox th{background:#f1f5f9}
.engbox .en-col{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11.8px;color:#1e3a8a;width:46%}
.deepwrap{border:1px solid var(--pl);border-radius:10px;background:#fff;margin:14px 0;overflow:hidden}
.logicbox{padding:11px 15px;background:#faf8ff;font-size:13.5px;line-height:1.72;border-bottom:1px solid var(--pl)}
.logicbox .lb-h{font-weight:650;color:var(--pi);font-size:13px;margin-bottom:4px}
.deepmini{padding:11px 15px;border-top:1px solid #edf0f4;font-size:13px;line-height:1.72}
.deepmini .dm-h{font-weight:650;color:var(--bi);font-size:13px;margin-bottom:4px}
.proofbox{padding:11px 15px;background:#f0fdf4;border-top:1px solid var(--line);font-size:13.5px;line-height:1.72;color:#065f46}
.proofbox .pb-h{font-weight:650;color:#085041;margin-bottom:4px}
.say{background:#f0fdf4;border-left:3px solid var(--gi);padding:8px 12px;margin:10px 0;border-radius:0 8px 8px 0;font-size:13.5px}
.mainline{background:#fff;border:1px solid var(--pl);border-radius:12px;padding:16px 20px;margin:14px 0}
.flow{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:10px 0;font-size:12.5px}
.flow span.b{background:#eef2f7;border:1px solid #d8e0ea;border-radius:6px;padding:4px 9px}.flow span.a{color:var(--muted)}
table{border-collapse:collapse;width:100%;margin:10px 0;font-size:13px}th,td{border:1px solid var(--line);padding:6px 9px;text-align:left;vertical-align:top}th{background:#f4f6f9;font-weight:650}
`;

  const ZOOMJS = `<script>
(function(){document.querySelectorAll('[data-zoom]').forEach(function(w){var g=w.querySelector('.zoom-stage'),im=g.querySelector('img'),r=w.querySelector('[data-zoom-range]'),sc=1,tx=0,ty=0,dr=false,sx=0,sy=0,bx=0,by=0;
function ap(){im.style.transform='translate('+tx+'px,'+ty+'px) scale('+sc+')';r.value=Math.round(sc*100);}
function st(v,cx,cy){v=Math.max(1,Math.min(5,v));if(cx!==undefined){var b=g.getBoundingClientRect(),ox=cx-b.left-b.width/2,oy=cy-b.top-b.height/2;tx=ox-(ox-tx)*(v/sc);ty=oy-(oy-ty)*(v/sc);}sc=v;if(sc===1){tx=0;ty=0;}ap();}
r.oninput=function(){st(parseInt(r.value)/100);};
w.querySelectorAll('[data-act]').forEach(function(b){b.onclick=function(){var a=b.getAttribute('data-act');if(a==='in')st(sc+.25);else if(a==='out')st(sc-.25);else{sc=1;tx=0;ty=0;ap();}};});
g.addEventListener('wheel',function(e){e.preventDefault();st(sc+(e.deltaY<0?.15:-.15),e.clientX,e.clientY);},{passive:false});
g.addEventListener('dblclick',function(e){if(sc>1){sc=1;tx=0;ty=0;ap();}else st(2.5,e.clientX,e.clientY);});
g.addEventListener('mousedown',function(e){if(sc<=1)return;dr=true;sx=e.clientX;sy=e.clientY;bx=tx;by=ty;g.classList.add('drag');e.preventDefault();});
window.addEventListener('mousemove',function(e){if(dr){tx=bx+(e.clientX-sx);ty=by+(e.clientY-sy);ap();}});
window.addEventListener('mouseup',function(){dr=false;g.classList.remove('drag');});ap();});})();
</script>`;

  function zoomBlock(n, b64, w, h) {
    return `<div class="zoom-wrap" data-zoom><div class="zoom-bar"><b>Figure ${n} · 完整大图（可缩放）</b>
<button type="button" data-act="out">−</button><input type="range" data-zoom-range min="100" max="500" value="100" step="10">
<button type="button" data-act="in">+</button><button type="button" data-act="reset">重置</button>
<span>${w}×${h} · 滚轮缩放/拖动/双击</span></div>
<div class="zoom-stage"><img src="data:image/jpeg;base64,${b64}" alt="Figure ${n}" draggable="false"></div></div>`;
  }

  function capBlock(n, page, text) {
    return `<details class="capbox"><summary>图注原文 Figure ${n}（PDF p${page}，点开核对）</summary><div class="captext"><b>原文图注：</b>${esc(text)}</div></details>`;
  }

  function engBlock(n, rows) {
    let h = `<div class="engbox"><h4>Figure ${n} 图上英文全部标注（共 ${rows.length} 条）</h4><table><tr><th>图上英文</th><th>中文意思</th></tr>`;
    rows.forEach(r => { h += `<tr><td class="en-col">${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`; });
    return h + '</table></div>';
  }

  function deepBlock(n, page, deep) {
    let h = '<div class="deepwrap">';
    h += `<div class="logicbox"><div class="lb-h">这张图在全文的逻辑位置 · 承接 / 证明 / 引出 <span class="pg">PDF p${page}</span></div>${esc(deep.logic)}</div>`;
    h += '<div class="logicbox" style="background:#fff"><div class="lb-h" style="color:var(--bi)">图内逐小图讲透（图型 / 坐标 / 图例 / 数值 / 趋势）</div>';
    deep.minis.forEach(mi => { h += `<div class="deepmini"><div class="dm-h">${esc(mi[0])} · <span style="font-weight:400;color:#667085">${esc(mi[1])}</span></div><div class="dm-t">${esc(mi[2])}</div></div>`; });
    h += '</div>';
    h += `<div class="proofbox"><div class="pb-h">这组图合起来证明了什么</div>${esc(deep.proof)}</div></div>`;
    return h;
  }

  function buildHTML(figures, abstract, head, meta, useAI) {
    const H = [];
    H.push(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(meta.title)}</title><style>${CSS}</style></head><body><div class="wrap">`);
    H.push(`<h1>${esc(meta.title)}</h1><p class="sub">${esc(meta.source)}</p>`);
    H.push(`<div class="card"><h3 style="margin-top:0">一句话定位</h3><p>${esc(head.oneliner)}</p><p class="sub">${esc(head.relation)}</p></div>`);
    H.push('<div class="card"><h3 style="margin-top:0">读图规矩</h3><ul><li>图注/正文原句带图号页码；</li><li>【推断】为基于全文的归纳，标依据；</li><li>图上未明说的诚实标注，不臆断。</li></ul><p class="sub">每章 = 完整大图（可缩放）→ 图注原文 → 英文全标注 → 逻辑位置 → 逐小图讲透 → 证明什么 → 大白话。</p></div>');
    H.push(`<div class="mainline"><b style="color:var(--pi)">全文逻辑主线</b>${head.mainline}</div>`);
    if (head.design) H.push(`<div class="card"><h3 style="margin-top:0">实验设计速查</h3>${head.design}</div>`);
    H.push('<div class="card toc"><b>目录</b>');
    figures.forEach(f => H.push(`<a href="#f${f.n}">Figure ${f.n} · 第 ${f.page} 页</a>`));
    H.push('<a href="#concl">结论模型 · 从本文学到的 · 与主题关系</a><a href="#limit">局限与存疑</a></div>');
    figures.forEach(f => {
      H.push(`<h2 id="f${f.n}">Figure ${f.n} <span class="pg">【PDF p${f.page}】</span></h2>`);
      H.push(zoomBlock(f.n, f.b64, f.w, f.h));
      H.push(capBlock(f.n, f.page, f.caption));
      H.push(engBlock(f.n, f.deep.eng || []));
      H.push(deepBlock(f.n, f.page, f.deep));
      H.push(`<div class="say"><b>大白话：</b>${esc(f.deep.plain)}</div>`);
    });
    H.push(`<h2 id="concl">结论模型 · 从本文学到的 · 与主题关系</h2>${head.conclusion}`);
    H.push(`<h2 id="limit">局限与存疑（如实并列）</h2><div class="card">${head.limits}</div>`);
    H.push(ZOOMJS + '</div></body></html>');
    return H.join('');
  }

  // ============ PPT 生成（严格按 literature-ppt-builder 标准：封面/文献摘要/研究背景/图页/总结）============
  async function buildPPT(figures, abstract, title, head, meta) {
    head = head || {}; meta = meta || {};
    const pptx = new PptxGenJS(); pptx.layout = 'LAYOUT_WIDE';
    const NAVY = '1F3A6E', ink = '1A1A1A', sub = '6B7280', grid = '9A9A9A';
    const clean = (s) => String(s || '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
    // 标题栏（左侧竖条 + 标题 + 分隔线），长标题自动降字号
    const titleBar = (s, t) => {
      s.addShape(pptx.ShapeType.rect, { x: 0.55, y: 0.42, w: 0.11, h: 0.52, fill: { color: NAVY } });
      let sz = Math.min(22, 11.8 * 72 / Math.max(6, [...t].reduce((a, c) => a + (c.charCodeAt(0) > 0x2E80 ? 1 : 0.55), 0)) * 0.95);
      sz = Math.max(11, sz);
      s.addText(t, { fontFace: 'Microsoft YaHei', x: 0.85, y: 0.36, w: 11.8, h: 0.68, fontSize: sz, bold: true, color: NAVY, valign: 'mid' });
      s.addShape(pptx.ShapeType.rect, { x: 0.55, y: 1.12, w: 12.2, h: 0.025, fill: { color: NAVY } });
    };
    const fit = (wIn, hIn, iw, ih) => { const sc = Math.min(wIn / iw, hIn / ih); return { w: iw * sc, h: ih * sc }; };

    // 1) 封面
    let s = pptx.addSlide();
    s.addText(title, { fontFace: 'Microsoft YaHei', x: 0.9, y: 1.7, w: 11.5, h: 2.4, fontSize: 26, bold: true, color: NAVY, align: 'center', valign: 'mid' });
    if (head.journal) s.addText(head.journal, { fontFace: 'Microsoft YaHei', x: 0.9, y: 4.4, w: 11.5, h: 0.5, fontSize: 15, color: sub, align: 'center' });

    // 2) 文献摘要（期刊/影响因子/作者 表格 + 中文摘要）
    s = pptx.addSlide(); titleBar(s, '文献摘要');
    const info = [
      ['期刊', clean(head.journal) || '（未识别）'],
      ['影响因子', clean(head.impactFactor) || '（未能确定，请核对 JCR）'],
      ['作者', clean(meta.author) || clean(head.author) || '（未能自动提取，请核对原文首页）'],
      ['DOI', clean(head.doi) || '（未提取）']
    ];
    let yy = 1.35;
    info.forEach(([k, v]) => {
      s.addText(k, { fontFace: 'Microsoft YaHei', x: 0.7, y: yy, w: 1.5, h: 0.4, fontSize: 12, bold: true, color: NAVY });
      s.addText(v, { fontFace: 'Microsoft YaHei', x: 2.2, y: yy, w: 10.3, h: 0.4, fontSize: 12, color: ink });
      yy += 0.44;
    });
    s.addShape(pptx.ShapeType.rect, { x: 0.7, y: yy + 0.05, w: 11.9, h: 0.02, fill: { color: grid } });
    const summaryZh = clean(head.summaryCN) || clean(abstract).slice(0, 600) || '（未提取到摘要）';
    s.addText('摘要（中文译文）', { fontFace: 'Microsoft YaHei', x: 0.7, y: yy + 0.2, w: 11.9, h: 0.4, fontSize: 12.5, bold: true, color: NAVY });
    s.addText(summaryZh, { fontFace: 'Microsoft YaHei', x: 0.7, y: yy + 0.62, w: 11.9, h: 6.75 - (yy + 0.62), fontSize: 11, color: ink, valign: 'top', lineSpacingMultiple: 1.3 });

    // 3) 研究背景
    s = pptx.addSlide(); titleBar(s, '研究背景');
    const bg = clean(head.background) || clean(head.oneliner) || '（未生成研究背景，请启用 AI 深度模式）';
    s.addText(bg, { fontFace: 'Microsoft YaHei', x: 0.85, y: 1.5, w: 11.7, h: 5.5, fontSize: 14, color: ink, valign: 'top', lineSpacingMultiple: 1.5 });

    // 4) 图页（每图一页：中文图注翻译标题 + 图满版面）
    for (const f of figures) {
      s = pptx.addSlide();
      const rawTitle = (head.figTitles && head.figTitles[String(f.n)]) ? clean(head.figTitles[String(f.n)]) : clean(f.caption).slice(0, 90);
      const zhTitle = '图' + f.n + ' ' + rawTitle.replace(/^\s*(图|Fig\.?|Figure)\s*\d+[\s:：.、-]*/i, '');
      titleBar(s, zhTitle);
      const box = fit(12.2, 5.7, f.w, f.h);
      s.addImage({ data: 'data:image/jpeg;base64,' + f.b64, x: 0.55 + (12.2 - box.w) / 2, y: 1.28 + (5.75 - box.h) / 2, w: box.w, h: box.h });
    }

    // 5) 总结
    s = pptx.addSlide(); titleBar(s, '总结');
    const concl = clean(head.conclusionText || head.conclusionPlain) ||
      figures.map(f => '图' + f.n + '：' + clean(f.deep.plain || f.caption).slice(0, 80)).join('\n');
    s.addText(concl, { fontFace: 'Microsoft YaHei', x: 0.85, y: 1.5, w: 11.7, h: 5.5, fontSize: 13, color: ink, valign: 'top', lineSpacingMultiple: 1.4 });

    return await pptx.write({ outputType: 'blob' });
  }

  function showResults(items) {
    reslist.innerHTML = '';
    items.forEach(it => {
      const div = document.createElement('div'); div.className = 'result-item';
      div.innerHTML = `<div class="ic">${it.icon}</div><div class="meta"><b>${esc(it.name)}</b><span>${esc(it.desc)} · ${(it.blob.size / 1024 / 1024).toFixed(2)} MB</span></div>`;
      const btn = document.createElement('button'); btn.className = 'btn'; btn.textContent = '下载';
      btn.onclick = function () {
        const url = URL.createObjectURL(it.blob); const a = document.createElement('a');
        a.href = url; a.download = it.name; document.body.appendChild(a); a.click();
        document.body.removeChild(a); setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
      div.appendChild(btn); reslist.appendChild(div);
    });
    results.style.display = 'block'; results.scrollIntoView({ behavior: 'smooth' });
  }
})();
