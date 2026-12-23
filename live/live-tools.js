/* Pure helpers for the served review's conversation layer. Loaded only by `dcr serve`. */
'use strict';
// Under Node (the tests) the components load from their files; the page has them inline already.
if (typeof module === 'object' && !globalThis.UI?.Avatar) {
  const fs = require('node:fs'), path = require('node:path'), dir = path.join(__dirname, '../assets/components');
  ['ui.js', 'agent-mark.js', 'avatar.js', ...fs.readdirSync(dir).filter(name => name.endsWith('.js')).sort()].filter((name, at, all) => all.indexOf(name) === at).forEach(name => require(path.join(dir, name)));
}
globalThis.LiveTools = (() => {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
  const PERSONAL = /^mine-/;

  // --- who wrote it ------------------------------------------------------------------------------
  // Faces and names come from the page's components (Avatar, AgentMark); messages from before
  // agents were named stay "Agent".
  const UI = globalThis.UI;
  const agentInfo = UI.agentInfo;
  const face = (slug, size = 'md', className = '', ran = null) => UI.Avatar({agent: slug, size, className, model: ran?.model, effort: ran?.effort});
  // The reader by their GitHub handle, else You when the server could not tell.
  const youName = me => me?.login || 'You';
  const personName = person => `@${person?.login || 'someone'}`;
  // The model and effort behind an agent's words, tiny and muted; nothing when it did not say.
  const modelHTML = item => {
    const text = globalThis.ReviewTools?.modelText(item?.model, item?.effort);
    return text ? `<span class="dcr-model" title="Model and effort">${escape(text)}</span>` : '';
  };
  const VERDICTS = {
    agree: {label: 'Agrees', short: 'Agree', tone: 'agree'},
    mostly: {label: 'Mostly agrees', short: 'Mostly', tone: 'mostly'},
    partly: {label: 'Partly agrees', short: 'Partly', tone: 'partly'},
    disagree: {label: 'Disagrees', short: 'Disagree', tone: 'disagree'}
  };
  const VERDICT_ICON = {
    agree: '<path d="M20 6 9 17l-5-5"/>',
    mostly: '<path d="M20 6 9 17l-5-5"/>',
    partly: '<path d="M5 12h14"/>',
    disagree: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'
  };
  const verdictIcon = verdict => `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${VERDICT_ICON[verdict] || ''}</svg>`;
  const verdictHTML = verdict => VERDICTS[verdict] ? `<span class="dcr-verdict dcr-v-${verdict}">${verdictIcon(verdict)}${VERDICTS[verdict].label}</span>` : '';
  // What the reader does first with a comment the agent wrote, by what the comment is: something
  // wrong is fixed, a proposal applied, a question answered (and acted on with that answer), and a
  // note only read. kind is what the agent is asked for; act names its button, null when there is none.
  const ACTIONS = [
    {kind: 'fix', act: 'Fix this', busy: 'Fixing…', labels: ['issue', 'typo', 'todo', 'chore']},
    {kind: 'apply', act: 'Apply this', busy: 'Applying…', labels: ['suggestion', 'nitpick', 'polish', 'quibble']},
    {kind: 'answer', act: 'Act on this', busy: 'Working on it…', labels: ['question', 'thought']},
    {kind: 'none', act: null, busy: null, labels: ['note', 'praise']}
  ];
  const commentAction = label => ACTIONS.find(entry => entry.labels.includes(label)) || ACTIONS[0];
  // What the review's agent found became of a comment once the code changed (`dcr reply --outcome`).
  const OUTCOMES = {addressed: 'Addressed', 'still-applies': 'Still applies', 'not-relevant': 'No longer relevant'};
  // Addressed and No longer relevant both say the comment is dealt with; Still applies says it is not.
  const SIDES = {addressed: 'dealt', 'not-relevant': 'dealt', 'still-applies': 'applies'};
  const WORD = /(addressed|still applies|no longer relevant|not relevant)/i;
  const wordOf = said => { const text = said.toLowerCase(); return text === 'addressed' ? 'addressed' : text === 'still applies' ? 'still-applies' : 'not-relevant'; };
  // An agent's own word on what became of a comment, and its reasons without it. The word is the
  // answer's first, or (an agent that thinks aloud first) a sentence of its own, or in bold; what
  // came before it is dropped. No word: null, and the answer as it is.
  function outcomeWord(answer) {
    const text = String(answer || '').trim();
    const first = text.match(new RegExp(`^\\W*${WORD.source}\\b[\\s.:*]*`, 'i')); // not past the word's own punctuation: the reasons may start with code
    const later = first || text.match(new RegExp(`(?:\\*\\*\\s*|(?<=[.!?:\\n])\\s*)${WORD.source}(?:\\s*[.:]\\s*\\*{0,2}|\\s*\\*\\*|\\s*\\n)\\s*`, 'i'));
    return later ? {word: wordOf(later[1]), rest: text.slice(later.index + later[0].length).trim()} : {word: null, rest: text};
  }
  // How a comment closes once its code changed: what the review's agent and each agent that
  // checked on its own say became of it, one row each, and how that adds up. settled: all who
  // said say it is dealt with. applies: all say it still applies. differ: they are on both
  // sides. waiting: some have not answered and those who did are on one side. null: nobody said.
  function closure(thread) {
    const outcome = thread?.outcome;
    if (!OUTCOMES[outcome?.verdict]) return null;
    const own = [...(thread.messages || [])].reverse().find(message => message.author === 'agent' && !message.role && message.outcome);
    const rows = [{agent: outcome.agent || own?.agent || null, main: true, word: outcome.verdict, body: own?.body || '', model: own?.model, effort: own?.effort, at: outcome.at}];
    (thread.messages || []).forEach(message => {
      if (message.role !== 'adversary' || message.about !== 'outcome') return;
      const said = outcomeWord(message.body);
      rows.push({agent: message.agent, word: said.word, body: said.rest, model: message.model, effort: message.effort, at: message.at});
    });
    // A failure counts only when it was asking about this outcome: one from checking the comment
    // itself (carried over from an earlier revision) says nothing of the fix. Failures before they
    // recorded their kind are placed by time.
    const ofOutcome = opinion => opinion.kind ? opinion.kind === 'outcome' : String(opinion.at || '') >= String(outcome.at || '');
    Object.entries(thread.opinions || {}).forEach(([agent, opinion]) => {
      if (opinion.error ? !ofOutcome(opinion) : opinion.about !== 'outcome') return;
      if (opinion.error) { if (agent !== rows[0].agent && !(thread.waiting_on || []).includes(agent)) rows.push({agent, word: null, failed: true, body: ''}); return; }
      const said = outcomeWord(opinion.body);
      rows.push({agent, word: said.word, body: said.rest, model: opinion.model, effort: opinion.effort, at: opinion.at});
    });
    const waiting = (thread.waiting_on || []).filter(agent => !rows.some(row => row.agent === agent && !row.main));
    const sides = new Set(rows.map(row => SIDES[row.word]).filter(Boolean));
    const state = sides.size > 1 ? 'differ' : waiting.length ? 'waiting' : sides.has('applies') ? 'applies' : 'settled';
    return {state, rows, waiting, revision: outcome.revision, side: SIDES[outcome.verdict]};
  }
  // Dealt with, and every agent that checked on its own says so too: nothing is left for the
  // reader, so the comment closes by itself. One check that failed or gave no clear answer, or
  // no check at all, leaves it to the reader.
  function confirmed(thread) {
    const closing = closure(thread);
    const checks = closing?.rows.slice(1) || [];
    return closing?.state === 'settled' && checks.length > 0 && checks.every(row => SIDES[row.word] === 'dealt');
  }
  // A review comment closes by itself once every agent confirms it is dealt with, whatever dealt
  // with it: a change to its own lines, a fix asked for on it, or the fix of another comment, which
  // leaves no mark on this one. The reader's own comments are theirs to close.
  function closesItself(comment, thread) {
    return !comment.personal && confirmed(thread);
  }
  // A comment sent to GitHub, or waiting in the reader's GitHub review, is done with here: what comes
  // back from GitHub is the one to follow. A comment that came from GitHub stays open: answering it
  // does not end that conversation.
  function leftForGitHub(comment, github) {
    return !comment.author && !!(github?.pending?.[comment.id] || github?.posted?.[comment.id]);
  }
  // The closing block of a comment's thread. It tells it as it happened: what the review's agent
  // did or found, in its own words, then who checked that on their own, a few words each. A
  // check that confirms stays a name on one line (it opens to its reasons); one that does not
  // is shown with its reasons, since that is what the reader has to weigh. Each thing is said
  // once: the headline is what became of it, and the checks say who agrees. open: the agents the
  // reader toggled. resolve: the comment's id while it is not resolved. still: it can be sent
  // back to the agent as a fix. plain: offer Resolve (and Fix this) here; a card has them in its footer.
  // resolved: the reader closed it; their word ends any disagreement, so nothing asks them to decide.
  function closureHTML(thread, {resolve = null, still = false, open = [], plain = true, resolved = false} = {}) {
    const closing = closure(thread);
    if (!closing) return '';
    const toggled = new Set(open);
    const [main, ...checks] = closing.rows;
    const fixed = thread.fix?.state === 'done' && closing.side === 'dealt';
    const name = row => agentInfo(row.agent).name;
    const against = checks.filter(row => SIDES[row.word] && SIDES[row.word] !== closing.side);
    const head = resolved ? 'Resolved' : closing.state === 'differ' ? 'Not settled' : closing.side === 'applies' ? 'Still applies' : fixed ? 'Fixed' : 'No longer a problem';
    // Only a disagreement needs a sentence: the headline no longer says what the agent found.
    const differ = closing.state === 'differ' && !resolved;
    const note = differ ? `${names(against.map(name))} ${against.length === 1 ? 'says' : 'say'} ${closing.side === 'dealt' ? 'it still applies' : 'it is dealt with'}. You decide.` : '';
    const did = !differ ? '' : fixed ? 'fixed it' : {addressed: 'says the new code deals with it', 'not-relevant': 'says it no longer matters', 'still-applies': 'says it still applies'}[main.word];
    const said = row => row.failed ? 'did not answer' : !SIDES[row.word] ? 'gave no clear answer' : SIDES[row.word] === closing.side ? 'agrees' : SIDES[row.word] === 'applies' ? 'says it still applies' : 'says it is dealt with';
    const chevron = '<svg class="dcr-op-chevron" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
    // One that does not agree is open until the reader closes it; the others open when asked.
    const isOpen = row => String(row.body || '').trim() && (against.includes(row) ? !toggled.has(row.agent) : toggled.has(row.agent));
    // A list, the ones that disagree first: each check is a line of its own, and opened, its reasons
    // unfold under that line, which already says who and what, so nothing above them repeats it.
    // The model is in the face's tip, as everywhere.
    const listed = [...against, ...checks.filter(row => !against.includes(row))];
    const chips = listed.map(row => {
      const tone = row.failed || !SIDES[row.word] ? 'none' : SIDES[row.word] === closing.side ? 'agree' : 'disagree';
      const chip = `${face(row.agent, 'sm', '', row)}<strong>${escape(name(row))}</strong><span class="dcr-check-said dcr-v-${tone}">${said(row)}</span>`;
      const line = String(row.body || '').trim() ? `<button type="button" class="dcr-check${isOpen(row) ? ' is-open' : ''}" data-dcr-opinion="${escape(row.agent)}" aria-expanded="${!!isOpen(row)}">${chip}${chevron}</button>` : `<span class="dcr-check">${chip}</span>`;
      return `<li>${line}${isOpen(row) ? `<div class="dcr-check-body"><div class="dcr-body">${markdown(row.body)}</div></div>` : ''}</li>`;
    }).join('') + closing.waiting.map(agent => `<li><span class="dcr-check is-waiting">${face(agent, 'sm')}<strong>${escape(agentInfo(agent).name)}</strong><span class="dcr-check-said dcr-v-none">is checking</span><span class="dcr-typing" aria-hidden="true"><i></i><i></i><i></i></span></span></li>`).join('');
    // On a card, Resolve and Fix this are the footer's, at its right (live.js); elsewhere they close the block.
    const id = resolve && escape(resolve);
    const buttons = !id || !plain ? '' : differ
      ? `${still ? UI.Button({label: 'Fix this', variant: null, attrs: {'data-dcr-still': resolve, 'data-dcr-side': 'applies'}}) : ''}${UI.Button({label: 'Resolve', variant: null, attrs: {'data-resolve': resolve, 'data-dcr-side': 'dealt'}})}`
      : UI.Button({label: 'Resolve', variant: closing.state === 'settled' ? 'primary' : null, attrs: {'data-resolve': resolve, 'data-dcr-side': closing.side}});
    return `<section class="dcr-closure dcr-c-${resolved ? 'settled' : closing.state}" aria-label="What became of this comment"><header class="dcr-closure-head"><strong>${head}</strong>${note ? `<span>${escape(note)}</span>` : ''}<span class="dcr-closure-rev">revision ${escape(closing.revision)}</span></header>`
      + `<div class="dcr-closure-main">${face(main.agent, 'sm', '', main)}<div class="dcr-closure-told"><p class="dcr-closure-by"><strong>${escape(name(main))}</strong>${did ? ` ${did}` : ''}${modelHTML(main)}</p>${String(main.body || '').trim() ? `<div class="dcr-body">${markdown(main.body)}</div>` : ''}`
      + `${chips ? `<ul class="dcr-checks" aria-label="Checked by">${chips}</ul>` : ''}</div></div>${buttons ? `<div class="dcr-closure-actions">${buttons}</div>` : ''}</section>`;
  }
  const modelText = item => globalThis.ReviewTools?.modelText(item?.model, item?.effort) || '';
  const names = list => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
  const progressKey = (snapshot, review) => `dynamic-review:${snapshot.fingerprint}${review.history ? `:${review.history.series}:${review.history.revision}` : ''}`;

  // Every comment the reader can send: the agent's findings and the reader's own.
  function allComments(review, saved = {}) {
    const generated = globalThis.ReviewTools.overviewFeedback(review).comments.map(comment => ({...comment, personal: false}));
    const personal = (Array.isArray(saved.personalComments) ? saved.personalComments : []).filter(comment => PERSONAL.test(comment.id)).map(comment => ({...comment, personal: true}));
    return [...generated, ...personal];
  }

  // The text the agent receives for a first send: the same captured code and comment as
  // "Copy for LLMs", plus anything the reader wrote while composing.
  // Second opinions other agents already gave on it come along, shortened.
  function sendText(snapshot, review, comment, note = '', thread = null) {
    let text = globalThis.ReviewTools.commentText(snapshot, {...comment, resolved: false}, review.qa, {conversation: false});
    const opinions = [
      ...(thread?.messages || []).filter(message => message.role === 'adversary').map(message => [message.agent, 'second reviewer', message.verdict, message.body]),
      ...Object.entries(thread?.opinions || {}).filter(([, opinion]) => opinion.body).map(([agent, opinion]) => [agent, null, opinion.verdict, opinion.short || opinion.body])
    ].map(([agent, role, verdict, body]) => {
      const said = [role, VERDICTS[verdict]?.label.toLowerCase()].filter(Boolean).join(', ');
      const short = body.length > 700 ? `${body.slice(0, 700)}…` : body;
      return `- ${agentInfo(agent).name}${said ? ` (${said})` : ''}: ${short.replace(/\s*\n\s*/g, ' ')}`;
    });
    if (opinions.length) text += `\n\nSecond opinions from other agents:\n${opinions.join('\n')}`;
    return note.trim() ? `${text}\n\nReviewer's message:\n${note.trim()}` : text;
  }

  // Comments the reader wrote for the agent and has not sent. Resolved ones are skipped; findings
  // are the agent's own, and a PR comment is meant for GitHub, so neither is a "draft".
  function drafts(comments, threads, resolved = []) {
    return comments.filter(comment => comment.personal && comment.audience !== 'pr' && !resolved.includes(comment.id) && !threads[comment.id]?.live && threads[comment.id]?.delivery !== 'sent');
  }

  const actionLabel = thread => thread?.live ? 'Reply' : 'Ask agent';

  // --- reading an agent's answer -----------------------------------------------------------------
  // An answer saved while its verdict was cut off too greedily lost the backtick its reasons
  // began with; with an odd number of them left, it is put back so the code reads as code.
  const mend = text => { const said = String(text ?? ''); return !said.includes('```') && (said.match(/`/g) || []).length % 2 && !said.startsWith('`') ? `\`${said}` : said; };
  const markdown = text => globalThis.ReviewTools.markdown(mend(text));

  // The start of an answer as plain text for a narrow list: its first paragraph with the Markdown marks
  // removed. Underscores stay; they are part of identifiers such as `to_params`.
  const snippet = text => String(text ?? '').replace(/```[\s\S]*?(```|$)/g, '\n\n').split(/\n\s*\n/)
    .map(paragraph => paragraph.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/`/g, '').replace(/\*\*/g, '').replace(/(^|\s)[*>#-]+\s+/g, '$1').replace(/\s+/g, ' ').trim())
    .find(Boolean) || '';

  function relativeTime(at, now = Date.now()) {
    const then = Date.parse(at);
    if (!Number.isFinite(then)) return '';
    const seconds = Math.max(0, Math.round((now - then) / 1000));
    if (seconds < 45) return 'just now';
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} h ago`;
    return new Date(then).toLocaleString([], {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'});
  }

  // What a thread is doing, in words and as a tone the page can style. `listening` is whether an
  // agent is waiting for messages right now; undefined means the server cannot say.
  const BETWEEN_MS = 2 * 60 * 1000; // an agent that answered this recently is between messages, not gone
  const STALE_MS = 10 * 60 * 1000; // a handed-over message with no answer after this is probably dropped
  // What the agent last said it is doing on a fix (`dcr progress`), since it was asked for it.
  const lastLine = thread => thread?.fix?.state === 'requested' ? [...(thread.progress || [])].reverse().find(line => Date.parse(line.at) >= Date.parse(thread.fix.at)) : null;
  const stale = (thread, now) => thread?.delivery === 'delivered' && thread.delivered_at && now - Math.max(Date.parse(thread.delivered_at), Date.parse(lastLine(thread)?.at) || 0) > STALE_MS;
  // Agents asked for a second opinion time out long before this, so a wait this old lost its asker.
  const lostOpinion = (thread, now) => !!thread?.asked_at && now - Date.parse(thread.asked_at) > STALE_MS;
  // The second reviewer is still checking the comment: asked, and not yet answered in the
  // conversation. Asked again later about a question, it answers beside it like the others.
  const checkingComment = thread => !!thread?.adversary && (thread.waiting_on || []).includes(thread.adversary)
    && !(thread.messages || []).some(message => message.role === 'adversary' && message.agent === thread.adversary);
  function statusModel(thread, listening, now = Date.now(), listener = null) {
    if (!thread) return null;
    const last = [...(thread.messages || [])].reverse().find(message => message.author === 'agent' && message.role !== 'adversary');
    // A second reviewer checking the comment shows in the conversation, like someone typing.
    if (checkingComment(thread) && thread.delivery !== 'sent' && thread.delivery !== 'delivered') {
      if (lostOpinion(thread, now)) return {tone: 'idle', text: `${agentInfo(thread.adversary).name} was asked to check this comment ${relativeTime(thread.asked_at, now)} and has not answered. The check may have been interrupted.`, lost: true};
      // The list of who is still to answer says it, first (opinionsHTML); this is for where there is no list.
      return {tone: 'work', text: `${agentInfo(thread.adversary).name} is checking this comment`, typing: true, agent: thread.adversary, checking: true};
    }
    // A fix that waits for the one before it. Why it cannot start, when something holds it back.
    if (thread.delivery === 'sent' && thread.fix?.state === 'queued') return {tone: 'wait', text: thread.fix.held ? `Queued. ${thread.fix.held}` : listening === false ? 'Queued. No agent is listening yet; it starts when your agent is back.' : 'Queued. Your agent does it after the ones before it.'};
    if (thread.delivery === 'sent') {
      return listening === false
        ? {tone: 'idle', text: 'Sent. No agent is listening yet; it will answer when your agent picks it up.'}
        : {tone: 'wait', text: 'Sent. Your agent will pick it up in a moment.'};
    }
    if (stale(thread, now)) return {tone: 'idle', text: `Your agent received this ${relativeTime(thread.delivered_at, now)} and has not answered. It may have been interrupted; reply to nudge it.`};
    if (thread.delivery === 'delivered') return {tone: 'work', text: thread.fix?.state === 'requested' ? lastLine(thread)?.text || 'Your agent is working on the fix' : 'Your agent is working on an answer', typing: true};
    if (thread.delivery === 'answered') return {tone: 'done', text: `${last?.agent || listener ? agentInfo(last?.agent || listener).name : 'Your agent'} replied`, at: last?.at};
    return null;
  }
  const statusText = (thread, listening) => statusModel(thread, listening)?.text || '';

  // The conversation under a comment: a plain thread, no boxes. Messages the reader has not
  // seen yet carry a New marker. Each agent message names its agent; the second reviewer's says
  // what it thinks of the comment. `agent` names unnamed agent messages (the one listening).
  // The other agents asked about a comment speak in the same conversation, when they spoke: an
  // answered opinion is a message of theirs, with what they think of the comment. The second
  // reviewer's are messages already; one about the outcome is in the closing block instead.
  function opinionMessages(thread) {
    const closing = !!OUTCOMES[thread?.outcome?.verdict];
    return Object.entries(thread?.opinions || {})
      .filter(([, opinion]) => opinion && !opinion.error && opinion.body && opinion.role !== 'adversary' && !(closing && opinion.about === 'outcome'))
      .map(([agent, opinion]) => ({...opinion, id: opinion.id || `opinion-${agent}`, author: 'agent', agent, opinion: true}));
  }
  // closure: the closing block's markup, to take its place in the thread when it was said
  // (thread.outcome.at), so what was said after it reads after it.
  function messagesHTML(thread, {seen = new Set(), now = Date.now(), agent: fallback = null, me = null, closure: closing_html = ''} = {}) {
    // What the agents said became of the comment is in its closing block, not here.
    const closing = !!OUTCOMES[thread?.outcome?.verdict];
    const said = (thread?.messages || []).filter(message => !closing || !(message.about === 'outcome' || (message.author === 'agent' && !message.role && message.outcome)));
    const block = closing && closing_html ? [{at: thread.outcome.at || '9999', closure: closing_html}] : [];
    // In the order it was said; a message without a time keeps its place.
    const messages = [...said, ...opinionMessages(thread), ...block].map((message, index) => ({message, index}))
      .sort((a, b) => (Date.parse(a.message.at) || 0) - (Date.parse(b.message.at) || 0) || a.index - b.index).map(entry => entry.message);
    if (!messages.length) return '';
    return messages.map(message => {
      if (message.closure) return message.closure;
      const agent = message.author === 'agent';
      const person = message.author === 'person' ? message.person || {} : null; // a teammate, on GitHub
      const fresh = (agent || person) && !seen.has(message.id);
      const slug = agent ? message.agent || fallback : null;
      const adversary = message.role === 'adversary';
      const who = agent ? escape(agentInfo(slug).name) : person ? escape(personName(person)) : `<span class="you-name">${escape(youName(me))}</span>`;
      const model = agent ? modelHTML(message) : '';
      const role = adversary ? `<span class="dcr-role">main adversary${message.about === 'outcome' || message.about === 'earlier-outcome' ? ', on what became of it' : ''}</span>` : message.opinion && !message.of ? '<span class="dcr-role">second opinion</span>' : '';
      const outcome = OUTCOMES[message.outcome] ? `<span class="dcr-verdict dcr-o-${escape(message.outcome)}">${OUTCOMES[message.outcome]}</span>` : '';
      const avatar = agent ? UI.Avatar({agent: slug, model: message.model, effort: message.effort}) : person ? UI.Avatar({person}) : UI.Avatar({you: me || null});
      return UI.ThreadMessage({id: message.id, from: agent ? 'agent' : person ? 'person' : 'you', face: avatar, who, body: markdown(message.body),
        classes: adversary ? `dcr-adversary dcr-v-${escape(message.verdict || 'none')}` : '',
        head: `${model}${adversary || message.opinion ? verdictHTML(message.verdict) : outcome}${role}<time datetime="${escape(message.at || '')}" data-at="${escape(message.at || '')}">${escape(relativeTime(message.at, now))}</time>${fresh ? '<span class="dcr-new">New</span>' : ''}`});
    }).join('');
  }

  // What every agent asked about a comment thinks of it: the second reviewer's verdict and the others'.
  // Once the review's agent said what became of the comment, it is what they think of that.
  // on 'comment': what they thought of the comment itself, whatever became of it since.
  function verdicts(thread, on = null) {
    const out = [];
    // Of an outcome, an agent agrees when its own word is on the same side as the review agent's
    // (read from what it said, not from what was stored when words were compared letter by letter).
    const closing = on !== 'comment' ? closure(thread) : null;
    if (closing) return closing.rows.filter(row => !row.main && SIDES[row.word]).map(row => ({agent: row.agent, verdict: SIDES[row.word] === closing.side ? 'agree' : 'disagree'}));
    const about = undefined;
    (thread?.messages || []).forEach(message => { if (message.role === 'adversary' && message.verdict && message.about === about) out.push({agent: message.agent, verdict: message.verdict}); });
    Object.entries(thread?.opinions || {}).forEach(([agent, opinion]) => { if (opinion.verdict && opinion.about === about) out.push({agent, verdict: opinion.verdict}); });
    return out;
  }
  function tally(thread, on = null) {
    const list = verdicts(thread, on);
    const count = verdict => list.filter(entry => entry.verdict === verdict).length;
    return {total: list.length, agree: count('agree'), mostly: count('mostly'), partly: count('partly'), disagree: count('disagree')};
  }
  const tallyText = counts => [counts.agree && `${counts.agree} agree${counts.agree === 1 ? 's' : ''}`, counts.mostly && `${counts.mostly} mostly`, counts.partly && `${counts.partly} partly`, counts.disagree && `${counts.disagree} disagree${counts.disagree === 1 ? 's' : ''}`].filter(Boolean).join(' · ');

  // How the whole panel came out, in words: the second reviewer and the others together.
  function consensus(counts) {
    if (!counts.total) return '';
    if (counts.agree === counts.total) return counts.total === 1 ? 'Agrees' : 'Everyone agrees';
    if (counts.disagree === counts.total) return counts.total === 1 ? 'Disagrees' : 'Everyone disagrees';
    return tallyText(counts);
  }
  // Agree and Mostly agree both say to act on the comment, so a panel of only those reads as agreeing.
  const consensusTone = counts => !counts.total ? '' : counts.agree === counts.total ? 'agree' : counts.agree + counts.mostly === counts.total ? 'mostly' : counts.disagree === counts.total ? 'disagree' : 'partly';

  // The other agents' opinions, under the conversation rather than in it: one row per agent with
  // its mark, name and verdict once, then its short answer, or the start of its answer when it gave
  // no short one. A row opens in place to the full answer. `open`: the agents whose answers are open.
  // Why an agent did not answer, in a few words, from the sentence its failure left.
  function failedWhy(error) {
    const text = String(error || '');
    if (/took longer than/i.test(text)) return 'ran out of time';
    if (/stopped before giving/i.test(text)) return 'stopped short';
    if (/not signed in/i.test(text)) return 'not signed in';
    if (/not installed|cannot be asked from here/i.test(text)) return 'not installed';
    return 'hit an error';
  }

  // again: the page can ask an agent that did not answer to try once more (the served review, online).
  function opinionsHTML(thread, {now = Date.now(), again = false} = {}) {
    const opinions = thread?.opinions || {};
    const adversary = thread?.adversary;
    // The second reviewer answers in the conversation; it shows here only when it could not answer.
    // Once the comment has a closing block, what is said of the outcome, and who is still to say, is there.
    const closing = !!OUTCOMES[thread?.outcome?.verdict];
    const answered = Object.keys(opinions).filter(agent => (opinions[agent].role !== 'adversary' || opinions[agent].error) && !(closing && (opinions[agent].about === 'outcome' || opinions[agent].error)));
    // The second reviewer checking the comment leads the list, so everyone still working reads as one list;
    // one whose check was lost stays in it as not answered, to be asked again.
    const checking = checkingComment(thread) && !lostOpinion(thread, now);
    const waiting = closing ? [] : (thread?.waiting_on || []).slice().sort((a, b) => (b === adversary) - (a === adversary));
    const agents = [...new Set([...answered, ...waiting])];
    if (!agents.length) return '';
    // Verdicts a judge gave on answers to a question are counted apart from those on the comment.
    const onAnswer = Object.entries(opinions).filter(([, opinion]) => opinion.of === 'answer');
    const counts = tally(onAnswer.length ? {opinions: Object.fromEntries(onAnswer)} : thread, closing ? 'comment' : null);
    // Who has answered speaks in the conversation (opinionMessages); here only who is still to answer, or could not.
    const rows = agents.map(agent => {
      const opinion = opinions[agent];
      const name = escape(agentInfo(agent).name);
      // Asked again, an agent shows as reading until its new answer replaces the old one.
      const asked = waiting.includes(agent);
      // Did not answer: why, in a few words (the whole sentence in the tooltip), and Ask again,
      // except where asking again would fail the same way.
      const failed = (why, title) => `<li class="dcr-op is-failed" title="${escape(title)}">${face(agent, 'sm')}<span class="dcr-op-line"><span class="dcr-op-said"><strong>${name}</strong> <span class="dcr-op-note">did not answer</span> <span class="dcr-op-why">· ${why}</span></span>${again && why !== 'not installed' ? `<button type="button" class="dcr-op-again" data-dcr-again="${escape(agent)}" title="Ask ${name} the same question again${why === 'ran out of time' ? '; it is told its last try ran out of time' : ''}">Ask again</button>` : ''}</span></li>`;
      if (asked && lostOpinion(thread, now)) return failed('was interrupted', `Asked ${relativeTime(thread.asked_at, now)}; the check may have been interrupted`);
      if (asked || !opinion) return `<li class="dcr-op is-waiting">${face(agent, 'sm')}<span class="dcr-op-line"><strong>${name}</strong><span class="dcr-op-note">${agent === adversary && checking ? 'is checking this comment' : 'is reading the code'}</span><span class="dcr-typing" aria-hidden="true"><i></i><i></i><i></i></span></span></li>`;
      if (opinion.error) return failed(failedWhy(opinion.error), opinion.error);
      return '';
    }).join('');
    // On a question a judge compared the answers with the review's agent's: where they part, in a sentence.
    const differ = thread.differ && counts.total ? `<p class="dcr-differ">${escape(thread.differ)}</p>` : '';
    return rows || differ ? `<section class="dcr-opinions" aria-label="Other agents">${differ}${rows ? `<ul class="dcr-ops">${rows}</ul>` : ''}</section>` : '';
  }

  // Agent messages in a thread map that are not in `seen`.
  function unseen(threads, seen) {
    const out = [];
    Object.entries(threads || {}).forEach(([id, thread]) => (thread.messages || []).forEach(message => {
      if ((message.author === 'agent' || message.author === 'person') && !seen.has(message.id)) out.push({thread: id, id: message.id});
    }));
    return out;
  }

  // The agent as a whole: listening for messages, working on one, or not connected.
  function agentModel(threads, listening, now = Date.now(), previews = {}, listener = null) {
    if (listening === undefined) return null;
    const name = listener ? agentInfo(listener).name : 'Agent';
    const building = Object.values(previews || {}).some(preview => preview.status === 'working');
    const working = building || Object.values(threads || {}).some(thread => thread.delivery === 'delivered' && !stale(thread, now));
    if (working) return {tone: 'work', text: `${name} working`, hint: `${listener ? name : 'Your agent'} received a message and is preparing an answer.`, agent: listener};
    // Between answering and waiting again an agent is not listening, yet it is there: one that
    // answered a moment ago counts as listening.
    const answeredLately = Object.values(threads || {}).some(thread => (thread.messages || []).some(message => message.author === 'agent' && message.role !== 'adversary' && now - (Date.parse(message.at) || 0) < BETWEEN_MS));
    if (listening || answeredLately) return {tone: 'ok', text: `${name} listening`, hint: `${listener ? name : 'Your agent'} is waiting for your next message.`, agent: listener};
    return {tone: 'off', text: 'No agent connected', hint: 'Nothing is listening yet. Ask your agent to continue this review so it can answer here.'};
  }

  // --- adversaries ----------------------------------------------------------------------------
  // Defaults follow the provider. The only seat for the author is an explicit, different
  // configuration for this review. Keep row order stable when the main adversary changes.
  function distinctReviewer(entry, identity) {
    return !!(entry?.model && identity?.model && (entry.model !== identity.model ||
      (entry.effort && identity.effort && entry.effort !== identity.effort)));
  }

  function activeAdversaries(adversaries, author, catalog = null, {enabled = true, extras = [], mains = {}, identity} = {}) {
    if (!enabled) return [];
    const panel = adversaries.filter(entry => entry.agent !== author);
    const extra = extras.find(entry => entry.agent === author);
    if (distinctReviewer(extra, identity)) panel.push(extra);
    const installed = panel.filter(entry => !catalog || catalog.some(agent => agent.slug === entry.agent && agent.installed));
    const main = installed.findIndex(entry => entry.agent === mains[author]);
    if (main > 0) installed.unshift(...installed.splice(main, 1));
    return installed;
  }

  // Existing comments can predate automatic checks. Use their author even if the listener changed.
  function missingCheckHTML(comment, thread, choices, catalog, author, identity) {
    if (!comment?.agent || comment.personal || comment.author || comment.outdated || thread?.adversary || thread?.outcome || thread?.waiting_on?.length) return '';
    const writer = comment.model ? comment : comment.agent === author ? identity : null;
    const panel = activeAdversaries(choices.adversaries, comment.agent, catalog, {...choices, identity:writer});
    if (!panel.length) return '';
    const who = panel.length > 3 ? `all ${panel.length} reviewers` : names(panel.map(entry => agentInfo(entry.agent).name));
    return `<div class="dcr-unchecked">No checks started for this comment.<button type="button" class="btn btn-sm btn-ghost" data-dcr-check>${UI.icon('refresh-cw')}Ask ${escape(who)}</button></div>`;
  }

  function secondReviewer(agent, identity) {
    if (!identity?.model) return null;
    const levels = effortLevels(agent, identity.model);
    const effort = identity.effort && ['medium', 'high', ...levels].find(level => level !== identity.effort && levels.includes(level));
    const model = effort ? identity.model : (agent.models || []).find(item => item.id !== identity.model)?.id;
    return model ? settle(agent, {agent: agent.slug, model, effort}) : null;
  }

  // How an agent on this computer stands, in a word, with the detail as a hint. A CLI with no status
  // command cannot say whether it is signed in; its last real answer can.
  function agentStatus(agent, now = Date.now()) {
    const last = agent.last;
    const answered = last?.ok ? `Last answered ${relativeTime(last.at, now)}.` : '';
    if (agent.ready === false) return {tone: 'off', text: 'Signed out', hint: `Run \`${agent.bin || agent.slug}\` once in a terminal to sign in.`};
    if (agent.ready === true) return {tone: 'ok', text: 'Ready', hint: [`Signed in.`, answered, last && !last.ok ? `Last try failed: ${last.error}` : ''].filter(Boolean).join(' ')};
    if (last && !last.ok) return {tone: 'warn', text: 'Last try failed', hint: last.error || ''};
    if (last?.ok) return {tone: 'ok', text: 'Ready', hint: answered};
    return {tone: 'idle', text: 'Installed', hint: 'It cannot say whether it is signed in; its first answer will tell.'};
  }

  const optionHTML = (value, label, current) => `<option value="${escape(value)}"${value === (current || '') ? ' selected' : ''}>${escape(label)}</option>`;

  // A real choice rather than "default": the model the CLI runs when given none, when it says;
  // else the one suggested for it; else the first it lists. null only when it lists none.
  const chosenModel = agent => agent.default_model || (agent.models || []).find(model => model.default)?.id || agent.suggested || agent.models?.[0]?.id || null;

  // The efforts the chosen model takes (Codex says per model), else the agent's, else every effort its
  // models take; [] when it has none.
  function effortLevels(agent, model) {
    const listed = (agent.models || []).find(entry => entry.id === model)?.efforts;
    if (listed?.length) return listed;
    if (agent.efforts?.length) return agent.efforts;
    return [...new Set((agent.models || []).flatMap(entry => entry.efforts || []))];
  }
  // The effort the CLI would use with that model, when it says; else medium; else the first.
  function chosenEffort(agent, model) {
    const levels = effortLevels(agent, model);
    const said = [agent.default_effort, (agent.models || []).find(entry => entry.id === model)?.default_effort].find(level => levels.includes(level));
    return said || (levels.includes('medium') ? 'medium' : levels[0] || null);
  }
  // An adversary with every choice made: what was saved, or what the CLI would pick.
  function settle(agent, entry) {
    const model = entry.model || chosenModel(agent);
    const levels = effortLevels(agent, model);
    return {...entry, model, effort: levels.includes(entry.effort) ? entry.effort : chosenEffort(agent, model)};
  }


  // The models an agent lists, free ones first, the CLI's own default marked.
  function modelOptionsHTML(agent, current) {
    const models = [...(agent.models || [])];
    for (const id of [agent.suggested, current]) if (id && !models.some(model => model.id === id)) models.unshift({id});
    if (!models.length) return optionHTML('', 'Its default model', current);
    const pick = current ? '' : optionHTML('', 'Pick a model', '');
    const fallback = agent.default_model || models.find(model => model.default)?.id;
    // Claude names no models itself, so its ids read as their names (Fable 5.2), an old alias too.
    const label = model => `${model.label || (agent.slug === 'claude' && globalThis.ReviewTools?.modelName(model.id)) || model.id}${model.id === fallback ? ' · default' : ''}`;
    const free = models.filter(model => model.free);
    const rest = models.filter(model => !model.free);
    const list = items => items.map(model => optionHTML(model.id, label(model), current)).join('');
    return pick + (free.length ? `<optgroup label="Free">${list(free)}</optgroup><optgroup label="Other models">${list(rest)}</optgroup>` : list(rest));
  }

  // The efforts the chosen model takes; '' when it has none.
  function effortOptionsHTML(agent, model, current) {
    const levels = effortLevels(agent, model);
    if (!levels.length) return '';
    const fallback = levels.includes(current) ? '' : optionHTML('', 'Default', '');
    return fallback + levels.map(level => optionHTML(level, level.charAt(0).toUpperCase() + level.slice(1), current)).join('');
  }

  function adversaryFields(agent, entry) {
    const effort = effortOptionsHTML(agent, entry.model, entry.effort);
    const name = escape(agent.name);
    return `<select class="select select-xs" data-dcr-adv-model aria-label="${name} model" title="${escape(entry.model)}">${modelOptionsHTML(agent, entry.model)}</select>` +
      (effort ? `<select class="select select-xs" data-dcr-adv-effort aria-label="${name} effort">${effort}</select>` : '');
  }

  // First use chooses the pool for all reviews. The live editor below only shows this review's panel.
  function defaultRows(installed, adversaries, now) {
    const rows = installed.map(agent => {
      const entry = adversaries.find(item => item.agent === agent.slug);
      const status = agentStatus(agent, now);
      const tune = entry ? `<div class="dcr-adv-tune">${adversaryFields(agent, entry)}</div>` : '';
      return `<li class="dcr-adv-row${entry ? ' is-on' : ''}" data-agent="${escape(agent.slug)}"><label class="dcr-adv-line">${face(agent.slug, 'sm')}<span class="dcr-adv-who"><strong>${escape(agent.name)}</strong><span class="dcr-adv-status is-${status.tone}" title="${escape(status.hint)}">${escape(status.text)}</span></span><input type="checkbox" class="toggle toggle-sm" data-dcr-adv-switch${entry ? ' checked' : ''} aria-label="Use ${escape(agent.name)} as an adversary"></label>${tune}</li>`;
    }).join('');
    return `<p class="dcr-adv-msg">Choose defaults for all reviews. Each review automatically leaves out its author.</p><ul class="dcr-adv-list">${rows}</ul>`;
  }

  function adversaryPanelHTML({catalog, adversaries = [], author = null, identity, error = '', now = Date.now(), intro = false,
    enabled = true, mains = {}, extras = [], removed = [], adding = false, draft = null}) {
    const refresh = UI.IconButton({label: 'Look for agents again', className: 'dcr-adv-recheck', attrs: {'data-dcr-adv-recheck': true, disabled: !catalog}, icon: 'refresh-cw'});
    const toggle = intro ? '' : `<input type="checkbox" class="toggle toggle-sm" data-dcr-adv-enabled aria-label="Check every agent comment"${enabled ? ' checked' : ''}>`;
    const head = `<header class="dcr-adv-head"><span class="dcr-adv-title" id="${intro ? 'dcr-intro-agents' : 'dcr-adv-title'}">${intro ? 'Agents on this computer' : 'Adversaries'}</span>${refresh}${toggle}</header>`;
    if (error) return `${head}<p class="dcr-adv-msg">${escape(error)}</p>`;
    if (!catalog) return `${head}<p class="dcr-adv-msg">Looking for agents on this computer<span class="dcr-typing" aria-hidden="true"><i></i><i></i><i></i></span></p>`;
    const installed = catalog.filter(agent => agent.installed);
    if (!installed.length) return `${head}<p class="dcr-adv-msg">No agent CLIs found on this computer. Install ${escape(names(catalog.map(agent => agent.name)))} to add an adversary.</p>`;
    if (intro) return head + defaultRows(installed, adversaries, now);
    if (!enabled) return head + '<p class="dcr-adv-msg">Adversaries are off. Your choices are saved.</p>';

    const panel = activeAdversaries(adversaries, author, catalog, {identity, extras, mains});
    const main = panel[0]?.agent;
    const entries = adversaries.filter(entry => entry.agent !== author).concat(extras.filter(entry => entry.agent === author));
    const current = installed.find(agent => agent.slug === author);
    const choose = panel.length > 1 && author;
    const lead = main && escape(agentInfo(main).name);
    let help = 'No one is checking comments. Add an adversary to start checking.';
    if (panel.length === 1) help = `<strong>${lead}</strong> checks every comment and replies in the thread.`;
    if (panel.length > 1) {
      const both = panel.length === 2;
      const others = both ? `${escape(agentInfo(panel[1].agent).name)} gives a second opinion.` : 'The others give second opinions.';
      help = `${both ? 'Both' : 'All ' + panel.length} check every comment. <strong>${lead}</strong> is the main adversary and replies in the thread. ${others}`;
    }
    const rows = entries.map(entry => {
      const agent = installed.find(item => item.slug === entry.agent);
      const name = escape(agentInfo(entry.agent).name);
      const status = agent && agentStatus(agent, now);
      const reason = !agent ? 'Not installed' : entry.agent === author && !distinctReviewer(entry, identity) ? 'Choose a different model or effort.' :
        ['warn', 'off'].includes(status.tone) ? status.text : '';
      const role = choose && panel.includes(entry) ? `<label class="dcr-adv-main"><input type="radio" name="dcr-main" data-dcr-adv-main aria-label="${name} as main adversary" aria-describedby="dcr-adv-help"${main === entry.agent ? ' checked' : ''}><span>Main</span></label>` : '';
      const remove = UI.IconButton({label: 'Remove ' + agentInfo(entry.agent).name + ' as an adversary', icon: 'x', attrs: {'data-dcr-adv-remove': true}});
      return `<li class="dcr-adv-entry" data-agent="${escape(entry.agent)}"><span class="dcr-adv-name" title="${escape(status?.hint)}">${face(entry.agent, 'sm')}${name}</span>${agent ? adversaryFields(agent, entry) : ''}${role}${remove}${reason ? `<span class="dcr-adv-warning" title="${escape(status?.hint)}">${escape(reason)}</span>` : ''}</li>`;
    }).join('');
    const more = entries.length > 4 ? `<button type="button" class="dcr-adv-more" data-dcr-adv-more>Show all ${entries.length} adversaries ${UI.icon('chevron-down')}</button>` : '';
    const list = rows ? `<div class="dcr-adv-columns${choose ? '' : ' solo'}"><div class="dcr-adv-entry dcr-adv-labels" aria-hidden="true"><span>Agent</span><span>Model</span><span>Effort</span><span>${choose ? 'Main' : ''}</span></div><ul class="dcr-adv-entries" aria-label="Adversaries">${rows}</ul>${more}</div>` : '';
    const others = installed.filter(agent => agent.slug !== author && !entries.some(entry => entry.agent === agent.slug));
    const extra = current && !entries.some(entry => entry.agent === author) && secondReviewer(current, identity);
    const second = extra ? `<button type="button" class="dcr-adv-add" data-dcr-adv-second>${UI.icon('plus')}Add a second ${escape(current.name)} reviewer</button>` : '';
    let add = second;
    if (draft && current) {
      const valid = distinctReviewer(draft, identity);
      add = `<div class="dcr-adv-draft" data-agent="${escape(author)}"><strong>Second ${escape(current.name)} reviewer</strong><div class="dcr-adv-tune">${adversaryFields(current, draft)}</div><p class="dcr-adv-msg${valid ? '' : ' dcr-adv-warning'}">${valid ? 'For this review only.' : 'That matches the author. Change the model or effort.'}</p><div class="dcr-adv-actions"><button type="button" class="btn btn-ghost btn-sm" data-dcr-adv-cancel>Cancel</button><button type="button" class="btn btn-primary btn-sm" data-dcr-adv-apply${valid ? '' : ' disabled'}>Add reviewer</button></div></div>`;
    } else if (adding) {
      const options = others.map(agent => {
        const saved = removed.find(entry => entry.agent === agent.slug) || settle(agent, {agent: agent.slug});
        return `<button type="button" data-dcr-adv-add="${escape(agent.slug)}">${face(agent.slug, 'sm')}${escape(agent.name)} ${modelHTML(saved)}${UI.icon('plus')}</button>`;
      }).join('');
      add = `<div class="dcr-adv-adds"><div class="dcr-adv-head"><strong>Add an adversary</strong>${UI.IconButton({label:'Close agent list', icon:'x', attrs:{'data-dcr-adv-cancel':true}})}</div><input class="input input-sm" type="search" data-dcr-adv-search aria-label="Search agents or models" placeholder="Search agents or models">${second}${options}<p hidden data-dcr-adv-empty>No matching agents.</p></div>`;
    } else if (others.length) {
      add = `<div class="dcr-adv-head"><button type="button" class="dcr-adv-add" data-dcr-adv-open>${UI.icon('plus')}Add adversary</button><span class="dcr-adv-count">${others.length} more installed</span></div>`;
    }
    return `${head}<p class="dcr-adv-msg" id="dcr-adv-help" aria-live="polite">${help}</p>${list}${add}`;
  }

  // Shown once, until the reviewer chooses adversaries or chooses none: what they are, how the
  // review uses them, and the same list as the agent card. adversaries: the ones ticked so far.
  function adversaryIntroHTML({catalog, adversaries = [], author = null, error = '', now = Date.now()}) {
    const icon = name => (globalThis.ReviewIcons?.[name] || '').replace('<svg', '<svg aria-hidden="true" focusable="false"');
    const who = escape(author ? agentInfo(author).name : 'your agent');
    const others = (catalog || []).filter(agent => agent.installed && agent.slug !== author).map(agent => agent.slug);
    const hero = `<div class="dcr-intro-hero" aria-hidden="true">${author ? face(author, 'xl') : ''}${others.length ? `${author ? '<span class="dcr-intro-plus">+</span>' : ''}${UI.AvatarStack(others, {max: 5})}` : ''}</div>`;
    const points = [
      ['message-square', 'On every comment', `When ${who} posts a comment, the main adversary answers in its conversation and the others say whether they agree.`],
      ['circle-help', 'On your questions, when you ask', `Tick the <b>+</b> beside a question. Each answers on its own, and you see how far it agrees with ${who}.`],
      ['sliders-horizontal', 'On your own accounts', 'Each runs its own CLI, read-only, on the model and effort you pick here.']
    ].map(([name, title, text]) => `<li><span class="dcr-intro-ico">${icon(name)}</span><div><strong>${title}</strong><span>${text}</span></div></li>`).join('');
    const count = adversaries.length;
    return `<div class="modal-box dcr-intro">${hero}<h2 id="dcr-intro-title" tabindex="-1" autofocus>Let other agents check this review</h2>
      <p class="dcr-intro-lead">Adversaries are other coding agents on this computer. They read the same code as ${who} and say where they disagree, so you do not have to take one agent's word for it.</p>
      <ul class="dcr-intro-points">${points}</ul>
      <section class="dcr-adv dcr-intro-adv" aria-labelledby="dcr-intro-agents">${adversaryPanelHTML({catalog, adversaries, author, error, now, intro: true})}</section>
      <footer class="dcr-intro-actions"><p>You can change this any time from the agent button in the toolbar.</p>${UI.Button({html: "Don't use adversaries", variant: 'ghost', size: 'md', attrs: {'data-dcr-intro-skip': true}})}${UI.Button({label: count ? `Use ${count} ${count === 1 ? 'adversary' : 'adversaries'}` : 'Choose an agent', variant: 'primary', size: 'md', attrs: {'data-dcr-intro-use': true, disabled: !count}})}</footer></div>`;
  }

  function summary(comments, threads, resolved = []) {
    const waiting = Object.values(threads).filter(thread => thread.delivery === 'sent').length;
    const answered = Object.values(threads).filter(thread => thread.delivery === 'answered').length;
    return {drafts: drafts(comments, threads, resolved).length, waiting, answered};
  }

  // --- JevMyPR's verdict -------------------------------------------------------------------------
  // The strip above the review: an offer until the reviewer answers for this repository (it sends
  // the diff to an outside service), then the verdict, or JevMyPR's own words when it has none.
  // state: {enabled: true|false|null, host, verdict: {status: asking|ready|error, ...} | null}. '' when off.
  const JEV_WORDS = {human: 'Human review', llm: 'LLM review', none: 'No review'};
  function jevBannerHTML({enabled, host, verdict} = {}) {
    const name = '<span class="dcr-jev-name">JevMyPR</span>';
    if (enabled === false) return '';
    if (enabled !== true) {
      return `${name}<p><strong>Does this need a human review, an LLM review, or none?</strong> JevMyPR can say, for the whole change and for each file. Asking sends this review's title and every changed file's name and patch to ${escape(host || 'JevMyPR')}.</p><span class="dcr-jev-actions">${UI.Button({label: 'Turn on for this repository', variant: 'primary', attrs: {'data-dcr-jev': 'on'}})}${UI.Button({label: 'No', variant: 'ghost', attrs: {'data-dcr-jev': 'off'}})}</span>`;
    }
    if (verdict?.status === 'ready') {
      const said = Object.values(verdict.files || {});
      const count = kind => said.filter(value => value === kind).length;
      const plural = (number, one, many) => `${number} ${number === 1 ? one : many}`;
      const unread = said.filter(value => !value).length;
      const yours = count('human');
      // What the reviewer has to do comes marked: a narrow screen keeps that fact and drops the rest.
      const fact = (html, key = false) => `<span class="dcr-jev-fact${key ? ' is-key' : ''}">${html}</span>`;
      const facts = [
        typeof verdict.confidence === 'number' ? `${Math.round(verdict.confidence * 100)}% confidence` : null,
        said.length ? fact(yours ? `<button type="button" class="dcr-jev-yours" popovertarget="progress-list" title="List them">${plural(yours, 'file needs', 'files need')} you</button>` : '<strong>0 files need you</strong>', true) : null,
        count('llm') ? `${count('llm')} an LLM can review` : null,
        count('none') ? `${plural(count('none'), 'needs', 'need')} no review` : null,
        unread || verdict.truncated ? `${unread || 'some'} not read` : null
      ].filter(Boolean).map(text => text.startsWith('<span class="dcr-jev-fact') ? text : fact(text));
      const link = /^https?:\/\//.test(verdict.url || '') ? `<a class="dcr-jev-link" href="${escape(verdict.url)}" target="_blank" rel="noopener noreferrer">Verdict page</a>` : '';
      return `${name}<strong class="dcr-jev-verdict is-${escape(verdict.verdict)}">${JEV_WORDS[verdict.verdict] || escape(verdict.verdict)}</strong><p>${facts.join('')}</p><span class="dcr-jev-actions">${link}</span>`;
    }
    if (verdict?.status === 'error') {
      return `${name}<p class="is-quiet">${escape(verdict.message || 'No verdict.')}</p><span class="dcr-jev-actions">${UI.Button({label: 'Try again', variant: 'ghost', attrs: {'data-dcr-jev': 'again'}})}</span>`;
    }
    return `${name}<p class="is-quiet" role="status">Asking for a verdict on this diff…</p>`;
  }

  // --- emoji names between colons ---------------------------------------------------------------
  // What is being typed just before the caret, when it could be an emoji's name: {start, query,
  // closed}. start is where its first colon sits; closed, that the second colon was just typed.
  // Nothing inside backticks on that line (code), nor after a letter or a digit (10:30, a::b).
  function emojiToken(text, caret) {
    const line = text.slice(text.lastIndexOf('\n', caret - 1) + 1, caret);
    const match = line.match(/(?:^|[^\w:`]):([a-z0-9_+-]{2,})(:?)$/i);
    if (!match) return null;
    const start = caret - match[1].length - match[2].length - 1;
    const before = text.slice(text.lastIndexOf('\n', caret - 1) + 1, start);
    if ((before.match(/`/g) || []).length % 2) return null;
    return {start, query: match[1].toLowerCase(), closed: match[2] === ':'};
  }
  // The names to offer for what was typed: those that start with it, then those that hold it,
  // shortest first so the plain one (thinking) comes before its relatives.
  function emojiMatches(emojis, query, limit = 6) {
    const rank = name => (name.startsWith(query) ? 0 : 1);
    return Object.keys(emojis).filter(name => name.includes(query))
      .sort((a, b) => rank(a) - rank(b) || a.length - b.length || a.localeCompare(b)).slice(0, limit).map(name => ({name, emoji: emojis[name]}));
  }

  // --- Try the change ---------------------------------------------------------------------------
  // What a reader can do with the change itself, as one panel: the risk ranking, which unfolds its
  // files; QA, the screenshots, the template previews and the whole change (its files and lines,
  // opening All changes); then the running app. A row that does not apply is left out, and with
  // none the panel is not there at all (an empty string).
  //   data: {risk: ReviewRisk.brief(), app: {upstream}, noApp: why, recorder, shots, templates,
  //          previewsShort, qaRunning, browse: Browse.check (the Set up line when not ready), changes: {files, added, removed}}
  //   options: {icon(name), riskOpen}
  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const riskBar = score => { const full = Math.max(1, Math.min(8, Math.floor(score / 12.5))); return '█'.repeat(full) + '░'.repeat(8 - full); };
  function tryPanelHTML(data, {icon = () => '', riskOpen = false} = {}) {
    const {risk = null, app = null, noApp = null, recorder = false, shots = 0, templates = 0, previewsShort = '', qaRunning = false, browse = null, changes = null} = data || {};
    const item = (attrs, glyph, label, end = '', extra = '') => `<button type="button" class="dcr-try-item"${extra} ${attrs}>${icon(glyph)}<span class="dcr-try-label">${label}</span><span class="dcr-try-end">${end}</span></button>`;
    const groups = [];
    if (risk) {
      const files = risk.files || [];
      if (risk.state === 'unranked') groups.push(item('data-risk-redo', 'gauge', 'Risk ranking', 'Rank the files'));
      else if (risk.state !== 'files' || !files.length) groups.push(item('disabled', 'gauge', 'Risk ranking', risk.state === 'ranking' ? 'Ranking…' : 'None stands out', risk.why ? ` title="${escape(risk.why)}"` : ''));
      else {
        const list = files.map(file => {
          const inner = `<b>${file.score}%</b><i class="dcr-try-bar" aria-hidden="true">${riskBar(file.score)}</i><span class="dcr-try-why">${escape(file.why)}</span><code>${escape(file.name)}</code>`;
          return `<li class="risk-${escape(file.level)}">${file.layer ? `<button type="button" class="dcr-try-file" data-file-link="${escape(file.file)}" data-file-layer="${escape(file.layer)}" title="${escape(file.path)}">${inner}</button>` : `<span class="dcr-try-file" title="${escape(file.path)}">${inner}</span>`}</li>`;
        }).join('');
        const redo = risk.redo ? '<li><button type="button" class="dcr-try-redo" data-risk-redo>Rank again</button></li>' : '';
        groups.push(item(`data-try-risk aria-expanded="${riskOpen}" aria-controls="dcr-try-risk"`, 'gauge', 'Risk ranking', `${files[0].score}% · ${plural(files.length, 'file')}${icon('chevron-down')}`)
          + `<ol class="dcr-try-risk" id="dcr-try-risk"${riskOpen ? '' : ' hidden'}>${list}${redo}</ol>`);
      }
    }
    const actions = [
      app && item('data-try="qa" title="Your agent records the flows behind the comments, in a browser tab of its own"', 'video', 'Start QA review', qaRunning ? 'Running' : ''),
      app && browse && browse.state !== 'ready' && '<p class="dcr-try-note">QA recording needs anomalyco/browse · <button type="button" data-try="setup">Set up</button></p>',
      shots && item('data-open-shots="" aria-haspopup="dialog" title="The screenshots and recordings from the app"', 'image', 'Evidence', String(shots)),
      templates && item('data-open-previews title="The changed templates, rendered"', 'layout-template', 'Previews', `<span data-preview-short>${escape(previewsShort)}</span><span class="dcr-try-count">${plural(templates, 'template')}</span>`),
      changes?.files && item('data-view="files" title="Every diff, grouped by the work it does"', 'file-diff', 'Changes', `${plural(changes.files, 'file')}<span class="dcr-try-add">+${changes.added || 0}</span><span class="dcr-try-del">−${changes.removed || 0}</span>`)
    ].filter(Boolean).join('');
    if (actions) groups.push(actions);
    // The app: its address, to use it inside the review. Without one, why there is none.
    const host = app ? String(app.upstream || '').replace(/^[a-z]+:\/\//i, '').replace(/\/$/, '') : '';
    const running = app ? item(`data-try="browse" title="${escape(app.upstream || '')} (A). Comment on it from there."`, 'globe', escape(host || 'Open the app'), icon('arrow-up-right'))
      : noApp ? `<p class="dcr-try-note">${escape(noApp.charAt(0).toUpperCase() + noApp.slice(1).replace(/[.\s]+$/, ''))}, so there is no QA review and no screenshots.</p>`
      : recorder ? '<p class="dcr-try-note">Not in this review. Serve it with <code>--app</code> to start a QA review.</p>' : '';
    if (running) groups.push(`<p class="dcr-try-head">Running app</p>${running}`);
    return groups.length ? `<h2 class="dcr-try-title">Try the change</h2>${groups.join('<hr>')}` : '';
  }
  // Pinned beside the Overview's column while there is room and the reader has not hidden it; else
  // it waits in its icon. A press hides or shows it where it can be pinned, else opens it over the page.
  const tryPinned = ({overview, room, hidden}) => !!(overview && room && !hidden);
  const tryPress = ({overview, room, hidden, open}) => overview && room ? (hidden ? 'pin' : 'hide') : open ? 'close' : 'open';
  // Something new behind the icon: more screenshots or built previews than when the panel was last seen.
  const tryNews = (now, seen) => (now.shots || 0) > (seen?.shots || 0) || (now.previews || 0) > (seen?.previews || 0);
  // What the reader chose and saw, in this browser; storage may refuse (a private window), and then it
  // is this visit's only. Hidden is the reader's for every review, what was seen is per review.
  const TRY_HIDDEN = 'dynamic-review:try-hidden';
  const tryMemory = (storage, key) => ({
    hidden: () => { try { return storage.getItem(TRY_HIDDEN) === '1'; } catch { return false; } },
    setHidden: hidden => { try { if (hidden) storage.setItem(TRY_HIDDEN, '1'); else storage.removeItem(TRY_HIDDEN); } catch { /* this visit only */ } },
    seen: () => { try { return JSON.parse(storage.getItem(`${key}:try-seen`) || 'null'); } catch { return null; } },
    setSeen: marks => { try { storage.setItem(`${key}:try-seen`, JSON.stringify(marks)); } catch { /* this visit only */ } }
  });

  // --- the reviewer's progress, kept by the server ------------------------------------------------
  // Each save names the copy it was built on (base): what the server seeded the page with, else this
  // page's last save that arrived. The server applies only what changed since that copy (State.merge),
  // so a tab, browser or device holding an older copy cannot put back what another one undid, nor undo
  // what it did. Until a save is known to have arrived, storage marks it with its base: it is sent
  // again every few seconds, and after a reload, and the page's seed does not write over it meanwhile.
  const UNSENT = 'dcr-unsent:';
  const progressSync = ({storage, seeded = {}, send, adopt = () => {}, failing = () => {}, wait = 400, retry = 5000}) => {
    const bases = new Map(), timers = new Map(), queues = new Map(), down = new Set();
    const read = name => { try { return storage.getItem(name); } catch { return null; } };
    const marked = name => { try { return JSON.parse(read(UNSENT + name)); } catch { return null; } };
    const base = name => bases.has(name) ? bases.get(name) : marked(name)?.base ?? seeded[name] ?? null;
    const mark = (name, value) => { try { storage.setItem(UNSENT + name, JSON.stringify({base: value})); } catch { /* this visit only */ } };
    const request = name => {
      let blob;
      try { blob = JSON.parse(read(name)); } catch { return null; }
      return blob && typeof blob === 'object' && !Array.isArray(blob) ? {key: name, blob, base: base(name)} : null;
    };
    const later = (name, ms) => { clearTimeout(timers.get(name)); timers.set(name, setTimeout(() => flush(name), ms)); };
    // One save of a key at a time, so each is built on the one before it.
    const flush = name => {
      clearTimeout(timers.get(name));
      timers.delete(name);
      const run = async () => {
        const text = read(name), body = request(name);
        if (!body) return;
        let merged;
        try { merged = await send(body); }
        catch {
          if (!down.has(name)) { down.add(name); failing(down.size); }
          return later(name, retry);
        }
        bases.set(name, body.blob);
        if (read(name) !== text) mark(name, body.blob); // changed meanwhile: its own save is on the way
        else {
          try { storage.removeItem(UNSENT + name); } catch { /* sent again next time, harmlessly */ }
          const now = merged && JSON.stringify(merged);
          if (now && now !== text) { bases.set(name, merged); adopt(name, now); }
        }
        if (down.delete(name)) failing(down.size);
      };
      const next = (queues.get(name) || Promise.resolve()).then(run);
      queues.set(name, next);
      return next;
    };
    return {
      UNSENT,
      save: name => { if (read(UNSENT + name) === null) mark(name, base(name)); later(name, wait); },
      flush,
      // On load: what an earlier visit could not send, and progress the server has never had.
      start: names => Promise.all(names.filter(name => read(UNSENT + name) !== null || !(name in seeded)).map(flush)),
      // Leaving: what is still waiting goes out once more. Its mark stays until a later visit knows it arrived.
      leave: () => {
        timers.forEach((timer, name) => {
          clearTimeout(timer);
          const body = request(name);
          if (body) try { Promise.resolve(send(body, {keepalive: true})).catch(() => {}); } catch { /* sent next visit */ }
        });
        timers.clear();
      }
    };
  };

  return {progressSync, tryPanelHTML, tryPinned, tryPress, tryNews, tryMemory, emojiToken, emojiMatches, escape, progressKey, allComments, sendText, drafts, statusText, statusModel, actionLabel, markdown, snippet, relativeTime, messagesHTML, unseen, agentModel, summary,
    agentInfo, youName, personName, opinionMessages, modelHTML, verdictHTML, verdicts, closure, closureHTML, confirmed, closesItself, leftForGitHub, outcomeWord, outcomeSide: word => SIDES[word], OUTCOMES, commentAction, tally, tallyText, consensus, opinionsHTML, failedWhy, names, VERDICTS,
    activeAdversaries, missingCheckHTML, distinctReviewer, secondReviewer, agentStatus, modelOptionsHTML, effortLevels, effortOptionsHTML, chosenModel, chosenEffort, settle, adversaryPanelHTML, adversaryIntroHTML, jevBannerHTML};
})();
