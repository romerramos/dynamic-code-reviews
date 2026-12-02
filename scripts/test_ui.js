/* Node built-ins only; exercises category boundaries and copyable evidence. */
'use strict';
const assert = require('node:assert/strict');
require('../assets/review-tools.js');
const tools = globalThis.ReviewTools;
require('./test_navigation');
require('./test_visual_prompts');
require('./test_recorder_lifecycle');
require('./test_live_tools');
require('./test_whitespace');
const componentFiles = new Map([
  ['ruby', {path:'app/components/back_office/message_component.rb'}],
  ['erb', {path:'app/components/back_office/message_component.html.erb'}],
  ['other', {path:'app/components/customer/message_component.html.erb'}],
  ['view', {path:'app/views/message_component.html.erb'}]
]);
const componentItems = ['erb','other','ruby','view'].map(file => ({file}));
const pairs = tools.componentGroups(componentItems, componentFiles);
assert.equal(pairs.length, 1);
assert.equal(pairs[0].name, 'MessageComponent');
assert.equal(pairs[0].namespace, 'BackOffice');
assert.deepEqual(pairs[0].items.map(item => item.file), ['ruby','erb']);
assert.equal(tools.componentGroups([componentItems[0]], componentFiles).length, 0);
assert.deepEqual(componentItems.map(item => item.file), ['erb','other','ruby','view']);
console.log('PASS component pairs respect directory and layer boundaries without changing source order');
{
  // A thread resolved on GitHub is resolved in the review, saying by whom; a comment from GitHub never waits on the reader.
  const threads = {'gh-1': {github_resolved: {by: 'teammate', at: '2026-10-20T10:00:00Z'}}, 'gh-2': {messages: []}, c1: {closed: {side: 'dealt'}}};
  assert.deepEqual(tools.githubResolved(threads), {'gh-1': {by: 'teammate', at: '2026-10-20T10:00:00Z'}}, 'only a thread resolved on GitHub counts');
  assert.deepEqual(tools.githubResolved(undefined), {});
  assert.equal(tools.resolvedOnGitHub(threads['gh-1'].github_resolved), 'Resolved on GitHub by @teammate');
  assert.equal(tools.resolvedOnGitHub({by: null}), 'Resolved on GitHub', 'a resolver GitHub no longer names is not made up');
  assert.equal(tools.resolvedOnGitHub(null), '');
  assert.equal(tools.waitsOnReader({id: 'c1', resolved: false}), true, "the review's open comment waits on the reader");
  assert.equal(tools.waitsOnReader({id: 'c1', resolved: true}), false);
  assert.equal(tools.waitsOnReader({id: 'gh-2', resolved: false, author: {login: 'teammate'}}), false, "a teammate's open GitHub comment does not hold back All clear");
  console.log('PASS a thread resolved on GitHub is resolved here and says by whom; a GitHub comment never holds back All clear');
}
{
  // Every row of Your review names where it is and when it was said, whoever wrote it.
  const place = tools.ledgerPlace('c1', 'app/models/order.rb', 'After L4');
  assert.match(place, /data-ledger-jump="c1"/);
  assert.match(place, /order\.rb/);
  assert.match(place, / · After L4/);
  assert.doesNotMatch(tools.ledgerPlace('c2', '', 'General comment'), /path-fit/);
  const by = tools.ledgerBy('Claude', '2026-10-20T14:32:00Z');
  assert.match(by, /Claude/);
  assert.match(by, /data-when="2026-10-20T14:32:00Z"/);
  assert.ok(tools.whenText('2026-10-20T14:32:00Z').includes('20'), 'the day is named');
  assert.match(tools.whenText('2026-10-20T14:32:00Z'), /\d:\d\d/, 'the time is named');
  assert.equal(tools.whenText(''), '');
  console.log('PASS a row of Your review names where it is and the day and time it was said');
}
{
  // A review opens where the reader stopped; only an address naming a step or view goes elsewhere.
  const views = ['overview', 'files', 'g0l0', 'g0l1'];
  assert.equal(tools.landing('', undefined, views), 'overview', 'a first opening starts on the Overview');
  assert.equal(tools.landing('overview', 'g0l1', views), 'g0l1', 'the printed Overview link resumes the reading');
  assert.equal(tools.landing('', 'g0l1', views), 'g0l1');
  assert.equal(tools.landing('overview', 'overview', views), 'overview', 'a reader who went back to the Overview stays there');
  assert.equal(tools.landing('g0l0', 'g0l1', views), 'g0l0', 'a link to a step wins');
  assert.equal(tools.landing('overview', 'g9l9', views), 'overview', 'a step this review no longer has');
  assert.equal(tools.landing('g0l1', 'g0l1', views, 'overview'), 'overview', 'the page can reload onto the Overview');
  console.log('PASS a review opens where the reader stopped, unless the address names another place');
}
{
  // Where a review is working: the issue its branch names, its pull request, and checkout or pushed.
  const pushed = tools.where({mode:'pr',base:'a',head:'b'}, {comparison:{base:'a',head:'b',pr_number:123,head_label:'sam/cor-1653-consent-check',base_label:'main'}});
  assert.deepEqual(pushed, {issue:'COR-1653', pr:123, place:null, head:'sam/cor-1653-consent-check', base:'main'}, 'what was pushed needs no word: PR #123 says it');
  assert.equal(tools.where({mode:'series',working_tree:true,base:'a',head:'b',branch:'feat/COR-9/x'}, {history:{origin_mode:'pr'}}).place, 'Your checkout');
  assert.equal(tools.where({mode:'pr',base:'a',head:'b'}, {history:{local:true}}).place, 'Your checkout');
  assert.deepEqual(tools.where({mode:'uncommitted'}, {}), {issue:null, pr:null, place:'Uncommitted changes', head:null, base:null});
  assert.equal(tools.where({mode:'pr',branch:'main'}, {}).issue, null, 'a branch that names no issue');
  console.log('PASS a review says where it is working: the issue, the pull request, and the checkout or what was pushed');
}
{
  // A pull request's review opens with its description, or the agent's TL;DR, by the reader's choice.
  const snapshot = {mode:'pr', base:'a', head:'b'};
  const url = 'https://github.com/acme/shop/pull/42';
  const comparison = {base:'a', head:'b', pr_number:42, pr_url:url, head_label:'feat/cor-1852/read-move-in-notified-at', base_label:'main'};
  const body = '## What?\nClaims on `notified_at`. Part of [COR-1852](https://linear.app/acme/issue/COR-1852/claim-on-notified-at).';
  const review = {comparison, pull_request:{url, body}};
  assert.equal(tools.pullRequestDescription(snapshot, review), body);
  assert.equal(tools.pullRequestDescription({mode:'uncommitted'}, {pull_request:{url, body}}), null, 'no pull request, no description: the Overview is as before, with no switch');
  assert.equal(tools.pullRequestDescription(snapshot, {comparison, pull_request:{url:'https://github.com/acme/shop/pull/7', body}}), null, "another pull request's description is never shown");
  assert.equal(tools.pullRequestDescription(snapshot, {comparison, pull_request:{url, body:'<!-- template -->\n'}}), null, 'a description of only comments says nothing');
  assert.equal(tools.overviewShows(null, body), 'pr', 'the description by default');
  assert.equal(tools.overviewShows('tldr', body), 'tldr', "the reader's choice is kept");
  assert.equal(tools.overviewShows('pr', null), 'tldr', 'without a description, the TL;DR');
  console.log('PASS the Overview shows the description by default, the remembered TL;DR when chosen, and only with a pull request');

  // Above the title: the issue in Linear, and the pull request with its branches as one link to GitHub.
  const line = tools.whereLine(snapshot, review, body);
  assert.match(line, /<a class="where-issue" href="https:\/\/linear\.app\/acme\/issue\/COR-1852\/claim-on-notified-at"[^>]*><b>COR-1852<\/b><\/a>/);
  assert.match(line, new RegExp(`<a class="where-pr" href="${url}"[^>]*>PR #42.*feat/cor-1852/read-move-in-notified-at.*main</span></span></a>`));
  assert.doesNotMatch(line, /The pull request/);
  assert.doesNotMatch(tools.whereLine(snapshot, review, 'No tracker link here.'), /linear\.app/, 'no issue address is guessed');
  const tracked = 'https://linear.app/acme/issue/COR-1852/claim-on-notified-at';
  assert.match(tools.whereLine(snapshot, {...review, issue:{key:'COR-1852', url:tracked}}, 'No tracker link here.'), new RegExp(`<a class="where-issue" href="${tracked}"[^>]*><b>COR-1852</b></a>`), "the issue links to its page as the agent's tracker gave it");
  assert.doesNotMatch(tools.whereLine(snapshot, {...review, issue:{key:'COR-9', url:'https://linear.app/acme/issue/COR-9'}}, ''), /where-issue/, "another issue's page is not this one's");
  assert.match(tools.whereLine(snapshot, review, 'See https://linear.app/acme/issue/COR-18520.'), /<b>COR-1852<\/b>(?!<\/a>)/, 'a link to another issue is not this one');
  assert.doesNotMatch(tools.whereLine({mode:'uncommitted'}, {}), /<a /, 'with no pull request the line has no links');
  const {pr_number: _number, ...unnumbered} = comparison;
  assert.match(tools.whereLine(snapshot, {comparison: unnumbered}), new RegExp(`<a class="where-pr" href="${url}"[^>]*>PR #42`), "labels without the pull request's number still link it: its address ends in it");
  console.log('PASS the line above the title links the issue to Linear when known and the pull request to GitHub');

  // The line's tooltip says what kind of review this is, and the part of the plan when the agent found one.
  assert.match(tools.whereLine({mode:'uncommitted', branch:'feat/acme-42/keep'}, {}), /title="Work in progress\. Reviewed for what is here, not for what ACME-42 still needs\.\n\nUncommitted changes/);
  assert.match(tools.stageText(snapshot, review), /^Pull request\. /);
  assert.equal(tools.stageText(snapshot, {...review, stage:{after_review:true, part:'Part 2 of 3: the fee window'}}),
    'Fixing after review. Checked that the fixes for the earlier comments landed and broke nothing near them.\nPart 2 of 3: the fee window');
  assert.equal(tools.stageText({mode:'commit'}, {}), null, 'one commit has no stage');
  console.log('PASS the line above the title explains in its tooltip where the work is');
  const local = tools.whereLine({mode:'uncommitted', base:'c1', head:'c1'}, {comparison:{base:'c1', head:'c1', base_label:'HEAD (feat/ENG-7/charges)', head_label:'Uncommitted (staged slice 1)'}, history:{branch:'feat/ENG-7/charges', revision:1}});
  assert.match(local, /<b>ENG-7<\/b><i aria-hidden="true">·<\/i>Uncommitted changes<i aria-hidden="true">·<\/i><span class="where-branches"><span class="where-branch">feat\/ENG-7\/charges<\/span><\/span><\/p>/);
  assert.doesNotMatch(local, /slice|HEAD \(/, "uncommitted changes name the checkout's branch once, never supplied labels");
  console.log('PASS uncommitted changes name the issue, the checkout and its branch once');
  const checkout = tools.whereLine({mode:'series', working_tree:true, base:'b1', head:'c1', branch:'feat/ENG-7/charges'}, {comparison:{base:'b1', head:'c1', base_label:'main (b1, with ENG-5 merged)', head_label:'Slice 1 committed (c1) + slice 2 staged'}, stage:{part:'Slice 2 of 3: the breakdown panel'}, history:{revision:6}});
  assert.match(checkout, /<b>ENG-7<\/b><i aria-hidden="true">·<\/i>Your checkout<i aria-hidden="true">·<\/i>Revision 6<i aria-hidden="true">·<\/i>Slice 2 of 3<\/p>/);
  assert.match(checkout, /title="[^"]*Slice 2 of 3: the breakdown panel[^"]*compared with main \(b1, with ENG-5 merged\)"/, 'the whole part and the comparison stay in the tooltip');
  console.log('PASS the checkout says its issue, revision and part of the plan, not the labels of its two ends');
}
assert.equal(tools.category('app/views/rentals/show.html.erb'), 'Design / UI');
assert.equal(tools.category('app/assets/stylesheets/rentals.scss'), 'Design / UI');
assert.equal(tools.category('app/javascript/controllers/rental_controller.js'), 'Frontend');
assert.equal(tools.category('app/javascript/controllers/rental_controller.js', {'app/javascript/controllers/rental_controller.js':'Design / UI'}), 'Frontend');
assert.equal(tools.category('app/helpers/rentals_helper.rb'), 'Frontend');
assert.equal(tools.category('app/controllers/rentals_controller.rb'), 'Backend');
assert.equal(tools.category('app/controllers/rentals_controller.rb', {'app/controllers/rentals_controller.rb':'Frontend'}), 'Frontend');
assert.equal(tools.category('test/controllers/rentals_controller_test.rb'), 'Tests');
assert.equal(tools.category('app/policies/rental_policy.rb'), 'Security');
assert.equal(tools.category('docs/setup.md'), 'Documentation');
assert.equal(tools.category('AGENTS.md'), 'AI');
assert.equal(tools.category('db/schema.rb'), 'Backend');
assert.equal(tools.category('db/structure.sql'), 'Backend');
assert.equal(tools.category('db/migrate/20260907120000_add_permissions.rb'), 'Backend');
assert.equal(tools.category('config/routes.rb'), 'Backend');
assert.equal(tools.category('.github/workflows/test.yml'), 'Platform');
assert.equal(tools.category('config/environments/development.rb'), 'Platform');
assert.equal(tools.category('vite.config.js'), 'Platform');
assert.equal(tools.category('data/catalog.yml'), 'Other');
console.log('PASS responsibility grouping keeps behavior out of Design / UI');
const snapshot = {head:'abc123',base:'old123',created:'2026-09-07',mode:'uncommitted',fingerprint:'snapshot1',files:[{path:'app/example.rb',hunks:[{id:'h1',rows:{unified:[{kind:'context',old:9,new:10,text:'before()'},{kind:'del',old:10,text:'unsafe()'},{kind:'add',new:11,text:'safe()'},{kind:'add',new:12,text:'~~~~'},{kind:'context',old:11,new:13,text:'after()'}]}}]}]};
const comment = {hunk:'h1',side:'new',start:11,end:12,label:'suggestion',decoration:'non-blocking',subject:'Check the fallback',discussion:'Use the existing behavior.'};
const copied = tools.commentText(snapshot, comment);
assert.match(copied, /File: app\/example.rb/);
assert.match(copied, /After lines 11–12/);
assert.match(copied, /working tree captured at 2026-09-07/);
assert.match(copied, /11 \| safe\(\)/);
assert.match(copied, /~~~~~\n11/);
assert.ok(!copied.includes('unsafe()'));
assert.ok(!copied.includes('after()'));
assert.match(copied, /suggestion \(non-blocking\): Check the fallback/);
assert.match(tools.commentText(snapshot, {...comment,side:'old',start:10,end:10}), /10 \| unsafe\(\)/);
assert.equal(tools.anchor(snapshot,{...comment,end:15}), null);
assert.throws(()=>tools.commentText(snapshot,{...comment,hunk:'missing'}));
console.log('PASS copy includes exact source side, lines, snippet and comment');
const combined = tools.reviewText(snapshot,[comment],[{title:'Extra checks',paths:['app/example.rb'],text:'A step note'}]);
assert.match(combined,/Snapshot: snapshot1/);
assert.match(combined,/Step: Extra checks/);
assert.match(combined,/A step note/);
const resolved = tools.reviewText(snapshot,[{...comment,resolved:true}]);
assert.match(resolved,/Conversation: resolved locally \(not verification that the code was fixed\)/);
assert.match(resolved,/11 \| safe\(\)/);
assert.match(resolved,/Check the fallback/);
console.log('PASS combined review retains comments and personal step notes');
const issue = {id:'c1', label:'issue', hunk:'h1'};
const finding = {id:'F1', hunk:'h1', severity:'P2'};
const review = {comments:[issue],findings:[finding]};
assert.deepEqual(tools.overviewFeedback(review), {comments:[{...issue,severity:'P2'}],findings:[]});
assert.equal(issue.severity, undefined);
assert.equal(tools.overviewFeedback({comments:[{...issue,label:'note'}],findings:[finding]}).findings.length,1);
assert.equal(tools.overviewFeedback({comments:[issue],findings:[finding,{...finding,id:'F2'}]}).findings.length,2);
assert.equal(tools.overviewFeedback({comments:[issue,{...issue,id:'c2'}],findings:[finding]}).findings.length,1);
assert.equal(tools.overviewFeedback({comments:[issue,{...issue,id:'c2'}],findings:[{...finding,comment_id:'c1'}]}).findings.length,0);
assert.equal(tools.overviewFeedback({comments:[issue],findings:[{...finding,comment_id:'missing'}]}).findings.length,1);
assert.deepEqual(tools.overviewFeedback({comments:[{...issue,label:'question'}],findings:[{...finding,comment_id:'c1'}]}), {comments:[{...issue,label:'question',severity:'P2'}],findings:[]});
assert.deepEqual(tools.overviewFeedback({}),{comments:[],findings:[]});
console.log('PASS overview deduplicates only matching issues and retains unmatched findings');
const endpoints = {mode:'pr',base:'abcdef123',head:'123456789'};
const comparison = {base:endpoints.base,head:endpoints.head,base_label:'main',head_label:'feat/inbox',pr_number:123};
assert.match(tools.comparisonText(endpoints,{comparison}), /PR #123 · feat\/inbox compared with main/);
assert.match(tools.comparisonText({...endpoints,head:'newhead123'},{comparison}), /newhead1 compared with abcdef12/);
assert.match(tools.comparisonText({...endpoints,mode:'uncommitted'},{comparison}), /^Uncommitted changes .*HEAD$/);
assert.match(tools.comparisonText({...endpoints,mode:'commit'}), /^Commit review · 12345678 compared with abcdef12/);
assert.match(tools.comparisonText({...endpoints,mode:'series',working_tree:true},{comparison,history:{origin_mode:'uncommitted'}}), /^Cumulative review · committed and uncommitted changes compared with main$/);
assert.match(tools.comparisonText({...endpoints,mode:'series',working_tree:false},{comparison,history:{origin_mode:'pr'}}), /^PR #123/);
assert.match(tools.comparisonText({...endpoints,mode:'series',working_tree:false}), /^Cumulative review/);
const qa = {flows:[{assets:[{comment_id:'c1'},{comment_id:'c1'}]},{assets:[]},{assets:[{comment_id:'c1'}]}]};
assert.deepEqual(tools.evidenceFlows(qa,{id:'c1'}),[0,2]);
assert.deepEqual(tools.evidenceFlows(qa,{id:'c1',personal:true}),[]);
assert.deepEqual(tools.evidenceFlows(undefined,{id:'c1'}),[]);
assert.equal(tools.scopeLabel({...endpoints,mode:'pr'},{comparison:{...comparison,pr_title:'STO-42 Inbox state'}}), '#123 · STO-42 Inbox state', 'a PR names itself by its title, which carries the issue key');
assert.equal(tools.scopeLabel({...endpoints,mode:'pr',head:'newhead123'},{comparison:{...comparison,pr_title:'STO-42 Inbox state'}}), 'pr · newhead1', 'a title bound to other endpoints is not shown');
console.log('PASS scope labels distinguish review modes and evidence links target unique flows');
{
  const prFile = {id:'f9', path:'app/helpers/site_helper.rb', hunks:[{id:'h9', rows:{unified:[{kind:'del', old:40, text:'a'}, {kind:'add', new:40, text:'b'}, {kind:'add', new:41, text:'c'}]}}]};
  const pr = {...endpoints, mode:'pr', files:[prFile]};
  const labels = {comparison:{...comparison, pr_url:'https://github.com/acme/orion/pull/123'}};
  const diff = `https://github.com/acme/orion/pull/123/files#diff-${require('node:crypto').createHash('sha256').update(prFile.path).digest('hex')}`;
  assert.equal(tools.githubLink(pr, labels, {hunk:'h9', side:'new', start:40, end:41}), `${diff}R40-R41`, 'a range opens on its after lines in Files changed');
  assert.equal(tools.githubLink(pr, labels, {hunk:'h9', side:'old', start:40, end:40}), `${diff}L40`, 'a removed line opens on its before line');
  assert.equal(tools.githubLink(pr, labels, {general:true}), 'https://github.com/acme/orion/pull/123', 'a general comment opens the conversation');
  assert.equal(tools.githubLink({...pr, head:'moved'}, labels, {hunk:'h9', side:'new', start:40, end:40}), null, 'a PR URL bound to other endpoints is not used');
  assert.equal(tools.githubLink(pr, {comparison:{...labels.comparison, pr_url:'https://evil.test/acme/orion/pull/123'}}, {general:true}), null, 'only github.com pull request URLs');
  assert.equal(tools.githubLink({...pr, mode:'uncommitted'}, labels, {general:true}), null, 'only PR reviews have a PR to post to');
  assert.equal(tools.githubFileLink(pr, labels, prFile.path), diff, 'a file opens in Files changed');
  assert.equal(tools.githubFileLink({...pr, mode:'uncommitted'}, labels, prFile.path), null, 'without a pull request, no file link');
  const placed = {hunk:'h9', side:'new', start:40, end:41, label:'issue', decoration:'blocking', subject:'Broken', discussion:'Detail'};
  assert.match(tools.postingText(pr, placed), /File: app\/helpers\/site_helper\.rb/, 'pasted anywhere, the comment says where it belongs');
  assert.equal(tools.postingText(pr, placed, undefined, {placed:true}), 'issue (blocking): Broken\n\nDetail', 'pasted on its own lines, it does not repeat them');
  for (const text of ['', 'abc', 'app/é/😀.rb', 'x'.repeat(55), 'y'.repeat(64)]) assert.equal(tools.sha256(text), require('node:crypto').createHash('sha256').update(text).digest('hex'));
}
console.log('PASS Comment on GitHub links the PR lines GitHub names by the SHA-256 of the file path');

const evidenceComment = {...comment,id:'c1',discussion:''};
const evidenceQA = {flows:[{comment_id:'c1',result:'failed',steps:['Open the list.','Reopen the conversation.'],expected:'Row returns.',observed:'Row is missing.',assets:[]}]};
const post = tools.postingText(snapshot,evidenceComment,evidenceQA);
assert.match(post,/File: app\/example.rb \(after lines 11–12\)/);
assert.match(post,/1\. Open the list\.\n2\. Reopen the conversation\./);
assert.match(post,/Should: Row returns\.\nInstead: Row is missing\./);
assert.ok(!post.includes('safe()') && !post.includes('Source:') && !post.includes('resolved locally'));
for (const flow of [{expected:''}, {expected:'The change behaves as intended.'}, {result:'passed'}]) {
  const said = tools.postingText(snapshot,evidenceComment,{flows:[{...evidenceQA.flows[0],...flow}]});
  assert.ok(!said.includes('Should:') && /(Failed|Seen in the app): Row is missing\./.test(said), 'a check that passed, or failed without a real expectation, says only what was seen');
}
assert.match(tools.commentText(snapshot,evidenceComment,evidenceQA),/11 \| safe\(\)/);
assert.match(tools.commentText(snapshot,evidenceComment,evidenceQA),/2\. Reopen the conversation\./);
const general = {id:'mine-general',general:true,personal:true,label:'question',decoration:'non-blocking',subject:'Check the empty list',discussion:'Can we clarify the empty state?',resolved:true};
assert.match(tools.commentText(snapshot,general),/General comment · abc123/);
assert.match(tools.commentText(snapshot,general),/resolved locally/);
assert.ok(!tools.postingText(snapshot,general).includes('File:'));
assert.ok(!tools.postingText(snapshot,general).includes('resolved locally'));
const allUser = tools.reviewText(snapshot,[general,{...comment,personal:true}],[{title:'Step',paths:['app/example.rb'],text:'Keep this note'}]);
assert.match(allUser,/Check the empty list/);assert.match(allUser,/11 \| safe\(\)/);assert.match(allUser,/Keep this note/);
assert.deepEqual(tools.evidenceFlows(evidenceQA,evidenceComment),[0]);
assert.equal(tools.flowOwner({comment_id:'c1',assets:[{comment_id:'c2'}]}),'c1');
assert.equal(tools.flowOwner({assets:[{comment_id:'c1'},{comment_id:'c2'}]}),'c1');
console.log('PASS posting and LLM copies retain reproduction; general and anchored user comments combine safely');

const testLayer = {items:[{file:'capture'}, {file:'capture-test'}, {file:'send'}, {file:'send-test'}, {file:'display'}],
  related_tests:[{title:'Reply acceptance',summary:'Accepted replies create one event.',entities:['capture','send'],files:['capture-test','send-test']}]};
const walkthrough = tools.walkthroughSections(testLayer);
assert.deepEqual(walkthrough.map(section => section.item?.file || section.tests.title), ['capture','send','Reply acceptance','display']);
assert.deepEqual(walkthrough[2].items.map(item=>item.file), ['capture-test','send-test']);
assert.deepEqual(walkthrough.flatMap(section=>section.items || [section.item]).map(item=>item.file).sort(), testLayer.items.map(item=>item.file).sort());
assert.deepEqual(tools.walkthroughSections({items:testLayer.items}), testLayer.items.map(item=>({item})));
console.log('PASS related tests follow their last entity and retain every file exactly once');

const progressSnapshot = {files:[{id:'a',path:'app/shared.rb'},{id:'b',path:'test/shared_test.rb'},{id:'c',path:'docs/notes.md'}]};
const progressLayers = [{id:'g0l0',items:[{file:'a'},{file:'b'}]},{id:'g1l0',items:[{file:'a'},{file:'c'}]}];
assert.deepEqual(tools.viewedFiles(progressSnapshot,progressLayers,{viewed:['g0l0']}), ['test/shared_test.rb']);
assert.deepEqual(tools.viewedFiles(progressSnapshot,progressLayers,{viewed:['g0l0','g1l0']}), progressSnapshot.files.map(f=>f.path));
assert.deepEqual(tools.viewedFiles(progressSnapshot,progressLayers,{viewed:['g0l0'],viewedFiles:[]}), []);
const restored = JSON.parse(JSON.stringify({viewedFiles:['app/shared.rb','app/shared.rb','no-longer-present.rb'],fileOpen:{'app/shared.rb':false},notes:{g0l0:'Resume here'}}));
const viewed = tools.viewedFiles(progressSnapshot,progressLayers,restored);
assert.deepEqual(viewed,['app/shared.rb']);
assert.deepEqual(tools.fileProgress(['app/shared.rb','app/shared.rb','test/shared_test.rb'],viewed),{total:2,viewed:1});
assert.deepEqual(tools.fileProgress([],viewed),{total:0,viewed:0});
assert.equal(restored.notes.g0l0,'Resume here');
console.log('PASS file progress survives storage, deduplicates shared files and migrates only fully reviewed legacy files');

const focusLayers = [
  {id:'first', items:[{file:'b'},{file:'test'},{file:'a'}], related_tests:[{entities:['a'],files:['test']}]},
  {id:'second',items:[{file:'a'},{file:'c'}]}
];
const focusFiles = new Map([['b',{path:'app/b.rb'}],['test',{path:'test/b_test.rb'}],['a',{path:'app/a.rb'}],['c',{path:'app/c.rb'}]]);
assert.deepEqual(tools.focusFiles(focusLayers,focusFiles).map(entry => [entry.layer.id,entry.file]), [['first','b'],['first','a'],['first','test'],['second','c']]);
const sharedGroup = {title:'One review group'};
const groupedLayers = [
  {id:'code-step',group:sharedGroup,items:[{file:'test'},{file:'b'}]},
  {id:'more-code',group:sharedGroup,items:[{file:'c'},{file:'a'}]}
];
const firstStep = tools.layerFiles(groupedLayers[0],focusFiles);
assert.deepEqual(firstStep.code, ['b']);
assert.deepEqual(firstStep.tests, ['test']);
assert.deepEqual(tools.focusFiles(groupedLayers,focusFiles).map(entry=>entry.file), ['b','test','c','a']);
const componentOrder = {items:[{file:'template'},{file:'controller'},{file:'test'}], related_tests:[{entities:['controller'],files:['test']}]} ;
const componentOrderFiles = new Map([['template',{path:'app/components/example_component.html.erb'}],['controller',{path:'app/components/example_component.rb'}],['test',{path:'test/components/example_component_test.rb'}]]);
assert.deepEqual(tools.sidebarFiles(componentOrder,componentOrderFiles), ['controller','template','test']);
assert.deepEqual(tools.focusFiles([{id:'component',...componentOrder}],componentOrderFiles).map(entry=>entry.file), ['controller','template','test']);
console.log('PASS file-by-file order matches each step-end Tests divider and paired components');
const middleHunk = {id:'fh1',old_start:3,old_count:1,new_start:3,new_count:2,rows:{unified:[{kind:'del',old:3,text:'old'},{kind:'add',new:3,text:'new'},{kind:'add',new:4,text:'extra'}]}};
const full = tools.fullFileHunks({id:'f',source:{old:'one\ntwo\nold\nfour',new:'one\ntwo\nnew\nextra\nfour'},hunks:[middleHunk]});
assert.equal(full[1],middleHunk);
assert.deepEqual(full.flatMap(h => h.rows.unified).filter(r=>r.old).map(r=>[r.old,r.text]), [[1,'one'],[2,'two'],[3,'old'],[4,'four']]);
assert.deepEqual(full.flatMap(h => h.rows.unified).filter(r=>r.new).map(r=>r.new),[1,2,3,4,5]);
const fullSnapshot = {files:[{id:'f',path:'app/example.rb',source:{old:'one\ntwo\nold\nfour',new:'one\ntwo\nnew\nextra\nfour'},hunks:[middleHunk]}]};
const fullRange = {hunk:'full:f',side:'new',start:2,end:5};
assert.deepEqual(tools.anchor(fullSnapshot,fullRange).lines.map(line=>line.text),['two','new','extra','four']);
assert.match(tools.sourceText(fullSnapshot,fullRange),/2 \| two\n3 \| new\n4 \| extra\n5 \| four/);
assert.equal(tools.anchor(fullSnapshot,{...fullRange,end:6}),null);
assert.equal(tools.anchor({files:[{...fullSnapshot.files[0],source:null}]},fullRange),null);
console.log('PASS full-file comment anchors cross changed and unchanged lines without extending past captured source');
assert.equal(tools.fullFileHunks({hunks:[]}),null);
assert.throws(()=>tools.fullFileHunks({id:'x',source:{old:'wrong',new:'other'},hunks:[]}));
for (const [oldText,newText,oldCount,newCount] of [['','new',0,1],['old','',1,0]]) {
 const h = {id:'add-delete',old_start:oldCount,old_count:oldCount,new_start:newCount,new_count:newCount};
 assert.deepEqual(tools.fullFileHunks({id:'edge',source:{old:oldText,new:newText},hunks:[h]}),[h]);
}
console.log('PASS focus preserves walkthrough order and complete source line coverage');

// Risk ranking: the level is written from the score, tags read as words, most risky first.
assert.deepEqual([80, 79, 60, 35, 34, 0].map(score => tools.riskLevel(score).label), ['CRITICAL', 'HIGH', 'HIGH', 'MEDIUM', 'LOW', 'LOW']);
assert.deepEqual(['security', 'data-volume', 'shared-code', 'other'].map(tools.riskTag), ['Security', 'Data volume', 'Shared code', 'other']);
assert.deepEqual(tools.riskFiles({files:[{file:'a', score:40}, {file:'b', score:90}, {file:'c', score:40}]}).map(entry => entry.file), ['b', 'a', 'c'], 'most risky first; equal scores keep the order given');
assert.deepEqual(tools.riskFiles(null), []);
console.log('PASS the risk ranking writes each level and tag in words, most risky first');
{
  // Your review is not on the Overview, which lists the comments itself; reading, it is as before.
  const wide = {wide: true, zen: false, overOpen: false, filled: true};
  assert.equal(tools.ledgerOpen({...wide, view: 'overview', chosen: true}), false, 'never on the Overview, even when chosen open');
  assert.equal(tools.ledgerOpen({...wide, view: 'g0l1', chosen: true}), true, 'reading, it opens as the reader left it');
  assert.equal(tools.ledgerOpen({...wide, view: 'g0l1', chosen: undefined}), true, 'until chosen, open on a wide screen once something is in it');
  assert.equal(tools.ledgerOpen({...wide, view: 'files', chosen: false}), false);
  assert.equal(tools.ledgerOpen({...wide, view: 'g0l1', wide: false, overOpen: true}), true, 'over the page, open for this visit');
  assert.equal(tools.ledgerOpen({...wide, view: 'overview', wide: false, overOpen: true}), false, 'over the page, not on the Overview either');
  console.log('PASS Your review is never on the Overview and opens as before while reading');
}
{
  // A popover from a button (the ··· menu, Try the change): under it, right edges aligned, inside the window.
  const view = {width: 1180, height: 900};
  assert.deepEqual(tools.popoverPlace({top: 25, bottom: 57, right: 1162}, {width: 320, height: 420}, view), {top: 63, left: 842});
  assert.deepEqual(tools.popoverPlace({top: 800, bottom: 832, right: 1162}, {width: 320, height: 420}, view), {top: 374, left: 842}, 'over a button low on the screen');
  assert.equal(tools.popoverPlace({top: 25, bottom: 57, right: 100}, {width: 320, height: 420}, view).left, 12, 'never past the left edge');
  console.log('PASS a popover opens under its button, right edges aligned, and stays in the window');
}
