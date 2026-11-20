'use strict';

/**
 * Notebook Cell Notifier —— cell 完成提醒
 *
 * 两个能力：
 *  1) 运行中：窗口底部状态栏实时显示已用时（每 0.5 秒刷新，格式 12.3s / 3:42 / 1:05:23）
 *  2) 结束：弹一条通知，带成功/失败与耗时，可点"跳转"回到该 cell
 *
 * 为什么两套信号：
 *  - 开始：NotebookCell.executionSummary.timing 只在 startTime 与 endTime **都有值** 时才生成，
 *          运行中根本拿不到（Positron 的映射函数对只有 runStartTime 的情况返回 undefined）。
 *          所以开始要用 positron.runtime.onDidExecuteCode 事件。
 *  - 结束：结束时 timing 里 startTime/endTime 齐全，用它算精确耗时、定位具体 cell。
 *
 * 双兼容（v0.2.0）：
 *  - Positron：positron.runtime.onDidExecuteCode 起表 + positron.notebooks.getCells 读状态（原路径）
 *  - 标准 VS Code + Jupyter：vscode.notebooks.onDidChangeNotebookCellExecutionState 起表/收表，
 *    用 executionSummary.timing / success 读状态；此项在标准 Jupyter 内核会正常写入。
 *  两条路径按环境自动切换（能否 require('positron')），互不干扰。
 *
 * 日志：~/.positron/notebook-cell-notifier.log（标准 VS Code 下写到 ~/.notebook-cell-notifier/notebook-cell-notifier.log）
 */

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');

// 日志目录：Positron 下沿用 ~/.positron；标准 VS Code 下改到 ~/.notebook-cell-notifier，避免污染 .positron
const IS_POSITRON = (function () {
  try {
    require('positron');
    return true;
  } catch (e) {
    return false;
  }
})();
const LOG_DIR = path.join(os.homedir(), IS_POSITRON ? '.positron' : '.notebook-cell-notifier');
try {
  fs.mkdirSync(LOG_DIR, { recursive: true });
} catch (e) {
  /* ignore */
}
const LOG_FILE = path.join(LOG_DIR, 'notebook-cell-notifier.log');

function log() {
  const parts = [];
  for (let i = 0; i < arguments.length; i++) {
    const a = arguments[i];
    parts.push(typeof a === 'string' ? a : JSON.stringify(a));
  }
  try {
    fs.appendFileSync(LOG_FILE, '[' + new Date().toISOString() + '] ' + parts.join(' ') + '\n');
  } catch (e) {
    /* 日志失败不影响主流程 */
  }
}

let statusItem = null;
let timerHandle = null;
let primed = false;
let positronApi = null;

// 正在执行的 cell：key = cell.document.uri.toString()
const runningCells = new Map();
// 已见过的结束时间：key = cell.document.uri.toString()
const seenEnd = new Map();

function conf() {
  const c = vscode.workspace.getConfiguration('notebookCellNotifier');
  return {
    enabled: c.get('enabled', true),
    showTimer: c.get('showTimer', true),
    notifyOnSuccess: c.get('notifyOnSuccess', true),
    notifyOnFailure: c.get('notifyOnFailure', true),
    minDurationSeconds: c.get('minDurationSeconds', 0)
  };
}

/** 从 cell 输出里捞最后一条有内容的行（用于把报错原文放进通知里） */
function lastErrorLine(nb, index) {
  try {
    const cell = nb.cellAt(index);
    const outs = (cell && cell.outputs) || [];
    for (let i = outs.length - 1; i >= 0; i--) {
      const items = outs[i].items || [];
      for (let k = items.length - 1; k >= 0; k--) {
        let t = '';
        try {
          t = Buffer.from(items[k].data).toString('utf8');
        } catch (e) {
          continue;
        }
        t = t.replace(/\u001b\[[0-9;]*m/g, '');
        const clean = t
          .split('\n')
          .map(function (s) {
            return s.trim();
          })
          .filter(function (s) {
            if (!s) return false;
            if (/^[}{)(\[\];,.\s]+$/.test(s)) return false; // 只有括号/标点
            if (/^[!\s]*$/.test(s)) return false;
            if (s === 'Error:' || s === '错误:') return false;
            return true;
          });
        if (!clean.length) continue;
        // 优先取含报错关键词的一行，否则取最后一行
        const keyed = clean.filter(function (s) {
          return /(Error|错误|找不到|不存在|无法|缺少|cannot|not found|undefined)/i.test(s);
        });
        const last = keyed.length ? keyed[keyed.length - 1] : clean[clean.length - 1];
        return last.length > 110 ? last.slice(0, 110) + '…' : last;
      }
    }
  } catch (e) {
    /* 取不到就算了 */
  }
  return '';
}

function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

function fmtDuration(ms) {
  let v = ms;
  if (!isFinite(v) || v < 0) v = 0;
  const totalSec = v / 1000;
  if (totalSec < 60) return totalSec.toFixed(1) + 's';
  const s = Math.floor(totalSec % 60);
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  if (h > 0) return h + ':' + pad2(m) + ':' + pad2(s);
  return m + ':' + pad2(s);
}

function cellKey(cell) {
  try {
    return cell.document.uri.toString();
  } catch (e) {
    return null;
  }
}

function findByCellUri(uriStr) {
  const docs = vscode.workspace.notebookDocuments || [];
  for (let d = 0; d < docs.length; d++) {
    const nb = docs[d];
    let count = 0;
    try {
      count = nb.cellCount;
    } catch (e) {
      continue;
    }
    for (let i = 0; i < count; i++) {
      let cell = null;
      try {
        cell = nb.cellAt(i);
      } catch (e) {
        continue;
      }
      if (!cell) continue;
      const k = cellKey(cell);
      if (k === uriStr) return { nb: nb, index: i, cell: cell };
    }
  }
  return null;
}

/**
 * 扫一遍所有打开的 notebook。
 *
 * 主数据源：positron.notebooks.getCells(uri)，每个 cell 带
 *   executionStatus（running / pending / idle）、lastExecutionDuration、lastRunEndTime、lastRunSuccess
 * 这套信息比 vscode 的 executionSummary.timing 完整 —— 后者只有 start/end 都齐了才有值，
 * 运行中拿不到，所以不能用来做实时计时。
 *
 * 回退：若 positron API 不可用，退回 reading vscode 的 executionSummary.timing（只能做完成通知）。
 *
 * 返回运行中的 cell 数。
 */
async function scan() {
  const cfg = conf();
  const docs = vscode.workspace.notebookDocuments || [];

  for (let d = 0; d < docs.length; d++) {
    const nb = docs[d];
    let infos = null;

    if (positronApi && positronApi.notebooks && positronApi.notebooks.getCells) {
      try {
        infos = await positronApi.notebooks.getCells(nb.uri.toString());
      } catch (e) {
        log('getCells failed:', String(e && e.message));
      }
    }

    if (Array.isArray(infos)) {
      for (let i = 0; i < infos.length; i++) {
        const c = infos[i];
        if (!c || c.type !== 'code') continue;
        const key = c.id ? c.id : nb.uri.toString() + '#' + c.index;

        const st = c.executionStatus;
        const isRunning = st === 'running' || st === 'pending';

        if (isRunning) {
          const prev = runningCells.get(key);
          if (prev) {
            prev.index = c.index;
          } else {
            runningCells.set(key, { start: Date.now(), index: c.index, nbUri: nb.uri.toString() });
          }
          continue;
        }

        runningCells.delete(key);

        const end = c.lastRunEndTime;
        if (typeof end !== 'number') continue;
        const prevEnd = seenEnd.get(key);
        if (prevEnd === end) continue;
        seenEnd.set(key, end);

        if (!primed) continue; // 首轮只建基线
        const durMs = typeof c.lastExecutionDuration === 'number' ? c.lastExecutionDuration : 0;
        const failed = c.lastRunSuccess === false;
        // 失败不受耗时门槛限制：只要开了开关就提示
        const gate = failed
          ? cfg.notifyOnFailure
          : cfg.notifyOnSuccess && durMs >= cfg.minDurationSeconds * 1000;
        if (cfg.enabled && gate) {
          notifyDone(nb, c.index, durMs, c.lastRunSuccess);
        }
      }
    } else {
      // 回退：只用 vscode 的 timing（结束才有值）
      let count = 0;
      try {
        count = nb.cellCount;
      } catch (e) {
        continue;
      }
      for (let i = 0; i < count; i++) {
        let cell = null;
        try {
          cell = nb.cellAt(i);
        } catch (e) {
          continue;
        }
        if (!cell || cell.kind !== vscode.NotebookCellKind.Code) continue;
        const sum = cell.executionSummary;
        const t = sum ? sum.timing : undefined;
        if (!t || typeof t.startTime !== 'number' || typeof t.endTime !== 'number') continue;
        const key = cellKey(cell);
        if (!key) continue;
        const prev = seenEnd.get(key);
        if (primed && prev !== t.endTime) {
          const durMs = t.endTime - t.startTime;
          runningCells.delete(key);
          const failed = sum && sum.success === false;
          const gate = failed
            ? cfg.notifyOnFailure
            : cfg.notifyOnSuccess && durMs >= cfg.minDurationSeconds * 1000;
          if (cfg.enabled && gate) {
            notifyDone(nb, i, durMs, sum ? sum.success : undefined);
          }
        }
        seenEnd.set(key, t.endTime);
      }
    }
  }

  primed = true;
  render();
  return runningCells.size;
}

function render() {
  const cfg = conf();
  if (!statusItem) return;
  if (!cfg.enabled || !cfg.showTimer || runningCells.size === 0) {
    statusItem.hide();
    return;
  }
  const now = Date.now();
  let earliest = null;
  const it = runningCells.values();
  let n = it.next();
  while (!n.done) {
    if (!earliest || n.value.start < earliest.start) earliest = n.value;
    n = it.next();
  }
  if (runningCells.size === 1) {
    const idx = earliest.index;
    const who = typeof idx === 'number' ? 'cell ' + (idx + 1) : 'cell';
    statusItem.text = '$(sync~spin) ' + who + ' · ' + fmtDuration(now - earliest.start);
    statusItem.tooltip = '正在运行 ' + who + '，点击跳转';
  } else {
    statusItem.text = '$(sync~spin) ' + runningCells.size + ' 个 cell · ' + fmtDuration(now - earliest.start);
    statusItem.tooltip = '有 ' + runningCells.size + ' 个 cell 在运行，点击跳转';
  }
  statusItem.command = 'notebookCellNotifier.focusRunning';
  statusItem.show();
}

function notifyDone(nb, index, durMs, success) {
  const dur = fmtDuration(durMs);
  const ok = success !== false;
  const who = 'cell ' + (index + 1);
  log('notify', nb.uri.fsPath, 'cell=' + index, 'ms=' + Math.round(durMs), 'success=' + success);
  if (ok) {
    vscode.window
      .showInformationMessage('✅ ' + who + ' 完成 · ' + dur, '跳转')
      .then(function (sel) {
        if (sel === '跳转') jumpTo(nb, index);
      }, function () {});
    return;
  }

  // 失败：红色错误窗，不自动消失，并带上最后一行报错原文
  const tail = lastErrorLine(nb, index);
  log('notify-failed', 'cell=' + index, 'tail=' + tail);
  const msg = '❌ ' + who + ' 执行失败 · ' + dur + (tail ? '  —  ' + tail : '');
  vscode.window.showErrorMessage(msg, '跳转', '复制报错').then(function (sel) {
    if (sel === '跳转') jumpTo(nb, index);
    else if (sel === '复制报错' && tail) vscode.env.clipboard.writeText(tail);
  }, function () {});
}

async function jumpTo(nb, index) {
  try {
    await vscode.window.showNotebookDocument(nb, {
      selections: [new vscode.NotebookRange(index, index + 1)]
    });
  } catch (e) {
    log('jumpTo failed:', String(e && e.message));
  }
}

/** positron.runtime.onDidExecuteCode 的回调：记录开始时刻 */
function onExecute(evt) {
  try {
    const attr = evt ? evt.attribution : undefined;
    const meta = attr ? attr.metadata : undefined;
    const cellMeta = meta ? meta.cell : undefined;
    const uriStr = cellMeta && cellMeta.uri ? cellMeta.uri.toString() : null;
    log(
      'execute-event',
      'mode=' + (evt && evt.mode),
      'lang=' + (evt && evt.languageId),
      'cellUri=' + uriStr,
      'codeLen=' + (evt && evt.code ? String(evt.code).length : 0)
    );
    if (!uriStr) return;

    const hit = findByCellUri(uriStr);
    runningCells.set(uriStr, {
      start: Date.now(),
      index: hit ? hit.index : null,
      nbUri: hit ? hit.nb.uri.toString() : null
    });
    render();
    schedule(120);
  } catch (e) {
    log('onExecute error:', String(e && e.message));
  }
}

function firstRunning() {
  const it = runningCells.values();
  let n = it.next();
  while (!n.done) {
    if (n.value.nbUri) {
      const docs = vscode.workspace.notebookDocuments || [];
      for (let d = 0; d < docs.length; d++) {
        if (docs[d].uri.toString() === n.value.nbUri) {
          return { nb: docs[d], index: n.value.index };
        }
      }
    }
    n = it.next();
  }
  return null;
}

function diagnose() {
  const lines = [];
  const docs = vscode.workspace.notebookDocuments || [];
  lines.push('notebookDocuments=' + docs.length + ' runningCells=' + runningCells.size);
  for (let d = 0; d < docs.length; d++) {
    const nb = docs[d];
    lines.push('notebook ' + nb.uri.toString() + ' cells=' + nb.cellCount);
    for (let i = 0; i < nb.cellCount; i++) {
      let cell = null;
      try {
        cell = nb.cellAt(i);
      } catch (e) {
        continue;
      }
      if (!cell || cell.kind !== vscode.NotebookCellKind.Code) continue;
      const sum = cell.executionSummary;
      const t = sum ? sum.timing : undefined;
      const k = cellKey(cell);
      if (!t) {
        lines.push('  cell ' + i + ' no-timing success=' + (sum ? sum.success : '-') + ' uri=' + (k || '-'));
      } else {
        lines.push(
          '  cell ' + i +
          ' start=' + t.startTime +
          ' end=' + t.endTime +
          ' success=' + sum.success +
          ' order=' + sum.executionOrder +
          ' uri=' + (k || '-')
        );
      }
    }
  }
  const text = lines.join('\n');
  log('diagnose >>>\n' + text + '\n<<< diagnose');
  vscode.window.showInformationMessage('Notebook Cell Notifier 诊断写入日志：' + lines.length + ' 行');
  return text;
}

function dumpObj(prefix, obj, depth, out) {
  if (depth < 0 || !obj) return;
  let keys = [];
  try {
    keys = Object.keys(obj);
  } catch (e) {
    return;
  }
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    let v;
    try {
      v = obj[k];
    } catch (e) {
      continue;
    }
    const t = typeof v;
    if (t === 'function') {
      out.push(prefix + '.' + k + '()');
      continue;
    }
    if (t === 'object' && v !== null) {
      out.push(prefix + '.' + k + ' (object)');
      if (depth > 0) dumpObj(prefix + '.' + k, v, depth - 1, out);
    } else {
      out.push(prefix + '.' + k + ' = ' + String(v).slice(0, 60));
    }
  }
}

function apiDump() {
  const out = [];
  try {
    const p = require('positron');
    out.push('positron.version=' + p.version);
    dumpObj('positron', p, 2, out);
  } catch (e) {
    out.push('require("positron") failed: ' + String(e && e.message));
  }
  const text = out.join('\n');
  log('apiDump >>>\n' + text + '\n<<< apiDump');
  return text;
}

function schedule(delay) {
  if (timerHandle) clearTimeout(timerHandle);
  timerHandle = setTimeout(tick, delay);
}

async function testRun(arg) {
  const index = Array.isArray(arg) ? arg[0] : arg;
  const out = [];
  try {
    const p = require('positron');
    const docs = vscode.workspace.notebookDocuments || [];
    if (!docs.length) {
      out.push('no notebook open');
      return out.join('\n');
    }
    const nb = docs[0];

    let ctx = null;
    try {
      ctx = await p.notebooks.getContext();
      out.push('context keys=' + Object.keys(ctx || {}).join(','));
      out.push('context=' + JSON.stringify(ctx).slice(0, 600));
    } catch (e) {
      out.push('getContext failed: ' + String(e && e.message));
    }

    const uriCandidates = [];
    if (ctx) {
      if (ctx.uri !== undefined) uriCandidates.push(ctx.uri);
      if (ctx.notebookUri !== undefined) uriCandidates.push(ctx.notebookUri);
      if (ctx.notebook && ctx.notebook.uri !== undefined) uriCandidates.push(ctx.notebook.uri);
    }
    uriCandidates.push(nb.uri, nb.uri.toString(), nb.uri.fsPath);

    let cells = null;
    let usedUri = null;
    for (let i = 0; i < uriCandidates.length; i++) {
      const cand = uriCandidates[i];
      try {
        const got = await p.notebooks.getCells(cand);
        cells = got;
        usedUri = cand;
        out.push('getCells OK with candidate #' + i + ' type=' + typeof cand);
        break;
      } catch (e) {
        out.push('candidate #' + i + ' (' + typeof cand + ') failed: ' + String(e && e.message));
      }
    }

    if (!cells) {
      out.push('all uri candidates failed');
    } else {
      out.push('cells type=' + (Array.isArray(cells) ? 'array len ' + cells.length : typeof cells));
      if (Array.isArray(cells) && cells.length) {
        out.push('cell0 keys=' + Object.keys(cells[0]).join(','));
        out.push('cell0=' + JSON.stringify(cells[0]).slice(0, 400));
      }
      const target = Array.isArray(cells) ? cells[index] : null;
      out.push('target=' + JSON.stringify(target).slice(0, 300));
      if (target && target.id !== undefined) {
        const r = await p.notebooks.runCells(usedUri, [index]);
        out.push('runCells ok, result=' + JSON.stringify(r).slice(0, 200));
      } else {
        out.push('no id on target; skipped run');
      }
    }
  } catch (e) {
    out.push('testRun error: ' + String(e && e.message));
  }
  const text = out.join('\n');
  log('testRun >>>\n' + text + '\n<<< testRun');
  return text;
}

const TEST_MARK = 'Notebook Cell Notifier 失败提示自检';

/** 自检用：在末尾追加一个必定报错的 cell 并运行，验证失败提示链路 */
async function testFail() {
  const out = [];
  try {
    const p = require('positron');
    const docs = vscode.workspace.notebookDocuments || [];
    if (!docs.length) return 'no notebook open';
    const nb = docs[0];
    const uri = nb.uri.toString();
    const before = nb.cellCount;
    const idx = before;
    const content = '# ' + TEST_MARK + '\nstop("notebook-cell-notifier failure test")';
    out.push('before=' + before + ' targetIdx=' + idx);
    out.push('addCell.length=' + (p.notebooks.addCell ? p.notebooks.addCell.length : 'n/a'));

    const shapes = [
      function () { return p.notebooks.addCell(uri, { index: idx, type: 'code', content: content }); },
      function () { return p.notebooks.addCell(uri, { index: idx, kind: 'code', text: content }); },
      function () { return p.notebooks.addCell(uri, { type: 'code', content: content, index: idx }); },
      function () { return p.notebooks.addCell(uri, idx, 'code', content); },
      function () { return p.notebooks.addCell(uri, { code: content }); }
    ];
    for (let i = 0; i < shapes.length; i++) {
      try {
        const r = await shapes[i]();
        out.push('shape#' + i + ' ok -> ' + String(JSON.stringify(r) || r).slice(0, 160));
        break;
      } catch (e) {
        out.push('shape#' + i + ' failed: ' + String(e && e.message));
      }
    }
    await new Promise(function (r) { setTimeout(r, 800); });
    out.push('after=' + nb.cellCount);
    if (nb.cellCount <= before) {
      out.push('cell 未追加成功，请把日志发我');
    } else {
      const cells = await p.notebooks.getCells(uri);
      const added = cells[cells.length - 1];
      out.push('added cell = ' + JSON.stringify(added).slice(0, 240));
      const runIdx = typeof added.index === 'number' ? added.index : cells.length - 1;
      const r = await p.notebooks.runCells(uri, [added.id !== undefined ? added.id : runIdx]);
      out.push('runCells -> ' + String(JSON.stringify(r) || r).slice(0, 160));
    }
  } catch (e) {
    out.push('testFail error: ' + String(e && e.message));
  }
  const text = out.join('\n');
  log('testFail >>>\n' + text + '\n<<< testFail');
  return text;
}

/** 清掉自检留下的临时 cell */
async function testClean() {
  const out = [];
  try {
    const p = require('positron');
    const docs = vscode.workspace.notebookDocuments || [];
    if (!docs.length) return 'no notebook open';
    const nb = docs[0];
    const uri = nb.uri.toString();
    let count = nb.cellCount;
    for (let i = count - 1; i >= 0; i--) {
      let src = '';
      try {
        src = nb.cellAt(i).document.getText();
      } catch (e) {
        continue;
      }
      if (src.indexOf(TEST_MARK) < 0) continue;
      let done = false;
      const idx = i;
      const shapes = [
        function () { return p.notebooks.deleteCell(uri, idx); },
        function () { return p.notebooks.deleteCell(uri, [idx]); },
        function () { return p.notebooks.deleteCells(uri, [idx]); }
      ];
      for (let k = 0; k < shapes.length && !done; k++) {
        try {
          await shapes[k]();
          done = true;
          out.push('deleted cell ' + idx + ' with shape#' + k);
        } catch (e) {
          out.push('del shape#' + k + ' failed: ' + String(e && e.message));
        }
      }
    }
    out.push('remaining cells=' + nb.cellCount);
  } catch (e) {
    out.push('testClean error: ' + String(e && e.message));
  }
  const text = out.join('\n');
  log('testClean >>>\n' + text + '\n<<< testClean');
  return text;
}

async function tick() {
  let n = 0;
  try {
    n = await scan();
  } catch (e) {
    log('tick error:', String(e && e.message));
  }
  schedule(n > 0 ? 500 : 1500);
}

function activate(context) {
  log('activate: ' + (vscode.version || '?'));

  statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  context.subscriptions.push(statusItem);

  context.subscriptions.push(
    vscode.commands.registerCommand('notebookCellNotifier.focusRunning', function () {
      const r = firstRunning();
      if (r) jumpTo(r.nb, r.index);
    })
  );
  context.subscriptions.push(
    vscode.commands.registerCommand('notebookCellNotifier.diagnose', function () {
      return diagnose();
    })
  );
  context.subscriptions.push(
    vscode.commands.registerCommand('notebookCellNotifier.apiDump', function () {
      return apiDump();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('notebookCellNotifier.testRun', function (arg) {
      return testRun(arg);
    })
  );
  context.subscriptions.push(
    vscode.commands.registerCommand('notebookCellNotifier.testFail', function () {
      return testFail();
    })
  );
  context.subscriptions.push(
    vscode.commands.registerCommand('notebookCellNotifier.testClean', function () {
      return testClean();
    })
  );

  // 开始信号：按环境选择
  if (IS_POSITRON) {
    // Positron 专有：runtime 的"执行了代码"事件
    try {
      positronApi = require('positron');
      context.subscriptions.push(positronApi.runtime.onDidExecuteCode(onExecute));
      log('subscribed onDidExecuteCode (Positron 路径)');
    } catch (e) {
      log('positron subscribe failed:', String(e && e.message));
    }
  } else {
    // 标准 VS Code + Jupyter：官方 notebook 单元执行状态事件
    try {
      const ExecState = vscode.NotebookCellExecutionState;
      context.subscriptions.push(
        vscode.notebooks.onDidChangeNotebookCellExecutionState(function (e) {
          const st = e.state;
          // Running / Pending 视为"开始"，记录起表时刻
          if (
            (ExecState && st === ExecState.Running) ||
            (ExecState && st === ExecState.Pending) ||
            st === 2 /* Running 的枚举兜底 */
          ) {
            const cell = e.cell;
            const key = cellKey(cell);
            if (key) {
              const hit = findByCellUri(key);
              runningCells.set(key, {
                start: Date.now(),
                index: hit ? hit.index : null,
                nbUri: hit ? hit.nb.uri.toString() : (cell.notebook ? cell.notebook.uri.toString() : null)
              });
              render();
            }
          }
          else {
            // 结束态：先移除计时表项（兜底，防止状态栏卡住），通知仍交由 scan 的 timing 分支发
            const key = cellKey(e.cell);
            if (key && runningCells.has(key)) {
              runningCells.delete(key);
              render();
            }
          }
          // 任何状态变化都触发一次扫描，让 completion 分支尽快发通知
          schedule(60);
        })
      );
      log('subscribed onDidChangeNotebookCellExecutionState (标准 VS Code 路径)');
    } catch (e) {
      log('standard notebook event subscribe failed:', String(e && e.message));
    }
  }

  // 兜底：文档变化时提前扫一次
  try {
    context.subscriptions.push(
      vscode.workspace.onDidChangeNotebookDocument(function () {
        schedule(60);
      })
    );
  } catch (e) {
    log('event subscribe failed:', String(e && e.message));
  }

  try {
    scan().then(
      function () {
        schedule(1000);
      },
      function (e) {
        log('prime failed:', String(e && e.message));
        schedule(1000);
      }
    );
  } catch (e) {
    log('prime crashed:', String(e && e.message));
    schedule(1000);
  }
}

function deactivate() {
  if (timerHandle) clearTimeout(timerHandle);
  timerHandle = null;
  if (statusItem) statusItem.hide();
  log('deactivate');
}

module.exports = { activate: activate, deactivate: deactivate };
