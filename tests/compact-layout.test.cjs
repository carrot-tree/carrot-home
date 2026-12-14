const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {openRuntime, settle} = require('./helpers/runtime-host.cjs');

const root = path.join(__dirname, '..');
const compactSource = fs.readFileSync(path.join(root, 'src/compact-layout.js'), 'utf8');
const backupSource = fs.readFileSync(path.join(root, 'src/backup-reliability.js'), 'utf8');
const homeSource = fs.readFileSync(path.join(root, 'src/home-base.js'), 'utf8');
const cssSource = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const defaults = JSON.parse(fs.readFileSync(path.join(root, 'resources/defaults.json'), 'utf8'));

function loadCompactCore() {
  const end = compactSource.indexOf('const carrotCompactLayout =');
  assert.ok(end > 0);
  return vm.runInNewContext(`${compactSource.slice(0, end)};carrotCompactLayoutCore()`);
}

function loadBackupApi() {
  const registry = homeSource.match(/var ls=\{([^}]+)\},Jo=Object\.keys\(ls\)/);
  assert.ok(registry);
  const kinds = registry[1].split(',').map(entry => entry.split(':')[0]);
  const {carrotReadingPreset} = vm.runInNewContext(
    homeSource.slice(homeSource.indexOf('const carrotReadingPresets'), homeSource.indexOf('const carrotReadingAccounts')) +
    ';({carrotReadingPreset})'
  );
  class SettingsTab { layoutSection() {} rerender() {} }
  const sandbox = {
    Jo: kinds, je: {...defaults, wereadApiKey: ''}, gs: SettingsTab, carrotReadingPreset,
    Gl() {}, _m() {}, $m() {}, Wm() {}, Km() {}, jm() {}, Jm() {}, iT() {},
    Qd: async () => null, d: () => ({notices: {}, editors: {kinds: {}}, settings: {layout: {}}}),
    Ee() {}, L: {Setting: class {}, Notice: class {}}, ls: {}, console
  };
  vm.createContext(sandbox);
  vm.runInContext(backupSource, sandbox);
  return sandbox;
}

function pointerEvent(win, type, {clientY = 0, clientX = 0, pointerId = 1, pointerType = 'mouse', button = 0} = {}) {
  const ev = new win.Event(type, {bubbles: true, cancelable: true});
  Object.defineProperties(ev, {
    clientX: {value: clientX},
    clientY: {value: clientY},
    pointerId: {value: pointerId},
    pointerType: {value: pointerType},
    button: {value: button}
  });
  return ev;
}

function wideSnapshot(cards) {
  return cards.map(c => ({id: c.id, fx: c.fx, fy: c.fy, fw: c.fw, fh: c.fh, x: c.x, y: c.y, w: c.w, h: c.h}));
}

function domCardIds(view) {
  return [...view.contentEl.querySelectorAll('.hearth-grid > .hearth-card')].map(el => el.dataset.cardId);
}

test('compact layout core handles breakpoint, sorting, reordering, height clamping, reset and drop slots', () => {
  const core = loadCompactCore();
  assert.equal(core.BREAKPOINT, 720);
  assert.equal(core.MIN_HEIGHT, 100);
  assert.equal(core.MAX_HEIGHT, 1600);
  assert.equal(core.isCompactWidth(480), true);
  assert.equal(core.isCompactWidth(720), true);
  assert.equal(core.isCompactWidth(721), false);
  assert.equal(core.isCompactWidth(0), false);
  assert.equal(core.isCompactWidth(-10), false);
  assert.equal(core.isCompactWidth(NaN), false);

  const a = {id: 'a', fx: 0, fy: 0, fw: 0.5, fh: 200, x: 0, y: 0, w: 6, h: 2};
  const b = {id: 'b', fx: 0.5, fy: 0, fw: 0.5, fh: 220, x: 6, y: 0, w: 6, h: 2};
  const p = {id: 'p', pinned: true, fx: 0, fy: 240, fw: 1, fh: 180, x: 0, y: 2, w: 12, h: 2};
  const beforeWide = wideSnapshot([a, b, p]);

  // Legacy cards with no compactOrder retain original order.
  assert.deepEqual(core.sortCards([a, b, p]).map(c => c.id), ['a', 'b', 'p']);

  // Move pinned card up to index 0; writes contiguous compactOrder on all visible cards.
  const moved = core.moveCard([a, b, p], p, 0);
  assert.equal(moved.changed, true);
  assert.deepEqual(moved.ordered.map(c => c.id), ['p', 'a', 'b']);
  assert.equal(p.compactOrder, 0);
  assert.equal(a.compactOrder, 1);
  assert.equal(b.compactOrder, 2);
  assert.deepEqual(wideSnapshot([a, b, p]), beforeWide);

  // Newly added unordered card sorts after ordered cards.
  const n = {id: 'new', fx: 0, fy: 450, fw: 1, fh: 150};
  assert.deepEqual(core.sortCards([a, b, n, p]).map(c => c.id), ['p', 'a', 'b', 'new']);

  // Clamping & resetting compactHeight never disturbs wide coordinates.
  assert.equal(core.setCardHeight(a, 50), 100);
  assert.equal(a.compactHeight, 100);
  assert.equal(core.setCardHeight(a, 2400), 1600);
  assert.equal(a.compactHeight, 1600);
  assert.equal(core.setCardHeight(a, 345.6), 346);
  assert.equal(a.compactHeight, 346);
  assert.equal(core.resetCardHeight(a), true);
  assert.equal(Object.hasOwn(a, 'compactHeight'), false);
  assert.equal(core.resetCardHeight(a), false);
  assert.deepEqual(wideSnapshot([a, b, p]), beforeWide);

  // Drop target slot calculation across 3 cards.
  const rects = [
    {top: 0, bottom: 100, height: 100},
    {top: 114, bottom: 214, height: 100},
    {top: 228, bottom: 328, height: 100}
  ];
  assert.equal(core.computeDropTarget(rects, 180, 0).targetIndex, 1);
  assert.equal(core.computeDropTarget(rects, 300, 0).targetIndex, 2);
  assert.equal(core.computeDropTarget(rects, 120, 0).targetIndex, 0);
  assert.equal(core.computeDropTarget(rects, 20, 2).targetIndex, 0);
  assert.equal(core.computeDropTarget(rects, 120, 2).targetIndex, 1);
  assert.equal(core.computeDropTarget(rects, 200, 2).targetIndex, 2);
});

test('narrow mode renders default order and compactOrder (including pinned cards) without losing wide coords', async t => {
  const h = await openRuntime(t, {
    dashboardWidth: 480,
    cards: [
      {id: 'c-1', kind: 'text', title: '一', text: 'A', fx: 0, fy: 0, fw: 0.5, fh: 200},
      {id: 'c-2', kind: 'text', title: '二', text: 'B', fx: 0.5, fy: 0, fw: 0.5, fh: 200}
    ],
    pinnedCards: [
      {id: 'p-1', kind: 'text', title: '置顶', text: 'P', fx: 0, fy: 220, fw: 1, fh: 160}
    ]
  });
  const grid = h.view.contentEl.querySelector('.hearth-grid');
  assert.equal(grid.classList.contains('is-compact-layout'), true);
  assert.deepEqual(domCardIds(h.view), ['c-1', 'c-2', 'p-1']);

  // Now apply compactOrder including pinned card at top and re-render.
  h.plugin.settings.dashboards[0].cards[0].compactOrder = 2;
  h.plugin.settings.dashboards[0].cards[1].compactOrder = 1;
  h.plugin.settings.pinnedCards[0].compactOrder = 0;
  h.view.render();
  assert.deepEqual(domCardIds(h.view), ['p-1', 'c-2', 'c-1']);

  await h.unload();
});

test('narrow arrange mode stays in single-column flow and supports up/down reorder without changing fx/fy/fw/fh', async t => {
  const h = await openRuntime(t, {
    dashboardWidth: 480,
    cards: [
      {id: 'c-1', kind: 'text', title: '第一张', text: 'A', fx: 0, fy: 0, fw: 0.45, fh: 200},
      {id: 'c-2', kind: 'text', title: '第二张', text: 'B', fx: 0.5, fy: 0, fw: 0.5, fh: 260}
    ],
    pinnedCards: [
      {id: 'p-1', kind: 'text', title: '置顶卡', text: 'P', fx: 0, fy: 280, fw: 1, fh: 150}
    ]
  });
  const beforeWide = wideSnapshot([...h.plugin.settings.dashboards[0].cards, ...h.plugin.settings.pinnedCards]);

  // Enter arrange mode while narrow.
  h.view.arrangeMode = true;
  h.view.render();

  const grid = h.view.contentEl.querySelector('.hearth-grid');
  assert.equal(grid.classList.contains('is-arranging'), true);
  assert.equal(grid.classList.contains('is-compact-layout'), true);
  assert.equal(h.view.contentEl.querySelector('.hearth-scroll').classList.contains('is-compact-layout'), true);

  // Must not create 8-way wide resize handles; only compact bottom handles exist.
  assert.equal(grid.querySelectorAll('.hearth-resize-handle:not(.hearth-compact-resize-handle)').length, 0);
  assert.equal(grid.querySelectorAll('.hearth-compact-resize-handle').length, 3);

  const cards = () => [...grid.querySelectorAll(':scope > .hearth-card')];
  assert.deepEqual(domCardIds(h.view), ['c-1', 'c-2', 'p-1']);
  assert.equal(cards()[0].querySelector('.hearth-compact-move-up').disabled, true);
  assert.equal(cards()[0].querySelector('.hearth-compact-move-down').disabled, false);
  assert.equal(cards()[2].querySelector('.hearth-compact-move-up').disabled, false);
  assert.equal(cards()[2].querySelector('.hearth-compact-move-down').disabled, true);

  // Move pinned card up twice to become the first card.
  cards()[2].querySelector('.hearth-compact-move-up').click();
  assert.deepEqual(domCardIds(h.view), ['c-1', 'p-1', 'c-2']);
  cards()[1].querySelector('.hearth-compact-move-up').click();
  assert.deepEqual(domCardIds(h.view), ['p-1', 'c-1', 'c-2']);

  // Button disabled states updated after reorder.
  assert.equal(cards()[0].querySelector('.hearth-compact-move-up').disabled, true);
  assert.equal(cards()[0].querySelector('.hearth-compact-move-down').disabled, false);
  assert.equal(cards()[2].querySelector('.hearth-compact-move-down').disabled, true);

  // Saved data persists compactOrder for all cards (normal + pinned) and leaves wide coords untouched.
  const saved = h.getSaved();
  const savedAll = [...saved.dashboards[0].cards, ...saved.pinnedCards];
  assert.equal(saved.pinnedCards[0].compactOrder, 0);
  assert.equal(saved.dashboards[0].cards[0].compactOrder, 1);
  assert.equal(saved.dashboards[0].cards[1].compactOrder, 2);
  assert.deepEqual(wideSnapshot(savedAll), beforeWide);

  // Exit arrange mode: new order persists.
  h.view.arrangeMode = false;
  h.view.render();
  assert.deepEqual(domCardIds(h.view), ['p-1', 'c-1', 'c-2']);

  await h.unload();
});

test('narrow arrange mode supports vertical pointer drag-to-reorder with drop indicator and cancel safety', async t => {
  const h = await openRuntime(t, {
    dashboardWidth: 480,
    cards: [
      {id: 'c-1', kind: 'text', title: '一', text: '1', fx: 0, fy: 0, fw: 0.3, fh: 180},
      {id: 'c-2', kind: 'text', title: '二', text: '2', fx: 0.35, fy: 0, fw: 0.3, fh: 180},
      {id: 'c-3', kind: 'text', title: '三', text: '3', fx: 0.7, fy: 0, fw: 0.3, fh: 180}
    ]
  });
  const beforeWide = wideSnapshot(h.plugin.settings.dashboards[0].cards);
  h.view.arrangeMode = true;
  h.view.render();

  const grid = h.view.contentEl.querySelector('.hearth-grid');
  // In runtime-host compact mode, 3 default-height (180px) cards sit at y=350..530, 544..724, 738..918.
  const firstOverlay = grid.querySelector('[data-card-id="c-1"] .hearth-compact-drag-overlay');

  // Drag c-1 past c-3 (clientY = 880 > midpoint 828 of c-3).
  firstOverlay.dispatchEvent(pointerEvent(h.window, 'pointerdown', {clientY: 400, pointerId: 7}));
  firstOverlay.dispatchEvent(pointerEvent(h.window, 'pointermove', {clientY: 880, pointerId: 7}));
  const indicator = grid.querySelector('.hearth-compact-drop-indicator');
  assert.ok(indicator, 'drop indicator should appear while dragging');
  assert.equal(indicator.classList.contains('is-visible'), true);
  assert.equal(grid.querySelector('[data-card-id="c-1"]').classList.contains('is-compact-dragging'), true);
  firstOverlay.dispatchEvent(pointerEvent(h.window, 'pointerup', {clientY: 880, pointerId: 7}));

  assert.equal(grid.querySelector('.hearth-compact-drop-indicator'), null);
  assert.deepEqual(domCardIds(h.view), ['c-2', 'c-3', 'c-1']);
  assert.deepEqual(
    h.getSaved().dashboards[0].cards.map(c => [c.id, c.compactOrder]),
    [['c-1', 2], ['c-2', 0], ['c-3', 1]]
  );
  assert.deepEqual(wideSnapshot(h.getSaved().dashboards[0].cards), beforeWide);

  // Dragging via header grip handle and cancelling mid-way leaves order untouched.
  const grip = grid.querySelector('[data-card-id="c-1"] .hearth-compact-drag-handle');
  grip.dispatchEvent(pointerEvent(h.window, 'pointerdown', {clientY: 800, pointerId: 8}));
  grip.dispatchEvent(pointerEvent(h.window, 'pointermove', {clientY: 360, pointerId: 8}));
  assert.ok(grid.querySelector('.hearth-compact-drop-indicator.is-visible'));
  grip.dispatchEvent(pointerEvent(h.window, 'pointercancel', {clientY: 360, pointerId: 8}));
  assert.equal(grid.querySelector('.hearth-compact-drop-indicator'), null);
  assert.deepEqual(domCardIds(h.view), ['c-2', 'c-3', 'c-1']);

  await h.unload();
});

test('narrow bottom resize handle adjusts compactHeight, clamps bounds, overrides tasks/schedule, and resets cleanly', async t => {
  const h = await openRuntime(t, {
    dashboardWidth: 480,
    cards: [
      {id: 'c-tasks', kind: 'tasks', title: '任务', tasks: {source: 'tasknotes', layout: 'kanban'}, fx: 0, fy: 0, fw: 0.6, fh: 420},
      {id: 'c-sched', kind: 'schedule', title: '日程', schedule: {view: 'list'}, fx: 0.62, fy: 0, fw: 0.38, fh: 420},
      {id: 'c-note', kind: 'text', title: '便签', text: 'hello', fx: 0, fy: 440, fw: 1, fh: 200}
    ]
  });
  const beforeWide = wideSnapshot(h.plugin.settings.dashboards[0].cards);

  // Verify CSS contract: compact custom height overrides tasks/schedule defaults.
  assert.match(cssSource, /\.hearth-grid\s*>\s*\.hearth-card:not\(\.has-compact-height\):has\(\.hearth-tasks-wrap\)/);
  assert.match(cssSource, /\.hearth-grid\s*>\s*\.hearth-card:not\(\.has-compact-height\):has\(\.hearth-sched\)/);
  assert.match(cssSource, /\.hearth-grid\s*>\s*\.hearth-card\.has-compact-height\s*\{\s*height:\s*var\(--hearth-compact-height\)\s*!important;/);

  h.view.arrangeMode = true;
  h.view.render();

  const tasksEl = h.view.contentEl.querySelector('[data-card-id="c-tasks"]');
  const tasksHandle = tasksEl.querySelector('.hearth-compact-resize-handle');
  const tasksReset = tasksEl.querySelector('.hearth-compact-reset-height');
  const tasksBadge = tasksEl.querySelector('.hearth-compact-height-badge');
  assert.equal(tasksReset.hidden, true, 'reset button hidden when using default height');

  // Plain click without dragging (< 2px) must not lock compactHeight.
  tasksHandle.dispatchEvent(pointerEvent(h.window, 'pointerdown', {clientY: 500, pointerId: 1}));
  tasksHandle.dispatchEvent(pointerEvent(h.window, 'pointerup', {clientY: 500, pointerId: 1}));
  assert.equal(tasksEl.classList.contains('has-compact-height'), false);
  assert.equal(h.plugin.settings.dashboards[0].cards[0].compactHeight, undefined);

  // Drag tasks card from 180px up by +140px -> 320px.
  tasksHandle.dispatchEvent(pointerEvent(h.window, 'pointerdown', {clientY: 530, pointerId: 2}));
  tasksHandle.dispatchEvent(pointerEvent(h.window, 'pointermove', {clientY: 670, pointerId: 2}));
  assert.equal(tasksEl.classList.contains('is-compact-resizing'), true);
  assert.equal(tasksEl.style.getPropertyValue('--hearth-compact-height'), '320px');
  assert.equal(tasksBadge.textContent, '320 px');
  tasksHandle.dispatchEvent(pointerEvent(h.window, 'pointerup', {clientY: 670, pointerId: 2}));

  assert.equal(tasksEl.classList.contains('has-compact-height'), true);
  assert.equal(tasksEl.style.getPropertyValue('--hearth-compact-height'), '320px');
  assert.equal(tasksReset.hidden, false);
  assert.equal(h.getSaved().dashboards[0].cards[0].compactHeight, 320);

  // Drag schedule card far beyond max/min to verify clamping [100, 1600].
  const schedEl = h.view.contentEl.querySelector('[data-card-id="c-sched"]');
  const schedHandle = schedEl.querySelector('.hearth-compact-resize-handle');
  schedHandle.dispatchEvent(pointerEvent(h.window, 'pointerdown', {clientY: 500, pointerId: 3}));
  schedHandle.dispatchEvent(pointerEvent(h.window, 'pointermove', {clientY: 200, pointerId: 3}));
  assert.equal(schedEl.style.getPropertyValue('--hearth-compact-height'), '100px');
  schedHandle.dispatchEvent(pointerEvent(h.window, 'pointermove', {clientY: 3000, pointerId: 3}));
  assert.equal(schedEl.style.getPropertyValue('--hearth-compact-height'), '1600px');
  schedHandle.dispatchEvent(pointerEvent(h.window, 'pointerup', {clientY: 3000, pointerId: 3}));
  assert.equal(h.getSaved().dashboards[0].cards[1].compactHeight, 1600);

  // Pointercancel restores prior state without saving.
  const noteEl = h.view.contentEl.querySelector('[data-card-id="c-note"]');
  const noteHandle = noteEl.querySelector('.hearth-compact-resize-handle');
  noteHandle.dispatchEvent(pointerEvent(h.window, 'pointerdown', {clientY: 900, pointerId: 4}));
  noteHandle.dispatchEvent(pointerEvent(h.window, 'pointermove', {clientY: 1020, pointerId: 4}));
  assert.equal(noteEl.classList.contains('has-compact-height'), true);
  noteHandle.dispatchEvent(pointerEvent(h.window, 'pointercancel', {clientY: 1020, pointerId: 4}));
  assert.equal(noteEl.classList.contains('has-compact-height'), false);
  assert.equal(h.getSaved().dashboards[0].cards[2].compactHeight, undefined);

  // Reset tasks height via reset button.
  tasksReset.click();
  assert.equal(tasksEl.classList.contains('has-compact-height'), false);
  assert.equal(tasksEl.style.getPropertyValue('--hearth-compact-height'), '');
  assert.equal(tasksReset.hidden, true);
  assert.equal(Object.hasOwn(h.getSaved().dashboards[0].cards[0], 'compactHeight'), false);

  // Reset schedule height via double-clicking bottom resize handle.
  schedHandle.dispatchEvent(new h.window.MouseEvent('dblclick', {bubbles: true, cancelable: true}));
  assert.equal(schedEl.classList.contains('has-compact-height'), false);
  assert.equal(schedEl.style.getPropertyValue('--hearth-compact-height'), '');
  assert.equal(Object.hasOwn(h.getSaved().dashboards[0].cards[1], 'compactHeight'), false);

  // Wide coordinates remain 100% unchanged throughout.
  assert.deepEqual(wideSnapshot(h.getSaved().dashboards[0].cards), beforeWide);

  await h.unload();
});

test('wide mode (> 720px) preserves fx/fy/fw/fh and 8-way arrange controls, unaffected by compact fields', async t => {
  const h = await openRuntime(t, {
    dashboardWidth: 1200,
    settings: {fitToPage: false},
    cards: [
      {id: 'c-1', kind: 'text', title: '一', text: 'A', fx: 0.1, fy: 20, fw: 0.4, fh: 210, compactOrder: 1, compactHeight: 360},
      {id: 'c-2', kind: 'text', title: '二', text: 'B', fx: 0.55, fy: 40, fw: 0.4, fh: 240, compactOrder: 0, compactHeight: 140}
    ]
  });
  const grid = h.view.contentEl.querySelector('.hearth-grid');
  assert.equal(grid.classList.contains('is-compact-layout'), false);
  // Wide mode keeps original array order and wide inline geometry.
  assert.deepEqual(domCardIds(h.view), ['c-1', 'c-2']);
  const c1El = grid.querySelector('[data-card-id="c-1"]');
  assert.equal(c1El.style.left, '10%');
  assert.equal(c1El.style.width, '40%');
  assert.equal(c1El.style.top, '20px');
  assert.equal(c1El.style.height, '210px');

  // Wide arrange mode mounts all 8 free-form resize directions and zero compact buttons.
  h.view.arrangeMode = true;
  h.view.render();
  const arrangeGrid = h.view.contentEl.querySelector('.hearth-grid');
  assert.equal(arrangeGrid.classList.contains('is-compact-layout'), false);
  assert.equal(arrangeGrid.querySelectorAll('[data-card-id="c-1"] .hearth-resize-handle').length, 8);
  assert.equal(arrangeGrid.querySelectorAll('.hearth-compact-move-up, .hearth-compact-move-down, .hearth-compact-resize-handle').length, 0);

  await h.unload();
});

test('crossing 720px switches cleanly between wide and compact layouts in both viewing and arrange modes', async t => {
  const h = await openRuntime(t, {
    dashboardWidth: 1200,
    settings: {fitToPage: false},
    cards: [
      {id: 'c-1', kind: 'text', title: '一', text: 'A', fx: 0, fy: 0, fw: 0.45, fh: 200, compactOrder: 1, compactHeight: 280},
      {id: 'c-2', kind: 'text', title: '二', text: 'B', fx: 0.5, fy: 0, fw: 0.45, fh: 200, compactOrder: 0, compactHeight: 220}
    ]
  });

  // Viewing mode: wide -> narrow -> hidden(0, must not flip) -> wide.
  assert.equal(h.view.contentEl.querySelector('.hearth-grid').classList.contains('is-compact-layout'), false);
  assert.deepEqual(domCardIds(h.view), ['c-1', 'c-2']);

  h.setDashboardWidth(500);
  assert.equal(h.view.contentEl.querySelector('.hearth-grid').classList.contains('is-compact-layout'), true);
  assert.deepEqual(domCardIds(h.view), ['c-2', 'c-1']);

  h.setDashboardWidth(0);
  assert.equal(h.view.contentEl.querySelector('.hearth-grid').classList.contains('is-compact-layout'), true);

  h.setDashboardWidth(1100);
  await h.clock.advance(40);
  assert.equal(h.view.contentEl.querySelector('.hearth-grid').classList.contains('is-compact-layout'), false);
  assert.deepEqual(domCardIds(h.view), ['c-1', 'c-2']);

  // Arrange mode: wide -> narrow -> wide rebuilds matching controls cleanly.
  h.view.arrangeMode = true;
  h.view.render();
  assert.equal(h.view.contentEl.querySelectorAll('.hearth-compact-move-up').length, 0);
  assert.equal(h.view.contentEl.querySelectorAll('[data-card-id="c-1"] .hearth-resize-handle').length, 8);

  h.setDashboardWidth(480);
  await h.clock.advance(40);
  assert.equal(h.view.contentEl.querySelector('.hearth-grid').classList.contains('is-compact-layout'), true);
  assert.equal(h.view.contentEl.querySelectorAll('.hearth-compact-move-up').length, 2);
  assert.equal(h.view.contentEl.querySelectorAll('.hearth-resize-handle:not(.hearth-compact-resize-handle)').length, 0);
  assert.deepEqual(domCardIds(h.view), ['c-2', 'c-1']);

  h.setDashboardWidth(1200);
  await h.clock.advance(40);
  assert.equal(h.view.contentEl.querySelector('.hearth-grid').classList.contains('is-compact-layout'), false);
  assert.equal(h.view.contentEl.querySelectorAll('.hearth-compact-move-up').length, 0);
  assert.equal(h.view.contentEl.querySelectorAll('[data-card-id="c-1"] .hearth-resize-handle').length, 8);

  await h.unload();
});

test('backup-reliability round-trips compactOrder and compactHeight and rejects invalid values atomically', () => {
  const api = loadBackupApi();
  const base = JSON.parse(JSON.stringify(defaults));
  base.dashboards[0].cards[0].compactOrder = 2;
  base.dashboards[0].cards[0].compactHeight = 320;
  base.dashboards[0].cards[1].compactOrder = 0;
  base.pinnedCards = [{
    id: 'pinned-compact', kind: 'text', title: '置顶', text: 'pinned',
    x: 0, y: 0, w: 4, h: 2, fx: 0, fy: 0, fw: 0.5, fh: 160,
    compactOrder: 1, compactHeight: 240
  }];

  // Layout export/import round-trip.
  const layoutBackup = api.$m(base);
  const restoredLayout = JSON.parse(JSON.stringify(defaults));
  assert.equal(api.jm(restoredLayout, layoutBackup), null);
  assert.equal(restoredLayout.dashboards[0].cards[0].compactOrder, 2);
  assert.equal(restoredLayout.dashboards[0].cards[0].compactHeight, 320);
  assert.equal(restoredLayout.dashboards[0].cards[1].compactOrder, 0);
  assert.equal(Object.hasOwn(restoredLayout.dashboards[0].cards[1], 'compactHeight'), false);
  assert.equal(restoredLayout.pinnedCards[0].compactOrder, 1);
  assert.equal(restoredLayout.pinnedCards[0].compactHeight, 240);

  // Settings export/import round-trip.
  const settingsBackup = api.Wm(base);
  const restoredSettings = JSON.parse(JSON.stringify(defaults));
  assert.equal(api.Jm(restoredSettings, settingsBackup), null);
  assert.equal(restoredSettings.dashboards[0].cards[0].compactHeight, 320);
  assert.equal(restoredSettings.pinnedCards[0].compactOrder, 1);

  // Invalid compactOrder / compactHeight values are rejected atomically.
  const invalidMutators = [
    p => { p.dashboards[0].cards[0].compactOrder = -1; },
    p => { p.dashboards[0].cards[0].compactOrder = '1'; },
    p => { p.dashboards[0].cards[0].compactOrder = null; },
    p => { p.dashboards[0].cards[0].compactHeight = 99; },
    p => { p.dashboards[0].cards[0].compactHeight = 0; },
    p => { p.dashboards[0].cards[0].compactHeight = -50; },
    p => { p.dashboards[0].cards[0].compactHeight = 1601; },
    p => { p.dashboards[0].cards[0].compactHeight = '320px'; },
    p => { p.dashboards[0].cards[0].compactHeight = null; },
    p => { p.pinnedCards[0].compactHeight = 50; }
  ];
  for (const mutate of invalidMutators) {
    const payload = JSON.parse(layoutBackup);
    mutate(payload);
    const current = JSON.parse(JSON.stringify(defaults));
    const snapshot = JSON.stringify(current);
    const err = api.jm(current, JSON.stringify(payload));
    assert.equal(typeof err, 'string');
    assert.match(err, /当前设置未改变/);
    assert.equal(JSON.stringify(current), snapshot);
  }
});
