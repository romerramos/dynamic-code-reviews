/* Offline review UI. No framework, build step, network requests or code execution. */
'use strict';
(() => {
  const {snapshot, review, symbols} = JSON.parse(document.getElementById('data').textContent);
  // Where each name in the review is defined (DCR::Symbols): name → [[file id, side, line, kind], ...].
  const definitions = new Map(Object.entries(symbols || {}));
  const $ = id => document.getElementById(id);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const pathFit = ReviewTools.pathFit;
  const icon = name => (window.ReviewIcons[name] || '').replace('class="lucide', 'class="review-icon lucide').replace('<svg', '<svg aria-hidden="true" focusable="false"');
  const files = new Map(snapshot.files.map(file => [file.id, file]));
  const filesByPath = new Map(snapshot.files.map(file => [file.path, file]));
  const hunkFiles = new Map(snapshot.files.flatMap(file => file.hunks.map(hunk => [hunk.id, file])));
  const fullAnchor = file => file ? `full:${file.id}` : '';
  snapshot.files.forEach(file => hunkFiles.set(fullAnchor(file), file));
  // What this revision changed since the one before it (ReviewSeries.since): its own diff, read
  // beside the whole change. Its ranges are not the snapshot's, so a comment is found and written
  // there by its line in the file as it is now.
  // What a checkout has not committed (ReviewSeries.uncommitted) is such a diff too: its last commit
  // against the code as it is. Each is read in the walkthrough's order, so a file comes where its step is.
  const lastView = review.history?.since?.files?.length ? review.history.since : null;
  const uncommittedView = review.history?.uncommitted?.files?.length ? review.history.uncommitted : null;
  // The reader view of each such diff: 'since' is the last update, 'uncommitted' what is not committed.
  const diffView = view => view === 'since' ? lastView : view === 'uncommitted' ? uncommittedView : null;
  [lastView, uncommittedView].forEach(view => view?.files.forEach(file => file.hunks.forEach(hunk => { hunk.since = true; })));
  const anchoredTo = (comment, hunk, file, side) => hunk.since
    ? side === 'new' && comment.side === 'new' && !!file && hunkFiles.get(comment.hunk) === file
    : [hunk.id, fullAnchor(file)].includes(comment.hunk) && comment.side === side;
  const views = () => ['overview', 'files', ...(lastView ? ['since'] : []), ...(uncommittedView ? ['uncommitted'] : []), ...layers.map(layer => layer.id)];
  const layers = review.groups.flatMap((group, groupIndex) => group.layers.map((layer, layerIndex) => ({...layer, group, id:`g${groupIndex}l${layerIndex}`})));
  const feedback = ReviewTools.overviewFeedback(review);
  const generatedComments = feedback.comments;
  // Published before the agent finished: the reader starts on the code while comments arrive.
  const inProgress = review.status === 'in_progress';
  let comments = [];
  const storageKey = `dynamic-review:${snapshot.fingerprint}${review.history ? `:${review.history.series}:${review.history.revision}` : ""}`;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(storageKey) || '{}'); } catch { /* file:// storage may be disabled */ }
  // The view starts as the Overview and is settled once the page is built (see ReviewTools.landing):
  // the reader comes back to the file, and the place in it, where they stopped.
  const state = {notes:{}, personalComments:[], resolvedComments:[], fileOpen:{}, groupOpen:{}, componentFiles:{}, ...saved, view:'overview'};
  const focusOrder = ReviewTools.focusFiles(layers, files);
  let focusMode = true;
  try { focusMode = localStorage.getItem('dynamic-review:reading-mode') !== 'walkthrough'; } catch { /* Keep the default when storage is unavailable. */ }
  const fileReadingActive = () => focusMode && layers.some(layer => layer.id === state.view);
  // ?embed: the review in an agent app's side panel (T3 Code, Codex, Claude). One bar on top (Guide or
  // Files, which changes, ⋯), a line saying where you are with its list, and the review's own bar at
  // the bottom; no header, list or Your review. The diff is unified, with one line-number column.
  const embedded = /[?&]embed(?:[=&]|$)/.test(location.search || '');
  let focusIndex = 0;
  // Since revision reads like a step in file by file: one file whole, its changes marked, with a pager.
  let sinceIndex = 0;
  const diffReading = () => !!diffView(state.view);
  const pagedReading = () => fileReadingActive() || diffReading();
  const readingKey = () => diffReading() ? `${state.view}:${sinceIndex}` : focusOrder[focusIndex]?.file;
  // Each diff in the walkthrough's order: by the first place its file is read.
  const walkOrder = new Map();
  focusOrder.forEach((entry, index) => { const path = files.get(entry.file)?.path; if (path && !walkOrder.has(path)) walkOrder.set(path, index); });
  [lastView, uncommittedView].forEach(view => view?.files.sort((a, b) => (walkOrder.get(a.path) ?? 1e9) - (walkOrder.get(b.path) ?? 1e9)));
  // Which changes the list shows: the whole branch (or pull request), what is not committed, or the
  // last update. Opening one of those diffs chooses its scope; the tabs change only the list.
  const scopeOf = view => view === 'since' ? 'last' : view === 'uncommitted' ? 'uncommitted' : null;
  const scopeNow = () => state.scope === 'uncommitted' && uncommittedView || state.scope === 'last' && lastView ? state.scope : 'branch';
  const scopeDiff = scope => scope === 'last' ? lastView : scope === 'uncommitted' ? uncommittedView : null;
  const scopeName = view => view === 'since' ? `Last update, revision ${review.history.revision}` : 'Not committed';
  // What a scope is called wherever the page says which one you read: its tab, a step's top line, the bar.
  const scopeTitle = scope => scope === 'last' ? 'Last update' : scope === 'uncommitted' ? 'Not committed' : review.history?.origin_mode === 'pr' ? 'PR' : 'Branch';
  // The walkthrough reads Not committed and Last update too: a step shows only that scope's files,
  // each with that scope's own diff. Both diffs end at the working tree, so a change's note stays on
  // the scope's change that overlaps it, by line in the file as it is now.
  const stepDiff = () => focusMode ? null : scopeDiff(scopeNow());
  const diffFileOf = (diff, file) => diff?.files.find(other => other.path === file.path);
  // A step holds a file in a scope when some of that file's changes there are this step's to explain.
  const stepHolds = (layer, item, diff) => (scopedHunks(layer, item, files.get(item.file), diff)?.hunks.length || 0) > 0;
  const inScope = layer => { const diff = stepDiff(); return !diff || layer.items.some(item => stepHolds(layer, item, diff)); };
  // The steps read in this scope, and where a step is among them: 'Last update · step 3 of 3'.
  const stepSequence = () => layers.filter(layer => inScope(layer) || layer.id === state.view);
  const stepPlace = layer => {
    const sequence = stepSequence();
    return `${review.history && !focusMode ? `${scopeTitle(scopeNow())} · step` : 'Step'} ${sequence.indexOf(layer) + 1} of ${sequence.length}`;
  };
  const scopedLayer = layer => {
    const diff = stepDiff();
    if (!diff) return layer;
    const items = layer.items.filter(item => stepHolds(layer, item, diff));
    const kept = new Set(items.map(item => item.file));
    const tests = (layer.related_tests || []).map(group => ({...group, entities: group.entities.filter(id => kept.has(id)), files: group.files.filter(id => kept.has(id))}));
    return {...layer, items, related_tests: tests.filter(group => group.files.length && group.entities.length)};
  };
  const lineSpan = hunk => [hunk.new_start, hunk.new_start + Math.max(hunk.new_count, 1) - 1];
  const overlapping = (a, b) => { const [a1, a2] = lineSpan(a), [b1, b2] = lineSpan(b); return a1 <= b2 && b1 <= a2; };
  // This step's part of a file in the scope's diff: the changes its notes explain (or, for one no
  // step explains, the file's first step), each with the note of the change it overlaps.
  function scopedHunks(layer, item, file, diff) {
    const theirs = diffFileOf(diff, file);
    if (!theirs) return null;
    const explained = (owner, hunk) => owner.items.some(entry => entry.file === file.id && file.hunks.some(branch => Object.hasOwn(entry.summaries || {}, branch.id) && overlapping(branch, hunk)));
    const ownerOf = hunk => layers.find(owner => explained(owner, hunk)) || layers.find(owner => owner.items.some(entry => entry.file === file.id));
    const hunks = theirs.hunks.filter(hunk => ownerOf(hunk)?.id === layer.id);
    const used = new Set();
    const summaries = {};
    hunks.forEach(hunk => {
      const branch = file.hunks.find(candidate => !used.has(candidate.id) && Object.hasOwn(item.summaries || {}, candidate.id) && overlapping(candidate, hunk));
      if (branch) { used.add(branch.id); summaries[hunk.id] = item.summaries[branch.id]; noteSource.set(hunk.id, branch.id); } else summaries[hunk.id] = '';
    });
    return {hunks, summaries, all: theirs.hunks};
  }
  let scopedStep = null;
  // A change of Not committed or Last update read under a branch change's note: that change's id, for its pictures.
  const noteSource = new Map();
  let selectedChange = null;
  const fullContextCache = new Map();
  const components = layer => ReviewTools.componentGroups(layer.items, files);
  const componentKey = (layer, component) => `${layer.id}:${component.key}`;
  const activeComponentFile = (layer, component) => component.items.find(item => item.file === state.componentFiles[componentKey(layer, component)])?.file || component.items[0].file;
  function activateComponentFile(layer, file) {
    const component = components(layer).find(component => component.items.some(item => item.file === file));
    if (component) state.componentFiles[componentKey(layer, component)] = file;
  }
  const componentScroll = new Map();
  state.viewedFiles = ReviewTools.viewedFiles(snapshot, layers, saved);
  delete state.viewed;
  const fileViewed = file => state.viewedFiles.includes(file.path);
  let verdict = null; // JevMyPR's, on the served page once the reviewer turned it on (ReviewVerdict.set)
  // The files that need you: those JevMyPR wants a person on, or every file without its verdict.
  // The list's foot counts them, and only them, so reading one is what moves it.
  function needYou() {
    const yours = [...files.values()].filter(file => !verdict?.files || verdict.files[file.path] === 'human');
    return {yours, left: yours.filter(file => !fileViewed(file))};
  }
  // A scope's files that are still in the change, the ones there is something to review in.
  const scopeFiles = scope => (scopeDiff(scope)?.files || []).map(file => filesByPath.get(file.path)).filter(Boolean);
  const scopeWords = scope => scope === 'last' ? 'in this update' : 'not committed';
  function renderProgress() {
    const {yours, left} = needYou();
    // In Last update (or Not committed) the foot counts that scope's files, and says what the PR holds besides.
    const scope = scopeNow();
    const inScopeFiles = scope === 'branch' ? null : scopeFiles(scope);
    const counted = inScopeFiles || yours;
    const open = inScopeFiles ? inScopeFiles.filter(file => !fileViewed(file)) : left;
    const done = counted.length - open.length;
    const noun = inScopeFiles ? scopeWords(scope) : 'files';
    // JevMyPR can leave nothing for a person: say so, not "All 0 files reviewed".
    $('progress').innerHTML = open.length ? `<strong>${done} of ${counted.length}</strong> ${noun} reviewed` : counted.length || inScopeFiles ? `<strong>All ${counted.length}</strong> ${noun} reviewed` : '<strong>No human review needed</strong>';
    $('progress-left').innerHTML = open.length ? `${open.length} left` : icon('check');
    const rest = inScopeFiles ? left.filter(file => !inScopeFiles.includes(file)).length : 0;
    $('progress-rest').hidden = !inScopeFiles;
    $('progress-rest').textContent = !inScopeFiles ? '' : rest ? `${rest} more in the ${scopeTitle('branch')} ${rest === 1 ? 'needs' : 'need'} you` : `Nothing else in the ${scopeTitle('branch')} needs you`;
    document.body.dataset.progress = $('progress').textContent; // for a theme that draws a status line
    $('progress-bar').max = Math.max(1, counted.length);
    $('progress-bar').value = done;
    if ($('progress-list').matches?.(':popover-open')) $('progress-list').innerHTML = progressListHTML();
  }
  // Pressed, the foot lists what is left by step, in reading order, each opening where its step reads
  // it; what was reviewed folds under it. With a verdict it says why the count is not every file.
  function progressListHTML() {
    const {yours, left} = needYou();
    const firstLayer = file => layers.find(layer => layer.items.some(item => item.file === file.id));
    const row = file => {
      const slash = file.path.lastIndexOf('/');
      return `<li${fileViewed(file) ? ' class="is-viewed"' : ''}><button type="button" data-file-link="${file.id}" data-file-layer="${firstLayer(file)?.id || ''}" title="${escape(file.path)}"><span class="progress-list-name">${escape(file.path.slice(slash + 1))}</span><span class="progress-list-dir">${escape(file.path.slice(0, Math.max(0, slash)))}</span></button></li>`;
    };
    const placed = new Set();
    const steps = layers.map(layer => {
      const group = review.groups.find(entry => entry.layers.includes(layer));
      const rows = layer.items.map(item => files.get(item.file)).filter(file => left.includes(file) && !placed.has(file));
      rows.forEach(file => placed.add(file));
      return rows.length ? `<h3>${escape(titleWithoutNumber(group?.layers.length === 1 ? group.title : layer.title))}</h3><ul>${rows.map(row).join('')}</ul>` : '';
    }).join('');
    const count = kind => [...files.values()].filter(file => verdict?.files?.[file.path] === kind).length;
    const others = [count('llm') && `${count('llm')} it says an LLM can review`, count('none') && `${count('none')} it says need no review`].filter(Boolean).join(' and ');
    const why = verdict?.files && yours.length < files.size ? `<p>JevMyPR wants a person on ${yours.length} of the ${files.size} files.${others ? ` The ${others} were marked reviewed for you.` : ''}</p>` : '';
    // How JevMyPR's board got there: its summary, then the verdict and each member's pick, as text.
    const board = ReviewTools.boardVotes(verdict);
    const boardHTML = board ? `${board.summary ? `<p class="progress-list-summary">${escape(board.summary)}</p>` : ''}${board.head ? `<h3>${escape(board.head)}</h3><dl class="progress-list-board">${board.votes.map(vote => `<div${vote.pick ? '' : ' class="is-quiet"'}><dt>${escape(vote.who)}</dt><dd${vote.chosen ? ' class="is-chosen"' : ''}>${vote.pick ? escape(vote.pick) : 'Did not answer'}</dd><dd>${escape(vote.confidence)}</dd><dd title="${escape(vote.model)}">${escape(vote.model)}</dd></div>`).join('')}</dl>` : ''}` : '';
    const reviewed = focusOrder.map(item => files.get(item.file)).filter((file, index, all) => yours.includes(file) && fileViewed(file) && all.indexOf(file) === index);
    const title = left.length ? `${left.length} ${left.length === 1 ? 'file still needs' : 'files still need'} you` : yours.length ? `All ${yours.length} files reviewed` : 'No human review needed';
    return `<h2>${title}</h2>${why}${boardHTML}${steps}${reviewed.length ? `<details class="progress-list-done"${left.length ? '' : ' open'}><summary>Reviewed · ${reviewed.length}</summary><ul>${reviewed.map(row).join('')}</ul></details>` : ''}`;
  }
  const fileOpen = file => Object.hasOwn(state.fileOpen, file.path) ? state.fileOpen[file.path] : !fileViewed(file);
  const progress = items => ReviewTools.fileProgress(items.map(item => files.get(item.file).path), state.viewedFiles);
  const progressText = value => `${value.viewed} of ${value.total} files reviewed`;
  state.resolvedComments = Array.isArray(state.resolvedComments) ? state.resolvedComments.filter(id => typeof id === 'string') : [];
  state.personalComments = Array.isArray(state.personalComments) ? state.personalComments.filter(comment => typeof comment.id === 'string' && comment.id.startsWith('mine-') && typeof comment.subject === 'string' && (comment.general === true || ReviewTools.anchor(snapshot, comment))) : [];
  // A thread resolved on GitHub is resolved here too (the served page hands it over); the reader's
  // own Resolve is theirs, kept apart from it.
  let githubResolved = {};
  function refreshComments() { comments = [...generatedComments.map(comment => ({...comment, personal:false})), ...state.personalComments.map(comment => ({...comment, personal:true}))].map(comment => ({...comment, resolved:state.resolvedComments.includes(comment.id) || !!githubResolved[comment.id], githubResolved:githubResolved[comment.id] || null})); }
  refreshComments();
  const tabletLayout = matchMedia('(max-width: 1199px)');
  let layoutChoice = 'unified';
  let layout = 'unified';
  // Embedded, a unified row keeps one line number: the old one on a removed line, else the new one.
  const oneGutter = (row, kind) => row.replace(kind === 'del' ? /<td class="gutter[^"]*"[^>]*data-side="new"[^>]*>[\s\S]*?<\/td>/ : /<td class="gutter[^"]*"[^>]*data-side="old"[^>]*>[\s\S]*?<\/td>/, '');
  let categoryFilter = 'All';
  let selection = null;
  let editorRange = null;
  let editingID = null;
  let showComments = true;
  // What the reader is still writing is kept as they type: a comment on a line, a reply, the review's
  // summary. A reload, a new revision or a closed box never takes it; sending it, or Cancel, does.
  // It stays in this browser, under a key the server is not sent: unsent words are the reader's own.
  const draftsKey = `dcr-drafts:${snapshot.fingerprint}${review.history ? `:${review.history.series}` : ''}`;
  let draftStore = {};
  try { draftStore = JSON.parse(localStorage.getItem(draftsKey) || '{}') || {}; } catch { /* kept for this page only */ }
  const drafts = window.ReviewDrafts = {
    get: id => draftStore[id] || '',
    set(id, text) {
      if (text) draftStore[id] = text; else delete draftStore[id];
      try { localStorage.setItem(draftsKey, JSON.stringify(draftStore)); } catch { /* kept for this page only */ }
    }
  };
  // Display preferences are global to the reviewer, not to one review, so they live under
  // their own key. A served review mirrors the key to the server (see live/live.js).
  const settingsKey = 'dynamic-review:settings';
  const settings = {colorMode:null, theme:null, syntaxTheme:null, ignoreWhitespace:false};
  try { Object.assign(settings, JSON.parse(localStorage.getItem(settingsKey) || '{}')); } catch { /* defaults apply */ }
  // A saved look is kept as it is, whatever the defaults were when it was saved: a change of
  // defaults reaches only a reviewer who has never chosen one.
  // The themes this page was rendered with are the options of its Theme menu.
  const themes = [...($('theme')?.options || [])].map(option => option.value);
  if (!themes.includes(settings.theme)) settings.theme = themes[0] || 'aida';
  // What the chosen theme asks for: the mode it looks best in, the syntax colours that suit it.
  const themeHint = key => [...($('theme')?.options || [])].find(option => option.value === settings.theme)?.dataset[key];
  // Until the reviewer picks a colour mode, the theme's own; with none, the system's.
  if (!['system', 'light', 'dark'].includes(settings.colorMode)) settings.colorMode = themeHint('mode') || 'system';
  // ?mode=dark, light or system sets the mode for this visit without saving it: an agent app that
  // shows the review in its own browser passes its own look (T3 Code's tab reports T3's appearance,
  // so it passes system). Choosing a mode in Settings ends the override.
  let hostMode = /[?&]mode=(system|light|dark)(?:&|$)/.exec(location.search || '')?.[1] || null;
  const colorMode = () => hostMode || settings.colorMode;
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');
  const shownMode = () => colorMode() === 'system' ? (darkQuery.matches ? 'dark' : 'light') : colorMode();
  // A theme's own syntax colours can differ by mode: Terminal reads Catppuccin in the dark, Rosé Pine in the light.
  const ownSyntax = mode => themeHint(mode === 'light' ? 'syntaxLight' : 'syntaxDark') || 'classic';
  if (![...($('syntax-theme')?.options || [])].some(option => option.value === settings.syntaxTheme)) settings.syntaxTheme = ownSyntax(shownMode());
  settings.ignoreWhitespace = settings.ignoreWhitespace === true;
  // Changing mode takes the theme's syntax colours along, unless the reviewer picked others.
  const changeMode = change => { const own = settings.syntaxTheme === ownSyntax(shownMode()); change(); if (own) settings.syntaxTheme = ownSyntax(shownMode()); };
  const shownRows = (hunk, mode) => ReviewTools.displayRows(hunk.rows[mode], mode, settings.ignoreWhitespace);
  function applySettings() {
    const root = document.documentElement;
    // A theme is a pair of daisyUI themes, NAME-light and NAME-dark; data-mode says which is on.
    root.dataset.mode = shownMode();
    root.dataset.theme = `${settings.theme}-${root.dataset.mode}`;
    root.dataset.syntax = settings.syntaxTheme;
    document.querySelectorAll('[data-color-mode]').forEach(button => button.setAttribute('aria-pressed', button.dataset.colorMode === colorMode()));
    $('theme').value = settings.theme;
    $('syntax-theme').value = settings.syntaxTheme;
    $('whitespace-toggle').checked = settings.ignoreWhitespace;
    // The tab's icon is the mark as the theme paints it in the header.
    const mark = document.querySelector('.brand-icon svg');
    const tab = document.querySelector('link[rel="icon"]');
    if (mark?.cloneNode && tab) {
      const copy = mark.cloneNode(true);
      [['rect', 'fill'], ['path', 'stroke'], ['circle', 'fill']].forEach(([shape, paint]) => copy.querySelector(shape).setAttribute(paint, getComputedStyle(mark.querySelector(shape))[paint]));
      tab.href = `data:image/svg+xml,${encodeURIComponent(copy.outerHTML)}`;
    }
  }
  function saveSettings() {
    try { localStorage.setItem(settingsKey, JSON.stringify(settings)); } catch { /* applies to this page only */ }
  }
  const highlightCache = new Map();

  // The short title written for your own comment, or for one from GitHub, is kept on the comment, so
  // every place draws it from the first paint. The served page's live script hands over titles as they arrive.
  window.ReviewOwnTitles = {
    set(id, title) {
      const own = state.personalComments.find(entry => entry.id === id);
      const comment = own || generatedComments.find(entry => entry.id === id && entry.author);
      if (!comment || !title || comment.title === title) return;
      comment.title = title;
      if (own) persist();
      refreshComments(); render();
    }
  };
  let adopting = false; // drawing another tab's save: writing it back would start the two tabs answering each other
  function persist() {
    let stored = true;
    if (!adopting) try { localStorage.setItem(storageKey, JSON.stringify(state)); } catch { stored = false; }
    queueBar();
    renderProgress();
    return stored;
  }
  // Another tab of this review saved: this one takes what was read, resolved and written there,
  // or its next save (a scroll is enough) would put back the older copy. Its own place stays.
  window.addEventListener('storage', event => {
    if (event.key !== storageKey || !event.newValue) return;
    let next;
    try { next = JSON.parse(event.newValue); } catch { return; }
    ['viewedFiles', 'autoReviewed', 'resolvedComments', 'personalComments', 'notes'].forEach(part => { if (part in next) state[part] = next[part]; });
    adopting = true;
    try { refreshComments(); render(); } finally { adopting = false; }
  });
  const bulletList = items => items?.length ? `<ul>${items.map(item => `<li>${escape(item)}</li>`).join('')}</ul>` : '';
  const flow = steps => steps?.length ? `<div class="flow" role="img" aria-label="${escape(steps.join(' → '))}">${steps.map((step, index) => `${index ? '<b aria-hidden="true">→</b>' : ''}<span>${escape(step)}</span>`).join('')}</div>` : '';
  const hunkIDs = layer => layer.items.flatMap(item => Object.keys(item.summaries || {}));
  const layerComments = layer => comments.filter(comment => hunkIDs(layer).includes(comment.hunk) || layer.items.some(item => comment.hunk === fullAnchor(files.get(item.file))));
  const titleWithoutNumber = title => title.replace(/^\d+\s*[·.]\s*/, '');

  // Templates show where their preview stands, so rendered ones are easy to find again.
  function navPreviewMark(file) {
    if (!previewEligible(file)) return '';
    const status = previewState(file.path);
    const label = {fresh:'New preview ready', ready:'Preview ready', requested:'Preview requested', working:'Building preview', selected:'Selected for preview'}[status];
    return label ? `<span class="nav-preview is-${status}" title="${label}" aria-label="${label}">${icon(status === 'requested' ? 'clock' : 'scan-text')}</span>` : '';
  }
  // The keyboard is in one of three panes: the sidebar ('nav'), what is being read ('main') and Your
  // review ('ledger') while it is open. The page shows which with a ring. Tab, Ctrl+H and Ctrl+L,
  // and a click move it.
  let pane = 'nav';
  // In a component's box the row is the file being read (Ruby or Template), not the box's title:
  // J and K go from one to the other, and the keyboard is seen to.
  const currentNavRow = () => $('navigation').querySelector('.nav-component-files [aria-current="location"]') || $('navigation').querySelector('[aria-current="location"]') || $('navigation').querySelector('[aria-current="page"]') || $('navigation').querySelector('button');
  const shown = node => !!node?.getClientRects().length;
  // Your review lists comments, each with one thing to open: its conversation when it has one (the
  // served review adds that), else its place in the code. An open conversation covers the list.
  const ledgerRows = () => [...$('ledger-body').querySelectorAll('.ledger-item')].map(item => item.querySelector('[data-dcr-open]') || item.querySelector('.ledger-jump, .ledger-place')).filter(shown);
  const conversation = () => { const view = $('ledger').querySelector('.dcr-detail'); return view && !view.hidden ? view : null; };
  const panes = () => ['nav', 'main', 'ledger'].filter(name => name === 'main' || shown(name === 'nav' ? $('navigation') : $('ledger')));
  function setPane(name, focus = true) {
    if (!panes().includes(name)) name = 'main'; // focus mode hides the sidebar; Your review may be closed
    pane = name;
    document.body.dataset.pane = name;
    if (!focus) return;
    const target = name === 'main' ? $('content') : name === 'nav' ? currentNavRow()
      : conversation()?.querySelector('[data-dcr-back]') || ledgerRows().find(row => row === document.activeElement) || ledgerRows()[0] || $('ledger-close');
    target?.focus({preventScroll:true});
    if (name === 'main') cursor(); // in a diff, the keyboard is on a line
  }
  // Tab goes round the panes; Ctrl+H and Ctrl+L go to the one on the left or right and stop at the ends.
  function movePane(delta, wrap = false) {
    const order = panes();
    const at = order.indexOf(pane) + delta;
    const next = wrap ? order[(at + order.length) % order.length] : order[at];
    if (next) setPane(next);
  }
  // Space opens a menu of commands, each one more key away (the leader key of a modal editor, with
  // its menu shown). The menu lists only what this page can do now; Space again marks the file.
  let leader = null; // the commands on offer while the menu is open
  const leaderMenu = document.createElement('div');
  leaderMenu.id = 'leader-menu';
  leaderMenu.className = 'leader-menu';
  leaderMenu.hidden = true;
  leaderMenu.setAttribute('role', 'menu');
  leaderMenu.setAttribute('aria-label', 'Commands');
  leaderMenu.setAttribute('popover', 'manual');
  document.body.append?.(leaderMenu);
  function findInSidebar() {
    if (document.body.classList.contains('sidebar-collapsed')) $('nav-toggle').click();
    $('search').focus();
  }
  // The served review has a chip for the agent running it; its card is where adversaries are chosen.
  // Opened from the keyboard, the card takes the keyboard: Space lists its switches, S labels its
  // lists of models and efforts, Esc closes it.
  const agentChip = () => { const chip = document.getElementById('dcr-presence'); return shown(chip) ? chip : null; };
  const agentCard = () => { const card = document.getElementById('dcr-presence-card'); return card && !card.hidden ? card : null; };
  function openAgentCard() {
    if (!agentCard()) agentChip()?.click();
    const card = agentCard();
    if (!card) return;
    card.setAttribute('tabindex', '-1');
    card.focus({preventScroll:true});
  }
  function leaderCommands(markFile) {
    const view = name => document.querySelector(`.dcr-views button[data-view="${name}"]`);
    const inApp = view('app')?.getAttribute('aria-pressed') === 'true';
    const previews = view('previews') || document.querySelector('#preview-list-toggle:not([hidden])');
    const collapsed = document.body.classList.contains('sidebar-collapsed');
    return [
      state.view !== 'overview' && {key:'o', label:'Overview', run: () => { select('overview'); setPane('main'); }},
      state.view !== 'files' && {key:'c', label:'All changes', run: () => { select('files'); setPane('main'); }},
      {key:'e', label: collapsed ? 'Show the sidebar' : 'Hide the sidebar', run: () => { $('nav-toggle').click(); setPane(document.body.classList.contains('sidebar-collapsed') ? 'main' : 'nav'); }},
      view('app') && {key:'a', label: inApp ? 'Back to the code' : 'Open the app', run: () => (inApp ? view('code') : view('app')).click()},
      previews && {key:'p', label:'Template previews', run: () => previews.click()},
      state.view !== 'overview' && {key:'l', label: ledgerOpen() ? 'Hide your review' : 'Show your review', run: () => { setLedger(!ledgerOpen()); setPane(ledgerOpen() ? 'ledger' : 'main'); }},
      {key:'d', label:'Review details', run: () => $('context-toggle').click()},
      agentChip() && {key:'g', label:'Agents and adversaries', run: openAgentCard},
      {key:'/', label:'Find a file or a line of code', run: findInSidebar},
      {key:',', label:'Settings', run: () => openSettings()},
      {key:'?', label:'Every key', run: () => $('keys-dialog').showModal()},
      {key:' ', label:'Mark the file reviewed, or not', run: markFile}
    ].filter(Boolean);
  }
  // What is open over the page: a dialog, or a menu or popover that floats.
  // The composer under a line counts too, while the keyboard is in it.
  const openOverlay = () => document.activeElement?.closest?.('#inline-composer') || document.querySelector('dialog[open]') || agentCard() || [...document.querySelectorAll('[popover]')].find(node => node !== leaderMenu && node.getAttribute('role') !== 'tooltip' && node.matches(':popover-open')) || null;
  // Over the page the commands are the overlay's own: each of its buttons under a letter of its
  // label, and Q to close it. The sidebars are out of reach there, so they are not offered.
  function overlayCommands(overlay) {
    const taken = new Set(['q', ' ']);
    const closes = button => button.matches('[rel="prev"], [data-close], [data-gh-close], [data-dcr-close], [data-composer-close], [data-composer-cancel], [data-close-comment], [aria-label^="Close"]');
    const shut = [...overlay.querySelectorAll('button')].find(button => shown(button) && closes(button));
    const commands = [{key:'q', label:'Close this', run: () => shut ? shut.click() : overlay.close ? overlay.close() : overlay === agentCard() ? agentChip()?.click() : overlay.hidePopover?.()}];
    const seen = new Set();
    // Its buttons, and its choices: a label around a radio button or a checkbox picks that.
    [...overlay.querySelectorAll('button, summary, label')].forEach(button => {
      const choice = button.tagName === 'LABEL' ? button.querySelector('input[type="radio"], input[type="checkbox"]') : null;
      if (button.tagName === 'LABEL' && (!choice || choice.disabled)) return;
      if (commands.length >= 14 || !shown(button) || button.disabled || closes(button) || button.closest('#leader-menu')) return;
      // A button that shows only a mark (A+, an icon) is named by its label for screen readers.
      const text = button.textContent.trim();
      const label = (text.length > 2 ? text : button.getAttribute('aria-label') || button.title || text).replace(/\s+/g, ' ');
      if (!label || label.length > 44 || seen.has(label)) return;
      const key = [...label.toLowerCase()].find(letter => /[a-z0-9]/.test(letter) && !taken.has(letter));
      if (!key) return;
      taken.add(key); seen.add(label);
      commands.push({key, label: choice?.checked ? `${label} (chosen)` : label, run: () => { if (choice) choice.click(); else { button.focus(); button.click(); } }});
    });
    return commands;
  }
  function openLeader(commands, overlay = null, prefix = false) {
    leader = commands;
    leaderMenu.innerHTML = `<h2>${prefix ? 'Prefix' : 'Menu'}</h2><ul>${leader.map(command => `<li><button type="button" role="menuitem" data-leader="${escape(command.key)}"><kbd>${command.key === ' ' ? 'space' : escape(command.key)}</kbd><span>${escape(command.label)}</span></button></li>`).join('')}</ul><p><kbd>esc</kbd> close</p>`;
    // Inside an open dialog, so it is drawn over it and its rows can be clicked; then into the top layer.
    (overlay?.tagName === 'DIALOG' ? overlay : document.body).append(leaderMenu);
    leaderMenu.hidden = false;
    try { leaderMenu.showPopover(); } catch { /* shown in place where popovers are not supported */ }
    document.body.dataset.leader = prefix ? 'prefix' : ''; // for a theme that shows the mode
  }
  function endLeader() {
    leader = null;
    try { leaderMenu.hidePopover(); } catch { /* it was not a popover */ }
    leaderMenu.hidden = true;
    delete document.body.dataset.leader;
  }
  function runLeader(key) {
    const command = leader?.find(entry => entry.key === key);
    endLeader();
    command?.run();
    return !!command;
  }
  leaderMenu.addEventListener?.('click', event => { const item = event.target.closest('[data-leader]'); if (item) runLeader(item.dataset.leader); });
  // Marks viewed, or not, the file the keyboard is on: the sidebar row that has it, else the file being read.
  function markKeyboardFile() {
    const active = document.activeElement;
    const row = $('navigation').contains?.(active) && active.closest('[data-file-link]');
    const file = row ? files.get(row.dataset.fileLink) : readingFile();
    if (file) markViewed(file, !fileViewed(file));
  }
  // The file being read: the one shown in file-by-file mode, the one scrolled to in a walkthrough step.
  const readingFile = () => diffReading() ? filesByPath.get(diffView(state.view).files[sinceIndex]?.path) : files.get(fileReadingActive() ? focusOrder[focusIndex]?.file : state.navFile);
  // The next or previous stop in the sidebar, from the top: Overview, All changes, then every file
  // in reading order across the steps, each opened where it is read. onlyFiles: from file to file,
  // never on to Overview or All changes; from there the next is the first file and the previous nothing.
  function stepFile(delta, onlyFiles = false) {
    const OVERVIEW = -2, ALL = -1;
    if (diffReading()) { if (diffView(state.view).files[sinceIndex + delta]) sinceFile(sinceIndex + delta); return; }
    const at = focusOrder.findIndex(entry => entry.layer.id === state.view && entry.file === state.navFile);
    const first = focusOrder.findIndex(entry => entry.layer.id === state.view);
    // On a step with no file reached yet, J opens its first and K the one before it.
    const from = state.view === 'overview' ? OVERVIEW : state.view === 'files' ? ALL
      : fileReadingActive() ? focusIndex : at >= 0 ? at : first - (delta > 0 ? 1 : 0);
    if (onlyFiles && from < 0 && (delta < 0 || !focusOrder.length)) return;
    const to = Math.max(onlyFiles ? 0 : OVERVIEW, Math.min(focusOrder.length - 1, from + delta));
    if (to === from && (at >= 0 || from < 0 || fileReadingActive())) return;
    if (to === OVERVIEW) select('overview');
    else if (to === ALL) select('files');
    else navigateFile(focusOrder[to].layer, focusOrder[to].file);
  }
  // The file before or after this one that still needs you (not marked viewed), skipping the rest.
  // From Overview or All changes it is the first such file, or the last.
  function stepUnviewed(delta) {
    const at = state.view === 'overview' || state.view === 'files' ? (delta > 0 ? -1 : focusOrder.length)
      : fileReadingActive() ? focusIndex
      : focusOrder.findIndex(entry => entry.layer.id === state.view && entry.file === state.navFile);
    const from = at >= 0 || state.view === 'overview' || state.view === 'files' ? at
      : focusOrder.findIndex(entry => entry.layer.id === state.view) - (delta > 0 ? 1 : 0);
    for (let index = from + delta; index >= 0 && index < focusOrder.length; index += delta) {
      if (!fileViewed(files.get(focusOrder[index].file))) { navigateFile(focusOrder[index].layer, focusOrder[index].file); return; }
    }
    toast(delta > 0 ? 'No file after this one still needs you' : 'No file before this one still needs you');
  }
  // The page's own tip, in the theme: anything with data-tip shows its lines beside it on hover, and
  // a row holding one shows it when the keyboard reaches the row (a row, not a whole pane). The first line is the headline.
  const tip = document.createElement('div');
  tip.id = 'tip';
  tip.className = 'tip';
  tip.hidden = true;
  tip.setAttribute('popover', 'manual');
  tip.setAttribute('role', 'tooltip');
  document.body.append?.(tip);
  let tipFor = null;
  function hideTip() {
    if (!tipFor) return;
    tipFor = null;
    try { tip.hidePopover(); } catch { /* it was not a popover */ }
    tip.hidden = true;
  }
  function showTip(mark) {
    if (mark === tipFor) return;
    tipFor = mark;
    tip.innerHTML = mark.dataset.tip.split('\n').map((line, index) => index ? `<span>${escape(line)}</span>` : `<strong>${escape(line)}</strong>`).join('');
    tip.hidden = false;
    try { tip.showPopover(); } catch { /* no popovers here: it is still positioned */ }
    const at = mark.getBoundingClientRect(), size = tip.getBoundingClientRect();
    const left = at.right + 10 + size.width <= innerWidth - 8 ? at.right + 10 : Math.max(8, at.left - size.width - 10);
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(8, Math.min(innerHeight - size.height - 8, at.top + at.height / 2 - size.height / 2))}px`;
  }
  const tipMark = target => target.closest?.('[data-tip]');
  document.addEventListener('mouseover', event => { const mark = tipMark(event.target); if (mark) showTip(mark); else hideTip(); });
  document.addEventListener('focusin', event => { const mark = event.target.matches?.(':focus-visible') && (tipMark(event.target) || (event.target.matches('button, a, summary') && event.target.querySelector('[data-tip]'))); if (mark) showTip(mark); else hideTip(); });
  document.addEventListener('scroll', hideTip, true);
  // Any key puts the tip away: it is about where the keyboard was. Reaching another row shows that row's.
  document.addEventListener('keydown', hideTip, true);

  // S labels everything that can be clicked in the pane the keyboard is in, as a jump plugin does in
  // an editor: the page dims, each link and button gets a letter or two, and typing them clicks it.
  let hints = null; // {typed, items: [{label, element, tag}]}
  const hintLayer = document.createElement('div');
  hintLayer.id = 'hint-layer';
  hintLayer.className = 'hint-layer';
  hintLayer.hidden = true;
  hintLayer.setAttribute('popover', 'manual');
  hintLayer.setAttribute('aria-hidden', 'true');
  document.body.append?.(hintLayer);
  function endHints() {
    hints = null;
    try { hintLayer.hidePopover(); } catch { /* it was not a popover */ }
    hintLayer.hidden = true;
    hintLayer.replaceChildren();
    delete document.body.dataset.hints;
  }
  function openHints(inside = null) {
    const scope = inside || (pane === 'nav' ? document.querySelector('.sidebar') : pane === 'ledger' ? $('ledger') : document.querySelector('.review-area'));
    const seen = new Set();
    const targets = [...scope.querySelectorAll('a[href], button, summary, label.file-viewed, input, select, textarea, [role="button"]')].filter(element => {
      if (element.disabled || element.closest('label.file-viewed') && element.tagName !== 'LABEL') return false;
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height || box.bottom < 0 || box.top > innerHeight) return false;
      // What is under its middle must be the thing itself: not scrolled under a header, not covered.
      const top = document.elementFromPoint(box.left + Math.min(box.width / 2, 12), box.top + box.height / 2);
      if (!top || !(element.contains(top) || top.contains(element)) || seen.has(element)) return false;
      seen.add(element);
      return true;
    });
    if (!targets.length) return;
    // Home row first; two letters each once there are more targets than letters.
    const LETTERS = 'asdfghjklqwertyuiopzxcvbnm';
    const label = index => targets.length <= LETTERS.length ? LETTERS[index] : LETTERS[Math.floor(index / LETTERS.length)] + LETTERS[index % LETTERS.length];
    hints = {typed: '', from: document.activeElement, items: targets.slice(0, LETTERS.length * LETTERS.length).map((element, index) => ({label: label(index), element}))};
    const edge = scope.getBoundingClientRect().left;
    hintLayer.innerHTML = hints.items.map(item => {
      const box = item.element.getBoundingClientRect();
      // Just left of what it names, so the first letters stay readable; over its corner when there is no room.
      const beside = box.left - edge > 30;
      return `<span class="hint-label${beside ? ' is-beside' : ''}" data-hint="${item.label}" style="left:${Math.max(2, Math.round(box.left - (beside ? 3 : 4)))}px;top:${Math.max(2, Math.round(box.top + (beside ? Math.max(0, (box.height - 20) / 2) : -4)))}px">${item.label}</span>`;
    }).join('');
    hintLayer.hidden = false;
    (inside?.tagName === 'DIALOG' ? inside : document.body).append(hintLayer); // over a dialog, as the menu is
    try { hintLayer.showPopover(); } catch { /* shown in place where popovers are not supported */ }
    document.body.dataset.hints = ''; // for a theme that shows the mode
  }
  // A letter narrows the labels; the one that is typed out is clicked (a field is only focused).
  function typeHint(letter) {
    const typed = hints.typed + letter;
    const left = hints.items.filter(item => item.label.startsWith(typed));
    if (!left.length) { endHints(); return; }
    const hit = left.find(item => item.label === typed);
    if (!hit) {
      hints.typed = typed;
      hintLayer.querySelectorAll('.hint-label').forEach(node => { node.hidden = !node.dataset.hint.startsWith(typed); node.innerHTML = `<b>${typed}</b>${node.dataset.hint.slice(typed.length)}`; });
      return;
    }
    const from = hints.from;
    endHints();
    // A text or a list to choose from takes the keyboard. Anything else is clicked and left: the
    // keyboard goes back to where it was, so the next key is not swallowed by a checkbox.
    if (textField(hit.element) || hit.element.tagName === 'SELECT') { hit.element.focus({preventScroll:true}); return; }
    hit.element.click();
    if (from?.isConnected && from !== document.body) from.focus({preventScroll:true});
    else if (document.activeElement === hit.element) hit.element.blur();
  }
  ['scroll', 'resize'].forEach(type => window.addEventListener(type, () => { if (hints) endHints(); }, {passive:true, capture:true}));
  // Scrolling by key glides towards a place that every press moves on, so quick presses add up
  // and a held key becomes one steady motion; starting a new animation per press cut each other
  // short. The wheel, a touch or a drag takes over at once.
  const glides = new Map(); // element -> {target, frame, at}
  const stopGlide = element => { const state = glides.get(element); if (state) { cancelAnimationFrame(state.frame); glides.delete(element); } };
  function glide(element, delta) {
    const limit = element.scrollHeight - element.clientHeight;
    const state = glides.get(element) || {target: element.scrollTop, frame: 0, at: 0};
    state.target = Math.max(0, Math.min(limit, state.target + delta));
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { stopGlide(element); element.scrollTo({top: state.target, behavior:'instant'}); return; }
    if (glides.has(element)) return;
    glides.set(element, state);
    const tick = now => {
      const gap = state.target - element.scrollTop;
      // The same pace on any screen: each 60 ms closes about two thirds of what is left.
      const share = state.at ? 1 - Math.exp(-(now - state.at) / 55) : 0.2;
      state.at = now;
      if (Math.abs(gap) < 1) { element.scrollTo({top: state.target, behavior:'instant'}); glides.delete(element); return; }
      element.scrollTo({top: element.scrollTop + Math.sign(gap) * Math.max(1, Math.abs(gap) * share), behavior:'instant'});
      state.frame = requestAnimationFrame(tick);
    };
    state.frame = requestAnimationFrame(tick);
  }
  ['wheel', 'touchstart', 'pointerdown'].forEach(type => document.addEventListener(type, () => [...glides.keys()].forEach(stopGlide), {passive:true, capture:true}));
  const keyStep = (element, held) => held ? 64 : Math.round(element.clientHeight * 0.5);
  // A tap moves half a screen and holding the key scrolls steadily. At the very end or the very
  // top it stops there: H and L are what change the file.
  function scrollReading(direction, held) {
    const content = $('content');
    glide(content, direction * keyStep(content, held));
  }
  // --- The line cursor ---------------------------------------------------------------------------
  // In a diff the keyboard is on one line. J and K move it, D and U by half a screen, G G to the
  // file's first line and Shift+G to its last, G D to a definition; the page follows. C comments on the line, E edits
  // your comment on it (or opens the one that is there), Enter reads it.
  let cursorRow = null;
  let pendingG = 0; // when G was pressed, waiting for the key after it
  let cursorPlace = null; // {table, index}: where it was, to put it back after the page is redrawn
  const isRow = node => node?.classList?.contains('code-row');
  const visible = node => node.checkVisibility ? node.checkVisibility() : !!node.getClientRects().length;
  const diffTables = () => [...$('content').querySelectorAll('table.diff-table')].filter(visible);
  function glideTo(element, top) {
    const state = glides.get(element);
    glide(element, top - (state ? state.target : element.scrollTop));
  }
  function setCursor(row, follow = true) {
    cursorRow?.classList.remove('is-cursor');
    cursorRow = row || null;
    if (!row) return;
    row.classList.add('is-cursor');
    peekComments(row);
    const table = row.closest('table');
    cursorPlace = {table: table.getAttribute('aria-label'), index: row.rowIndex};
    if (!follow) return;
    // Keep a quarter of the screen above and below it, as an editor keeps lines around its cursor.
    const content = $('content');
    const box = content.getBoundingClientRect();
    const line = row.getBoundingClientRect();
    const margin = Math.min(box.height * 0.25, 220);
    const pinned = document.querySelector('.focus-file-header') ? readingTop() : box.top;
    const top = Math.max(box.top, pinned) + margin;
    const now = glides.get(content) ? glides.get(content).target : content.scrollTop;
    const shift = now - content.scrollTop; // how far a glide still has to go
    // A jump to a section leaves the page alone when the section is already in the upper half;
    // otherwise it brings it a third of the way down: what led to it above, the change itself below.
    if (follow === 'third') {
      const roof = Math.max(box.top, pinned);
      if (line.top - shift < top || line.top - shift > roof + (box.bottom - roof) / 2) glideTo(content, now + (line.top - shift) - (roof + (box.bottom - roof) / 3));
      return;
    }
    if (line.top - shift < top) glideTo(content, now + (line.top - shift) - top);
    else if (line.bottom - shift > box.bottom - margin) glideTo(content, now + (line.bottom - shift) - (box.bottom - margin));
  }
  // The row it is on, found again after a redraw, else the first one on screen.
  function cursor() {
    const content = $('content');
    const box = content.getBoundingClientRect();
    const onScreen = row => { const line = row.getBoundingClientRect(); return line.bottom > box.top && line.top < box.bottom; };
    if (cursorRow?.isConnected && visible(cursorRow) && onScreen(cursorRow)) return cursorRow;
    const tables = diffTables();
    const again = cursorPlace && !cursorRow?.isConnected && tables.find(table => table.getAttribute('aria-label') === cursorPlace.table)?.rows[cursorPlace.index];
    if (isRow(again) && onScreen(again)) { setCursor(again, false); return again; }
    const pinned = document.querySelector('.focus-file-header') ? readingTop() : box.top;
    for (const table of tables) {
      const frame = table.getBoundingClientRect();
      if (frame.bottom <= pinned || frame.top >= box.bottom) continue;
      const first = [...table.rows].find(row => isRow(row) && row.getBoundingClientRect().top >= pinned - 2);
      if (first) { setCursor(first, false); return first; }
    }
    return null;
  }
  const rowsOf = table => [...table.rows].filter(isRow);
  // Moves it by lines, stopping at the file's first or last line: H and L change the file. Says whether it moved.
  function moveCursor(lines) {
    const from = cursor();
    if (!from) return false;
    const rows = rowsOf(from.closest('table'));
    const index = Math.max(0, Math.min(rows.length - 1, rows.indexOf(from) + lines));
    if (rows[index] === from) return false;
    setCursor(rows[index]);
    return true;
  }
  function cursorKey(key, held, shift) {
    const content = $('content');
    const page = Math.max(4, Math.floor(content.clientHeight / 2 / (cursor()?.getBoundingClientRect().height || 24)));
    if (key === 'g') { const rows = cursor() && rowsOf(cursorRow.closest('table')); if (rows) setCursor(rows[shift ? rows.length - 1 : 0]); return; }
    const lines = key === 'j' ? 1 : key === 'k' ? -1 : key === 'd' ? page : -page;
    if (moveCursor(lines) || held || visual) return;
    // A tap up from the first line shows the top of the page.
    if (lines < 0 && content.scrollTop > 0) glideTo(content, 0);
  }
  // { and } as in a modal editor: to the blank line before or after this block of code, or to the
  // file's first or last line when there is none; it goes no further.
  function moveByBlock(direction) {
    const from = cursor();
    if (!from) return;
    const rows = rowsOf(from.closest('table'));
    // A line's text starts with its +, − or space; what follows is the code.
    const blank = row => [...row.querySelectorAll('td.code')].every(cell => !(cell.querySelector('.sign') ? cell.textContent.replace(cell.querySelector('.sign').textContent, '') : cell.textContent).trim());
    let index = rows.indexOf(from) + direction;
    while (rows[index] && blank(rows[index])) index += direction; // leave the blank lines it is already on
    while (rows[index] && !blank(rows[index])) index += direction;
    const to = rows[Math.max(0, Math.min(rows.length - 1, index))];
    if (to === from) moveCursor(direction); else setCursor(to);
  }
  // --- Visual mode: V starts a range at the cursor's line, the moves stretch it, C comments on it ---
  // A comment covers lines of one change on one side, so the range stops where that would end.
  let visual = null; // {anchor: the row it started on}
  const lineOf = row => row?.querySelector('button.line-number[data-range-side="new"]') || row?.querySelector('button.line-number');
  const sameRange = (a, b) => !!a && !!b && a.dataset.rangeHunk === b.dataset.rangeHunk && a.dataset.rangeSide === b.dataset.rangeSide;
  function paintVisual() {
    $('content').querySelectorAll('.code-row.is-visual').forEach(row => row.classList.remove('is-visual'));
    if (!visual || !visual.anchor.isConnected || !cursorRow) return;
    const rows = rowsOf(visual.anchor.closest('table'));
    const [from, to] = [rows.indexOf(visual.anchor), rows.indexOf(cursorRow)].sort((a, b) => a - b);
    if (from >= 0) rows.slice(from, to + 1).forEach(row => row.classList.add('is-visual'));
  }
  function endVisual() { visual = null; paintVisual(); delete document.body.dataset.visual; }
  function startVisual() {
    const row = cursor();
    if (!lineOf(row)) return; // a line no comment can be made on
    visual = {anchor: row};
    document.body.dataset.visual = ''; // for a theme that shows the mode
    paintVisual();
  }
  // A move in visual mode: taken back when it would leave the lines one comment can cover.
  function visualMove(move) {
    const before = cursorRow;
    move();
    if (!sameRange(lineOf(visual.anchor), lineOf(cursorRow))) setCursor(before);
    paintVisual();
  }
  function commentAtCursor() {
    const row = cursor();
    const button = lineOf(row);
    if (!button) return;
    const anchor = visual && lineOf(visual.anchor);
    endVisual();
    // The composer opens under the line, or under the range, with the keyboard in its text.
    if (anchor && anchor !== button) { selectLine(anchor); selectLine(button, true); } else selectLine(button);
  }
  // The comments on a row's lines: those whose range has one of them, on either side.
  function commentsOn(row) {
    if (!row || !showComments) return [];
    return [...row.querySelectorAll('.gutter[data-line]')].flatMap(cell => {
      const line = Number(cell.dataset.line);
      return comments.filter(comment => [cell.dataset.hunk, cell.dataset.fullHunk].includes(comment.hunk) && comment.side === cell.dataset.side && comment.start <= line && line <= (comment.end ?? comment.start));
    });
  }
  // A line with a comment says so when the cursor reaches it, as an editor writes a diagnostic at
  // the end of its line: the comment's subject, in the room the code leaves, and not where it leaves none.
  let peekCell = null;
  function peekComments(row) {
    if (peekCell) { delete peekCell.dataset.peek; peekCell.style.removeProperty('--peek-width'); peekCell = null; }
    const found = [...new Set(commentsOn(row))];
    if (found.length) document.body.dataset.onComment = ''; else delete document.body.dataset.onComment;
    const cell = found.length ? [...row.querySelectorAll('td.code')].pop() : null;
    const code = cell?.querySelector('code');
    if (!code) return;
    const text = document.createRange();
    text.selectNodeContents(code);
    const room = cell.getBoundingClientRect().right - Math.max(text.getBoundingClientRect().right, code.getBoundingClientRect().left) - 40;
    if (room < 140) return;
    cell.dataset.peek = `${found[0].subject}${found.length > 1 ? `  +${found.length - 1}` : ''}`;
    cell.style.setProperty('--peek-width', `${Math.floor(room)}px`);
    peekCell = cell;
  }
  // K reads the comments on the cursor's line, or on the lines of a range: the popover of the
  // first, with all of them in it. K again closes it.
  function readAtCursor() {
    const row = cursor();
    if (!row) return;
    let rows = [row];
    if (visual?.anchor.isConnected && visual.anchor.closest('table') === row.closest('table')) {
      const all = rowsOf(row.closest('table')), a = all.indexOf(visual.anchor), b = all.indexOf(row);
      rows = all.slice(Math.min(a, b), Math.max(a, b) + 1);
    }
    const found = [...new Set(rows.flatMap(commentsOn))];
    const marker = found.map(comment => [...$('content').querySelectorAll('.comment-trigger')].find(button => button.dataset.notes.split(' ').includes(comment.id))).find(Boolean);
    if (!marker) { toast(rows.length > 1 ? 'No comment on these lines' : 'No comment on this line'); return; }
    openComment(marker, found.map(comment => comment.id));
  }
  // N and Shift+N: the next and the previous line with a comment, in the files being read.
  function stepComment(delta, read = false) {
    const from = cursor();
    if (!from) return;
    const rows = [...new Set(diffTables().flatMap(table => [...table.querySelectorAll('.comment-trigger')]).map(marker => marker.closest('tr')).filter(isRow))];
    const side = delta > 0 ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING;
    const ahead = rows.filter(row => from.compareDocumentPosition(row) & side);
    const next = delta > 0 ? ahead[0] : ahead[ahead.length - 1];
    if (!next) { toast(delta > 0 ? 'No comment after this line' : 'No comment before this line'); return; }
    // Straight there, not glided: the next key, or the comment opened beside it, needs the line in place.
    setCursor(next, false);
    next.scrollIntoView({block:'center', behavior:'instant'});
    if (read) openComment(next.querySelector('.comment-trigger'));
  }
  function openAtCursor(edit) {
    const marker = cursor()?.querySelector('.comment-trigger');
    if (!marker) return;
    const mine = edit && comments.find(comment => comment.personal && marker.dataset.notes.split(' ').includes(comment.id) && ghState(comment.id).state !== 'posted');
    if (mine) openEditor(mine); else openComment(marker);
  }
  // J and K in Your review: from one comment to the next, or through the conversation that is open.
  function stepLedger(direction, held) {
    const scroller = conversation()?.querySelector('.dcr-scroll');
    if (scroller) { glide(scroller, direction * keyStep(scroller, held)); return; }
    const rows = ledgerRows();
    const at = rows.indexOf(document.activeElement);
    rows[Math.max(0, Math.min(rows.length - 1, at < 0 ? 0 : at + direction))]?.focus();
  }
  // Search reads the code too: every line of each file as it is captured (the whole file where the
  // review has it, else its changed sections), with the lines a change removed.
  const MATCHES_SHOWN = 6;
  const searchLines = new Map(); // file id -> [{side, number, text, lower, full}]
  let searched = {query:null, found:new Map()}; // the lines each file has for the query being typed
  let searchAt = null; // the line Enter last opened, as 'file:side:number'
  function linesOf(file) {
    if (!searchLines.has(file.id)) {
      if (!fullContextCache.has(file.id)) {
        try { fullContextCache.set(file.id, ReviewTools.fullFileHunks(file)); }
        catch { fullContextCache.set(file.id, null); }
      }
      const hunks = fullContextCache.get(file.id) || file.hunks;
      // A line outside the changed sections shows only when the file is read whole.
      searchLines.set(file.id, hunks.flatMap(hunk => (hunk.rows?.unified || []).map(line => {
        const side = line.new !== undefined ? 'new' : 'old';
        return {side, number: line[side], text: line.text, lower: line.text.toLowerCase(), full: !!hunk.contextOnly};
      })));
    }
    return searchLines.get(file.id);
  }
  // A single letter is in nearly every line, so the code is read from two.
  function linesFound(id, query) {
    if (query.length < 2) return [];
    if (searched.query !== query) searched = {query, found:new Map()};
    if (!searched.found.has(id)) searched.found.set(id, linesOf(files.get(id)).filter(line => line.lower.includes(query)));
    return searched.found.get(id);
  }
  // The line with what was typed marked in it, cut to the part around it when the line is long.
  function matchSnippet(text, query) {
    const lead = text.length - text.trimStart().length;
    const at = text.toLowerCase().indexOf(query);
    const from = at - lead > 28 ? at - 18 : lead;
    const before = text.slice(from, at), hit = text.slice(at, at + query.length), after = text.slice(at + query.length, at + query.length + 80);
    return `${from > lead ? '…' : ''}${escape(before)}<mark>${escape(hit)}</mark>${escape(after)}`;
  }
  function matchList(id, layer, query) {
    const lines = linesFound(id, query);
    if (!lines.length) return '';
    const path = files.get(id).path;
    const rows = lines.slice(0, MATCHES_SHOWN).map(line => `<li><button type="button" class="nav-match" data-match-file="${id}" data-match-layer="${layer.id}" data-match-side="${line.side}" data-match-line="${line.number}"${line.full ? ' data-match-full' : ''} aria-current="${searchAt === `${id}:${line.side}:${line.number}` ? 'true' : 'false'}" aria-label="${escape(`Open ${path}, ${line.side === 'old' ? 'removed ' : ''}line ${line.number}`)}"><span class="nav-match-number${line.side === 'old' ? ' is-removed' : ''}">${line.number}</span><code>${matchSnippet(line.text, query)}</code></button></li>`).join('');
    const more = lines.length > MATCHES_SHOWN ? `<li class="nav-match-more">${lines.length - MATCHES_SHOWN} more line${lines.length - MATCHES_SHOWN === 1 ? '' : 's'} in this file</li>` : '';
    return `<li><ul class="nav-matches" aria-label="${escape(`Lines of ${path} that match`)}">${rows}${more}</ul></li>`;
  }
  // Opens a file at a line that search found, with the line cursor on it. A line outside the
  // changed sections is only in the whole file, so it is read file by file.
  function openMatch(button, keepFocus = false) {
    const {matchFile: id, matchLayer, matchSide: side, matchLine: number} = button.dataset;
    if ('matchFull' in button.dataset && !focusMode) chooseReadingMode(true);
    searchAt = `${id}:${side}:${number}`;
    navigateFile(layers.find(layer => layer.id === matchLayer), id);
    const scope = document.querySelector(`.file-card[data-file="${id}"]`) || $('content');
    const row = scope.querySelector(`.gutter[data-side="${side}"][data-line="${number}"]`)?.closest('tr');
    if (!keepFocus) setPane('main');
    if (!row) return;
    setCursor(row, false);
    row.scrollIntoView({block:'center', behavior:'instant'});
  }
  // --- Go to definition -----------------------------------------------------------------------
  // A click on a name opens where it is defined, in any file of the review, and a click on it where it
  // is defined lists where it is used: straight there when there is one place, else from a short list.
  // Ctrl+O comes back, as many times as it went.
  const definitionTrail = [];
  const definitionMenu = document.createElement('div');
  definitionMenu.id = 'definition-menu';
  definitionMenu.className = 'definition-menu';
  definitionMenu.setAttribute('popover', 'auto');
  definitionMenu.setAttribute('role', 'dialog');
  document.body.append?.(definitionMenu);
  const backButton = document.createElement('button');
  backButton.type = 'button';
  backButton.className = 'definition-back'; // its own look: it floats over code, which a theme's plain buttons would let show through
  backButton.hidden = true;
  document.body.append?.(backButton);
  // The file, side and line a code cell shows.
  function codePlace(cell) {
    const row = cell?.closest('tr.code-row');
    if (!row) return null;
    const gutter = cell.previousElementSibling?.classList.contains('gutter') && row.closest('table').classList.contains('split')
      ? cell.previousElementSibling
      : row.querySelector(`.gutter[data-side="${row.querySelector('td.code.del') ? 'old' : 'new'}"][data-line]`) || row.querySelector('.gutter[data-line]');
    const file = hunkFiles.get(gutter?.dataset.fullHunk);
    return file && gutter ? {file: file.id, side: gutter.dataset.side, line: Number(gutter.dataset.line), row} : null;
  }
  function definitionText(id, side, line) {
    const text = files.get(id)?.source?.[side]?.split('\n')[line - 1] || '';
    return text.trim().slice(0, 120);
  }
  // Where a name is used: each line of the review's files that has it as a whole word, but not the
  // lines that define it. The text after the change, and the lines the change removed. Matched as
  // text, so a word in a comment or a string counts too; the list shows each line to tell them apart.
  function usesOf(name) {
    const word = name.replace(/[$?!]/g, char => `\\${char}`);
    const pattern = new RegExp(`(?<![\\w$@])${word}${/[?!]$/.test(name) ? '' : '(?![\\w$?!])'}`);
    const defined = new Set((definitions.get(name) || []).map(([id, side, line]) => `${id}:${side}:${line}`));
    return snapshot.files.flatMap(file => {
      if (!file.source) return [];
      const removed = new Set(file.hunks.flatMap(hunk => hunk.rows.unified.filter(row => row.kind === 'del').map(row => row.old)));
      return ['new', 'old'].flatMap(side => (file.source[side] || '').split('\n').flatMap((text, index) => {
        const line = index + 1;
        if (side === 'old' && !removed.has(line)) return [];
        return pattern.test(text) && !defined.has(`${file.id}:${side}:${line}`) ? [[file.id, side, line, '']] : [];
      }));
    });
  }
  // A click on a name: where it is defined, or, on the name where it is defined, where it is used.
  function showDefinitions(link) {
    const name = link.dataset.symbol;
    const here = codePlace(link.closest('td.code'));
    const all = definitions.get(name) || [];
    const atDefinition = here && all.some(([id, side, line]) => id === here.file && side === here.side && line === here.line);
    const places = (atDefinition ? usesOf(name) : all.filter(([id, side, line]) => !(here && id === here.file && line === here.line && side === here.side)))
      .filter(([id]) => files.has(id))
      .sort((a, b) => here ? (b[0] === here.file) - (a[0] === here.file) : 0); // this file's first
    if (!places.length) { toast(atDefinition ? `${name} is not used anywhere else in this review` : `${name} is not defined in this review`); return; }
    if (places.length === 1) { goToDefinition(places[0], here); return; }
    const what = atDefinition ? `${places.length} uses of` : `${places.length} definitions of`;
    definitionMenu.innerHTML = `<p class="definition-menu-title">${what} <code>${escape(name)}</code></p><ul>${places.map(([id, side, line, kind], index) => `<li><button type="button" data-definition="${index}"><span class="definition-where"><span>${escape(files.get(id).path)}:${line}</span>${side === 'old' ? '<span class="badge badge-sm">removed</span>' : ''}${kind ? `<small>${escape(kind.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase())}</small>` : ''}</span><code>${escape(definitionText(id, side, line))}</code></button></li>`).join('')}</ul>`;
    definitionMenu.onclick = event => {
      const choice = event.target.closest('[data-definition]');
      if (choice) goToDefinition(places[Number(choice.dataset.definition)], here);
    };
    openDefinitionMenu(link);
  }
  // Shows the menu under what it is about (above, when there is no room below), the keyboard on its first choice.
  function openDefinitionMenu(anchor) {
    try { definitionMenu.showPopover(); } catch { /* still positioned */ }
    const at = anchor.getBoundingClientRect(), size = definitionMenu.getBoundingClientRect();
    definitionMenu.style.left = `${Math.max(8, Math.min(innerWidth - size.width - 8, at.left))}px`;
    definitionMenu.style.top = `${at.bottom + 6 + size.height <= innerHeight - 8 ? at.bottom + 6 : Math.max(8, at.top - size.height - 6)}px`;
    definitionMenu.querySelector('button')?.focus({preventScroll:true});
  }
  const closeDefinitionMenu = () => { try { definitionMenu.hidePopover(); } catch { /* not a popover here */ } };
  let definitionMenuBack = null; // reopens the names of the line, from the places of one of them
  // gd: the names on the cursor's line that link somewhere. One does what a click on it does; several
  // are listed first, to choose one.
  function definitionsAtCursor() {
    const row = cursor();
    const seen = new Set();
    const links = [...(row?.querySelectorAll('td.code .symbol-link') || [])].filter(link => {
      const key = `${link.closest('td').cellIndex}:${link.dataset.symbol}`;
      return !seen.has(key) && seen.add(key);
    });
    definitionMenuBack = null;
    if (!links.length) { toast('Nothing on this line is defined in the review'); return; }
    if (links.length === 1) { showDefinitions(links[0]); return; }
    const list = () => {
      definitionMenu.innerHTML = `<p class="definition-menu-title">Names on this line</p><ul>${links.map((link, index) => `<li><button type="button" data-line-name="${index}"><span class="definition-where"><span>${escape(link.dataset.symbol)}</span></span></button></li>`).join('')}</ul>`;
      definitionMenu.onclick = event => {
        const choice = event.target.closest('[data-line-name]');
        if (!choice) return;
        closeDefinitionMenu();
        definitionMenuBack = list;
        showDefinitions(links[Number(choice.dataset.lineName)]);
      };
      openDefinitionMenu(row.querySelector('td.code') || row);
    };
    list();
  }
  // Is the line in a changed section, which the walkthrough shows too, or only in the whole file?
  const inChangedSection = (file, side, line) => file.hunks.some(hunk => hunk.rows.unified.some(row => row[side] === line));
  function goToDefinition([id, side, line], from) {
    closeDefinitionMenu();
    const file = files.get(id);
    const layer = layers.find(layer => layer.items.some(item => item.file === id));
    if (!file || !layer) { toast(`${file?.path || 'That file'} is not in the walkthrough`); return; }
    const table = from?.row.closest('table');
    definitionTrail.push({focusMode, view: state.view, navFile: state.navFile, focusIndex, scroll: $('content').scrollTop,
      table: table?.getAttribute('aria-label'), index: from?.row.rowIndex, label: from ? `${files.get(from.file).path.split('/').pop()}:${from.line}` : 'where you were'});
    if (!focusMode && !inChangedSection(file, side, line)) chooseReadingMode(true);
    navigateFile(layer, id);
    const scope = document.querySelector(`.file-card[data-file="${id}"]`) || $('content');
    const row = scope.querySelector(`.gutter[data-side="${side}"][data-line="${line}"]`)?.closest('tr');
    if (row) {
      setCursor(row, false);
      row.scrollIntoView({block:'center', behavior:'instant'});
      row.classList.remove('definition-flash'); void row.offsetWidth; row.classList.add('definition-flash');
    } else toast(`Line ${line} of ${file.path} is not shown here`);
    setPane('main', false);
    showBack();
  }
  function drawBack() {
    const last = definitionTrail.at(-1);
    backButton.hidden = !last;
    if (last) backButton.innerHTML = `${icon('arrow-left')} Back to ${escape(last.label)} <kbd>Ctrl O</kbd>`;
    return last;
  }
  function showBack() { drawBack(); queueBar(); }
  // Going from the Overview to a comment's code leaves a way back, as a definition jump does.
  function rememberOverview() {
    if (state.view !== 'overview') return;
    definitionTrail.push({focusMode, view: 'overview', navFile: null, focusIndex, scroll: $('content').scrollTop, table: null, index: null, label: 'Overview'});
    showBack();
  }
  function definitionBack() {
    const last = definitionTrail.pop();
    if (!last) return false;
    if (focusMode !== last.focusMode) chooseReadingMode(last.focusMode);
    const layer = layers.find(layer => layer.id === last.view);
    if (last.focusMode && layer && last.navFile) focusFile(last.focusIndex);
    else if (layer && last.navFile) navigateFile(layer, last.navFile);
    else select(last.view, false);
    $('content').scrollTop = last.scroll;
    const row = diffTables().find(table => table.getAttribute('aria-label') === last.table)?.rows[last.index];
    if (isRow(row)) setCursor(row, false);
    showBack();
    return true;
  }
  backButton.onclick = definitionBack;
  $('content').addEventListener('click', event => {
    const link = event.target.closest('td.code .symbol-link');
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !window.getSelection().isCollapsed) return;
    definitionMenuBack = null;
    showDefinitions(link);
  });

  // Enter in the search field goes to the next thing found (Shift: the previous), in the order
  // shown: a file's lines, or the file itself when only its name matches. The keyboard stays in
  // the field, to go on to the one after.
  function stepSearch(delta) {
    const nav = $('navigation');
    const key = button => button.dataset.matchFile ? `${button.dataset.matchFile}:${button.dataset.matchSide}:${button.dataset.matchLine}` : button.dataset.fileLink;
    const stops = [...nav.querySelectorAll('.nav-file')].flatMap(file => {
      const lines = [...nav.querySelectorAll(`.nav-match[data-match-file="${file.dataset.fileLink}"]`)];
      return lines.length ? lines : [file];
    });
    if (!stops.length) return;
    const at = stops.findIndex(button => key(button) === searchAt);
    const next = stops[at < 0 ? (delta > 0 ? 0 : stops.length - 1) : (at + delta + stops.length) % stops.length];
    const stop = key(next);
    if (next.dataset.matchFile) openMatch(next, true);
    else { searchAt = stop; navigateFile(layers.find(layer => layer.id === next.dataset.fileLayer), next.dataset.fileLink); }
    $('search').focus({preventScroll:true});
    [...nav.querySelectorAll('.nav-file, .nav-match')].find(button => key(button) === stop)?.scrollIntoView({block:'nearest'});
  }
  const navFolds = {}; // what the reader folded or unfolded in the list, by step id or `group:<first step id>`
  let stopAt = null; // the walkthrough stop being read, as the page scrolls (followReading)
  let navFoldView = null;
  function renderNavigation() {
    const keyboardHere = $('navigation').contains?.(document.activeElement); // absent only outside a browser
    const keyboardRow = keyboardHere && document.activeElement.dataset.fileLink;
    const query = $('search').value.trim().toLowerCase();
    let html = `<ul class="menu"><li><button data-view="overview" aria-current="${state.view === 'overview' ? 'page' : 'false'}"><span class="step-number">${icon('layout-list')}</span><span class="step-body"><strong>Overview</strong><small>Comments & evidence</small></span></button></li><li><button data-view="files" aria-current="${state.view === 'files' ? 'page' : 'false'}"><span class="step-number">${icon('file-diff')}</span><span class="step-body"><strong>All changes</strong><small>Diffs by responsibility · ${files.size} files</small></span></button></li></ul>`;
    // Which changes the list below reads: the whole branch (the pull request's), what is not committed,
    // or, behind its icon, the last update. The groups stay; each shows only what is in that scope.
    const scope = query ? 'branch' : scopeNow();
    const diff = scopeDiff(scope);
    const diffKey = scope === 'last' ? 'since' : 'uncommitted';
    if (review.history && !query) {
      const tab = (key, label, count) => `<button type="button" role="tab" class="nav-scope" data-scope="${key}" aria-selected="${scope === key}">${label}<small>${count}</small></button>`;
      const lastText = lastView && `Last update · revision ${review.history.revision} · ${plural(lastView.files.length, 'file')}`;
      // The last update is an icon until it is chosen; chosen, its tab says its name, so the list never looks like the PR's.
      html += `<div class="nav-scopes" role="tablist" aria-label="Which changes to read">${tab('branch', scopeTitle('branch'), files.size)}${uncommittedView ? tab('uncommitted', 'Not committed', uncommittedView.files.length) : ''}${lastView ? `<button type="button" role="tab" class="nav-scope nav-scope-last" data-scope="last" aria-selected="${scope === 'last'}" aria-label="${escape(lastText)}" data-tip="${escape(lastText)}">${icon('history')}${scope === 'last' ? `Last update<small>${lastView.files.length}</small>` : ''}</button>` : ''}</div>${scope === 'last' ? `<p class="nav-scope-note">Only what revision ${escape(review.history.revision)} changed</p>` : ''}`;
    }
    // File by file reads a file whole, once, so it is listed once, in the first step that has it, and a
    // step whose files are all read earlier is not listed. The walkthrough lists every step's own.
    const steps = focusMode ? layers.map(layer => ({...layer, items: layer.items.filter(item => focusOrder.some(entry => entry.layer === layer && entry.file === item.file))})).filter(step => step.items.length) : layers;
    const stepComments = step => focusMode ? comments.filter(comment => step.items.some(item => hunkFiles.get(comment.hunk) === files.get(item.file))) : layerComments(step);
    // A file of that scope's diff: it opens there, with its own diff, and is marked reviewed as in its step.
    const diffLink = file => {
      const index = diff.files.indexOf(file);
      const slash = file.path.lastIndexOf('/');
      // A file still in the change is marked reviewed here as in its step; one the revision took out has nothing to mark.
      const current = filesByPath.get(file.path);
      const viewed = current && fileViewed(current);
      return `<li><button class="nav-file ${viewed ? 'is-viewed' : ''}" data-diff="${diffKey}" data-since-file="${index}" aria-current="${state.view === diffKey && index === sinceIndex ? 'location' : 'false'}" aria-label="${escape(`Open ${file.path}${current ? (viewed ? ', reviewed' : ', not reviewed') : ''}`)}">${current ? `<span class="file-status" aria-hidden="true" title="${viewed ? 'Reviewed. Click to unmark' : 'Mark as reviewed'}">${viewed ? icon('check') : ''}</span>` : ''}<span class="nav-file-label"><span class="nav-file-name">${fileNameParts(file.path.slice(slash + 1))}</span>${slash < 0 ? '' : `<small class="nav-file-directory">${pathFit(file.path.slice(0, slash))}</small>`}</span></button></li>`;
    };
    const diffFiles = layer => {
      if (!diff) return null;
      const ordered = ReviewTools.layerFiles(layer, files);
      return [...ordered.code, ...ordered.tests].map(id => diff.files.find(file => file.path === files.get(id).path)).filter(Boolean);
    };
    // A ViewComponent is one row in every scope: its title, then its Ruby and Template, each opening
    // where that scope opens a file. `active` is the member being read, `open` a member's link.
    const componentRow = (component, active, open, title) => {
      const viewed = progress(component.items);
      return `<li class="nav-component ${active ? 'is-current' : ''}"><button class="nav-component-title" ${title} aria-current="${active ? 'location' : 'false'}" title="${escape(component.directory)}" aria-label="${escape(`Open ${component.namespace}::${component.name}, ${component.directory}`)}"><span class="nav-file-label"><strong>${escape(component.name)}</strong>${component.namespace ? `<small class="nav-file-directory">${escape(component.namespace)}</small>` : ''}</span><small class="nav-component-count" aria-label="${progressText(viewed)}">${viewed.viewed}/${viewed.total}</small></button><div class="nav-component-files" role="group" aria-label="${escape(component.name)} files">${component.items.map(item => {
        const file = files.get(item.file);
        return `<button ${open(item)} title="${escape(file.path)}" aria-label="${escape(`Open ${file.path}${fileViewed(file) ? ', reviewed' : ', not reviewed'}`)}" aria-current="${active === item.file ? 'location' : 'false'}"><span class="file-status ${fileViewed(file) ? 'is-viewed' : ''}" aria-hidden="true" title="${fileViewed(file) ? 'Reviewed. Click to unmark' : 'Mark as reviewed'}">${fileViewed(file) ? icon('check') : ''}</span>${file.path.endsWith('.rb') ? 'Ruby' : 'Template'}</button>`;
      }).join('')}</div></li>`;
    };
    // A step's files in the scope's diff, a component whose class and template both changed there as one row.
    const diffLinks = layer => {
      const pairs = components(layer);
      const listed = diffFiles(layer);
      return listed.map(file => {
        const component = pairs.find(pair => pair.items.some(item => files.get(item.file).path === file.path));
        const members = component?.items.map(item => listed.find(other => other.path === files.get(item.file).path));
        if (!members?.every(Boolean)) return diffLink(file);
        if (file !== members[0]) return '';
        const reading = state.view === diffKey && members.find(member => diff.files.indexOf(member) === sinceIndex);
        const active = reading && component.items[members.indexOf(reading)].file;
        const at = item => diff.files.indexOf(members[component.items.indexOf(item)]);
        return componentRow(component, active, item => `data-diff="${diffKey}" data-since-file="${at(item)}"`, `data-diff="${diffKey}" data-since-file="${at(component.items[0])}"`);
      }).join('');
    };
    const fileLink = (id, layer) => {
      const file = files.get(id);
      const slash = file.path.lastIndexOf('/');
      const filename = file.path.slice(slash + 1);
      const directory = slash < 0 ? '' : file.path.slice(0, slash);
      return `<li><button class="nav-file ${fileViewed(file) ? 'is-viewed' : ''}" data-file-link="${id}" data-file-layer="${layer.id}" aria-current="${state.navFile === id && state.view === layer.id ? 'location' : 'false'}" aria-label="${escape(`Open ${file.path}${fileViewed(file) ? ', reviewed' : ', not reviewed'}`)}"><span class="file-status" aria-hidden="true" title="${fileViewed(file) ? 'Reviewed. Click to unmark' : 'Mark as reviewed'}">${fileViewed(file) ? icon('check') : ''}</span><span class="nav-file-label"><span class="nav-file-name">${fileNameParts(filename)}</span>${directory ? `<small class="nav-file-directory">${pathFit(directory)}</small>` : ''}</span>${needMark(file)}${navPreviewMark(file)}</button></li>${query ? matchList(id, layer, query) : ''}`;
    };
    // With something typed the sidebar is what search found, not the walkthrough: first the files
    // whose name has it (the file's own name before its folders'), then the files with it in their
    // code. Each file has the lines that match under it.
    if (query) {
      const rank = entry => {
        const path = files.get(entry.file).path.toLowerCase();
        if (path.slice(path.lastIndexOf('/') + 1).includes(query)) return 0;
        if (path.includes(query) || components(entry.layer).some(pair => pair.name.toLowerCase().includes(query) && pair.items.some(item => item.file === entry.file))) return 1;
        return linesFound(entry.file, query).length ? 2 : 3;
      };
      const ranked = focusOrder.filter((entry, index) => focusOrder.findIndex(other => other.file === entry.file) === index).map(entry => ({entry, rank: rank(entry)}));
      const list = (title, entries) => entries.length ? `<section class="nav-section nav-found"><h3 class="nav-group-title">${title} · ${entries.length}</h3><ul class="nav-files">${entries.map(({entry}) => fileLink(entry.file, entry.layer)).join('')}</ul></section>` : '';
      const named = [0, 1].flatMap(level => ranked.filter(item => item.rank === level));
      const coded = ranked.filter(item => item.rank === 2);
      html += list('Files', named) + list('In the code', coded);
      if (!named.length && !coded.length) html += '<p class="nav-empty muted">No file or line of code matches.</p>';
    }
    // Where to read next: the first step with files left. A theme may point at it.
    // How far a step is read: in a scope, only its files in that scope's diff count.
    const stepProgress = layer => diff ? ReviewTools.fileProgress(diffFiles(layer).map(file => file.path), state.viewedFiles) : progress(layer.items);
    const nextLayer = steps.find(layer => { const done = stepProgress(layer); return done.total && done.viewed < done.total; });
    // The first step to read, or the next: right whether you started or not. It marks one row, the
    // folded one that hides that step's files; once they show, their own checkboxes say what is left.
    const stepNext = '<span class="step-next">up next</span>';
    // A title in the list folds what is under it; only a file opens something. Where you are always
    // starts open: arriving at another step forgets the folds set on it and on its group.
    if (state.view !== navFoldView) {
      const here = steps.find(layer => layer.id === state.view);
      if (here) { delete navFolds[here.id]; delete navFolds[`group:${steps.find(layer => layer.group === here.group).id}`]; }
      navFoldView = state.view;
    }
    // A theme says whether a group you are not in starts open or folded.
    const groupsStart = getComputedStyle(document.documentElement).getPropertyValue?.('--nav-groups').trim() || 'open';
    // Reading a file of the scope's diff: the step it is in is where you are.
    const holdsReading = layer => !!diff && state.view === diffKey && diffFiles(layer).includes(diff.files[sinceIndex]);
    if (!query) review.groups.forEach(group => {
      const matching = steps.filter(layer => layer.group === group && (!diff || diffFiles(layer).length));
      if (!matching.length) return;
      // A single-step group needs one heading, not the same title twice.
      const startsHere = matching.includes(nextLayer);
      const groupKey = `group:${matching[0].id}`;
      const titled = group.layers.length > 1;
      const groupOpen = !titled || (navFolds[groupKey] ?? (groupsStart !== 'current' || matching.some(layer => layer.id === state.view || holdsReading(layer))));
      html += `<section class="nav-section">${titled ? `<h3 class="nav-group-title"><button type="button" class="nav-group-toggle" data-nav-fold="${groupKey}" aria-expanded="${groupOpen}" aria-controls="nav-steps-${matching[0].id}">${stepTitle(titleWithoutNumber(group.title), matching.every(layer => { const done = stepProgress(layer); return done.total && done.viewed === done.total; }))}${startsHere && !groupOpen ? stepNext : ''}</button></h3>` : ''}`;
      if (!groupOpen) { html += `<ul id="nav-steps-${matching[0].id}" hidden></ul></section>`; return; }
      html += `<ul id="nav-steps-${matching[0].id}" class="menu">`;
      matching.forEach(layer => {
        const count = stepComments(layer).length;
        const completed = stepProgress(layer);
        const pairs = components(layer);
        const ordered = ReviewTools.layerFiles(layer, files);
        const links = diff ? diffLinks(layer) : ordered.code.map(id => {
          const component = pairs.find(pair => pair.items.some(item => item.file === id));
          if (!component) return fileLink(id, layer);
          if (id !== component.items[0].file) return '';
          const current = state.view === layer.id && component.items.some(item => item.file === state.navFile);
          return componentRow(component, current && activeComponentFile(layer, component), item => `data-file-link="${item.file}" data-file-layer="${layer.id}"`, `data-component-link="${escape(component.key)}" data-file-layer="${layer.id}"`);
        }).join('');
        const testLinks = diff ? '' : ordered.tests.map(id => fileLink(id, layer)).join('');
        // Tests are a label that a theme may make a fold: how many, and the reader opens them when they want them.
        const testsOpen = (state.testsOpen || []).includes(layer.id) || ordered.tests.includes(state.navFile);
        const tests = testLinks ? `<li class="nav-tests-label" role="presentation"><button type="button" class="nav-tests-toggle" data-tests-toggle="${layer.id}" aria-expanded="${testsOpen}">Tests <span class="nav-tests-count">${ordered.tests.length}</span></button></li>${testLinks}` : '';
        // The step read as a walkthrough lists what its page reads, in that order: each file, with its
        // stops under it. The stop being read is marked as the page scrolls; pressing one goes to it.
        // A component stays one row, as everywhere, with the stops of its Ruby and Template under it.
        const stopRow = stop => {
          const note = stop.text.split('\n')[0].replace(/`|\*\*/g, '');
          const words = stop.title || note;
          return `<li class="nav-stop"><button type="button" data-stop-link="${stop.n}" aria-current="${stop.n === stopAt ? 'location' : 'false'}" aria-label="${escape(`Stop ${stop.n}: ${words}`)}" title="${escape(note)}"><span class="nav-stop-number" aria-hidden="true">${stop.n}</span><span class="nav-stop-text">${escape(words)}</span></button></li>`;
        };
        const read = !focusMode && state.view === layer.id ? stepStops(layer) : null;
        const stops = read ? read.map(entry => {
          const component = pairs.find(pair => pair.items.some(item => item.file === entry.file.id));
          if (!component) return fileLink(entry.file.id, layer) + entry.stops.map(stopRow).join('');
          if (entry.file.id !== component.items[0].file) return '';
          const current = component.items.some(item => item.file === state.navFile);
          const held = read.filter(other => component.items.some(item => item.file === other.file.id)).flatMap(other => other.stops);
          return componentRow(component, current && activeComponentFile(layer, component), item => `data-file-link="${item.file}" data-file-layer="${layer.id}"`, `data-component-link="${escape(component.key)}" data-file-layer="${layer.id}"`) + held.map(stopRow).join('');
        }).join('') : '';
        // Read file by file a step has no page of its own, so its title only folds its files. In the
        // walkthrough the step is a page, and its title opens it.
        const expanded = navFolds[layer.id] ?? (state.view === layer.id || holdsReading(layer));
        html += `<li><button ${focusMode || diff ? `data-nav-fold="${layer.id}" ` : ''}data-view="${layer.id}" aria-current="${state.view === layer.id ? 'page' : 'false'}" aria-expanded="${expanded}" aria-controls="nav-files-${layer.id}"><span class="step-number">${completed.total && completed.viewed === completed.total ? icon('check') : steps.indexOf(layer) + 1}</span><span class="step-body"><strong>${stepTitle(titleWithoutNumber(group.layers.length === 1 ? group.title : layer.title), completed.total && completed.viewed === completed.total)}${layer === nextLayer && !expanded ? stepNext : ''}</strong><small>${progressText(completed)}${count ? ` · ${count} comments` : ''}</small></span></button>${expanded ? `<ul id="nav-files-${layer.id}" class="nav-files${stops ? ' nav-stops' : ''}">${stops || links + tests}</ul>` : `<ul id="nav-files-${layer.id}" hidden></ul>`}</li>`;
      });
      html += '</ul></section>';
    });
    if (diff && !query) {
      // What the walkthrough does not hold (a file the change no longer has) is read after it.
      const placed = new Set(layers.flatMap(diffFiles));
      const rest = diff.files.filter(file => !placed.has(file));
      if (rest.length) html += `<section class="nav-section"><h3 class="nav-group-title">${rest.every(file => file.state === 'left') ? 'No longer in the change' : 'Outside the walkthrough'}</h3><ul class="nav-files">${rest.map(diffLink).join('')}</ul></section>`;
      const others = review.groups.filter(group => !layers.some(layer => layer.group === group && diffFiles(layer).length)).length;
      if (scope === 'last' && others > 0) html += `<p class="nav-scope-note nav-scope-rest">Nothing changed in the other ${others === 1 ? 'group' : `${others} groups`}.</p>`;
    }
    $('navigation').innerHTML = html;
    // The row that had the keyboard was redrawn: give it back, or to the current row when it is gone.
    const again = keyboardRow && $('navigation').querySelector(`[data-file-link="${keyboardRow}"]`);
    if (again) again.focus({preventScroll:true}); else if (keyboardHere) setPane('nav');
  }

  const LANGUAGE_BY_EXTENSION = {
    rb:'ruby',rake:'ruby',gemspec:'ruby',ru:'ruby',jbuilder:'ruby',
    js:'javascript',mjs:'javascript',cjs:'javascript',jsx:'jsx',ts:'typescript',mts:'typescript',cts:'typescript',tsx:'tsx',
    json:'json',jsonc:'json',json5:'json',webmanifest:'json',yml:'yaml',yaml:'yaml',toml:'toml',ini:'ini',cfg:'ini',conf:'ini',editorconfig:'ini',
    html:'markup',htm:'markup',xhtml:'markup',xml:'markup',svg:'markup',vue:'markup',svelte:'markup',plist:'markup',xsd:'markup',xsl:'markup',
    css:'css',scss:'scss',sass:'scss',less:'scss',
    sh:'bash',bash:'bash',zsh:'bash',fish:'bash',sql:'sql',graphql:'graphql',gql:'graphql',
    rs:'rust',go:'go',py:'python',pyi:'python',pyw:'python',
    c:'c',h:'c',cc:'cpp',cpp:'cpp',cxx:'cpp',hh:'cpp',hpp:'cpp',hxx:'cpp',cs:'csharp',
    java:'java',kt:'kotlin',kts:'kotlin',swift:'swift',php:'php',phtml:'php',
    ex:'elixir',exs:'elixir',lua:'lua',md:'markdown',markdown:'markdown',mdx:'markdown',mk:'makefile',dockerfile:'docker'
  };
  const LANGUAGE_BY_NAME = {
    Gemfile:'ruby',Rakefile:'ruby',Guardfile:'ruby',Brewfile:'ruby',Vagrantfile:'ruby',Podfile:'ruby',
    Dockerfile:'docker',Containerfile:'docker',Makefile:'makefile',GNUmakefile:'makefile','Cargo.lock':'toml','poetry.lock':'toml','uv.lock':'toml'
  };
  function language(path) {
    if (/\.erb$/i.test(path)) return 'erb';
    const name = path.split('/').pop();
    const extension = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    return LANGUAGE_BY_NAME[name] || LANGUAGE_BY_EXTENSION[extension] || (/^Dockerfile\./.test(name) ? 'docker' : 'none');
  }

  // Tokenize a whole side of a hunk, then distribute escaped tokens across its
  // physical lines. This preserves multiline strings/comments and exact text.
  // ERB: swap each <% %> tag for a placeholder so markup still sees whole HTML tags
  // (including attributes holding ERB), then put the tags back as Ruby tokens.
  function erbTokens(source) {
    const tags = [];
    const masked = source.replace(/<%[\s\S]*?%>/g, tag => `___ERB${tags.push(tag) - 1}___`);
    const tag = text => {
      const [, open, code, close] = text.match(/^(<%[=#-]?)([\s\S]*?)(-?%>)$/);
      if (open === '<%#') return new Prism.Token('comment', text);
      return new Prism.Token('erb', [new Prism.Token('erb-delimiter', open), ...Prism.tokenize(code, Prism.languages.ruby), new Prism.Token('erb-delimiter', close)]);
    };
    const restore = tokens => tokens.flatMap(token => {
      if (typeof token === 'string') {
        return token.split(/(___ERB\d+___)/).filter(Boolean).map(part => /^___ERB\d+___$/.test(part) ? tag(tags[part.slice(6, -3)]) : part);
      }
      token.content = restore(Array.isArray(token.content) ? token.content : [token.content]);
      return [token];
    });
    return restore(Prism.tokenize(masked, Prism.languages.markup));
  }

  function highlightedLines(lines, lang) {
    if (!lines.length) return [];
    const source = lines.map(line => line.text).join('\n');
    const tokens = lang === 'erb' ? erbTokens(source) : Prism.languages[lang] ? Prism.tokenize(source, Prism.languages[lang]) : [source];
    const result = [''];
    let offset = 0; // where the text being appended starts in the source
    function append(token, ancestors = []) {
      if (Array.isArray(token)) { token.forEach(item => append(item, ancestors)); return; }
      if (typeof token !== 'string') { append(token.content, [...ancestors, token.type]); return; }
      // A name defined somewhere in the review links to its definition, except in a string's text or a number.
      const plain = ancestors.includes('number') || ancestors.includes('keyword') || ancestors.lastIndexOf('string') > ancestors.lastIndexOf('interpolation');
      const start = offset;
      offset += token.length;
      let at = start;
      token.split('\n').forEach((part, index) => {
        if (index) result.push('');
        // Prism makes the ? of valid? and the ! of save! a token of their own, so the name is read with the character after it.
        const content = plain || !definitions.size ? escape(part) : linkNames(part, source[at + part.length]);
        at += part.length + 1;
        result[result.length - 1] += ancestors.reduceRight((inner, type) => `<span class="token ${escape(type)}">${inner}</span>`, content);
      });
    }
    append(tokens);
    return result;
  }

  // The text with each defined name in it wrapped in a link. Ruby's valid? and save! keep their mark,
  // also when it is the character after the text (next).
  function linkNames(text, next = '') {
    let out = '', at = 0;
    for (const match of text.matchAll(/[A-Za-z_$][\w$]*[?!]?/g)) {
      const marked = match.index + match[0].length === text.length && /^[?!]$/.test(next || '') && !/[?!]$/.test(match[0]) ? match[0] + next : null;
      const name = marked && definitions.has(marked) ? marked : definitions.has(match[0]) ? match[0] : definitions.has(match[0].replace(/[?!]$/, '')) ? match[0].replace(/[?!]$/, '') : null;
      if (!name || /[\w$]/.test(text[match.index - 1] || '')) continue;
      const shown = name === marked ? match[0] : name; // the mark after the text stays in its own token
      out += escape(text.slice(at, match.index)) + `<span class="symbol-link" data-symbol="${escape(name)}">${escape(shown)}</span>`;
      at = match.index + shown.length;
    }
    return out + escape(text.slice(at));
  }

  function highlights(hunk, path) {
    if (highlightCache.has(hunk.id)) return highlightCache.get(hunk.id);
    const result = {};
    ['old','new'].forEach(side => {
      const lines = hunk.rows.unified.filter(line => line[side] !== undefined);
      const colored = highlightedLines(lines, language(path));
      result[side] = new Map(lines.map((line, index) => [line[side], colored[index]]));
    });
    highlightCache.set(hunk.id, result);
    return result;
  }

  let commentAnchor = null;
  let drag = null; // a drag over line numbers in progress

  function lineButton(hunk, side, number, comment = null, path) {
    if (number === undefined) return '';
    const file = filesByPath.get(path);
    const rangeHunk = hunk.since ? fullAnchor(file) : fileReadingActive() && fullContextCache.get(file?.id) ? fullAnchor(file) : hunk.id;
    if (comment || (hunk.contextOnly && rangeHunk === hunk.id) || (hunk.since && !(side === 'new' && file?.source))) return `<span class="line-number">${number}</span>`;
    return `<button class="line-number" type="button" data-select-line="${number}" data-range-hunk="${rangeHunk}" data-range-side="${side}" aria-label="Select ${side === 'new' ? 'after' : 'before'} line ${number} in ${escape(path)}" title="Select line to comment">${number}</button>`;
  }
  function clearSelection() {
    selection = null;
    queueBar();
    $('range-actions').hidden = true;
    document.querySelectorAll('.user-range-selected').forEach(cell => cell.classList.remove('user-range-selected'));
    removeComposer(true);
  }
  function paintSelection() {
    queueBar();
    document.querySelectorAll('.user-range-selected').forEach(cell => cell.classList.remove('user-range-selected'));
    if (!selection) return removeComposer();
    document.querySelectorAll('.gutter[data-line]').forEach(cell => {
      if (![cell.dataset.hunk, cell.dataset.fullHunk].includes(selection.hunk) || cell.dataset.side !== selection.side || Number(cell.dataset.line) < selection.start || Number(cell.dataset.line) > selection.end) return;
      cell.classList.add('user-range-selected');
      (layout === 'split' ? cell.nextElementSibling : cell.parentElement.querySelector('.code'))?.classList.add('user-range-selected');
    });
    if (!drag?.moved) placeComposer(); // while dragging, wait for the release
  }
  function selectLine(button, extend = false) {
    closeComments();
    const number = Number(button.dataset.selectLine);
    const hunk = button.dataset.rangeHunk;
    const side = button.dataset.rangeSide;
    // A plain click starts a new selection (a typed draft moves with the composer); shift-click extends it.
    const origin = extend && selection?.hunk === hunk && selection.side === side ? selection.origin : number;
    selection = {hunk, side, origin, start:Math.min(origin, number), end:Math.max(origin, number)};
    if (!ReviewTools.anchor(snapshot, selection)) { clearSelection(); return; }
    paintSelection();
  }

  // --- Commenting where you read: the composer opens directly under the selected lines ----------------
  // Click a line number or drag over several; the composer grows out of the code, like a review on a pull
  // request. The text, type and blocking choice survive the page re-rendering, so nothing is lost.
  // In a served review it first asks who the comment is for: your agent (a question that stays in this
  // review and is sent at once) or the PR (a typed review comment, saved to post on GitHub).
  // Who the composer is for is remembered, so a run of PR comments does not mean switching each time.
  const composerModeKey = 'dcr-composer-mode';
  const savedMode = (() => { try { return localStorage.getItem(composerModeKey); } catch { return null; } })();
  const composer = {text: '', label: 'thought', blocking: false, mode: savedMode === 'pr' ? 'pr' : 'agent', node: null, shownFor: '', sender: null};
  const prLabel = snapshot.mode === 'pr' || review.history?.origin_mode === 'pr' ? 'PR comment' : 'Review comment';
  const composerModes = {
    agent: {placeholder: 'Ask your agent about these lines, or tell it what to change and send it with ▾ Send change. Nothing goes to GitHub.', hint: 'to ask'},
    pr: {placeholder: 'Leave a comment. The first line is the headline; add detail below it.', hint: 'to save'}
  };
  const composerTypes = ['thought', 'praise', 'question', 'suggestion', 'nitpick', 'issue'];
  const KEY = '<kbd class="composer-key" aria-hidden="true">⌘↵</kbd>';
  function composerNode() {
    if (composer.node) return composer.node;
    const form = document.createElement('form');
    form.id = 'inline-composer';
    form.className = 'composer';
    form.noValidate = true;
    form.setAttribute('aria-label', 'Add a comment');
    form.innerHTML = `<header class="composer-head"><div class="composer-modes" role="radiogroup" aria-label="Who is this comment for?" hidden><label class="composer-mode"><input type="radio" name="composer-mode" value="agent"><span>${icon('sparkles')}Agent</span></label><label class="composer-mode"><input type="radio" name="composer-mode" value="pr"><span>${icon('message-square')}${prLabel}</span></label></div><span class="composer-where"></span><span class="composer-as" data-composer-as hidden></span><button type="button" class="act act-quiet act-icon" data-composer-close aria-label="Close; what you typed is kept" title="Close (Q). What you typed is kept.">${icon('x')}</button></header>
      <div class="composer-types" role="radiogroup" aria-label="Type of comment">${composerTypes.map(type => `<label class="composer-type"><input type="radio" name="composer-label" value="${type}"><span>${icon(UI.COMMENT_TYPES[type][0])}${UI.COMMENT_TYPES[type][1]}</span></label>`).join('')}</div>
      <div class="composer-body"><span class="composer-face" data-composer-face aria-hidden="true"></span><textarea class="composer-text" rows="3" aria-label="Your comment"></textarea></div>
      <footer class="composer-foot"><label class="composer-blocking"><input type="checkbox" name="composer-blocking"><span>Blocks approval</span></label><div class="composer-actions"><button type="button" class="act act-quiet" data-composer-cancel>Cancel</button><button type="submit" class="act act-pr" data-composer-save title="Ctrl or Cmd with Enter">Save comment<kbd class="composer-key" aria-hidden="true">⌘↵</kbd></button><button type="submit" class="act act-secondary" data-gh-action="open" hidden>Copy &amp; open on GitHub ${icon('arrow-up-right')}</button><button type="submit" class="act act-secondary" data-gh-action="single" hidden title="Post it on the pull request now">Comment now</button><button type="submit" class="act act-gh" data-gh-action="review" hidden title="Ctrl or Cmd with Enter"></button><span class="composer-split" data-composer-agent hidden><button type="submit" class="act act-agent" data-composer-send title="Ask about these lines (Ctrl or Cmd with Enter)">${icon('send')}Ask agent<kbd class="composer-key" aria-hidden="true">⌘↵</kbd></button><details class="more-menu" data-menu-from="parent"><summary class="act act-quiet act-icon" aria-label="More for your agent" title="More for your agent">${icon('chevron-down')}</summary><div class="more-list"><button type="submit" class="more-item" data-composer-change>${icon('wrench')}Send change<small>it edits your checkout</small></button></div></details></span></div></footer><p class="composer-gh" data-composer-gh role="status" aria-live="polite" hidden></p>`;
    const text = form.querySelector('.composer-text');
    const refresh = () => {
      composer.text = text.value;
      if (composer.shownFor) drafts.set(`line:${composer.shownFor}`, text.value);
      syncComposerButtons();
    };
    form.tabIndex = -1;
    text.addEventListener('input', refresh);
    text.addEventListener('keydown', event => {
      // Esc leaves the text, not the box: the keys then move in the box (see composerKey), and what was typed stays.
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); form.focus({preventScroll: true}); }
      else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); form.requestSubmit(); }
    });
    form.addEventListener('change', event => {
      if (event.target.name === 'composer-mode') {
        composer.mode = event.target.value;
        try { localStorage.setItem(composerModeKey, composer.mode); } catch { /* remembered for this page only */ }
        syncComposerMode();
      }
      if (event.target.name === 'composer-label') composer.label = event.target.value;
      if (event.target.name === 'composer-blocking') composer.blocking = event.target.checked;
      form.querySelector('.composer-types').dataset.type = composer.label;
    });
    form.addEventListener('click', event => {
      // The cross puts the box away and keeps what was typed; Cancel throws it away.
      if (event.target.closest('[data-composer-close]')) clearSelection();
      if (event.target.closest('[data-composer-cancel]')) { drafts.set(`line:${composer.shownFor}`, ''); clearSelection(); }
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      const entered = splitComment(composer.text);
      if (!entered.subject || !selection) return;
      const ask = composerMode() === 'agent';
      // Send change, behind the arrow: the agent is to do what the comment says, not answer it.
      const change = ask && !!event.submitter?.hasAttribute('data-composer-change');
      event.submitter?.closest('details.more-menu')?.removeAttribute('open');
      const comment = {hunk: selection.hunk, side: selection.side, start: selection.start, end: selection.end, id: `mine-${crypto.randomUUID()}`, at: new Date().toISOString(),
        label: change ? 'todo' : ask ? 'question' : composer.label, decoration: !ask && composer.blocking ? 'blocking' : 'non-blocking', audience: ask ? 'agent' : 'pr', subject: entered.subject, discussion: entered.discussion};
      drafts.set(`line:${composer.shownFor}`, '');
      // ⌘ Enter means the main button: Add to my GitHub review.
      const action = ask ? 'ask' : event.submitter?.dataset.ghAction || composerPrimary();
      if (action === 'open') {
        // Open first, while the click still counts as the reader's own; then save and copy.
        const link = ReviewTools.githubLink(snapshot, review, comment);
        if (link) window.open(link, '_blank', 'noopener');
        commitComment(comment, false);
        copyText(ReviewTools.postingText(snapshot, comment, review.qa, {placed: true}), 'Saved and copied. Paste it into the comment box on GitHub.');
        return;
      }
      commitComment(comment, action === 'single' || action === 'review' ? false : undefined);
      if (ask) composer.sender(comment.id, change ? 'change' : 'ask');
      else if (action === 'single') github.provider.post(comment.id);
      else if (action === 'review') github.provider.pend(comment.id, true);
    });
    composer.node = form;
    syncComposerFields();
    return form;
  }
  // In the composer, out of its text: H and L go along a row of its choices and buttons, J and K
  // from row to row, Enter takes the one the keyboard is on. I goes back into the text where it was
  // left, A at its end, O on a new line. Q closes the box and keeps what was typed; Esc closes it
  // only when nothing was. Returns whether the key was the composer's.
  function composerKey(form, key, event) {
    const text = form.querySelector('.composer-text');
    const close = () => { clearSelection(); setPane('main'); };
    if (key === 'q') { close(); return true; }
    if (event.key === 'Escape') { if (!text.value.trim()) close(); return true; }
    if (key === 'a' || key === 'o') {
      if (key === 'o' && text.value && !text.value.endsWith('\n')) { text.value += '\n'; text.dispatchEvent(new Event('input', {bubbles: true})); }
      text.focus({preventScroll: true});
      text.setSelectionRange(text.value.length, text.value.length);
      return true;
    }
    if (event.key === 'Enter' && document.activeElement.matches('input[type="radio"], input[type="checkbox"]')) { document.activeElement.click(); return true; }
    if (!['h', 'j', 'k', 'l'].includes(key)) return false;
    // A choice is its label on the page; a row is what sits at one height.
    const box = control => (control.closest('label') || control).getBoundingClientRect();
    const stops = [...form.querySelectorAll('input[type="radio"], input[type="checkbox"], button')].filter(control => !control.disabled && box(control).width);
    const rows = [];
    stops.forEach(stop => { const middle = box(stop).top + box(stop).height / 2; const row = rows.find(entry => Math.abs(entry.middle - middle) < 12); if (row) row.stops.push(stop); else rows.push({middle, stops: [stop]}); });
    rows.sort((a, b) => a.middle - b.middle).forEach(row => row.stops.sort((a, b) => box(a).left - box(b).left));
    const at = rows.findIndex(row => row.stops.includes(document.activeElement));
    let next;
    if (at < 0) next = (key === 'k' || key === 'h' ? rows.at(-1) : rows[0])?.stops[0];
    else if (key === 'h' || key === 'l') next = rows[at].stops[rows[at].stops.indexOf(document.activeElement) + (key === 'l' ? 1 : -1)];
    else {
      const from = box(document.activeElement).left + box(document.activeElement).width / 2;
      next = rows[at + (key === 'j' ? 1 : -1)]?.stops.reduce((best, stop) => Math.abs(box(stop).left + box(stop).width / 2 - from) < Math.abs(box(best).left + box(best).width / 2 - from) ? stop : best);
    }
    next?.focus({preventScroll: true});
    return true;
  }
  const splitComment = ReviewTools.splitComment;
  // What the PR buttons can do right now: post through the server (gh), copy and open, or only save.
  function composerGitHub() {
    if (!ReviewTools.githubLink(snapshot, review, {general: true})) return 'save';
    return ghLive() ? 'post' : 'open';
  }
  // Lines in a file the checkout changed since the last push are not on the pull request yet, so
  // GitHub cannot take a comment on them: it is saved instead, and posted from its card once pushed.
  const composerUnpushed = () => {
    const file = selection && (hunkFiles.get(selection.hunk) || files.get(String(selection.hunk).replace(/^full:/, '')));
    return composerGitHub() === 'post' && !!file && (ghStatus().unpushed || []).includes(file.path);
  };
  const composerPrimary = () => composerUnpushed() ? 'save' : ({post: 'review', open: 'save', save: 'save'})[composerGitHub()];
  function syncComposerButtons() {
    const form = composer.node;
    if (!form) return;
    const empty = !form.querySelector('.composer-text').value.trim();
    const ready = ghStatus().phase === 'ready';
    form.querySelectorAll('[data-composer-save], [data-composer-send], [data-composer-change], [data-gh-action="open"]').forEach(button => { button.disabled = empty; });
    form.querySelectorAll('[data-gh-action="single"], [data-gh-action="review"]').forEach(button => { button.disabled = empty || !ready; });
  }
  // Asking the agent needs a served review; a saved page only drafts comments for the PR.
  const composerMode = () => composer.sender ? composer.mode : 'pr';
  function syncComposerMode() {
    const form = composer.node;
    const mode = composerMode();
    form.dataset.mode = mode;
    form.querySelector('.composer-modes').hidden = !composer.sender;
    form.querySelector(`input[name="composer-mode"][value="${mode}"]`).checked = true;
    form.querySelector('.composer-text').placeholder = composerModes[mode].placeholder;
    const gh = mode === 'agent' ? 'agent' : composerGitHub();
    form.querySelector('[data-composer-agent]').hidden = gh !== 'agent';
    const unpushed = mode === 'pr' && composerUnpushed();
    form.querySelector('[data-composer-save]').hidden = gh !== 'save' && gh !== 'open' && !unpushed;
    form.querySelector('[data-composer-save]').className = `act ${gh === 'open' ? 'act-secondary' : 'act-pr'}`;
    form.querySelector('[data-gh-action="open"]').hidden = gh !== 'open';
    form.querySelector('[data-gh-action="single"]').hidden = gh !== 'post' || unpushed;
    const review = form.querySelector('[data-gh-action="review"]');
    review.hidden = gh !== 'post' || unpushed;
    // The key is on the button it presses, not in a sentence beside it.
    // The first one starts the review on GitHub and the rest join it: one name for both.
    const label = `Add to my GitHub review${KEY}`;
    if (review.dataset.html !== label) { review.innerHTML = label; review.dataset.html = label; }
    // Who it posts as, and where: beside the line in the header, where the reader already looks.
    // Only waiting and failures take a line of their own under the buttons.
    const line = form.querySelector('[data-composer-gh]');
    const as = form.querySelector('[data-composer-as]');
    // The reader's face beside the text, saying who and where for a theme that hides the header's words.
    const face = form.querySelector('[data-composer-face]');
    const faceHTML = youAvatar('sm');
    if (face.dataset.html !== faceHTML) { face.innerHTML = faceHTML; face.dataset.html = faceHTML; }
    const agentTab = form.querySelector('.composer-mode input[value="agent"] + span');
    const slug = mainAgent();
    if (agentTab && agentTab.dataset.agent !== slug) { agentTab.dataset.agent = slug; agentTab.innerHTML = `<span class="composer-agent-mark" data-agent="${escape(slug)}" aria-hidden="true">${UI.AgentMark(slug, {plain: true})}</span>Agent`; }
    const status = ghStatus();
    const who = gh === 'post' && status.phase === 'ready' && !unpushed ? `<b>@${escape(status.login)}</b> on #${escape(status.number)}${ghPending() ? ` · ${ghPending()} pending` : ''}` : '';
    if (as.dataset.html !== who) { as.innerHTML = who; as.dataset.html = who; as.title = who ? `Commenting as @${status.login} on ${status.repo} #${status.number}` : ''; }
    as.hidden = !who;
    face.title = [form.querySelector('.composer-where')?.textContent, who ? `as @${status.login} on #${status.number}` : ''].filter(Boolean).join(' · ');
    let html = '';
    if (unpushed) html = 'These lines are not on the pull request yet, so GitHub cannot take a comment on them. Save it, push, then post it from its card.';
    else if (gh === 'post' && status.phase !== 'ready') html = `${status.phase === 'checking' ? '<span class="gh-spinner" aria-hidden="true"></span>' : ''}${escape(status.text || '')}`;
    else if (gh === 'open' && ghStatus().phase === 'unavailable') html = `${escape(ghStatus().text)} Copy &amp; open still works.`;
    if (line.dataset.html !== html) { line.innerHTML = html; line.dataset.html = html; }
    line.hidden = !html;
    syncComposerButtons();
  }
  function syncComposerFields() {
    const form = composer.node;
    form.querySelector('.composer-text').value = composer.text;
    form.querySelector(`input[name="composer-label"][value="${composer.label}"]`).checked = true;
    form.querySelector('input[name="composer-blocking"]').checked = composer.blocking;
    form.querySelector('.composer-types').dataset.type = composer.label;
    syncComposerMode();
  }
  function removeComposer(reset = false) {
    const row = composer.node?.closest('tr.inline-compose');
    row?.remove();
    if (reset) { composer.text = ''; composer.label = 'thought'; composer.blocking = false; composer.shownFor = ''; if (composer.node) syncComposerFields(); }
  }
  // Put the composer in a row right under the last selected line, in whichever layout is showing.
  function placeComposer() {
    const form = composerNode();
    const cell = [...document.querySelectorAll('.gutter[data-line]')].find(candidate => [candidate.dataset.hunk, candidate.dataset.fullHunk].includes(selection.hunk) && candidate.dataset.side === selection.side && Number(candidate.dataset.line) === selection.end);
    const row = cell?.closest('tr');
    if (!row) return;
    document.querySelectorAll('tr.inline-compose').forEach(old => { if (old.previousElementSibling !== row) old.remove(); });
    if (!(row.nextElementSibling?.classList.contains('inline-compose'))) {
      const wrap = document.createElement('tr');
      wrap.className = 'inline-compose';
      const holder = document.createElement('td');
      holder.colSpan = row.children.length;
      wrap.append(holder);
      row.after(wrap);
      holder.append(form);
    }
    const where = `${selection.side === 'new' ? 'After' : 'Before'} ${selection.start === selection.end ? `line ${selection.start}` : `lines ${selection.start}–${selection.end}`}`;
    form.querySelector('.composer-where').textContent = where;
    syncComposerMode(); // what can be posted depends on the file
    const signature = `${selection.hunk}|${selection.side}|${selection.start}|${selection.end}`;
    if (composer.shownFor !== signature) {
      // What was being written for these lines comes back; text typed while the range grew goes with it.
      const kept = drafts.get(`line:${signature}`);
      if (kept) composer.text = kept;
      else if (composer.text) { drafts.set(`line:${composer.shownFor}`, ''); drafts.set(`line:${signature}`, composer.text); }
      form.querySelector('.composer-text').value = composer.text;
      syncComposerButtons();
      composer.shownFor = signature;
      setTimeout(() => { form.querySelector('.composer-text').focus({preventScroll: true}); form.scrollIntoView({block: 'nearest', behavior: 'instant'}); }); // a timer, not a frame: frames pause in a background tab
    }
  }
  // Save a comment you wrote: used by the composer and the dialog alike.
  // message: the toast to show; false when the caller reports what happens next (posting, say).
  function commitComment(comment, message) {
    state.personalComments = state.personalComments.filter(existing => existing.id !== comment.id);
    state.personalComments.push(comment);
    state.resolvedComments = state.resolvedComments.filter(id => id !== comment.id);
    refreshComments();
    const stored = persist();
    clearSelection();
    const scroll = $('content').scrollTop; render(); $('content').scrollTop = scroll;
    if (!stored) toast('Browser storage is unavailable. Copy or export your review before closing.');
    else if (message !== false) toast(message || 'Your comment is saved in this browser.');
  }
  // The served review asks the agent through this; it gets the composer back to add its own controls.
  window.ReviewComposer = {setSender(fn) { composer.sender = fn; const form = composerNode(); syncComposerMode(); return form; }};

  // Dragging over line numbers selects a range; the composer opens when the pointer is released.
  document.addEventListener('pointerdown', event => {
    const button = event.target.closest?.('[data-select-line]');
    if (!button || event.button !== 0 || event.shiftKey) return;
    drag = {hunk: button.dataset.rangeHunk, side: button.dataset.rangeSide, origin: Number(button.dataset.selectLine), moved: false};
  });
  document.addEventListener('pointerover', event => {
    const button = event.target.closest?.('[data-select-line]');
    if (!drag || !button || button.dataset.rangeHunk !== drag.hunk || button.dataset.rangeSide !== drag.side || Number(button.dataset.selectLine) === drag.origin && !drag.moved) return;
    drag.moved = true;
    selection = {hunk: drag.hunk, side: drag.side, origin: drag.origin, start: Math.min(drag.origin, Number(button.dataset.selectLine)), end: Math.max(drag.origin, Number(button.dataset.selectLine))};
    paintSelection();
  });
  document.addEventListener('pointerup', () => {
    const dragged = drag?.moved;
    drag = null;
    if (!dragged) return;
    composer.suppressClick = true; setTimeout(() => { composer.suppressClick = false; });
    paintSelection();
  });
  const editorDraft = () => `editor:${editorRange?.general ? 'general' : `${editorRange?.hunk}|${editorRange?.side}|${editorRange?.start}|${editorRange?.end}`}`;
  function openEditor(comment = null, general = false) {
    const range = comment || (general ? {general:true} : selection);
    if (!range || (!range.general && !ReviewTools.anchor(snapshot, range))) return;
    closeComments();
    editorRange = range.general ? {general:true} : {hunk:range.hunk, side:range.side, start:range.start, end:range.end};
    editingID = comment?.id || null;
    $('editor-title').textContent = comment ? 'Edit your comment' : 'Add your comment';
    $('editor-location').innerHTML = range.general ? 'General comment on this review' : pathFit(hunkFiles.get(range.hunk).path, ` · ${range.side === 'new' ? 'After' : 'Before'} L${range.start}–${range.end}`, true);
    $('editor-snippet').hidden = !!range.general;
    $('editor-snippet').textContent = range.general ? '' : ReviewTools.sourceText(snapshot, range);
    $('editor-label').value = comment?.label || 'note';
    // A new comment that was being written comes back; an existing one opens as it was saved.
    const kept = comment ? null : (() => { try { return JSON.parse(drafts.get(editorDraft()) || 'null'); } catch { return null; } })();
    $('editor-subject').value = comment?.subject || kept?.subject || '';
    $('editor-discussion').value = comment?.discussion || kept?.discussion || '';
    $('editor-blocking').checked = comment?.decoration === 'blocking';
    $('comment-editor').showModal();
    $('editor-subject').focus();
  }
  async function copyText(text, done = 'Copied to clipboard.') {
    try { await navigator.clipboard.writeText(text); toast(done); }
    catch {
      closeComments();
      $('copy-text').value = text;
      $('copy-dialog').showModal();
      $('copy-text').focus(); $('copy-text').select();
    }
  }

  // The reader's face (Avatar): their GitHub avatar once the served review found it (window.ReviewMe), else a Y.
  const youAvatar = (size = 'md') => UI.Avatar({you: window.ReviewMe || null, size});
  // The reader by their GitHub handle once the served review knows it (window.ReviewMe), else You.
  const youName = () => escape(window.ReviewMe?.login || 'You');
  // In the diff's popover the lines go with the file, path:88, as in an editor; the reader's own comment
  // reads as their message, in a chat: their face, You, then what they wrote.
  function commentHTML(comment) {
    const lines = `:${comment.start}${comment.end !== comment.start ? `–${comment.end}` : ''}${comment.side === 'new' ? '' : ' (before)'}`;
    const body = ReviewTools.commentBody(comment, review.qa) ? `<div class="comment-discussion">${ReviewTools.markdown(ReviewTools.commentBody(comment, review.qa))}</div>` : '';
    const evidence = ReviewTools.evidenceFlows(review.qa, comment).length ? UI.Button({label: 'See visual evidence', size: 'xs', attrs: {'data-evidence': comment.id}}) : '';
    const actions = `<div class="comment-actions">${commentActions(comment, 'xs')}</div>`;
    const found = ReviewTools.anchor(snapshot, comment);
    const tags = comment.personal && comment.audience === 'agent' ? `${comment.resolved ? `<span class="thread-resolved">${icon('check')} Resolved locally</span>` : ''}${youBadge()}` : threadBadges(comment, comment.personal);
    return UI.CommentPopover({id: comment.id, own: comment.personal, where: pathFit(found?.file.path || '', lines, true), tags, face: authorFace(comment),
      title: comment.personal ? escape(comment.subject) : prose(comment.subject),
      meta: threadMeta(comment, found?.file.path, lines.slice(1)), body: `${body}${evidence}`,
      footer: `${actions}${comment.personal ? '' : UI.Button({html: comment.resolved ? `${icon('rotate-ccw')} Reopen` : `${icon('check')} Resolve`, variant: comment.resolved ? 'ghost' : 'soft', size: 'xs', attrs: {'data-resolve': comment.id}})}`});
  }

  // A comment that asks nothing more of the reader (resolved, or praise) keeps its icon, faintly, and marks no lines.
  const quietComment = comment => comment.resolved || comment.label === 'praise';
  function commentTrigger(hunk, side, number, comment = null, path) {
    if (comment || !showComments || number === undefined) return '';
    const file = filesByPath.get(path);
    const anchored = comments.filter(comment => anchoredTo(comment, hunk, file, side) && comment.start === number);
    if (!anchored.length) return '';
    const label = anchored.length === 1 ? `Read ${anchored[0].label}: ${anchored[0].subject}` : `Read ${anchored.length} comments on ${side === 'new' ? 'after' : 'before'} line ${number}`;
    return `<button class="comment-trigger${anchored.every(quietComment) ? ' is-quiet' : ''}" type="button" data-notes="${anchored.map(comment => escape(comment.id)).join(' ')}" aria-label="${escape(label)}" title="${escape(label)}" aria-haspopup="dialog" aria-controls="comment-popover" aria-expanded="false">${icon('message-square')}</button>`;
  }

  function highlightComments(ids) {
    $('content').querySelectorAll('.range-selected').forEach(cell => cell.classList.remove('range-selected'));
    const selected = comments.filter(comment => ids.includes(comment.id));
    $('content').querySelectorAll('.gutter[data-line]').forEach(cell => {
      if (!selected.some(comment => [cell.dataset.hunk, cell.dataset.fullHunk].includes(comment.hunk) && comment.side === cell.dataset.side && Number(cell.dataset.line) >= comment.start && Number(cell.dataset.line) <= comment.end)) return;
      cell.classList.add('range-selected');
      const code = layout === 'split' ? cell.nextElementSibling : cell.parentElement.querySelector('.code');
      code?.classList.add('range-selected');
    });
  }

  function closeComments() {
    const popover = $('comment-popover');
    if (popover.matches(':popover-open')) popover.hidePopover();
    commentAnchor?.setAttribute('aria-expanded', 'false');
    commentAnchor = null;
    highlightComments([]);
  }

  // lines: the first and last code cells a comment is about. The card then hangs under the last
  // one, lined up with the code, so the lines stay readable above it; where there is no room
  // below, it sits above the first.
  function positionAnnotation(popover, trigger, close, lines = null) {
    if (!trigger?.isConnected || !popover.matches(':popover-open')) return;
    const anchor = trigger.getBoundingClientRect();
    const content = $('content').getBoundingClientRect();
    if (anchor.bottom < content.top || anchor.top > Math.min(content.bottom, innerHeight) || anchor.right < content.left || anchor.left > innerWidth) { close(); return; }
    const box = popover.getBoundingClientRect();
    if (lines) {
      const first = lines.first.getBoundingClientRect(), last = lines.last.getBoundingClientRect();
      const under = last.bottom + 6, room = commentFloor() - under;
      popover.style.left = `${Math.max(12, Math.min(first.left, innerWidth - box.width - 12))}px`;
      // Short of room, the card scrolls inside itself rather than covering the lines.
      if (room >= 200) { popover.style.maxHeight = `${room}px`; popover.style.top = `${under}px`; return; }
      popover.style.maxHeight = '';
      const height = popover.getBoundingClientRect().height, over = first.top - height - 6;
      popover.style.top = `${over >= 12 ? over : Math.max(12, innerHeight - height - 12)}px`;
      return;
    }
    const left = Math.max(12, Math.min(anchor.right + 8, innerWidth - box.width - 12));
    const below = anchor.bottom + 8;
    const top = below + box.height <= innerHeight - 12 ? below : Math.max(12, anchor.top - box.height - 8);
    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;
  }
  // How far down a comment card may reach: above the bar, where the theme shows one.
  function commentFloor() {
    const bar = $('review-bar');
    // The card ends above the bar, and above its Back to … pill when that shows.
    const back = $('bar-back');
    const above = back && !back.hidden && back.getBoundingClientRect().height ? back : bar;
    const top = bar && getComputedStyle(bar).display !== 'none' ? above.getBoundingClientRect().top - 8 : innerHeight;
    return Math.min(innerHeight, top) - 12;
  }
  function positionComment() {
    const table = commentAnchor?.closest('table');
    const cells = table ? [...table.querySelectorAll('.code.range-selected')] : [];
    positionAnnotation($('comment-popover'), commentAnchor, closeComments, cells.length ? {first: cells[0], last: cells.at(-1)} : null);
  }

  function openComment(trigger, ids = trigger.dataset.notes.split(' ')) {
    const popover = $('comment-popover');
    if (trigger === commentAnchor && popover.matches(':popover-open')) { closeComments(); return; }
    commentAnchor?.setAttribute('aria-expanded', 'false');
    commentAnchor = trigger;
    const anchored = comments.filter(comment => ids.includes(comment.id));
    popover.innerHTML = `<header class="popover-heading"><strong id="comment-popover-title">${anchored.length === 1 ? 'Review comment' : `${anchored.length} review comments`}</strong><button type="button" class="btn btn-xs btn-circle btn-ghost" data-close-comment aria-label="Close comment">✕</button></header>${anchored.map(commentHTML).join('')}`;
    trigger.setAttribute('aria-expanded', 'true');
    highlightComments(ids);
    if (!popover.matches(':popover-open')) popover.showPopover();
    // The lines go near the top, so the card has room under them.
    const lines = [...trigger.closest('table')?.querySelectorAll('.code.range-selected') || []];
    const last = lines.at(-1)?.getBoundingClientRect();
    if (last && last.bottom + Math.min(popover.scrollHeight, 420) > commentFloor()) {
      // The page scrolls on a phone, the reading pane elsewhere.
      const delta = lines[0].getBoundingClientRect().top - 120;
      if (getComputedStyle($('content')).overflowY === 'visible') window.scrollBy({top: delta, behavior: 'instant'});
      else $('content').scrollTop += delta;
    }
    positionComment();
    popover.querySelector('[data-close-comment]').focus({preventScroll:true});
  }

  function rangeClasses(hunk, side, number, comment = null, path) {
    const file = filesByPath.get(path);
    if (comment) return anchoredTo(comment, hunk, file, side) && number >= comment.start && number <= comment.end ? ' range-selected' : '';
    if (!showComments || number === undefined) return '';
    const matches = comments.filter(comment => !quietComment(comment) && anchoredTo(comment, hunk, file, side) && number >= comment.start && number <= comment.end);
    return matches.length ? ' annotated' : '';
  }

  function splitCells(hunk, line, side, colored, comment = null, path) {
    const divider = side === 'new' ? ' side-divider' : '';
    if (!line) return `<td class="gutter empty${divider}"></td><td class="code empty" aria-label="No corresponding line"></td>`;
    const number = line[side];
    const marked = rangeClasses(hunk, side, number, comment, path);
    const kind = line.kind === 'context' ? '' : line.kind;
    const sign = line.kind === 'del' ? '−' : line.kind === 'add' ? '+' : ' ';
    return `<td class="gutter ${kind}${divider}${marked}" data-hunk="${hunk.id}" data-full-hunk="${fullAnchor(filesByPath.get(path))}" data-side="${side}" data-line="${number}">${commentTrigger(hunk, side, number, comment, path)}${lineButton(hunk, side, number, comment, path)}</td><td class="code ${kind}${marked}"><code><span class="sign" aria-hidden="true">${sign}</span>${colored[side].get(number) || ''}</code>${line.no_newline ? '<span class="newline-marker">No newline at end of file</span>' : ''}</td>`;
  }

  // A walkthrough step numbers its notes as the stops of a guide, in reading order (stepStops); elsewhere they are unnumbered.
  let guideStops = null;
  function renderHunk(hunk, summary, path, mode = layout, comment = null) {
    const columns = mode === 'split' ? 4 : embedded ? 2 : 3;
    const colored = highlights(hunk, path);
    const inlineNote = pagedReading() && !comment && !hunk.contextOnly;
    // The note is the caption of the code under it: its stop number where the line numbers are, its words where the code starts.
    const stop = summary && guideStops && !comment ? guideStops.get(stopKey(path, hunk.id)) : null;
    const heading = hunk.contextOnly || inlineNote ? '' : `<tr class="range-heading${summary ? '' : ' is-bare'}" id="${comment ? 'expanded-' : ''}${hunk.id}"${stop ? ` data-stop="${stop}"` : ''}><td colspan="${columns}">${summary ? `<div class="range-stop">${stop ? `<span class="stop-number" aria-label="Stop ${stop}">${stop}</span>` : '<span></span>'}<div class="range-note">${ReviewTools.markdown(summary)}${notePictures(noteSource.get(hunk.id) || hunk.id, path)}</div></div>` : ''}</td></tr>`;
    const rows = shownRows(hunk, mode).map(row => {
      if (mode === 'split') return `<tr class="code-row">${splitCells(hunk, row.old, 'old', colored, comment, path)}${splitCells(hunk, row.new, 'new', colored, comment, path)}</tr>`;
      const side = row.kind === 'del' ? 'old' : 'new';
      const marked = rangeClasses(hunk, 'old', row.old, comment, path) + rangeClasses(hunk, 'new', row.new, comment, path);
      const kind = row.kind === 'context' ? '' : row.kind;
      const sign = row.kind === 'del' ? '−' : row.kind === 'add' ? '+' : ' ';
      const html = `<tr class="code-row"><td class="gutter ${kind}${rangeClasses(hunk,'old',row.old,comment,path)}" data-hunk="${hunk.id}" data-full-hunk="${fullAnchor(filesByPath.get(path))}" data-side="old" ${row.old !== undefined ? `data-line="${row.old}"` : ''}>${commentTrigger(hunk, 'old', row.old, comment, path)}${lineButton(hunk, 'old', row.old, comment, path)}</td><td class="gutter ${kind}${rangeClasses(hunk,'new',row.new,comment,path)}" data-hunk="${hunk.id}" data-full-hunk="${fullAnchor(filesByPath.get(path))}" data-side="new" ${row.new !== undefined ? `data-line="${row.new}"` : ''}>${commentTrigger(hunk, 'new', row.new, comment, path)}${lineButton(hunk, 'new', row.new, comment, path)}</td><td class="code ${kind}${marked}"><code><span class="sign" aria-hidden="true">${sign}</span>${colored[side].get(row[side]) || ''}</code>${row.no_newline ? '<span class="newline-marker">No newline at end of file</span>' : ''}</td></tr>`;
      return embedded ? oneGutter(html, row.kind) : html;
    });
    if (inlineNote) {
      const changed = row => mode === 'unified' ? row.kind !== 'context' : row.old?.kind === 'del' || row.new?.kind === 'add';
      const starts = shownRows(hunk, mode).flatMap((row, index, all) => changed(row) && (index === 0 || !changed(all[index - 1])) ? [index] : []);
      const firstChange = starts[0];
      starts.forEach((rowIndex, index) => {
        const id = index === 0 ? hunk.id : `${hunk.id}-change-${index + 1}`;
        rows[rowIndex] = rows[rowIndex].replace('<tr class="code-row">', `<tr class="code-row change-anchor" id="${id}">`);
      });
      const note = `<button class="review-note-trigger" aria-expanded="false" aria-haspopup="dialog" popovertarget="note-${hunk.id}" aria-label="Read review note for this change" title="Review note">${icon('sticky-note')}</button><aside id="note-${hunk.id}" class="review-note-popover comment-popover" popover="auto" role="dialog" aria-label="Review note"><header class="popover-heading"><strong>Review note</strong><button class="btn btn-xs btn-circle btn-ghost" popovertarget="note-${hunk.id}" popovertargetaction="hide" aria-label="Close review note">✕</button></header><section class="popover-comment"><div class="comment-discussion">${ReviewTools.markdown(summary || 'Changed section')}</div></section></aside>`;
      if (summary && firstChange !== undefined && showComments) {
        const row = rows[firstChange];
        const gutters = [...row.matchAll(/<td class="gutter[^>]*>[\s\S]*?<\/td>/g)];
        const available = gutters.find(cell => !cell[0].includes('comment-trigger'));
        rows[firstChange] = available
          ? row.replace(available[0], available[0].replace(/(<td class="gutter[^>]*>)/, `$1${note}`))
          : row.replace(/(<td class="code[^>]*>)/, `$1${note}`);
      }
    }
    return heading + rows.join('');
  }

  function renderDiffTable(file, hunks, summaries, mode = layout, comment = null, sides = null, allHunks = file.hunks) {
    // Only changes read by their notes show the lines left out between them; a whole file shows every line.
    const gaps = !comment && !pagedReading() && Object.keys(summaries || {}).length > 0;
    return `<div class="diff-scroll"><table class="diff-table ${mode}" aria-label="${escape(file.path)} ${mode} diff"><colgroup><col class="gutter">${mode === 'split' ? '<col><col class="gutter"><col>' : embedded ? '<col>' : '<col class="gutter"><col>'}</colgroup><thead class="${mode === 'unified' ? 'line-number-headings' : ''}"><tr>${mode === 'split' ? `<th colspan="2">BEFORE · ${escape(sides ? sides[0] : snapshot.paths ? 'nothing' : snapshot.base.slice(0,8))}</th><th colspan="2" class="after">AFTER · ${escape(sides ? sides[1] : snapshot.mode === 'uncommitted' || snapshot.working_tree ? 'working tree' : snapshot.head.slice(0,8))}</th>` : embedded ? '<th scope="col"><span>Line number</span></th><th scope="col"><span>Code</span></th>' : '<th scope="col"><span>Before line number</span></th><th scope="col"><span>After line number</span></th><th scope="col"><span>Code</span></th>'}</tr></thead><tbody>${hunks.map((hunk, index) => renderHunk(hunk, summaries[hunk.id], file.path, mode, comment) + (gaps && hunks[index + 1] ? hunkGap(allHunks, hunk, hunks[index + 1], mode) : '')).join('')}</tbody></table></div>`;
  }
  // The lines between two shown changes of a file: unchanged, or changed in a part another step explains.
  function hunkGap(allHunks, before, after, mode) {
    const end = before.new_count ? before.new_start + before.new_count - 1 : before.new_start;
    const start = after.new_count ? after.new_start : after.new_start + 1;
    const lines = start - end - 1;
    if (!Number.isFinite(lines) || lines <= 0) return '';
    const elsewhere = allHunks.some(hunk => hunk !== before && hunk !== after && hunk.new_start > end && hunk.new_start < start);
    return `<tr class="hunk-gap"><td colspan="${mode === 'split' ? 4 : embedded ? 2 : 3}"><span class="hunk-gap-mark" aria-hidden="true">⋯</span>${plural(lines, elsewhere ? 'line' : 'unchanged line')}${elsewhere ? ', with changes another step explains' : ''}</td></tr>`;
  }

  // Template previews: static HTML the app rendered for this snapshot, shown in sandboxed,
  // script-less frames so the app's CSS never touches the review and vice versa.
  const previewById = new Map();
  const previewsByPath = new Map();
  const notVisualByPath = new Map();
  // Previews your agent builds while you review (a served review only): ready ones join the list
  // above, the rest are shown as a request in progress.
  const live = {enabled: false, ready: new Map(), pending: new Map()};
  // A ViewComponent is one thing to preview: its class and its template share a preview and a state.
  const componentSibling = path => {
    const other = /_component\.rb$/.test(path) ? path.replace(/\.rb$/, '.html.erb') : /_component\.html\.erb$/.test(path) ? path.replace(/\.html\.erb$/, '.rb') : null;
    return other && filesByPath.has(other) ? other : null;
  };
  const pendingPreview = path => live.pending.get(path) || live.pending.get(componentSibling(path));
  function rebuildPreviews() {
    previewById.clear(); previewsByPath.clear(); notVisualByPath.clear();
    [...(review.previews || []), ...live.ready.values()].forEach(preview => {
      previewById.set(preview.id, preview);
      new Set(preview.files.flatMap(path => [path, componentSibling(path)]).filter(Boolean)).forEach(path => {
        // A picture in the guide is its note's or step's, never a file's own preview.
        if (preview.side) return;
        const target = preview.status === 'not_visual' ? notVisualByPath : previewsByPath;
        if (!target.has(path)) target.set(path, []);
        target.get(path).push(preview);
      });
    });
  }
  rebuildPreviews();
  // Visual selections survive media-only revisions of the same code snapshot.
  const visualStorageKey = `dynamic-review:visuals:${snapshot.repo}:${review.history?.series || ''}:${snapshot.fingerprint}`;
  let visualState = {};
  try { visualState = JSON.parse(localStorage.getItem(visualStorageKey) || '{}') || {}; } catch { /* Session-only selection still works. */ }
  visualState = {previews:ReviewTools.pendingPreviews(snapshot, review, visualState.previews), requested:Array.isArray(visualState.requested) ? visualState.requested : []};
  const previewsPossible = snapshot.files.some(ReviewTools.previewEligible);
  const lifecycle = () => ReviewTools.previewLifecycle(snapshot, review, visualState);
  function persistVisuals() {
    try { localStorage.setItem(visualStorageKey, JSON.stringify(visualState)); return true; }
    catch { return false; }
  }
  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const since = at => {
    const minutes = Math.round((Date.now() - Date.parse(at)) / 60000);
    if (!Number.isFinite(minutes)) return '';
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} min ago`;
    if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`;
    return new Date(at).toLocaleDateString();
  };
  // A file's place in the preview lifecycle: ready, requested, selected or none.
  function previewState(path) {
    if (live.enabled && !previewsByPath.has(path) && pendingPreview(path)) return pendingPreview(path).status;
    const hub = lifecycle();
    if (hub.ready.some(item => item.path === path)) return hub.ready.find(item => item.path === path).fresh ? 'fresh' : 'ready';
    if (hub.requested.some(item => item.path === path)) return 'requested';
    return visualState.previews.includes(path) ? 'selected' : 'none';
  }
  function hubRow(path, meta, actions) {
    const slash = path.lastIndexOf('/');
    return `<li><div class="hub-file"><strong>${escape(path.slice(slash + 1))}</strong><small>${pathFit(slash < 0 ? '' : path.slice(0, slash), '', true)}</small>${meta ? `<span class="hub-meta">${meta}</span>` : ''}</div><div class="hub-actions">${actions}</div></li>`;
  }
  function renderPreviewHub() {
    const hub = lifecycle();
    const ready = hub.ready.length ? `<section class="hub-section"><h3>Ready to view <span>${hub.ready.length}</span></h3><ul class="hub-list">${hub.ready.map(item => hubRow(item.path, `${item.fresh ? '<b class="hub-new">New</b> ' : ''}${escape(plural(item.examples, 'example'))}${item.titles.length ? ` · ${escape(item.titles.join(' · '))}` : ''}`, `<button type="button" class="btn btn-sm btn-primary" data-open-preview="${escape(item.path)}">Open</button>`)).join('')}</ul></section>` : '';
    const requested = hub.requested.length ? `<section class="hub-section"><h3>Requested <span>${hub.requested.length}</span></h3><p class="hub-help">Waiting for your agent. They move to Ready when it saves them to the review.</p><ul class="hub-list">${hub.requested.map(item => hubRow(item.path, `${icon('clock')} Asked ${escape(since(item.at))}${item.revision ? ` from revision ${item.revision}` : ''}`, `<button type="button" class="btn btn-sm btn-ghost" data-open-preview="${escape(item.path)}">Show code</button><button type="button" class="btn btn-sm btn-ghost" data-forget-preview="${escape(item.path)}" aria-label="${escape(`Forget the request for ${item.path}`)}">Forget</button>`)).join('')}</ul><button type="button" class="btn btn-sm btn-ghost hub-inline" data-copy-previews="requested">Copy the request again</button></section>` : '';
    const selected = `<section class="hub-section hub-selected"><h3>Selected <span>${hub.selected.length}</span></h3>${hub.selected.length ? `<ul class="hub-list">${hub.selected.map(path => hubRow(path, '', `<button type="button" class="btn btn-sm btn-ghost" data-remove-preview="${escape(path)}" aria-label="${escape(`Remove ${path} from previews`)}">Remove</button>`)).join('')}</ul>` : `<p class="hub-help">Nothing selected. While reading a template, use <strong>Select for preview</strong> in its header.</p>`}<div class="hub-footer"><button type="button" class="btn btn-sm btn-primary" data-copy-previews="selected" ${hub.selected.length ? '' : 'disabled'}>Copy prompt for ${hub.selected.length ? plural(hub.selected.length, 'template') : 'selected templates'}</button><small>Paste it into your coding agent. The selection then moves to Requested.</small></div></section>`;
    const unavailable = hub.unavailable.length ? `<details class="hub-section hub-unavailable"><summary>Not previewed <span>${hub.unavailable.length}</span></summary><ul class="hub-list">${hub.unavailable.map(item => hubRow(item.path, `${item.status === 'not_visual' ? 'Not visual' : 'Unavailable'}${item.note ? ` · ${escape(item.note)}` : ''}`, '')).join('')}</ul></details>` : '';
    const agentRows = [...live.ready.keys()].map(path => hubRow(path, 'Built by your agent', `<button type="button" class="btn btn-sm" data-show-live-preview="${escape(path)}">View</button>`))
      .concat([...live.pending].map(([path, request]) => hubRow(path, request.status === 'failed' ? `Not built: ${escape(request.error || 'no reason given')}` : request.status === 'requested' ? 'Waiting for your agent' : 'Your agent is building it', request.status === 'failed' ? `<button type="button" class="btn btn-sm" data-request-preview="${escape(path)}">Try again</button>` : request.status === 'working' ? `<button type="button" class="btn btn-sm btn-ghost" data-ask-preview-again="${escape(path)}" title="If your agent moved on without building it">Ask again</button>` : '')));
    const byAgent = agentRows.length ? `<section class="hub-section"><h3>Your agent <span>${agentRows.length}</span></h3><ul class="hub-list">${agentRows.join('')}</ul></section>` : '';
    return live.enabled ? `${byAgent}${ready}${unavailable}` : `${byAgent}${ready}${requested}${selected}${unavailable}`;
  }
  function refreshVisualControls() {
    const hub = lifecycle();
    const toggle = $('preview-list-toggle');
    toggle.hidden = !previewsPossible;
    const waiting = hub.selected.length + hub.requested.length;
    toggle.innerHTML = `${icon('scan-text')}<span>Previews</span>${hub.fresh ? `<b class="header-count is-new">${hub.fresh} new</b>` : hub.ready.length + live.ready.size ? `<b class="header-count">${hub.ready.length + live.ready.size}</b>` : ''}${waiting ? `<b class="header-count is-pending" title="Selected or requested">${icon('clock')}${waiting}</b>` : ''}`;
    toggle.setAttribute('aria-label', `Template previews: ${hub.ready.length} ready${hub.fresh ? `, ${hub.fresh} new` : ''}, ${hub.requested.length} requested, ${hub.selected.length} selected`);
    document.querySelectorAll('[data-preview-summary]').forEach(node => { node.innerHTML = previewSummary(hub); });
    document.querySelectorAll('[data-preview-short]').forEach(node => { node.textContent = previewShort(hub); });
    document.querySelectorAll('.preview-toggle[data-request-preview]').forEach(button => {
      const status = previewState(button.dataset.requestPreview);
      button.setAttribute('aria-pressed', status === 'selected');
      button.dataset.status = status;
      button.querySelector('span').textContent = previewLabel(status);
      button.title = previewHint(status, button.dataset.requestPreview);
      button.classList.toggle('is-working', live.enabled && (status === 'requested' || status === 'working'));
    });
    if ($('previews-dialog').open) $('preview-hub').innerHTML = renderPreviewHub();
  }
  // The same state in as few words as fit on a button; empty when there is nothing to say.
  function previewShort(hub) {
    const building = [...live.pending.values()].filter(request => request.status === 'requested' || request.status === 'working').length;
    const ready = hub.ready.length + live.ready.size;
    return [ready && `${ready} ready${hub.fresh ? ` (${hub.fresh} new)` : ''}`, building && `${building} building`, hub.requested.length && `${hub.requested.length} requested`, hub.selected.length && `${hub.selected.length} selected`].filter(Boolean).join(' · ');
  }
  function previewSummary(hub) {
    const parts = previewShort(hub).split(' · ').filter(Boolean);
    return parts.length ? escape(parts.join(' · ')) : (live.enabled ? 'None yet. Use Preview this template in a template\'s header.' : 'None yet. Select templates while reading the diff.');
  }
  // --- The preview stage ---------------------------------------------------------------------------------
  // One place for every preview: a rail of the templates in this review and how each stands, and a canvas
  // that shows the chosen one scaled to fit, at the width of a phone, tablet or desktop.
  const stageEl = $('stage');
  // desktop by default; Fit uses the whole canvas. The preview cannot know its parent, so the reader
  // chooses: a parent that wraps the content, or one it fits, filling the height (a pane, a page).
  const stageState = {path: null, width: 1280, height: 'content', example: 0};
  const SCREEN_HEIGHTS = {390: 844, 768: 1024, 1280: 800};
  // Fitting fills both ways. The screen's height passes down: body, the preview wrapper (which otherwise
  // forces its root to its content height), then the component's root, whose growing part can use it. Its
  // width does too: the wrapper's and the root's own width limits give way; widths inside stay.
  const FILL_CSS = 'html.dcr-fill,html.dcr-fill body{height:100%}html.dcr-fill body{margin:0;box-sizing:border-box;display:flex;flex-direction:column}html.dcr-fill body>*{flex:none}html.dcr-fill body>:last-child,html.dcr-fill .review-preview-root>:last-child{flex:1 1 auto!important;height:auto!important;min-height:0!important;max-height:none!important}html.dcr-fill .review-preview-root{display:flex;flex-direction:column;width:auto!important;max-width:none!important}html.dcr-fill .review-preview-root>*{width:auto!important;max-width:none!important;align-self:stretch!important}';
  const stageTemplates = () => {
    const paths = new Set([...previewsByPath.keys(), ...notVisualByPath.keys(), ...live.pending.keys()]);
    snapshot.files.filter(previewEligible).forEach(file => paths.add(file.path));
    // One row per component: its template stands for its class.
    return [...paths].map(stagePath).filter((path, index, all) => all.indexOf(path) === index).map(path => filesByPath.get(path)).filter(Boolean).sort((a, b) => a.path.localeCompare(b.path));
  };
  const stagePath = path => /_component\.rb$/.test(path) && componentSibling(path) ? componentSibling(path) : path;
  const stageStatus = path => previewsByPath.get(path)?.some(preview => preview.status === 'rendered') ? 'ready'
    : notVisualByPath.has(path) ? 'novisual' : live.enabled && pendingPreview(path)?.status || (visualState.previews.includes(path) ? 'selected' : visualState.requested.some(entry => entry.path === path) ? 'requested' : 'none');
  const stageStatusText = {ready: 'Ready', requested: 'Requested', working: 'Your agent is building it', failed: 'Could not be built', selected: 'Selected', none: 'Not previewed', novisual: 'Nothing to see'};
  function renderStageRail() {
    const rail = $('stage-rail');
    const rows = stageTemplates().map(file => {
      const status = stageStatus(file.path);
      const slash = file.path.lastIndexOf('/');
      // A component whose class changed but not its template is still one thing to preview: name it so.
      const classOnly = /_component\.rb$/.test(file.path) && !componentSibling(file.path);
      const name = classOnly ? file.path.slice(slash + 1).replace(/\.rb$/, '') : file.path.slice(slash + 1);
      return `<button type="button" class="stage-item" data-stage-path="${escape(file.path)}" aria-current="${file.path === stageState.path}" title="${escape(classOnly ? `${file.path}: the component's class changed, its template did not` : file.path)}"><span class="stage-dot is-${status}" aria-hidden="true"></span><span class="stage-item-text"><strong>${escape(name)}</strong><small>${escape(file.path.slice(0, slash))}</small></span><em>${classOnly ? 'Class changed · ' : ''}${stageStatusText[status]}</em></button>`;
    });
    rail.innerHTML = rows.length ? rows.join('') : '<p class="stage-empty-rail">No templates changed in this review.</p>';
  }
  function renderStageCanvas() {
    const path = stageState.path;
    const file = filesByPath.get(path);
    const view = $('stage-view');
    $('stage-examples').innerHTML = '';
    $('stage-caption').textContent = '';
    stageEl.querySelectorAll('[data-stage-width]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.stageWidth) === String(stageState.width)));
    stageEl.querySelectorAll('[data-stage-height]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.stageHeight === stageState.height)));
    $('stage-title').textContent = file ? file.path.slice(file.path.lastIndexOf('/') + 1) : 'Previews';
    $('stage-sub').innerHTML = file ? pathFit(file.path.slice(0, file.path.lastIndexOf('/')), '', true) : '';
    stageEl.querySelector('[data-stage-code]').hidden = !file;
    const rebuild = stageEl.querySelector('[data-stage-rebuild]');
    rebuild.hidden = true;
    if (!file) { view.innerHTML = '<div class="stage-message"><p>Choose a template on the left.</p></div>'; return; }
    const list = (previewsByPath.get(path) || []).filter(preview => preview.status === 'rendered');
    const status = stageStatus(path);
    if (list.length) {
      stageState.example = Math.min(stageState.example, list.length - 1);
      const current = list[stageState.example];
      if (list.length > 1) $('stage-examples').innerHTML = list.map((preview, index) => `<button type="button" class="stage-chip" data-stage-example="${index}" aria-pressed="${index === stageState.example}">${escape(preview.title || `Example ${index + 1}`)}</button>`).join('');
      view.innerHTML = `<div class="stage-device"><iframe sandbox="allow-same-origin" title="${escape(`Preview: ${current.title || file.path}`)}" data-stage-frame></iframe></div>`;
      const frame = view.querySelector('iframe');
      frame.addEventListener('load', fitStage);
      frame.srcdoc = current.html;
      const byAgent = current.source === 'agent';
      $('stage-caption').textContent = `${current.title ? `${current.title}. ` : ''}${byAgent ? 'Drawn by your agent from this template and the pieces it renders: an approximation.' : 'Rendered by the app from the reviewed code with example data.'} Scripts are off; icons and images marked as stand-ins are mocked.`;
      if (byAgent && live.enabled) { rebuild.hidden = false; rebuild.innerHTML = `${icon('refresh-cw')}Rebuild`; }
      return;
    }
    if (status === 'requested' || status === 'working') {
      const waiting = status === 'requested';
      view.innerHTML = `<div class="stage-message" role="status"><div class="skeleton-frame" aria-hidden="true"><span class="skeleton-line w40"></span><span class="skeleton-block"></span><span class="skeleton-line w80"></span><span class="skeleton-line w60"></span><span class="skeleton-block short"></span></div><p><strong>${waiting ? 'Waiting for your agent to start' : 'Your agent is building this preview'}</strong><br>It reads the template and the pieces it renders, then draws an approximation. You can close this and keep reviewing; it appears here when it is ready.</p>${waiting ? '' : `<button type="button" class="act" data-ask-preview-again="${escape(path)}" title="If your agent moved on without building it">${icon('refresh-cw')}Ask again</button>`}</div>`;
      return;
    }
    const failed = status === 'failed' ? pendingPreview(path) : null;
    const reason = notVisualByPath.get(path)?.map(preview => preview.note).filter(Boolean).join(' ');
    const action = status === 'novisual' ? '' : `<button type="button" class="act act-primary" data-request-preview="${escape(path)}">${icon('scan-text')}${failed ? 'Try again' : live.enabled ? 'Preview this template' : visualState.previews.includes(path) ? 'Selected for preview' : 'Select for preview'}</button>`;
    view.innerHTML = `<div class="stage-message"><p><strong>${failed ? 'Your agent could not build this preview' : status === 'novisual' ? 'Nothing to preview here' : 'No preview yet'}</strong><br>${escape(failed ? failed.error || 'It did not say why.' : status === 'novisual' ? reason || 'This template renders nothing visual.' : live.enabled ? 'Ask your agent to draw this template, including the pieces it renders. You can keep reviewing while it works.' : 'Select it, then copy one request for every template you want.')}</p>${action}</div>`;
  }
  function renderStageFoot() {
    const foot = $('stage-foot');
    foot.hidden = live.enabled;
    if (live.enabled) return;
    const hub = lifecycle();
    foot.innerHTML = `<span>${hub.selected.length ? `${plural(hub.selected.length, 'template')} selected` : 'Nothing selected yet'}</span><button type="button" class="act act-primary" data-copy-previews="selected" ${hub.selected.length ? '' : 'disabled'}>${icon('copy')}Copy request for ${hub.selected.length || 'selected'}</button>`;
  }
  function renderStage() { renderStageRail(); renderStageCanvas(); renderStageFoot(); }
  // The preview is drawn at the chosen width, then scaled down to fit the canvas instead of scrolling sideways.
  function fitStage() {
    const view = $('stage-view');
    const frame = view.querySelector('iframe');
    if (!frame) return;
    // On a tablet or phone the width choice is hidden: the preview uses the stage as it is.
    const width = matchMedia('(max-width: 900px)').matches ? 'fit' : stageState.width;
    const room = Math.max(280, view.clientWidth);
    const deviceWidth = Number(width === 'fit' ? room : width);
    frame.style.width = `${deviceWidth}px`;
    const doc = frame.contentDocument;
    const fill = stageState.height === 'fit';
    if (doc?.head) {
      if (!doc.getElementById('dcr-fill')) doc.head.append(Object.assign(doc.createElement('style'), {id: 'dcr-fill', textContent: FILL_CSS}));
      doc.documentElement.classList.toggle('dcr-fill', fill);
    }
    // Content wraps both ways. Laid out at the device width, the preview's own width is where its narrower
    // pieces end (a full-width block is only the page); when everything spans the page, the device width stays.
    let wanted = deviceWidth;
    const root = doc?.querySelector('.review-preview-root');
    if (!fill && root) {
      const full = root.getBoundingClientRect().width - 1;
      const ends = [...root.querySelectorAll('*')].map(node => node.getBoundingClientRect()).filter(box => box.width > 0 && box.width < full).map(box => box.right);
      if (ends.length) {
        wanted = Math.min(deviceWidth, Math.max(120, Math.ceil(Math.max(...ends) + parseFloat(getComputedStyle(doc.body).paddingRight))));
        frame.style.width = `${wanted}px`;
      }
    }
    const scale = Math.min(1, room / wanted);
    // Fitting, the frame is one screen tall first, so the preview's 100% means that height.
    // At full width it fills the stage's own height: the canvas minus its padding, caption and example chips (the view
    // itself grows with what it shows, so it cannot be the measure).
    const canvas = view.parentElement;
    const padding = parseFloat(getComputedStyle(canvas).paddingTop) + parseFloat(getComputedStyle(canvas).paddingBottom);
    const stageHeight = canvas.clientHeight - padding - $('stage-caption').offsetHeight - $('stage-examples').offsetHeight - 16;
    const screen = SCREEN_HEIGHTS[width] || Math.max(240, Math.floor(stageHeight));
    // A document is never shorter than its frame, so measure the content in a frame that does not hold it open.
    frame.style.height = fill ? `${screen}px` : '1px';
    const content = doc ? Math.ceil(Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight || 0)) : 600;
    const height = fill ? Math.max(screen, content) : Math.max(40, content);
    frame.style.height = `${height}px`;
    frame.style.transform = `scale(${scale})`;
    const device = frame.parentElement;
    device.style.width = `${wanted * scale}px`;
    device.style.height = `${height * scale}px`;
  }
  function openStage(path = null) {
    const templates = stageTemplates();
    const ready = templates.find(file => stageStatus(file.path) === 'ready');
    path = path && stagePath(path);
    stageState.path = path && filesByPath.has(path) ? path : stageState.path && filesByPath.has(stageState.path) ? stageState.path : (ready || templates[0])?.path ?? null;
    stageState.example = 0;
    // Looking at a preview clears its New mark.
    if (stageState.path && previewsByPath.get(stageState.path)?.some(preview => preview.status === 'rendered')) {
      visualState.requested = visualState.requested.filter(entry => entry.path !== stageState.path);
      persistVisuals(); refreshVisualControls();
    }
    renderStage();
    if (!stageEl.open) stageEl.showModal();
    requestAnimationFrame(fitStage);
  }
  stageEl.addEventListener('click', event => {
    if (event.target === stageEl || event.target.closest('[data-stage-close]')) { stageEl.close(); return; }
    const item = event.target.closest('[data-stage-path]');
    if (item) { stageState.path = item.dataset.stagePath; stageState.example = 0; renderStage(); requestAnimationFrame(fitStage); return; }
    const width = event.target.closest('[data-stage-width]');
    if (width) { stageState.width = width.dataset.stageWidth; stageEl.querySelectorAll('[data-stage-width]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.stageWidth) === String(stageState.width))); fitStage(); return; }
    const height = event.target.closest('[data-stage-height]');
    if (height) { stageState.height = height.dataset.stageHeight; stageEl.querySelectorAll('[data-stage-height]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.stageHeight === stageState.height))); fitStage(); return; }
    const example = event.target.closest('[data-stage-example]');
    if (example) { stageState.example = Number(example.dataset.stageExample); renderStageCanvas(); return; }
    if (event.target.closest('[data-stage-rebuild]')) { document.dispatchEvent(new CustomEvent('review-preview-request', {detail: {path: stageState.path}})); return; }
    if (event.target.closest('[data-stage-code]')) { const path = stageState.path; stageEl.close(); const file = filesByPath.get(path); const layer = layers.find(candidate => candidate.items.some(entry => entry.file === file?.id)); if (layer) navigateFile(layer, file.id); }
  });
  window.addEventListener('resize', () => { if (stageEl.open) fitStage(); });
  const stageIcons = () => {
    const put = (selector, html) => { const node = stageEl.querySelector(selector); if (node) node.innerHTML = html; };
    put('[data-stage-width="390"]', icon('smartphone'));
    put('[data-stage-width="768"]', icon('tablet'));
    put('[data-stage-width="1280"]', icon('monitor'));
    put('[data-stage-close]', icon('x'));
  };
  stageIcons();
  function setLivePreviews({enabled, ready = [], pending = {}}) {
    live.enabled = !!enabled;
    live.ready = new Map(ready.map(item => [item.path, {id: `live:${item.path}`, files: [item.path], status: 'rendered', title: item.title || 'Built by your agent', source: 'agent', html: item.html, mocks: item.mocks || null}]));
    live.pending = new Map(Object.entries(pending));
    rebuildPreviews();
    const scroll = $('content').scrollTop;
    render(); $('content').scrollTop = scroll;
    if (stageEl.open) { renderStage(); requestAnimationFrame(fitStage); }
  }
  // Open the stage on a template's preview.
  function showPreview(path) { openStage(path); }
  // ready and short: how many previews are built, and their state in a few words, for Try the change.
  window.ReviewPreviews = {set: setLivePreviews, show: showPreview, ready: () => lifecycle().ready.length + live.ready.size, short: () => previewShort(lifecycle())};
  // A served review in progress receives the agent's comments as it writes them (live/live.js).
  function addLiveComments(list) {
    const known = new Set(generatedComments.map(comment => comment.id));
    const added = list.filter(comment => !known.has(comment.id) && (comment.general || ReviewTools.anchor(snapshot, comment))).map(comment => ({...comment}));
    if (!added.length) return [];
    generatedComments.push(...added);
    refreshComments();
    const scroll = $('content').scrollTop;
    render(); $('content').scrollTop = scroll;
    return added;
  }
  // resolve: closes a comment from wherever the reader is, its card on screen or not.
  window.ReviewLive = {addComments: addLiveComments, inProgress,
    resolve: id => { if (comments.find(comment => comment.id === id)?.resolved === false) toggleResolved(id, true); },
    reopen: id => { if (comments.find(comment => comment.id === id)?.resolved) toggleResolved(id, true); },
    githubResolved: map => {
      if (JSON.stringify(map) === JSON.stringify(githubResolved)) return;
      githubResolved = map;
      refreshComments();
      const scroll = $('content').scrollTop;
      render(); $('content').scrollTop = scroll;
    }};
  // Until the review is finished, QA and template previews wait: they build on its comments and
  // would compete with it for the agent. The controls stay visible, greyed, and say why.
  const LOCKED = '[data-open-previews], [data-copy-qa], [data-request-preview], [data-preview-toggle], [data-try="qa"], [data-start-qa], [data-empty-qa], [data-view="previews"], #qa-connect';
  if (inProgress) {
    document.body.classList.add('review-in-progress');
    const lock = () => document.querySelectorAll(LOCKED).forEach(node => {
      if (node.getAttribute('aria-disabled') === 'true') return;
      node.setAttribute('aria-disabled', 'true');
      node.title = 'Available once your agent finishes the review';
    });
    new MutationObserver(lock).observe(document.body, {childList: true, subtree: true});
    lock();
    document.addEventListener('click', event => {
      if (!event.target.closest?.(LOCKED)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      toast('Template previews and QA open once your agent finishes the review.');
    }, true);
  }
  function openPreviewHub() {
    $('preview-hub').innerHTML = renderPreviewHub();
    $('previews-dialog').showModal();
    // Land on the most useful action rather than the close button.
    $('preview-hub').querySelector('[data-open-preview], [data-copy-previews]:not(:disabled)')?.focus();
  }
  // Optional evidence requests stay one quiet strip; the review itself leads the page.
  function renderVisualOptions() {
    // One quiet line. Copying a prompt only prepares text; nothing runs until it is pasted.
    const qa = `<button type="button" class="btn btn-sm btn-ghost visual-qa-option" data-copy-qa title="Copies a prompt that asks your agent to record the changed flows. Nothing runs until you paste it.">${icon('video')}<span>Copy video QA prompt</span></button>`;
    const previews = previewsPossible ? `<button type="button" class="btn btn-sm btn-ghost" data-open-previews>${icon('scan-text')}<span>Template previews</span><small data-preview-short>${escape(previewShort(lifecycle()))}</small></button>` : '';
    return `<section class="evidence-strip" aria-label="Visual evidence"><span>Visual evidence</span>${qa}${previews}</section>`;
  }
  const previewSources = {lookbook: 'Lookbook example', example: 'Example data for this review', agent: 'Built by your agent, approximate'};
  const wideScreen = () => matchMedia('(min-width: 1200px)').matches;
  // The side pane takes width from the code, so it opens only when asked for (and never in
  // Focus). The choice is remembered.
  const previewPaneOpen = () => wideScreen() && state.previewPane === 'open' && !document.body.classList.contains('zen');

  // What the button says. Served, it asks your agent and tells you how that is going; offline, it only
  // selects the template for a request you copy yourself.
  const previewLabel = status => live.enabled
    ? {requested: 'Preview requested', working: 'Building preview…', failed: 'Preview failed. Try again'}[status] || 'Preview this template'
    : {selected: 'Selected for preview', requested: 'Preview requested'}[status] || 'Select for preview';
  const previewHint = (status, path) => live.enabled
    ? ({requested: 'Sent to your agent. You can keep reviewing.', working: 'Your agent is building this preview. You can keep reviewing.', failed: pendingPreview(path)?.error || 'Your agent could not build it.'}[status] || 'Ask your agent to build a preview of this template, including the pieces it renders')
    : 'Select this template for your next preview request';
  function previewToggle(file) {
    const list = previewsByPath.get(file.path);
    if (!list?.length) {
      if (!previewEligible(file) || notVisualByPath.has(file.path)) return '';
      const status = previewState(file.path);
      const busy = status === 'requested' || status === 'working';
      return `<button type="button" class="preview-toggle is-request${busy && live.enabled ? ' is-working' : ''}" data-request-preview="${escape(file.path)}" data-status="${status}" aria-pressed="${status === 'selected'}" ${busy && live.enabled ? 'aria-busy="true"' : ''} title="${escape(previewHint(status, file.path))}">${icon(status === 'requested' ? 'clock' : 'scan-text')}<span>${previewLabel(status)}</span></button>`;
    }
    return `<button type="button" class="preview-toggle" data-preview-toggle data-preview-path="${escape(file.path)}" title="See how this template renders">${icon('scan-text')}<span>Preview</span><span class="preview-count">${list.length}</span>${previewState(file.path) === 'fresh' ? '<b class="hub-new">New</b>' : ''}</button>`;
  }

  function previewEligible(file) {
    return ReviewTools.previewEligible(file);
  }

  function notVisualNote(file) {
    const reasons = (notVisualByPath.get(file.path) || []).map(preview => preview.note).filter(Boolean);
    return reasons.length && !previewsByPath.has(file.path) ? `<span class="preview-none">No preview · ${escape(reasons.join(' '))}</span>` : '';
  }

  // Icons and photos swapped in while building previews are never the app's assets.
  function standInNote(mocks) {
    if (!mocks) return '';
    const parts = [];
    if (mocks.icons || mocks.placeholders) parts.push(`icons are ${mocks.placeholders ? 'Lucide stand-ins or placeholders' : 'Lucide stand-ins'} for the app's icon font`);
    if (mocks.images) parts.push(`images are stand-in photos picked for this preview${mocks.credits?.length ? ` (${mocks.credits.join('; ')})` : ''}`);
    if (mocks.image_placeholders) parts.push('some images are placeholders');
    return parts.length ? `<small class="preview-stand-ins">Not final: ${escape(parts.join('; '))}.</small>` : '';
  }

  // While your agent builds a preview: what is happening, and a skeleton where it will appear.
  function livePreviewPlaceholder(file, placement) {
    const request = live.enabled && live.pending.get(file.path);
    if (!request) return '';
    const name = file.path.slice(file.path.lastIndexOf('/') + 1);
    const attributes = `class="preview-panel ${placement} is-generating" ${placement === 'side' ? 'id="preview-pane"' : ''} data-preview-panel data-open-state="true" open`;
    if (request.status === 'failed') {
      return `<details ${attributes}><summary>${icon('scan-text')}<span class="preview-heading">Preview</span><span class="badge warning">Not built</span></summary><div class="preview-body"><div class="preview-skeleton" role="status"><p><strong>Your agent could not build a preview of ${escape(name)}</strong><br><small>${escape(request.error || 'It did not say why.')}</small></p><button type="button" class="btn btn-sm btn-primary" data-request-preview="${escape(file.path)}">Try again</button></div></div></details>`;
    }
    const waiting = request.status === 'requested';
    return `<details ${attributes}><summary>${icon('scan-text')}<span class="preview-heading">Preview</span><span class="badge neutral">${waiting ? 'Requested' : 'Building'}</span></summary><div class="preview-body"><div class="preview-skeleton" role="status" aria-live="polite"><p><strong>${waiting ? 'Waiting for your agent to start' : 'Your agent is building a preview of'} ${escape(name)}</strong><br><small>It reads the template and the pieces it renders, then draws an approximation. You can keep reviewing; it appears here when it is ready.</small></p><div class="skeleton-frame" aria-hidden="true"><span class="skeleton-line w40"></span><span class="skeleton-block"></span><span class="skeleton-line w80"></span><span class="skeleton-line w60"></span><span class="skeleton-block short"></span></div></div></div></details>`;
  }

  function previewPanel(file, placement) {
    const list = previewsByPath.get(file.path);
    if (!list?.length) return livePreviewPlaceholder(file, placement);
    const rendered = list.filter(preview => preview.status === 'rendered').length;
    const open = placement === 'side' && previewPaneOpen();
    const examples = list.map(preview => `<figure class="preview-example"><figcaption><strong>${escape(preview.title || 'Preview')}</strong><span class="badge ${preview.source === 'lookbook' ? 'success' : 'neutral'}">${previewSources[preview.source] || previewSources.example}</span>${preview.mocks ? '<span class="badge warning">Stand-in assets</span>' : ''}${preview.note && preview.status === 'rendered' ? `<small>${escape(preview.note)}</small>` : ''}${standInNote(preview.mocks)}</figcaption>${preview.status === 'rendered' ? `<div class="preview-frame"><iframe sandbox="allow-same-origin" loading="lazy" title="${escape(`Preview: ${preview.title || file.path}`)}" data-preview-id="${escape(preview.id)}"${preview.width ? ` style="min-width:${Number(preview.width) + 32}px"` : ''}></iframe></div>` : `<p class="preview-unavailable">Preview unavailable. ${escape(preview.note || '')}</p>`}</figure>`).join('');
    const byAgent = list.every(preview => preview.source === 'agent');
    return `<details class="preview-panel ${placement}${byAgent ? ' is-agent' : ''}" ${placement === 'side' ? 'id="preview-pane"' : ''} data-preview-panel data-open-state="${open}" ${open ? 'open' : ''}><summary>${icon('scan-text')}<span class="preview-heading">Preview</span><span class="badge neutral">${rendered === list.length ? `${list.length} example${list.length === 1 ? '' : 's'}` : `${rendered} of ${list.length} rendered`}</span></summary><div class="preview-body"><p class="preview-caveat">${byAgent ? 'Drawn by your agent from this template and the pieces it renders, with made-up example data. An approximation: it can differ from the app. ' : 'Rendered by the app from the reviewed code with example data. '}Static: scripts are off, and icons or images marked as stand-ins are mocked for this preview.</p>${examples}</div></details>`;
  }

  function fitPreview(frame) {
    const root = frame.contentDocument?.documentElement;
    if (root) frame.style.height = `${Math.ceil(root.scrollHeight)}px`;
  }

  let previewResize;
  window.addEventListener('resize', () => {
    clearTimeout(previewResize);
    previewResize = setTimeout(() => document.querySelectorAll('iframe[data-preview-id]').forEach(fitPreview), 150);
  });

  // What a reader actually sees in a preview: visible text, icons and images in order,
  // plus the rendered height. Hidden markup (a closed flyout) and widths do not count.
  function visualFingerprint(frame) {
    const doc = frame.contentDocument;
    const root = doc?.querySelector('.review-preview-root');
    if (!root) return null;
    const parts = [];
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
      if (!element.getClientRects().length || doc.defaultView.getComputedStyle(element).visibility === 'hidden') continue;
      if (node.nodeType === Node.TEXT_NODE) { const text = node.textContent.trim(); if (text) parts.push(`t:${text}`); }
      else if (node.matches('svg, img')) parts.push(node.tagName.toLowerCase());
    }
    parts.push(`h:${Math.round(root.getBoundingClientRect().height / 4)}`);
    return parts.join('|');
  }

  // Examples of one template that look the same (desktop and mobile variants, say) are
  // folded under the first one instead of repeating an identical frame.
  function foldVisualTwins(panel) {
    const figures = [...panel.querySelectorAll('.preview-example')].filter(figure => figure.querySelector('iframe[data-preview-id]'));
    const prints = figures.map(figure => figure.querySelector('iframe').dataset.fingerprint);
    if (prints.some(print => !print)) return;
    figures.forEach((figure, index) => {
      const first = prints.indexOf(prints[index]);
      if (first === index || figure.classList.contains('is-visual-twin')) return;
      figure.classList.add('is-visual-twin');
      figure.hidden = true;
      const title = figure.querySelector('figcaption strong')?.textContent || 'Another example';
      const note = document.createElement('small');
      note.className = 'preview-twin-note';
      note.innerHTML = `${escape(`“${title}” looks the same, so it is folded here.`)} <button type="button" class="btn btn-xs btn-ghost">Show it</button>`;
      note.querySelector('button').addEventListener('click', () => { figure.hidden = false; note.remove(); fitPreview(figure.querySelector('iframe')); });
      figures[first].querySelector('figcaption').append(note);
    });
  }

  function hydratePreviews(root) {
    root.querySelectorAll('iframe[data-preview-id]').forEach(frame => {
      const preview = previewById.get(frame.dataset.previewId);
      if (!preview || frame.hasAttribute('srcdoc')) return;
      frame.addEventListener('load', () => measurePreview(frame));
      frame.srcdoc = preview.html;
    });
  }

  // Frames inside a closed pane have no layout; measure them once they are shown.
  function measurePreview(frame) {
    if (!frame.getClientRects().length) return;
    fitPreview(frame);
    frame.dataset.fingerprint = visualFingerprint(frame) || '';
    const panel = frame.closest('.preview-panel');
    if (panel) foldVisualTwins(panel);
  }

  function renderFile(item) {
    const file = files.get(item.file);
    const scoped = scopedStep && scopedHunks(scopedStep.layer, item, file, scopedStep.diff);
    const hunks = scoped ? scoped.hunks : file.hunks.filter(hunk => Object.hasOwn(item.summaries || {}, hunk.id));
    const changes = hunks.flatMap(hunk => hunk.rows.unified);
    const added = changes.filter(line => line.kind === 'add').length;
    const removed = changes.filter(line => line.kind === 'del').length;
    const table = renderDiffTable(file, hunks, scoped ? scoped.summaries : item.summaries, layout, null, null, scoped?.all);
    // The range heading already says it when a file has one summary for its only change.
    const repeated = hunks.length && hunks.every(hunk => (item.summaries || {})[hunk.id] === item.summary);
    const summary = [!repeated && item.summary, file.note].filter(Boolean).map(escape).join(' · ');
    // A rendered preview is its own disclosure; only the request control sits in the card.
    const request = previewToggle(file);
    const stops = guideStops ? hunks.map(hunk => guideStops.get(stopKey(file.path, hunk.id))).filter(Boolean) : [];
    return `<details class="file-card ${fileViewed(file) ? 'is-viewed' : ''}" data-file="${file.id}" ${fileOpen(file) ? 'open' : ''}><summary><span class="file-icon" aria-hidden="true">&lt;/&gt;</span><span class="filename">${pathFit(file.path)}</span>${stops.length ? `<span class="file-stops">${stopsText(stops)}</span>` : ''}<span class="badge success">+${added}</span><span class="badge blocking">−${removed}</span><label class="file-viewed"><input type="checkbox" class="checkbox checkbox-sm checkbox-primary" data-file-viewed="${file.id}" aria-label="${escape(`Mark ${file.path} as reviewed`)}" ${fileViewed(file) ? 'checked' : ''}> Reviewed</label></summary>${summary || request || notVisualNote(file) ? `<div class="file-summary">${summary ? `<span>${summary}</span>` : ''}${request}${notVisualNote(file)}</div>` : ''}${hunks.length ? table : `<div class="file-summary"><pre>${escape(file.patch || 'No text diff available.')}</pre></div>`}</details>`;
  }

  // Where a comment can go. Ask agent stays in this review; GitHub leaves it, so it says so (↗) and
  // copies the comment on the way, ready to paste on the lines it opens. Without a GitHub PR the slot
  // copies the comment for pasting anywhere. Everything else waits behind the ⋯ menu.
  function githubAction(comment, data, size = 'sm') {
    const link = ReviewTools.githubLink(snapshot, review, comment);
    if (!link) return UI.Button({html: `${icon('copy')} Copy for comment`, size, attrs: data.copy});
    return UI.Button({tag: 'a', html: `Comment on GitHub ${icon('arrow-up-right')}`, size, variant: null, className: 'gh-act', attrs: {href: link, target: '_blank', rel: 'noopener noreferrer', ...data.github, title: `Copies the comment and opens ${comment.general ? 'the pull request' : 'these lines'} on GitHub, ready to paste`}});
  }
  // --- GitHub -------------------------------------------------------------------------------------
  // A served review posts to the pull request itself: the live layer connects a provider that runs
  // `gh` on this computer. Otherwise the comment is copied and its lines open on GitHub. Wherever a
  // comment appears it shows the same GitHub state, as GitHub does: not posted, Pending in your
  // review, posting, posted (with its link), or not posted with the reason and Try again.
  const github = {provider: null};
  const ghStatus = () => github.provider?.status() || {phase: 'none'};
  const ghState = id => github.provider?.stateOf(id) || {state: 'note'};
  const ghPending = () => github.provider?.pendingCount() || 0;
  // A question for your agent is no comment for the PR until it has been talked over: then its conversation is what goes.
  const ghPostable = comment => (comment.audience !== 'agent' || !!github.provider?.talked?.(comment.id)) && !!ReviewTools.githubLink(snapshot, review, comment);
  const ghLive = () => ['ready', 'checking', 'offline'].includes(ghStatus().phase);
  const ghWhere = posted => ({file: 'Posted as a comment on the file: these lines are not part of the pull request\'s diff.', review: 'Posted in your review\'s summary.', conversation: 'Posted in the pull request\'s conversation.'})[posted.where] || 'Posted on these lines.';
  function ghBadge(comment) {
    const promotion = github.provider?.promotion?.(comment.id);
    if (promotion) return `<button type="button" class="gh-tag gh-tag-link" data-dcr-show="${escape(promotion.show)}">${ghMark}${escape(promotion.label)}</button>`;
    if (!ghPostable(comment)) return '';
    const state = ghState(comment.id);
    if (state.state === 'pending') return `<span class="gh-tag gh-tag-pending" title="In your GitHub review, not posted yet. It posts with the others when you finish your review.">Pending review</span>`;
    if (state.state === 'failed') return `<span class="gh-tag gh-tag-failed" title="${escape(state.error)}">${icon('circle-alert')}Not posted</span>`;
    // One that came from GitHub is on GitHub already: a reply posted to it says nothing new there.
    if (state.state === 'posted' && comment.author) return '';
    if (state.state === 'posted') return `<a class="gh-tag gh-tag-posted" href="${escape(state.url)}" target="_blank" rel="noopener noreferrer" title="${escape(ghWhere(state))} Open it on GitHub.">${icon('check')}On GitHub</a>`;
    return '';
  }
  // GitHub's mark (Octicons mark-github): everything behind it leaves this review for the pull request.
  const ghMark = '<svg class="gh-mark" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>';
  function githubControls(comment, size = 'sm') {
    const id = escape(comment.id);
    // Without a pull request to open there is nothing to do here but copy, and that is in the ⋯ menu.
    if (!ghPostable(comment) || !ghLive()) return ghPostable(comment) ? githubAction(comment, {copy: {'data-copy-comment': comment.id}, github: {'data-github': comment.id}}, size) : '';
    const status = ghStatus();
    const state = ghState(comment.id);
    if (state.state === 'posted') return UI.Button({tag: 'a', html: `${icon('check')}Posted · View on GitHub ${icon('arrow-up-right')}`, size, variant: null, className: 'gh-posted', attrs: {href: state.url, target: '_blank', rel: 'noopener noreferrer', title: ghWhere(state)}});
    if (state.state === 'posting') return UI.Button({html: '<span class="gh-spinner" aria-hidden="true"></span>Posting to GitHub…', size, variant: null, className: 'gh-act gh-busy', attrs: {disabled: true}});
    // Until GitHub answers, say so where the buttons will be, rather than showing dead buttons.
    if (status.phase === 'checking') return `<span class="gh-wait" role="status"><span class="gh-spinner" aria-hidden="true"></span>Connecting to GitHub…</span>`;
    const off = status.phase === 'ready' ? '' : `disabled title="${escape(status.text || '')}"`;
    const offAttrs = status.phase === 'ready' ? {} : {disabled: true, title: status.text || ''};
    if (state.state === 'pending') return UI.Button({label: 'Remove from review', size, variant: 'ghost', attrs: {'data-gh-unpend': comment.id, ...offAttrs}});
    const error = state.state === 'failed' ? `<span class="gh-error" role="alert">${icon('circle-alert')}<span>${escape(state.error)}</span></span>` : '';
    const label = state.state === 'failed' ? 'Try again' : 'GitHub';
    // One way out to GitHub per comment. What the agent wrote goes in the reader's words, so its
    // button opens the box that shows them, and the box's two buttons choose. What the reader wrote
    // goes as written, so a menu with the same two choices is enough.
    if (!comment.personal || comment.audience === 'agent') return `${error}${UI.Button({html: `${ghMark}${label}`, size, variant: null, className: 'gh-act', attrs: {'data-gh-open': comment.id, ...offAttrs, title: `${comment.personal ? 'The conversation, summed up in your words' : 'Read it in your words'}, then add it to your GitHub review or post it now`}})}`;
    return `${error}<details class="more-menu gh-menu">${UI.Button({tag: 'summary', html: `${ghMark}${label}${icon('chevron-down')}`, size, variant: null, className: 'gh-act', attrs: {title: 'Add it to your GitHub review, or post it on the pull request now'}})}<div class="more-list">${menuItem(`data-gh-pend="${id}" ${off}`, 'Add to my GitHub review', 'plus')}${menuItem(`data-gh-post="${id}" ${off}`, 'Comment now', 'send')}</div></details>`;
  }
  const ghSlot = (comment, size = 'sm') => `<span class="gh-slot" data-gh-slot="${escape(comment.id)}" data-size="${size}">${githubControls(comment, size)}</span>`;
  const ghBadgeSlot = comment => `<span class="gh-slot" data-gh-badge="${escape(comment.id)}">${ghBadge(comment)}</span>`;
  // State changes redraw only the GitHub parts of what is on screen; nothing else moves.
  function refreshGitHub() {
    document.querySelectorAll('[data-gh-slot]').forEach(slot => {
      const comment = comments.find(entry => entry.id === slot.dataset.ghSlot);
      if (!comment) return;
      const html = githubControls(comment, slot.dataset.size);
      if (slot.dataset.html !== html) { slot.innerHTML = html; slot.dataset.html = html; }
    });
    document.querySelectorAll('[data-gh-badge]').forEach(slot => {
      const comment = comments.find(entry => entry.id === slot.dataset.ghBadge);
      const html = comment ? ghBadge(comment) : '';
      if (slot.dataset.html !== html) { slot.innerHTML = html; slot.dataset.html = html; }
    });
    // A posted comment lives on GitHub too: it is edited there, and deleting it here takes it back there.
    document.querySelectorAll('[data-edit], [data-delete]').forEach(item => { item.hidden = ghState(item.dataset.edit || item.dataset.delete).state === 'posted'; });
    document.querySelectorAll('[data-gh-delete], [data-gh-remove]').forEach(item => { item.hidden = ghState(item.dataset.ghDelete || item.dataset.ghRemove).state !== 'posted'; });
    if (composer.node) syncComposerMode();
    queueBar();
  }
  window.ReviewGitHub = {connect(provider) { github.provider = provider; refreshGitHub(); }, refresh: refreshGitHub, mark: ghMark};
  const menuItem = (attrs, label, symbol = '') => `<button type="button" class="more-item" ${attrs}>${symbol ? icon(symbol) : ''}${label}</button>`;
  const moreMenu = (items, size = 'sm') => `<details class="more-menu">${UI.Button({tag: 'summary', html: icon('ellipsis'), size, variant: 'ghost', className: 'more-toggle', attrs: {'aria-label': 'More actions', title: 'More actions'}})}<div class="more-list">${items.join('')}</div></details>`;
  // A comment's actions: GitHub (when it is a comment for the PR) and the menu.
  function commentActions(comment, size = 'sm') {
    const id = escape(comment.id);
    const found = ReviewTools.anchor(snapshot, comment);
    const forAgent = comment.audience === 'agent';
    const posted = ghState(comment.id).state === 'posted';
    const items = [
      forAgent ? '' : menuItem(`data-copy-comment="${id}"`, 'Copy for comment', 'copy'),
      menuItem(`data-copy="${id}"`, 'Copy for LLMs', 'copy'),
      found && !found.fullFile ? menuItem(`data-comment="${id}"`, 'Open in diff', 'arrow-right') : '',
      // The reader's own comment is deleted in both places once it is on GitHub; the agent's stays
      // in the review and is only taken back from GitHub.
      comment.personal ? menuItem(`data-edit="${id}"${posted ? ' hidden' : ''}`, 'Edit', 'pencil') + menuItem(`data-delete="${id}"${posted ? ' hidden' : ''}`, 'Delete', 'trash-2') + menuItem(`data-gh-delete="${id}"${posted ? '' : ' hidden'}`, 'Delete here and on GitHub', 'trash-2')
        : forAgent ? '' : menuItem(`data-gh-remove="${id}"${posted ? '' : ' hidden'}`, 'Remove from GitHub', 'trash-2')
    ];
    return `${ghSlot(comment, size)}${moreMenu(items, size)}`;
  }
  // Who wrote a comment: its agent's mark and name. The served page credits replies the same way.
  function agentBadge(slug, comment = {}) {
    if (!slug) return '';
    const name = UI.agentInfo(slug).name;
    const model = ReviewTools.modelText(comment.model, comment.effort);
    return `<span class="thread-by" title="Written by ${escape(model ? `${name}, ${model}` : name)}">by${UI.Avatar({agent: slug, size: 'xs', title: ''})}${escape(name)}${model ? `<span class="thread-model">${escape(model)}</span>` : ''}</span>`;
  }
  // The reader's own comment, said as the agent's is: by (face) and their name.
  const youBadge = () => `<span class="thread-by" title="Your comment">by${youAvatar('xs')}<span class="you-name">${youName()}</span></span>`;
  // A teammate's comment, taken in from the pull request on GitHub: their avatar and login.
  function personBadge(person) {
    const login = person.login || 'someone';
    return `<span class="thread-by" title="Written on GitHub by @${escape(login)}">by${UI.Avatar({person, size: 'xs', title: ''})}@${escape(login)}</span>`;
  }
  // own: in a message already signed You, so it does not say Your comment.
  function threadBadges(comment, own = false) {
    if (comment.audience === 'agent') return `${UI.Tag(null, {agent: true})}${comment.resolved ? `<span class="thread-resolved">${icon('check')} Resolved locally</span>` : ''}${ghBadgeSlot(comment)}`;
    return `${UI.Tag(comment.label)}<span class="thread-priority ${comment.decoration === 'blocking' ? 'is-blocking' : 'is-optional'}">${comment.decoration === 'blocking' ? `${icon('circle-alert')} Blocking` : 'Non-blocking'}</span>${comment.severity ? `<span class="thread-severity">${escape(comment.severity)}</span>` : ''}${comment.resolved ? `<span class="thread-resolved">${icon('check')} Resolved locally</span>` : ''}${comment.personal ? own ? youBadge() : '<span class="thread-author">Your comment</span>' : comment.author ? personBadge(comment.author) : agentBadge(comment.agent, comment)}${ghBadgeSlot(comment)}`;
  }
  // closed: the card starts folded to its subject (a comment from an earlier revision).
  // A comment's place in a few characters (ws.rb:55), and its state in a word, for a closed comment shown as one line.
  // A file and line in a few characters; a long name is cut in its middle, so its end and the line stay.
  const place = (path, line) => {
    if (!path) return '';
    const label = `${path.split('/').pop()}${line ? `:${line}` : ''}`;
    return label.length > 28 ? `<span class="name-head">${escape(label.slice(0, -16))}</span><span class="name-tail">${escape(label.slice(-16))}</span>` : escape(label);
  };
  const stateWord = (comment, closed) => comment.personal && !comment.resolved ? 'yours' : closed && comment.outdated?.revision ? `revision ${comment.outdated.revision}` : comment.resolved ? 'resolved' : '';
  // Who wrote it, what kind it is and how much it matters, where it is: one line under the title.
  // go: {path, range} when the page can show its lines; it then ends the line with the file's name,
  // the way to its code once the comment is open and the row's arrow is hidden.
  const threadMeta = (comment, path, range, go = null) => {
    const kind = comment.personal ? (comment.audience === 'agent' ? 'Your question' : 'Your comment') : (comment.label ? comment.label.charAt(0).toUpperCase() + comment.label.slice(1) : 'Comment');
    const slug = comment.personal ? '' : comment.agent || '';
    const by = slug ? escape(UI.agentInfo(slug).name) : '';
    // Who wrote it is the face beside the title, and where it is is at the right of it: only what kind of comment it is is said.
    const file = go ? `<button type="button" class="thread-file" data-comment="${escape(comment.id)}" title="${escape(`${go.path} · ${go.range}`)}" aria-label="${escape(`Show in the code: ${go.path}, ${go.range}`)}">${escape(go.path.split('/').pop())}${icon('arrow-up-right')}</button>` : '';
    return `<p class="thread-meta" title="${escape([by, path && range ? `${path}, ${range}` : ''].filter(Boolean).join(' · '))}">${[kind, comment.decoration && !comment.personal ? escape(comment.decoration) : '', escape(ReviewTools.resolvedOnGitHub(comment.githubResolved)), file].filter(Boolean).join('<i aria-hidden="true">·</i>')}${ghBadgeSlot(comment)}</p>`;
  };
  // The agent this review is with: the one listening, else the one that wrote its comments.
  function mainAgent() {
    const live = document.querySelector('#dcr-presence [data-agent]')?.dataset.agent;
    if (live) return live;
    const count = {};
    (review.comments || []).forEach(comment => { if (comment.agent) count[comment.agent] = (count[comment.agent] || 0) + 1; });
    return Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0] || 'claude';
  }
  // Who wrote a comment, as a small face (Avatar): the reader, a teammate on GitHub, or an agent.
  const authorFace = comment => comment.personal ? youAvatar() : comment.author ? UI.Avatar({person: comment.author}) : UI.Avatar({agent: comment.agent || 'claude', model: comment.model, effort: comment.effort});
  function commentCard(comment, closed = false) {
    const found = ReviewTools.anchor(snapshot, comment);
    if (!found && !comment.general) return '';
    const id = escape(comment.id);
    const range = found ? `${comment.side === 'new' ? 'After' : 'Before'} L${comment.start}${comment.end !== comment.start ? `–${comment.end}` : ''}` : '';
    // Its lines changed in an update: it says where it was, and shows the code it was written on.
    const was = ReviewTools.outdatedWhere(comment);
    const wasCode = was?.code ? `<details class="thread-was"><summary>The ${plural(was.code.split('\n').length, 'line')} this was written on, in revision ${escape(was.revision)}</summary><pre><code>${escape(was.code)}</code></pre></details>` : '';
    // It takes up an outdated comment on the new lines: the earlier one, and its code, are a click away.
    const earlier = comment.follows && comments.find(other => other.id === comment.follows);
    const earlierWas = earlier && ReviewTools.outdatedWhere(earlier);
    // Your own comment is titled by a summary, so its body is the whole of what you wrote. So is one
    // from GitHub, titled by a summary or by its first line cut short: opened, it reads whole (a first
    // line the server already cut, ending in …, has its whole text in the discussion).
    const cut = !!comment.author && !String(comment.subject).endsWith('…') && (!!comment.title || shortTitle(comment.subject, 90).length < String(comment.subject).length);
    const told = comment.personal || cut ? [comment.subject, comment.discussion].filter(Boolean).join('\n\n') : comment.discussion;
    const follows = earlier ? `<details class="thread-follows"><summary>Follows up on “${escape(earlier.subject)}”${earlierWas?.revision ? `, from revision ${escape(earlierWas.revision)}` : ''}</summary>${earlier.discussion ? `<div class="comment-discussion">${ReviewTools.markdown(earlier.discussion)}</div>` : ''}${earlierWas?.code ? `<details class="thread-was"><summary>The code it was written on</summary><pre><code>${escape(earlierWas.code)}</code></pre></details>` : ''}</details>` : '';
    const title = prose(comment.personal ? comment.title || shortTitle(comment.subject, 64) : comment.author ? comment.title || shortTitle(comment.subject, 90) : comment.subject);
    const lines = found ? `${found.lines.length} line${found.lines.length === 1 ? '' : 's'}` : '';
    const source = !found ? '' : found.fullFile
      ? UI.Button({html: `View in file · ${lines} ${icon('arrow-right')}`, variant: 'ghost', className: 'thread-source', attrs: {'data-comment': comment.id}})
      : UI.Button({html: `View code · ${lines} ${icon('arrow-right')}`, variant: 'ghost', className: 'thread-source', attrs: {'data-open-code': comment.id, 'aria-haspopup': 'dialog', 'aria-label': `View code for ${found.file.path}, ${range}: ${comment.subject}`}});
    const go = found && comment.hunk ? {path: found.file.path, range} : null;
    return UI.CommentCard({id: comment.id, open: threadsOpen.has(comment.id), resolved: comment.resolved, earlier: closed, own: comment.personal,
      row: {subject: comment.subject, title, face: authorFace(comment), go,
        tags: `${comment.personal && comment.audience === 'agent' ? '' : UI.Tag(comment.label)}${ghBadgeSlot(comment)}`,
        place: place(found ? found.file.path : was?.path, found ? comment.start : comment.outdated?.start), state: stateWord(comment, closed), priority: comment.severity || ''},
      meta: threadMeta(comment, found?.file.path || was?.path, found ? range : was?.lines, go),
      body: `${told ? `<div class="comment-discussion">${ReviewTools.markdown(told)}</div>` : ''}${wasCode}${follows}${commentShots(comment)}${commentEvidence(comment)}`,
      source,
      // Resolved on GitHub, it is reopened there, not here.
      footer: `<div class="comment-actions">${commentActions(comment)}</div>${comment.githubResolved ? '' : UI.Button({html: comment.resolved ? `${icon('rotate-ccw')} Reopen` : `${icon('check')} Resolve`, variant: comment.resolved ? 'ghost' : 'soft', attrs: {'data-resolve': comment.id}})}`});
  }
  // quiet: the app did it, so the reader's focus stays where it is and nothing is announced.
  function toggleResolved(id, quiet = false) {
    const comment = comments.find(comment => comment.id === id);
    if (!comment) return;
    if (!comment.resolved) threadsOpen.delete(id);
    const thread = [...document.querySelectorAll('[data-thread-id]')].find(card => card.dataset.threadId === id);
    const top = thread?.getBoundingClientRect().top;
    state.resolvedComments = state.resolvedComments.filter(value => value !== id);
    if (!comment.resolved) state.resolvedComments.push(id);
    refreshComments();
    const stored = persist();
    render();
    // A card resolved into the closed Resolved fold is not followed there: the reader stays where they were.
    const updated = [...document.querySelectorAll('[data-thread-id]')].find(card => card.dataset.threadId === id && !card.closest('details.overview-fold:not([open])'));
    if (updated && top !== undefined) $('content').scrollTop += updated.getBoundingClientRect().top - top;
    if (quiet && stored) return;
    updated?.querySelector('[data-resolve]')?.focus({preventScroll:true});
    toast(stored ? (comment.resolved ? 'Conversation reopened.' : 'Conversation resolved locally.') : 'Browser storage is unavailable. Export local notes to keep your resolution state.');
  }
  function personalNotes() {
    return layers.filter(layer => typeof state.notes[layer.id] === 'string' && state.notes[layer.id].trim()).map(layer => ({title:layer.title, paths:layer.items.map(item => files.get(item.file).path), text:state.notes[layer.id], id:layer.id}));
  }
  function renderMyReview() {
    const personal = comments.filter(comment => comment.personal && !comment.resolved);
    const notes = personalNotes();
    return `<section class="review-section" id="my-review"><div class="section-heading"><div><h2>Your comments <span class="badge neutral">${personal.length + notes.length}</span></h2></div><div class="comment-actions">${UI.Button({label: 'Add comment', attrs: {'data-add-general': true}})}${UI.Button({label: 'Copy all for LLMs', attrs: {'data-copy-all': true, disabled: !(personal.length + notes.length)}})}</div></div>${personal.length + notes.length ? personal.map(commentCard).join('') + notes.map(note => `<article class="review-comment personal-comment"><span class="badge neutral">Your step note</span><h3>${escape(note.title)}</h3><p class="comment-discussion">${escape(note.text)}</p><button class="btn btn-sm btn-soft" data-copy-note="${note.id}">Copy for LLMs</button><button class="btn btn-sm btn-ghost" data-view="${note.id}">Open step →</button></article>`).join('') : '<p class="review-empty">None yet. Select lines in the code to comment on them, or add a general one here.</p>'}</section>`;
  }
  function findingComment(finding) {
    const file = hunkFiles.get(finding.hunk);
    const hunk = file.hunks.find(hunk => hunk.id === finding.hunk);
    const side = hunk.new_count ? 'new' : 'old';
    const start = hunk[`${side}_start`];
    return {hunk:hunk.id, side, start, end:start + hunk[`${side}_count`] - 1, label:'issue', decoration:'blocking', subject:finding.title,
      discussion:`${finding.body}\n\nThe snippet covers the related diff hunk; the finding may concern only part of it.`};
  }
  function findingCard(finding, index) {
    return `<article class="review-comment"><span class="badge blocking">${escape(finding.severity)}</span><p class="comment-location">${pathFit(hunkFiles.get(finding.hunk).path, '', true)}</p><h3>${escape(finding.title)}</h3><div class="comment-discussion">${ReviewTools.markdown(finding.body)}</div><div class="comment-actions">${githubAction(findingComment(finding), {copy: `data-post-finding="${index}"`, github: `data-github-finding="${index}"`})}<button class="btn btn-sm btn-ghost" data-hunk="${escape(finding.hunk)}">See changed code →</button>${moreMenu([ReviewTools.githubLink(snapshot, review, findingComment(finding)) ? menuItem(`data-post-finding="${index}"`, 'Copy for comment', 'copy') : '', menuItem(`data-copy-finding="${index}"`, 'Copy for LLMs', 'copy')])}</div></article>`;
  }
  function renderQAAsset(asset, poster = null) {
    const media = asset.data_uri.startsWith('data:video/')
      ? `<video controls preload="metadata" playsinline${poster?.data_uri?.startsWith('data:image/') ? ` poster="${escape(poster.data_uri)}"` : ''} aria-label="${escape(asset.caption)}" src="${escape(asset.data_uri)}"></video>`
      : `<img loading="lazy" alt="${escape(asset.caption)}" src="${escape(asset.data_uri)}">`;
    return `<figure class="qa-asset${asset.data_uri.startsWith('data:video/') ? ' qa-video' : ''}">${media}<figcaption>${escape(asset.caption)}</figcaption></figure>`;
  }
  function renderQASequence(flow, index) {
    const first = flow.assets[0];
    return `<figure class="qa-asset qa-sequence" data-qa-sequence="${index}" data-frame="0"><div class="qa-sequence-controls"><button type="button" data-sequence-prev aria-label="Previous evidence frame">← Previous</button><button type="button" data-sequence-play aria-pressed="false">Play again</button><button type="button" data-sequence-next aria-label="Next evidence frame">Next →</button><span data-sequence-count aria-live="polite">1 / ${flow.assets.length}</span></div><img alt="${escape(first.caption)}" src="${escape(first.data_uri)}"><figcaption data-sequence-caption>${escape(first.caption)}</figcaption></figure>`;
  }
  function qaPreview(flow, index) {
    const assets = flow.assets || [];
    const poster = shotOf(flow) || assets.filter(asset => asset.data_uri.startsWith('data:image/')).at(-1) || null;
    const isGif = poster?.data_uri.startsWith('data:image/gif;');
    const motion = flow.motion_preview?.data_uri || assets.find(asset => asset.data_uri.startsWith('data:video/'))?.data_uri || (isGif ? poster.data_uri : null);
    const video = motion?.startsWith('data:video/');
    const posterUri = isGif ? null : poster?.data_uri.startsWith('data:image/') ? poster.data_uri : null;
    const image = posterUri ? `<img loading="lazy" alt="" src="${escape(posterUri)}"${motion && !video ? ` data-poster-source="${escape(posterUri)}" data-motion-source="${escape(motion)}"` : ''}>` : video ? `<video class="qa-preview-frame" muted playsinline preload="metadata" tabindex="-1" aria-hidden="true" src="${escape(motion)}#t=0.5"></video>` : motion ? `<span class="qa-preview-placeholder">GIF preview</span><img alt="" data-poster-source="" data-motion-source="${escape(motion)}">` : '<span class="qa-preview-placeholder">No image</span>';
    const action = video ? 'Watch video' : motion ? 'Watch GIF' : flow.presentation === 'sequence' ? `Watch ${assets.length} steps` : poster?.data_uri.startsWith('data:video/') ? 'Watch video' : assets.length ? `View ${assets.length} image${assets.length === 1 ? '' : 's'}` : 'Read check';
    return `<button type="button" class="qa-preview" data-open-evidence="${index}" aria-haspopup="dialog" aria-label="${escape(`${action}: ${flow.title}`)}"><span class="qa-preview-image">${image}<span class="qa-preview-play" aria-hidden="true">▶</span></span><span class="qa-preview-copy"><strong>Visual evidence</strong><span class="qa-preview-flow">${escape(flow.title)}</span><span class="qa-preview-action">${escape(action)} →</span></span></button>`;
  }
  let playingSequence = null;
  function stopQASequence() {
    if (!playingSequence) return;
    clearInterval(playingSequence.timer);
    const button = playingSequence.container.querySelector('[data-sequence-play]');
    if (button) { button.textContent = 'Play again'; button.setAttribute('aria-pressed', 'false'); }
    playingSequence = null;
  }
  function setQASequenceFrame(container, position) {
    const frames = review.qa.flows[Number(container.dataset.qaSequence)].assets;
    const next = (position + frames.length) % frames.length;
    const frame = frames[next];
    container.dataset.frame = String(next);
    const image = container.querySelector('img');
    image.src = frame.data_uri;
    image.alt = frame.caption;
    container.querySelector('[data-sequence-caption]').textContent = frame.caption;
    container.querySelector('[data-sequence-count]').textContent = `${next + 1} / ${frames.length}`;
  }
  function playQASequence(container) {
    stopQASequence();
    const frames = review.qa.flows[Number(container.dataset.qaSequence)].assets;
    if (Number(container.dataset.frame) === frames.length - 1) setQASequenceFrame(container, 0);
    const button = container.querySelector('[data-sequence-play]');
    button.textContent = 'Pause'; button.setAttribute('aria-pressed', 'true');
    const timer = setInterval(() => {
      if (!container.isConnected || document.hidden) { stopQASequence(); return; }
      const next = Number(container.dataset.frame) + 1;
      setQASequenceFrame(container, next);
      if (next === frames.length - 1) stopQASequence();
    }, 1500);
    playingSequence = {container, timer};
  }
  let viewerAnchor;
  let viewerCode = null;
  let viewerLayout = 'auto';
  let viewerLabel = 'Screenshot viewer';
  const expandedViewer = GLightbox({
    selector:null, elements:[], openEffect:'none', closeEffect:'none', slideEffect:'none',
    autoplayVideos:false, preload:false, keyboardNavigation:false, svg:{close:icon('x')},
    onOpen:() => {
      const viewer = $('glightbox-body');
      viewer.setAttribute('aria-label', viewerLabel);
      viewer.setAttribute('aria-modal', 'true');
      viewer.querySelector('.gclose').focus({preventScroll:true});
    },
    onClose:() => {
      document.querySelectorAll('.qa-evidence-modal video').forEach(video => video.pause());
      stopQASequence();
      const anchor = viewerAnchor?.isConnected ? viewerAnchor : [...document.querySelectorAll('button[aria-haspopup="dialog"]')].find(button => button.getAttribute('aria-label') === viewerAnchor?.getAttribute('aria-label'));
      anchor?.focus({preventScroll:true});
      viewerCode = null;
    }
  });
  function expandImage(button) {
    const image = button.querySelector('img');
    viewerAnchor = button;
    viewerLabel = image.dataset.gifSource ? 'Animation viewer' : 'Screenshot viewer';
    viewerCode = null;
    expandedViewer.setElements([{href:image.src, type:'image', alt:image.alt, title:escape(image.alt),
      description:'Click or pinch the image to zoom; drag to pan.'}]);
    expandedViewer.open();
  }
  function renderExpandedCode() {
    if (!viewerCode || !$('expanded-diff-body')) return;
    const {file, hunk, comment} = viewerCode;
    const autoMode = tabletLayout.matches ? 'unified' : 'split';
    const mode = viewerLayout === 'auto' ? autoMode : viewerLayout;
    const body = $('expanded-diff-body');
    const scroll = body.scrollTop;
    body.innerHTML = renderDiffTable(file, [hunk], {[hunk.id]:comment.subject}, mode, comment);
    body.scrollTop = scroll;
    document.querySelectorAll('[data-viewer-layout]').forEach(button => {
      button.setAttribute('aria-pressed', button.dataset.viewerLayout === viewerLayout);
      if (button.dataset.viewerLayout === 'auto') button.textContent = `Auto (${autoMode})`;
    });
  }
  function expandCode(button) {
    const comment = comments.find(comment => comment.id === button.dataset.openCode);
    const found = comment && ReviewTools.anchor(snapshot, comment);
    if (!found) return;
    viewerAnchor = button;
    viewerLabel = 'Code diff viewer';
    viewerLayout = 'auto';
    viewerCode = {...found, comment};
    const content = document.createElement('section');
    content.className = 'expanded-diff';
    content.innerHTML = `<header class="expanded-diff-header"><p class="eyebrow">Comment context</p><h2>${pathFit(found.file.path, '', true)}</h2><p>${escape(comment.subject)} · ${comment.side === 'new' ? 'After' : 'Before'} L${comment.start}${comment.end !== comment.start ? `–${comment.end}` : ''}</p><div class="join" role="group" aria-label="Expanded diff layout">${['auto','unified','split'].map(mode => `<button class="btn btn-sm join-item" type="button" data-viewer-layout="${mode}" aria-pressed="${mode === 'auto'}">${mode === 'auto' ? 'Auto' : mode === 'split' ? 'Split' : 'Unified'}</button>`).join('')}</div></header><div id="expanded-diff-body" class="expanded-diff-body" tabindex="0" role="region" aria-label="Comment context diff"></div>`;
    expandedViewer.setElements([{type:'inline', content, width:'96vw', height:'92vh', draggable:false}]);
    expandedViewer.open();
    renderExpandedCode();
  }
  function renderComponent(layer, component) {
    const active = activeComponentFile(layer, component);
    return `<section class="component-card" data-component="${escape(component.key)}"><header class="component-header" tabindex="-1"><strong>${escape([component.namespace, component.name].filter(Boolean).join('::'))}</strong><small>${pathFit(component.directory, '', true)}</small><small class="component-progress">${progressText(progress(component.items))}</small><div class="component-tabs" role="tablist" aria-label="${escape(component.name)} files">${component.items.map(item => `<button role="tab" id="tab-${layer.id}-${item.file}" aria-controls="panel-${layer.id}-${item.file}" aria-selected="${item.file === active}" tabindex="${item.file === active ? 0 : -1}" data-component-tab="${item.file}" title="${escape(files.get(item.file).path)}">${escape(files.get(item.file).path.split('/').pop())}</button>`).join('')}</div></header>${component.items.map(item => `<div role="tabpanel" id="panel-${layer.id}-${item.file}" aria-labelledby="tab-${layer.id}-${item.file}" ${item.file === active ? '' : 'hidden'}>${renderFile(item)}</div>`).join('')}</section>`;
  }
  // A walkthrough step's files as its page reads them, each with its stops: its notes, numbered down
  // the page. The page and the list both number from here, so a stop has one number in both.
  function stepStops(layer) {
    const diff = stepDiff();
    const shown = scopedLayer(layer);
    const pairs = components(shown);
    const order = ReviewTools.walkthroughSections(shown).flatMap(section => {
      if (!section.item) return section.items;
      const component = pairs.find(pair => pair.items.includes(section.item));
      if (!component) return [section.item];
      return section.item === shown.items.find(item => component.items.includes(item)) ? component.items : [];
    });
    let count = 0;
    return order.map(item => {
      const file = files.get(item.file);
      const scoped = diff && scopedHunks(layer, item, file, diff);
      const hunks = scoped ? scoped.hunks : file.hunks.filter(hunk => Object.hasOwn(item.summaries || {}, hunk.id));
      const summaries = scoped ? scoped.summaries : item.summaries || {};
      // A note's title, when its author wrote one, is what the list shows; in a scope it is the title of the branch change's note.
      const title = hunk => (item.titles || {})[scoped ? noteSource.get(hunk.id) : hunk.id];
      return {item, file, stops: hunks.filter(hunk => summaries[hunk.id]).map(hunk => ({n: ++count, hunk: hunk.id, text: summaries[hunk.id], title: title(hunk)}))};
    });
  }
  const stopKey = (path, hunk) => `${path}\n${hunk}`;
  // A folded file keeps its place in the count: 'Stops 6–7'.
  const stopsText = numbers => numbers.length === 1 ? `Stop ${numbers[0]}` : `Stops ${numbers.every((n, at) => !at || n === numbers[at - 1] + 1) ? `${numbers[0]}–${numbers.at(-1)}` : numbers.join(', ')}`;
  function renderWalkthroughFiles(layer) {
    const pairs = components(layer);
    return ReviewTools.walkthroughSections(layer).map(section => {
      if (section.item) {
        const component = pairs.find(pair => pair.items.includes(section.item));
        if (!component) return renderFile(section.item);
        return section.item === layer.items.find(item => component.items.includes(item)) ? renderComponent(layer, component) : '';
      }
      return section.items.map(renderFile).join('');
    }).join('');
  }
  function qaFlow(flow, index, showTitle = true) {
    const lines = ReviewTools.flowLines(flow).map(line => `<p class="qa-${line.kind}${line.kind === 'result' ? ` ${escape(flow.result)}` : ''}"><strong>${line.label}:</strong> ${escape(line.text)}</p>`).join('');
    return `<div class="qa-journey" id="qa-flow-${index}" tabindex="-1">${showTitle ? `<h3>${escape(flow.title)}</h3>` : ''}<p class="qa-route">${(flow.journey || []).map(escape).join(' → ')}</p>${lines}${qaPreview(flow, index)}</div>`;
  }
  function commentEvidence(comment) {
    const indices = ReviewTools.evidenceFlows(review.qa, comment);
    return indices.map(index => qaFlow(review.qa.flows[index], index, indices.length > 1)).join('');
  }
  function unlinkedFlows() {
    return (review.qa?.flows || []).map((flow,index) => ({flow,index})).filter(({flow}) => !generatedComments.some(comment => ReviewTools.flowOwner(flow) === comment.id));
  }
  // --- Seen in the app ------------------------------------------------------------------------------
  // Screenshots of the running app the agent took while it reviewed. Those on no comment show what
  // the change looks like, under What changed; the others sit on their comment. A QA clip of the
  // same thing takes a screenshot's place and keeps it as its thumbnail.
  let screenshots = review.screenshots || [];
  const shotOf = flow => flow.screenshot_id ? screenshots.find(shot => shot.id === flow.screenshot_id) || null : null;
  const shotClip = shot => (review.qa?.flows || []).findIndex(flow => flow.screenshot_id === shot.id);
  const shotLinks = shot => shot.paths.map(path => {
    const file = snapshot.files.find(candidate => candidate.path === path);
    const layer = file && layers.find(candidate => candidate.items.some(item => item.file === file.id));
    return layer ? `<button type="button" class="shot-file" data-file-link="${escape(file.id)}" data-file-layer="${escape(layer.id)}" title="Open ${escape(path)}">${escape(path.slice(path.lastIndexOf('/') + 1))}</button>` : '';
  }).join('');
  let noScreenshots = review.no_screenshots || null; // why there are none, in the agent's words
  // Everything there is to see of the running app, in one list: the screenshots, then what the QA
  // review recorded. A clip that replaced a screenshot stands where the screenshot stood. With a
  // scope (a comment's id) it is that comment's screenshots only.
  function seenItems(scope) {
    // A step's pictures: its before, then its after.
    if (/^(step|hunk):/.test(scope || '')) return placeShots(scope).map(shot => ({shot}));
    if (scope) return screenshots.filter(shot => shot.comment_id === scope && shotClip(shot) < 0).map(shot => ({shot}));
    const flows = review.qa?.flows || [];
    const placed = new Set();
    const items = [];
    // The guide's pictures belong to their note or step, not to Seen in the app.
    [...screenshots.filter(shot => !shot.comment_id && !shot.side), ...screenshots.filter(shot => shot.comment_id)].forEach(shot => {
      const clip = shotClip(shot);
      // The same image posted twice (once for the change, once on a comment) is one thing to look at.
      const twin = clip < 0 && items.find(item => !item.flow && item.shot.data_uri === shot.data_uri);
      if (twin) { twin.also.push(shot); return; }
      if (clip >= 0) placed.add(clip);
      items.push(clip < 0 ? {shot, also: []} : {shot, flow: flows[clip], index: clip, also: []});
    });
    flows.forEach((flow, index) => { if (!placed.has(index) && (flow.motion_preview || flow.assets?.length)) items.push({flow, index}); });
    return items;
  }
  // Pictures the guide uses while it explains: the same thing before the change and after it, a
  // screenshot of the app or else a template preview. Under a note (place.hunk, the change it
  // explains) they are small, two side by side; under a step's opening words (place.step) they take
  // the column, except in the side panel. A press opens one large.
  const pictureScope = place => place.hunk ? `hunk:${place.hunk}` : `step:${place.step}`;
  const atPlace = (item, place) => !!item.side && (place.hunk ? item.hunk === place.hunk : !!place.step && item.step === place.step);
  const placeOf = scope => scope.startsWith('hunk:') ? {hunk: scope.slice(5)} : {step: scope.slice(5)};
  const placeShots = scope => ['before', 'after'].map(side => screenshots.find(shot => shot.side === side && atPlace(shot, placeOf(scope)))).filter(Boolean);
  function pictures(place, compact = false) {
    const sides = ['before', 'after'].map(side => {
      const shot = screenshots.find(other => other.side === side && atPlace(other, place));
      const preview = !shot && (review.previews || []).find(other => other.side === side && other.status === 'rendered' && atPlace(other, place));
      return shot ? {side, shot} : preview ? {side, preview} : null;
    }).filter(Boolean);
    if (!sides.length) return '';
    const label = {before: 'Before', after: 'After'};
    const figures = sides.map(({side, shot, preview}) => {
      const words = shot ? shot.caption || shot.title : preview.title || preview.note || 'Template preview';
      const media = shot
        ? `<button type="button" class="picture-open" data-open-shots="${escape(pictureScope(place))}" data-shot="${escape(shot.id)}" aria-haspopup="dialog" aria-label="${escape(`View ${label[side].toLowerCase()}: ${shot.title}`)}"><img loading="lazy" alt="${escape(shot.title)}" src="${escape(shot.data_uri)}"></button>`
        : `<div class="picture-frame preview-frame"><iframe sandbox="allow-same-origin" loading="lazy" title="${escape(`${label[side]}: ${words}`)}" data-preview-id="${escape(preview.id)}"></iframe><button type="button" class="picture-expand" data-open-picture="${escape(preview.id)}" aria-haspopup="dialog" aria-label="${escape(`View ${label[side].toLowerCase()} large: ${words}`)}">${icon('maximize-2')}</button></div>`;
      return `<figure class="picture" data-side="${side}"><figcaption><strong>${label[side]}</strong><span>${escape(words)}</span></figcaption>${media}</figure>`;
    }).join('');
    const page = !compact && sides.find(({shot}) => shot?.page)?.shot.page;
    return `<section class="pictures${compact ? ' is-compact' : ''}" aria-label="How it looks"><div class="pictures-row">${figures}</div>${page ? `<p class="pictures-page">From the app at <code>${escape(page)}</code></p>` : ''}</section>`;
  }
  // Under a note on a file that draws a screen or feeds one: its pictures, or a button that asks your
  // agent for them (the component the change feeds, before and after). Nothing is drawn until asked.
  const drawsUI = path => /\.(erb|haml|slim|scss|css)$/.test(path) || /(^|\/)(components|views|presenters|helpers|decorators|mailers)\//.test(path);
  function notePictures(id, path) {
    const shown = pictures({hunk: id}, true);
    if (shown || !drawsUI(path)) return shown;
    const asked = (state.uiAsked || []).includes(id);
    return `<button type="button" class="note-show-ui" data-show-ui="${escape(id)}" data-show-ui-path="${escape(path)}"${asked ? ' disabled' : ''}>${icon('image')}${asked ? 'Asked your agent to show it' : 'Show me the UI'}</button>`;
  }
  function askForUI(button) {
    const id = button.dataset.showUi, path = button.dataset.showUiPath;
    if (!composer.sender) { toast('Your agent answers this in a served review: open it with dcr serve'); return; }
    const hunk = hunkFiles.get(id)?.hunks.find(other => other.id === id);
    const at = hunk && {hunk: id, side: 'new', start: hunk.new_start, end: hunk.new_start + Math.max(hunk.new_count, 1) - 1};
    const comment = {...(at || {general: true}), id: `mine-${crypto.randomUUID()}`, at: new Date().toISOString(), label: 'question', decoration: 'non-blocking', audience: 'agent',
      subject: 'Show me the UI this change affects',
      discussion: `For the note on ${path} (change ${id}): render the component or partial this change feeds, before the change and after it, and post them as this note's pictures with "hunk": "${id}" (references/previews.md, "Pictures in the guide"). Answer in a line which component it is.`};
    state.uiAsked = [...(state.uiAsked || []), id];
    commitComment(comment, false);
    composer.sender(comment.id, 'ask');
    const scroll = $('content').scrollTop; render(); $('content').scrollTop = scroll;
  }
  // A template preview, large, in the viewer the screenshots use.
  function openPicture(id, anchor) {
    const preview = previewById.get(id);
    if (!preview) return;
    viewerAnchor = anchor; viewerCode = null; viewerLabel = 'Preview';
    const content = document.createElement('section');
    content.className = 'shot-show picture-show';
    content.tabIndex = -1;
    content.innerHTML = `<header><p class="shot-show-count">${preview.side === 'before' ? 'Before' : 'After'} · Template preview</p><h2>${escape(preview.title || 'Preview')}</h2>${preview.note ? `<p>${escape(preview.note)}</p>` : ''}</header><div class="preview-frame"><iframe sandbox="allow-same-origin" title="${escape(preview.title || 'Preview')}"></iframe></div>`;
    const frame = content.querySelector('iframe');
    frame.addEventListener('load', () => fitPreview(frame));
    frame.srcdoc = preview.html;
    expandedViewer.setElements([{type:'inline', content, width:'min(96vw, 1100px)', height:'92vh', draggable:false}]);
    expandedViewer.open();
  }
  const seenVideo = item => [item.flow?.motion_preview, ...(item.flow?.assets || [])].find(asset => asset?.data_uri.startsWith('data:video/'))?.data_uri || null;
  const seenImage = item => item.shot?.data_uri || (item.flow?.assets || []).filter(asset => asset.data_uri.startsWith('data:image/')).at(-1)?.data_uri || item.flow?.motion_preview?.data_uri.match(/^data:image\//)?.input || null;
  const seenComment = item => comments.find(comment => comment.id === (item.shot?.comment_id || (item.flow && ReviewTools.flowOwner(item.flow)))) || null;
  const seenThumb = (item, extra = '') => seenImage(item) ? `<img loading="lazy" alt="" src="${escape(seenImage(item))}"${extra}>` : `<video muted playsinline preload="metadata" tabindex="-1" aria-hidden="true" src="${escape(seenVideo(item))}#t=0.5"${extra}></video>`;
  const seenCount = items => {
    const recordings = items.filter(item => item.flow).length;
    const stills = items.length - recordings;
    return [stills ? `${stills} ${stills === 1 ? 'screenshot' : 'screenshots'}` : '', recordings ? `${recordings} ${recordings === 1 ? 'recording' : 'recordings'}` : ''].filter(Boolean).join(' and ');
  };
  // The Overview keeps it out of the way: one pile of the first three, which opens them all, one
  // at a time with room to read (openShots).
  function renderUIChanges() {
    const items = seenItems('');
    if (!items.length) return noScreenshots ? `<p class="ui-changes-none"><strong>Seen in the app</strong> No screenshots: ${escape(noScreenshots)}</p>` : '';
    const pile = items.slice(0, 3).map((item, index) => seenThumb(item, ` style="--i:${index}"`)).reverse().join('');
    const recorded = items.some(item => item.flow);
    return `<section class="ui-changes"><button type="button" class="shot-stack" data-open-shots="" aria-haspopup="dialog" aria-label="${escape(`Seen in the app: view ${seenCount(items)}`)}"><span class="shot-pile" aria-hidden="true">${pile}${recorded ? '<span class="qa-preview-play">▶</span>' : ''}</span><span class="shot-stack-text"><strong>Seen in the app</strong><span>${seenCount(items)}. ${recorded ? 'What this change looks like, and what the QA review recorded.' : 'See what this change looks like.'}</span></span><span class="shot-stack-action">View ${icon('arrow-right')}</span></button></section>`;
  }
  // A comment's screenshots that no clip has replaced; its clips are its evidence.
  function commentShots(comment) {
    const own = seenItems(comment.id);
    return own.length ? `<div class="shot-thumbs">${own.map(({shot}) => `<button type="button" class="shot-thumb" data-open-shots="${escape(comment.id)}" data-shot="${escape(shot.id)}" aria-haspopup="dialog" aria-label="${escape(`View screenshot: ${shot.title}`)}"><img loading="lazy" alt="" src="${escape(shot.data_uri)}"><span>${escape(shot.title)}</span></button>`).join('')}</div>` : '';
  }
  // One at a time, large, with its title and what it shows; the arrows or the strip below move
  // through them, and each says where it belongs: its comment, or the files it shows.
  let shotShow = null;
  const shotShowNode = () => document.querySelector('.gslide.current .shot-show');
  function drawShot() {
    const node = shotShowNode();
    if (!node || !shotShow) return;
    const {list, at} = shotShow;
    const item = list[at];
    const {shot, flow} = item;
    const comment = seenComment(item);
    const results = {passed: 'Passed', failed: 'Failed', blocked: 'Blocked', 'not-run': 'Not run'};
    const text = flow ? `<p><span class="qa-preview-status ${escape(flow.result)}">${results[flow.result]}</span> ${escape(flow.observed)}</p>` : shot.caption ? `<p>${escape(shot.caption)}</p>` : '';
    // Every comment it is evidence for (the same image may sit on one and also show the change).
    const on = [comment, ...(item.also || []).map(other => seenComment({shot: other}))].filter((entry, index, all) => entry && all.indexOf(entry) === index);
    const meta = `${shot?.page ? `<code>${escape(shot.page)}</code>` : ''}${shot && !shot.comment_id ? shotLinks(shot) : ''}${on.map(entry => `<button type="button" class="shot-file" data-shot-comment="${escape(entry.id)}">On the comment: ${escape(entry.subject)} →</button>`).join('')}${flow ? `<button type="button" class="shot-file" data-open-evidence="${item.index}">Steps and details →</button>` : ''}`;
    const video = seenVideo(item);
    const media = video ? `<video controls playsinline preload="metadata"${seenImage(item) ? ` poster="${escape(seenImage(item))}"` : ''} aria-label="${escape(flow.title)}" src="${escape(video)}"></video>` : `<img alt="${escape((flow || shot).title)}" src="${escape(seenImage(item))}" title="Click for its real size">`;
    const strip = list.length > 1 ? `<footer><button type="button" class="btn btn-sm btn-ghost" data-shot-step="-1" aria-label="Previous">← Previous</button><span class="shot-show-strip">${list.map((other, index) => `<button type="button" data-shot-at="${index}" aria-label="${escape((other.flow || other.shot).title)}" aria-current="${index === at}">${seenThumb(other)}${other.flow ? '<i aria-hidden="true">▶</i>' : ''}</button>`).join('')}</span><button type="button" class="btn btn-sm btn-ghost" data-shot-step="1" aria-label="Next">Next →</button></footer>` : '';
    // A recording from a QA review that is not complete (one from an earlier revision) says so, in its words.
    const qaNote = flow && review.qa?.summary && !['complete','skipped'].includes(review.qa.status) ? ` · ${escape(review.qa.summary)}` : '';
    node.innerHTML = `<header><p class="shot-show-count">${shotShow.scope ? 'Screenshot' : `Seen in the app · ${flow ? 'Recording' : 'Screenshot'}`} · ${at + 1} of ${list.length}${qaNote}</p><h2>${escape((flow || shot).title)}</h2>${text}${meta ? `<p class="shot-meta">${meta}</p>` : ''}</header><div class="shot-show-stage">${media}</div>${strip}`;
    node.focus({preventScroll: true});
  }
  function stepShot(by) {
    shotShow.at = (shotShow.at + by + shotShow.list.length) % shotShow.list.length;
    drawShot();
  }
  // at: the item's place in the list, for one that is no screenshot (a recording of its own).
  function openShots(scope, id, anchor, at) {
    const list = seenItems(scope);
    if (!list.length) return;
    shotShow = {scope, list, at: at !== undefined ? Math.min(Number(at) || 0, list.length - 1) : id ? Math.max(0, list.findIndex(item => item.shot?.id === id)) : 0};
    viewerAnchor = anchor;
    viewerCode = null;
    viewerLabel = 'Seen in the app';
    const content = document.createElement('section');
    content.className = 'shot-show';
    content.tabIndex = -1;
    expandedViewer.setElements([{type:'inline', content, width:'min(96vw, 1320px)', height:'92vh', draggable:false}]);
    expandedViewer.open();
    drawShot();
  }
  document.addEventListener('keydown', event => {
    if (!shotShow || !shotShowNode() || !['ArrowLeft', 'ArrowRight'].includes(event.key) || shotShow.list.length < 2) return;
    event.preventDefault();
    event.stopPropagation();
    stepShot(event.key === 'ArrowRight' ? 1 : -1);
  }, true);
  window.ReviewScreenshots = {
    // How many there are to see: screenshots and QA recordings, as the viewer lists them.
    count: () => seenItems('').length,
    // posted: what the agent sent to the open page, images loaded.
    set(posted, none = null) {
      const next = [...(review.screenshots || []).filter(shot => !posted.some(own => own.id === shot.id)), ...posted];
      const mark = list => JSON.stringify(list.map(shot => [shot.id, shot.posted_at, shot.title, shot.data_uri.length]));
      none ||= review.no_screenshots || null;
      if (mark(next) === mark(screenshots) && none === noScreenshots) return;
      screenshots = next;
      noScreenshots = none;
      const scroll = $('content').scrollTop;
      render(); $('content').scrollTop = scroll;
    }
  };
  // Every screenshot and recording, one line each, drawn as Your comments draws a comment: what it
  // is, its title and its result. A line opens it in the viewer, View all from the first (openShots).
  function renderEvidence() {
    const items = seenItems('');
    if (!items.length) return '';
    const results = {passed: '✓', blocked: 'blocked', 'not-run': 'not run'};
    const rows = items.map((item, at) => {
      const {shot, flow} = item;
      const title = (flow || shot).title;
      const failed = flow?.result === 'failed';
      const result = failed ? `failed${seenComment(item) ? ' · on its comment' : ''}` : results[flow?.result || 'passed'];
      return `<article class="ui-comment overview-evidence-item"><button type="button" class="ui-comment-line" data-open-shots="" data-seen-at="${at}" aria-haspopup="dialog" aria-label="${escape(`${flow ? 'Recording' : 'Screenshot'}: ${title}`)}"><span class="ui-comment-face">${icon(flow ? 'video' : 'image')}</span><strong class="ui-comment-title" title="${escape(title)}">${escape(title)}</strong><span class="overview-evidence-result${failed ? ' failed' : ''}">${result}</span></button></article>`;
    }).join('');
    return `<section class="review-section overview-evidence" aria-label="Evidence"><div class="section-heading"><div><h2>Evidence <span class="badge neutral">${items.length}</span></h2></div><div class="comment-actions">${UI.Button({label: 'View all', attrs: {'data-open-shots': '', 'aria-haspopup': 'dialog'}})}</div></div>${rows}</section>`;
  }
  function showQA(index) {
    if ($('details-dialog').open) $('details-dialog').close();
    select('overview');
    const preview = document.querySelector(`[data-open-evidence="${index}"]`);
    if (preview) {
      for (let node = preview.parentElement; node; node = node.parentElement) if (node.tagName === 'DETAILS') node.open = true;
      preview.scrollIntoView({block:'center'});
      openEvidence(index, preview);
    }
  }
  function openEvidence(index, anchor) {
    const flow = review.qa?.flows[index];
    if (!flow) return;
    stopQASequence();
    const previewImage = anchor?.querySelector?.('img[data-motion-source]');
    if (previewImage) {
      if (previewImage.dataset.posterSource) previewImage.src = previewImage.dataset.posterSource;
      else previewImage.removeAttribute('src');
    }
    viewerAnchor = anchor;
    viewerCode = null;
    viewerLabel = `Visual evidence: ${flow.title}`;
    const content = document.createElement('section');
    content.className = 'qa-evidence-modal';
    const media = flow.motion_preview ? `${renderQAAsset(flow.motion_preview, shotOf(flow) || (flow.assets || []).filter(asset => asset.data_uri.startsWith('data:image/')).at(-1))}${flow.assets?.length ? `<details class="qa-original-frames"><summary>Inspect ${flow.assets.length} original frame${flow.assets.length === 1 ? '' : 's'}</summary>${flow.assets.map(renderQAAsset).join('')}</details>` : ''}` : flow.presentation === 'sequence' ? renderQASequence(flow,index) : (flow.assets || []).map(renderQAAsset).join('');
    content.innerHTML = `<header><span class="qa-preview-status ${escape(flow.result)}">${escape(flow.result)}</span><h2>${escape(flow.title)}</h2><p>${(flow.journey || []).map(escape).join(' → ')}</p></header><div class="qa-evidence-scroll">${media}<div class="qa-evidence-explanation">${ReviewTools.flowLines(flow).map(line => `<p><strong>${line.label}:</strong> ${escape(line.text)}</p>`).join('')}<h3>Steps checked</h3><ol>${flow.steps.map(step => `<li>${escape(step)}</li>`).join('')}</ol></div></div>`;
    expandedViewer.setElements([{type:'inline', content, width:'min(96vw, 1080px)', height:'92vh', draggable:false}]);
    expandedViewer.open();
    // Playback follows the explicit evidence click, never overview hover/load.
    const clip = document.querySelector('.gslide.current .qa-video video');
    if (clip) clip.play().catch(() => {});
    if (flow.presentation === 'sequence' && !flow.motion_preview) requestAnimationFrame(() => {
      const sequence = document.querySelector('.gslide.current .qa-sequence');
      if (sequence) playQASequence(sequence);
    });
  }

  function renderSections() {
    return (review.sections || []).filter(section => !/^review standard/i.test(section.title)).map(section => `<section class="evidence-section"><h2>${escape(section.title)}</h2>${section.body ? `<p>${escape(section.body)}</p>` : ''}${bulletList(section.items)}${(section.links || []).filter(link => /^https?:\/\//.test(link.url)).map(link => `<p><a href="${escape(link.url)}" target="_blank" rel="noopener noreferrer">${escape(link.label)} ↗</a></p>`).join('')}</section>`).join('');
  }

  function renderIncrement() {
    const revision = review.history;
    if (!revision) return '';
    const changed = (revision.files || []).filter(file => file.state !== 'unchanged');
    const states = revision.finding_states || [];
    return `<section class="section-card card increment-card"><div class="eyebrow">Revision ${escape(revision.revision)} · ${revision.revision === 1 ? 'Starting point' : 'Since your last review'}</div><h2>${revision.revision === 1 ? 'The first saved review' : 'What changed this time'}</h2><p>${escape(revision.summary)}</p>${revision.revision > 1 ? `<div class="metrics"><span class="badge">${changed.length} changed files</span><span class="badge neutral">${revision.reused_ranges || 0} range explanations reused</span><span class="badge neutral">${revision.inspected_ranges || 0} ranges required inspection</span></div><p class="muted">The walkthrough below shows the complete change since the series base. Reuse describes explanations, not a fresh test run or approval.</p>` : ''}${changed.length ? `<details><summary>Files changed since the previous revision</summary><ul>${changed.map(file => `<li><span class="badge neutral">${escape(file.state)}</span> <code>${escape(file.path)}</code></li>`).join('')}</ul></details>` : ''}${revision.changed_context?.length ? `<p>Dependency context changed: ${revision.changed_context.map(escape).join(', ')}. Previous explanations required rechecking.</p>` : ''}${states.length ? `<details open><summary>Finding history</summary>${states.map(item => `<div class="finding-state"><span class="badge ${item.status === 'resolved' ? 'success' : 'warning'}">${escape(item.id)} · ${escape(item.change || item.status)}</span><strong>${escape(item.title)}</strong><p>${escape(item.reason)}</p></div>`).join('')}</details>` : ''}<div class="history-links"><a href="${revision.preview ? '' : '../'}current.html">Latest review</a><a href="${revision.preview ? '' : '../'}index.html">All revisions</a><a href="${revision.preview ? 'revisions/' : ''}${String(revision.revision).padStart(3, '0')}.html">Original saved snapshot</a></div></section>`;
  }

  // --- Risk ranking: which changed files could hurt most, and why -----------------------------
  // The agent scores each changed file against a fixed rubric and lists the risky ones with one
  // sentence of evidence. A finished review carries it; an open one gets it while the reader starts
  // on the diff (the live layer calls ReviewRisk.set): 'ranking' until then, {none} when no file
  // stands out.
  let riskRanking = review.risk_ranking || null;
  let riskRedoable = false; // Rank again: offered by the served page only (ReviewRisk.allowRedo)
  const riskRedo = (label = 'Rank again') => `<button type="button" class="risk-redo" data-risk-redo${riskRedoable ? '' : ' hidden'} title="Ask your agent to rank the risky files">${icon('refresh-cw')}<span>${label}</span></button>`;
  const riskOf = fid => riskRanking?.files?.find(entry => entry.file === fid);
  // What is known about a file (ReviewTools.fileNeed). Its sidebar row carries the risk word only;
  // who has to read it is said by the file's own header, by the tip on the word, and by the list
  // the list the footer opens.
  const needOf = file => ReviewTools.fileNeed(verdict?.files?.[file.path], riskOf(file.id));
  const needTip = need => `data-tip="${escape(need.lines.join('\n'))}" aria-label="${escape(need.lines.join('. '))}"`;
  // The label beside a file's reviewed box; a phone has room for the second word only.
  const viewedLabel = viewed => viewed ? 'Reviewed' : '<span class="focus-step-label">Mark </span>reviewed';
  // The same box beside the file's path, for a theme that hides the one in the header's actions (Minimal).
  // The box is the list's (.file-status), filled from the checkbox it stands for.
  const viewedToggle = file => `<label class="file-viewed mark-file-viewed"><input type="checkbox" data-file-viewed="${file.id}" ${fileViewed(file) ? 'checked' : ''}><span class="file-status" aria-hidden="true">${icon('check')}</span><span>${viewedLabel(fileViewed(file))}</span></label>`;
  function needMark(file, spelled = false) {
    const need = needOf(file);
    const word = need?.word ? `<span class="need need-${need.tone}" ${needTip(need)}>${need.word}</span>` : '';
    if (!spelled) return word;
    return `<span class="need-set" data-need="${file.id}">${need?.who ? `<span class="need-who-label is-${need.who}" ${needTip(need)}>${escape(ReviewTools.needLabel(need.who))}</span>` : ''}${word}</span>`;
  }
  window.ReviewVerdict = {
    // What opens a file by its path, in reading order, for a link drawn elsewhere: '' when it is not here.
    openAttributes(path) {
      const file = filesByPath.get(path);
      const layer = file && layers.find(entry => entry.items.some(item => item.file === file.id));
      return layer ? `data-file-link="${file.id}" data-file-layer="${layer.id}"` : '';
    },
    // The paths still to read, in reading order.
    order: paths => focusOrder.map(item => files.get(item.file).path).filter((path, index, all) => paths.includes(path) && all.indexOf(path) === index),
    set(next) {
      const ready = next?.status === 'ready' ? next : null;
      if (JSON.stringify(ready) === JSON.stringify(verdict)) return;
      verdict = ready;
      // Reviewed by default: a file JevMyPR says an LLM can review, or needs none, starts reviewed,
      // since the agents read it. Once: a file the reader unmarks stays unmarked.
      state.autoReviewed = Array.isArray(state.autoReviewed) ? state.autoReviewed : [];
      const cleared = snapshot.files.filter(file => ['llm', 'none'].includes(ready?.files?.[file.path]) && !state.autoReviewed.includes(file.path));
      cleared.forEach(file => { state.autoReviewed.push(file.path); if (!fileViewed(file)) showViewed(file, true); });
      if (cleared.length) persist(); else renderProgress();
      renderNavigation();
      document.querySelectorAll('#content [data-need]').forEach(mark => { const file = files.get(mark.dataset.need); if (file) mark.outerHTML = needMark(file, true); });
    }
  };
  function renderRiskRanking() {
    if (riskRanking === 'ranking') {
      return `<section class="risk-rank risk-pending" aria-labelledby="risk-title" role="status"><span class="risk-pending-mark" aria-hidden="true"><i></i><i></i><i></i></span><div><h2 id="risk-title">Risk ranking</h2><p>Your agent is scoring the changed files for security, data volume, money and the other risks. It appears here when ready; start reading meanwhile.</p></div></section>`;
    }
    if (riskRanking?.none) {
      return `<section class="risk-rank risk-none" aria-labelledby="risk-title"><h2 id="risk-title">Risk ranking</h2><p>No file stands out: ${escape(riskRanking.none)}</p>${riskRedo()}</section>`;
    }
    // A served review that has none yet (finished before the ranking existed) can ask for one.
    if (!riskRanking?.files) return riskRedoable ? `<section class="risk-rank risk-none" aria-labelledby="risk-title"><h2 id="risk-title">Risk ranking</h2><p>Not ranked yet.</p>${riskRedo('Rank the files')}</section>` : '';
    const layerOf = fid => layers.find(layer => layer.items.some(item => item.file === fid));
    const ranked = ReviewTools.riskFiles(riskRanking).filter(entry => files.has(entry.file));
    const calm = files.size - ranked.length;
    const rows = ranked.map(entry => {
      const file = files.get(entry.file);
      const level = ReviewTools.riskLevel(entry.score);
      const layer = layerOf(entry.file);
      const name = pathFit(file.path, entry.line ? `:${entry.line}` : '');
      const path = layer ? `<button type="button" class="risk-path" data-file-link="${escape(entry.file)}" data-file-layer="${escape(layer.id)}" title="Open ${escape(file.path)}">${name}</button>` : `<span class="risk-path">${name}</span>`;
      return `<li class="risk-row risk-${level.key}"><span class="risk-score"><span class="risk-bar" aria-hidden="true"><i style="width:${Math.max(4, entry.score)}%"></i></span><b>${entry.score}% · ${level.label}</b></span><div class="risk-what"><div class="risk-top">${path}<span class="risk-tags">${entry.tags.map(tag => `<span class="risk-tag">${escape(ReviewTools.riskTag(tag))}</span>`).join('')}</span></div><p class="risk-reason">${escape(entry.reason)}</p></div></li>`;
    }).join('');
    // One line until the reader asks for it: how many files stand out, and the one that stands out most.
    const top = ranked[0] && files.get(ranked[0].file);
    const line = top ? `${plural(ranked.length, 'file')} to read first, ${top.path.split('/').pop()} highest at ${ranked[0].score}%` : 'No file stands out';
    return `<details class="overview-fold risk-fold" data-fold="risk" ${foldsOpen.has('risk') ? 'open' : ''}><summary><strong class="risk-fold-title">Risk ranking</strong><span class="risk-fold-line">${escape(line)}</span>${icon('chevron-down')}</summary><section class="risk-rank" aria-labelledby="risk-title"><header class="risk-head"><h2 id="risk-title">Risk ranking</h2>${riskRanking.summary ? `<p>${escape(riskRanking.summary)}</p>` : ''}${riskRedo()}</header><ol class="risk-rows">${rows}</ol>${calm > 0 ? `<p class="risk-calm">${calm} other ${calm === 1 ? 'file' : 'files'}: low risk.</p>` : ''}</section></details>`;
  }
  window.ReviewRisk = {
    // For Try the change: where the ranking stands and, once there is one, its files, riskiest first.
    brief() {
      if (riskRanking === 'ranking') return {state: 'ranking'};
      if (riskRanking?.none) return {state: 'none', why: riskRanking.none, redo: riskRedoable};
      if (!riskRanking?.files) return riskRedoable ? {state: 'unranked', redo: true} : null;
      const layerOf = fid => layers.find(layer => layer.items.some(item => item.file === fid));
      const ranked = ReviewTools.riskFiles(riskRanking).filter(entry => files.has(entry.file)).map(entry => {
        const path = files.get(entry.file).path;
        // A migration's long, dated name says nothing a reader needs here: it is just "migration".
        return {file: entry.file, layer: layerOf(entry.file)?.id || null, path, name: /(^|\/)db\/migrate\//.test(path) ? 'migration' : path.split('/').pop(),
          score: entry.score, level: ReviewTools.riskLevel(entry.score).key, why: entry.title || shortTitle(entry.reason)};
      });
      return {state: 'files', files: ranked, redo: riskRedoable};
    },
    allowRedo(on) {
      if (riskRedoable === !!on) return;
      riskRedoable = !!on;
      document.querySelectorAll('[data-risk-redo]').forEach(button => { button.hidden = !riskRedoable; });
      if (!document.querySelector('#content .risk-rank')) this.refresh(); // the "not ranked yet" line appears
    },
    refresh() {
      const current = document.querySelector('#content .risk-rank');
      const html = renderRiskRanking();
      if (current) current.outerHTML = html || '';
      else if (html) document.querySelector('#content .overview-comments')?.insertAdjacentHTML('beforebegin', html);
      renderNavigation();
    },
    // posted: what the agent last sent ({files}, {none}, or {requested} while it ranks), or null.
    set(posted) {
      const next = posted?.files ? posted : posted?.requested ? 'ranking' : posted?.none ? {none: posted.none} : review.risk_ranking || (inProgress ? 'ranking' : null);
      if (JSON.stringify(next) === JSON.stringify(riskRanking)) return;
      riskRanking = next;
      this.refresh();
    }
  };

  // The folds under the open comments, Resolved and From earlier revisions: a redraw keeps the
  // ones the reader opened.
  const foldsOpen = new Set();
  // A comment is a line until the reader opens it; a redraw keeps the ones they opened.
  const threadsOpen = new Set();
  document.addEventListener('toggle', event => {
    const fold = event.target.matches?.('details.overview-fold') && event.target.dataset.fold;
    if (fold) { if (event.target.open) { foldsOpen.add(fold); foldsClosed.delete(fold); } else { foldsOpen.delete(fold); foldsClosed.add(fold); } }
    const thread = event.target.matches?.('details.thread-details') && event.target.dataset.threadFold;
    if (thread) event.target.open ? threadsOpen.add(thread) : threadsOpen.delete(thread);
  }, true);
  const foldsClosed = new Set();
  const fold = (name, title, count, cards, note = '', start = false) => `<details class="overview-fold overview-${name}" data-fold="${name}" ${foldsOpen.has(name) || (start && !foldsClosed.has(name)) ? 'open' : ''}><summary><h3 class="overview-fold-title">${title} <span class="badge neutral">${count}</span></h3>${note}${icon('chevron-down')}</summary>${cards}</details>`;
  // A review of a pull request opens with what its author wrote, under its title on GitHub, or the
  // agent's TL;DR under the agent's title: the reader
  // chooses with a switch at the top of the Overview, and the choice is remembered.
  const description = ReviewTools.pullRequestDescription(snapshot, review);
  const OVERVIEW_SHOWS = 'dynamic-review:overview-shows';
  let overviewChoice = null;
  try { overviewChoice = localStorage.getItem(OVERVIEW_SHOWS); } catch { /* the description, for this page */ }
  let descriptionOpen = false;
  function overviewSwitch(shows) {
    const option = (value, label, name) => `<button type="button" data-overview-shows="${value}" aria-pressed="${shows === value}" aria-label="${name}">${label}</button>`;
    return `<div class="overview-shows"><fieldset class="segmented" aria-label="The Overview shows">${option('pr', 'PR', "The pull request's description")}${option('tldr', 'TL;DR', "The agent's summary")}</fieldset></div>`;
  }
  // The description is folded to half the window, fading out, with a way to open it whole; one
  // shorter than that shows whole (fitDescription).
  const descriptionBlock = () => `<div class="pr-description${descriptionOpen ? ' is-open' : ''}" id="pr-description">${ReviewTools.markdown(description, {headings: 1, images: review.pull_request?.images})}</div><button type="button" class="pr-description-more" data-description-more aria-controls="pr-description" aria-expanded="${descriptionOpen}">${descriptionOpen ? `Show less ${icon('chevron-up')}` : `Show the whole description ${icon('chevron-down')}`}</button>`;
  function fitDescription() {
    if (!description) return;
    const body = document.querySelector('#content .pr-description');
    if (body) body.classList.toggle('is-whole', !body.classList.contains('is-open') && body.scrollHeight <= body.clientHeight);
  }
  // An image in the description that does not load (GitHub's attachments need the reader signed
  // in to GitHub) becomes a link to it; one that loads may change whether the description fits.
  document.addEventListener('error', event => {
    const image = event.target.closest?.('img.md-image');
    if (image) image.outerHTML = ReviewTools.screenshotLink(image.getAttribute('src'));
  }, true);
  document.addEventListener('load', event => { if (event.target.matches?.('.pr-description img')) fitDescription(); }, true);
  // A title for a one-line list. Text written for a sentence is cut at its first clause, so it ends
  // where a thought ends rather than mid-word.
  function shortTitle(text, limit = 64) {
    let said = String(text || '').trim()
      .replace(/^(?:@[\w-]+[\s,:]+)+/, '')
      .replace(/https?:\/\/github\.com\/[^\s/]+\/[^\s/]+\/pull\/(\d+)\S*/g, 'PR #$1')
      .replace(/https?:\/\/(?:www\.)?([^\s/]+)\S*/g, '$1');
    said = said.charAt(0).toUpperCase() + said.slice(1);
    if (said.length <= limit) return said;
    const clause = said.match(/^(.{18,}?)(?:[,;:—–]\s|\s[—–]\s|\.\s)/)?.[1];
    if (clause && clause.length <= limit) return clause;
    return `${said.slice(0, said.lastIndexOf(' ', limit - 1) > 24 ? said.lastIndexOf(' ', limit - 1) : limit - 1)}…`;
  }
  // Prose the agent wrote, made easy to read: `code` in backticks, and the names that are plainly
  // code (snake_case, Class::Name, CamelCase, method?, file.rb), set in the code's face.
  const CODE_WORD = /(`[^`\n]+`)|(\b[\w-]+(?:\.[\w-]+)*\.(?:rb|erb|js|ts|tsx|jsx|py|sh|json|ya?ml|md|css|html|sql)\b|(?:[A-Za-z_][\w]*::)+[A-Za-z_]\w*[?!]?|(?<![\w`])(?:_[a-z]\w*|[a-z][a-z0-9]*(?:_[a-z0-9]+)+)(?:=\w+)?[?!]?|\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+\b|#[a-z_]\w*[?!]?)/g;
  const prose = text => escape(text).replace(CODE_WORD, (all, ticked, bare) => `<code>${ticked ? ticked.slice(1, -1) : bare}</code>`);
  // Sentences, without breaking on the dot of a file name or a version.
  // A sentence ends at . ! or ? followed by a space and a capital (or a quote or code), so
  // "has_changes? too" and "version 1.2" stay whole.
  const sentences = text => text.split(/(?<=[.!?])\s+(?=[A-Z`"“(])/).map(part => part.trim()).filter(Boolean);
  // A paragraph the agent left as one block is cut into short ones, about two sentences each, so
  // each idea has its own; paragraphs it already separated with a blank line are kept.
  const paragraphs = text => String(text || '').trim().split(/\n\s*\n/).flatMap(block => {
    const parts = sentences(block.replace(/\s*\n\s*/g, ' '));
    const out = [];
    parts.forEach(part => { const last = out.at(-1); if (last && last.length < 2 && last.join(' ').length + part.length < 260) last.push(part); else out.push([part]); });
    return out.map(group => group.join(' '));
  });
  // The summary reads in two steps: what the change does, in the reader's ink, then the rest of
  // it, quieter, in short paragraphs. The pull request and its branches are said above the title,
  // so a summary that opens with them starts after.
  function summaryLead(summary) {
    const text = String(summary || '').trim().replace(/^(?:On\s+)?PR\s+#\d+\s*(?:\([^)]*\))?[,:]?\s+(\S)/i, (all, letter) => letter.toUpperCase());
    const [first, ...rest] = paragraphs(text).flatMap((paragraph, index) => index ? [paragraph] : (() => { const [lead, ...more] = sentences(paragraph); return [lead, more.join(' ')].filter(Boolean); })());
    return `<p class="lead">${prose(first || '')}</p>${rest.length ? `<div class="lead-rest">${rest.map(paragraph => `<p>${prose(paragraph)}</p>`).join('')}</div>` : ''}`;
  }
  function renderOverview() {
    const generated = comments.filter(comment => !comment.personal);
    // A comment whose code changed since is one like any other: open, it stays with the open
    // comments; resolved, it goes to Resolved. Its card says which revision it was written on and
    // what became of it. One taken up by a newer comment is read in that one.
    const followed = new Set(generated.map(comment => comment.follows).filter(Boolean));
    const earlier = generated.filter(comment => comment.outdated && !followed.has(comment.id));
    // A finding whose code changed is its comment, which says what became of it. Only one with
    // no comment is still said, in a line and never a banner.
    // Its comment is the one it names, or for an older review the one with its title.
    const subjects = new Set(generated.map(comment => comment.subject));
    const shown = new Set(generated.map(comment => comment.id));
    const pending = (review.history?.finding_states || []).filter(item => item.status === 'needs-rechecking' && !(item.comment_id ? shown.has(item.comment_id) : subjects.has(item.title))).length;
    const revision = review.history;
    // One sentence says what this revision is: what it changed and whether that is pushed. The
    // whole account of the update is in Review details.
    const revisionAbout = !revision ? '' : revision.revision > 1
      ? (lastView ? `${plural(lastView.files.length, 'file')} changed since the previous revision (${escape(lastView.revision)})${revision.local ? ', not pushed yet' : ''}` : `${escape(revision.summary)}${revision.local ? ' It shows your checkout, not the pull request as pushed.' : ''}`)
      : revision.local ? 'Your checkout, not the pull request as pushed' : 'The first review of this change';
    const revisionLine = !revision ? '' : `<div class="overview-row overview-revision" title="${escape(revision.summary || '')}"><strong>Revision ${revision.revision}</strong><span>${revisionAbout}</span><span class="overview-row-actions">${lastView ? '<button type="button" data-view="since">See what changed</button>' : ''}<a href="${revision.preview ? '' : '../'}index.html">All revisions</a></span></div>`;
    const failed = unlinkedFlows().filter(({flow}) => flow.result === 'failed');
    // Open comments are read by weight: one with a severity by it (P0 first), then the other
    // blocking ones, then the non-blocking; reading order within each.
    const weight = comment => {
      const severity = /^P(\d)$/.exec(comment.severity || '');
      return severity ? Number(severity[1]) : comment.decoration === 'blocking' ? 4 : 5;
    };
    const byWeight = list => list.map((comment, index) => ({comment, index})).sort((a, b) => weight(a.comment) - weight(b.comment) || a.index - b.index).map(entry => entry.comment);
    // Open comments come first; resolved ones go after them, apart from the work, in their own fold.
    const current = generated.filter(comment => !comment.outdated);
    const settled = current.filter(comment => comment.resolved);
    // A teammate's comment on the pull request is neither the agent's nor yours: it has its own
    // section after yours, as in Your review.
    const fromGitHub = current.filter(comment => !comment.resolved && comment.author);
    // The reader's own resolved comments are settled too: they fold here with the agent's, not among the open ones.
    const settledAll = [...settled, ...earlier.filter(comment => comment.resolved), ...comments.filter(comment => comment.personal && comment.resolved)];
    const resolvedSection = settledAll.length ? fold('resolved', 'Resolved', settledAll.length, settledAll.map(comment => commentCard(comment, !!comment.outdated)).join('')) : '';
    const openEarlier = earlier.filter(comment => !comment.resolved);
    // With nothing left to do, one message says so, whether there never was anything or the
    // reader settled it all. What is settled stays folded below it.
    const folded = settledAll.length;
    const clear = !inProgress && !feedback.findings.length && !failed.length && !pending && !openEarlier.length && !current.some(ReviewTools.waitsOnReader)
      ? `<div class="overview-clear" data-overview-status>${icon('check-check')}<div><strong>All clear</strong><p>Nothing waits on you.${folded ? ` ${folded === 1 ? 'The comment is' : `The ${folded} comments are`} settled.` : ''}</p></div></div>` : '';
    const empty = inProgress && !generated.length && !feedback.findings.length && !pending && !failed.length ? '<p class="review-empty">No comments yet. They appear here as your agent writes them.</p>' : '';
    const progressBox = inProgress ? `<div class="review-progress" role="status"><span class="review-progress-dot" aria-hidden="true"></span><div><h3>Your review is in progress</h3><p>Start reading now. Your agent's comments appear here and beside the code as it writes them, with a notice when one arrives, even on a file you already read. Explanations, test results and the finished walkthrough follow. Template previews and QA open once it is done.</p><p class="review-progress-count">${generated.length ? `${generated.length} comment${generated.length === 1 ? '' : 's'} so far` : 'No comments yet'}</p></div><button type="button" class="btn btn-sm btn-primary" data-start-reading>Start reading ${icon('arrow-right')}</button></div>` : '';
    const shows = ReviewTools.overviewShows(overviewChoice, description);
    return `<div class="overview-reading">${description ? overviewSwitch(shows) : ''}<header class="overview-intro">${ReviewTools.whereLine(snapshot, review, description || '')}<h1>${escape(shows === 'pr' && review.pull_request?.title || review.title)}</h1>${shows === 'pr' ? descriptionBlock() : summaryLead(review.summary)}${revisionLine}${renderUIChanges()}${progressBox}</header>${inProgress ? '' : renderVisualOptions()}${renderRiskRanking()}<section class="overview-comments" aria-label="Review comments"><h2>Review comments</h2>${empty}${clear}${feedback.findings.map(finding => findingCard(finding, review.findings.indexOf(finding))).join('')}${byWeight(current.filter(comment => !comment.resolved && !comment.author)).map(comment => commentCard(comment)).join('')}${byWeight(openEarlier).map(comment => commentCard(comment, true)).join('')}${failed.map(({flow,index}) => qaFlow(flow,index)).join('')}${pending ? `<p class="overview-status">${plural(pending, 'earlier finding')} ${pending === 1 ? 'was' : 'were'} not checked again after the code changed. Review details has ${pending === 1 ? 'it' : 'them'}.</p>` : ''}</section>${renderMyReview()}${fromGitHub.length ? `<section class="overview-comments overview-github" aria-label="From GitHub"><h2>From GitHub</h2>${fromGitHub.map(comment => commentCard(comment)).join('')}</section>` : ''}${renderEvidence()}${resolvedSection ? `<section class="overview-settled" aria-label="Settled comments">${resolvedSection}</section>` : ''}</div>`;
  }

  // On a phone the bar at the bottom has no pager, so a step ends with the way to the next one.
  // A step ends with how much of it is reviewed and the way on: back, and the next step by its name.
  // After the last step of what is read, the way on: the files left in that scope, then those left in
  // the PR. The bar and the step's end both lead there, so the last step is never a dead end.
  function afterLastStep() {
    const scope = scopeNow();
    const reading = focusOrder.map(entry => files.get(entry.file));
    const first = list => reading.find(file => list.includes(file)) || list[0];
    const {left} = needYou();
    if (!focusMode && scope !== 'branch') {
      const update = scopeFiles(scope);
      const open = update.filter(file => !fileViewed(file));
      if (open.length) return {scope, file: first(open), label: 'Next file left →'};
      const rest = left.filter(file => !update.includes(file));
      return {scope: 'branch', file: rest.length ? first(rest) : null, count: rest.length, read: update.length, from: scope,
        label: rest.length ? `${rest.length} left in the ${scopeTitle('branch')} →` : ''};
    }
    return left.length ? {scope: 'branch', file: first(left), label: 'Next file left →'} : null;
  }
  function goAfterLastStep() {
    const after = afterLastStep();
    if (!after?.file) return;
    state.scope = after.scope;
    const diff = stepDiff();
    const owns = layer => layer.items.some(item => item.file === after.file.id);
    navigateFile(layers.find(layer => owns(layer) && (!diff || layer.items.some(item => item.file === after.file.id && stepHolds(layer, item, diff)))) || layers.find(owns), after.file.id);
  }
  // Having read all of Last update (or Not committed), the last step says so, and what the PR still holds.
  function scopeReadHTML(after) {
    const whole = after.from === 'last' ? `revision ${escape(review.history.revision)} changed` : 'not committed';
    const what = after.read === 1 ? `The one file ${whole} is` : `All ${after.read} files ${whole} are`;
    const rest = after.count ? ` The ${scopeTitle('branch')} still has ${plural(after.count, 'file')} that ${after.count === 1 ? 'needs' : 'need'} you: ${after.from === 'last' ? "they didn't change in this update" : 'none of them has changes not committed'}.` : ` Nothing else in the ${scopeTitle('branch')} needs you.`;
    return `<section class="step-after"><h2>${after.from === 'last' ? "You've read the last update" : "You've read what is not committed"}</h2><p>${what} reviewed.${rest}</p></section>`;
  }
  const stepEnd = (layer, index) => {
    const next = layers.slice(index + 1).find(inScope);
    const after = next ? null : afterLastStep();
    // The buttons say where they go in a word; the step's title is in their tip.
    const previous = layers.slice(0, index).reverse().find(inScope);
    const back = index === 0 ? (embedded ? '' : `<button class="btn btn-sm btn-ghost" data-step-by="-1">← Overview</button>`)
      : `<button class="btn btn-sm btn-ghost" data-step-by="-1"${previous ? ` data-tip="${escape(previous.title)}" aria-label="Previous step: ${escape(previous.title)}"` : ''}>← Previous step</button>`;
    const on = next ? `<button class="btn btn-sm btn-primary" data-step-by="1" data-tip="${escape(next.title)}" aria-label="Next step: ${escape(next.title)}">Next step →</button>`
      : after?.file ? `<button class="btn btn-sm btn-primary" data-after-steps>${after.from ? `Read the ${after.count} in the ${scopeTitle('branch')} →` : escape(after.label)}</button>` : '';
    return `<footer class="step-end">${after?.from ? scopeReadHTML(after) : ''}<span class="step-progress">${progressText(progress(layer.items))} in this step</span>${back}${on}</footer>`;
  };
  function renderStep(layer) {
    const index = layers.indexOf(layer);
    // Why the group's files belong together opens its first step, after what the step itself does.
    const why = layer.summary && layer.group.summary && layers.find(other => other.group === layer.group) === layer ? ReviewTools.markdown(layer.group.summary) : '';
    const checks = layer.checks?.length ? `<div class="step-checks"><h2>What to check</h2>${bulletList(layer.checks)}</div>` : '';
    const diff = stepDiff();
    const shown = scopedLayer(layer);
    guideStops = new Map(stepStops(layer).flatMap(entry => entry.stops.map(stop => [stopKey(entry.file.path, stop.hunk), stop.n])));
    scopedStep = diff ? {layer, diff} : null;
    const body = renderWalkthroughFiles(shown);
    guideStops = null; scopedStep = null;
    return `<div class="step-overview"><div class="page-intro"><div class="eyebrow">${review.history ? `${escape(scopeTitle(scopeNow()))} · ` : ''}${escape(titleWithoutNumber(layer.group.title))} · Step ${stepSequence().indexOf(layer) + 1} of ${stepSequence().length}</div><h1>${escape(layer.title)}</h1><div class="lead">${ReviewTools.markdown(layer.summary || layer.group.summary)}${why}</div>${pictures({step: layer.title}, embedded)}${checks}</div></div>${flow(layer.flow)}${body}${stepEnd(shown, index)}`;
  }

  // What this revision changed since the one before, one file at a time like file by file: the
  // file whole, with this revision's changes marked and a pager between them. A comment whose lines
  // it changed is shown under the file with the code it was written on, so the two can be read together.
  function renderSince() {
    const sinceView = diffView(state.view);
    const uncommitted = state.view === 'uncommitted';
    const words = uncommitted ? {joined: 'New since the commit', left: 'Deleted since the commit'} : {joined: 'New in the change', left: 'Back as the base has it'};
    const sides = uncommitted ? ['the last commit', 'your checkout'] : [`revision ${sinceView.revision}`, `revision ${review.history.revision}`];
    const count = sinceView.files.length;
    sinceIndex = Math.max(0, Math.min(count - 1, sinceIndex));
    const file = sinceView.files[sinceIndex];
    const full = file.source ? wholeFile(file) : null;
    // Lines outside the changed sections take comments too, by their line in the file as it is now.
    full?.forEach(hunk => { hunk.since = true; });
    const rows = file.hunks.flatMap(hunk => hunk.rows.unified);
    const gone = uncommitted ? [] : comments.filter(comment => comment.outdated?.revision === sinceView.revision && comment.outdated.path === file.path);
    const code = file.note ? `<p class="muted since-note">${escape(file.note)}</p>` : renderDiffTable(file, full || file.hunks, {}, layout, null, sides);
    const next = sinceView.files[sinceIndex + 1];
    const current = filesByPath.get(file.path);
    // A component's class and template switch here as in file by file, each to its own diff in this
    // scope; its template can be previewed here as in the branch.
    const component = current && layers.map(layer => components(layer).find(pair => pair.items.some(item => item.file === current.id))).find(Boolean);
    const members = component?.items.map(item => sinceView.files.findIndex(other => other.path === files.get(item.file).path));
    const componentLinks = members?.every(index => index >= 0) ? `<div class="focus-component"><span>${escape(component.name)}</span><div class="join" role="group" aria-label="${escape(component.name)} files">${component.items.map((item, at) => {
      const sibling = files.get(item.file);
      return `<button class="btn btn-sm join-item" data-diff="${state.view}" data-since-file="${members[at]}" aria-pressed="${sibling.id === current.id}" title="${escape(sibling.path)}" aria-label="Open ${escape(sibling.path)}">${sibling.path.endsWith('.rb') ? 'Ruby' : 'Template'}</button>`;
    }).join('')}</div></div>` : '';
    const reviewed = current ? `<label class="file-viewed"><input type="checkbox" class="checkbox checkbox-sm checkbox-primary" data-file-viewed="${current.id}" ${fileViewed(current) ? 'checked' : ''}> <span>${viewedLabel(fileViewed(current))}</span></label>` : '';
    return `<section class="focus-reader since-reader"><header class="focus-file-header"><div class="focus-meta"><span class="focus-group"><span class="crumb-number">${sinceIndex + 1}/${count}</span><span class="crumb-group">${escape(scopeName(state.view))}</span></span><div class="focus-file-actions" role="group" aria-label="Changed sections"><button class="icon-button" data-change-step="-1" disabled aria-label="Previous changed section" title="Previous changed section">${icon('chevron-left')}</button><span id="change-position">${file.hunks.length} changes</span><button class="icon-button" data-change-step="1" ${file.hunks.length ? '' : 'disabled'} aria-label="Next changed section" title="Next changed section">${icon('chevron-right')}</button><span class="file-actions-rule" aria-hidden="true"></span><button type="button" class="icon-button" data-file-menu="${escape(file.path)}" aria-haspopup="menu" aria-expanded="false" aria-label="Options for this file" title="Options for this file">${icon('ellipsis')}</button></div></div><div class="focus-identity"><div class="current-file"><code data-path-toggle>${ReviewTools.pathParts(file.path)}</code>${words[file.state] ? `<span class="badge neutral">${words[file.state]}</span>` : ''}<span class="badge success">+${rows.filter(line => line.kind === 'add').length}</span><span class="badge blocking">−${rows.filter(line => line.kind === 'del').length}</span></div>${componentLinks}${current ? previewToggle(current) + notVisualNote(current) : ''}<div class="focus-progress-actions">${reviewed}<button class="btn btn-sm btn-ghost phone-only" data-focus-prev ${sinceIndex === 0 ? 'disabled' : ''} aria-label="Previous file">${icon('arrow-left')}<span class="focus-step-label"> Previous</span></button><button class="btn btn-sm btn-ghost" data-focus-next aria-label="Next file" ${next ? '' : 'disabled'}><span class="focus-step-label">Next file </span>${icon('arrow-right')}</button><span class="focus-count phone-only">${sinceIndex + 1} of ${count}</span></div></div></header>${!full && !file.note ? '<p class="focus-unavailable">This revision did not save the whole file. Showing only what changed.</p>' : ''}${code}${gone.length ? `<section class="since-outdated"><h3>${plural(gone.length, 'comment')} on lines this revision changed</h3>${gone.map(comment => commentCard(comment, true)).join('')}</section>` : ''}<footer class="focus-end"><span>${next ? `Next: ${escape(next.path)}` : uncommitted ? 'End of what is not committed' : 'End of the last update'}</span><button class="btn btn-sm btn-ghost phone-only" data-focus-prev ${sinceIndex === 0 ? 'disabled' : ''}>← Previous</button><button class="btn btn-sm btn-primary" data-focus-next ${next ? '' : 'disabled'}>Next file →</button></footer></section>`;
  }
  // Reading the walkthrough, a scope's file opens in its step, read in that scope, at the file.
  function openInStep(path, view) {
    const file = filesByPath.get(path);
    const diff = diffView(view);
    const holding = layer => layer.items.some(item => item.file === file.id && stepHolds(layer, item, diff));
    const layer = file && (layers.find(holding) || layers.find(layer => layer.items.some(item => item.file === file.id)));
    if (!layer) return false;
    state.scope = scopeOf(view);
    select(layer.id);
    document.querySelector(`#content [data-file="${file.id}"]`)?.scrollIntoView({block: 'start'});
    return true;
  }
  function sinceFile(index, view = diffReading() ? state.view : 'since') {
    document.body.classList.remove('navigation-open'); $('nav-toggle').setAttribute('aria-expanded', 'false');
    if (state.view !== view) history.replaceState(null, '', `#${view}`);
    state.view = view;
    state.scope = scopeOf(view) || scopeNow();
    state.navFile = null;
    sinceIndex = Math.max(0, Math.min(diffView(view).files.length - 1, index));
    selectedChange = null;
    clearSelection(); render(); $('content').scrollTo({top:0, behavior:'instant'}); revealFirstChange(); updateChangeNavigation();
  }

  function renderFiles() {
    const query = $('search').value.toLowerCase();
    const matching = snapshot.files.filter(file => file.path.toLowerCase().includes(query));
    const category = file => ReviewTools.category(file.path, review.file_categories || {});
    const present = ReviewTools.categories.filter(name => matching.some(file => category(file) === name));
    if (categoryFilter !== 'All' && !present.includes(categoryFilter)) categoryFilter = 'All';
    const descriptions = {'Design / UI':'Markup and styles. JavaScript and view-serving Ruby are reviewed under Frontend.', Frontend:'Browser behavior and view-supporting code, including JavaScript, helpers and presenters.', Backend:'Application behavior, business rules, database migrations and schemas.', Documentation:'Written guidance and reference material.', Tests:'Regression coverage, fixtures and test support.', Platform:'Deployment, CI, development configuration and build tooling.', Security:'Code explicitly concerned with access, trust or protection. Other categories can still affect security.', AI:'Agent instructions, skills and prompts.', Other:'Files outside the usual code categories.'};
    return `<div class="page-intro"><div class="eyebrow">Explore by responsibility</div><h1>All changes</h1><p class="lead">Review the complete diffs together, with files grouped by the work they do.</p><p class="muted">Select a line number to comment. These categories organize the code; they do not indicate that a change is safe to skip.</p></div><div class="category-filters" role="group" aria-label="Change category">${['All', ...present].map(name => `<button class="btn btn-sm ${categoryFilter === name ? 'btn-primary' : 'btn-ghost'}" data-category="${escape(name)}" aria-pressed="${categoryFilter === name}">${escape(name)} <span>${name === 'All' ? matching.length : matching.filter(file => category(file) === name).length}</span></button>`).join('')}</div>${present.filter(name => categoryFilter === 'All' || name === categoryFilter).map(name => `<section class="category-section"><div class="category-heading"><h2>${escape(name)}</h2><p>${descriptions[name]}</p></div>${matching.filter(file => category(file) === name).map(file => {
      const items = layers.flatMap(layer => layer.items).filter(item => item.file === file.id);
      const summaries = Object.assign({}, ...items.map(item => item.summaries || {}));
      return renderFile({file:file.id, summary:items.map(item => item.summary).filter(Boolean).join(' '), summaries});
    }).join('')}</section>`).join('') || '<p class="empty-state">No matching files.</p>'}`;
  }

  // The whole file as hunks, its unchanged lines between the changed ones, highlighted as one text.
  // null when the source was not captured or does not match the diff.
  function wholeFile(file) {
    if (!fullContextCache.has(file.id)) {
      try { fullContextCache.set(file.id, ReviewTools.fullFileHunks(file)); }
      catch { fullContextCache.set(file.id, null); }
    }
    const full = fullContextCache.get(file.id);
    if (full && !fullContextCache.has(`${file.id}:highlighted`)) {
      const colored = {};
      ['old', 'new'].forEach(side => {
        const lines = file.source[side] === '' ? [] : file.source[side].replace(/\n$/, '').split('\n').map(text => ({text}));
        colored[side] = new Map(highlightedLines(lines, language(file.path)).map((text, i) => [i + 1, text]));
      });
      full.forEach(hunk => highlightCache.set(hunk.id, colored));
      fullContextCache.set(`${file.id}:highlighted`, true);
    }
    return full;
  }

  function renderFocus() {
    const entry = focusOrder[focusIndex];
    if (!entry) return '<p>No files in this review.</p>';
    const file = files.get(entry.file);
    const component = components(entry.layer).find(pair => pair.items.some(item => item.file === file.id));
    const componentLinks = component ? `<div class="focus-component"><span>${escape(component.name)}</span><div class="join" role="group" aria-label="${escape(component.name)} files">${component.items.map(item => {
      const sibling = files.get(item.file);
      return `<button class="btn btn-sm join-item" data-focus-component-file="${sibling.id}" aria-pressed="${sibling.id === file.id}" title="${escape(sibling.path)}" aria-label="Open ${escape(sibling.path)}">${sibling.path.endsWith('.rb') ? 'Ruby' : 'Template'}</button>`;
    }).join('')}</div></div>` : '';
    const items = layers.flatMap(layer => layer.items).filter(item => item.file === file.id);
    const summaries = Object.assign({}, ...items.map(item => item.summaries || {}));
    const full = wholeFile(file);
    const groupNumber = review.groups.indexOf(entry.layer.group) + 1;
    const stepTitle = entry.layer.title === entry.layer.group.title ? '' : `<span class="crumb-sep" aria-hidden="true">›</span><span class="crumb-step">${escape(entry.layer.title)}</span>`;
    return `<section class="focus-reader"><header class="focus-file-header"><div class="focus-meta"><span class="focus-group" title="${escape(`Group ${groupNumber} of ${review.groups.length}: ${entry.layer.group.title}`)}"><span class="crumb-number">${groupNumber}/${review.groups.length}</span><span class="crumb-group">${escape(titleWithoutNumber(entry.layer.group.title))}</span>${stepTitle}</span><div class="focus-file-actions" role="group" aria-label="Changed sections"><button class="icon-button" data-change-step="-1" disabled aria-label="Previous changed section" title="Previous changed section">${icon('chevron-left')}</button><span id="change-position">${file.hunks.length} changes</span><button class="icon-button" data-change-step="1" ${file.hunks.length ? '' : 'disabled'} aria-label="Next changed section" title="Next changed section">${icon('chevron-right')}</button><span class="file-actions-rule" aria-hidden="true"></span><button type="button" class="icon-button" data-file-menu="${escape(file.path)}" aria-haspopup="menu" aria-expanded="false" aria-label="Options for this file" title="Options for this file">${icon('ellipsis')}</button></div></div><div class="focus-identity"><div class="current-file"><code data-path-toggle>${ReviewTools.pathParts(file.path)}</code><button class="icon-button copy-file-path" data-copy-file title="Copy the full relative file path" aria-label="Copy file path">${icon('copy')}</button>${viewedToggle(file)}${needMark(file, true)}</div>${componentLinks}${previewToggle(file)}${notVisualNote(file)}<div class="focus-progress-actions"><label class="file-viewed"><input type="checkbox" class="checkbox checkbox-sm checkbox-primary" data-file-viewed="${file.id}" ${fileViewed(file) ? 'checked' : ''}> <span>${viewedLabel(fileViewed(file))}</span></label><button class="btn btn-sm btn-ghost phone-only" data-focus-prev ${focusIndex === 0 ? 'disabled' : ''} aria-label="Previous file">${icon('arrow-left')}<span class="focus-step-label"> Previous</span></button><button class="btn btn-sm btn-ghost" data-focus-next aria-label="Next file" ${focusIndex + 1 === focusOrder.length ? 'disabled' : ''}><span class="focus-step-label">Next file </span>${icon('arrow-right')}</button><span class="focus-count phone-only">${focusIndex + 1} of ${focusOrder.length}</span></div></div></header>${!full ? '<p class="focus-unavailable">Full source was not captured or exceeds the text limit. Showing the saved diff; no current working files have been substituted.</p>' : ''}${(() => { const code = file.hunks.length || full?.length ? renderDiffTable(file, full || file.hunks, summaries) : `<pre>${escape(file.note || file.patch || 'No text diff available.')}</pre>`; return code; })()}<footer class="focus-end"><span>${focusIndex + 1 === focusOrder.length ? 'End of the review' : `Next: ${escape(files.get(focusOrder[focusIndex + 1].file).path)}`}</span><button class="btn btn-sm btn-ghost phone-only" data-focus-prev ${focusIndex === 0 ? 'disabled' : ''}>← Previous</button><button class="btn btn-sm btn-primary" data-focus-next ${focusIndex + 1 === focusOrder.length ? 'disabled' : ''}>Next file →</button></footer></section>`;
  }
  function focusFile(index) {
    document.body.classList.remove('navigation-open'); $('nav-toggle').setAttribute('aria-expanded', 'false');
    focusIndex = Math.max(0, Math.min(focusOrder.length - 1, index));
    state.navFile = focusOrder[focusIndex]?.file;
    if (focusOrder[focusIndex]) {
      state.view = focusOrder[focusIndex].layer.id;
      history.replaceState(null, '', `#${state.view}`);
      activateComponentFile(focusOrder[focusIndex].layer, focusOrder[focusIndex].file);
    }
    selectedChange = null;
    clearSelection(); render(); $('content').scrollTo({top:0, behavior:'instant'}); revealFirstChange(); updateChangeNavigation();
    persist();
  }
  // Full source can open with its first change below the fold; land on it like the Next section arrow does.
  function revealFirstChange() {
    if (!pagedReading()) return;
    const first = $('content').querySelector('.change-anchor');
    if (!first) return;
    const inner = getComputedStyle($('content')).overflowY !== 'visible';
    const visibleBottom = inner ? $('content').getBoundingClientRect().bottom : window.innerHeight;
    if (first.getBoundingClientRect().top > visibleBottom - 80) selectChangedSection(first);
  }
  function changedSectionPosition() {
    const headings = [...$('content').querySelectorAll('.change-anchor')];
    const top = document.querySelector('.focus-file-header')?.getBoundingClientRect().bottom + 8;
    let current = headings.length ? 0 : -1;
    // With the keyboard on a line that is on screen, the section is the one that line is in.
    const box = $('content').getBoundingClientRect();
    const line = pane === 'main' && cursorRow?.isConnected ? cursorRow.getBoundingClientRect() : null;
    if (line && (glides.has($('content')) || line.bottom > box.top && line.top < box.bottom)) { // on screen, or on its way there
      headings.forEach((node, index) => { if (node === cursorRow || node.compareDocumentPosition(cursorRow) & Node.DOCUMENT_POSITION_FOLLOWING) current = index; });
      return {headings, top, current};
    }
    headings.forEach((node, index) => { if (node.getBoundingClientRect().top <= top + 4) current = index; });
    if (selectedChange?.file === readingKey() && Math.abs(reviewScrollTop() - selectedChange.scrollTop) < 2) {
      const selected = headings.findIndex(node => node.id === selectedChange.id);
      if (selected >= 0) current = selected;
    } else selectedChange = null;
    return {headings, top, current};
  }
  function jumpChangedSection(delta) {
    const {headings, current} = changedSectionPosition();
    selectChangedSection(headings[current + delta]);
  }
  // [ and ]: the previous and next changed section. File by file has its own pager and header to
  // clear; in a walkthrough step the sections of all its files follow one another down the page.
  function jumpSection(delta) {
    const content = $('content');
    const anchors = [...content.querySelectorAll('.change-anchor, .range-heading')].filter(node => !node.checkVisibility || node.checkVisibility());
    // A section's first line of code: the anchor itself, or the line under a range's heading.
    const firstLine = anchor => { let row = anchor; while (row && !isRow(row)) row = row.nextElementSibling; return row; };
    const here = cursor();
    let current = -1;
    if (here) anchors.forEach((node, index) => { if (firstLine(node) === here || node.compareDocumentPosition(here) & Node.DOCUMENT_POSITION_FOLLOWING) current = index; });
    else { const line = content.getBoundingClientRect().top + 72; anchors.forEach((node, index) => { if (node.getBoundingClientRect().top <= line + 4) current = index; }); }
    // Back, from inside a section, is first to that section's start.
    const inside = delta < 0 && here && anchors[current] && firstLine(anchors[current]) !== here;
    const row = firstLine(anchors[inside ? current : current + delta]);
    if (!row) return;
    setCursor(row, 'third');
    selectedChange = null;
    updateChangeNavigation();
  }
  function reviewScrollTop() {
    return getComputedStyle($('content')).overflowY === 'visible' ? window.scrollY : $('content').scrollTop;
  }
  // Where reading starts in the viewport: under the file's header while it is pinned, else at the
  // top of what scrolls (on a phone the header scrolls away with the page).
  function readingTop() {
    const header = document.querySelector('.focus-file-header');
    const floor = getComputedStyle($('content')).overflowY === 'visible' ? 0 : $('content').getBoundingClientRect().top;
    return header && getComputedStyle(header).position !== 'static' ? Math.max(floor, header.getBoundingClientRect().bottom) : floor;
  }
  function selectChangedSection(target) {
    if (!target) return;
    // First pin the header, then correct for its final position. Use instant
    // scrolling so a second click never observes an unfinished animation.
    for (let pass = 0; pass < 2; pass++) {
      const top = readingTop();
      const delta = target.getBoundingClientRect().top - top;
      if (getComputedStyle($('content')).overflowY === 'visible') window.scrollTo({top:window.scrollY + delta, behavior:'instant'});
      else $('content').scrollTo({top:$('content').scrollTop + delta, behavior:'instant'});
    }
    selectedChange = {file:readingKey(), id:target.id, scrollTop:reviewScrollTop()};
    updateChangeNavigation();
  }
  function updateChangeNavigation() {
    if (!pagedReading()) return;
    const {headings, current} = changedSectionPosition();
    $('content').querySelectorAll('.code-row.is-current-change').forEach(row => row.classList.remove('is-current-change'));
    for (let row = headings[current]; row?.classList.contains('code-row') && row.querySelector('td.code.add, td.code.del'); row = row.nextElementSibling) {
      row.classList.add('is-current-change');
    }
    const label = $('change-position');
    if (!label) return;
    label.textContent = current < 0 ? `${headings.length} changed sections` : `Section ${current + 1} of ${headings.length}`;
    const previous = document.querySelector('[data-change-step="-1"]');
    const next = document.querySelector('[data-change-step="1"]');
    if (previous) previous.disabled = current <= 0;
    if (next) next.disabled = current >= headings.length - 1;
  }
  $('content').addEventListener('scroll', updateChangeNavigation, {passive:true});
  // The bar and the Overview's panel float over the page but sit outside it, so a wheel over them
  // would scroll nothing. It scrolls the page, unless what is under it scrolls that way itself.
  document.querySelector('.review-area').addEventListener('wheel', event => {
    const page = $('content');
    if (event.ctrlKey || page.contains(event.target) || !event.deltaY) return;
    for (let box = event.target; box && box !== event.currentTarget; box = box.parentElement) {
      if (!/auto|scroll/.test(getComputedStyle(box).overflowY) || box.scrollHeight <= box.clientHeight) continue;
      if (event.deltaY < 0 ? box.scrollTop > 0 : box.scrollTop + box.clientHeight < box.scrollHeight - 1) return;
    }
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? page.clientHeight : 1;
    page.scrollBy({top: event.deltaY * unit, behavior: 'instant'});
  }, {passive:true});
  // In a walkthrough step the files scroll past together, so the sidebar follows: it marks the file
  // whose diff has reached the upper part of the reading area, and keeps that entry in sight.
  let followFrame = 0;
  // The stop being read: marked in the list (kept in sight there) and named in the page's toolbar.
  function markStop(stop) {
    stopAt = stop;
    document.querySelectorAll('#navigation [data-stop-link]').forEach(button => button.setAttribute('aria-current', Number(button.dataset.stopLink) === stop ? 'location' : 'false'));
    document.querySelector(`#navigation [data-stop-link="${stop}"]`)?.scrollIntoView({block:'nearest'});
    updatePageBar();
  }
  // The toolbar over a walkthrough step: once its title has scrolled away, the step and the file being
  // read; and which stop of how many. Elsewhere it holds only the panels' icons.
  function updatePageBar() {
    const content = $('content');
    const layer = !fileReadingActive() && layers.find(layer => layer.id === state.view);
    const intro = layer && content.querySelector('.page-intro');
    const away = intro && intro.getBoundingClientRect().bottom < content.getBoundingClientRect().top;
    const file = away && state.navFile && files.get(state.navFile);
    const where = file ? `${escape(layer.title)} · <code>${escape(file.path)}</code>` : '';
    if ($('page-where').innerHTML !== where) $('page-where').innerHTML = where;
    const count = layer ? content.querySelectorAll('tr[data-stop]').length : 0;
    $('page-stop').textContent = count && stopAt ? `Stop ${stopAt} of ${count}` : '';
    $('page-bar').classList.toggle('is-scrolled', reviewScrollTop() > 0);
  }
  // A stop pressed in the list: its file unfolds (or, in a component, its tab opens) and the page goes to its note.
  function goToStop(stop) {
    const find = () => $('content').querySelector(`tr[data-stop="${stop}"]`);
    let row = find();
    if (!row) return;
    if (row.closest('[role="tabpanel"]')?.hidden) { navigateFile(layers.find(layer => layer.id === state.view), row.closest('.file-card').dataset.file); row = find(); }
    const card = row.closest('.file-card');
    if (card && !card.open) { card.open = true; state.fileOpen[files.get(card.dataset.file).path] = true; persist(); }
    // Its note goes to the top, under the file's pinned name.
    const pinned = card?.querySelector('summary');
    const top = $('content').scrollTop + row.getBoundingClientRect().top - $('content').getBoundingClientRect().top - (pinned ? pinned.getBoundingClientRect().height : 0) - 8;
    $('content').scrollTo({top: Math.max(0, top), behavior: 'instant'});
    markStop(stop);
  }
  function followReading() {
    if (followFrame || fileReadingActive() || !layers.some(layer => layer.id === state.view)) { updatePageBar(); return; }
    followFrame = setTimeout(() => {
      followFrame = 0;
      const content = $('content');
      const box = content.getBoundingClientRect();
      const line = box.top + box.height * 0.3;
      const shown = node => node.checkVisibility ? node.checkVisibility() : node.getClientRects().length;
      // The stop is the last note to reach the reading line; at the page's end, the last one in sight.
      const stops = [...content.querySelectorAll('tr[data-stop]')].filter(shown);
      const atEnd = content.scrollHeight - content.scrollTop - content.clientHeight < 4;
      const reachedStop = (atEnd ? stops.filter(row => row.getBoundingClientRect().top < box.bottom) : stops.filter(row => row.getBoundingClientRect().top <= line)).at(-1) || stops[0];
      const stop = reachedStop ? Number(reachedStop.dataset.stop) : null;
      if (stop !== stopAt) markStop(stop); else updatePageBar();
      // A file folded away inside a closed group has no box; it is not being read.
      const reached = [...content.querySelectorAll('.file-card[data-file]')].filter(card => shown(card) && card.getBoundingClientRect().top <= line);
      const id = reached.length ? reached[reached.length - 1].dataset.file : null;
      if (id === (state.navFile || null)) return;
      state.navFile = id;
      const here = button => button.dataset.fileLink === id && button.dataset.fileLayer === state.view;
      document.querySelectorAll('#navigation [data-file-link]').forEach(button => button.setAttribute('aria-current', here(button) ? 'location' : 'false'));
      document.querySelectorAll('#navigation .nav-component').forEach(item => {
        const current = [...item.querySelectorAll('[data-file-link]')].some(here);
        item.classList.toggle('is-current', current);
        item.querySelector('.nav-component-title')?.setAttribute('aria-current', current ? 'location' : 'false');
      });
      [...document.querySelectorAll('#navigation [data-file-link]')].find(here)?.scrollIntoView({block:'nearest'});
      document.querySelector(`#navigation [data-stop-link="${stopAt}"]`)?.scrollIntoView({block:'nearest'});
      updatePageBar();
    }, 80);
  }
  $('content').addEventListener('scroll', followReading, {passive:true});
  document.body.dataset.pane = pane;
  // Esc in a text leaves the text, not what the text is in: the keyboard goes to the composer, the
  // dialog or the conversation around it, where Space, S and I work, and a second Esc closes it.
  // While the keyboard is in a text the page says so (a theme may show the mode).
  const textField = node => node?.tagName === 'TEXTAREA' || (node?.tagName === 'INPUT' && !/^(checkbox|radio|range|button|submit)$/.test(node.type));
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !(textField(event.target) || event.target.tagName === 'SELECT') || event.target.id === 'search') return;
    const around = event.target.closest('#inline-composer, dialog, [popover], #dcr-presence-card, .dcr-detail, .popover-comment, .dcr-thread');
    if (!around) return;
    event.preventDefault(); event.stopPropagation();
    if (!around.hasAttribute('tabindex')) around.setAttribute('tabindex', '-1');
    around.focus({preventScroll:true});
  }, true);
  document.addEventListener('focusin', event => { if (textField(event.target)) document.body.dataset.editing = ''; });
  document.addEventListener('focusout', event => { if (textField(event.target)) delete document.body.dataset.editing; });
  // Esc in the search field gives the keyboard back, so the other keys work again: to what Enter
  // opened, else to the sidebar. Enter goes through what was found.
  $('search').addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.target.blur(); setPane(searchAt ? 'main' : 'nav'); }
    else if (event.key === 'Enter') { event.preventDefault(); stepSearch(event.shiftKey ? -1 : 1); }
  });
  document.addEventListener('pointerdown', event => {
    if (leader && !event.target.closest?.('#leader-menu')) endLeader();
    if (hints) endHints();
    if (resizing) setResizing(false);
    const row = event.target.closest?.('#content tr.code-row');
    if (row) setCursor(row, false);
    if (event.target.closest?.('.ledger')) setPane('ledger', false);
    else if (event.target.closest?.('.sidebar')) setPane('nav', false);
    else if (event.target.closest?.('.review-area')) setPane('main', false);
  });
  window.addEventListener('scroll', updateChangeNavigation, {passive:true});
  function setFontSize(size) {
    state.codeFontSize = Math.max(10, Math.min(20, Number(size) || 12));
    document.body.style.setProperty('--code-font-size', `${state.codeFontSize}px`);
    document.body.style.setProperty('--code-line-height', `${Math.round(state.codeFontSize * 1.8)}px`);
    $('font-size').textContent = `${state.codeFontSize}px`;
    $('font-smaller').disabled = state.codeFontSize === 10;
    $('font-larger').disabled = state.codeFontSize === 20;
    persist(); schedulePosition();
  }
  // --- Your review: what you have said so far, and focus mode -------------------------------
  // Your review is a column beside the page from 1400px; narrower, it slides over the page.
  const ledgerWide = () => matchMedia('(min-width: 1400px)').matches;
  // Where it slides over the page, it opens for this visit only: a choice made on a wide screen
  // (and kept with your progress) must not cover the page on a tablet.
  let ledgerOverOpen = false;
  matchMedia('(min-width: 1400px)').addEventListener?.('change', () => renderLedger());
  function ledgerEntries() {
    return comments.filter(comment => comment.personal).map(comment => {
      const found = comment.general ? null : ReviewTools.anchor(snapshot, comment);
      const was = ReviewTools.outdatedWhere(comment);
      return {id:comment.id, path:found?.file.path || was?.path || 'General', resolved:comment.resolved, subject:comment.subject, title:comment.title, at:comment.at || '',
              where:was ? `Outdated · ${was.lines}` : comment.general ? 'General comment' : `${comment.side === 'new' ? 'After' : 'Before'} L${comment.start}${comment.end !== comment.start ? `–${comment.end}` : ''}`};
    });
  }
  // Open by choice; until you choose, open on a wide screen once there is something to show. Never
  // on the Overview, which lists the comments itself (ReviewTools.ledgerOpen).
  // Beside an agent's thread (?embed) Your review is the third pill and takes the whole panel.
  let embedReview = false;
  const ledgerOpen = () => embedded ? embedReview : ReviewTools.ledgerOpen({view: state.view, wide: ledgerWide(), zen: !!document.body.classList.contains?.('zen'),
    chosen: state.ledgerOpen, overOpen: ledgerOverOpen, filled: ledgerEntries().length > 0 || personalNotes().length > 0});
  function renderLedger() {
    const entries = ledgerEntries();
    const notes = personalNotes();
    const open = ledgerOpen();
    document.body.classList.toggle('ledger-open', open);
    $('ledger').hidden = !open;
    $('ledger-toggle').setAttribute('aria-expanded', open);
    const waiting = entries.filter(entry => !entry.resolved).length + notes.length;
    $('ledger-count').hidden = !waiting;
    $('ledger-count').textContent = waiting;
    $('ledger-toggle').setAttribute('aria-label', open ? 'Hide your review' : `Show your review${waiting ? `, ${plural(waiting, 'item')}` : ''}`);
    if (embedded && !$('embed-bar').hidden) renderEmbed(); // the Review pill's count
    if (!open) return;
    // One list, in the order things were said: your comments here, and on the served page the
    // conversations you joined and the comments on GitHub, each row drawn the same way (ledgerRow).
    const ordered = entries.map((entry, index) => [entry, index]).sort(([a, i], [b, j]) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0) || i - j).map(([entry]) => entry);

    const row = entry => {
      const comment = comments.find(item => item.id === entry.id);
      const go = entry.path === 'General' || !entry.path || !comment?.start ? null : {path: entry.path, where: entry.where};
      return UI.LedgerRow({id: entry.id, data: {at: entry.at, state: entry.resolved ? 'resolved' : 'draft'}, place: ReviewTools.ledgerPlace(entry.id, entry.path === 'General' ? '' : entry.path, entry.where),
        face: youAvatar(), by: ReviewTools.ledgerBy(youName(), entry.at, 'you-name'), subject: escape(entry.title || shortTitle(entry.subject)), subjectTitle: entry.subject, go,
        meta: `${ghBadgeSlot(comment || {})}<button type="button" data-resolve="${escape(entry.id)}">${entry.resolved ? 'Reopen' : 'Resolve'}</button><button type="button" data-copy="${escape(entry.id)}">Copy for LLMs</button>`});
    };
    const byFile = ordered.length ? `<section class="ledger-group ledger-thread"><ul class="ledger-list" data-ledger-list>${ordered.map(row).join('')}</ul></section>` : '';
    const stepNotes = notes.length ? `<section class="ledger-group"><h3>Step notes</h3><ul class="ledger-list">${notes.map(note => `<li class="ledger-item" data-state="draft"><button type="button" class="ledger-jump" data-ledger-step="${escape(note.id)}"><span class="ledger-where">${escape(note.title)}</span><span class="ledger-subject">${escape(note.text)}</span></button></li>`).join('')}</ul></section>` : '';
    const empty = !entries.length && !notes.length ? '<p class="ledger-note">Select lines in a diff and write a comment. What you say, and what your agent answers, collects here.</p>' : '';
    const previews = previewsPossible ? `<section class="ledger-previews"><strong>Template previews</strong><p data-preview-summary>${previewSummary(lifecycle())}</p><button type="button" class="btn btn-sm btn-soft" data-open-previews>Open previews</button></section>` : '';
    $('ledger-body').innerHTML = `${empty}${byFile}${stepNotes}${previews}`;
    $('ledger-footer').dataset.base = entries.length || notes.length ? '1' : '';
    if (!$('ledger-footer').querySelector('[data-live-footer]')) $('ledger-footer').innerHTML = entries.length || notes.length ? '<button type="button" class="btn btn-sm btn-soft" data-open-send>Review and copy</button>' : '';
  }
  // Review and send: look over what you wrote, tick what goes out, then copy it for an LLM or,
  // in a served review, send it to your agent.
  const sendRows = () => comments.filter(comment => comment.personal && !comment.resolved);
  const sendChecked = () => [...$('send-list').querySelectorAll('input:checked')].map(input => comments.find(comment => comment.id === input.value)).filter(Boolean);
  function updateSendCount() {
    const count = sendChecked().length;
    $('send-copy').textContent = count ? `Copy ${count === 1 ? '1 comment' : `${count} comments`} for LLMs` : 'Copy for LLMs';
    $('send-copy').disabled = !count;
    $('send-dialog').dispatchEvent(new CustomEvent('send-selection', {detail:{ids:sendChecked().map(comment => comment.id)}}));
  }
  function openSendDialog() {
    const rows = sendRows();
    $('send-list').innerHTML = rows.length ? rows.map(comment => {
      const found = comment.general ? null : ReviewTools.anchor(snapshot, comment);
      const where = comment.general ? 'General comment' : pathFit(found?.file.path || '', ` · ${comment.side === 'new' ? 'After' : 'Before'} L${comment.start}${comment.end !== comment.start ? `–${comment.end}` : ''}`);
      return `<li><label><input type="checkbox" value="${escape(comment.id)}" checked><span class="send-text"><span class="send-where">${where}</span><span class="send-subject">${escape(comment.subject)}</span></span></label></li>`;
    }).join('') : '<li class="send-empty">Nothing to send yet. Select lines in a diff and write a comment.</li>';
    $('send-dialog').showModal();
    $('send-dialog').dispatchEvent(new CustomEvent('send-open'));
    updateSendCount();
    $('send-list').querySelector('input')?.focus();
  }
  $('send-list').addEventListener('change', updateSendCount);
  $('close-send').onclick = () => $('send-dialog').close();
  $('send-copy').onclick = async () => {
    const chosen = sendChecked();
    if (!chosen.length) return;
    $('send-dialog').close();
    await copyText(ReviewTools.reviewText(snapshot, chosen, [], review.qa));
  };

  function setLedger(open) {
    if (embedded) { embedReview = open; embedSheet = null; renderLedger(); renderEmbed(); queueBar(); return; }
    if (!ledgerWide() && !document.body.classList.contains?.('zen')) { ledgerOverOpen = open; renderLedger(); return; }
    state.ledgerOpen = open; persist(); renderLedger();
  }
  // Your review is as wide as you drag it: its left edge is a handle (arrow keys work too, and a
  // double click goes back to the default). The width is this browser's, for every review.
  const LEDGER_WIDTH = 'dynamic-review:ledger-width';
  const ledgerResize = $('ledger-resize');
  const ledgerLimits = () => {
    const wide = ledgerWide() && !document.body.classList.contains('zen');
    return [280, Math.max(280, Math.min(760, wide ? window.innerWidth - 640 : window.innerWidth * 0.92))];
  };
  function setLedgerWidth(width, save = true) {
    if (width == null) { document.documentElement.style.removeProperty('--ledger-w'); ledgerResize?.removeAttribute('aria-valuenow'); }
    else {
      const [least, most] = ledgerLimits();
      width = Math.round(Math.min(most, Math.max(least, width)));
      document.documentElement.style.setProperty('--ledger-w', `${width}px`);
      ledgerResize?.setAttribute('aria-valuenow', width);
    }
    if (save) try { width == null ? localStorage.removeItem(LEDGER_WIDTH) : localStorage.setItem(LEDGER_WIDTH, String(width)); } catch { /* this visit only */ }
  }
  try { const width = Number(localStorage.getItem(LEDGER_WIDTH)); if (width) setLedgerWidth(width, false); } catch { /* default width */ }
  // Resize mode, as in a terminal multiplexer: Ctrl+B is the prefix and opens its menu (Z on it is
  // focus mode, as a multiplexer zooms a pane), R on it goes in, H and L (or the arrows) move the edge, Enter or Esc leaves. The other keys wait.
  let resizing = false;
  const resizeTip = ledgerResize?.querySelector('.ledger-resize-tip');
  const dragTip = resizeTip?.innerHTML;
  function setResizing(on) {
    if (on === resizing || !ledgerResize) return;
    if (on && !ledgerOpen()) setLedger(true);
    resizing = on;
    if (on) document.body.dataset.resize = ''; else delete document.body.dataset.resize; // for a theme that shows the mode
    resizeTip.innerHTML = on ? '<kbd>h</kbd> <kbd>l</kbd> resize · <kbd>enter</kbd> done' : dragTip;
  }
  if (ledgerResize) {
    const [least, most] = ledgerLimits();
    ledgerResize.setAttribute('aria-valuemin', least);
    ledgerResize.setAttribute('aria-valuemax', Math.round(most));
    ledgerResize.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      ledgerResize.setPointerCapture(event.pointerId);
      document.body.classList.add('ledger-resizing');
      // The drag ends however the button comes up: on the edge, anywhere else, or unseen (the edge
      // lost the pointer, or the release went to another app), which the next move shows with no button held.
      const move = moved => moved.buttons & 1 ? setLedgerWidth(window.innerWidth - moved.clientX, false) : done();
      const ends = ['pointerup', 'pointercancel', 'lostpointercapture'];
      const done = () => {
        document.body.classList.remove('ledger-resizing');
        window.removeEventListener('pointermove', move, true);
        ends.forEach(end => window.removeEventListener(end, done, true));
        setLedgerWidth($('ledger').getBoundingClientRect().width);
      };
      window.addEventListener('pointermove', move, true);
      ends.forEach(end => window.addEventListener(end, done, true));
    });
    // The hint follows the pointer up and down the edge.
    ledgerResize.addEventListener('pointermove', event => { if (!document.body.classList.contains('ledger-resizing')) ledgerResize.style.setProperty('--tip-y', `${event.clientY - ledgerResize.getBoundingClientRect().top}px`); });
    ledgerResize.addEventListener('dblclick', () => setLedgerWidth(null));
    ledgerResize.addEventListener('keydown', event => {
      if (resizing) return; // resize mode has the keys
      const step = event.shiftKey ? 64 : 24;
      const now = $('ledger').getBoundingClientRect().width;
      if (event.key === 'ArrowLeft') setLedgerWidth(now + step);
      else if (event.key === 'ArrowRight') setLedgerWidth(now - step);
      else if (event.key === 'Home' || event.key === 'Escape') setLedgerWidth(null);
      else return;
      event.preventDefault();
    });
    window.addEventListener('resize', () => { const width = parseFloat(document.documentElement.style.getPropertyValue('--ledger-w')); if (width) setLedgerWidth(width, false); });
  }
  $('ledger-toggle').onclick = () => setLedger(!ledgerOpen());
  $('ledger-close').onclick = () => setLedger(false);
  // A row is one thing to open: a click on what was said opens its conversation when it has one (the
  // served review adds it), else its place in the code; the place line above it always goes to the code.
  function ledgerClick(event) {
    // The replies line has its own way in: it is in what was said, not a click on it.
    const said = !event.target.closest('[data-dcr-open]') && event.target.closest('.ledger-msg');
    if (said) { const item = said.closest('.ledger-item'); (item.querySelector('[data-dcr-open]') || item.querySelector('[data-ledger-jump]'))?.click(); return; }
    const jumpTo = event.target.closest('[data-ledger-jump]');
    if (jumpTo) rememberOverview();
    const stepTo = event.target.closest('[data-ledger-step]');
    if (!jumpTo && !stepTo) return;
    if (stepTo) select(stepTo.dataset.ledgerStep);
    else {
      const comment = comments.find(comment => comment.id === jumpTo.dataset.ledgerJump);
      if (!comment) return;
      if (comment.general) { select('overview'); $('my-review')?.scrollIntoView({block:'start', behavior:'instant'}); }
      else jump(comment.hunk, comment.id);
    }
    if (!ledgerWide() || document.body.classList.contains('zen')) setLedger(false);
  }

  function setZen(on) {
    if (on === document.body.classList.contains('zen')) return;
    if (on) {
      if (!focusMode) chooseReadingMode(true);
      if (!fileReadingActive()) focusFile(Math.max(0, focusIndex));
    }
    document.body.classList.toggle('zen', on);
    $('zen-exit').hidden = !on;
    if (on && pane === 'nav') setPane('main', false); // the sidebar is hidden, so its keys have nothing to act on
    if (on) $('zen-exit').focus({preventScroll:true}); else $('zen-toggle').focus({preventScroll:true});
    renderLedger();
  }
  $('zen-toggle').onclick = () => setZen(true);
  $('zen-exit').onclick = () => setZen(false);

  function render() {
    // Reading the walkthrough, a scope's file is read in its step (one outside the walkthrough keeps its diff).
    if (!focusMode && diffReading() && openInStep(readingFile()?.path, state.view)) return;
    // Embedded there is no Overview or All changes: the guide opens on a step, Files on a file.
    if (embedded && (state.view === 'overview' || state.view === 'files') && embedLand()) return;
    // A step that Last update (or Not committed) leaves alone, reached by a link or a reload, is read in the PR, not empty.
    const opened = !focusMode && layers.find(layer => layer.id === state.view);
    if (opened && scopeNow() !== 'branch' && !inScope(opened)) state.scope = 'branch';
    stopQASequence();
    closeComments();
    document.body.classList.toggle('reading-focus', pagedReading());
    $('focus').textContent = 'File by file';
    $('walkthrough').setAttribute('aria-pressed', !focusMode);
    $('focus').setAttribute('aria-pressed', focusMode);
    document.body.dataset.reading = focusMode ? 'file' : 'walkthrough'; // for a theme that draws a status line
    if (fileReadingActive() && focusOrder[focusIndex]) { state.navFile = focusOrder[focusIndex].file; state.view = focusOrder[focusIndex].layer.id; }
    stopAt = null;
    renderNavigation();
    persist();
    const layer = layers.find(layer => layer.id === state.view);
    $('position').textContent = layer ? stepPlace(layer) : state.view === 'files' ? 'All changes' : diffReading() ? scopeName(state.view) : 'Overview';
    document.body.dataset.position = $('position').textContent; // for a theme that draws a status line
    $('prev').disabled = !layer;
    $('next').disabled = !!layer && stepSequence().at(-1) === layer;
    ['unified','split'].forEach(mode => { $(mode).setAttribute('aria-pressed', layoutChoice === mode); });
    $('reading-hint').textContent = focusMode ? 'One file at a time, in walkthrough order. J and K move between files.' : 'Each step shows its files together under its explanation. J and K move between steps.';
    if (fileReadingActive()) {
      $('position').textContent = `File ${focusIndex + 1} of ${focusOrder.length}`;
      document.body.dataset.position = $('position').textContent;
      $('prev').disabled = focusIndex === 0; $('next').disabled = focusIndex === focusOrder.length - 1;
    }
    if (diffReading()) {
      $('prev').disabled = sinceIndex === 0; $('next').disabled = sinceIndex === diffView(state.view).files.length - 1;
    }
    // Overview and All changes are not in a sequence: there the pager is their name, with no arrows.
    $('prev').hidden = $('next').hidden = !layer && !pagedReading();
    $('prev').setAttribute('aria-label', pagedReading() ? 'Previous file' : 'Previous step');
    $('next').setAttribute('aria-label', pagedReading() ? 'Next file' : 'Next step');
    $('content').innerHTML = fileReadingActive() ? renderFocus() : layer ? renderStep(layer) : state.view === 'files' ? renderFiles() : diffReading() ? renderSince() : renderOverview();
    // The Overview has no Your review, nor its icons: for the stylesheets.
    document.body.classList.toggle('on-overview', state.view === 'overview');
    refreshVisualControls();
    renderLedger();
    hydratePreviews($('content'));
    fitDescription();
    paintSelection();
    requestAnimationFrame(updateChangeNavigation);
    requestAnimationFrame(followReading);
    if (embedded) renderEmbed();
  }

  // --- Embedded (?embed): the bar on top, the place and its list -----------------------------------
  const scopeView = scope => scope === 'last' ? 'since' : scope === 'uncommitted' ? 'uncommitted' : null;
  // Which changes are read: the guide's scope, or in Files the diff being read (the branch otherwise).
  const embedScope = () => focusMode ? scopeOf(state.view) || 'branch' : scopeNow();
  const embedScopes = () => [
    uncommittedView && {scope: 'uncommitted', label: 'Not committed', sub: 'Since the last commit', count: uncommittedView.files.length},
    {scope: 'branch', label: review.history?.origin_mode === 'pr' ? 'Pull request' : 'Branch', sub: 'Everything in this review', count: files.size},
    lastView && {scope: 'last', label: 'Last update', sub: `Revision ${review.history.revision}`, count: lastView.files.length}
  ].filter(Boolean);
  const groupOf = path => focusOrder.find(entry => files.get(entry.file)?.path === path)?.layer.group.title || 'Other changes';
  // The files of what is read, in the walkthrough's order, each with how to open it.
  function embedFiles() {
    const view = scopeView(embedScope());
    if (view) return diffView(view).files.map((file, index) => ({path: file.path, group: groupOf(file.path), current: state.view === view && index === sinceIndex, open: () => sinceFile(index, view)}));
    return focusOrder.map((entry, index) => ({path: files.get(entry.file).path, group: entry.layer.group.title, current: fileReadingActive() && index === focusIndex, open: () => focusFile(index)}));
  }
  const guideSteps = () => layers.filter(layer => inScope(layer));
  function embedLand() {
    const view = scopeView(scopeNow());
    if (focusMode && view) { sinceFile(0, view); return true; }
    if (focusMode) { if (!focusOrder.length) return false; const next = otherUnviewed(-1); focusFile(next >= 0 ? next : 0); return true; }
    const layer = guideSteps()[0] || layers[0];
    if (!layer) return false;
    select(layer.id);
    return true;
  }
  let embedSheet = null; // 'place' or 'scopes' while its list is open over the page
  let embedPicks = [];
  const pick = run => { embedPicks.push(run); return embedPicks.length - 1; };
  function renderEmbed() {
    embedPicks = [];
    const scope = embedScope(), scopes = embedScopes(), current = scopes.find(entry => entry.scope === scope) || scopes[0];
    const list = embedFiles(), done = list.filter(file => state.viewedFiles.includes(file.path)).length;
    let label = '', name = '', path = false;
    if (focusMode) {
      const at = list.findIndex(file => file.current);
      label = `${at + 1} of ${list.length}`; name = list[at]?.path.split('/').pop() || ''; path = true;
    } else {
      const steps = guideSteps(), layer = layers.find(other => other.id === state.view);
      label = `Step ${steps.indexOf(layer) + 1} of ${steps.length}`; name = layer?.title || '';
    }
    $('embed-bar').hidden = false;
    // Review, after Guide and Files: Your review across the panel, with how much of it is still open.
    const open = $('ledger-count').hidden ? '' : $('ledger-count').textContent;
    const modes = `<div class="embed-modes" role="group" aria-label="What to read"><button type="button" data-embed-mode="guide" aria-pressed="${!embedReview && !focusMode}">Guide</button><button type="button" data-embed-mode="files" aria-pressed="${!embedReview && focusMode}">Files</button>`
      + `<button type="button" data-embed-mode="review" aria-pressed="${embedReview}" aria-label="Your review${open ? `, ${open} open` : ''}">Review${open ? ` <span>${escape(open)}</span>` : ''}</button></div>`;
    const more = `<button type="button" class="embed-icon" data-embed-more aria-label="Everything else" title="Everything else (⌘K)">${icon('ellipsis')}</button>`;
    if (embedReview) {
      const exportable = document.querySelector('[data-dcr-export]');
      $('embed-bar').innerHTML = `<div class="embed-top">${modes}<span class="embed-fill"></span>${exportable ? `<button type="button" class="embed-icon is-quiet" data-embed-export aria-label="Export your review" title="Export: one offline file with your comments, the replies and any recordings">${icon('download')}</button>` : ''}${more}</div>`;
      $('embed-sheet').hidden = true;
      $('embed-sheet').innerHTML = '';
      return;
    }
    $('embed-bar').innerHTML = `<div class="embed-top">${modes}`
      + `<button type="button" class="embed-scope" data-embed-sheet="scopes" aria-haspopup="menu" aria-expanded="${embedSheet === 'scopes'}">${escape(current.label)} <span>${current.count}</span>${icon('chevron-down')}</button><span class="embed-fill"></span>`
      + `${more}</div>`
      + `<nav class="embed-where" aria-label="Where you are"><button type="button" class="embed-place" data-embed-sheet="place" aria-expanded="${embedSheet === 'place'}">${icon('layout-list')}<span class="embed-label">${escape(label)}</span><span class="embed-name${path ? ' is-path' : ''}">${escape(name)}</span>${icon(embedSheet === 'place' ? 'chevron-up' : 'chevron-down')}</button>`
      + `<button type="button" class="embed-icon" data-embed-step="-1" aria-label="${focusMode ? 'Previous file' : 'Previous step'}">${icon('chevron-left')}</button><button type="button" class="embed-icon" data-embed-step="1" aria-label="${focusMode ? 'Next file' : 'Next step'}">${icon('chevron-right')}</button></nav>`
      + `<div class="embed-progress" role="progressbar" aria-label="Files reviewed" aria-valuemin="0" aria-valuemax="${list.length}" aria-valuenow="${done}"><span style="width:${list.length ? Math.round(done / list.length * 100) : 0}%"></span></div>`;
    $('embed-sheet').hidden = !embedSheet;
    if (!embedSheet) { $('embed-sheet').innerHTML = ''; return; }
    const item = ({run, mark = '', text, sub = '', right = '', currentItem = false, isDone = false, mono = false}) => `<button type="button" role="menuitem" class="embed-item${isDone ? ' is-done' : ''}" data-embed-pick="${pick(run)}"${currentItem ? ' aria-current="true"' : ''}><span class="embed-mark">${mark}</span><span class="embed-text"><span${mono ? ' class="is-path"' : ''}>${escape(text)}</span>${sub ? `<small>${escape(sub)}</small>` : ''}</span><span class="embed-count">${escape(right)}</span></button>`;
    let body = '';
    if (embedSheet === 'scopes') body = scopes.map(entry => item({run: () => chooseEmbedScope(entry.scope), mark: entry.scope === scope ? icon('check') : '', text: entry.label, sub: entry.sub, right: String(entry.count), currentItem: entry.scope === scope})).join('');
    else if (focusMode) {
      const groups = [...new Set(list.map(file => file.group))];
      body = groups.map(group => `<h3>${escape(titleWithoutNumber(group))}</h3>${list.filter(file => file.group === group).map(file => {
        const seen = state.viewedFiles.includes(file.path);
        return item({run: file.open, mark: seen ? icon('check') : '', text: file.path.split('/').pop(), sub: file.path.split('/').slice(0, -1).join('/'), currentItem: file.current, isDone: seen, mono: true});
      }).join('')}`).join('');
    } else {
      const steps = guideSteps();
      const groups = [...new Set(steps.map(layer => layer.group))];
      body = groups.map(group => `<h3>${escape(titleWithoutNumber(group.title))}</h3>${steps.filter(layer => layer.group === group).map(layer => {
        const made = progress(scopedLayer(layer).items), finished = made.total > 0 && made.viewed === made.total;
        return item({run: () => select(layer.id), mark: finished ? icon('check') : String(steps.indexOf(layer) + 1), text: layer.title, right: `${made.viewed} / ${made.total}`, currentItem: layer.id === state.view, isDone: finished});
      }).join('')}`).join('');
    }
    $('embed-sheet').innerHTML = `<div class="embed-menu${embedSheet === 'scopes' ? ' is-narrow' : ''}" role="menu">${body}</div>`;
    $('embed-sheet').querySelector('[aria-current="true"]')?.scrollIntoView({block: 'nearest'});
  }
  function chooseEmbedScope(scope) {
    const reading = readingFile()?.path;
    state.scope = scope;
    const view = scopeView(scope);
    if (focusMode && view) { const index = diffView(view).files.findIndex(file => file.path === reading); sinceFile(Math.max(0, index), view); return; }
    if (focusMode) { const index = focusOrder.findIndex(entry => files.get(entry.file).path === reading); focusFile(index >= 0 ? index : 0); return; }
    const layer = layers.find(other => other.id === state.view);
    select(layer && inScope(layer) ? layer.id : (guideSteps()[0] || layers[0]).id);
  }
  function embedClick(event) {
    const target = event.target.closest('button');
    if (!target) { if (event.currentTarget === $('embed-sheet')) { embedSheet = null; renderEmbed(); } return; }
    const was = embedSheet;
    embedSheet = null;
    if (target.dataset.embedSheet) { embedSheet = was === target.dataset.embedSheet ? null : target.dataset.embedSheet; renderEmbed(); return; }
    if (target.dataset.embedPick) { const run = embedPicks[Number(target.dataset.embedPick)]; renderEmbed(); run?.(); return; }
    if (target.dataset.embedMode === 'review') { setLedger(true); return; }
    if (target.dataset.embedMode) {
      const files = target.dataset.embedMode === 'files', leaving = embedReview;
      if (leaving) setLedger(false);
      if (files !== focusMode) { state.scope = embedScope(); chooseReadingMode(files); } else if (!leaving) renderEmbed();
      return;
    }
    if (target.hasAttribute('data-embed-export')) { document.querySelector('[data-dcr-export]')?.click(); return; }
    if (target.dataset.embedStep) { renderEmbed(); step(Number(target.dataset.embedStep)); return; }
    if (target.hasAttribute('data-embed-more')) { renderEmbed(); openPalette(); }
  }

  function select(view, scroll = true) {
    if (focusMode) { const index = focusOrder.findIndex(entry => entry.layer.id === view); if (index >= 0) focusIndex = index; }
    clearSelection();
    document.body.classList.remove('navigation-open'); $('nav-toggle').setAttribute('aria-expanded', 'false');
    if (state.view !== view || scroll) state.navFile = null;
    if (diffView(view) && state.view !== view) sinceIndex = 0;
    state.view = view;
    state.scope = scopeOf(view) || scopeNow();
    // A step opens with every file not yet reviewed open, whatever was folded on an earlier visit.
    layers.find(layer => layer.id === view)?.items.forEach(item => { const file = files.get(item.file); if (file && !fileViewed(file)) delete state.fileOpen[file.path]; });
    history.replaceState(null, '', `#${view}`);
    render();
    persist();
    if (scroll) { $('content').scrollTop = 0; revealFirstChange(); }
  }
  function navigateFile(layer, id) {
    if (focusMode) { focusFile(focusOrder.findIndex(entry => entry.file === id)); return; }
    const file = files.get(id);
    activateComponentFile(layer, id);
    state.fileOpen[file.path] = true;
    select(layer.id, false);
    state.navFile = id;
    renderNavigation(); persist();
    const card = document.querySelector(`.file-card[data-file="${id}"]`);
    for (let parent = card?.parentElement; parent; parent = parent.parentElement) if (parent.tagName === 'DETAILS') parent.open = true;
    // The sticky header may already be pinned at the viewport top. Scroll its
    // non-sticky section to return to the real beginning, then focus the header.
    const component = card?.closest('[data-component]');
    const target = component?.querySelector('.component-header') || card?.querySelector('summary');
    if (component) {
      const content = $('content');
      // Keep the section below the padded scrollport's sticky boundary. A bare
      // scrollIntoView can pin the header over the first file's toolbar.
      const inset = (parseFloat(getComputedStyle(content).paddingTop) || 0) + 8;
      const top = content.scrollTop + component.getBoundingClientRect().top
        - content.getBoundingClientRect().top - content.clientTop - inset;
      content.scrollTo({top: Math.max(0, top), behavior:'instant'});
    } else target?.scrollIntoView({block:'start', behavior:'instant'});
    target?.focus({preventScroll:true});
  }
  function step(delta) {
    if (fileReadingActive()) { focusFile(focusIndex + delta); return; }
    if (diffReading()) { if (diffView(state.view).files[sinceIndex + delta]) sinceFile(sinceIndex + delta); return; }
    const shown = stepSequence();
    const index = shown.findIndex(layer => layer.id === state.view);
    if (index === 0 && delta < 0) return select('overview');
    const target = shown[Math.max(0, Math.min(shown.length - 1, index + delta))];
    if (target) select(target.id);
  }
  function jump(hunk, commentID) {
    const file = hunkFiles.get(hunk);
    const fullFile = hunk === fullAnchor(file);
    const layer = layers.find(layer => fullFile ? layer.items.some(item => item.file === file.id) : hunkIDs(layer).includes(hunk));
    if (!layer) return;
    activateComponentFile(layer, file.id);
    if ($('details-dialog').open) $('details-dialog').close();
    showComments = true; $('comments-toggle').checked = true;
    if (fullFile && !focusMode) chooseReadingMode(true);
    if (focusMode) { focusFile(focusOrder.findIndex(entry => entry.file === file.id)); } else if (state.view === 'files') { categoryFilter = 'All'; $('search').value = ''; render(); } else select(layer.id, false);
    state.navFile = file.id;
    renderNavigation(); persist();
    const trigger = commentID ? [...document.querySelectorAll('.comment-trigger')].find(button => button.dataset.notes.split(' ').includes(commentID)) : null;
    const target = trigger || $(hunk);
    for (let parent = target?.parentElement; parent; parent = parent.parentElement) { if (parent.tagName === 'DETAILS') parent.open = true; }
    target?.scrollIntoView({block:'center', behavior:'instant'});
    if (trigger) { trigger.focus({preventScroll:true}); openComment(trigger); }
  }
  function toast(message) { $('toast').hidden = false; $('toast').textContent = message; setTimeout(() => { $('toast').hidden = true; }, 3500); }
  function context() {
    $('review-details').innerHTML = `<div class="details-section"><span class="badge neutral">${escape(snapshot.mode)} snapshot</span><p class="muted">Captured ${escape(snapshot.created)}</p><h3>Scope and coverage</h3><p>${escape(review.coverage)}</p><small>Before → after</small><pre>${escape(snapshot.base)}\n${escape(snapshot.head)}</pre></div><div class="details-section"><h3>Verification</h3>${bulletList(review.validation)}</div><details class="details-extra"><summary>Review effort and history</summary><p>Effort ${review.effort.score} / 5 · ${escape(review.effort.reason)}</p>${renderIncrement()}</details>${review.qa ? `<details class="details-extra"><summary>Visual checks</summary><p>${escape(review.qa.summary)}</p><p class="muted">${escape(review.qa.environment || "")}</p></details>` : ''}${review.sections?.length ? `<details class="details-extra"><summary>Additional context</summary>${renderSections()}</details>` : ''}<p class="muted">Comments, conversation resolution and reviewed marks stay in this browser for this snapshot. Resolving a conversation does not verify a code fix. Use Copy for LLMs or Export local notes to keep a portable copy.</p>`;
    $('details-dialog').showModal();
  }

  // Marks a file viewed or not, wherever it was asked from: its own checkbox, or its box in the sidebar.
  function markViewed(file, viewed) {
    closeComments(); clearSelection();
    showViewed(file, viewed);
    if (!persist()) toast('Browser storage is unavailable. Export local notes to keep your file progress.');
    const scroll = $('navigation').parentElement.scrollTop;
    renderNavigation();
    $('navigation').parentElement.scrollTop = scroll;
    if (embedded) renderEmbed();
  }
  // The mark itself, on every control and card that shows it.
  function showViewed(file, viewed) {
    state.viewedFiles = state.viewedFiles.filter(path => path !== file.path);
    if (viewed) state.viewedFiles.push(file.path);
    state.fileOpen[file.path] = !viewed;
    document.querySelectorAll(`[data-file-viewed="${file.id}"]`).forEach(control => {
      control.checked = viewed;
      if (control.closest('.focus-reader')) control.parentElement.querySelector('span:not(.file-status)').innerHTML = viewedLabel(viewed);
    });
    document.querySelectorAll('.file-card').forEach(card => {
      if (card.dataset.file !== file.id) return;
      card.open = !viewed;
      card.classList.toggle('is-viewed', viewed);
    });
    const layer = layers.find(layer => layer.id === state.view);
    const count = document.querySelector('.step-progress');
    if (count && layer) count.textContent = `${progressText(progress(layer.items))} in this step`;
    // The last step's way on depends on what is left anywhere, so it is drawn again.
    const end = document.querySelector('.step-end');
    if (end && layer && !fileReadingActive()) end.outerHTML = stepEnd(scopedLayer(layer), layers.indexOf(layer));
    if (layer) document.querySelectorAll('[data-component]').forEach(card => {
      const component = components(layer).find(pair => pair.key === card.dataset.component);
      card.querySelector('.component-progress').textContent = progressText(progress(component.items));
    });
  }
  $('content').addEventListener('change', event => {
    const control = event.target.closest('[data-file-viewed]');
    if (control) markViewed(files.get(control.dataset.fileViewed), control.checked);
  });
  $('content').addEventListener('toggle', event => {
    const panel = event.target;
    if (panel.matches('.preview-panel') && panel.isConnected) {
      // A details element rendered open fires toggle on insertion; remember only real
      // user changes, on wide screens. Frames size themselves once visible.
      const changed = String(panel.open) !== panel.dataset.openState;
      panel.dataset.openState = String(panel.open);
      if (changed && panel.matches('.side') && wideScreen()) { state.previewPane = panel.open ? 'open' : 'closed'; persist(); }
      if (panel.matches('.side')) document.querySelectorAll('[data-preview-toggle]').forEach(button => button.setAttribute('aria-expanded', panel.open));
      if (panel.open) requestAnimationFrame(() => panel.querySelectorAll('iframe[data-preview-id]').forEach(frame => frame.contentDocument?.readyState === 'complete' && frame.hasAttribute('srcdoc') ? measurePreview(frame) : null));
      return;
    }
    if (panel.matches('.file-card') && panel.isConnected) {
      // A card drawn open fires toggle after the drawing is done. Saving that would tell another tab
      // of this review, which draws and saves back: the two tabs would redraw each other forever.
      const path = files.get(panel.dataset.file).path;
      if (state.fileOpen[path] === panel.open) return;
      state.fileOpen[path] = panel.open;
      if (!panel.open) {
        if (panel.contains(commentAnchor)) closeComments();
        if (selection && panel.contains($(selection.hunk))) clearSelection();
      }
      persist();
      return;
    }
  }, true);
  document.addEventListener('keydown', event => {
    if (!event.target.matches('[data-component-tab]') || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const tabs = [...event.target.parentElement.querySelectorAll('[role="tab"]')];
    const index = tabs.indexOf(event.target);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    tabs[next].click(); tabs[next].focus({preventScroll:true});
  });
  // On a touch screen, a quick swipe across the file goes to the next file (to the left) or the
  // previous one (to the right), as pages turn. Not while text is selected, and not over a diff
  // that scrolls sideways itself.
  let swipe = null;
  document.addEventListener('touchstart', event => {
    const touch = event.touches.length === 1 && event.target.closest?.('#content') ? event.touches[0] : null;
    swipe = touch ? {x: touch.clientX, y: touch.clientY, at: Date.now(), scroller: event.target.closest('.diff-scroll')} : null;
  }, {passive:true});
  document.addEventListener('touchend', event => {
    const from = swipe, touch = event.changedTouches[0];
    swipe = null;
    if (!from || !touch || !fileReadingActive() || Date.now() - from.at > 600 || String(getSelection?.() || '')) return;
    const across = touch.clientX - from.x, down = touch.clientY - from.y;
    if (Math.abs(across) < 80 || Math.abs(down) > Math.abs(across) / 2) return;
    if (from.scroller && from.scroller.scrollWidth > from.scroller.clientWidth + 4) return;
    step(across < 0 ? 1 : -1);
  }, {passive:true});
  // The ⋯ menus float over the page, since cards clip their overflow: above their button when it fits.
  const closeMenus = (except = null) => document.querySelectorAll('details.more-menu[open]').forEach(open => { if (open !== except) open.open = false; });
  document.addEventListener('toggle', event => {
    const menu = event.target;
    if (!menu.matches?.('details.more-menu') || !menu.open) return;
    const button = menu.querySelector('summary').getBoundingClientRect();
    const list = menu.querySelector('.more-list');
    const height = list.offsetHeight;
    // A menu that is the arrow of a wider control (data-menu-from) opens under that control's
    // left edge, not under the arrow's.
    const from = menu.dataset.menuFrom === 'previous' ? menu.previousElementSibling : menu.dataset.menuFrom === 'parent' ? menu.parentElement : null;
    list.style.left = `${Math.max(8, Math.min((from?.getBoundingClientRect() || button).left, innerWidth - list.offsetWidth - 8))}px`;
    list.style.top = `${button.top - height - 6 >= 8 ? button.top - height - 6 : Math.min(button.bottom + 6, innerHeight - height - 8)}px`;
  }, true);
  document.addEventListener('scroll', () => closeMenus(), true);
  document.addEventListener('click', async event => {
    // A path cut to keep its line shows whole on a tap, and takes it back, wherever it is on the page.
    event.target.closest('[data-path-toggle]')?.classList.toggle('is-whole');
    // Posting goes through the served review's provider, which shows its own progress.
    const ghAct = event.target.closest('[data-gh-open], [data-gh-post], [data-gh-pend], [data-gh-unpend]');
    if (ghAct && github.provider) {
      ghAct.closest('details.more-menu')?.removeAttribute('open');
      if (ghAct.dataset.ghOpen) github.provider.open(ghAct.dataset.ghOpen);
      else if (ghAct.dataset.ghPost) github.provider.post(ghAct.dataset.ghPost);
      else if (ghAct.dataset.ghPend) github.provider.pend(ghAct.dataset.ghPend, true);
      else github.provider.pend(ghAct.dataset.ghUnpend, false);
      return;
    }
    // Comment on GitHub is a link, so the browser opens it; the copy starts first, while this page
    // still has focus, which is what the clipboard needs. Nothing may be awaited before it.
    const githubLink = event.target.closest('[data-github], [data-github-finding]');
    if (githubLink) {
      const finding = githubLink.dataset.githubFinding !== undefined && review.findings?.[Number(githubLink.dataset.githubFinding)];
      const comment = finding ? {...findingComment(finding), discussion: finding.body} : comments.find(comment => comment.id === githubLink.dataset.github);
      if (comment) copyText(ReviewTools.postingText(snapshot, comment, finding ? undefined : review.qa, {placed: true}), 'Copied. Paste it into the comment box on GitHub.');
      return;
    }
    // The ⋯ menus: one open at a time, closed by a choice or a click elsewhere.
    const menu = event.target.closest('details.more-menu');
    closeMenus(menu);
    if (menu && event.target.closest('.more-item')) menu.open = false;
    // Keep the checkbox independent from the native disclosure summary.
    if (event.target.closest('.file-viewed')) { event.stopPropagation(); return; }
    ledgerClick(event);
    const previewRequest = event.target.closest('[data-request-preview]');
    if (previewRequest) {
      event.preventDefault(); event.stopPropagation();
      const file = previewRequest.dataset.requestPreview;
      if (live.enabled) {
        const status = previewState(file);
        // Ask once; after that the chip shows how it is going and opens the stage to watch it.
        if (status === 'requested' || status === 'working') openStage(file);
        else document.dispatchEvent(new CustomEvent('review-preview-request', {detail: {path: file}}));
        return;
      }
      const selected = visualState.previews.includes(file);
      visualState.previews = ReviewTools.pendingPreviews(snapshot, review, selected ? visualState.previews.filter(path => path !== file) : [...visualState.previews, file]);
      const stored = persistVisuals(); refreshVisualControls(); renderNavigation();
      toast(stored ? (selected ? 'Removed from previews.' : 'Selected. Ask for all your selected templates from Previews in the header.') : 'Browser storage is unavailable. Copy your preview prompt before closing.');
      return;
    }
    const askAgain = event.target.closest('[data-ask-preview-again]');
    if (askAgain) { document.dispatchEvent(new CustomEvent('review-preview-request', {detail: {path: askAgain.dataset.askPreviewAgain}})); return; }
    if (event.target.closest('[data-open-previews]')) { openStage(); return; }
    if (event.target.closest('[data-start-reading]')) { select(layers[0]?.id || 'files'); return; }
    const shows = event.target.closest('[data-overview-shows]');
    if (shows) {
      overviewChoice = shows.dataset.overviewShows;
      try { localStorage.setItem(OVERVIEW_SHOWS, overviewChoice); } catch { /* this page only */ }
      const scroll = $('content').scrollTop; render(); $('content').scrollTop = scroll;
      return;
    }
    if (event.target.closest('[data-description-more]')) {
      descriptionOpen = !descriptionOpen;
      const scroll = $('content').scrollTop; render(); $('content').scrollTop = scroll;
      return;
    }
    const showLive = event.target.closest('[data-show-live-preview]');
    if (showLive) { $('previews-dialog').close(); showPreview(showLive.dataset.showLivePreview); return; }
    if (event.target.closest('[data-open-send]')) { openSendDialog(); return; }
    const removePreview = event.target.closest('[data-remove-preview]');
    if (removePreview) {
      visualState.previews = visualState.previews.filter(path => path !== removePreview.dataset.removePreview);
      persistVisuals(); refreshVisualControls(); $('close-previews').focus(); return;
    }
    const forgetPreview = event.target.closest('[data-forget-preview]');
    if (forgetPreview) {
      visualState.requested = visualState.requested.filter(entry => entry.path !== forgetPreview.dataset.forgetPreview);
      persistVisuals(); refreshVisualControls(); render(); $('close-previews').focus(); return;
    }
    const copyPreviews = event.target.closest('[data-copy-previews]');
    if (copyPreviews) {
      const hub = lifecycle();
      const again = copyPreviews.dataset.copyPreviews === 'requested';
      const paths = again ? hub.requested.map(item => item.path) : hub.selected;
      if (!paths.length) return;
      const prompt = ReviewTools.visualPrompt(snapshot, review, {kind:'previews', paths});
      if (!again) { visualState = ReviewTools.requestPreviews(visualState, review.history?.revision || null, new Date().toISOString()); persistVisuals(); }
      $('previews-dialog').close(); render();
      await copyText(prompt); return;
    }
    // Opening a preview from the list lands on its file with the preview showing,
    // and clears its New mark.
    const openPreview = event.target.closest('[data-open-preview]');
    if (openPreview) {
      const path = openPreview.dataset.openPreview;
      const file = filesByPath.get(path);
      visualState.requested = visualState.requested.filter(entry => entry.path !== path || !previewsByPath.get(path)?.some(preview => preview.status === 'rendered'));
      persistVisuals();
      $('previews-dialog').close();
      const layer = layers.find(layer => layer.items.some(item => item.file === file?.id));
      if (!file || !layer) return;
      if (previewsByPath.get(path)?.length) { state.previewPane = 'open'; persist(); }
      navigateFile(layer, file.id);
      const panel = focusMode ? document.getElementById('preview-pane') : document.querySelector(`.file-card[data-file="${file.id}"] .preview-panel`);
      if (panel) { panel.open = true; if (!focusMode || !wideScreen()) panel.scrollIntoView({block:'nearest', behavior:'instant'}); }
      refreshVisualControls(); return;
    }
    if (event.target.closest('[data-copy-qa]')) {
      await copyText(ReviewTools.visualPrompt(snapshot, review, {kind:'qa'})); return;
    }
    const evidencePreview = event.target.closest('[data-open-evidence]');
    if (evidencePreview && event.target.closest('.shot-show [data-open-evidence]')) { const anchor = viewerAnchor; expandedViewer.close(); setTimeout(() => openEvidence(Number(evidencePreview.dataset.openEvidence), anchor), 60); return; }
    if (evidencePreview) { openEvidence(Number(evidencePreview.dataset.openEvidence), evidencePreview); return; }
    const sequenceControl = event.target.closest('[data-sequence-prev], [data-sequence-play], [data-sequence-next]');
    if (sequenceControl) {
      const container = sequenceControl.closest('[data-qa-sequence]');
      if (sequenceControl.hasAttribute('data-sequence-play')) {
        if (playingSequence?.container === container) stopQASequence();
        else playQASequence(container);
      } else {
        stopQASequence();
        setQASequenceFrame(container, Number(container.dataset.frame) + (sequenceControl.hasAttribute('data-sequence-next') ? 1 : -1));
      }
      return;
    }
    const componentLink = event.target.closest('[data-component-link]');
    if (componentLink) {
      const layer = layers.find(layer => layer.id === componentLink.dataset.fileLayer);
      const component = components(layer).find(pair => pair.key === componentLink.dataset.componentLink);
      navigateFile(layer, activeComponentFile(layer, component));
      return;
    }
    const stopLink = event.target.closest('#navigation [data-stop-link]');
    if (stopLink) { goToStop(Number(stopLink.dataset.stopLink)); return; }
    // Another scope: file by file only the list changes, and the file being read stays. A walkthrough
    // step is read in the scope, so its page follows: the same step, or the first the scope has.
    const scopeTab = event.target.closest('[data-scope]');
    if (scopeTab) {
      state.scope = scopeTab.dataset.scope;
      if (!focusMode && layers.some(layer => layer.id === state.view)) {
        const here = layers.find(layer => layer.id === state.view);
        if (inScope(here)) render(); else select((layers.find(inScope) || here).id);
        return;
      }
      renderNavigation(); persist();
      return;
    }
    const sinceLink = event.target.closest('[data-since-file]');
    if (sinceLink && event.target.closest('.file-status')) {
      const file = filesByPath.get(diffView(sinceLink.dataset.diff).files[Number(sinceLink.dataset.sinceFile)].path);
      markViewed(file, !fileViewed(file));
      return;
    }
    if (sinceLink) {
      const index = Number(sinceLink.dataset.sinceFile);
      if (!focusMode && openInStep(diffView(sinceLink.dataset.diff).files[index]?.path, sinceLink.dataset.diff)) return;
      sinceFile(index, sinceLink.dataset.diff);
      return;
    }
    const fold = event.target.closest('#navigation [data-nav-fold]');
    if (fold) {
      const keyboard = fold.matches?.(':focus-visible');
      navFolds[fold.dataset.navFold] = fold.getAttribute('aria-expanded') !== 'true';
      renderNavigation();
      if (keyboard) $('navigation').querySelector(`[data-nav-fold="${fold.dataset.navFold}"]`)?.focus({preventScroll:true});
      return;
    }
    const testsToggle = event.target.closest('[data-tests-toggle]');
    if (testsToggle) {
      const id = testsToggle.dataset.testsToggle;
      const open = new Set(state.testsOpen || []);
      open.has(id) ? open.delete(id) : open.add(id);
      state.testsOpen = [...open];
      persist(); renderNavigation();
      return;
    }
    const matchLine = event.target.closest('.nav-match');
    if (matchLine) { openMatch(matchLine); renderNavigation(); return; }
    const fileLink = event.target.closest('[data-file-link]');
    // The box beside a file marks it viewed, without leaving where you are; the rest of the row opens it.
    if (fileLink && event.target.closest('.file-status')) {
      const file = files.get(fileLink.dataset.fileLink);
      markViewed(file, !fileViewed(file));
      return;
    }
    if (fileLink) {
      navigateFile(layers.find(layer => layer.id === fileLink.dataset.fileLayer), fileLink.dataset.fileLink);
      return;
    }
    const componentTab = event.target.closest('[data-component-tab]');
    if (componentTab) {
      const layer = layers.find(layer => layer.id === state.view);
      const card = componentTab.closest('[data-component]');
      const active = card.querySelector('[role="tab"][aria-selected="true"]');
      const scrollKey = id => `${layer.id}:${id}`;
      componentScroll.set(scrollKey(active.dataset.componentTab), $('content').scrollTop);
      activateComponentFile(layer, componentTab.dataset.componentTab);
      state.navFile = componentTab.dataset.componentTab;
      clearSelection(); closeComments();
      card.querySelectorAll('[role="tab"]').forEach(tab => {
        const selected = tab === componentTab;
        tab.setAttribute('aria-selected', selected); tab.tabIndex = selected ? 0 : -1;
        $(tab.getAttribute('aria-controls')).hidden = !selected;
      });
      renderNavigation(); persist();
      $('content').scrollTop = componentScroll.get(scrollKey(componentTab.dataset.componentTab)) ?? $('content').scrollTop;
      return;
    }
    const show = event.target.closest('[data-show-ui]');
    if (show) { askForUI(show); return; }
    const large = event.target.closest('[data-open-picture]');
    if (large) { openPicture(large.dataset.openPicture, large); return; }
    const shots = event.target.closest('[data-open-shots]');
    if (shots) { openShots(shots.dataset.openShots, shots.dataset.shot, shots, shots.dataset.seenAt); return; }
    if (event.target.closest('.shot-show') && shotShow) {
      const step = event.target.closest('[data-shot-step]');
      if (step) { stepShot(Number(step.dataset.shotStep)); return; }
      const pick = event.target.closest('[data-shot-at]');
      if (pick) { shotShow.at = Number(pick.dataset.shotAt); drawShot(); return; }
      const stage = event.target.closest('.shot-show-stage');
      if (stage) { if (event.target.tagName === 'IMG') stage.classList.toggle('is-actual'); return; }
      // Where it belongs: the comment it is evidence for, on the Overview behind the viewer.
      const where = event.target.closest('[data-shot-comment]');
      if (where) {
        expandedViewer.close();
        select('overview');
        const card = [...document.querySelectorAll('#content .review-thread')].find(node => node.dataset.threadId === where.dataset.shotComment);
        if (card) { card.closest('details.overview-fold')?.setAttribute('open', ''); const details = card.querySelector('details'); if (details) details.open = true; card.scrollIntoView({block: 'center'}); card.querySelector('summary')?.focus({preventScroll: true}); }
        return;
      }
      // A file opens behind the viewer, so the viewer goes.
      if (event.target.closest('[data-file-link]')) expandedViewer.close();
    }
    const image = event.target.closest('[data-expand-image]');
    if (image) { expandImage(image); return; }
    const code = event.target.closest('[data-open-code]');
    if (code) { expandCode(code); return; }
    const viewerMode = event.target.closest('[data-viewer-layout]');
    if (viewerMode) { viewerLayout = viewerMode.dataset.viewerLayout; renderExpandedCode(); return; }
    const navigation = event.target.closest('[data-view]');
    // Only a step or a view of the review: the header's Code and App buttons name other things.
    if (navigation && views().includes(navigation.dataset.view)) select(navigation.dataset.view);
    const evidence = event.target.closest('[data-evidence]');
    if (evidence) {
      const comment = comments.find(comment => comment.id === evidence.dataset.evidence);
      const index = comment && ReviewTools.evidenceFlows(review.qa, comment)[0];
      if (index !== undefined) showQA(index);
    }
    const finding = event.target.closest('button[data-hunk]');
    if (finding) jump(finding.dataset.hunk);
    const marker = event.target.closest('.comment-trigger');
    if (marker) openComment(marker);
    const reviewNote = event.target.closest('.review-note-trigger');
    if (reviewNote) selectChangedSection(reviewNote.closest('.change-anchor'));
    if (event.target.closest('[data-close-comment]')) { const anchor = commentAnchor; closeComments(); anchor?.focus({preventScroll:true}); }
    const commentLink = event.target.closest('[data-comment]');
    if (commentLink) {
      rememberOverview();
      if (commentLink.closest('summary')) event.preventDefault(); // to the code, not opening the thread
      const comment = comments.find(comment => comment.id === commentLink.dataset.comment);
      if (comment) jump(comment.hunk, comment.id);
    }
    const category = event.target.closest('[data-category]');
    if (category) { categoryFilter = category.dataset.category; clearSelection(); render(); }
    const line = event.target.closest('[data-select-line]');
    if (line && !composer.suppressClick) selectLine(line, event.shiftKey);
    if (event.target.closest('[data-add-general]')) openEditor(null, true);
    const post = event.target.closest('[data-copy-comment]');
    if (post) { const comment = comments.find(comment => comment.id === post.dataset.copyComment); if (comment) await copyText(ReviewTools.postingText(snapshot, comment, review.qa)); }
    const noteCopy = event.target.closest('[data-copy-note]');
    if (noteCopy) { const note = personalNotes().find(note => note.id === noteCopy.dataset.copyNote); if (note) await copyText(ReviewTools.reviewText(snapshot, [], [note])); }
    const copy = event.target.closest('[data-copy]');
    if (copy) { const comment = comments.find(comment => comment.id === copy.dataset.copy); if (comment) await copyText(ReviewTools.commentText(snapshot, comment, review.qa)); }
    const postFinding = event.target.closest('[data-post-finding]');
    if (postFinding) { const finding = review.findings?.[Number(postFinding.dataset.postFinding)]; if (finding) await copyText(ReviewTools.postingText(snapshot, {...findingComment(finding), discussion:finding.body})); }
    const copyFinding = event.target.closest('[data-copy-finding]');
    if (copyFinding) { const finding = review.findings?.[Number(copyFinding.dataset.copyFinding)]; if (finding) await copyText(ReviewTools.commentText(snapshot, findingComment(finding))); }
    if (event.target.closest('[data-copy-all]')) await copyText(ReviewTools.reviewText(snapshot, comments.filter(comment => comment.personal), personalNotes(), review.qa));
    const edit = event.target.closest('[data-edit]');
    if (edit) { const comment = comments.find(comment => comment.personal && comment.id === edit.dataset.edit); if (comment) openEditor(comment); }
    const remove = event.target.closest('[data-delete]');
    const forget = id => { state.personalComments = state.personalComments.filter(comment => comment.id !== id); state.resolvedComments = state.resolvedComments.filter(resolved => resolved !== id); refreshComments(); render(); };
    if (remove) { forget(remove.dataset.delete); toast('Comment removed.'); }
    // On GitHub first: the comment stays here when GitHub would not let go of it.
    const both = event.target.closest('[data-gh-delete]');
    if (both && await github.provider?.remove(both.dataset.ghDelete)) forget(both.dataset.ghDelete);
    const back = event.target.closest('[data-gh-remove]');
    if (back) await github.provider?.remove(back.dataset.ghRemove);
    const resolution = event.target.closest('[data-resolve]');
    // The popover is drawn once, so settling a comment from it closes it.
    if (resolution?.closest('#comment-popover')) closeComments();
    if (resolution) toggleResolved(resolution.dataset.resolve);
  });
  document.addEventListener('keydown', event => {
    const menu = document.querySelector('details.more-menu[open]');
    if (event.key === 'Escape' && menu) { event.stopPropagation(); menu.open = false; menu.querySelector('summary').focus(); }
  }, true);
  $('comment-popover').addEventListener('toggle', event => {
    if (event.newState !== 'closed' || $('comment-popover').matches(':popover-open')) return;
    const anchor = commentAnchor;
    const restoreFocus = document.activeElement === document.body || $('comment-popover').contains(document.activeElement);
    closeComments();
    if (restoreFocus) anchor?.focus({preventScroll:true});
  });
  let activeReviewNote = null;
  function positionReviewNote() {
    if (!activeReviewNote) return;
    positionAnnotation(activeReviewNote.panel, activeReviewNote.trigger, () => activeReviewNote?.panel.hidePopover());
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopQASequence(); });
  function setPreviewMotion(event, active) {
    const preview = event.target.closest?.('[data-open-evidence]');
    if (!preview || (event.relatedTarget && preview.contains(event.relatedTarget))) return;
    const image = preview.querySelector('img[data-motion-source]');
    if (image) {
      if (active || image.dataset.posterSource) image.src = active ? image.dataset.motionSource : image.dataset.posterSource;
      else image.removeAttribute('src');
    }
  }
  document.addEventListener('pointerover', event => setPreviewMotion(event, true));
  document.addEventListener('pointerout', event => setPreviewMotion(event, false));
  document.addEventListener('focusin', event => setPreviewMotion(event, true));
  document.addEventListener('focusout', event => setPreviewMotion(event, false));
  document.addEventListener('toggle', event => {
    const panel = event.target;
    if (!panel.matches?.('.review-note-popover')) return;
    const trigger = document.querySelector(`[popovertarget="${panel.id}"]`);
    if (event.newState === 'open') {
      activeReviewNote = {panel, trigger};
      trigger?.setAttribute('aria-expanded', 'true');
      positionReviewNote();
    } else {
      trigger?.setAttribute('aria-expanded', 'false');
      if (activeReviewNote?.panel === panel) activeReviewNote = null;
    }
  }, true);
  document.addEventListener('scroll', () => requestAnimationFrame(positionReviewNote), true);
  window.addEventListener('resize', positionReviewNote);
  let positionFrame;
  const schedulePosition = () => { cancelAnimationFrame(positionFrame); positionFrame = requestAnimationFrame(positionComment); };
  document.addEventListener('scroll', schedulePosition, true);
  window.addEventListener('resize', schedulePosition);
  $('prev').onclick = () => step(-1);
  $('next').onclick = () => step(1);
  ['unified','split'].forEach(mode => { $(mode).onclick = () => { const scroll = $('content').scrollTop; layoutChoice = layout = mode; render(); $('content').scrollTop = scroll; }; });
  tabletLayout.addEventListener('change', renderExpandedCode);
  // Wide screens collapse the sidebar in place (remembered); narrow screens keep the drawer.
  function applySidebar() {
    const collapsed = wideScreen() && !!state.sidebarCollapsed;
    document.body.classList.toggle('sidebar-collapsed', collapsed);
    if (!wideScreen()) return;
    const label = collapsed ? 'Show review navigation' : 'Hide review navigation';
    $('nav-toggle').setAttribute('aria-expanded', !collapsed);
    $('nav-toggle').setAttribute('aria-label', label);
    $('nav-toggle').title = label;
  }
  // On a tablet the sidebar and your review open over the page: a tap on the page beside them closes them.
  $('sidebar-scrim').onclick = () => {
    if (document.body.classList.contains('navigation-open')) $('nav-toggle').click();
    if (ledgerOpen()) setLedger(false);
  };
  $('nav-toggle').onclick = () => {
    if (wideScreen()) { state.sidebarCollapsed = !state.sidebarCollapsed; persist(); applySidebar(); return; }
    const open = document.body.classList.toggle('navigation-open');
    $('nav-toggle').setAttribute('aria-expanded', open);
    if (open && ledgerOpen()) setLedger(false);
  };
  window.addEventListener('resize', applySidebar);
  applySidebar();
  $('content').addEventListener('click', event => {
    const toggle = event.target.closest('[data-preview-toggle]');
    if (toggle) openStage(toggle.dataset.previewPath);
  });
  document.querySelectorAll('[data-color-mode]').forEach(button => button.onclick = () => { changeMode(() => { hostMode = null; settings.colorMode = button.dataset.colorMode; }); applySettings(); saveSettings(); });
  $('theme').onchange = event => {
    settings.theme = event.target.value;
    // A theme comes in the mode it looks best in, with the syntax colours that suit it; the
    // reviewer can still pick others after.
    if (themeHint('mode')) settings.colorMode = themeHint('mode');
    settings.syntaxTheme = ownSyntax(shownMode());
    applySettings(); saveSettings();
  };
  $('syntax-theme').onchange = event => { settings.syntaxTheme = event.target.value; applySettings(); saveSettings(); };
  darkQuery.addEventListener('change', event => {
    if (colorMode() !== 'system') return;
    if (settings.syntaxTheme === ownSyntax(event.matches ? 'light' : 'dark')) settings.syntaxTheme = ownSyntax(shownMode());
    applySettings();
  });
  $('whitespace-toggle').onchange = event => { const scroll = $('content').scrollTop; settings.ignoreWhitespace = event.target.checked; saveSettings(); render(); $('content').scrollTop = scroll; };
  applySettings();
  $('comments-toggle').onchange = event => { const scroll = $('content').scrollTop; showComments = event.target.checked; render(); $('content').scrollTop = scroll; toast(showComments ? 'Notes and comments shown in the code' : 'Notes and comments hidden. Shift+C shows them'); };
  function chooseReadingMode(enabled) {
    // In Not committed or Last update the place carries over: the file being read opens in its step,
    // and a step's first file in the scope opens one file at a time.
    const scopedView = diffReading() ? state.view : null;
    const reading = scopedView ? readingFile()?.path : null;
    const stepLayer = !scopedView && layers.find(layer => layer.id === state.view);
    const stepScope = stepLayer && !focusMode ? scopeDiff(scopeNow()) : null;
    focusMode = enabled;
    try { localStorage.setItem('dynamic-review:reading-mode', enabled ? 'file' : 'walkthrough'); } catch { /* Choice still applies to this page session. */ }
    if (!enabled && reading && openInStep(reading, scopedView)) return;
    if (enabled && stepScope) {
      const index = stepScope.files.findIndex(other => stepLayer.items.some(item => files.get(item.file).path === other.path));
      if (index >= 0) { sinceFile(index, scopeNow() === 'last' ? 'since' : 'uncommitted'); return; }
    }
    if (focusMode) { const index = focusOrder.findIndex(entry => state.navFile ? entry.file === state.navFile : entry.layer.id === state.view); if (index >= 0) focusIndex = index; }
    document.body.classList.toggle('reading-focus', fileReadingActive());
    $('focus').setAttribute('aria-pressed', focusMode);
    $('focus').textContent = 'File by file';
    $('walkthrough').setAttribute('aria-pressed', !focusMode);
    $('focus').setAttribute('aria-pressed', focusMode);
    document.body.dataset.reading = focusMode ? 'file' : 'walkthrough'; // for a theme that draws a status line
    clearSelection(); render(); $('content').scrollTop = 0;
  };
  $('focus').onclick = () => chooseReadingMode(true);
  $('walkthrough').onclick = () => chooseReadingMode(false);
  $('font-smaller').onclick = () => setFontSize(state.codeFontSize - 1);
  $('font-larger').onclick = () => setFontSize(state.codeFontSize + 1);
  $('content').addEventListener('click', event => {
    const sibling = event.target.closest('[data-focus-component-file]');
    if (sibling) {
      const id = sibling.dataset.focusComponentFile;
      focusFile(focusOrder.findIndex(entry => entry.file === id));
      document.querySelector(`[data-focus-component-file="${id}"]`)?.focus({preventScroll:true});
    }
    if (event.target.closest('[data-focus-next]')) step(1);
    if (event.target.closest('[data-focus-prev]')) step(-1);
    const stepBy = event.target.closest('[data-step-by]');
    if (stepBy) step(Number(stepBy.dataset.stepBy));
    if (event.target.closest('[data-after-steps]')) goAfterLastStep();
    if (event.target.closest('[data-copy-file]')) copyText(files.get(focusOrder[focusIndex].file).path);
    const menu = event.target.closest('[data-file-menu]');
    if (menu) openFileMenu(menu);
    const button = event.target.closest('[data-change-step]');
    if (button) {
      jumpSection(Number(button.dataset.changeStep));
    }
  });
  $('search').oninput = () => { searchAt = null; renderNavigation(); if (state.view === 'files') render(); };
  $('context-toggle').onclick = context;
  // Under a wide screen the header keeps the title, an update and one menu. The menu holds what the
  // header has no room to show side by side: the revision and the details, and on a narrower screen
  // the other ways to look at the change. It is written when it opens, from the controls it stands
  // for, so it never says what they do not, and never repeats one that is still in the header.
  $('header-more-toggle').innerHTML = icon('ellipsis');
  $('header-more-toggle').onclick = () => {
    const inMenu = control => control && !shown(control) ? control : null;
    const app = inMenu(document.querySelector('.dcr-views [data-view="app"]'));
    const previews = inMenu(document.querySelector('.dcr-views [data-view="previews"]') || ($('preview-list-toggle').hidden ? null : $('preview-list-toggle')));
    const count = previews?.querySelector('b')?.textContent;
    const revisions = $('revision-navigation').querySelector('select');
    $('header-more-list').innerHTML = [
      app ? menuItem('data-header-more="app"', 'Use the app', 'monitor') : '',
      previews ? menuItem('data-open-previews', `Template previews${count ? `<small>${escape(count)}</small>` : ''}`, 'scan-text') : '',
      revisions?.options.length > 1 ? `<label class="more-row">${icon('history')}<span>Revision</span><select class="select select-sm select-bordered" aria-label="Review revision" data-header-revision>${revisions.innerHTML}</select></label>` : '',
      menuItem('data-header-more="details"', 'Review details', 'info')
    ].join('');
    const picker = $('header-more-list').querySelector('[data-header-revision]');
    if (picker) picker.value = revisions.value;
  };
  $('header-more-list').onclick = event => {
    const to = event.target.closest('[data-header-more]')?.dataset.headerMore;
    if (to === 'app') document.querySelector('.dcr-views [data-view="app"]')?.click();
    if (to === 'details') context();
  };
  $('header-more-list').onchange = event => {
    const revisions = $('revision-navigation').querySelector('select');
    if (!event.target.matches('[data-header-revision]') || !revisions) return;
    revisions.value = event.target.value;
    revisions.dispatchEvent(new Event('change'));
  };
  $('write-comment').onclick = () => openEditor();
  $('clear-range').onclick = clearSelection;
  $('cancel-comment').onclick = () => $('comment-editor').close();
  $('close-copy').onclick = () => $('copy-dialog').close();
  $('keys-dialog').addEventListener('click', event => { if (event.target.closest('[data-close]')) $('keys-dialog').close(); });
  // Settings is one dialog, opened from the bar's gear. What is flipped while reading (the reading
  // mode, the diff layout, comments, whitespace) lives in it; the file's ⋯ menu presses the same
  // controls for you (openFileMenu).
  // A theme can split Settings in two tabs, General and Agents (your agent and its adversaries).
  const settingsTab = tab => {
    $('settings-dialog').dataset.tab = tab;
    $('settings-dialog').querySelectorAll('[data-settings-tab]').forEach(button => button.setAttribute('aria-selected', String(button.dataset.settingsTab === tab)));
  };
  const openSettings = (tab = 'general') => {
    $('file-menu').hidePopover?.();
    $('settings-view').append(...document.querySelectorAll('#view-menu [data-view-switch]'));
    settingsTab(tab);
    $('settings-dialog').showModal();
  };
  $('bar-settings').onclick = () => openSettings();
  // On a phone the toolbar's tab is named Settings, so it opens them, with no menu in between.
  $('settings-dialog').addEventListener('close', () => $('view-menu').prepend(...document.querySelectorAll('#settings-view [data-view-switch]')));
  $('settings-dialog').addEventListener('click', event => {
    if (event.target.closest('[data-close]')) $('settings-dialog').close();
    if (event.target.closest('[data-open-keys]')) { $('settings-dialog').close(); $('keys-dialog').showModal(); }
    const tab = event.target.closest('[data-settings-tab]');
    if (tab) settingsTab(tab.dataset.settingsTab);
  });
  $('close-previews').onclick = () => $('previews-dialog').close();
  // Toolbar icons come from the bundled Lucide set; the static glyphs are only fallbacks.
  $('nav-toggle').innerHTML = icon('panel-left');
  $('sidebar-hide').innerHTML = icon('panel-left-close');
  $('ledger-hide').innerHTML = icon('panel-right-close');
  // A theme can keep each panel's icon outside it, the one button that opens and closes it:
  // it holds both icons, and says what it will do.
  $('ledger-show').innerHTML = `<span class="when-closed">${icon('panel-right-open')}</span><span class="when-open">${icon('panel-right-close')}</span>`;
  $('ledger-hide').addEventListener('click', () => setLedger(false));
  $('ledger-show').addEventListener('click', () => {
    const open = !document.body.classList.contains('ledger-open');
    // Below a wide screen the two panels open over the page, so one at a time.
    if (open && !wideScreen() && document.body.classList.contains('navigation-open')) $('nav-toggle').click();
    setLedger(open);
  });
  $('bar-review').innerHTML = $('ledger-show').innerHTML;
  $('bar-review').addEventListener('click', () => $('ledger-show').click());
  $('sidebar-show').innerHTML = `<span class="when-closed">${icon('panel-left-open')}</span><span class="when-open">${icon('panel-left-close')}</span>`;
  const labelPanelIcons = () => {
    // The list is open as a column (wide screens) or as a drawer (narrower): one class says which,
    // so the icon shows the same state in both.
    const listOpen = wideScreen() ? !document.body.classList.contains('sidebar-collapsed') : document.body.classList.contains('navigation-open');
    if (document.body.classList.contains('list-open') !== listOpen) document.body.classList.toggle('list-open', listOpen);
    const ledger = document.body.classList.contains('ledger-open') ? 'Hide your review' : 'Show your review';
    const list = listOpen ? 'Hide the list' : 'Show the list';
    [['ledger-show', ledger], ['bar-review', ledger], ['sidebar-show', list]].forEach(([id, label]) => { if ($(id).title !== label) { $(id).title = label; $(id).setAttribute('aria-label', label); } });
  };
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(labelPanelIcons).observe(document.body, {attributes: true, attributeFilter: ['class']});
    requestAnimationFrame(labelPanelIcons);
    window.addEventListener('resize', labelPanelIcons);
  }
  ['sidebar-hide', 'sidebar-show'].forEach(id => $(id).addEventListener('click', () => $('nav-toggle').click()));
  $('prev').innerHTML = icon('chevron-left');
  $('next').innerHTML = icon('chevron-right');
  $('bar-settings').innerHTML = icon('settings');
  $('ledger-toggle').innerHTML = `<span class="ledger-label">Your review</span><b id="ledger-count" class="ledger-count" hidden></b>${icon('panel-right')}`;
  $('ledger-close').innerHTML = icon('x');
  $('zen-toggle').innerHTML = icon('maximize-2');
  $('zen-exit').innerHTML = `${icon('minimize-2')}<span>Exit focus</span>`;
  // The file's ⋯ menu: the reading switches, each pressing the control Settings shows (so both
  // stay one state), then the file's links. Drawn as it opens, so its checks say what is on now.
  let fileMenuTrigger = null;
  let fileMenuClosed = 0;
  function openFileMenu(trigger) {
    // Its own button, pressed while it is open, only closes it (the popover closed on the press).
    if (trigger === fileMenuTrigger && Date.now() - fileMenuClosed < 300) return;
    const path = trigger.dataset.fileMenu;
    const on = {split: layoutChoice === 'split', comments: $('comments-toggle').checked, whitespace: $('whitespace-toggle').checked};
    const item = (action, glyph, label, end = '') => `<button type="button" role="menuitem" data-file-action="${action}">${glyph}<span>${label}</span>${end}</button>`;
    const check = (action, glyph, label) => `<button type="button" role="menuitemcheckbox" aria-checked="${on[action]}" data-file-action="${action}">${glyph}<span>${label}</span>${on[action] ? `<span class="file-menu-end">${icon('check')}</span>` : ''}</button>`;
    const github = ReviewTools.githubFileLink(snapshot, review, path);
    $('file-menu').innerHTML = [
      item('walkthrough', icon('book-open'), 'Read as a walkthrough', '<kbd class="file-menu-end">z</kbd>'),
      check('split', icon('columns-2'), 'Side by side'),
      check('comments', icon('message-square'), 'Comments in the code'),
      check('whitespace', icon('space'), 'Ignore whitespace changes'),
      '<hr>',
      item('copy', icon('link'), 'Copy link to this step'),
      github ? `<a role="menuitem" href="${escape(github)}" target="_blank" rel="noopener noreferrer">${ghMark}<span>Open this file on GitHub</span><span class="file-menu-end">${icon('arrow-up-right')}</span></a>` : ''
    ].join('');
    fileMenuTrigger = trigger;
    $('file-menu').showPopover();
  }
  // Placed under its button, right edges aligned, or over it when the button is low on the screen.
  $('file-menu').addEventListener('toggle', event => {
    fileMenuTrigger?.setAttribute('aria-expanded', event.newState === 'open');
    if (event.newState !== 'open') { fileMenuClosed = Date.now(); fileMenuTrigger?.focus({preventScroll: true}); return; }
    const menu = $('file-menu');
    menu.style.maxHeight = `${innerHeight - 24}px`;
    const {top, left} = ReviewTools.popoverPlace(fileMenuTrigger.getBoundingClientRect(), {width: menu.offsetWidth, height: menu.offsetHeight}, {width: innerWidth, height: innerHeight});
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
    menu.querySelector('button,a')?.focus({preventScroll: true});
  });
  $('file-menu').addEventListener('click', event => {
    const action = event.target.closest('[data-file-action]')?.dataset.fileAction;
    if (event.target.closest('a,[data-file-action]')) $('file-menu').hidePopover();
    if (action === 'walkthrough') $('walkthrough').click();
    if (action === 'split') $(layoutChoice === 'split' ? 'unified' : 'split').click();
    if (action === 'comments') $('comments-toggle').click();
    if (action === 'whitespace') $('whitespace-toggle').click();
    if (action === 'copy') copyText(location.href, 'Link to this step copied.');
  });
  // Up and down move through it, as in any menu; Escape closes it (the popover's own).
  $('file-menu').addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp', 'j', 'k'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const items = [...$('file-menu').querySelectorAll('button,a')];
    const at = items.indexOf(document.activeElement);
    items[(at + (['ArrowDown', 'j'].includes(event.key) ? 1 : items.length - 1)) % items.length]?.focus();
  });
  $('comment-form').addEventListener('input', () => {
    if (editingID || !editorRange) return;
    const words = {subject: $('editor-subject').value, discussion: $('editor-discussion').value};
    drafts.set(editorDraft(), words.subject || words.discussion ? JSON.stringify(words) : '');
  });
  $('comment-form').onsubmit = event => {
    event.preventDefault();
    const subject = $('editor-subject').value.trim();
    if (!subject || !editorRange) return;
    if (!editingID) drafts.set(editorDraft(), '');
    const comment = {...editorRange, id:editingID || `mine-${crypto.randomUUID()}`, label:$('editor-label').value,
      decoration:$('editor-blocking').checked ? 'blocking' : 'non-blocking', subject, discussion:$('editor-discussion').value.trim()};
    const existing = state.personalComments.find(entry => entry.id === editingID);
    if (existing?.audience) comment.audience = existing.audience;
    comment.at = existing?.at || new Date().toISOString(); // when it was first written: its place in Your review
    $('comment-editor').close();
    commitComment(comment);
  };
  $('comment-editor').addEventListener('close', () => {
    const button = [...document.querySelectorAll('[data-select-line]')].find(button => button.dataset.rangeHunk === editorRange?.hunk && button.dataset.rangeSide === editorRange?.side && Number(button.dataset.selectLine) === editorRange?.start);
    (button || document.querySelector('[data-add-general]'))?.focus({preventScroll:true});
  });
  $('close-details').onclick = $('done-details').onclick = () => $('details-dialog').close();
  $('export').onclick = () => {
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([JSON.stringify({snapshot:snapshot.fingerprint, ...state, visualSelections:visualState}, null, 2)], {type:'application/json'}));
    link.href = url; link.download = 'review-notes.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  document.addEventListener('keydown', event => {
    if (expandedViewer.lightboxOpen) {
      if (event.key === 'Escape') { event.preventDefault(); expandedViewer.close(); }
      if (event.key === 'Tab') {
        const controls = [...$('glightbox-body').querySelectorAll('button:not([disabled]), [tabindex="0"]')].filter(control => control.getClientRects().length);
        const index = controls.indexOf(document.activeElement);
        event.preventDefault();
        controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length]?.focus({preventScroll:true});
      }
      return;
    }
    if (resizing && !event.metaKey) {
      event.preventDefault(); event.stopImmediatePropagation();
      const by = {h:1, arrowleft:1, l:-1, arrowright:-1}[event.key.toLowerCase()];
      if (by) setLedgerWidth($('ledger').getBoundingClientRect().width + by * (event.shiftKey ? 64 : 24));
      else if (event.key === 'Enter' || event.key === 'Escape') setResizing(false);
      return;
    }
    const inText = textField(event.target) || event.target.tagName === 'SELECT' || event.target.isContentEditable;
    if (event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'b' && !inText && !openOverlay()) {
      event.preventDefault();
      if (!event.repeat) openLeader([
        {key:'z', label: document.body.classList.contains('zen') ? 'Leave focus mode' : 'Focus mode', run: () => setZen(!document.body.classList.contains('zen'))},
        {key:'r', label:'Resize your review', run: () => setResizing(true)}
      ], null, true);
      return;
    }
    // Ctrl+O goes back from a definition to where the name was clicked, as an editor's jump list does.
    if (event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'o' && !inText && definitionTrail.length) { event.preventDefault(); definitionBack(); return; }
    // Ctrl+H and Ctrl+L go to the pane on the left or right, as between an editor's splits.
    if (event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && ['h', 'l'].includes(event.key.toLowerCase()) && !inText && !openOverlay()) { event.preventDefault(); movePane(event.key.toLowerCase() === 'l' ? 1 : -1); return; }
    // Only a text or a list being chosen from keeps the keys to itself; a checkbox or a radio button does not.
    if (textField(event.target) || event.target.tagName === 'SELECT' || event.target.isContentEditable || event.metaKey || event.ctrlKey || event.altKey) return;
    // The arrows are H, J, K and L.
    // (On a row of tabs they still choose the tab, and with Shift they select text.)
    const ARROWS = {ArrowLeft:'h', ArrowDown:'j', ArrowUp:'k', ArrowRight:'l'};
    const typed = event.key.toLowerCase();
    const key = (!event.shiftKey && !event.target.matches?.('[role="tab"]') && ARROWS[event.key]) || typed;
    const overlay = openOverlay();
    // With the labels up, letters choose one; anything else puts them away.
    if (hints) {
      event.preventDefault(); event.stopImmediatePropagation(); // no other shortcut may take a label's letter
      if (/^[a-z]$/.test(typed)) typeHint(typed); else endHints();
      return;
    }
    // With the menu open, the next key picks from it. Esc closes it; a key that is not on it
    // closes it and does what it always does.
    if (leader) {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); endLeader(); return; }
      if (runLeader(typed)) { event.preventDefault(); event.stopImmediatePropagation(); return; }
    }
    // Space opens the menu anywhere but in a field: the page's commands, or those of what is open over it.
    if (event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) openLeader(overlay ? overlayCommands(overlay) : leaderCommands(markKeyboardFile), overlay);
      return;
    }
    // Over the page, or in the composer: S labels what is there, I goes into its text, and Esc
    // closes the composer (a dialog or a menu closes itself). The other keys wait for the page.
    if (overlay) {
      // Over a comment that is being read: K puts it away, N and Shift+N read the next and the previous.
      if (overlay.id === 'comment-popover' && (event.key === 'K' || key === 'n')) {
        event.preventDefault(); closeComments(); setPane('main');
        if (key === 'n') stepComment(event.shiftKey ? -1 : 1, true);
        return;
      }
      if (overlay.id === 'inline-composer' && composerKey(overlay, key, event)) { event.preventDefault(); return; }
      // In the list of names or places: J and K move, L or Enter goes, H back to the names of the line.
      if (overlay === definitionMenu && ['j', 'k', 'l', 'h'].includes(key) || overlay === definitionMenu && event.key === 'Enter') {
        event.preventDefault();
        const choices = [...definitionMenu.querySelectorAll('button')];
        const at = choices.indexOf(document.activeElement);
        if (key === 'j' || key === 'k') choices[Math.max(0, Math.min(choices.length - 1, at + (key === 'j' ? 1 : -1)))]?.focus();
        else if (key === 'h') { if (definitionMenuBack) { closeDefinitionMenu(); definitionMenuBack(); } }
        else (choices[at] || choices[0])?.click();
        return;
      }
      // Q closes what is open over the page, whatever it is.
      if (key === 'q') { event.preventDefault(); overlayCommands(overlay)[0].run(); return; }
      if (key === 's') { event.preventDefault(); openHints(overlay); }
      else if (key === 'i') { const field = overlay.querySelector('textarea:not([disabled]), input[type="text"], input:not([type])'); if (field) { event.preventDefault(); field.focus(); } }
      return;
    }
    // 1 to 9 open that step of the walkthrough, with the keyboard in the sidebar.
    if (/^[1-9]$/.test(event.key) && layers[Number(event.key) - 1]) { event.preventDefault(); select(layers[Number(event.key) - 1].id); setPane('nav'); return; }
    // Tab goes round the panes; with Shift it walks the controls as it always does.
    if (event.key === 'Tab' && !event.shiftKey) { event.preventDefault(); movePane(1, true); return; }
    // In the sidebar Enter opens the row the keyboard is on and goes to read it.
    const navRow = pane === 'nav' && $('navigation').contains(document.activeElement) && document.activeElement.closest('button');
    if (event.key === 'Enter' && navRow) {
      event.preventDefault();
      if (!navRow.matches('[aria-current]')) navRow.click();
      setPane('main');
      return;
    }
    // H and L, and the arrows, never leave the pane the keyboard is in: Tab, Ctrl+H and Ctrl+L do.
    if (key === 'h' || key === 'l') {
      event.preventDefault();
      // In a conversation H goes back to the list first; on a comment L opens it.
      if (pane === 'ledger' && key === 'h' && conversation()) conversation().querySelector('[data-dcr-back]').click();
      else if (pane === 'ledger' && key === 'l') { if (!conversation() && ledgerRows().includes(document.activeElement)) document.activeElement.click(); }
      // Shift+H and Shift+L skip to the file before or after that still needs you; the keyboard stays where it is.
      else if (pane !== 'ledger' && event.shiftKey) { const at = pane; stepUnviewed(key === 'l' ? 1 : -1); setPane(at); if (at === 'nav') currentNavRow()?.scrollIntoView({block:'nearest'}); }
      // In focus mode there is one thing on the page, so from it H and L are the file before and the next.
      else if (pane !== 'ledger' && document.body.classList.contains('zen')) { const by = key === 'l' ? 1 : -1; if (pane !== 'main') setPane('main'); if (!fileReadingActive() || focusOrder[focusIndex + by]) step(by); }
      // From the reading area they are the file before and the next, never Overview or All changes;
      // from those L opens the first file.
      // In the sidebar they do nothing: J and K already open each row they reach.
      else if (pane === 'main') { stepFile(key === 'l' ? 1 : -1, true); setPane('main'); }
      return;
    }
    // I, in a conversation, starts a reply.
    if (key === 'i' && pane === 'ledger' && conversation()) { event.preventDefault(); conversation().querySelector('textarea:not([disabled])')?.focus(); return; }
    // M, or X, marks the file the keyboard is on as viewed, or not.
    if (key === 'm' || key === 'x') { event.preventDefault(); markKeyboardFile(); return; }
    // In visual mode the moves stretch the range, C comments on it, and V or Esc leaves it.
    if (visual) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (!cursorRow?.isConnected || !visual.anchor.isConnected || key === 'v' || event.key === 'Escape') { endVisual(); return; }
      if (key === 'c') { commentAtCursor(); return; }
      if (event.key === 'K') { readAtCursor(); return; }
      if ('jkdug'.includes(key) && key.length === 1) visualMove(() => cursorKey(key, event.repeat, event.shiftKey));
      else if (event.key === '{' || event.key === '}') visualMove(() => moveByBlock(event.key === '}' ? 1 : -1));
      return;
    }
    // Shift+C shows or hides the review notes and comments in the code, for a plain diff.
    if (event.key === 'C') { event.preventDefault(); $('comments-toggle').click(); return; }
    if (key === 'v' && pane === 'main' && cursor()) { event.preventDefault(); startVisual(); return; }
    if (key === 's') { event.preventDefault(); openHints(); return; }
    // On a line of a diff: D and U half a screen, G the file's ends, C comment, E edit, Enter read.
    if (pane === 'main' && cursor()) {
      // G waits for the key after it, as in Vim: G G is the file's first line and G D the definitions on the line.
      if (pendingG && Date.now() - pendingG < 1500 && !event.shiftKey && (key === 'g' || key === 'd')) {
        event.preventDefault(); pendingG = 0;
        if (key === 'g') cursorKey('g', false, false); else definitionsAtCursor();
        return;
      }
      pendingG = 0;
      if (key === 'g' && !event.shiftKey) { event.preventDefault(); pendingG = Date.now(); return; }
      // K reads the comments on the line (k alone is still up); N and Shift+N go to the next and previous one.
      if (event.key === 'K') { event.preventDefault(); readAtCursor(); return; }
      if (key === 'n') { event.preventDefault(); stepComment(event.shiftKey ? -1 : 1); return; }
      if (key === 'd' || key === 'u' || key === 'g') { event.preventDefault(); cursorKey(key, event.repeat, event.shiftKey); return; }
      if (key === 'c') { event.preventDefault(); commentAtCursor(); return; }
      if (key === 'e' || event.key === 'Enter') { if (cursorRow.querySelector('.comment-trigger')) { event.preventDefault(); openAtCursor(key === 'e'); } return; }
    }
    // [ and ]: the previous and next changed section. { and }: in a diff, the blank line before or after.
    if (event.key === '[' || event.key === ']') { event.preventDefault(); jumpSection(event.key === ']' ? 1 : -1); return; }
    if ((event.key === '{' || event.key === '}') && pane === 'main' && cursor()) { event.preventDefault(); moveByBlock(event.key === '}' ? 1 : -1); return; }
    if (key === 'o') { event.preventDefault(); select('overview'); setPane('main'); return; }
    // / finds a file or step; ? lists every key.
    if (event.key === '/') { event.preventDefault(); findInSidebar(); return; }
    if (event.key === '?') { event.preventDefault(); $('keys-dialog').showModal(); return; }
    // J and K: in the sidebar the next and previous file; when reading they scroll; in Your review
    // the next and previous comment, or the open conversation.
    if (key === 'j' || key === 'k') {
      event.preventDefault();
      if (pane === 'main' && cursor()) cursorKey(key, event.repeat);
      else if (pane === 'main') scrollReading(key === 'j' ? 1 : -1, event.repeat);
      else if (pane === 'ledger') stepLedger(key === 'j' ? 1 : -1, event.repeat);
      else { stepFile(key === 'j' ? 1 : -1); setPane('nav'); currentNavRow()?.scrollIntoView({block:'nearest'}); }
    }
    if (key === 'z') chooseReadingMode(!focusMode);
    if (key === 'f') setZen(!document.body.classList.contains('zen'));
    // Esc leaves focus mode; otherwise it closes Your review when that is open. (A conversation
    // open in it takes Esc first, to go back to the list.)
    if (event.key === 'Escape' && document.body.classList.contains('zen')) setZen(false);
    else if (event.key === 'Escape' && document.body.classList.contains('ledger-open')) { event.preventDefault(); setLedger(false); if (pane === 'ledger') setPane('main'); }
  });
  $('title').textContent = review.title;
  if (review.history) {
    const entries = (review.history.entries || []).filter(entry => Number.isInteger(entry.number) && entry.number > 0);
    $('revision-navigation').innerHTML = `<label class="revision-control"><span>Revision</span><select class="select select-sm select-bordered" aria-label="Review revision">${entries.map(entry => `<option value="${entry.number}" ${entry.number === review.history.revision ? 'selected' : ''}>Revision ${entry.number}</option>`).join('')}</select></label>`;
    $('revision-navigation').querySelector('select').onchange = event => {
      const number = Number(event.target.value);
      if (entries.some(entry => entry.number === number)) location.href = `${review.history.preview ? '' : '../'}revision-${String(number).padStart(3, '0')}.html`;
    };
  }
  // --- The bar, and every command behind ⌘K ---------------------------------------------------
  // The bar sits under what is being read and changes with it: its field asks or comments on what
  // is in front of the reader (the selected lines, the line the keyboard is on, the file, the
  // review), its one button is the next step, and going back from a definition or taking a newer
  // push shows up in it when there is one. A theme decides whether it is shown.
  const otherUnviewed = from => {
    for (let step = 1; step <= focusOrder.length; step++) {
      const at = (from + step + focusOrder.length) % focusOrder.length;
      if (at !== from && !fileViewed(files.get(focusOrder[at].file))) return at;
    }
    return -1;
  };
  // A file name in two parts, so a theme that keeps it on one line can cut the start and keep
  // the end: the last word and the extension (_test.rb), else the extension.
  function fileNameParts(name) {
    const dot = name.indexOf('.', 1), stem = dot < 0 ? name : name.slice(0, dot), ext = dot < 0 ? '' : name.slice(dot);
    const cut = Math.max(stem.lastIndexOf('_'), stem.lastIndexOf('-'));
    const at = cut > 0 && stem.length - cut + ext.length <= 16 ? cut : stem.length;
    return `<span class="name-head">${escape(name.slice(0, at))}</span><span class="name-tail">${escape(name.slice(at))}</span>`;
  }
  // A finished step's check stays on the line with the title's last word.
  function stepTitle(title, done) {
    if (!done) return escape(title);
    const cut = title.lastIndexOf(' ') + 1;
    return `${escape(title.slice(0, cut))}<span class="step-last">${escape(title.slice(cut))}<span class="step-done">${icon('check')}</span></span>`;
  }
  function barNext() {
    // With nothing left to read, pending GitHub comments make finishing that review the next step.
    const pending = ghStatus().phase === 'offline' ? 0 : ghPending();
    const finishGitHub = pending ? {label: `Finish GitHub review (${pending})`, run: () => github.provider.finish()} : null;
    // In the panel's Review tab the field asks about the review, and the pills lead back to the code.
    if (embedded && embedReview) return {meta: '', label: '', run: null};
    const reading = fileReadingActive() ? readingFile() : null;
    if (reading) {
      const viewed = fileViewed(reading), next = otherUnviewed(focusIndex);
      const meta = `${focusIndex + 1} of ${focusOrder.length}`;
      if (viewed && next < 0 && finishGitHub) return {meta, ...finishGitHub};
      // The panel has no Overview: its last file leads to Your review.
      return {meta, label: viewed ? (next >= 0 ? 'Next file' : embedded ? 'Your review' : 'Overview') : next >= 0 ? 'Reviewed, next' : 'Reviewed',
        run: () => { if (!viewed) markViewed(reading, true); if (next >= 0) focusFile(next); else if (embedded) setLedger(true); else select('overview'); }};
    }
    if (layers.some(layer => layer.id === state.view)) {
      const meta = $('position').textContent;
      if (!$('next').disabled) return {meta, label: 'Next step', run: () => $('next').click()};
      // The last step leads on to what is left; with nothing left, the bar offers what ends the review.
      const after = afterLastStep();
      if (after?.file) return {meta, label: after.label, run: goAfterLastStep};
    }
    if (diffReading()) {
      const list = diffView(state.view).files, view = state.view, file = readingFile();
      const viewed = !!file && fileViewed(file);
      const next = [...list.keys()].map(step => (sinceIndex + 1 + step) % list.length).find(at => at !== sinceIndex && !state.viewedFiles.includes(list[at].path));
      const meta = `${sinceIndex + 1} of ${list.length}`;
      if (viewed && next === undefined) return {meta, label: '', run: null};
      return {meta, label: viewed ? 'Next file' : next !== undefined ? 'Reviewed, next file' : 'Reviewed',
        run: () => { if (file && !viewed) markViewed(file, true); if (next !== undefined) sinceFile(next, view); else render(); }};
    }
    const next = otherUnviewed(-1);
    if (next >= 0) return {meta: '', label: state.viewedFiles.length ? 'Continue reading' : 'Start reading', run: () => (focusMode ? focusFile(next) : select(focusOrder[next].layer.id))};
    if (finishGitHub) return {meta: '', ...finishGitHub};
    const todo = document.querySelector('.dcr-todo-link');
    if (todo && !todo.hidden && !/^0\b/.test(todo.textContent.trim())) return {meta: '', label: todo.textContent.trim(), run: () => todo.click()};
    // Everything read and settled: what the served review would do next (publish it, or see it published).
    const publish = document.getElementById('dcr-publish');
    if (publish && !publish.hidden) return {meta: '', label: publish.textContent.trim(), run: () => publish.click()};
    return state.view === 'overview' ? {meta: '', label: '', run: null} : {meta: '', label: 'Your review', run: () => setLedger(true)};
  }
  // What the field would be about: the selected lines, else the line the keyboard is on, else the
  // top of the file being read, else the review as a whole.
  function barAnchor() {
    if (embedded && embedReview) return null;
    if (selection) return selection;
    const line = $('content').querySelector('tr.is-cursor [data-select-line]') || (pagedReading() ? $('content').querySelector('[data-select-line]') : null);
    return line ? {hunk: line.dataset.rangeHunk, side: line.dataset.rangeSide, start: Number(line.dataset.selectLine), end: Number(line.dataset.selectLine)} : null;
  }
  let barRun = null;
  function updateBar() {
    queueBar.pending = false;
    const ask = composerMode() === 'agent';
    const where = embedded && embedReview ? 'this review' : selection ? `line${selection.start === selection.end ? ` ${selection.start}` : `s ${selection.start}–${selection.end}`}` : pagedReading() ? 'this file' : state.view === 'overview' ? 'this review'  : layers.some(layer => layer.id === state.view) ? 'this step' : 'these changes';
    const prompt = selection ? `${ask ? 'Ask about' : 'Comment on'} ${where}` : ask ? `Ask about ${where}` : `Comment on ${where}`;
    if ($('bar-input').placeholder !== prompt) { $('bar-input').placeholder = prompt; $('bar-input').setAttribute('aria-label', prompt); }
    // The agent running the review is a dot: its colour says whether one is listening or working.
    const chip = document.getElementById('dcr-presence');
    $('bar-agent').hidden = !chip;
    // The agent's mark with its PresenceDot on its corner, drawn again when either changes.
    const tone = chip?.dataset.tone || 'off';
    const slug = mainAgent();
    if (chip && ($('bar-agent').dataset.tone !== tone || $('bar-agent').dataset.agent !== slug)) { $('bar-agent').dataset.tone = tone; $('bar-agent').dataset.agent = slug; $('bar-agent').innerHTML = `<span class="ui-presence">${UI.Avatar({agent: slug, size: 'xs', className: 'bar-agent-mark'})}${UI.PresenceDot(tone)}</span>`; }
    if (chip && $('bar-agent').title !== chip.title) { $('bar-agent').title = chip.title; $('bar-agent').setAttribute('aria-label', chip.getAttribute('aria-label') || chip.title); }
    // On the Overview there is no way back to it, however the reader got here.
    if (state.view === 'overview') while (definitionTrail.at(-1)?.view === 'overview') definitionTrail.pop();
    const last = drawBack();
    $('bar-back').hidden = !last;
    if (last) $('bar-back').textContent = `← Back to ${last.label}`;
    const update = document.getElementById('dcr-update');
    const stale = !!update && !update.hidden && !update.disabled && update.classList.contains('is-stale');
    $('bar-update').hidden = !stale;
    if (stale) $('bar-update').textContent = update.textContent.trim();
    // With words in the field, the button says what Enter does with them.
    const typed = $('bar-input').value.trim() ? {label: `${composerMode() === 'agent' ? 'Ask' : 'Comment'} ↵`, run: () => $('bar-form').requestSubmit()} : null;
    const next = typed || barNext();
    barRun = next.run;
    // What is left to settle, when the button says something else: a note that takes you there.
    const todo = document.querySelector('.dcr-todo-link');
    const left = !next.meta && todo && !todo.hidden && !/^0\b/.test(todo.textContent.trim()) && todo.textContent.trim() !== next.label ? todo.textContent.trim() : '';
    // While the agent changes the code for a comment, the bar says so and takes you to it; its edge carries a trail.
    const working = !next.meta && chip && !chip.hidden ? chip.dataset.working || '' : '';
    $('review-bar').classList.toggle('is-working', !!working);
    // Comments not sent yet (or pending in your GitHub review): the bar says so, and pressing it opens Review and send.
    const unsent = !next.meta && !working && chip?.dataset.unsent || '';
    $('bar-meta').textContent = next.meta || working || unsent || left;
    $('bar-meta').classList.toggle('is-link', !!(working || unsent || left));
    if (working) $('bar-meta').dataset.dcrShow = chip.dataset.workingId; else delete $('bar-meta').dataset.dcrShow;
    $('bar-meta').toggleAttribute('data-open-send', !!unsent && !chip.dataset.unsentGithub);
    $('bar-meta').toggleAttribute('data-gh-finish', !!unsent && !!chip.dataset.unsentGithub);
    // The stacked bar's strip: who answers and on what, and the same note.
    const who = chip?.dataset.ran || '';
    if ($('bar-who').textContent !== who) $('bar-who').textContent = who;
    $('bar-left').hidden = !$('bar-meta').textContent;
    if ($('bar-left').textContent !== $('bar-meta').textContent) $('bar-left').textContent = $('bar-meta').textContent;
    $('bar-left').disabled = !(working || unsent || left);
    $('bar-action').hidden = !next.run;
    $('bar-action').textContent = next.label;
  }
  // Declared as a function so what runs while the page is being built can already ask for it.
  function queueBar() { if (queueBar.pending) return; queueBar.pending = true; requestAnimationFrame(updateBar); }
  $('bar-action').addEventListener('click', () => { barRun?.(); queueBar(); });
  document.addEventListener('dcr:agent', queueBar); // the agent took something, or finished it
  $('bar-back').addEventListener('click', () => definitionBack());
  $('bar-meta').addEventListener('click', () => { if ($('bar-meta').classList.contains('is-link') && !$('bar-meta').dataset.dcrShow && !$('bar-meta').matches('[data-open-send],[data-gh-finish]')) document.querySelector('.dcr-todo-link')?.click(); });
  $('bar-left').addEventListener('click', () => $('bar-meta').click());
  $('bar-update').addEventListener('click', () => document.getElementById('dcr-update')?.click());
  $('bar-nav').addEventListener('click', () => $('nav-toggle').click());
  $('progress-list').addEventListener('toggle', event => {
    if (event.newState !== 'open') return;
    $('progress-list').innerHTML = progressListHTML();
    const at = $('progress-need').getBoundingClientRect();
    $('progress-list').style.left = `${Math.max(8, at.left)}px`;
    $('progress-list').style.bottom = `${Math.max(8, innerHeight - at.top + 10)}px`;
  });
  $('progress-list').addEventListener('click', event => { if (event.target.closest('[data-file-link]')) $('progress-list').hidePopover(); });
  // The field grows with what is written, and the bar takes its tall shape once the text wraps.
  const fitBarInput = () => {
    const field = $('bar-input');
    field.style.height = 'auto';
    const tall = field.scrollHeight > 32;
    $('review-bar').classList.toggle('is-tall', tall);
    field.style.height = `${Math.min(field.scrollHeight, 202)}px`;
    field.classList.toggle('is-full', field.scrollHeight > 202);
  };
  $('bar-input').addEventListener('input', () => { fitBarInput(); queueBar(); });
  // Enter sends, as in a chat; Shift Enter starts a new line.
  $('bar-input').addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    $('bar-form').requestSubmit();
  });
  $('bar-form').addEventListener('submit', event => {
    event.preventDefault();
    const entered = splitComment($('bar-input').value);
    if (!entered.subject) return;
    const ask = composerMode() === 'agent', line = barAnchor();
    const comment = {...(line ? {hunk: line.hunk, side: line.side, start: line.start, end: line.end} : {general: true}), id: `mine-${crypto.randomUUID()}`, at: new Date().toISOString(),
      label: ask ? 'question' : 'thought', decoration: 'non-blocking', audience: ask ? 'agent' : 'pr', subject: entered.subject, discussion: entered.discussion};
    $('bar-input').value = '';
    fitBarInput();
    queueBar();
    commitComment(comment, ask ? false : undefined);
    if (ask) composer.sender(comment.id, 'ask');
  });
  // The served review's own buttons (Update, what is left to settle) change without the page drawing again.
  if (typeof MutationObserver !== 'undefined') document.querySelectorAll('.header-actions, .review-toolbar').forEach(node => new MutationObserver(queueBar).observe(node, {subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class', 'disabled', 'data-tone', 'data-working', 'data-unsent', 'title']}));

  // ⌘K: everything the page can do, the steps, the files and the code, narrowed as you type.
  let paletteRows = [], paletteAt = 0;
  // The side panel's review in a full browser tab: the same page and place, in its own appearance.
  const openInBrowser = () => window.open(`${location.origin}${location.pathname}${location.hash}`, '_blank', 'noopener');
  function paletteCommands() {
    const press = id => () => $(id).click();
    const reading = pagedReading() ? readingFile() : null;
    const revisions = $('revision-navigation').querySelector('select');
    const update = document.getElementById('dcr-update');
    const qa = document.querySelector('#dcr-try [data-try="qa"]');
    const next = barNext();
    return [
      next.run && {label: next.label, run: next.run},
      embedded && /^https?:$/.test(location.protocol) && {label: 'Open in your browser', run: openInBrowser},
      reading && {label: fileViewed(reading) ? 'Mark this file as not reviewed' : 'Mark this file reviewed', keys: 'm', run: () => markViewed(reading, !fileViewed(reading))},
      ...leaderCommands(markKeyboardFile).filter(command => command.key !== ' ').map(command => ({label: command.label, keys: `space ${command.key}`, run: command.run})),
      document.getElementById('dcr-presence') && !agentChip() && {label: 'Agents and adversaries', run: () => openSettings('agents')},
      document.querySelector('[data-dcr-export]') && {label: 'Export your review', run: () => document.querySelector('[data-dcr-export]').click()},
      qa && {label: 'Start QA review', run: () => qa.click()},
      document.getElementById('qa-panel') && {label: 'Record the app yourself', run: () => { select('overview'); document.body.classList.add('qa-recorder-shown'); requestAnimationFrame(() => document.getElementById('qa-panel')?.scrollIntoView({block: 'center'})); }},
      document.querySelector('#dcr-try [data-open-previews]') && {label: 'Open previews of the changed templates', run: () => openStage()},
      document.querySelector('.risk-redo') && {label: 'Rank the risky files again', run: () => { select('overview'); document.querySelector('.risk-redo')?.click(); }},
      lastView && state.view !== 'since' && {label: `See what the last update changed (revision ${review.history.revision})`, run: () => select('since')},
      uncommittedView && state.view !== 'uncommitted' && {label: 'See what is not committed', run: () => select('uncommitted')},
      review.history && {label: 'All revisions of this review', run: () => { location.href = `${review.history.preview ? '' : '../'}index.html`; }},
      update && !update.hidden && !update.disabled && {label: update.textContent.trim() === 'Update' ? 'Update the review to the code as it is' : update.textContent.trim(), run: () => update.click()},
      ...[...(revisions?.options || [])].filter(option => !option.selected).map(option => ({label: `Open ${option.textContent.trim()}`, run: () => { revisions.value = option.value; revisions.onchange({target: revisions}); }})),
      {label: focusMode ? 'Read as a walkthrough' : 'Read file by file', keys: 'z', run: press(focusMode ? 'walkthrough' : 'focus')},
      {label: document.body.classList.contains('zen') ? 'Leave focus mode' : 'Focus mode', keys: 'f', run: () => setZen(!document.body.classList.contains('zen'))},
      {label: 'Diff: unified', run: press('unified')},
      {label: 'Diff: split', run: press('split')},
      {label: $('comments-toggle').checked ? 'Hide review comments in the code' : 'Show review comments in the code', run: press('comments-toggle')},
      {label: $('whitespace-toggle').checked ? 'Show whitespace changes' : 'Ignore whitespace changes', run: press('whitespace-toggle')},
      {label: 'Appearance: light', run: press('mode-light')},
      {label: 'Appearance: dark', run: press('mode-dark')},
      {label: 'Appearance: as the system', run: press('mode-system')}
    ].filter(Boolean).map(command => ({...command, group: 'Commands'}));
  }
  function paletteFind(typed) {
    const query = typed.trim().toLowerCase();
    const commands = paletteCommands();
    if (!query) return commands;
    const words = query.split(/\s+/);
    const has = text => { const lower = text.toLowerCase(); return words.every(word => lower.includes(word)); };
    const first = (a, b) => Number(b.label.toLowerCase().startsWith(query)) - Number(a.label.toLowerCase().startsWith(query));
    const steps = layers.filter(layer => has(`${layer.title} ${layer.group.title}`)).map(layer => ({group: 'Steps', label: layer.title, detail: layer.group.title === layer.title ? '' : layer.group.title, run: () => { select(layer.id); setPane('main'); }}));
    const found = focusOrder.filter(entry => has(files.get(entry.file).path)).map(entry => ({group: 'Files', code: true, label: files.get(entry.file).path, detail: fileViewed(files.get(entry.file)) ? 'reviewed' : '', run: () => { navigateFile(entry.layer, entry.file); setPane('main'); }}));
    const lines = [];
    for (const entry of focusOrder) {
      if (lines.length >= 8) break;
      linesFound(entry.file, query).slice(0, 2).forEach(line => lines.push({group: 'In the code', code: true, label: line.text.trim(), html: matchSnippet(line.text, query), detail: `${files.get(entry.file).path.split('/').pop()}:${line.number}`,
        run: () => openMatch({dataset: {matchFile: entry.file, matchLayer: entry.layer.id, matchSide: line.side, matchLine: String(line.number), ...(line.full ? {matchFull: ''} : {})}})}));
    }
    return [...commands.filter(command => has(command.label)).sort(first), ...steps.sort(first).slice(0, 6), ...found.sort(first).slice(0, 8), ...lines.slice(0, 8)];
  }
  function renderPalette() {
    paletteRows = paletteFind($('palette-input').value);
    paletteAt = Math.max(0, Math.min(paletteRows.length - 1, paletteAt));
    let group = null;
    $('palette-list').innerHTML = paletteRows.length ? paletteRows.map((row, index) => {
      const heading = row.group === group ? '' : `<h2>${escape(row.group)}</h2>`;
      group = row.group;
      return `${heading}<button type="button" role="option" id="palette-row-${index}" data-palette="${index}" aria-selected="${index === paletteAt}"><span class="${row.code ? 'palette-code' : ''}">${row.html || escape(row.label)}</span>${row.detail ? `<small>${escape(row.detail)}</small>` : ''}${row.keys ? `<kbd>${escape(row.keys)}</kbd>` : ''}</button>`;
    }).join('') : '<p>Nothing in this review matches.</p>';
    $('palette-input').setAttribute('aria-activedescendant', paletteRows.length ? `palette-row-${paletteAt}` : '');
    $('palette-list').querySelector('[aria-selected="true"]')?.scrollIntoView({block: 'nearest'});
  }
  function openPalette() {
    if ($('palette').open) { $('palette').close(); return; }
    endLeader();
    $('palette-input').value = '';
    paletteAt = 0;
    renderPalette();
    $('palette').showModal();
    $('palette-input').focus();
  }
  function runPalette(index) {
    const row = paletteRows[index];
    $('palette').close();
    row?.run();
    queueBar();
  }
  $('palette-input').addEventListener('input', () => { paletteAt = 0; renderPalette(); });
  $('palette-input').addEventListener('keydown', event => {
    const by = {ArrowDown: 1, ArrowUp: -1}[event.key] || (event.ctrlKey && {n: 1, p: -1}[event.key]);
    if (by) { event.preventDefault(); paletteAt = (paletteAt + by + paletteRows.length) % (paletteRows.length || 1); renderPalette(); }
    if (event.key === 'Enter') { event.preventDefault(); runPalette(paletteAt); }
    event.stopPropagation(); // the page's own single-key shortcuts stay out of the field
  });
  $('palette-list').addEventListener('click', event => { const row = event.target.closest('[data-palette]'); if (row) runPalette(Number(row.dataset.palette)); });
  $('palette').addEventListener('click', event => { if (event.target === $('palette')) $('palette').close(); });
  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') { event.preventDefault(); event.stopImmediatePropagation(); openPalette(); }
  }, true);

  // A served review names the checkout's workspace (orion) when it has one, since its folder name
  // is often an app's id (t3-c6839a9e).
  const workspace = document.querySelector('meta[name="dcr-workspace"]')?.content;
  document.title = `${workspace ? `[${workspace}] ` : ''}${review.title} · Dynamic Code Reviews`;
  $('repo-label').textContent = workspace || snapshot.repo.split('/').pop();
  const scope = ReviewTools.scopeLabel(snapshot, review);
  $('scope').innerHTML = `<span class="badge neutral" title="${escape(scope)}">${escape(scope)}</span>`;
  if (embedded) {
    // Beside an agent's thread, what is not committed is what the agent is changing: read it first.
    if (uncommittedView && !location.hash) state.scope = 'uncommitted';
    // Your review takes the code's place under the bar, in the same grid cell.
    $('embed-sheet').after?.($('ledger'));
    $('embed-bar').addEventListener('click', embedClick);
    $('embed-sheet').addEventListener('click', embedClick);
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && embedSheet) { embedSheet = null; renderEmbed(); } });
  }
  let forced = null;
  try { forced = sessionStorage.getItem('dcr-land'); sessionStorage.removeItem('dcr-land'); } catch { /* opens where the reader stopped */ }
  // This tab's own note of the place is newer than what the server had time to take in before a refresh.
  const placeKey = `dcr-place:${storageKey}`;
  try { const place = JSON.parse(sessionStorage.getItem(placeKey) || 'null'); if (place) { saved.view = place.view; state.navFile = place.navFile; state.scroll = place.scroll; } } catch { /* the saved place stands */ }
  state.view = ReviewTools.landing(location.hash.slice(1), saved.view, views(), forced);
  if (state.view !== saved.view) state.navFile = null;
  // The address says where the reader is, unless it names something else of the page's (#app, the running app).
  if (!location.hash || views().includes(location.hash.slice(1))) history.replaceState(null, '', `#${state.view}`);
  window.addEventListener('hashchange', () => {
    const view = location.hash.slice(1);
    if (views().includes(view)) select(view);
  });
  const initialFile = focusOrder.findIndex(entry => entry.layer.id === state.view && (!state.navFile || entry.file === state.navFile));
  if (initialFile >= 0) focusIndex = initialFile;
  setFontSize(state.codeFontSize);
  // The place in the file comes back too, once the page is drawn, and is kept as the reader scrolls.
  const here = () => `${state.view}:${state.navFile || ''}`;
  if (state.scroll?.at === here()) requestAnimationFrame(() => $('content').scrollTo({top: state.scroll.top, behavior: 'instant'}));
  let scrollSaved = null;
  const saveScroll = () => { clearTimeout(scrollSaved); state.scroll = {at: here(), top: Math.round($('content').scrollTop)}; persist(); };
  $('content').addEventListener('scroll', () => { clearTimeout(scrollSaved); scrollSaved = setTimeout(saveScroll, 500); }, {passive: true});
  // Leaving at once (a refresh, a closed tab) still keeps the place.
  window.addEventListener('pagehide', () => {
    saveScroll();
    try { sessionStorage.setItem(placeKey, JSON.stringify({view: state.view, navFile: state.navFile, scroll: state.scroll})); } catch { /* the server's copy is the fallback */ }
  });
  render();
})();
