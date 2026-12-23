/* DOM doubles exercise real navigation handlers without a browser dependency. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
require('../assets/review-tools.js');
const calls = [];
let viewerElements;
const nodes = new Map();
function node(name) {
  return {style:{setProperty(){}}, value:'', textContent:'', innerHTML:'', dataset:{}, scrollTop:0,
    classList:{remove(){},add(){},toggle(){}},
    addEventListener(){}, setAttribute(){}, matches(){return false;},
    querySelectorAll(){return [];}, querySelector(){return null;},
    scrollIntoView(options){calls.push([name,'scroll',options.block]);},
    focus(options){calls.push([name,'focus',options.preventScroll]);}};
}
const get = id => {
  if (!nodes.has(id)) nodes.set(id,node(id));
  return nodes.get(id);
};
const files = ['app/components/back_office/long_message_component.rb', 'app/components/back_office/long_message_component.html.erb', 'app/models/message.rb'].map((path,i)=>({id:`f${i}`,path,hunks:[],patch:'example'}));
const layer = {title:'Assign messages',items:files.map(file=>({file:file.id,summaries:{}}))};
const data = {snapshot:{repo:'/fixture',base:'12345678',head:'abcdef12',mode:'pr',fingerprint:'fixture',files},review:{title:'Example',summary:'Example',groups:[{title:'Assign messages',layers:[layer]},{title:'Other behavior',layers:[{title:'Other behavior',items:[layer.items[2]]}]}],comments:[],findings:[],sections:[]}};
get('data').textContent = JSON.stringify(data);
const header = node('component header');
const component = node('component section');
component.querySelector = () => header;
// Model the browser distinction: a pinned header moves only slightly, whereas
// the normal-flow section returns the scroll container to its actual start.
header.scrollIntoView = options => { calls.push(['component header','scroll',options.block]); get('content').scrollTop -= 8; };
const content = get('content');
let paddingTop = 30;
content.clientTop = 1;
content.getBoundingClientRect = () => ({top:141});
component.getBoundingClientRect = () => ({top:142 + 338 - content.scrollTop});
content.scrollTo = options => { calls.push(['content','scroll',options.top]); content.scrollTop = options.top; };
const summary = node('file summary');
const parentPanel = {tagName:'DETAILS',open:false,parentElement:null};
const pairedCard = {parentElement:null,closest(){return component;},querySelector(){return summary;}};
const plainCard = {parentElement:parentPanel,closest(){return null;},querySelector(){return summary;}};
let stored;
const listeners = {};
const sandbox = {
  cancelAnimationFrame(){}, requestAnimationFrame(){return 1;},
  ReviewTools:globalThis.ReviewTools,
  Prism:{languages:{}},
  document:{getElementById:get,querySelector:selector=>selector === '.review-area' ? node('review area') : selector.includes('f2') ? plainCard : pairedCard,querySelectorAll:()=>[],createElement:()=>node('inline evidence'),body:node('body'),documentElement:node('html'),
    addEventListener(type,fn){(listeners[type] ||= []).push(fn);}},
  window:{ReviewIcons:{},addEventListener(){}},
  localStorage:{getItem:key=>key === 'dynamic-review:reading-mode' ? 'walkthrough' : null,setItem:(key,value)=>{stored=JSON.parse(value);}},
  matchMedia:()=>({matches:false,addEventListener(){}}),
  location:{hash:'#overview'},history:{replaceState(){}},
  GLightbox:()=>({on(){},close(){},open(){},setElements(elements){viewerElements=elements;},lightboxOpen:false}),
  setTimeout,clearTimeout,console,
  getComputedStyle:()=>({paddingTop:String(paddingTop)})
};
vm.createContext(sandbox);
const source = fs.readFileSync(require.resolve('../assets/report.js'),'utf8');
// Expose the real closures, suppressing only the initial overview render.
vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.navigationTest = {renderNavigation, navigateFile, select, layers, files, searchLines};\n})();'), sandbox);
const ui = sandbox.navigationTest;
ui.renderNavigation();
assert(!get('navigation').innerHTML.includes('data-component-link='), 'Overview should not expand every step');
ui.navigateFile(ui.layers[0], 'f1');
assert.deepEqual(calls, [['content','scroll',300],['component header','focus',true]], 'Scroll the section below the padded sticky boundary, then focus without another scroll');
assert.equal(stored.componentFiles['g0l0:back_office/long_message_component'],'f1');
assert.equal(stored.navFile,'f1');
let html = get('navigation').innerHTML;
assert.equal((html.match(/data-component-link=/g)||[]).length,1);
assert.equal((html.match(/Assign messages/g)||[]).length,1, 'Single-step title must not be duplicated');
assert(!/<li class="nav-component[^]*?<ul>/.test(html), 'Component files must not add another nested list');
assert(html.includes('data-file-link="f1"'), 'Template shortcut must remain directly reachable');
calls.length = 0;
const button = {dataset:{componentLink:'back_office/long_message_component',fileLayer:'g0l0'}};
const event = {target:{closest:selector=>selector==='[data-component-link]' ? button : null}};
get('content').scrollTop = 1500;
listeners.click[0](event);
assert.equal(get('content').scrollTop,300,'Clicking the same component from mid-file must return to its beginning');
assert.equal(stored.componentFiles['g0l0:back_office/long_message_component'],'f1','Component title must restore the last selected template');
assert.deepEqual(calls,[['content','scroll',300],['component header','focus',true]]);
calls.length=0;
get('content').scrollTop = 2500;
listeners.click[0](event);
assert.equal(get('content').scrollTop,300,'Repeated component navigation from the end must return to the same section start');
assert.deepEqual(calls,[['content','scroll',300],['component header','focus',true]]);
for (const padding of [24, 25, 0]) {
  paddingTop = padding;
  content.scrollTop = 2500;
  listeners.click[0](event);
  assert.equal(component.getBoundingClientRect().top - content.getBoundingClientRect().top - content.clientTop, padding + 8, 'Section start must clear the current responsive padding');
}
calls.length=0;
ui.navigateFile(ui.layers[0],'f2');
assert(parentPanel.open,'Test/file links must reveal containing disclosures');
assert.deepEqual(calls,[['file summary','scroll','start'],['file summary','focus',true]]);
ui.select('g1l0');
assert(!get('navigation').innerHTML.includes('data-component-link='),'Switching steps should collapse the previous file list');
get('search').value='LongMessageComponent';
ui.renderNavigation();
assert(get('navigation').innerHTML.includes('data-file-link="f0"')&&get('navigation').innerHTML.includes('data-file-link="f1"'),'Component-name search must find its files');
const searched=get('navigation').innerHTML;
const listed=[...searched.matchAll(/aria-label="Open ([^",]+), (?:not )?reviewed"/g)].map(match=>match[1]);
assert(listed.length&&listed.every(path=>/long_message_component/i.test(path)),`Search must list only the matching files, got ${listed.join(', ')}`);
get('search').value='no-such-file';
ui.renderNavigation();
assert(!get('navigation').innerHTML.includes('data-file-link=')&&get('navigation').innerHTML.includes('No file or line of code matches.'),'A search with no file says so');
// Search reads the code too: a file stays for a line that has the text, with its lines under it.
ui.searchLines.clear();
ui.files.get('f2').hunks=[{id:'h-search',old_start:1,old_count:1,new_start:1,new_count:2,rows:{unified:[{kind:'removed',text:'  def old_owner = nil',old:1},{kind:'added',text:'  def assignee = owner_of(message)',new:1},{kind:'added',text:'  <b>bold</b>',new:2}]}}];
get('search').value='OWNER_of';
ui.renderNavigation();
const grep=get('navigation').innerHTML;
assert(grep.includes('data-match-file="f2"')&&grep.includes('data-match-side="new"')&&grep.includes('data-match-line="1"'),'A line of code that matches must be listed under its file');
assert(grep.includes('def assignee = <mark>owner_of</mark>(message)'),'The text that matched is marked in the line, as it is written');
assert(!grep.includes('long_message_component'),'A file without the text or the name must go');
// Names come first: a file named for what was typed is above one that only has it in its code.
ui.files.get('f2').hunks[0].rows.unified.push({kind:'added',text:'  render LongMessage.new # long_message',new:3});
ui.searchLines.clear();
get('search').value='long_message';
ui.renderNavigation();
const ranked=get('navigation').innerHTML;
assert(ranked.indexOf('Files · 2')>=0&&ranked.indexOf('Files · 2')<ranked.indexOf('data-file-link="f0"')&&ranked.indexOf('data-file-link="f1"')<ranked.indexOf('In the code · 1')&&ranked.indexOf('In the code · 1')<ranked.indexOf('data-file-link="f2"'),'Files matched by name are listed before files matched by their code');
assert(!ranked.includes('data-view="g0l0"'),'Search results replace the steps while something is typed');
get('search').value='old_owner';
ui.renderNavigation();
assert(get('navigation').innerHTML.includes('data-match-side="old"')&&get('navigation').innerHTML.includes('removed line 1'),'A removed line is found, and said to be removed');
get('search').value='<b>';
ui.renderNavigation();
assert(get('navigation').innerHTML.includes('<mark>&lt;b&gt;</mark>bold&lt;/b&gt;'),'Code in a result is escaped');
get('search').value='e';
ui.renderNavigation();
assert(!get('navigation').innerHTML.includes('data-match-file='),'One letter searches names only');
ui.files.get('f2').hunks=[];
ui.searchLines.clear();
get('search').value='';
ui.renderNavigation();
console.log('PASS navigation reveals component controls, restores selection and keeps the sidebar shallow');
// File-by-file remains the default reading mode when the reader enters a layer.
sandbox.location.hash = '';
sandbox.localStorage.getItem = () => null;
vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.focusTest = {render, renderHunk, hunkFiles, select, chooseReadingMode, fileReadingActive, selectedReadingMode:()=>focusMode, changedSectionPosition, updateChangeNavigation, jumpChangedSection, review, qaPreview};\n})();'), sandbox);
sandbox.focusTest.select('g0l0');
assert.equal(get('focus').textContent, 'File by file');
assert(get('content').innerHTML.includes('focus-reader'));
assert(get('content').innerHTML.includes('Group 1 of 2'));
assert(get('content').innerHTML.includes('data-file-viewed="f0"'));
assert(!get('content').innerHTML.includes('Viewed & next'));
assert(!/file-about|Why this file/.test(get('content').innerHTML), 'The file header has no Why this file: the step says what the file is for');
const headings = [100, 400, 700].map((top,i) => ({id:`anchor-${i}`,classList:{contains:name=>name==='code-row',add(){},remove(){}},querySelector:()=>({}),getBoundingClientRect:()=>({top})}));
content.querySelectorAll = selector => selector === '.change-anchor' ? headings : [];
const previous = node('previous section'), next = node('next section');
sandbox.document.querySelector = selector => selector === '.focus-file-header' ? {getBoundingClientRect:()=>({bottom:192})} : selector.includes('"-1"') ? previous : next;
sandbox.focusTest.updateChangeNavigation();
assert(previous.disabled);
assert(!next.disabled);
assert.equal(get('change-position').textContent, 'Section 1 of 3');
headings.forEach((heading,i)=>heading.getBoundingClientRect=()=>({top:-500+i*300}));
sandbox.focusTest.updateChangeNavigation();
assert(!previous.disabled);
assert(next.disabled, 'Last section must not wrap to the beginning');
assert.equal(get('change-position').textContent, 'Section 3 of 3');
console.log('PASS focus defaults, original group orientation, independent Viewed and section boundaries');

assert(!get('content').innerHTML.includes('focus-file-picker'));
assert(get('content').innerHTML.includes('data-copy-file'));
// Reproduce an initially unpinned header and a long file with two changes.
content.scrollTop = 0;
content.clientHeight = 600;
content.scrollHeight = 3000;
const anchors = [250, 1100].map((top,i) => ({id:`anchor-${i}`,classList:{contains:name=>name==='code-row',add(){},remove(){}},querySelector:()=>({}),getBoundingClientRect:()=>({top:top-content.scrollTop})}));
content.querySelectorAll = selector => selector === '.change-anchor' ? anchors : [];
sandbox.document.querySelector = selector => selector === '.focus-file-header' ? {getBoundingClientRect:()=>({bottom:content.scrollTop ? 192 : 222})} : selector.includes('"-1"') ? previous : next;
sandbox.focusTest.jumpChangedSection(1);
assert.equal(content.scrollTop, 908, 'One click must reach the second change and correct the moving sticky header');
assert(next.disabled, 'Second of two sections must be the final destination');
sandbox.focusTest.jumpChangedSection(-1);
assert.equal(content.scrollTop, 58, 'Previous returns directly to the first changed line');
// Opening a long file lands on its first change when that change starts below the fold.
const openedAnchor = {id:'opened',classList:{contains:name=>name==='code-row',add(){},remove(){}},querySelector:()=>({}),getBoundingClientRect:()=>({top:openedTop-content.scrollTop})};
let openedTop = 1500;
const contentBox = content.getBoundingClientRect, contentAnchors = content.querySelectorAll;
content.getBoundingClientRect = () => ({top:141,bottom:741});
content.querySelector = selector => selector === '.change-anchor' ? openedAnchor : null;
content.querySelectorAll = selector => selector === '.change-anchor' ? [openedAnchor] : [];
content.scrollTop = 900;
sandbox.focusTest.select('g0l0');
assert.equal(content.scrollTop, 1308, 'A first change below the fold must be scrolled to under the sticky header');
openedTop = 200;
sandbox.focusTest.select('g0l0');
assert.equal(content.scrollTop, 0, 'A first change that is already visible must leave the file at its top');
content.getBoundingClientRect = contentBox;
content.querySelector = () => null;
content.querySelectorAll = contentAnchors;
content.scrollTop = 50;
const sampleHunk = {id:'test-hunk',old_start:1,new_start:1,old_count:2,new_count:2,rows:{unified:[{kind:'context',text:'context',old:1,new:1},{kind:'del',text:'before',old:2},{kind:'add',text:'after',new:2}]}};
sandbox.focusTest.hunkFiles.set(sampleHunk.id, {path:'file.txt'});
const sampleHtml = sandbox.focusTest.renderHunk(sampleHunk,'Explanation','file.txt','unified');
assert(!sampleHtml.includes('range-heading'), 'Notes must not insert rows into the source');
assert(sampleHtml.includes('class="code-row change-anchor" id="test-hunk"><td class="gutter del'));
assert(sampleHtml.includes('popover="auto"'));
assert(sampleHtml.includes('Read review note for this change'));
// A note reads as the page's Markdown, escaped, and says nothing of line ranges.
const noteHtml = sandbox.focusTest.renderHunk(sampleHunk,'Adds `price_inclusion_configurations`, **one row per site**. <script>x</script>','file.txt','unified');
const note = noteHtml.match(/<aside[^>]*review-note-popover[^]*?<\/aside>/)[0];
assert(note.includes('<code>price_inclusion_configurations</code>'), 'Inline code is code');
assert(note.includes('<strong>one row per site</strong>'), 'Bold is bold');
assert(note.includes('&lt;script&gt;x&lt;/script&gt;') && !note.includes('<script>'), 'HTML in a note stays text');
assert(!/Before|After/.test(note), 'No range line under the note');
console.log('PASS one-click hunk navigation with sticky header, sidebar-only file selection and on-demand notes');

// Reaching the scroll limit must retain the clicked block, not infer another one.
content.scrollTop = 0;
content.scrollTo = options => { content.scrollTop = Math.max(0, Math.min(600, options.top)); };
sandbox.focusTest.jumpChangedSection(1);
assert.equal(get('change-position').textContent, 'Section 2 of 2');
assert(!previous.disabled, 'Previous stays usable when the final block cannot reach the sticky header');
sandbox.focusTest.jumpChangedSection(-1);
assert.equal(get('change-position').textContent, 'Section 1 of 2');
sampleHunk.rows.unified.push({kind:'context',text:'gap',old:3,new:3},{kind:'add',text:'later',new:4});
const multipleBlocks = sandbox.focusTest.renderHunk(sampleHunk,'Explanation','file.txt','unified');
assert.equal((multipleBlocks.match(/code-row change-anchor/g)||[]).length,2, 'Separate changes within one hunk need separate destinations');

// Overview and All changes are destinations, not changes to the reading preference.
content.querySelectorAll = () => [];
sandbox.document.querySelector = selector => selector === '.review-area' ? node('review area') : null;
sandbox.focusTest.select('files');
assert.equal(sandbox.focusTest.selectedReadingMode(), true);
assert.equal(sandbox.focusTest.fileReadingActive(), false);
sandbox.focusTest.select('g0l0');
assert.equal(sandbox.focusTest.fileReadingActive(), true);
sandbox.focusTest.chooseReadingMode(false);
sandbox.focusTest.select('files');
sandbox.focusTest.select('g0l0');
assert.equal(sandbox.focusTest.selectedReadingMode(), false);
assert.equal(sandbox.focusTest.fileReadingActive(), false);
console.log('PASS destination navigation preserves the selected reading mode');

// A visual check should be visible in the overview and open its media in one click.
const frame = {data_uri:'data:image/png;base64,cG5n',caption:'Inbox All'};
const flow = {title:'Back skips Inbox All',journey:['Home','Inbox All','Back'],steps:['Open Inbox All','Press Back'],expected:'Inbox All',observed:'Home',result:'failed',motion_preview:{data_uri:'data:image/gif;base64,R0lGODlh',caption:'Sampled interaction; orange ring marks a click'},assets:[frame,{...frame,caption:'Back returned Home'}]};
sandbox.focusTest.review.qa = {flows:[flow,{...flow,title:'Sidebar highlight',result:'passed',presentation:undefined}]};
const preview = sandbox.focusTest.qaPreview(flow,0);
assert.equal((preview.match(/data-open-evidence=/g)||[]).length,1);
assert(!preview.includes('<details'), 'Visual evidence should not need another disclosure');
const evidenceButton = {dataset:{openEvidence:'0'},getAttribute(){return null;}};
listeners.click[1]({target:{closest:selector=>selector==='[data-open-evidence]' ? evidenceButton : null}});
assert.match(viewerElements[0].content.innerHTML, /data:image\/gif;base64,R0lGODlh/);
assert.match(viewerElements[0].content.innerHTML, /Inspect 2 original frames/);
assert.doesNotMatch(viewerElements[0].content.innerHTML, /data-qa-sequence=/);
assert.match(viewerElements[0].content.innerHTML, /Steps checked/);
console.log('PASS overview previews open animated evidence and steps in one click');

// Video uses the existing preview, carries a PNG poster, and never enters an img src.
flow.motion_preview = {data_uri:'data:video/webm;base64,GkXfow==',caption:'Continuous interaction'};
const videoPreview = sandbox.focusTest.qaPreview(flow,0);
assert.match(videoPreview, /Watch video/);
assert.doesNotMatch(videoPreview, /data-motion-source=/);
assert.doesNotMatch(videoPreview, /<img[^>]+src="data:video/);
listeners.click[1]({target:{closest:selector=>selector==='[data-open-evidence]' ? evidenceButton : null}});
const videoEvidence = viewerElements[0].content.innerHTML;
assert.match(videoEvidence, /<video controls/);
assert.match(videoEvidence, /poster="data:image\/png;base64,cG5n"/);
assert.match(videoEvidence, /src="data:video\/webm;base64,GkXfow=="/);
assert.match(videoEvidence, /Steps checked/);
assert.match(videoEvidence, /Inspect 2 original frames/);
assert.doesNotMatch(videoEvidence, /data-qa-sequence=/);
console.log('PASS video evidence retains one-click previews, native controls, PNG posters and readable stills');

// A first opening starts on Overview; a later one resumes where the reader stopped, also from
// the Overview link the commands print. Explicit links to a report section still work.
const startup = () => {
  vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.startupState = {view:state.view, navFile:state.navFile, focusIndex};\n})();'), sandbox);
  return sandbox.startupState;
};
sandbox.location.hash = '';
sandbox.localStorage.getItem = () => null;
assert.equal(startup().view, 'overview');
sandbox.localStorage.getItem = key => key === 'dynamic-review:reading-mode' ? 'walkthrough' : JSON.stringify({view:'g0l0',notes:{g0l0:'Saved note'}});
assert.equal(startup().view, 'g0l0');
sandbox.location.hash = '#overview';
assert.equal(startup().view, 'g0l0');
sandbox.location.hash = '#files';
assert.equal(startup().view, 'files');
sandbox.location.hash = '#g0l0';
assert.equal(startup().view, 'g0l0');
sandbox.location.hash = '#unknown';
assert.equal(startup().view, 'g0l0'); // not a place in this review: resume
sandbox.location.hash = '#g0l0';
sandbox.localStorage.getItem = key => key === 'dynamic-review:reading-mode' ? null : JSON.stringify({view:'g1l0',navFile:'f2'});
const linked = startup();
assert.equal(linked.view, 'g0l0');
assert.equal(linked.navFile, null);
assert.equal(linked.focusIndex, 0);
// The file within the step comes back with it.
sandbox.location.hash = '#overview';
sandbox.localStorage.getItem = key => key === 'dynamic-review:reading-mode' ? null : JSON.stringify({view:'g0l0',navFile:'f2'});
const resumed = startup();
assert.equal(resumed.view, 'g0l0');
assert.equal(resumed.navFile, 'f2');
assert.equal(resumed.focusIndex, 2);
console.log('PASS a report opens on Overview the first time, resumes the step and file the reader stopped on, and honors explicit deep links');

// In the reading area J and K only scroll: at the end of Overview they stay on it. L opens the
// first file from Overview or All changes, and H there does nothing.
{
  get('data').textContent = JSON.stringify(data);
  sandbox.location.hash = '';
  sandbox.localStorage.getItem = () => null;
  vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.readingKeys = {scrollReading, stepFile, state, focusOrder};\n})();'), sandbox);
  const keys = sandbox.readingKeys;
  keys.state.view = 'overview'; // Overview's page itself is not drawn here
  Object.assign(get('content'), {scrollTop:200, clientHeight:400, scrollHeight:600});
  keys.scrollReading(1, false);
  assert.equal(keys.state.view, 'overview', 'J at the end of Overview stays on Overview');
  assert.equal(get('content').scrollTop, 200, 'J at the end does not move the page');
  keys.stepFile(-1, true);
  assert.equal(keys.state.view, 'overview', 'H on Overview does nothing');
  keys.stepFile(1, true);
  assert.deepEqual([keys.state.view, keys.state.navFile], [keys.focusOrder[0].layer.id, keys.focusOrder[0].file], 'L on Overview opens the first file');
  keys.state.view = 'files';
  keys.stepFile(-1, true);
  assert.equal(keys.state.view, 'files', 'H on All changes does nothing');
  keys.stepFile(1, true);
  assert.deepEqual([keys.state.view, keys.state.navFile], [keys.focusOrder[0].layer.id, keys.focusOrder[0].file], 'L on All changes opens the first file');
  console.log('PASS in the reading area J and K only scroll, and L opens the first file from Overview or All changes');
}

// An opened comment on the Overview names its file at the end of its meta line, and that name opens
// the file here, at the comment, as the row's arrow does; a general comment has no file to name.
{
  const hunk = {id:'h-price', old_start:1, old_count:0, new_start:4, new_count:2, rows:{unified:[{kind:'add', new:4, text:'  def included? = true'}, {kind:'add', new:5, text:'end'}]}};
  const files3 = data.snapshot.files.map(file => file.id === 'f2' ? {...file, hunks:[hunk]} : file);
  const comments3 = [
    {id:'on-file', hunk:'h-price', side:'new', start:4, end:4, label:'suggestion', decoration:'non-blocking', agent:'claude', subject:'Included with no level to include', discussion:'It says included while nothing is.'},
    {id:'on-review', general:true, label:'note', decoration:'non-blocking', agent:'claude', subject:'Say what waits for the next issue', discussion:'The copy comes later.'}
  ];
  const groups3 = [data.review.groups[0], {title:'Other behavior', layers:[{title:'Other behavior', items:[{file:'f2', summaries:{'h-price':'What is included'}}]}]}];
  const [shared, sharedClicks] = [get('data').textContent, listeners.click];
  get('data').textContent = JSON.stringify({...data, snapshot:{...data.snapshot, files:files3}, review:{...data.review, groups:groups3, comments:comments3}});
  listeners.click = [];
  const context = vm.createContext({...sandbox, ReviewIcons:{'arrow-up-right':'<svg class="lucide"></svg>'}});
  for (const name of ['ui', 'variants', ...fs.readdirSync(require.resolve('../assets/components/ui.js').replace(/ui\.js$/, '')).filter(file => file.endsWith('.js') && !['ui.js', 'variants.js'].includes(file)).map(file => file.slice(0, -3))]) {
    vm.runInContext(fs.readFileSync(require.resolve(`../assets/components/${name}.js`), 'utf8'), context);
  }
  vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.commentTest = {commentCard, comments, state};\n})();'), context);
  const {commentCard, comments, state} = context.commentTest;
  const meta = html => html.match(/<p class="thread-meta"[^]*?<\/p>/)[0];
  const onFile = meta(commentCard(comments.find(comment => comment.id === 'on-file')));
  const link = onFile.match(/<button type="button" class="thread-file"[^>]*>([^]*?)<\/button>/);
  assert(link, `An opened comment on a file ends its meta line with the file: ${onFile}`);
  assert.equal(link[1].replace(/<[^>]+>/g, ''), 'message.rb', 'It names the file by its name alone, not its path');
  assert.match(link[0], /title="app\/models\/message\.rb · After L4"/, 'The full path is in its tooltip');
  assert.match(link[0], /data-comment="on-file"/, 'It opens the comment\'s lines as the row\'s arrow does');
  assert.doesNotMatch(link[0], /href=/, 'It opens the file here, never on GitHub');
  assert.doesNotMatch(meta(commentCard(comments.find(comment => comment.id === 'on-review'))), /thread-file/, 'A general comment names no file');
  const button = {dataset:{comment:'on-file'}, closest:selector => selector === 'summary' ? null : button};
  for (const listener of listeners.click) listener({target:{closest:selector => selector === '[data-comment]' ? button : null}, preventDefault(){}});
  assert.equal(state.navFile, 'f2', 'Its name opens the file it is on, in the review');
  assert.notEqual(state.view, 'overview', 'and leaves the Overview for it');
  [get('data').textContent, listeners.click] = [shared, sharedClicks];
  console.log('PASS an opened comment names its file, with the path in its tooltip, and opens it in the review; a general one names none');
}

// The Overview lists every screenshot and recording in its Evidence section, after Your comments,
// one line each that opens it in the viewer: no list of other flows checked, nothing behind a fold.
{
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const clip = (title, result, more = {}) => ({title, result, observed:'Seen.', steps:['Open it.'], assets:[{data_uri:png, caption:title}], ...more});
  const flows = [clip('Yearly offer: start follows move-in', 'passed'), clip('Monthly offer: start date without its year', 'failed', {comment_id:'on-dates'}),
    ...['Phone width: order summary lines', 'Forever offer: monthly figure only', 'Single page: start date appears', 'Monthly offer: label gains its date'].map(title => clip(title, 'passed'))];
  const comments4 = [{id:'on-dates', general:true, label:'issue', decoration:'blocking', agent:'claude', subject:'The full price date drops its year', discussion:'It says 28 Jan.'}];
  const [shared, sharedClicks] = [get('data').textContent, listeners.click];
  get('data').textContent = JSON.stringify({...data, review:{...data.review, comments:comments4, qa:{status:'partial', summary:'Recorded on an earlier revision.', flows},
    screenshots:[{id:'shot-a', title:'Checkout summary', paths:[data.snapshot.files[0].path], data_uri:png}]}});
  listeners.click = [];
  const icons = {image:'<svg class="lucide lucide-image"></svg>', video:'<svg class="lucide lucide-video"></svg>'};
  const context = vm.createContext({...sandbox, ReviewIcons:icons, window:{...sandbox.window, ReviewIcons:icons}});
  for (const name of ['ui', 'variants', ...fs.readdirSync(require.resolve('../assets/components/ui.js').replace(/ui\.js$/, '')).filter(file => file.endsWith('.js') && !['ui.js', 'variants.js'].includes(file)).map(file => file.slice(0, -3))]) {
    vm.runInContext(fs.readFileSync(require.resolve(`../assets/components/${name}.js`), 'utf8'), context);
  }
  vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.overviewTest = {renderOverview};\n})();'), context);
  const page = context.overviewTest.renderOverview();
  const section = page.match(/<section class="review-section overview-evidence"[^]*?<\/section>/)?.[0];
  assert(section, 'The Overview has an Evidence section');
  assert(page.indexOf('id="my-review"') < page.indexOf('overview-evidence'), 'Evidence comes after Your comments');
  assert.match(section, /<h2>Evidence <span class="badge neutral">7<\/span><\/h2>/, 'Its count is every screenshot and recording');
  assert.match(section, /data-open-shots=""[^>]*>View all/, 'View all opens the viewer');
  assert.deepEqual([...section.matchAll(/data-seen-at="(\d+)"/g)].map(match => match[1]), ['0', '1', '2', '3', '4', '5', '6'], 'Each item is a line that opens it');
  assert.match(section, /lucide-image[^]*?Checkout summary<\/strong><span class="overview-evidence-result">✓/, 'A screenshot has the image icon');
  assert.match(section, /lucide-video[^]*?title="Monthly offer: start date without its year">Monthly offer: start date without its year<\/strong><span class="overview-evidence-result failed">failed · on its comment</, 'A failed recording says it is on its comment');
  assert.doesNotMatch(page, /Other flows checked|more check|overview-notice|Recorded on an earlier revision/, 'No other list and no note on the Overview');
  [get('data').textContent, listeners.click] = [shared, sharedClicks];
  console.log('PASS the Overview lists every screenshot and recording under Evidence, after Your comments, each opening the viewer');
}

// A file with changes in two steps is read whole, once, in file by file: the list has it once, in the
// first of them, and leaves out a step with nothing else. The walkthrough lists it in both.
{
  const item = file => ({file, summaries:{}});
  const groups = [{title:'Send a message', layers:[
    {title:'Write it', items:[item('f0'), item('f2')]},
    {title:'Check it', items:[item('f2')]},
    {title:'Show it', items:[item('f0'), item('f1')]}]}];
  get('data').textContent = JSON.stringify({...data, review:{...data.review, groups}});
  const listIn = mode => {
    sandbox.location.hash = '';
    sandbox.localStorage.getItem = key => key === 'dynamic-review:reading-mode' ? mode : null;
    vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.sharedTest = {select, renderNavigation, navFolds};\n})();'), sandbox);
    sandbox.sharedTest.select('g0l0');
    ['g0l1', 'g0l2'].forEach(step => { sandbox.sharedTest.navFolds[step] = true; });
    sandbox.sharedTest.renderNavigation();
    const list = get('navigation').innerHTML;
    return {list, files:[...list.matchAll(/data-file-link="(\w+)" data-file-layer="(\w+)"/g)].map(match => `${match[2]} ${match[1]}`)};
  };
  const once = listIn(null);
  assert.deepEqual(once.files, ['g0l0 f0', 'g0l0 f2', 'g0l2 f1'], 'File by file lists a file once, and keeps a template whose Ruby is in an earlier step');
  assert(!once.list.includes('Check it') && once.list.includes('Show it'), 'A step with nothing else to read is not listed');
  assert(once.list.includes('0 of 1 files reviewed'), 'A step counts only the files it lists');
  const walked = listIn('walkthrough');
  assert(walked.list.includes('Check it') && walked.files.includes('g0l0 f2') && walked.files.includes('g0l1 f2'), 'The walkthrough lists a file in every step that has part of it');
  console.log('PASS file by file lists a file of several steps once, and the walkthrough in each');
}

// Since revision reads like file by file: one file at a time, whole, with no range headings to
// work out, and the sidebar lists its files under it.
{
  const sinceFile = (id, path, before, after, at) => ({id, path, state:'changed',
    source:{old:before.map(line => `${line}\n`).join(''), new:after.map(line => `${line}\n`).join('')},
    hunks:[{id:`${id}h1`, old_start:at, old_count:1, new_start:at, new_count:1, rows:{
      unified:[{kind:'del', text:before[at - 1], old:at}, {kind:'add', text:after[at - 1], new:at}],
      split:[{old:{kind:'del', text:before[at - 1], old:at}, new:{kind:'add', text:after[at - 1], new:at}}]}}]});
  const since = {revision:1, files:[
    sinceFile('d1', 'app/models/message.rb', ['untouched_top', 'old_value', 'untouched_bottom'], ['untouched_top', 'new_value', 'untouched_bottom'], 2),
    sinceFile('d2', 'app/models/owner.rb', ['owner_old'], ['owner_new'], 1)]};
  get('data').textContent = JSON.stringify({...data, review:{...data.review, history:{series:'s', revision:2, since}}});
  get('revision-navigation').querySelector = () => node('revision select');
  const clicksBefore = listeners.click.length;
  sandbox.location.hash = '';
  sandbox.localStorage.getItem = () => null;
  vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.sinceTest = {select, step, renderNavigation};\n})();'), sandbox);
  const reader = sandbox.sinceTest;
  reader.select('since');
  let page = get('content').innerHTML;
  assert(page.includes('untouched_top') && page.includes('untouched_bottom') && page.includes('new_value'), 'Since revision shows the file whole, not only its changed lines');
  assert(!page.includes('range-heading') && !page.includes('owner_new'), 'Since revision shows one file, without notes between its lines');
  assert.match(page, /data-file-viewed="f2"/, 'A file in Since revision can be marked reviewed where it is read');
  assert.match(get('navigation').innerHTML, /data-since-file="0" aria-current="location"/);
  // Its files sit in their steps, as the walkthrough has them; one the walkthrough does not hold comes after.
  const list = get('navigation').innerHTML;
  assert.match(list, /data-scope="last" aria-selected="true"/, 'Reading the last update does not show it chosen');
  // A scope tab changes only the list: the file being read stays on the page.
  const reading = get('content').innerHTML;
  const tabClick = listeners.click.slice(clicksBefore).find(listener => String(listener).includes("closest('[data-scope]')"));
  tabClick({target:{closest:selector => selector === '[data-scope]' ? {dataset:{scope:'branch'}} : null}});
  assert.match(get('navigation').innerHTML, /data-scope="branch" aria-selected="true"/, 'The tab does not switch the list');
  assert.equal(get('content').innerHTML, reading, 'A scope tab must not change the page being read');
  tabClick({target:{closest:selector => selector === '[data-scope]' ? {dataset:{scope:'last'}} : null}});
  assert(list.indexOf('Assign messages') < list.indexOf('app/models/message.rb'.split('/').pop().split('.')[0]) && list.indexOf('Outside the walkthrough') < list.indexOf('owner'), 'The last update is not read in its steps');
  reader.step(1);
  page = get('content').innerHTML;
  assert(page.includes('owner_new') && !page.includes('untouched_top'), 'Next file moves to the next file this revision changed');
  assert.match(get('navigation').innerHTML, /data-since-file="1" aria-current="location"/);
  // The file is marked reviewed from here, the same mark its step shows; a file no longer in the change has none.
  assert(!page.includes('data-file-viewed='), 'A file outside the change has nothing to mark');
  const mark = {dataset:{sinceFile:'0', diff:'since'}};
  get('navigation').parentElement = node('sidebar');
  Promise.resolve(listeners.click.slice(clicksBefore).find(listener => String(listener).includes('data-since-file'))({target:{closest:selector => selector === '[data-since-file]' ? mark : selector === '.file-status' ? {} : null}})).then(() => {
    reader.step(-1); // back on its file, its step is open with it
    assert.match(get('navigation').innerHTML, /class="nav-file is-viewed" data-diff="since" data-since-file="0"/, 'The sidebar mark beside a Since revision file marks it reviewed');
    // A step is read when its files in the last update are: its other files in the branch do not keep it, or "up next", open.
    assert(get('navigation').innerHTML.includes('1 of 1 files reviewed') && !get('navigation').innerHTML.includes('1 of 3 files reviewed'), 'A step in the last update counts files outside it');
    console.log('PASS since revision reads one whole file at a time, with its files in the sidebar to mark reviewed');
  });
}

// What is not committed reads a ViewComponent as the branch does: one row with its Ruby and
// Template, and in the reader a switch between the two, each opening its own diff in that scope.
{
  const changed = (id, path) => ({id, path, state:'changed', hunks:[{id:`${id}h1`, old_start:1, old_count:1, new_start:1, new_count:1, rows:{unified:[{kind:'del', text:'old', old:1}, {kind:'add', text:'new', new:1}], split:[]}}]});
  const uncommitted = {files:[changed('u0', files[0].path), changed('u1', files[1].path), changed('u2', files[2].path)]};
  get('data').textContent = JSON.stringify({...data, review:{...data.review, history:{series:'s', revision:2, uncommitted}}});
  sandbox.location.hash = '';
  vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.uncommittedTest = {select};\n})();'), sandbox);
  sandbox.uncommittedTest.select('uncommitted');
  const list = get('navigation').innerHTML;
  const row = list.match(/<li class="nav-component[^]*?<\/li>/)?.[0];
  assert(row, 'A component not committed is one row in the list');
  assert.match(row, /data-diff="uncommitted" data-since-file="0"[^>]*aria-current="location"[^]*?Ruby<\/button>/, 'Its Ruby opens its diff, and is the one being read');
  assert.match(row, /data-diff="uncommitted" data-since-file="1"[^]*?Template<\/button>/, 'Its Template opens its own diff');
  assert(!list.includes('long_message_component.html.erb') || !/class="nav-file[^"]*" data-diff="uncommitted" data-since-file="1"/.test(list), 'The template is not listed again as a file');
  assert.match(get('content').innerHTML, /class="focus-component"[^]*?data-diff="uncommitted" data-since-file="1"[^>]*>Template<\/button>/, 'The reader switches to the template in the same scope');
  console.log('PASS what is not committed reads a component as one, Ruby and Template, as the branch does');
}

// Reading the walkthrough, a file not committed opens in its step, read in that scope: only that
// scope's change, under the note of the branch change it overlaps (both diffs end at the working tree).
{
  const hunk = (id, start, text) => ({id, old_start:start, old_count:1, new_start:start, new_count:1, rows:{unified:[{kind:'del', text:'old', old:start}, {kind:'add', text, new:start}], split:[]}});
  const model = {id:'m0', path:'app/models/message.rb', state:'changed', hunks:[hunk('b1', 2, 'first_branch_change'), hunk('b2', 30, 'second_branch_change')], patch:'example'};
  const steps = [{title:'Assign messages', layers:[{title:'Assign messages', summary:'What the step does.', items:[{file:'m0', summaries:{b1:'Explains the first change.', b2:'Explains the second change.'}}]}]}];
  const uncommitted = {files:[{id:'u0', path:model.path, state:'changed', hunks:[hunk('u0h1', 30, 'working_tree_change')]}]};
  get('data').textContent = JSON.stringify({...data, snapshot:{...data.snapshot, files:[model]}, review:{...data.review, groups:steps, history:{series:'s', revision:2, uncommitted}}});
  sandbox.location.hash = '';
  const reading = sandbox.localStorage.getItem;
  sandbox.localStorage.getItem = key => key === 'dynamic-review:reading-mode' ? 'walkthrough' : null;
  const clicksBefore = listeners.click.length;
  vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.scopedStepTest = {select};\n})();'), sandbox);
  sandbox.scopedStepTest.select('uncommitted');
  const open = listeners.click.slice(clicksBefore).find(listener => String(listener).includes('openInStep'));
  open({target:{closest:selector => selector === '[data-since-file]' ? {dataset:{sinceFile:'0', diff:'uncommitted'}} : null}});
  const page = get('content').innerHTML;
  assert(page.includes('step-overview') && page.includes('What the step does.'), 'A file not committed must open in its step while reading the walkthrough');
  assert(page.includes('working_tree_change') && !page.includes('first_branch_change') && !page.includes('second_branch_change'), 'The step shows the change not committed, not the branch diff');
  assert(page.includes('Explains the second change.') && !page.includes('Explains the first change.'), 'The note of the overlapping branch change sits on it, and no other');
  sandbox.localStorage.getItem = reading;
  console.log('PASS reading the walkthrough, a file not committed opens in its step with that scope\'s change under its note');
}

// Embedded (?embed, an agent app's side panel): no Overview; Files opens on the first file not
// committed, the bar on top says what is read and where, and a unified row keeps one line number.
{
  const hunk = (id, start) => ({id, old_start:start, old_count:1, new_start:start, new_count:1, rows:{unified:[{kind:'del', text:'removed_line', old:start}, {kind:'add', text:'added_line', new:start}], split:[]}});
  const model = {id:'m0', path:'app/models/message.rb', state:'changed', hunks:[hunk('b1', 2)], patch:'example'};
  const steps = [{title:'Assign messages', layers:[{title:'Assign messages', summary:'What the step does.', items:[{file:'m0', summaries:{b1:'Explains the change.'}}]}]}];
  const uncommitted = {files:[{id:'u0', path:model.path, state:'changed', hunks:[hunk('u0h1', 2)]}]};
  get('data').textContent = JSON.stringify({...data, snapshot:{...data.snapshot, files:[model]}, review:{...data.review, groups:steps, history:{series:'s', revision:2, uncommitted}}});
  sandbox.location.hash = '';
  sandbox.location.search = '?embed&mode=system';
  const reading = sandbox.localStorage.getItem;
  sandbox.localStorage.getItem = key => key === 'dynamic-review:reading-mode' ? 'file' : null;
  vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.embedTest = {select, state, openInBrowser};\n})();'), sandbox);
  sandbox.embedTest.state.scope = 'uncommitted';
  sandbox.embedTest.select('overview');
  assert.equal(sandbox.embedTest.state.view, 'uncommitted', 'Embedded, Files opens on the first file not committed instead of the Overview');
  const bar = get('embed-bar').innerHTML;
  assert(/data-embed-mode="files" aria-pressed="true"/.test(bar) && bar.includes('Not committed') && bar.includes('1 of 1') && bar.includes('message.rb'), `The bar says Files, Not committed and the file read: ${bar}`);
  const row = get('content').innerHTML.match(/<tr class="code-row[^"]*"[^>]*>[^]*?<\/tr>/g).find(html => html.includes('removed_line'));
  assert.equal((row.match(/<td class="gutter/g) || []).length, 1, 'A unified row keeps one line number');
  assert(row.includes('data-side="old"'), 'A removed line keeps its old number');
  Object.assign(sandbox.location, {protocol:'http:', origin:'http://127.0.0.1:53310', pathname:'/', hash:'#uncommitted'});
  let opened = null;
  sandbox.window.open = url => { opened = url; };
  sandbox.embedTest.openInBrowser();
  assert.equal(opened, 'http://127.0.0.1:53310/#uncommitted', 'Open in your browser opens the same place without ?embed or ?mode=');
  sandbox.location.search = '';
  sandbox.localStorage.getItem = reading;
  console.log('PASS embedded, the panel opens on the first file not committed under one bar, with one line number per row, and opens in the browser at the same place');
}

// The guide's pictures: under a note, the thing its change feeds, before and after, small; under a
// step's opening words, its screen. A side with no screenshot takes the template preview. None of
// them is in Seen in the app.
{
  const hunk = {id:'b1', old_start:2, old_count:1, new_start:2, new_count:1, rows:{unified:[{kind:'del', text:'old', old:2}, {kind:'add', text:'new', new:2}], split:[]}};
  const model = {id:'m0', path:'app/presenters/price_presenter.rb', state:'changed', hunks:[hunk], patch:'example'};
  const steps = [{title:'Show the price', layers:[{title:'The card shows the charges', summary:'What the step does.', items:[{file:'m0', summaries:{b1:'Explains the change.'}}]}]}];
  const image = 'data:image/png;base64,iVBORw0KGgo=';
  const screenshots = [
    {id:'page-after', title:'The unit list', caption:'The rent plus every charge', paths:[model.path], step:'The card shows the charges', side:'after', data_uri:image},
    {id:'card-after', title:'The card', caption:'The charges line under the price', paths:[model.path], hunk:'b1', side:'after', data_uri:image}];
  const previews = [{id:'card-before', files:[model.path], status:'rendered', html:'<p>Rent only</p>', title:'The card, rent only', hunk:'b1', side:'before'}];
  get('data').textContent = JSON.stringify({...data, snapshot:{...data.snapshot, files:[model]}, review:{...data.review, groups:steps, screenshots, previews}});
  sandbox.location.hash = '';
  const reading = sandbox.localStorage.getItem;
  sandbox.localStorage.getItem = key => key === 'dynamic-review:reading-mode' ? 'walkthrough' : null;
  vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.picturesTest = {select, seenItems};\n})();'), sandbox);
  sandbox.picturesTest.select('g0l0');
  const page = get('content').innerHTML;
  const step = page.match(/<section class="pictures"[^]*?<\/section>/)?.[0] || '';
  assert(/<strong>After<\/strong><span>The rent plus every charge<\/span>[^]*data-open-shots="step:The card shows the charges"/.test(step) && !step.includes('Before'), `The step shows its screen: ${step}`);
  const note = page.match(/<div class="range-note">[^]*?<section class="pictures is-compact"[^]*?<\/section>/)?.[0] || '';
  assert(note.includes('Explains the change.'), `The note's pictures sit under its words: ${page.slice(page.indexOf('range-note'), page.indexOf('range-note') + 600)}`);
  assert(/<strong>Before<\/strong><span>The card, rent only<\/span>[^]*data-preview-id="card-before"[^]*data-open-picture="card-before"/.test(note), 'The before side is the template preview, which opens large');
  assert(/<strong>After<\/strong><span>The charges line under the price<\/span>[^]*data-open-shots="hunk:b1" data-shot="card-after"/.test(note), 'The after side is the screenshot, opening in the viewer');
  assert(page.indexOf('class="pictures"') < page.indexOf('Explains the change.'), 'The step\'s picture comes before the notes on the code');
  assert.equal(sandbox.picturesTest.seenItems('').length, 0, 'The guide\'s pictures are not in Seen in the app');
  assert.equal(JSON.stringify(sandbox.picturesTest.seenItems('hunk:b1').map(item => item.shot.id)), '["card-after"]', 'The viewer opens a note\'s screenshots');
  sandbox.localStorage.getItem = reading;
  console.log('PASS the guide shows a note\'s and a step\'s pictures, before and after, a screenshot or a template preview, kept out of Seen in the app');
}

// Pictures are on request: a note on a file that draws or feeds a screen offers Show me the UI;
// a note on a file that draws nothing does not.
{
  const hunk = id => ({id, old_start:2, old_count:1, new_start:2, new_count:1, rows:{unified:[{kind:'del', text:'old', old:2}, {kind:'add', text:'new', new:2}], split:[]}});
  const presenter = {id:'m0', path:'app/presenters/price_presenter.rb', state:'changed', hunks:[hunk('p1')], patch:'example'};
  const job = {id:'m1', path:'app/jobs/price_job.rb', state:'changed', hunks:[hunk('j1')], patch:'example'};
  const steps = [{title:'Show the price', layers:[{title:'The card shows the charges', summary:'What the step does.', items:[{file:'m0', summaries:{p1:'The presenter note.'}}, {file:'m1', summaries:{j1:'The job note.'}}]}]}];
  get('data').textContent = JSON.stringify({...data, snapshot:{...data.snapshot, files:[presenter, job]}, review:{...data.review, groups:steps}});
  sandbox.location.hash = '';
  const reading = sandbox.localStorage.getItem;
  sandbox.localStorage.getItem = key => key === 'dynamic-review:reading-mode' ? 'walkthrough' : null;
  vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.showUITest = {select};\n})();'), sandbox);
  sandbox.showUITest.select('g0l0');
  const page = get('content').innerHTML;
  assert(/The presenter note\.<\/p><button type="button" class="note-show-ui" data-show-ui="p1"/.test(page), 'A presenter\'s note offers Show me the UI');
  assert(!page.includes('data-show-ui="j1"'), 'A note on a file that draws nothing offers no picture');
  sandbox.localStorage.getItem = reading;
  console.log('PASS pictures are on request: Show me the UI under a note on a file that draws or feeds a screen');
}

// Go to definition: Prism makes the ? of a Ruby predicate its own token, and the name still links to
// the method with the ?, showing only the name's own text. The real Ruby grammar, as the page has it.
{
  const prism = {window:{Prism:{manual:true}}};
  prism.self = prism.window;
  vm.createContext(prism);
  for (const lang of ['core', 'clike', 'ruby']) vm.runInContext(fs.readFileSync(require.resolve(`../assets/vendor/prism-${lang}.min.js`), 'utf8'), prism);
  // A file whose whole text the review saved: missing? is defined on line 4, used on 2, and once on a line the change removed.
  const source2 = {old:'class Send\n  def run\n    missing? && done\n  end\nend\n', new:'class Send\n  def run = (return if missing?)\n  # missing_count, @missing? and missing are other words\n  def missing?\n    true\n  end\nend\n'};
  const hunks2 = [{id:'h2', rows:{unified:[{kind:'del', old:2, text:''}, {kind:'del', old:3, text:''}, {kind:'add', new:2, text:''}]}}];
  const files2 = data.snapshot.files.map(file => file.id === 'f2' ? {...file, source:source2, hunks:hunks2} : file);
  get('data').textContent = JSON.stringify({...data, snapshot:{...data.snapshot, files:files2}, symbols:{'missing?':[['f2','new',4,'method']], 'render_missing':[['f2','new',12,'method']]}});
  const context = vm.createContext({...sandbox, Prism:prism.window.Prism});
  vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.definitionTest = {highlightedLines, usesOf};\n})();'), context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.definitionTest.usesOf('missing?'))), [['f2','new',2,''], ['f2','old',3,'']],
    'The uses of a name are the lines that have it as a whole word, after the change and on lines it removed, never its definition');
  const [line] = context.definitionTest.highlightedLines([{text:'return render_missing if missing?'}], 'ruby');
  assert(line.includes('<span class="symbol-link" data-symbol="missing?">missing</span>'), `A call of a predicate links to it: ${line}`);
  assert(line.includes('<span class="symbol-link" data-symbol="render_missing">render_missing</span>'), 'A plain name on the same line links too');
  assert.equal(line.replace(/<[^>]+>/g, ''), 'return render_missing if missing?', 'The line reads as written');
  console.log('PASS a name links to its definition, a Ruby predicate with its ?, and its definition lists its uses');
}

// The list's foot counts only the files that need you: with JevMyPR's verdict, those it wants a
// person on. A file it leaves to an LLM starts reviewed and is not counted, and reviewing one of
// yours moves the count.
{
  get('data').textContent = JSON.stringify(data);
  const window = {ReviewIcons:{check:'<svg class="lucide"></svg>'}, addEventListener(){}};
  const context = vm.createContext({...sandbox, window, ReviewIcons:window.ReviewIcons});
  vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.footTest = {progressListHTML, markViewed, files};\n})();'), context);
  const foot = context.footTest;
  window.ReviewVerdict.set({status:'ready', files:{[files[0].path]:'human', [files[1].path]:'llm', [files[2].path]:'human'}});
  assert.equal(get('progress').innerHTML, '<strong>0 of 2</strong> files reviewed', 'The foot counts every file, not only those that need you');
  assert.equal(get('progress-left').innerHTML, '2 left');
  const list = foot.progressListHTML();
  assert(list.startsWith('<h2>2 files still need you</h2><p>JevMyPR wants a person on 2 of the 3 files. The 1 it says an LLM can review were marked reviewed for you.</p>'), `The list does not say what is left and why: ${list}`);
  assert(!list.includes('long_message_component.html.erb'), 'A file JevMyPR leaves to an LLM is listed as left');
  foot.markViewed(foot.files.get('f2'), true);
  assert.equal(get('progress').innerHTML, '<strong>1 of 2</strong> files reviewed', 'Reviewing a file that needs you does not move the count');
  assert.match(foot.progressListHTML(), /Reviewed · 1<\/summary><ul><li class="is-viewed">[^]*message\.rb/, 'A reviewed file is not folded under Reviewed');
  console.log('PASS the foot counts the files that need you, and lists those left by step with the reviewed ones folded');
}

// Reading the last update as a walkthrough, the page says so (the tab, the step's top line, the foot),
// and its last step leads on to what the PR still holds instead of ending. The open step lists its
// stops, numbered as the page numbers its notes.
{
  const hunk = (id, start, text) => ({id, old_start:start, old_count:1, new_start:start, new_count:1, rows:{unified:[{kind:'del', text:'old', old:start}, {kind:'add', text, new:start}], split:[]}});
  const model = {id:'m0', path:'app/models/message.rb', state:'changed', hunks:[hunk('b1', 2, 'first_change'), hunk('b2', 30, 'second_change')], patch:'example'};
  const job = {id:'j0', path:'app/jobs/deliver_job.rb', state:'changed', hunks:[hunk('j1', 5, 'job_change')], patch:'example'};
  const steps = [
    {title:'Assign messages', layers:[{title:'Assign messages', summary:'Assigns.', items:[{file:'m0', summaries:{b1:'Explains the first change.', b2:'Explains the second change.'}, titles:{b2:'Second change'}}]}]},
    {title:'Deliver them', layers:[{title:'Deliver them', summary:'Delivers.', items:[{file:'j0', summaries:{j1:'Explains the job.'}}]}]}
  ];
  const since = {revision:1, files:[{id:'s0', path:model.path, state:'changed', hunks:[hunk('s0h1', 30, 'updated_change')]}]};
  get('data').textContent = JSON.stringify({...data, snapshot:{...data.snapshot, files:[model, job]}, review:{...data.review, groups:steps, history:{series:'s', revision:2, origin_mode:'pr', since}}});
  sandbox.location.hash = '';
  const reading = sandbox.localStorage.getItem;
  sandbox.localStorage.getItem = key => key === 'dynamic-review:reading-mode' ? 'walkthrough' : null;
  const clicksBefore = listeners.click.length;
  vm.runInContext(source.replace(/  render\(\);\n\}\)\(\);\s*$/, '  globalThis.lastUpdateTest = {select, markViewed, goAfterLastStep, files, layers};\n})();'), sandbox);
  const ui = sandbox.lastUpdateTest;
  ui.select(ui.layers[0].id);
  assert.match(get('navigation').innerHTML, /data-stop-link="1"[^]*Explains the first change\.[^]*data-stop-link="2"[^]*title="Explains the second change\."><span class="nav-stop-number" aria-hidden="true">2<\/span><span class="nav-stop-text">Second change</, 'The open step lists its stops in the page\'s order, each by its title when it has one, its note on hover');
  assert(get('content').innerHTML.includes('data-stop="2"'), 'The page numbers its notes as the list does');
  ui.markViewed(ui.files.get('m0'), true);
  const nav = listeners.click.slice(clicksBefore).find(listener => String(listener).includes('[data-scope]'));
  nav({target:{closest:selector => selector === '[data-scope]' ? {dataset:{scope:'last'}} : null}});
  const page = get('content').innerHTML;
  assert(page.includes('Last update · Assign messages · Step 1 of 1'), 'The step\'s top line names the last update');
  assert(get('navigation').innerHTML.includes('Last update<small>1</small>'), 'The chosen tab names the last update');
  assert.equal(get('progress').innerHTML, '<strong>All 1</strong> in this update reviewed', 'The foot counts the update\'s files');
  assert.equal(get('progress-rest').textContent, '1 more in the PR needs you', 'The foot says what the PR still holds');
  assert(page.includes("You've read the last update") && page.includes('data-after-steps>Read the 1 in the PR →'), 'The last step of the update leads on to the PR');
  ui.goAfterLastStep();
  assert(get('content').innerHTML.includes('PR · Deliver them · Step 2 of 2'), 'Leading on opens the file left in its step, in the PR');
  sandbox.localStorage.getItem = reading;
  console.log('PASS the last update is named where you read it, and its last step leads on to what the PR still holds');
}
