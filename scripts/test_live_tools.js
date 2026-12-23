/* Node built-ins only; the conversation layer's pure helpers. */
'use strict';
const assert = require('node:assert/strict');
require('../assets/review-tools.js');
require('../live/live-tools.js');
const UI = globalThis.UI;
const tools = globalThis.LiveTools;

const file = {id:'f1', path:'app/a.rb', hunks:[{id:'h1', old_start:1, old_count:1, new_start:1, new_count:1, rows:{unified:[{kind:'add', new:1, text:'x = 2'}]}}]};
const snapshot = {fingerprint:'abc', head:'HEAD', created:'now', mode:'uncommitted', files:[file]};
const generated = {id:'c1', hunk:'h1', side:'new', start:1, end:1, label:'issue', decoration:'blocking', subject:'Unbounded', discussion:'It loops'};
const review = {comments:[generated], findings:[], history:{series:'feature', revision:2}};
const personal = {id:'mine-1', hunk:'h1', side:'new', start:1, end:1, label:'question', decoration:'non-blocking', subject:'Why?', discussion:'', general:false};

assert.equal(tools.progressKey(snapshot, review), 'dynamic-review:abc:feature:2');
assert.equal(tools.progressKey(snapshot, {}), 'dynamic-review:abc');
assert.match(tools.progressKey(snapshot, review), /^dynamic-review:[A-Za-z0-9_.:-]{1,300}$/, 'the key must satisfy the server rule');

const comments = tools.allComments(review, {personalComments:[personal, {id:'other-2', subject:'x'}]});
assert.deepEqual(comments.map(comment => [comment.id, comment.personal]), [['c1', false], ['mine-1', true]]);
console.log('PASS the progress key matches the server rule and only reader comments count as personal');

assert.deepEqual(tools.drafts(comments, {}).map(comment => comment.id), ['mine-1'], 'findings are never drafts');
assert.deepEqual(tools.drafts(comments, {'mine-1':{delivery:'sent', live:true}}), []);
assert.deepEqual(tools.drafts(comments, {'mine-1':{delivery:'draft', live:false, messages:[{author:'user'}]}}).map(comment => comment.id), ['mine-1'], 'a private note keeps the comment a draft');
assert.deepEqual(tools.drafts(comments, {}, ['mine-1']), [], 'resolved comments are not sent');
assert.deepEqual(tools.summary(comments, {a:{delivery:'sent'}, b:{delivery:'answered'}, c:{delivery:'answered'}}), {drafts:1, waiting:1, answered:2});
assert.deepEqual(tools.drafts([{...personal, personal:true, audience:'pr'}, {...personal, personal:true, id:'mine-2', audience:'agent'}], {}).map(comment => comment.id), ['mine-2'], 'a PR comment is for GitHub, not an unsent message');
console.log('PASS drafts exclude findings, sent and resolved comments, and a private note does not send; PR comments are not agent drafts');

const text = tools.sendText(snapshot, review, comments[0], '  please check the caller too ');
assert.match(text, /File: app\/a\.rb/);
assert.match(text, /x = 2/, 'the captured code is included');
assert.match(text, /issue \(blocking\): Unbounded/);
assert.match(text, /Reviewer's message:\nplease check the caller too$/);
assert.ok(!/Conversation: resolved/.test(tools.sendText(snapshot, review, {...comments[0], resolved:true})), 'resolution state is not sent to the agent');
assert.ok(!tools.sendText(snapshot, review, comments[0]).includes("Reviewer's message"));
console.log('PASS the first send carries captured code, the comment and the reader note, reusing Copy for LLMs formatting');

// Copy for LLMs carries the conversation once there is one; the first send to the agent never does.
const reviewTools = globalThis.ReviewTools;
const convo = {'mine-1': {messages: [{id:'m1', author:'user', body:'Is it bounded?', at:'2026-10-08T10:00:00Z'}, {id:'m2', author:'agent', body:'Yes: `limit` caps it.', at:'2026-10-08T10:02:00Z'}]}};
reviewTools.setConversationSource(id => convo[id] ? {messages: convo[id].messages, series: 'feature'} : null);
const withRepo = {...snapshot, repo: '/Users/me/my app'};
const copied = reviewTools.commentText(withRepo, comments[1]);
assert.match(copied, /question \(non-blocking\): Why\?\n\nConversation with the agent\n\nReviewer · 2026-10-08 10:00 UTC\nIs it bounded\?\n\nAgent · 2026-10-08 10:02 UTC\nYes: `limit` caps it\./);
assert.match(copied, /\nThread: mine-1\nLatest messages: dcr comments --repo '\/Users\/me\/my app' --name feature --thread mine-1$/, 'the thread id and a quoted command to read the latest messages');
assert.match(reviewTools.reviewText(withRepo, [comments[1]]), /Conversation with the agent/, 'Copy all carries conversations too');
assert.ok(!reviewTools.commentText(withRepo, comments[0]).includes('Conversation with the agent'), 'a comment without messages copies as before');
assert.ok(!tools.sendText(withRepo, review, comments[1]).includes('Conversation with the agent'), 'the first send does not repeat the conversation to the agent');
assert.ok(!reviewTools.commentText(snapshot, comments[1]).includes('Latest messages'), 'without the repository path there is no command, only the thread id');
// Who said what, so the GitHub rewrite follows the discussion: the second reviewer's stance, the review's agent by name, a teammate as themselves.
convo['mine-1'].messages.push({id:'m3', author:'agent', agent:'codex', role:'adversary', verdict:'disagree', body:'It is not capped on retries.', at:'2026-10-08T10:03:00Z'},
  {id:'m4', author:'person', person:{login:'rae-reviewer'}, body:'Agreed, retries skip it.', at:'2026-10-08T10:04:00Z'},
  {id:'m5', author:'agent', agent:'claude', body:'You are right: retries bypass it.', at:'2026-10-08T10:05:00Z'});
const talked = reviewTools.commentText(withRepo, comments[1]);
assert.deepEqual([...talked.matchAll(/^(.+) · 2026-10-08 10:0\d UTC$/gm)].map(match => match[1]), ['Reviewer', 'Agent', 'Codex, checking the comment (disagrees)', '@rae-reviewer (a teammate, on GitHub)', "Claude (the review's agent)"], 'every message says who said it, in order');
reviewTools.setConversationSource(null);
assert.ok(!reviewTools.commentText(withRepo, comments[1]).includes('Conversation'), 'clearing the source restores the plain copy');
console.log('PASS Copy for LLMs carries the conversation, the thread id and the dcr command; sending to the agent does not');

// What GitHub receives: the paste-ready text, and for a line comment its file, side and lines.
const item = reviewTools.githubItem(snapshot, comments[1]);
assert.deepEqual({...item, body: undefined}, {id: 'mine-1', body: undefined, general: false, path: 'app/a.rb', side: 'RIGHT', line: 1, start_line: 1});
assert.match(item.body, /^\*\*question \(non-blocking\):\*\* Why\?/, 'the label is bold on GitHub, as Conventional Comments writes it');
assert.ok(!item.body.includes('File: app/a.rb'), 'a comment placed on its lines does not repeat its location');
// A comment made in the whole-file view is placed on its line too, so its text does not name it either.
const whole = {...snapshot, files: [{...file, source: {old: 'a\nb\n', new: 'a\nb\n'}}]};
const wholeItem = reviewTools.githubItem(whole, {id: 'w', hunk: `full:${file.id}`, side: 'new', start: 2, end: 2, label: 'question', decoration: 'non-blocking', subject: 'Why?', discussion: ''});
assert.equal(wholeItem.body, '**question (non-blocking):** Why?', 'a comment from the whole-file view carries no File line to GitHub');
assert.deepEqual([wholeItem.path, wholeItem.line, wholeItem.general], ['app/a.rb', 2, false]);
assert.deepEqual(reviewTools.githubItem(snapshot, {id: 'g', general: true, label: 'note', decoration: 'non-blocking', subject: 'Overall', discussion: ''}), {id: 'g', body: '**note (non-blocking):** Overall', general: true});
console.log('PASS a comment becomes a GitHub line or conversation comment with paste-ready text');

assert.equal(tools.actionLabel(undefined), 'Ask agent');
assert.equal(tools.actionLabel({live:true}), 'Reply');
console.log('PASS the action is Ask agent until the comment is with the agent, then Reply');

// Reading an answer: formatting that helps, and nothing that can become markup.
const md = tools.markdown('Observed: `to_h` is **there**.\nSecond line.\n\n- one `a<b>`\n- two\n\n1. first\n2. second\n\n```ruby\nx = "<b>"\n```\nSee [docs](https://example.com/x?a=1&b=2).');
assert.match(md, /<p>Observed: <code>to_h<\/code> is <strong>there<\/strong>\.<br>Second line\.<\/p>/);
assert.match(md, /<ul><li>one <code>a&lt;b&gt;<\/code><\/li><li>two<\/li><\/ul>/);
assert.match(md, /<ol><li>first<\/li><li>second<\/li><\/ol>/);
assert.match(md, /<pre><code>x = &quot;&lt;b&gt;&quot;<\/code><\/pre>/);
assert.match(md, /<a href="https:\/\/example\.com\/x\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">docs<\/a>/);
for (const hostile of ['<img src=x onerror=alert(1)>', '`<script>alert(1)</script>`', '[x](javascript:alert(1))', '**<b onclick=1>**', '[a](https://x.test/" onmouseover="alert(1))', '<a href="https://evil.test">x</a>']) {
  const out = tools.markdown(hostile);
  // Only the tags the formatter itself writes may remain; every link must be https with no extra attributes.
  const stripped = out.replace(/<\/?(p|br|ul|ol|li|pre|code|strong|em)>/g, '').replace(/<a href="https:\/\/[^"\s<>]*" target="_blank" rel="noopener noreferrer">|<\/a>/g, '');
  assert.ok(!stripped.includes('<'), `markup leaked for ${hostile}: ${out}`);
  assert.ok(!/href="(?!https:)/.test(out), `non-https link for ${hostile}: ${out}`);
}
assert.equal(tools.markdown(''), '');
assert.equal(tools.markdown('**Yes, only what we *forward*, never untrusted mail.**'), '<p><strong>Yes, only what we <em>forward</em>, never untrusted mail.</strong></p>', 'bold can hold italic');
assert.equal(tools.markdown('**Why `id < log.id`:** it is'), '<p><strong>Why <code>id &lt; log.id</code>:</strong> it is</p>', 'bold can hold code');
assert.equal(tools.markdown('`a**b**c` [x](https://e.com/`y`)'), '<p><code>a**b**c</code> [x](https://e.com/<code>y</code>)</p>', 'code is never formatted, nor put in a link address');
assert.equal(tools.markdown('a\n\n\nb'), '<p>a</p><p>b</p>');
assert.equal(tools.markdown('Call `phone_to\nnumber(@site)` once.'), '<p>Call <code>phone_to number(@site)</code> once.</p>', 'a code span wrapped across lines stays one span');
assert.equal(tools.markdown('Intro\n### The loop\nAfter'), '<p>Intro</p><h5>The loop</h5><p>After</p>', 'a heading ends the paragraph above it');
assert.equal(tools.markdown('# Top'), '<h3>Top</h3>', 'headings start below the page headings');
assert.equal(tools.markdown('#hashtag'), '<p>#hashtag</p>', 'a # with no space is text');
assert.equal(tools.markdown('So:\n| Module | `mod.constants` |\n| --- | --- |\n| Core | `find { |c| c }`, a \\| b |\n| Booking |\nAfter'),
  '<p>So:</p><div class="md-table"><table><thead><tr><th>Module</th><th><code>mod.constants</code></th></tr></thead><tbody><tr><td>Core</td><td><code>find { |c| c }</code>, a | b</td></tr><tr><td>Booking</td><td></td></tr></tbody></table></div><p>After</p>',
  'a table ends a paragraph and keeps pipes inside code or escaped');
assert.equal(tools.markdown('a | b\nc'), '<p>a | b<br>c</p>', 'a pipe without a rule under it is text');
assert.equal(tools.markdown('| <b> |\n|---|\n| <img onerror=x> |'), '<div class="md-table"><table><thead><tr><th>&lt;b&gt;</th></tr></thead><tbody><tr><td>&lt;img onerror=x&gt;</td></tr></tbody></table></div>', 'table cells are escaped');
console.log('PASS answers render paragraphs, headings, tables, lists, code and links, and hostile text stays inert');

// A pull request's description, as GitHub shows it.
const description = globalThis.ReviewTools.markdown('# Summary\n<!-- workspace-pr:visual:start -->\nVisual QA: pending.\n<!--\nhidden\n-->\n- **Table:** one row\n  - `insurance_setup`\n  - `own_insurance`\n- Pricing card\n\n```\n<!-- kept in code -->\n```\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\nhttps://claude.ai/code/session_01AbC', {headings: 1});
assert.match(description, /^<h2>Summary<\/h2>/, "the description's # is the heading under the review's title");
assert.doesNotMatch(description, /workspace-pr|hidden/, 'HTML comments are not shown');
assert.match(description, /<pre><code>&lt;!-- kept in code --&gt;<\/code><\/pre>/, 'except inside code');
assert.match(description, /<ul><li><strong>Table:<\/strong> one row<ul><li><code>insurance_setup<\/code><\/li><li><code>own_insurance<\/code><\/li><\/ul><\/li><li>Pricing card<\/li><\/ul>/, 'a list indented under an item is nested in it');
assert.match(description, /Generated with <a href="https:\/\/claude\.com\/claude-code"[^>]*>Claude Code<\/a>/);
assert.match(description, /<a href="https:\/\/claude\.ai\/code\/session_01AbC"[^>]*>https:\/\/claude\.ai\/code\/session_01AbC<\/a>/, 'a bare address is a link');
const shot = 'https://github.com/user-attachments/assets/0f1e2d3c';
assert.equal(tools.markdown(`<img width="600" alt="Pricing card" src="${shot}" onerror="alert(1)">`), `<p><img class="md-image" src="${shot}" alt="Pricing card" loading="lazy"></p>`, "GitHub's <img> is the page's own image, with only its address and alt");
assert.equal(tools.markdown(`![Card](${shot})`), `<p><img class="md-image" src="${shot}" alt="Card" loading="lazy"></p>`);
assert.equal(tools.markdown('![x](http://plain.test/a.png)'), '<p>![x](http://plain.test/a.png)</p>', 'only https images');
assert.equal(globalThis.ReviewTools.screenshotLink(shot), `<a class="md-image-link" href="${shot}" target="_blank" rel="noopener noreferrer">Image on GitHub: sign in with access to this pull request to see it ↗</a>`, 'an image that fails to load becomes a link to it that says why');
assert.equal(globalThis.ReviewTools.markdown(`![Card](${shot})`, {images: {[shot]: 'data:image/png;base64,iVBORw0='}}), '<p><img class="md-image" src="data:image/png;base64,iVBORw0=" alt="Card" loading="lazy"></p>', 'a kept copy shows in place of the GitHub address');
assert.equal(globalThis.ReviewTools.markdown(`![Card](${shot})`, {images: {[shot]: 'data:image/svg+xml;base64,PHN2Zz4='}}), `<p><img class="md-image" src="${shot}" alt="Card" loading="lazy"></p>`, 'only a kept raster image is used');
assert.equal(globalThis.ReviewTools.screenshotLink('javascript:alert(1)'), '');
console.log("PASS a pull request's description renders as on GitHub: nested lists, links, images, and no HTML comments");

assert.equal(tools.snippet('I would keep `Data`. **Observed:** `to_params` uses `with` and `to_h`; see [the docs](https://x.test).\n\nSecond paragraph.'), 'I would keep Data. Observed: to_params uses with and to_h; see the docs.', 'only the first paragraph, marks removed, identifiers intact');
assert.equal(tools.snippet('```ruby\nx = 1\n```\n\nAfter the code'), 'After the code', 'a leading code block is skipped');
assert.equal(tools.snippet('- first point\n- second point'), 'first point second point', 'list markers are dropped');
assert.equal(tools.snippet(undefined), '');
console.log('PASS the list snippet is the first paragraph as plain text and keeps underscored identifiers');

const now = Date.parse('2026-10-07T12:00:00Z');
assert.equal(tools.relativeTime('2026-10-07T11:59:40Z', now), 'just now');
assert.equal(tools.relativeTime('2026-10-07T11:55:00Z', now), '5 min ago');
assert.equal(tools.relativeTime('2026-10-07T09:00:00Z', now), '3 h ago');
assert.equal(tools.relativeTime('nonsense', now), '');
console.log('PASS message times read as just now, minutes and hours');

// What the page tells you about a thread and about the agent.
assert.equal(tools.statusModel(undefined, true), null);
assert.equal(tools.statusModel({delivery:'draft'}, true), null);
assert.equal(tools.statusModel({delivery:'sent'}, true).tone, 'wait');
assert.match(tools.statusModel({delivery:'sent', fix:{state:'queued'}}, true).text, /^Queued\. Your agent does it after/, 'a fix that waits its turn says so');
assert.match(tools.statusModel({delivery:'sent', fix:{state:'queued', held:'Another branch is checked out.'}}, true).text, /^Queued\. Another branch/, 'and what holds it back');
assert.deepEqual(tools.statusModel({delivery:'delivered', delivered_at:'2026-10-07T11:40:00Z', fix:{state:'requested', at:'2026-10-07T11:39:00Z'}, progress:[{at:'2026-10-07T11:58:00Z', text:'Running the tests'}]}, true, Date.parse('2026-10-07T12:00:00Z')), {tone:'work', text:'Running the tests', typing:true}, 'a long fix that reports is not taken as interrupted');
assert.equal(tools.statusModel({delivery:'sent'}, false).tone, 'idle');
assert.match(tools.statusModel({delivery:'sent'}, false).text, /No agent is listening/);
assert.deepEqual(tools.statusModel({delivery:'delivered'}, true), {tone:'work', text:'Your agent is working on an answer', typing:true});
assert.equal(tools.statusModel({delivery:'answered', messages:[{author:'agent', at:'t'}]}, true).at, 't');
const late = '2026-10-07T11:40:00Z';
const staleThread = {delivery:'delivered', delivered_at:late};
assert.equal(tools.statusModel({delivery:'delivered', delivered_at:'2026-10-07T11:58:00Z'}, true, now).tone, 'work', 'a recent hand-over is being worked on');
assert.equal(tools.statusModel(staleThread, true, now).tone, 'idle', 'an old hand-over with no answer is not shown as work in progress');
assert.match(tools.statusModel(staleThread, true, now).text, /20 min ago and has not answered/);
assert.equal(tools.agentModel({a:staleThread}, true, now).tone, 'ok', 'a stale hand-over does not keep the agent working');
assert.equal(tools.agentModel({}, true, now, {'a.erb':{status:'working'}}).tone, 'work', 'building a preview is working');
assert.equal(tools.agentModel({}, true, now, {'a.erb':{status:'requested'}}).tone, 'ok', 'a request nobody has picked up yet is not work in progress');
assert.equal(tools.agentModel({}, undefined), null, 'an old server that cannot say shows nothing');
assert.equal(tools.agentModel({}, true).tone, 'ok');
assert.equal(tools.agentModel({}, false).tone, 'off');
assert.equal(tools.agentModel({a:{delivery:'delivered'}}, false).tone, 'work', 'working wins over not listening');
const justAnswered = {delivery:'answered', messages:[{author:'agent', agent:'claude', at:new Date(now - 30 * 1000).toISOString()}]};
assert.equal(tools.agentModel({a:justAnswered}, false, now).tone, 'ok', 'an agent that answered a moment ago is between messages, not offline');
assert.equal(tools.agentModel({a:{...justAnswered, messages:[{...justAnswered.messages[0], at:new Date(now - 10 * 60 * 1000).toISOString()}]}}, false, now).tone, 'off', 'one that answered long ago and stopped listening is offline');
assert.equal(tools.agentModel({a:{messages:[{author:'agent', role:'adversary', at:new Date(now).toISOString()}]}}, false, now).tone, 'off', 'a second reviewer answering is not your agent');
console.log('PASS thread and agent status say whether a message is waiting, being worked on, or answered');

// Messages: plain thread, escaped, New until seen.
const threadWith = {messages:[{id:'m1', author:'user', body:'ok & thanks', at:'2026-10-07T11:59:59Z'}, {id:'m2', author:'agent', body:'<img src=x onerror=alert(1)> `code`', at:'2026-10-07T11:59:59Z'}]};
const html = tools.messagesHTML(threadWith, {seen:new Set(['m1']), now});
assert.ok(!html.includes('<img'), 'message text must be escaped');
assert.match(html, /ok &amp; thanks/);
assert.match(html, /dcr-you[\s\S]*dcr-agent/);
assert.match(html, /<span class="dcr-new">New<\/span>/, 'an unseen agent message is marked New');
assert.ok(!tools.messagesHTML(threadWith, {seen:new Set(['m1', 'm2']), now}).includes('dcr-new'), 'a seen message is not');
assert.ok(!/dcr-new[\s\S]*dcr-new/.test(html) && !tools.messagesHTML({messages:[threadWith.messages[0]]}, {now}).includes('dcr-new'), 'your own messages are never New');
assert.deepEqual(tools.unseen({t:threadWith}, new Set(['m1'])), [{thread:'t', id:'m2'}]);
assert.deepEqual(tools.unseen({t:threadWith}, new Set(['m2'])), []);
assert.equal(tools.messagesHTML(undefined), '');
assert.ok(tools.messagesHTML({messages:[{id:'y', author:'user', body:'hi'}]}, {now, me:{login:'r', avatar:'data:image/png;base64,UE5H'}}).includes('<img src="data:image/png;base64,UE5H"'), 'your messages show your avatar');
assert.match(tools.messagesHTML({messages:[{id:'y', author:'user', body:'hi'}]}, {me:{login:'ada'}}), /<strong><span class="you-name">ada<\/span><\/strong>/, 'your messages carry your GitHub handle');
assert.deepEqual([tools.youName({login:'ada'}), tools.youName(null)], ['ada', 'You'], 'else You');
assert.ok(UI.Avatar({you:{avatar:'https://example.com/x.png'}}).includes('<b>Y</b>') && UI.Avatar({you:null}).includes('<b>Y</b>'), 'anything but a data image is a Y');
console.log('PASS the conversation renders as an escaped thread with New on unseen agent messages only');

// --- who wrote it, and what the other agents think ---------------------------------------------------
globalThis.ReviewBrands = {codex:'<svg data-mark="codex"></svg>'};
assert.equal(tools.agentInfo('codex').name, 'Codex');
assert.equal(tools.agentInfo('codex').company, 'OpenAI');
assert.equal(tools.agentInfo('my-bot').name, 'My-bot', 'an unknown agent keeps its own name');
assert.equal(tools.agentInfo(null).name, 'Agent', 'older messages stay "Agent"');
assert.match(UI.Avatar({agent:'codex'}), /data-mark="codex"/, 'a known agent shows its mark');
assert.match(UI.Avatar({agent:'my-bot'}), /<b>M<\/b>/, 'an agent with no bundled mark shows its letter');
assert.match(UI.Avatar({agent:'claude', model:'claude-fable-5-2', effort:'max'}), /data-tip="Claude · Fable 5\.2 · max"/, 'a face says the model it ran on in its tip');
assert.doesNotMatch(UI.Avatar({agent:'claude'}), /data-tip/, 'no model, no tip');
assert.equal(tools.agentInfo('antigravity').company, 'Google');
globalThis.ReviewBrands = {codex:'<svg data-mark="codex"></svg>', antigravity:'<svg id="colour"></svg>', 'antigravity-mono':'<svg id="plain"></svg>'};
assert.equal(UI.AgentMark('antigravity'), '<svg data-mark="brand" id="colour"></svg><svg data-mark="mono" id="plain"></svg>', 'a mark in colours ink cannot fill carries its plain version, for the style to choose');
assert.deepEqual([UI.AgentMark('antigravity', {plain: true}), UI.AgentMark('codex', {plain: true})], ['<svg id="plain"></svg>', '<svg data-mark="codex"></svg>'], 'asked for plain: the plain version, or the one mark');

const debated = {delivery:'draft', live:false, adversary:'codex', waiting_on:['gemini'],
  messages:[{id:'m1', author:'agent', agent:'codex', role:'adversary', verdict:'disagree', body:'The cap is already enforced in `limit`.', at:'2026-10-09T10:00:00Z'}],
  opinions:{grok:{id:'o1', body:'Looks right to me.', verdict:'agree', at:'2026-10-09T10:01:00Z'}, claude:{error:'Claude took longer than 5 minutes'}}};
const thread = tools.messagesHTML(debated, {seen:new Set(['m1'])});
assert.match(thread, /<strong>Codex<\/strong><span class="dcr-verdict dcr-v-disagree">.*Disagrees<\/span><span class="dcr-role">main adversary<\/span>/s, 'the second reviewer is named, shows its verdict, then its role in plain text');
assert.match(thread, /dcr-adversary dcr-v-disagree/);
assert.match(tools.messagesHTML({messages:[{id:'r1', author:'agent', body:'ok'}]}, {agent:'claude'}), /<strong>Claude<\/strong>/, 'an unnamed reply takes the listening agent');
assert.deepEqual(tools.tally(debated), {total:2, agree:1, mostly:0, partly:0, disagree:1});
assert.equal(tools.tallyText(tools.tally(debated)), '1 agrees · 1 disagrees');
// Once the review's agent said what became of the comment, the thread closes on a block: each
// agent's own word, and how they add up. Addressed and No longer relevant are the same side.
const settled = {...debated, outcome:{verdict:'addressed', revision:3, agent:'claude'},
  messages:[...debated.messages, {id:'m2', author:'agent', agent:'claude', outcome:'addressed', body:'It is capped now.', at:'2026-10-09T11:00:00Z'},
    {id:'m3', author:'agent', agent:'codex', role:'adversary', about:'outcome', verdict:'agree', body:'**Addressed.** The cap is there.', at:'2026-10-09T11:01:00Z'}],
  opinions:{grok:{id:'o2', body:'Still open.', verdict:'disagree', about:'outcome', at:'2026-10-09T11:02:00Z'}}};
assert.equal(tools.closureHTML(debated), '', 'a thread nobody settled says nothing');
assert.deepEqual(tools.closure(settled).rows.map(row => [row.agent, row.word]), [['claude', 'addressed'], ['codex', 'addressed'], ['grok', null]], 'each agent has its own word, or none it could be read from');
assert.equal(tools.closure(settled).state, 'waiting', 'an agent still to answer keeps it open');
const differing = {...settled, waiting_on:[], opinions:{grok:{id:'o2', body:"I'll check the cap first.Still applies. The cap is not applied on retries.", about:'outcome'}}};
assert.deepEqual(tools.closure(differing).rows[2], {agent:'grok', word:'still-applies', body:'The cap is not applied on retries.', model:undefined, effort:undefined, at:undefined}, 'an agent that thinks aloud first is read at its word, without the thinking');
assert.match(tools.closureHTML(differing, {resolve:'c-1', still:true}), /Not settled<\/strong><span>Grok says it still applies\. You decide\.<\/span>.*<strong>Claude<\/strong> says the new code deals with it.*<ul class="dcr-checks"[^>]*><li><button[^>]*data-dcr-opinion="grok"[^>]*>.*<strong>Grok<\/strong><span class="dcr-check-said dcr-v-disagree">says it still applies<\/span>.*<\/button><div class="dcr-check-body"><div class="dcr-body"><p>The cap is not applied on retries\.<\/p><\/div><\/div><\/li><li>.*<strong>Codex<\/strong><span class="dcr-check-said dcr-v-agree">agrees<\/span>.*data-dcr-still="c-1" data-dcr-side="applies">Fix this<\/button><button[^>]*data-resolve="c-1" data-dcr-side="dealt">Resolve<\/button>/, 'a disagreement lists the one that disagrees first, its reasons under its own line, and leaves the reader Fix this or Resolve');
assert.doesNotMatch(tools.closureHTML(differing, {resolve:'c-1', still:true}), /dcr-check-by|No longer a problem ·|Still a problem ·/, 'nothing over the reasons repeats who said them, and the buttons say only what they do');
const agreed = {...settled, waiting_on:[], outcome:{verdict:'not-relevant', revision:3, agent:'claude'}, opinions:{grok:{id:'o2', body:'Addressed. It is capped.', about:'outcome'}}};
assert.equal(tools.closure(agreed).state, 'settled', 'No longer relevant and Addressed are the same side');
assert.match(tools.closureHTML(agreed, {resolve:'c-1'}), /No longer a problem<\/strong><span class="dcr-closure-rev">.*<strong>Claude<\/strong><\/p>.*<strong>Codex<\/strong><span class="dcr-check-said dcr-v-agree">agrees<\/span>.*<button[^>]*class="btn btn-sm btn-primary"[^>]*data-resolve="c-1" data-dcr-side="dealt">Resolve<\/button>/, 'what became of it is said once: the headline, the agent\'s account, who agrees');
assert.doesNotMatch(tools.closureHTML(agreed, {resolve:'c-1', plain:false}), /data-resolve/, 'in a card the card\'s own Resolve closes it');
assert.doesNotMatch(tools.closureHTML(differing, {resolve:'c-1', still:true, plain:false}), /data-resolve|data-dcr-still/, 'in a card the footer holds Resolve and Fix this, at its right');
assert.doesNotMatch(tools.closureHTML(agreed), /data-resolve/, 'a resolved comment offers no closing buttons');
assert.doesNotMatch(tools.closureHTML(agreed), /dcr-check-body/, 'a check that agrees is a name on one line until it is opened');
assert.match(tools.closureHTML(agreed, {open:['grok']}), /class="dcr-check-body">.*It is capped\./s, 'and opens to its reasons');
assert.doesNotMatch(tools.closureHTML(differing, {open:['grok']}), /dcr-check-body/, 'a check that does not agree is open until the reader closes it');
assert.match(tools.closureHTML({...agreed, outcome:{verdict:'addressed', revision:3, agent:'claude'}, fix:{state:'done'}}), /Fixed<\/strong>.*<strong>Claude<\/strong><\/p>/s, 'after a fix the reader asked for, it says who fixed it');
assert.equal(tools.confirmed(agreed), true, 'dealt with and every check agrees: it closes by itself');
assert.equal(tools.closesItself({id:'c-1', outdated:true}, agreed), true, 'an update changed its lines and every check agrees: it closes by itself');
assert.equal(tools.closesItself({id:'c-1'}, {...agreed, fix:{state:'done'}}), true, 'so does a comment fixed on request whose own lines did not change');
assert.equal(tools.closesItself({id:'c-1'}, agreed), true, 'and one that the fix of another comment dealt with');
assert.equal(tools.closesItself({id:'c-1'}, differing), false, 'one the agents differ on stays open');
assert.equal(tools.closesItself({id:'c-1', personal:true, outdated:true}, agreed), false, 'the reader\'s own comment is theirs to close');
assert.equal(tools.leftForGitHub({id:'c-1'}, {pending:{'c-1':'now'}}), true, 'a comment waiting in the GitHub review is out of the way');
assert.equal(tools.leftForGitHub({id:'c-1', personal:true}, {posted:{'c-1':{url:'u'}}}), true, 'so is one posted, whoever wrote it');
assert.equal(tools.leftForGitHub({id:'c-1'}, {pending:{}, posted:{}}), false, 'a comment not sent stays open');
assert.equal(tools.leftForGitHub({id:'gh-1', author:{login:'teammate'}}, {posted:{'gh-1':{url:'u'}}}), false, 'answering a comment from GitHub does not close it');
assert.equal(tools.confirmed({...agreed, opinions:{grok:{id:'o2', body:'I will look at the cap.', about:'outcome'}}}), false, 'a check with no clear answer leaves it to the reader');
assert.equal(tools.confirmed({...agreed, messages:agreed.messages.filter(message => message.id !== 'm3'), opinions:{}}), false, 'so does the agent\'s word alone');
assert.equal(tools.confirmed({...agreed, opinions:{...agreed.opinions, gemini:{error:'Gemini took longer than 8 minutes', kind:'outcome'}}}), false, 'a check of the outcome that failed leaves it to the reader');
assert.equal(tools.confirmed({...agreed, opinions:{...agreed.opinions, gemini:{error:'Gemini took longer than 8 minutes', kind:'comment'}}}), true, 'a failed check of the comment itself, from before the fix, does not hold the fix open');
assert.equal(tools.confirmed({...agreed, outcome:{...agreed.outcome, at:'2026-01-02T00:00:00Z'}, opinions:{...agreed.opinions, gemini:{error:'Gemini took longer than 5 minutes', at:'2026-01-01T00:00:00Z'}}}), true, 'nor does one recorded before failures said what they were about, from before the outcome');
assert.equal(tools.confirmed(differing), false);
assert.equal(tools.closure({...agreed, waiting_on:['gemini']}).state, 'waiting', 'an agent still to answer keeps it open');
assert.equal(tools.closure({...differing, waiting_on:['gemini']}).state, 'differ', 'a disagreement shows before everyone answered');
// The first action on a comment the agent wrote follows what the comment is.
assert.deepEqual(['issue', 'typo', 'suggestion', 'nitpick', 'question', 'thought', 'note', 'praise'].map(label => [tools.commentAction(label).kind, tools.commentAction(label).act]),
  [['fix', 'Fix this'], ['fix', 'Fix this'], ['apply', 'Apply this'], ['apply', 'Apply this'], ['answer', 'Act on this'], ['answer', 'Act on this'], ['none', null], ['none', null]]);
assert.deepEqual(tools.tally(settled), {total:1, agree:1, mostly:0, partly:0, disagree:0}, 'of an outcome, agreement is read from each agent\'s own word; an answer with no word counts for neither');
assert.deepEqual(tools.tally(differing), {total:2, agree:1, mostly:0, partly:0, disagree:1});
const settledThread = tools.messagesHTML(settled, {seen:new Set(['m1', 'm2', 'm3'])});
assert.doesNotMatch(settledThread, /It is capped now|The cap is there/, 'what was said of the outcome is in the closing block, not in the conversation too');
assert.match(settledThread, /data-msg="m1"/, 'the discussion before it stays');
// Your review reads as one thread in time: what was asked after the closing block comes after it.
const askedAfter = {...settled, outcome:{...settled.outcome, at:'2026-10-09T11:00:00Z'},
  messages:[...settled.messages, {id:'q1', author:'user', body:'Why do they disagree?', at:'2026-10-09T12:00:00Z'}, {id:'a1', author:'agent', agent:'claude', body:'They read the old file.', at:'2026-10-09T12:01:00Z'}]};
const timeline = tools.messagesHTML(askedAfter, {closure:'<section class="dcr-closure"></section>'});
assert.deepEqual(['data-msg="m1"', 'dcr-closure', 'data-msg="q1"', 'data-msg="a1"'].map(mark => timeline.indexOf(mark)).every((at, index, all) => at >= 0 && (!index || at > all[index - 1])), true, 'the closing block sits where it was said');
// The other agents speak in the conversation, when they spoke; beside it only who is still to answer.
const chat = tools.messagesHTML(debated, {seen:new Set(['m1'])});
assert.ok(chat.indexOf('data-msg="m1"') < chat.indexOf('data-msg="o1"'), 'an opinion is a message, in the order it was said');
assert.match(chat, /data-msg="o1">.*<strong>Grok<\/strong><span class="dcr-verdict dcr-v-agree">.*Agrees<\/span>.*<p>Looks right to me\.<\/p>/s, 'with its name, what it thinks of the comment, and all it said');
assert.doesNotMatch(chat, /Claude took longer/, 'a failed agent says nothing in the conversation');
const side = tools.opinionsHTML(debated);
assert.match(side, /is-waiting[^>]*>.*Gemini.*is reading the code/s, 'an agent still reading shows as waiting');
assert.match(side, /is-failed[^>]*>.*Claude.*did not answer/s, 'a failed agent says so, quietly');
assert.doesNotMatch(side, /Grok|Codex|Other opinions|dcr-consensus/, 'who answered is not repeated beside the conversation');
assert.equal(tools.consensus({total:2, agree:2, partly:0, disagree:0}), 'Everyone agrees');
// Mostly agrees is on the side of acting: with Agrees, the panel reads as agreeing, in the agree colour.
assert.equal(tools.consensus({total:2, agree:1, mostly:1, partly:0, disagree:0}), '1 agrees · 1 mostly');
assert.match(tools.verdictHTML('mostly'), /dcr-v-mostly[^>]*>.*Mostly agrees/);
assert.equal(tools.opinionsHTML({messages:[]}), '', 'no opinions, no section');
assert.equal(tools.opinionsHTML({opinions:{grok:{id:'o', body:'Fine.', verdict:'agree'}}}), '', 'everyone answered: nothing beside the conversation');
const checking = tools.statusModel({...debated, messages:[], waiting_on:['codex', 'gemini']}, true);
assert.deepEqual([checking.text, checking.agent, checking.typing], ['Codex is checking this comment', 'codex', true]);
const quiet = {...debated, messages:[], waiting_on:['codex', 'gemini'], asked_at:'2026-10-07T11:40:00Z'};
assert.equal(tools.statusModel(quiet, true, Date.parse('2026-10-07T11:45:00Z')).typing, true, 'a second reviewer asked minutes ago is still checking');
const lost = tools.statusModel(quiet, true, Date.parse('2026-10-07T12:00:00Z'));
assert.equal(lost.tone, 'idle', 'a second reviewer silent past every timeout is not shown as typing');
assert.match(lost.text, /Codex was asked to check this comment 20 min ago and has not answered/);
assert.equal(lost.lost, true, 'the page leaves a lost check to the list, where it can be asked again');
const lostRows = tools.opinionsHTML(quiet, {now: Date.parse('2026-10-07T12:00:00Z'), again: true});
assert.match(lostRows, /is-failed[^>]*>.*Gemini.*did not answer.*· was interrupted.*data-dcr-again="gemini"/s, 'a side opinion that never came reads as not answered, and can be asked again');
assert.match(lostRows, /is-failed[^>]*>.*Codex.*did not answer.*data-dcr-again="codex"/s, 'so can a second reviewer whose check was lost');
assert.doesNotMatch(lostRows, /is reading the code/);
// Why it did not answer, in a few words; asking again where it could fail the same way is not offered.
assert.deepEqual(['Grok took longer than 8 minutes', 'Grok stopped before giving its verdict', 'Gemini is not signed in. Run `gemini` once to sign in.', 'opencode is not installed', 'Antigravity did not answer (jetski: no output produced)'].map(tools.failedWhy),
  ['ran out of time', 'stopped short', 'not signed in', 'not installed', 'hit an error']);
const failedRows = tools.opinionsHTML({opinions: {grok: {error: 'Grok took longer than 8 minutes'}, opencode: {error: 'opencode is not installed'}}}, {again: true});
assert.match(failedRows, /title="Grok took longer than 8 minutes">.*Grok.*did not answer.*· ran out of time.*<button[^>]*data-dcr-again="grok"[^>]*title="[^"]*ran out of time"[^>]*>Ask again<\/button>/s, 'the full failure is in the tooltip; Ask again says what the agent is told');
assert.doesNotMatch(failedRows, /data-dcr-again="opencode"/, 'an agent that is not installed is not offered again');
assert.doesNotMatch(tools.opinionsHTML({opinions: {grok: {error: 'Grok took longer than 8 minutes'}}}), /Ask again/, 'a saved page, which cannot ask, has no Ask again');
assert.equal(tools.agentModel({}, true, Date.now(), {}, 'claude').text, 'Claude listening');
const asked = tools.sendText(snapshot, review, comments[0], '', debated);
assert.match(asked, /Second opinions from other agents:\n- Codex \(second reviewer, disagrees\): The cap is already enforced/);
assert.match(asked, /- Grok \(agrees\): Looks right to me\./);
assert.doesNotMatch(asked, /took longer/, 'failures are not sent as opinions');
console.log('PASS agents are named with their marks; the second reviewer joins the conversation and the others are rows under it, each named once, sent along when you ask your agent');

// Adversaries: the agent card and the + on a question.
const chosen = [{agent:'codex', model:null, effort:null}, {agent:'claude', model:null, effort:null}, {agent:'opencode', model:'opencode/big-pickle', effort:null}];
assert.deepEqual(tools.activeAdversaries(chosen, 'claude').map(entry => entry.agent), ['codex', 'opencode'], 'the agent running the review is left out on its own settings');
const secondClaude = {agent:'claude', model:'opus', effort:'medium'};
const pool = [secondClaude, {agent:'codex'}, {agent:'grok'}];
const preferences = {mains:{claude:'grok'}, identity:{model:'opus',effort:'high'}};
assert.deepEqual(tools.activeAdversaries(pool, 'claude', null, preferences).map(entry => entry.agent), ['grok','codex'], 'the chosen main takes the thread and the author’s default stays out');
assert.deepEqual(tools.activeAdversaries(pool, 'codex', null, preferences), [secondClaude, pool[2]], 'switching authors brings back Claude with its preferences');
assert.equal(tools.activeAdversaries(pool, 'claude', null, {...preferences, extras:[secondClaude]}).at(-1), secondClaude, 'a different effort can join explicitly');
assert.equal(tools.activeAdversaries(pool, 'claude', null, {...preferences, identity:secondClaude, extras:[secondClaude]}).length, 2, 'the second reviewer sits out if the author switches to its exact setup');
assert.deepEqual(tools.activeAdversaries(chosen, 'claude', [{slug:'codex', installed:false}, {slug:'opencode', installed:true}]).map(entry => entry.agent), ['opencode'], 'only an installed agent is asked');
const missingCheck = thread => tools.missingCheckHTML({agent:'claude'}, thread, {...preferences, adversaries:pool}, null, 'codex');
assert.match(missingCheck(null), /Ask Grok and Codex/, 'an unchecked comment uses its writer even when another agent is listening');
assert.equal(missingCheck({adversary:'grok'}), '', 'a check that already started cannot be started a second time');
const many = UI.AvatarStack(['codex', 'grok', 'gemini', 'antigravity', 'opencode'], {max: 3});
assert.equal((many.match(/data-agent=/g) || []).length, 2, 'past the few that fit, the marks give way to a count');
assert.match(many, /ui-avatar-more">\+3</, 'every adversary is counted, however many');
const noon = Date.parse('2026-10-09T12:00:00Z');
assert.deepEqual([tools.agentStatus({ready:true}).text, tools.agentStatus({ready:false, bin:'agy'}).text, tools.agentStatus({ready:null}).text], ['Ready', 'Signed out', 'Installed']);
assert.match(tools.agentStatus({ready:false, bin:'agy'}).hint, /Run `agy` once/);
assert.equal(tools.agentStatus({ready:null, last:{ok:true, at:'2026-10-09T10:00:00Z'}}, noon).text, 'Ready', 'a CLI with no status command is ready once it answered');
assert.equal(tools.agentStatus({ready:null, last:{ok:false, error:'Grok is not signed in.'}}).text, 'Last try failed');
const opencode = {slug:'opencode', name:'opencode', installed:true, models:[{id:'openai/gpt-5.5'}, {id:'opencode/exo-free', free:true}], efforts:[], suggested:'opencode/big-pickle'};
const options = tools.modelOptionsHTML(opencode, 'opencode/big-pickle');
assert.match(options, /^<optgroup label="Free">.*exo-free.*<\/optgroup><optgroup label="Other models">.*opencode\/big-pickle" selected.*gpt-5\.5/s, 'free models come first, and the suggested one is offered even when the CLI did not list it');
assert.doesNotMatch(options, /Default model/, 'no vague "default" choice when the CLI lists its models');
assert.match(tools.modelOptionsHTML(opencode, null), /^<option value="" selected>Pick a model<\/option>/, 'an agent left without a model asks for one');
const codex = {slug:'codex', name:'Codex', installed:true, ready:true, efforts:[], models:[{id:'gpt-a', efforts:['low', 'high']}, {id:'gpt-b', efforts:['medium', 'high', 'xhigh']}]};
assert.deepEqual(tools.effortLevels(codex, 'gpt-a'), ['low', 'high'], 'a model offers the efforts it takes');
assert.deepEqual(tools.effortLevels(codex, null), ['low', 'high', 'medium', 'xhigh'], 'the default model offers every effort the models take');
assert.equal(tools.effortOptionsHTML(opencode, 'opencode/big-pickle', null), '', 'no effort to choose when the CLI takes none');
const catalog = [{slug:'claude', name:'Claude', installed:true, ready:true}, codex, opencode, {slug:'gemini', name:'Gemini', installed:false}];
const panel = tools.adversaryPanelHTML({catalog, adversaries:[{agent:'opencode', model:'opencode/big-pickle', effort:null}, {agent:'codex', model:null, effort:'high'}], author:'claude', now: noon});
assert.match(panel, /opencode.*is the main adversary.*Codex gives a second opinion/s);
assert.match(panel, /aria-label="opencode as main adversary"[^>]* checked/, 'the role is explained before selecting it');
assert.doesNotMatch(panel, /Remove Claude/, 'the author is not an editable adversary by default');
assert.match(panel, /data-dcr-adv-effort[^>]*>.*value="high" selected/s, 'a row that is on shows its model and effort');

assert.match(tools.adversaryPanelHTML({catalog:null}), /Looking for agents/);
assert.match(tools.adversaryPanelHTML({catalog, adversaries:[], author:'claude'}), /No one is checking comments/, 'an empty panel is explicit');
// A question asked of agents that already answered: they read again, and nobody is "checking this comment".
const reasked = {...debated, waiting_on:['codex', 'grok'], asked_at:'2026-10-09T11:59:00Z'};
assert.notEqual(tools.statusModel(reasked, true, noon)?.text, 'Codex is checking this comment', 'a second reviewer that already answered is not shown checking again');
const rereading = tools.opinionsHTML(reasked, {now: noon});
['Codex', 'Grok'].forEach(name => assert.match(rereading, new RegExp(`is-waiting"><span[^>]*>.*?</span><span class="dcr-op-line"><strong>${name}</strong><span class="dcr-op-note">is reading the code`), `asked again, ${name} shows as reading until its new answer`));
// The second reviewer still checking the comment leads the one list of who is working, beside the others reading.
const checkingNow = {delivery:'draft', adversary:'codex', waiting_on:['grok', 'codex'], asked_at:'2026-10-09T11:59:00Z', messages:[], opinions:{}};
const working = tools.opinionsHTML(checkingNow, {now: noon});
assert.deepEqual([...working.matchAll(/<strong>(\w+)<\/strong><span class="dcr-op-note">([^<]+)/g)].map(match => `${match[1]} ${match[2]}`), ['Codex is checking this comment', 'Grok is reading the code'], 'one list: the second reviewer first, checking the comment, then who reads the code');
assert.equal(tools.statusModel(checkingNow, true, noon)?.checking, true, 'the status says it is the checking line, which the list already says');
// Real choices instead of "default": what the CLI says it runs, else the first it lists; medium effort when it does not say.
const grokAgent = {slug:'grok', efforts:['low', 'medium', 'high'], models:[{id:'grok-4.6'}, {id:'grok-4.7', default:true}], default_model:'grok-4.7'};
assert.deepEqual(tools.settle(grokAgent, {agent:'grok', model:null, effort:null}), {agent:'grok', model:'grok-4.7', effort:'medium'});
assert.match(tools.modelOptionsHTML(grokAgent, 'grok-4.7'), /grok-4\.7 · default/, 'the CLI default is marked');
assert.match(tools.modelOptionsHTML({slug: 'claude', models: [{id: 'claude-fable-5-2'}]}, 'fable'), /value="claude-fable-5-2"[^>]*>Fable 5\.2<.*value="fable"|value="fable"[^>]*>Fable<.*>Fable 5\.2</s, "Claude's menu names its models, and an alias saved earlier");
const codexAgent = {slug:'codex', efforts:[], default_model:'gpt-b', default_effort:'xhigh', models:[{id:'gpt-a', efforts:['low', 'high']}, {id:'gpt-b', efforts:['medium', 'xhigh']}]};
assert.deepEqual(tools.settle(codexAgent, {agent:'codex', model:null, effort:null}), {agent:'codex', model:'gpt-b', effort:'xhigh'}, "Codex's own config decides");
assert.deepEqual(tools.settle(codexAgent, {agent:'codex', model:'gpt-a', effort:'xhigh'}), {agent:'codex', model:'gpt-a', effort:'low'}, 'an effort the model does not take becomes one it does');
assert.deepEqual(tools.settle({slug:'antigravity', efforts:['low', 'medium'], models:[{id:'m1'}, {id:'m2'}]}, {agent:'antigravity'}), {agent:'antigravity', model:'m1', effort:'medium'}, 'with no default said, the first model it lists');
console.log('PASS adversaries: who is asked, their marks, their status, models and efforts from the CLIs, and the card that sets them');
// The introduction, until the reviewer decides: what adversaries are, the same list, and both ways out.
const introCatalog = [{slug:'claude', name:'Claude', installed:true, models:[{id:'m'}]}, grokAgent && {...grokAgent, name:'Grok', installed:true}, {slug:'gemini', name:'Gemini', installed:false}];
const introNone = tools.adversaryIntroHTML({catalog: introCatalog, adversaries: [], author: 'claude'});
assert.match(introNone, /<h2 id="dcr-intro-title"[^>]*>Let other agents check this review<\/h2>/);
assert.match(introNone, /When Claude posts a comment.*Tick the <b>\+<\/b> beside a question.*read-only/s, 'it says how the review uses them');
assert.match(introNone, /id="dcr-intro-agents">Agents on this computer<.*data-agent="grok".*data-dcr-adv-switch aria-label/s, 'the agent card\'s list is inside, under its own heading');
assert.doesNotMatch(introNone, /id="dcr-adv-title"|dcr-adv-foot/, 'the card keeps its own heading and footnote');
assert.match(introNone, /data-dcr-intro-skip>Don't use adversaries<\/button><button[^>]*data-dcr-intro-use disabled>Choose an agent</, 'with none ticked the only way on is to decline');
const introOne = tools.adversaryIntroHTML({catalog: introCatalog, adversaries: [{agent:'grok', model:'grok-4.7', effort:'medium'}], author: 'claude'});
assert.match(introOne, /data-dcr-intro-use>Use 1 adversary</, 'ticking one makes the choice');
assert.match(tools.adversaryIntroHTML({catalog: null}), /Looking for agents on this computer.*data-dcr-intro-skip/s, 'it can be declined while the agents are still being listed');
console.log('PASS the introduction to adversaries explains them, lists the agents and offers to use them or not');


// Whose judgement it is: the model and effort, tiny, beside the agent's name.
assert.equal(globalThis.ReviewTools.modelText('opencode/big-pickle', null), 'big-pickle', 'a provider path is dropped');
assert.equal(globalThis.ReviewTools.modelText('grok-4.7', 'high'), 'grok-4.7 · high');
assert.equal(globalThis.ReviewTools.modelText(null, 'high'), '', 'no model, no label');
assert.equal(globalThis.ReviewTools.modelText('claude-fable-5-2', 'max'), 'Fable 5.2 · max', "Claude's models read as their names");
assert.equal(globalThis.ReviewTools.modelText('opus', null), 'Opus', 'an alias reads as its name, without a version it does not know');
assert.match(tools.messagesHTML({messages:[{id:'m', author:'agent', agent:'grok', model:'grok-4.7', effort:'high', body:'ok'}]}), /<strong>Grok<\/strong><span class="dcr-model"[^>]*>grok-4\.7 · high<\/span>/);
assert.doesNotMatch(tools.messagesHTML({messages:[{id:'m', author:'agent', agent:'grok', body:'ok'}]}), /dcr-model/, 'an agent that did not say shows no label');
assert.match(tools.messagesHTML({adversary:'codex', opinions:{opencode:{id:'o', body:'Fine.', verdict:'agree', model:'opencode/big-pickle'}}}), /<strong>opencode<\/strong><span class="dcr-model"[^>]*>big-pickle<\/span>/);
console.log('PASS each agent is labelled with the model and effort it answered on, when known');
// Answers to a question: the short answer whole under the name, the details one click away, and
// how far each agrees with the review's agent once a judge compared them.
const answered = {adversary:'codex', differ:'Grok would move it into the workers.', messages:[{id:'a1', author:'agent', agent:'codex', role:'adversary', verdict:'disagree', body:'No.'}], opinions:{
  codex:{id:'q1', of:'answer', verdict:'agree', short:'Yes, keep `match_state` here.', body:'Yes, keep `match_state` here.\n\n- It warms the cache.', at:'2026-10-09T11:59:00Z'},
  grok:{id:'q2', of:'answer', verdict:'agree', short:'Yes.', body:'Yes.', at:'2026-10-09T11:59:00Z'}}};
const answers = tools.messagesHTML(answered, {now: noon});
assert.match(answers, /data-msg="q1">.*<strong>Codex<\/strong>.*Agrees.*warms the cache/s, 'an answer to a question is a message, whole');
assert.match(tools.opinionsHTML(answered, {now: noon}), /<p class="dcr-differ">Grok would move it into the workers\.<\/p>/, 'where the answers differ is said beside the conversation');
assert.match(tools.sendText(snapshot, review, comments[0], '', answered), /- Codex \(agrees\): Yes, keep `match_state` here\.\n/, 'the short answer is what is sent along');
console.log('PASS the other agents answer in the conversation, in order, and only who is still to answer shows beside it');


// --- JevMyPR's verdict: the strip above the review, and the word a file's row ends with ---
const jevOffer = tools.jevBannerHTML({enabled: null, host: 'jevmypr.romerramos.me', verdict: null});
assert.match(jevOffer, /every changed file's name and patch to jevmypr\.romerramos\.me.*data-dcr-jev="on".*data-dcr-jev="off"/s, 'the offer says what leaves this computer and can be declined');
assert.equal(tools.jevBannerHTML({enabled: false, verdict: {status: 'ready', verdict: 'human'}}), '', 'turned off, there is no strip');
assert.match(tools.jevBannerHTML({enabled: true, verdict: null}), /role="status">Asking for a verdict/);
assert.match(tools.jevBannerHTML({enabled: true, verdict: {status: 'asking'}}), /Asking for a verdict/);
const jevReady = tools.jevBannerHTML({enabled: true, verdict: {status: 'ready', verdict: 'human', confidence: 0.8, url: 'https://jevmypr.romerramos.me/verdicts/t', files: {'a.rb': 'human', 'b.rb': 'llm', 'c.rb': 'none', 'd.rb': 'none', 'e.png': null}}});
assert.match(jevReady, /is-human">Human review<.*80% confidence.*popovertarget="progress-list"[^>]*>1 file needs you<\/button>.*1 an LLM can review.*2 need no review.*1 not read.*href="https:\/\/jevmypr\.romerramos\.me\/verdicts\/t" target="_blank" rel="noopener noreferrer">Verdict page/s, 'the verdict, its confidence, the files and the link');
const jevBare = tools.jevBannerHTML({enabled: true, verdict: {status: 'ready', verdict: 'none', confidence: null, url: 'javascript:alert(1)', files: {}}});
assert.match(jevBare, /is-none">No review</);
assert.doesNotMatch(jevBare, /href|confidence|need you|data-dcr-jev/, 'no link, confidence or counts when JevMyPR sent none, and never a link that is not http');
const jevError = tools.jevBannerHTML({enabled: true, verdict: {status: 'error', code: 'rate_limited', message: 'Wait 2 minutes <b>.'}});
assert.match(jevError, /is-quiet">Wait 2 minutes &lt;b&gt;\.<.*data-dcr-jev="again">Try again/s, "JevMyPR's message is shown as text, with a way to ask again");
console.log('PASS the JevMyPR strip offers, waits, shows the verdict and shows a refusal');

const need = globalThis.ReviewTools.fileNeed;
assert.deepEqual(need('human', null), {who: 'human', word: null, tone: null, lines: ['Needs a human review, says JevMyPR']}, 'who reads it is not a word in the row');
assert.deepEqual(need('llm', {score: 72, reason: 'Touches money'}), {who: 'llm', word: 'HIGH', tone: 'high', lines: ['An LLM review is enough, says JevMyPR', 'Risk 72% (HIGH): Touches money']}, 'the verdict and the risk are both kept, neither hides the other');
assert.deepEqual([85, 60, 35].map(score => need(null, {score, reason: 'r'}).word), ['CRIT', 'HIGH', 'MED'], 'the word is the risk level');
assert.equal(need('none', {score: 20, reason: 'r'}).word, null, 'a LOW file has no word');
assert.equal(need(null, {score: 20, reason: 'r'}), null);
assert.equal(need(undefined, null), null);
console.log('PASS a file row keeps who reads it apart from how risky it is');

const board = globalThis.ReviewTools.boardVotes;
const split = board({verdict: 'human', confidence: 0.53, summary: ' Jev and Gemini chose Human review. ', votes: {
  jev: {model: 'jev-1.14.0', verdict: 'human', confidence: 0.58}, openai: {model: 'gpt-6-luna', verdict: 'llm', confidence: 0.53}, gemini: {model: 'gemini-decision-1', verdict: 'human', confidence: 0.54}}});
assert.equal(split.summary, 'Jev and Gemini chose Human review.');
assert.equal(split.head, 'Human review, 2 of 3 · 53%', 'a split board says how many chose the verdict, and the board\'s confidence');
assert.deepEqual(split.votes.map(vote => [vote.who, vote.pick, vote.chosen, vote.confidence]), [['Jev', 'Human review', true, '58%'], ['OpenAI', 'LLM review', false, '53%'], ['Gemini', 'Human review', true, '54%']]);
const noAnswer = board({verdict: 'human', confidence: 0.61, summary: null, votes: {jev: {model: 'jev-1.14.0', verdict: 'human', confidence: 0.58}, gemini: {model: null, verdict: null, confidence: null}}});
assert.equal(noAnswer.summary, null, 'no summary is left out, the votes still show');
assert.equal(noAnswer.head, 'Human review, 1 of 1 · 61%', 'a member that did not answer is not counted');
assert.deepEqual(noAnswer.votes[1], {who: 'Gemini', pick: null, chosen: false, confidence: '', model: ''});
assert.equal(board({verdict: 'human', confidence: 0.9, votes: {}}), null, 'a verdict from before the board shows as it did');
assert.equal(board({verdict: 'none', summary: 'Docs only.', votes: {}}).head, null, 'a summary without votes has no vote line');
console.log('PASS the foot\'s list says how JevMyPR\'s board voted, whoever answered');

// Emoji names between colons: what is being typed, and what to offer for it.
{
  const at = text => tools.emojiToken(text, text.length);
  assert.deepEqual(at('nice :thi'), {start: 5, query: 'thi', closed: false});
  assert.deepEqual(at(':thinking:'), {start: 0, query: 'thinking', closed: true});
  assert.deepEqual(at('first line\n(:+1'), {start: 12, query: '+1', closed: false});
  assert.equal(at('at 10:30'), null, 'a time is not an emoji');
  assert.equal(at('Foo::Bar'), null, 'a constant path is not an emoji');
  assert.equal(at('`role: :admin'), null, 'nothing is offered inside code');
  assert.equal(at('`done` :adm').query, 'adm', 'after a closed code span it is offered again');
  assert.equal(at(':t'), null, 'two letters open the list, not one');
  assert.equal(tools.emojiToken('a :thi b', 6).query, 'thi', 'it reads what is before the caret, not the end of the text');
  const emojis = {thinking: '🤔', thinking_face: '🤔', bath: '🛁', thumbsup: '👍', pathing: 'x'};
  assert.deepEqual(tools.emojiMatches(emojis, 'th').map(item => item.name), ['thinking', 'thumbsup', 'thinking_face', 'bath', 'pathing']);
  assert.deepEqual(tools.emojiMatches(emojis, 'thi', 1), [{name: 'thinking', emoji: '🤔'}]);
  assert.deepEqual(tools.emojiMatches(emojis, 'zz'), []);
  console.log('PASS emoji names are read before the caret, never in code, and offered best match first');
}

// Try the change: one panel of what a reader can do with the change; rows that do not apply are left out.
{
  const icon = name => `<svg data-icon="${name}"></svg>`;
  const risk = {state: 'files', redo: true, files: [
    {file: 'f1', layer: 'g0l1', path: 'app/models/price_rule.rb', name: 'price_rule.rb', score: 45, level: 'medium', why: 'Included level can differ'},
    {file: 'f2', layer: null, path: 'db/migrate/20260101_add.rb', name: 'migration', score: 35, level: 'medium', why: 'New column'}]};
  const full = tools.tryPanelHTML({risk, app: {upstream: 'https://shop.example.test/'}, shots: 2, templates: 2, previewsShort: ''}, {icon});
  assert.match(full, /Risk ranking<\/span><span class="dcr-try-end">45% · 2 files/, 'the ranking says its top score and how many files');
  assert.match(full, /data-try-risk aria-expanded="false"/);
  assert.match(full, /<ol class="dcr-try-risk" id="dcr-try-risk" hidden>/, 'its files wait folded');
  assert.match(full, /data-file-link="f1" data-file-layer="g0l1" title="app\/models\/price_rule\.rb"><b>45%<\/b>/, 'a ranked file opens that file');
  assert.match(full, /<span class="dcr-try-file" title="db\/migrate\/20260101_add\.rb">/, 'a file outside the walkthrough is named, not a link');
  assert.match(full, /███░░░░░/, 'a score as a row of blocks, for a theme that draws it');
  assert.match(full, /data-risk-redo>Rank again/);
  assert.match(full, /data-try="qa"[^>]*>.*Start QA review/);
  assert.match(full, /data-open-shots=""[^>]*>.*Evidence<\/span><span class="dcr-try-end">2</, 'Evidence: the screenshots and recordings, counted together');
  assert.match(full, /data-open-previews[^>]*>.*Previews.*2 templates/);
  assert.match(full, /Running app<\/p><button[^>]*data-try="browse"[^>]*>.*shop\.example\.test<\/span>/, 'the app by its address, opened inside the review');
  assert.equal((full.match(/<hr>/g) || []).length, 2, 'a rule between the ranking, the ways to try it and the app');
  assert.match(tools.tryPanelHTML({risk, app: null}, {icon, riskOpen: true}), /aria-expanded="true"[\s\S]*<ol class="dcr-try-risk" id="dcr-try-risk">/, 'unfolded, its files show');

  const bare = tools.tryPanelHTML({risk: null, app: null, shots: 0, templates: 1, previewsShort: '1 ready'}, {icon});
  assert.doesNotMatch(bare, /Risk ranking|Start QA review|Evidence|Running app|<hr>/, 'no ranking, no app, no evidence: those rows are left out');
  assert.match(bare, /<span data-preview-short>1 ready<\/span><span class="dcr-try-count">1 template<\/span>/, 'previews say how they stand once some are built');
  assert.equal(tools.tryPanelHTML({risk: null, app: null, shots: 0, templates: 0}, {icon}), '', 'with nothing to try there is no panel');
  assert.match(tools.tryPanelHTML({changes: {files: 5, added: 13, removed: 3}}, {icon}), /data-view="files"[^>]*>.*Changes<\/span><span class="dcr-try-end">5 files<span class="dcr-try-add">\+13<\/span><span class="dcr-try-del">−3<\/span>/, 'Changes: its files and lines, opening All changes');
  assert.match(tools.tryPanelHTML({app: null, noApp: 'no UI in this change.'}), /No UI in this change, so there is no QA review and no screenshots\./);
  assert.match(tools.tryPanelHTML({app: null, recorder: true}), /Serve it with <code>--app<\/code>/);
  const shop = {upstream: 'https://shop.example.test/'};
  assert.match(tools.tryPanelHTML({app: shop, browse: {state: 'not-installed'}}), /Start QA review[\s\S]*<p class="dcr-try-note">QA recording needs anomalyco\/browse · <button type="button" data-try="setup">Set up<\/button><\/p>/, 'without browse ready, a quiet line beside Start QA review offers the setup');
  for (const browse of [{state: 'ready'}, null]) assert.doesNotMatch(tools.tryPanelHTML({app: shop, browse}), /data-try="setup"/, 'ready, or a server that cannot tell, says nothing');
  assert.match(tools.tryPanelHTML({risk: {state: 'ranking'}}), /disabled[^>]*>.*Risk ranking.*Ranking…/, 'while ranking it says so and does not unfold');
  assert.match(tools.tryPanelHTML({risk: {state: 'unranked', redo: true}}), /data-risk-redo[^>]*>.*Rank the files/);
  assert.match(tools.tryPanelHTML({app: {upstream: 'http://localhost:3000'}, qaRunning: true}), /Start QA review<\/span><span class="dcr-try-end">Running/);
  assert.match(tools.tryPanelHTML({risk: {state: 'files', files: [{file: 'x', layer: 'l', path: 'a.rb', name: 'a.rb', score: 1, level: 'low', why: '<b>'}]}}), /&lt;b&gt;/, 'what the agent wrote is escaped');
  console.log('PASS Try the change shows each row the review has, and leaves out the rest');
}
{
  // Pinned beside the Overview's column while there is room and the reader has not hidden it; else in its icon.
  assert.equal(tools.tryPinned({overview: true, room: true, hidden: false}), true);
  assert.equal(tools.tryPinned({overview: true, room: false, hidden: false}), false, 'a narrower window tucks it into its icon');
  assert.equal(tools.tryPinned({overview: false, room: true, hidden: false}), false, 'reading, it is only a popover');
  assert.equal(tools.tryPinned({overview: true, room: true, hidden: true}), false, 'hidden by the reader');
  assert.equal(tools.tryPress({overview: true, room: true, hidden: false, open: false}), 'hide', 'pressed while pinned, it hides');
  assert.equal(tools.tryPress({overview: true, room: true, hidden: true, open: false}), 'pin', 'pressed again, it is pinned again');
  assert.equal(tools.tryPress({overview: true, room: false, hidden: false, open: false}), 'open', 'without room it opens over the page');
  assert.equal(tools.tryPress({overview: false, room: true, hidden: true, open: true}), 'close');
  console.log('PASS Try the change is pinned with room on the Overview, else a popover, and its icon hides or shows it');
}
{
  // The reader's choice to hide it is kept in this browser; a refusing storage keeps it for the visit.
  const store = new Map();
  const storage = {getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: key => store.delete(key)};
  const memory = tools.tryMemory(storage, 'dynamic-review:abc:feature:2');
  assert.equal(memory.hidden(), false, 'shown until the reader hides it');
  memory.setHidden(true);
  assert.equal(tools.tryMemory(storage, 'dynamic-review:other').hidden(), true, 'hidden for every review this reader opens');
  memory.setHidden(false);
  assert.equal(memory.hidden(), false);
  const refusing = {getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); }};
  assert.doesNotThrow(() => tools.tryMemory(refusing, 'k').setHidden(true));
  assert.equal(tools.tryMemory(refusing, 'k').hidden(), false);
  assert.equal(tools.tryMemory(null, 'k').seen(), null);
  console.log('PASS hiding Try the change is remembered per reader, and a refusing storage breaks nothing');
}
{
  // The dot: screenshots or built previews the reader has not seen; seeing the panel clears it.
  const store = new Map();
  const storage = {getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: key => store.delete(key)};
  const memory = tools.tryMemory(storage, 'dynamic-review:abc');
  assert.equal(tools.tryNews({shots: 2, previews: 0}, memory.seen()), true, 'screenshots never seen are news');
  memory.setSeen({shots: 2, previews: 0});
  assert.equal(tools.tryNews({shots: 2, previews: 0}, memory.seen()), false, 'seen, the dot clears');
  assert.equal(tools.tryNews({shots: 3, previews: 0}, memory.seen()), true, 'a new QA screenshot');
  assert.equal(tools.tryNews({shots: 2, previews: 1}, memory.seen()), true, 'a preview built');
  assert.equal(tools.tryNews({shots: 1, previews: 0}, memory.seen()), false, 'fewer than seen is nothing new');
  assert.equal(tools.tryMemory(storage, 'dynamic-review:other').seen(), null, 'what was seen is per review');
  console.log('PASS the dot shows what is new behind the icon and clears once the panel is seen');
}
{
  // The server goes down while the reviewer resolves a comment, and the page is reloaded once it is
  // back. The save is kept, said, retried, and after the reload sent built on the copy it came from,
  // not on the server's older one, so the server applies the resolve instead of dropping it.
  (async () => {
    const items = new Map();
    const storage = {getItem: name => items.has(name) ? items.get(name) : null, setItem: (name, value) => items.set(name, String(value)), removeItem: name => items.delete(name)};
    const key = 'dynamic-review:abc:feature:2';
    const server = {viewedFiles: ['a.rb'], resolvedComments: []};
    let up = false;
    const sent = [], said = [];
    const send = async body => { if (!up) throw new Error('Failed to fetch'); sent.push(body); return {...body.blob, viewedFiles: [...body.blob.viewedFiles, 'elsewhere.rb']}; };
    items.set(key, JSON.stringify(server));
    const page = tools.progressSync({storage, seeded: {[key]: server}, send, failing: count => said.push(count), wait: 0, retry: 20});
    items.set(key, JSON.stringify({...server, resolvedComments: ['c1']}));
    page.save(key);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(said, [1], 'a save that fails is said once');
    assert.deepEqual(JSON.parse(items.get(`${page.UNSENT}${key}`)), {base: server}, 'a save that fails is marked with the copy it was built on');
    // Reloaded once the server is back: the seed left the marked key alone (see test_live.rb).
    up = true;
    const adopted = [];
    const reloaded = tools.progressSync({storage, seeded: {[key]: server, 'dynamic-review:abc:feature:1': {}}, send, adopt: (name, text) => adopted.push(name, text), failing: count => said.push(count)});
    await reloaded.start([key, 'dynamic-review:abc:feature:1']);
    assert.equal(sent.length, 1, 'only the unsent key goes out on load, not every copy this browser holds');
    assert.deepEqual(sent[0], {key, blob: {...server, resolvedComments: ['c1']}, base: server}, 'the offline resolve is sent with the copy it was built on');
    assert.equal(items.has(`${page.UNSENT}${key}`), false, 'an arrived save is no longer marked');
    assert.deepEqual(adopted, [key, JSON.stringify({viewedFiles: ['a.rb', 'elsewhere.rb'], resolvedComments: ['c1']})], 'what was saved elsewhere is drawn');
    // The first page's retry, still running, now finds the server: it says so, and builds on its own save.
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(said.at(-1), 0, 'the page says when its progress reaches the server again');
    reloaded.save(key);
    await reloaded.flush(key);
    assert.deepEqual(sent.at(-1).base, JSON.parse(adopted[1]), 'the next save is built on the merged copy the page drew');
    console.log('PASS a save made while the server is down is kept, said, retried and survives a reload');
  })().catch(error => { console.error(error); process.exitCode = 1; });
}
