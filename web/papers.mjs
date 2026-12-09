import { confirmAction } from './confirmation.mjs';
import { escapeHtml as escape } from './dom.mjs';
import { selectPapers, taskOptions, chooseTask } from './paper-core.mjs';
import { PaperPlayer } from './paper-player.mjs';
import { loadPaperCatalogue } from './paper-catalogue.mjs';
import { studyStore } from './training-core.mjs';
import { mountPaperStudy } from './paper-study.mjs';
import { markSeen, seenMaterials } from './paper-recovery.mjs';

const timeText = (seconds) =>
  `${Math.floor((seconds || 0) / 60)}:${String(Math.floor((seconds || 0) % 60)).padStart(2, '0')}`;
const variants = { exam: '正式试卷', sample: 'Sample Paper', practice: 'Practice Paper' };
const libraryIntro = '查阅题页、Data File 与评分参考，也可开始听力或阅读原卷练习。';
const roles = {
  question: '题卷',
  data: 'Data File',
  script: '听力原稿',
  marking: '评分参考',
  full: '原卷合订本',
  commentary: '考生表现',
  supplement: '附加资料',
};

export async function mountPapers({ host, bridge, catalogue }) {
  catalogue ||= await loadPaperCatalogue();
  let selection = { year: 2025, variant: 'exam', paper: 3, part: 'A', task: 1 };
  let activeView = 'library';
  const selections = { library: { ...selection }, listening: { ...selection } };
  let source,
    pageNumber = 1,
    rotation = 0,
    session,
    loadingGeneration = 0,
    review = false,
    follow = true,
    currentSentence = null,
    currentWord = null,
    selectedWord = null,
    renderedSentences = [],
    sentenceNodes = new Map(),
    wordNodes = new Map(),
    evidenceNodes = new Map(),
    activeEvidenceIds = new Set();
  const prefetchedPages = new Set();
  let upcomingPageSrc = '';
  let marks = new Map(studyStore.getState().paperMarks.map((m) => [m.key, m]));
  const exposedSentences = new Set();
  let paperStudy;
  const revealedSources = new Set();
  const reviewedSources = new Map();
  let sourceRequest = 0;
  let selectionBusy = false,
    selectionInterrupted = false;
  host.innerHTML = `
    <section class="paper-heading"><div><h1>原卷资料库</h1><p>${libraryIntro}</p></div><span class="paper-count">2012—2025 · Sample / Practice</span></section>
    <div class="library-desk"><section class="library-selection" aria-label="选择试卷与资料">
    <label class="library-search">搜索资料<input id="library-search" type="search" placeholder="文件名或资料类别" aria-controls="paper-references"></label>
    <form class="paper-filters" aria-label="选择原卷">
      <label>年份<select id="paper-year"></select></label><label>版本<select id="paper-variant"></select></label>
      <label>卷别<select id="paper-paper"><option value="3">Paper 3 · 听力</option><option value="1">Paper 1 · 阅读</option><option value="2">Paper 2 · 写作</option><option value="4">Paper 4 · 说话</option></select></label>
      <label>Part<select id="paper-part"></select></label><label>Task<select id="paper-task"></select></label>
    </form>
    <div id="paper-notice" class="paper-notice" role="status"></div>
    <div class="library-destinations"><button id="paper-practise-task" type="button" class="button-primary">用此 Task 开始练习</button><button id="paper-practise-reading" type="button" class="button-primary" hidden>练习此阅读卷</button></div>
    </section><div class="library-documents">
    <section id="paper-audio-panel" class="paper-audio-panel" aria-label="原卷录音">
      <div class="paper-transport"><button id="paper-play" type="button" class="button-primary">播放</button><button id="paper-back" type="button" aria-label="后退十秒">−10 秒</button><button id="paper-forward" type="button" aria-label="前进十秒">＋10 秒</button>
      <label class="paper-rate">速度<select id="paper-rate"><option value="0.75">0.75×</option><option value="0.85">0.85×</option><option value="1" selected>1.0×</option><option value="1.25">1.25×</option></select></label>
      <button id="paper-task-play" type="button" class="button-secondary">听这个 Task</button><button id="paper-task-loop" type="button" aria-pressed="false">循环 Task</button>
      <button id="paper-review" type="button" class="button-secondary">开始复盘，显示字幕</button></div>
      <div class="paper-progress"><span id="paper-position">0:00</span><input id="paper-seek" type="range" min="0" max="1" step="0.05" value="0" aria-label="原卷录音进度"/><span id="paper-duration">0:00</span></div>
      <div class="paper-audio-status"><span id="paper-audio-status" role="status">选择 Task 后可播放对应原音。</span><button id="paper-audio-retry" class="button-secondary" type="button" hidden>重试原音</button><button id="paper-clear-range" class="button-secondary" type="button" hidden>退出片段 / 循环</button></div>
      <audio id="paper-audio" preload="none" playsinline></audio>
    </section>
    <section id="paper-study-host" aria-label="原卷短句训练"></section>
    <div id="library-preview" class="paper-workspace">
      <section id="paper-transcript-panel" class="paper-transcript-panel panel" hidden>
        <div class="panel-header"><h2>听力字幕</h2><button id="paper-follow" type="button" aria-pressed="true">跟随播放</button></div>
        <p id="paper-timing-note" class="paper-fine"></p><div id="paper-transcript" class="paper-transcript" tabindex="0" aria-label="逐词字幕"></div>
        <div id="paper-word-detail" class="paper-word-detail" hidden><strong id="paper-word-text"></strong><button id="paper-word-replay" class="button-secondary" type="button">听原句</button><button id="paper-word-loop" class="button-secondary" type="button">循环原句</button><button id="paper-word-mark" class="button-secondary" type="button">加入复习标记</button></div>
        <details class="paper-evidence"><summary>题目重点与原音证据</summary><div id="paper-evidence-list"></div></details>
        <details class="paper-marks"><summary>本次复习标记 <span id="paper-mark-count">0</span></summary><div id="paper-marks-list"></div><button id="paper-save-marks" class="button-secondary" type="button">导出本次复习标记</button></details>
      </section>
      <section class="paper-reader panel" aria-label="原卷阅读器">
        <div class="paper-reader-heading"><div><h2 id="paper-source-title" tabindex="-1">原卷</h2><p id="paper-source-path"></p></div><label>题卷版本<select id="paper-source"></select></label></div>
        <div class="paper-page-tools"><button id="paper-prev" type="button" aria-label="上一页">← 上一页</button><label>第 <input id="paper-page" type="number" min="1" value="1" aria-label="原卷页码"/> / <span id="paper-pages">1</span> 页</label><button id="paper-next" type="button" aria-label="下一页">下一页 →</button><button id="paper-zoom" type="button" aria-pressed="false">放大原卷</button><button id="paper-rotate" type="button">旋转 90°</button></div>
        <div id="paper-image-wrap" class="paper-image-wrap"><div id="paper-image-stage"><img id="paper-image" alt="" decoding="async" fetchpriority="high" hidden/></div><p id="paper-image-error" hidden>此页未能载入。<button id="paper-image-retry" type="button">重新载入</button></p></div>
      </section>
    </div>
    <section id="library-cards" class="paper-references" aria-labelledby="paper-references-title" hidden>
      <h2 id="paper-references-title">同年资料</h2><p id="library-result-count" role="status"></p><div id="paper-references"></div>
    </section>
    <div class="paper-study-savebar"><p id="paper-study-status" role="status"></p><button id="paper-study-save" type="button" class="button-secondary">保存本次学习记录</button><button id="paper-study-review" type="button">复习与备份</button></div>
    <p id="paper-source-summary" class="paper-fine"></p></div></div>`;
  const $ = (id) => host.querySelector(`#${id}`);
  host.querySelector('form').onsubmit = (event) => event.preventDefault();
  const previewTab = document.getElementById('library-open-preview');
  const referencesTab = document.getElementById('library-open-references');
  const search = $('library-search');
  function showLibraryPanel(browse) {
    previewTab.setAttribute('aria-pressed', String(!browse));
    referencesTab.setAttribute('aria-pressed', String(browse));
    $('library-preview').hidden = browse;
    $('library-cards').hidden = !browse;
  }
  previewTab.onclick = () => showLibraryPanel(false);
  referencesTab.onclick = () => showLibraryPanel(true);
  search.oninput = () => {
    showLibraryPanel(true);
    renderReferences();
  };
  const player = new PaperPlayer($('paper-audio'), updatePlayer);
  paperStudy = mountPaperStudy({
    host: $('paper-study-host'),
    cancel: () => player.cancel(),
    isExposed: (id) =>
      exposedSentences.has(`${session?.id}:${id}`) ||
      exposedSentences.has(`${session?.id}:reference`) ||
      [...marks.values()].some((m) => m.sessionId === session?.id && m.sentenceId === id),
    conceal: () => {
      setReview(false);
      $('paper-rate').value = '1';
      $('paper-audio').playbackRate = 1;
      const target = chooseTask(catalogue.sources, selection, selection.task);
      showSource(
        catalogue.sources.find((s) => s.id === target?.sourceId) ||
          selectPapers(catalogue.sources, selection).questions[0],
        target?.page || 1,
      );
      renderTranscript();
    },
    play: async (sentence) => {
      setFollow(true);
      await player.playRange(sentence.start, sentence.end);
      return { ok: player.playing, rate: $('paper-audio').playbackRate };
    },
    onChange: () => bridge.onSessionChange?.(),
  });
  $('paper-practise-task').onclick = () =>
    bridge.navigate('listening', {
      lessonId: `paper-${selection.year}-${selection.variant}-${selection.part.toLowerCase()}-task-${selection.task}`,
    });
  $('paper-practise-reading').onclick = () => {
    const { year, variant, part } = selection;
    bridge.navigate('reading-paper', { year, variant, part });
  };
  function updateStudySavebar() {
    $('paper-study-save').disabled = !studyStore.hasUnsaved();
    $('paper-study-status').textContent = studyStore.loadError
      ? `已有记录未能载入：${studyStore.loadError}`
      : studyStore.hasUnsaved()
        ? '本次修改尚未保存。点「保存本次学习记录」核对并确认。'
        : '已保存的原卷标记会在这里恢复；完整备份可带到其他设备。';
  }
  studyStore.subscribe(() => {
    marks = new Map(studyStore.getState().paperMarks.map((m) => [m.key, m]));
    for (const word of host.querySelectorAll('.paper-word[data-word]'))
      word.classList.toggle('is-marked', marks.has(`${session?.id}:${word.dataset.word}`));
    if (selectedWord && session)
      $('paper-word-mark').textContent = marks.has(`${session.id}:${selectedWord.word.id}`)
        ? '移除复习标记'
        : '加入复习标记';
    renderMarks();
    updateStudySavebar();
  });
  $('paper-study-save').onclick = async () => {
    if (bridge.requestSave) return bridge.requestSave();
    try {
      const snapshot = studyStore.prepareSave();
      const summary =
        '包含原卷标记、已提交的短句练习和其他模块的未保存记录。只写入当前浏览器，保存后会回读验证。未提交的输入不包含。';
      if (!(await confirmAction('保存本次学习记录', summary, '确认保存'))) return;
      studyStore.save(snapshot);
      $('paper-study-status').textContent = '已保存到当前浏览器，并完成回读验证。';
    } catch (error) {
      $('paper-study-status').textContent = `未保存：${error.message}`;
    }
  };
  $('paper-study-review').onclick = () => bridge.navigate('review');
  host.querySelector('.paper-study-savebar').hidden = !!bridge.requestSave;
  updateStudySavebar();
  function updatePlayer(state) {
    const setText = (id, value) => {
      if ($(id).textContent !== value) $(id).textContent = value;
    };
    setText('paper-position', timeText(state.time));
    setText('paper-duration', timeText(state.duration));
    $('paper-seek').max = state.duration || 1;
    if (!scrubbing) $('paper-seek').value = state.time;
    $('paper-seek').setAttribute('aria-valuetext', `${timeText(state.time)} / ${timeText(state.duration)}`);
    setText('paper-play', state.loading ? '取消载入' : state.playing ? '暂停' : '播放');
    $('paper-task-loop').setAttribute('aria-pressed', String(!!state.range?.loop));
    $('paper-clear-range').hidden = !state.range;
    $('paper-audio-retry').hidden = !state.error;
    setText(
      'paper-audio-status',
      state.error ||
        (state.loading
          ? '正在载入录音…'
          : state.range
            ? `${state.range.loop ? '循环' : '片段'} ${timeText(state.range.start)}—${timeText(state.range.end)}`
            : session
              ? '可拖动进度；点字幕听原句，点题号听证据。'
              : '此份材料暂无可播放的录音。'),
    );
    if (!state.loading) syncTaskToTime(state.time);
    highlight(state.time);
  }
  function syncTaskToTime(time) {
    if (
      selectionBusy ||
      !session ||
      selection.paper !== 3 ||
      selection.year !== session.year ||
      selection.variant !== session.variant
    )
      return;
    const current = taskRange();
    if (current && time >= current.start && time < current.end) return;
    const next = session.tasks.find(
      (t) =>
        time >= t.range.start &&
        time < t.range.end &&
        (t.part === 'A' || t.part === (selection.part === 'B2' ? 'B2' : 'B1')),
    );
    if (!next || (next.number === Number(selection.task) && next.part === selection.part)) return;
    setReview(false);
    selection.part = next.part;
    selection.task = next.number;
    $('paper-part').value = next.part;
    options(
      'paper-task',
      taskOptions(catalogue.sources, selection).map((t) => [t, `Task ${t}`]),
      next.number,
    );
    const selected = selectPapers(catalogue.sources, selection),
      target = chooseTask(catalogue.sources, selection, next.number);
    updatePracticeTask(target);
    options(
      'paper-source',
      selected.questions.map((s) => [s.id, s.name]),
      target?.sourceId || '',
    );
    showSource(
      catalogue.sources.find((s) => s.id === target?.sourceId),
      target?.page || 1,
    );
    renderReferences(selected.references);
    $('paper-notice').textContent =
      `${selection.year} · ${variants[selection.variant]} · Paper 3 · Part ${next.part} · Task ${next.number}${next.part === 'A' ? '' : ' · Part B 共用同一段谈话'}`;
    paperStudy?.setContext(session, selection);
    renderTranscript();
  }
  let scrubbing = false,
    wasPlaying = false;
  $('paper-seek').addEventListener('pointerdown', () => {
    scrubbing = true;
    wasPlaying = player.playing;
    player.cancel();
  });
  $('paper-seek').addEventListener('input', () => {
    $('paper-position').textContent = timeText(Number($('paper-seek').value));
  });
  $('paper-seek').addEventListener('change', () => {
    const resume = scrubbing ? wasPlaying : player.playing;
    scrubbing = false;
    player.seek(Number($('paper-seek').value), resume);
  });
  $('paper-seek').addEventListener('pointercancel', () => {
    scrubbing = false;
    updatePlayer({ time: player.time, duration: session?.audio?.duration, playing: player.playing });
  });
  $('paper-play').onclick = () => player.toggle();
  $('paper-audio-retry').onclick = () => player.seek(player.time, true, true);
  $('paper-back').onclick = () => player.seek(player.time - 10);
  $('paper-forward').onclick = () => player.seek(player.time + 10);
  $('paper-rate').onchange = () => {
    $('paper-audio').playbackRate = Number($('paper-rate').value);
    paperStudy.expose();
  };
  $('paper-audio-panel').addEventListener(
    'click',
    (event) => {
      if (
        event.target.closest(
          '#paper-play, #paper-back, #paper-forward, #paper-task-play, #paper-task-loop, #paper-clear-range',
        )
      )
        paperStudy.expose();
    },
    true,
  );
  $('paper-seek').addEventListener('change', () => paperStudy.expose());
  $('paper-clear-range').onclick = () => {
    player.range = null;
    player.emit();
  };
  const taskRange = () =>
    session?.tasks?.find((t) => t.number === Number(selection.task) && t.part === selection.part)?.range;
  $('paper-task-play').onclick = () => {
    const r = taskRange();
    if (r) player.playRange(r.start, r.end);
  };
  $('paper-task-loop').onclick = () => {
    const r = taskRange();
    if (player.range?.loop) {
      player.range = null;
      player.emit();
    } else if (r) player.playRange(r.start, r.end, true);
  };
  function setReview(value) {
    review = value;
    $('paper-review').textContent = value ? '隐藏字幕，重新听' : '开始复盘，显示字幕';
  }
  $('paper-review').onclick = () => {
    if (selectionBusy) return;
    setReview(!review);
    renderTranscript();
  };
  $('paper-follow').onclick = () => {
    follow = !follow;
    $('paper-follow').setAttribute('aria-pressed', String(follow));
    if (follow) highlight(player.time, true);
  };
  $('paper-transcript').addEventListener('wheel', () => setFollow(false), { passive: true });
  $('paper-transcript').addEventListener('touchmove', () => setFollow(false), { passive: true });
  function setFollow(value) {
    follow = value;
    $('paper-follow').setAttribute('aria-pressed', String(value));
  }
  function visibleSentences() {
    const r = taskRange();
    return (session?.sentences || []).filter((s) => !r || (s.end > r.start && s.start < r.end));
  }
  function renderTranscript() {
    const visible = review && !!session && selection.paper === 3;
    $('paper-transcript-panel').hidden = !visible;
    host.classList.toggle('paper-with-transcript', visible);
    $('paper-word-detail').hidden = true;
    selectedWord = null;
    currentSentence = null;
    currentWord = null;
    renderedSentences = [];
    sentenceNodes = new Map();
    wordNodes = new Map();
    evidenceNodes = new Map();
    activeEvidenceIds = new Set();
    if (!visible) {
      $('paper-transcript').replaceChildren();
      $('paper-evidence-list').replaceChildren();
      return;
    }
    const sentences = visibleSentences();
    renderedSentences = sentences;
    for (const s of sentences) exposedSentences.add(`${session.id}:${s.id}`);
    paperStudy?.expose();
    bridge.exposePaper?.({
      year: selection.year,
      variant: selection.variant,
      part: selection.part,
      task: selection.task,
    });
    $('paper-timing-note').textContent =
      session?.timingNote || '字幕按原音生成；无法可靠定位的词按整句重听。原稿可在同年资料中对照。';
    $('paper-transcript').innerHTML = sentences.length
      ? sentences
          .map(
            (s) =>
              `<p class="paper-sentence" data-sentence="${escape(s.id)}"><button class="paper-sentence-time" type="button" data-sentence-replay="${escape(s.id)}" aria-label="重听 ${timeText(s.start)} 原句">${timeText(s.start)}</button><span>${s.words.map((w) => `<button type="button" class="paper-word${marks.has(`${session.id}:${w.id}`) ? ' is-marked' : ''}${w.questionNumbers?.length ? ' is-evidence' : ''}" data-word="${escape(w.id)}" ${w.start === null ? 'title="此词按整句定位"' : ''}>${escape(w.text)}</button>`).join(' ')}</span></p>`,
          )
          .join('')
      : '<p class="paper-empty">这段暂没有可显示的字幕。可先看原卷或打开原稿。</p>';
    const clips = (session?.evidence || []).filter(
      (e) => !selection.task || e.task === Number(selection.task),
    );
    const referenceOnly = (session?.questionIndex || []).filter(
      (q) => q.task === Number(selection.task) && !q.evidenceIds.length,
    );
    $('paper-evidence-list').innerHTML =
      clips
        .map(
          (e) =>
            `<button type="button" class="paper-evidence-row" data-evidence="${escape(e.id)}"><strong>${escape(e.label)}</strong><span>${escape(e.text)}</span><small>听原音证据 · ${timeText(e.start)}—${timeText(e.end)}</small></button>`,
        )
        .join('') +
        referenceOnly
          .map(
            (q) =>
              `<button type="button" class="paper-reference-question" data-question-reference="${escape(q.question)}"><strong>${escape(q.label)}</strong> 查看评分参考 <small>原音证据待核实</small></button>`,
          )
          .join('') ||
      '<p class="paper-fine">该 Task 暂无已核实到小题的证据片段；可点原句重听并对照原稿。</p>';
    for (const node of $('paper-transcript').querySelectorAll('[data-sentence]'))
      sentenceNodes.set(node.dataset.sentence, node);
    for (const node of $('paper-transcript').querySelectorAll('[data-word]'))
      wordNodes.set(node.dataset.word, node);
    for (const node of $('paper-evidence-list').querySelectorAll('[data-evidence]'))
      evidenceNodes.set(node.dataset.evidence, node);
    highlight(player.time, true);
  }
  $('paper-transcript').onclick = (event) => {
    const wordButton = event.target.closest('[data-word]'),
      sentenceButton = event.target.closest('[data-sentence-replay]');
    if (sentenceButton) {
      const s = session.sentences.find((s) => s.id === sentenceButton.dataset.sentenceReplay);
      if (s) {
        setFollow(true);
        player.playRange(s.start, s.end);
      }
    }
    if (!wordButton) return;
    const sentence = session.sentences.find((s) => s.words.some((w) => w.id === wordButton.dataset.word));
    const word = sentence?.words.find((w) => w.id === wordButton.dataset.word);
    if (!word) return;
    selectedWord = { sentence, word };
    $('paper-word-detail').hidden = false;
    $('paper-word-text').textContent = word.text;
    $('paper-word-mark').textContent = marks.has(`${session.id}:${word.id}`)
      ? '移除复习标记'
      : '加入复习标记';
    for (const e of host.querySelectorAll('.paper-word.is-selected')) e.classList.remove('is-selected');
    wordButton.classList.add('is-selected');
    setFollow(true);
    player.playRange(word.start ?? sentence.start, word.end ?? sentence.end);
  };
  $('paper-word-replay').onclick = () => {
    if (selectedWord) {
      setFollow(true);
      player.playRange(selectedWord.sentence.start, selectedWord.sentence.end);
    }
  };
  $('paper-word-loop').onclick = () => {
    if (selectedWord) {
      setFollow(true);
      player.playRange(selectedWord.sentence.start, selectedWord.sentence.end, true);
    }
  };
  $('paper-word-mark').onclick = () => {
    if (!selectedWord) return;
    const key = `${session.id}:${selectedWord.word.id}`;
    const nextMarks = new Map(marks);
    if (nextMarks.has(key)) nextMarks.delete(key);
    else
      nextMarks.set(key, {
        key,
        sessionId: session.id,
        year: selection.year,
        variant: selection.variant,
        task: selection.task,
        part: selection.part,
        word: selectedWord.word.text,
        text: selectedWord.sentence.text,
        sentenceId: selectedWord.sentence.id,
        createdAt: new Date().toISOString(),
        start: selectedWord.sentence.start,
        end: selectedWord.sentence.end,
      });
    try {
      studyStore.setPaperMarks([...nextMarks.values()]);
    } catch (error) {
      $('paper-study-status').textContent = `标记未能暂存：${error.message} 原有标记已保留。`;
      return;
    }
    renderMarks();
    renderTranscript();
  };
  function renderMarks() {
    $('paper-mark-count').textContent = marks.size;
    $('paper-marks-list').innerHTML =
      [...marks.values()]
        .map(
          (m) =>
            `<button type="button" class="paper-mark-row" data-mark="${escape(m.key)}"><strong>${escape(m.word)}</strong> <span>${m.year} · Task ${m.task} · ${timeText(m.start)}</span></button>`,
        )
        .join('') || '<p class="paper-fine">点字幕中的词，可加入本次复习标记。</p>';
  }
  $('paper-marks-list').onclick = async (event) => {
    const m = marks.get(event.target.closest('[data-mark]')?.dataset.mark);
    if (!m) return;
    selection = { year: m.year, variant: m.variant, paper: 3, part: m.part, task: m.task };
    setFollow(true);
    const applied = await applySelection();
    if (applied && session?.id === m.sessionId) {
      setReview(true);
      renderTranscript();
      player.playRange(m.start, m.end);
    }
  };
  $('paper-save-marks').onclick = () => {
    const blob = new Blob(
      [
        JSON.stringify(
          { schemaVersion: 1, type: 'english30-paper-review', marks: [...marks.values()] },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    );
    const url = URL.createObjectURL(blob),
      a = document.createElement('a');
    a.href = url;
    a.download = 'English30-past-paper-review.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  $('paper-evidence-list').onclick = (event) => {
    const e = session?.evidence?.find(
      (e) => e.id === event.target.closest('[data-evidence]')?.dataset.evidence,
    );
    if (e) {
      setFollow(true);
      player.playRange(e.start, e.end);
      return;
    }
    const q = session?.questionIndex?.find(
      (q) =>
        String(q.question) === event.target.closest('[data-question-reference]')?.dataset.questionReference &&
        q.task === Number(selection.task),
    );
    if (q)
      showSource(
        catalogue.sources.find((s) => s.id === q.sourceId),
        q.page,
        true,
      );
  };
  function highlight(time, force = false) {
    if (!review || !session) return;
    const nextEvidence = new Set();
    for (const e of session.evidence || []) {
      if (time >= e.start && time < e.end && evidenceNodes.has(e.id)) nextEvidence.add(e.id);
    }
    for (const id of activeEvidenceIds) {
      if (!nextEvidence.has(id)) evidenceNodes.get(id)?.classList.remove('is-current');
    }
    for (const id of nextEvidence) {
      if (force || !activeEvidenceIds.has(id)) evidenceNodes.get(id)?.classList.add('is-current');
    }
    activeEvidenceIds = nextEvidence;
    const sentence = renderedSentences.find((s) => time >= s.start && time < s.end);
    const word = sentence?.words.find((w) => w.start !== null && time >= w.start && time < w.end);
    if (force || sentence?.id !== currentSentence) {
      sentenceNodes.get(currentSentence)?.classList.remove('is-current');
      const node = sentence && sentenceNodes.get(sentence.id);
      node?.classList.add('is-current');
      if (node && follow) {
        const panel = $('paper-transcript');
        panel.scrollTo({
          top: node.offsetTop - panel.offsetTop - panel.clientHeight * 0.24,
          behavior: 'auto',
        });
      }
      currentSentence = sentence?.id;
    }
    if (force || word?.id !== currentWord) {
      wordNodes.get(currentWord)?.classList.remove('is-playing');
      if (word) wordNodes.get(word.id)?.classList.add('is-playing');
      currentWord = word?.id;
    }
  }
  function options(id, entries, value) {
    $(id).replaceChildren(...entries.map(([key, label]) => new Option(label, String(key))));
    $(id).value = String(value);
  }
  function renderReferences({ questions, references } = selectPapers(catalogue.sources, selection)) {
    const terms = search.value.normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean);
    const matches = [...questions, ...references].filter((item) => {
      const title = `${item.name} ${roles[item.role]} ${item.role} ${item.year} Paper ${item.paper ?? ''} ${item.parts.join(' ')}`;
      const searchable = title.normalize('NFKC').toLowerCase();
      return terms.every((term) => searchable.includes(term));
    });
    $('library-result-count').textContent = matches.length
      ? `${matches.length} 份资料`
      : terms.length
        ? '当前筛选下没有匹配的资料。'
        : '当前筛选下没有可查阅的资料。';
    $('paper-references').innerHTML = matches
      .map(
        (item) =>
          `<button type="button" data-source-ref="${item.id}" class="paper-reference"><span>${roles[item.role]}</span><strong>${escape(item.name)}</strong><small>${item.pageCount} 页 ↗</small></button>`,
      )
      .join('');
  }
  function updatePracticeTask(target) {
    $('paper-practise-task').hidden = selection.paper !== 3 || selection.part === 'B2' || !target;
  }
  async function applySelection(changed) {
    const request = ++loadingGeneration;
    selectionInterrupted = false;
    selectionBusy = true;
    paperStudy?.setContext(null, selection);
    player.range = null;
    setReview(false);
    renderTranscript();
    for (const id of [
      'paper-play',
      'paper-seek',
      'paper-back',
      'paper-forward',
      'paper-rate',
      'paper-task-play',
      'paper-task-loop',
      'paper-review',
    ])
      $(id).disabled = true;
    player.cancel();
    const years = [...new Set(catalogue.sources.map((s) => s.year))].sort((a, b) => b - a);
    if (!years.includes(Number(selection.year))) selection.year = years[0];
    options(
      'paper-year',
      years.map((y) => [y, y]),
      selection.year,
    );
    const versions = [
      ...new Set(catalogue.sources.filter((s) => s.year === selection.year).map((s) => s.variant)),
    ];
    if (!versions.includes(selection.variant))
      selection.variant = versions.includes('exam') ? 'exam' : versions[0];
    options(
      'paper-variant',
      versions.map((v) => [v, variants[v]]),
      selection.variant,
    );
    $('paper-paper').value = String(selection.paper);
    const partOrder = [1, 3].includes(selection.paper)
      ? ['A', 'B1', 'B2']
      : selection.paper === 2
        ? ['A', 'B']
        : [''];
    const availableParts = new Set(
      catalogue.sources
        .filter(
          (s) =>
            s.year === selection.year &&
            s.variant === selection.variant &&
            s.paper === selection.paper &&
            s.role === 'question',
        )
        .flatMap((s) => s.parts),
    );
    const parts = partOrder.filter((p) => !p || availableParts.has(p));
    if (!parts.length) parts.push('');
    if (!parts.includes(selection.part)) selection.part = parts[0];
    options(
      'paper-part',
      parts.map((p) => [p, p ? `Part ${p}` : '整卷']),
      selection.part,
    );
    $('paper-part').disabled = parts.length === 1;
    const tasks = selection.paper === 3 ? taskOptions(catalogue.sources, selection) : [];
    if (!tasks.includes(Number(selection.task)) || (changed && changed !== 'task'))
      selection.task = tasks[0] || '';
    options(
      'paper-task',
      tasks.length ? tasks.map((t) => [t, `Task ${t}`]) : [['', '整份题卷']],
      selection.task,
    );
    $('paper-task').disabled = !tasks.length;
    const selected = selectPapers(catalogue.sources, selection);
    renderReferences(selected);
    options(
      'paper-source',
      selected.questions.map((s) => [s.id, s.name]),
      selected.questions[0]?.id || '',
    );
    const target = chooseTask(catalogue.sources, selection, selection.task);
    const questionSource = catalogue.sources.find((s) => s.id === target?.sourceId) || selected.questions[0];
    await showSource(questionSource, target?.page || questionSource?.partPages?.[selection.part] || 1);
    if (request !== loadingGeneration) return;
    $('paper-notice').textContent =
      selection.part === 'B2'
        ? 'B2 原件已归档。当前学习范围仍以 A＋B1 为主。'
        : selected.questions.length
          ? `${selection.year} · ${variants[selection.variant]} · Paper ${selection.paper}${selection.part ? ` · Part ${selection.part}` : ''}${selection.task ? ` · Task ${selection.task}` : ''}`
          : '你保存的材料中没有此项独立题卷；同年合订本保留在下方。';
    $('paper-audio-panel').hidden = selection.paper !== 3;
    updatePracticeTask(target);
    $('paper-practise-reading').hidden =
      selection.paper !== 1 || !['A', 'B1'].includes(selection.part) || !selected.questions.length;
    $('paper-study-host').hidden = selection.paper !== 3;
    const key = `${selection.year}-${selection.variant}`;
    if (selection.paper === 3 && key !== session?.id) {
      session = null;
      player.setSource(null);
      const entry = catalogue.sessions.find((s) => s.id === key);
      if (entry) {
        $('paper-audio-status').textContent = '正在载入这年的字幕和录音目录…';
        try {
          const r = await fetch(entry.url);
          if (!r.ok) throw new Error('听力材料未能载入');
          const loaded = await r.json();
          if (request !== loadingGeneration) return;
          session = loaded;
          player.setSource(session.audio);
        } catch (error) {
          if (request === loadingGeneration) {
            $('paper-notice').textContent = error.message + '，重新选择年份可重试。';
          }
        }
      }
    }
    if (request !== loadingGeneration) return;
    if (selection.paper === 3 && !session && catalogue.sessionIssues?.[key])
      $('paper-notice').textContent = catalogue.sessionIssues[key];
    if (selection.paper === 3 && selection.part !== 'A' && session)
      $('paper-notice').textContent += ' · Part B 的 Tasks 共用同一段谈话，请配合各自 Data File。';
    const r = taskRange();
    if (r) {
      await player.seek(r.start, false);
      if (request !== loadingGeneration) return;
    }
    selectionBusy = false;
    for (const id of ['paper-play', 'paper-seek', 'paper-back', 'paper-forward', 'paper-rate'])
      $(id).disabled = !session?.audio;
    for (const id of ['paper-task-play', 'paper-task-loop']) $(id).disabled = !r;
    $('paper-review').disabled = !session;
    paperStudy?.setContext(selection.paper === 3 ? session : null, selection);
    renderTranscript();
    renderMarks();
    return true;
  }
  for (const key of ['year', 'variant', 'paper', 'part', 'task'])
    $(`paper-${key}`).onchange = () => {
      selection[key] = ['year', 'paper', 'task'].includes(key)
        ? Number($(`paper-${key}`).value)
        : $(`paper-${key}`).value;
      applySelection(key);
    };
  async function showSource(next, number = 1, allowReference = false) {
    const generation = loadingGeneration;
    const request = ++sourceRequest;
    const answersPage = next?.containsAnswers && Number(number) >= (next.answerStartsPage || 1);
    if (answersPage && !revealedSources.has(next.id)) {
      if (!allowReference) {
        const open = await confirmAction('查看参考页？', '此页开始是评分参考或范文。', '查看参考页');
        if (generation !== loadingGeneration || request !== sourceRequest) return false;
        if (!open) {
          $('paper-page').value = pageNumber;
          $('paper-source').value = source?.id || '';
          return false;
        }
      }
      revealedSources.add(next.id);
    }
    if (next && (['marking', 'script', 'commentary', 'full'].includes(next.role) || answersPage)) {
      const yearKey = `${next.year}-${next.variant}`;
      if (next.paper === 3 || next.paper == null) {
        exposedSentences.add(`${yearKey}:reference`);
        if (session?.id === yearKey) paperStudy?.expose('session');
        bridge.exposePaper?.({ year: next.year, variant: next.variant, part: null, task: null });
      }
      if (
        (['marking', 'commentary', 'full'].includes(next.role) || answersPage) &&
        (next.paper === 1 || next.paper == null)
      )
        markSeen(seenMaterials(), `reading-paper:${yearKey}`);
    }
    source = next;
    pageNumber = Math.min(next?.pages.length || 1, Math.max(1, Number(number) || 1));
    rotation = next?.pages[pageNumber - 1]?.rotation || 0;
    $('paper-source-title').textContent = next ? `${roles[next.role]} · ${next.name}` : '暂无独立题卷';
    $('paper-source-path').textContent = next?.sourcePath || '';
    $('paper-page').value = pageNumber;
    $('paper-page').max = next?.pageCount || 1;
    $('paper-pages').textContent = next?.pageCount || 0;
    $('paper-prev').disabled = !next || pageNumber <= 1;
    $('paper-next').disabled = !next || pageNumber >= next.pages.length;
    $('paper-image-error').hidden = true;
    $('paper-image').hidden = !next;
    if (next) {
      $('paper-image').src = next.pages[pageNumber - 1].src;
      $('paper-image').alt = `${next.name}，PDF 第 ${pageNumber} 页`;
      $('paper-source').value = next.id;
      upcomingPageSrc = next.pages[pageNumber]?.src || '';
    } else {
      upcomingPageSrc = '';
      $('paper-image').removeAttribute('src');
    }
    $('paper-image-wrap').scrollTop = 0;
    sizeImage();
  }
  async function showSelectedSource(next, allowReference = false) {
    const request = ++sourceRequest;
    const generation = loadingGeneration;
    let page =
      chooseTask([next].filter(Boolean), selection, selection.task)?.page ||
      next?.partPages?.[selection.part] ||
      1;
    if (next && selection.paper === 3 && ['marking', 'full', 'script'].includes(next.role)) {
      const key = `${selection.year}-${selection.variant}`;
      try {
        if (!reviewedSources.has(key))
          reviewedSources.set(
            key,
            fetch(`./papers/reviewed/${key}.json`).then((r) => {
              if (!r.ok) throw new Error('评分页码未能载入');
              return r.json();
            }),
          );
        const reviewed = await reviewedSources.get(key);
        if (generation !== loadingGeneration || request !== sourceRequest) return;
        const task = reviewed.tasks?.[`${selection.part}-${selection.task}`];
        const refs = [...(task?.referencePages || []), task?.reference, task?.script].filter(Boolean);
        page = refs.find((ref) => ref.sourceId === next.id)?.page || page;
      } catch (error) {
        reviewedSources.delete(key);
        if (generation === loadingGeneration && request === sourceRequest)
          $('paper-notice').textContent = `${error.message}，请重试。`;
        return;
      }
    }
    if ((await showSource(next, page, allowReference)) === false) return false;
    showLibraryPanel(false);
    host.querySelector('.paper-reader-heading')?.scrollIntoView({ block: 'nearest' });
    return true;
  }
  $('paper-source').onchange = () =>
    showSelectedSource(catalogue.sources.find((s) => s.id === $('paper-source').value));
  $('paper-prev').onclick = () => showSource(source, pageNumber - 1);
  $('paper-next').onclick = () => showSource(source, pageNumber + 1);
  $('paper-page').onchange = () => showSource(source, $('paper-page').value);
  $('paper-zoom').onclick = () => {
    const zoom = $('paper-zoom').getAttribute('aria-pressed') !== 'true';
    $('paper-zoom').setAttribute('aria-pressed', String(zoom));
    $('paper-zoom').textContent = zoom ? '适合宽度' : '放大原卷';
    $('paper-image-wrap').classList.toggle('is-zoomed', zoom);
    sizeImage();
  };
  function sizeImage() {
    const image = $('paper-image'),
      stage = $('paper-image-stage'),
      p = source?.pages[pageNumber - 1];
    const width = stage.clientWidth;
    if (!p || !width) return;
    const ratio = p.height / p.width,
      sideways = rotation % 180 !== 0;
    const imageWidth = sideways ? width / ratio : width,
      imageHeight = imageWidth * ratio;
    stage.style.height = `${sideways ? imageWidth : imageHeight}px`;
    image.style.width = `${imageWidth}px`;
    image.style.transformOrigin = '0 0';
    image.style.transform =
      rotation === 90
        ? `translateX(${imageHeight}px) rotate(90deg)`
        : rotation === 180
          ? `translate(${imageWidth}px,${imageHeight}px) rotate(180deg)`
          : rotation === 270
            ? `translateY(${imageWidth}px) rotate(270deg)`
            : 'none';
  }
  $('paper-rotate').onclick = () => {
    rotation = (rotation + 90) % 360;
    sizeImage();
  };
  // Resizing the preview can change the observed stage height. Apply that write
  // in the next frame so opening the preview cannot re-enter the observer.
  new ResizeObserver(() => requestAnimationFrame(sizeImage)).observe($('paper-image-stage'));
  // Native focus/scrollIntoView must reserve the actual sticky transport height,
  // which wraps differently on iPad, phone and larger text settings.
  new ResizeObserver(() => {
    document.documentElement.style.setProperty(
      '--paper-player-height',
      `${$('paper-audio-panel').getBoundingClientRect().height}px`,
    );
  }).observe($('paper-audio-panel'));
  $('paper-image').onload = () => {
    sizeImage();
    if (!upcomingPageSrc || prefetchedPages.has(upcomingPageSrc)) return;
    prefetchedPages.add(upcomingPageSrc);
    const preload = new Image();
    preload.decoding = 'async';
    preload.src = upcomingPageSrc;
  };
  $('paper-image').onerror = () => {
    $('paper-image-error').hidden = false;
  };
  $('paper-image-retry').onclick = () => showSource(source, pageNumber, true);
  $('paper-references').onclick = async (event) => {
    const next = catalogue.sources.find(
      (s) => s.id === event.target.closest('[data-source-ref]')?.dataset.sourceRef,
    );
    if (!next) return;
    const needsConfirmation = ['marking', 'script', 'full', 'commentary'].includes(next.role);
    if (needsConfirmation) {
      const generation = loadingGeneration;
      const request = ++sourceRequest;
      const accepted = await confirmAction('打开参考资料？', '这份参考资料可能显示答案或原稿。', '打开资料');
      if (!accepted || generation !== loadingGeneration || request !== sourceRequest) return;
    }
    if (await showSelectedSource(next, needsConfirmation))
      $('paper-source-title').focus({ preventScroll: true });
  };
  $('paper-source-summary').textContent =
    `已整理 ${catalogue.sources.length} 份原件。页面沿用原 PDF 页码，重复版本按原文件名称区分。`;
  await applySelection();
  return {
    getSaveState: () => paperStudy.getSaveState(),
    async show(view, options = {}) {
      if (view === 'hidden') {
        ++loadingGeneration;
        selectionInterrupted ||= selectionBusy;
        selectionBusy = false;
        player.cancel();
        paperStudy.suspend();
        return;
      }
      const listening = view === 'listening';
      host.classList.toggle('paper-listening', listening);
      search.closest('label').hidden = listening;
      host.querySelector('.paper-heading h1').textContent = listening ? 'Past Paper 听力' : '原卷资料库';
      host.querySelector('.paper-heading p').textContent = listening
        ? '选择原卷的年份、Part 和 Task，题页、原音与字幕一起练。'
        : libraryIntro;
      $('paper-paper').closest('label').hidden = listening;
      $('paper-paper').disabled = listening;
      if (options.paper) {
        showLibraryPanel(false);
        selections[activeView] = { ...selection };
        activeView = view;
        const p = options.paper;
        selection = {
          year: Number(p.year),
          variant: p.variant,
          paper: 3,
          part: p.part,
          task: Number(p.task),
        };
        const applied = await applySelection();
        if (applied && session?.id === p.sessionId) {
          if (options.paperReplay) {
            const sentence = session.sentences.find((s) => s.id === p.sentenceId);
            if (sentence) {
              setReview(true);
              renderTranscript();
              setFollow(true);
              await player.playRange(sentence.start, sentence.end);
            }
          } else paperStudy.open(p.sentenceId);
        }
        return;
      }
      if (view !== activeView) {
        selections[activeView] = { ...selection };
        selection = { ...selections[view] };
        activeView = view;
        if (listening) selection.paper = 3;
        await applySelection();
      } else if (
        selectionInterrupted ||
        (!selectionBusy &&
          !session &&
          selection.paper === 3 &&
          catalogue.sessions.some((s) => s.id === `${selection.year}-${selection.variant}`))
      ) {
        await applySelection();
      }
    },
    pause: () => player.cancel(),
  };
}
