/* Independent narrow-screen (<= 720px) single-column layout editing.
 * Compact order and height live on each card alongside wide-screen fx/fy/fw/fh
 * so narrow adjustments never disturb desktop free-form placement. */
function carrotCompactLayoutCore() {
  const BREAKPOINT = 720;
  const MIN_HEIGHT = 100;
  const MAX_HEIGHT = 1600;
  const own = (obj, key) => obj != null && Object.prototype.hasOwnProperty.call(obj, key);

  function isCompactWidth(width) {
    return typeof width === 'number' && Number.isFinite(width) && width > 0 && width <= BREAKPOINT;
  }

  function normalizeCompactOrder(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  }

  function clampCompactHeight(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    return Math.round(Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, value)));
  }

  function readCompactHeight(card) {
    if (!card || typeof card.compactHeight !== 'number' || !Number.isFinite(card.compactHeight) || card.compactHeight <= 0) return null;
    return clampCompactHeight(card.compactHeight);
  }

  function sortCards(cards) {
    if (!Array.isArray(cards) || cards.length <= 1) return Array.isArray(cards) ? [...cards] : [];
    const entries = cards.map((card, index) => ({
      card,
      index,
      order: normalizeCompactOrder(card?.compactOrder)
    }));
    entries.sort((a, b) => {
      if (a.order !== null && b.order !== null) return a.order - b.order || a.index - b.index;
      if (a.order !== null) return -1;
      if (b.order !== null) return 1;
      return a.index - b.index;
    });
    return entries.map(entry => entry.card);
  }

  function moveCard(cards, card, targetIndex) {
    const ordered = sortCards(cards);
    const fromIndex = ordered.indexOf(card);
    if (fromIndex < 0 || ordered.length <= 1) return { changed: false, ordered };
    const clamped = Math.max(0, Math.min(ordered.length - 1, Math.trunc(targetIndex)));
    if (clamped === fromIndex) return { changed: false, ordered };
    ordered.splice(fromIndex, 1);
    ordered.splice(clamped, 0, card);
    ordered.forEach((item, idx) => { item.compactOrder = idx; });
    return { changed: true, ordered };
  }

  function moveCardByStep(cards, card, delta) {
    const ordered = sortCards(cards);
    const fromIndex = ordered.indexOf(card);
    if (fromIndex < 0) return { changed: false, ordered };
    return moveCard(ordered, card, fromIndex + delta);
  }

  function setCardHeight(card, heightPx) {
    const clamped = clampCompactHeight(heightPx);
    if (!card || clamped === null) return null;
    card.compactHeight = clamped;
    return clamped;
  }

  function resetCardHeight(card) {
    if (!card || !own(card, 'compactHeight')) return false;
    delete card.compactHeight;
    return true;
  }

  function computeDropTarget(rects, clientY, fromIndex) {
    const count = Array.isArray(rects) ? rects.length : 0;
    if (count === 0) return { insertIndex: 0, targetIndex: fromIndex, indicatorY: 0 };
    let insertIndex = count;
    for (let i = 0; i < count; i++) {
      const rect = rects[i];
      const midY = rect.top + rect.height / 2;
      if (clientY < midY) {
        insertIndex = i;
        break;
      }
    }
    const targetIndex = insertIndex > fromIndex ? insertIndex - 1 : insertIndex;
    let indicatorY;
    if (insertIndex === 0) indicatorY = rects[0].top - 4;
    else if (insertIndex >= count) indicatorY = rects[count - 1].bottom + 4;
    else indicatorY = (rects[insertIndex - 1].bottom + rects[insertIndex].top) / 2;
    return { insertIndex, targetIndex, indicatorY };
  }

  return {
    BREAKPOINT,
    MIN_HEIGHT,
    MAX_HEIGHT,
    isCompactWidth,
    normalizeCompactOrder,
    clampCompactHeight,
    readCompactHeight,
    sortCards,
    moveCard,
    moveCardByStep,
    setCardHeight,
    resetCardHeight,
    computeDropTarget
  };
}

const carrotCompactLayout = (() => {
  const O = require('obsidian');
  const core = carrotCompactLayoutCore();

  function measureWidth(dashboardEl, contentEl) {
    const dashRect = dashboardEl?.getBoundingClientRect?.().width || 0;
    if (Number.isFinite(dashRect) && dashRect > 0) return dashRect;
    const dashClient = dashboardEl?.clientWidth || 0;
    if (Number.isFinite(dashClient) && dashClient > 0) return dashClient;
    const contentRect = contentEl?.getBoundingClientRect?.().width || 0;
    if (Number.isFinite(contentRect) && contentRect > 0) return contentRect;
    const contentClient = contentEl?.clientWidth || 0;
    if (Number.isFinite(contentClient) && contentClient > 0) return contentClient;
    return 0;
  }

  function isCompactContainer(dashboardEl, contentEl) {
    return core.isCompactWidth(measureWidth(dashboardEl, contentEl));
  }

  function applyContainerClasses(dashboardEl, gridEl, isCompact) {
    const active = !!isCompact;
    gridEl?.classList.toggle('is-compact-layout', active);
    dashboardEl?.classList.toggle('is-compact-layout', active);
    dashboardEl?.closest?.('.hearth-scroll')?.classList.toggle('is-compact-layout', active);
    dashboardEl?.closest?.('.hearth-view')?.classList.toggle('is-compact-layout', active);
  }

  function applyCardHeight(cardEl, card) {
    if (!cardEl) return null;
    const height = core.readCompactHeight(card);
    if (height !== null) {
      cardEl.style.setProperty('--hearth-compact-height', `${height}px`);
      cardEl.classList.add('has-compact-height');
    } else {
      cardEl.style.removeProperty('--hearth-compact-height');
      cardEl.classList.remove('has-compact-height');
    }
    return height;
  }

  function syncDomOrder(gridEl, cards, elements) {
    if (!gridEl || !Array.isArray(cards) || !elements) return;
    const desired = cards.map(card => elements.get(card)).filter(el => el && el.parentElement === gridEl);
    if (desired.length <= 1) return;
    const current = Array.from(gridEl.children).filter(child => child.classList?.contains('hearth-card'));
    if (current.length === desired.length && current.every((el, idx) => el === desired[idx])) return;
    for (const el of desired) gridEl.appendChild(el);
  }

  function mountCompactArrange(view, gridEl, board, component, save) {
    const controls = new Map();
    let dragIndicator = null;
    let activeCleanup = null;

    const clearIndicator = () => {
      dragIndicator?.remove();
      dragIndicator = null;
    };

    const refreshButtons = () => {
      const list = board.orderedCards;
      list.forEach((card, index) => {
        const entry = controls.get(card);
        if (!entry) return;
        entry.upBtn.disabled = index === 0;
        entry.downBtn.disabled = index === list.length - 1;
        const hasCustom = core.readCompactHeight(card) !== null;
        entry.resetBtn.classList.toggle('is-hidden', !hasCustom);
        entry.resetBtn.hidden = !hasCustom;
      });
    };

    const commitOrder = (card, targetIndex) => {
      const result = core.moveCard(board.orderedCards, card, targetIndex);
      if (!result.changed) return false;
      board.orderedCards = result.ordered;
      syncDomOrder(gridEl, board.orderedCards, board.elements);
      refreshButtons();
      save();
      return true;
    };

    const resetHeight = (card, cardEl) => {
      if (!core.resetCardHeight(card)) return false;
      applyCardHeight(cardEl, card);
      refreshButtons();
      save();
      return true;
    };

    const bindReorderSource = (sourceEl, card, cardEl) => {
      let state = null;
      let fallbackCleanup = null;
      const clearFallback = () => { fallbackCleanup?.(); fallbackCleanup = null; };
      const finish = (commit) => {
        if (!state) return;
        const prev = state;
        state = null;
        clearFallback();
        if (activeCleanup === cancel) activeCleanup = null;
        cardEl.classList.remove('is-moving', 'is-compact-dragging');
        gridEl.classList.remove('is-compact-reordering');
        clearIndicator();
        try { prev.target?.releasePointerCapture?.(prev.pointerId); } catch {}
        if (commit && prev.active && prev.targetIndex !== prev.fromIndex) {
          commitOrder(card, prev.targetIndex);
        }
      };
      const cancel = () => finish(false);

      const onMove = event => {
        const pid = event.pointerId ?? 1;
        if (!state || pid !== state.pointerId) return;
        if (!state.active) {
          if (Math.abs(event.clientY - state.startClientY) < 6) return;
          state.active = true;
          cardEl.classList.add('is-moving', 'is-compact-dragging');
          gridEl.classList.add('is-compact-reordering');
          dragIndicator = gridEl.createDiv('hearth-compact-drop-indicator');
        }
        const gridRect = gridEl.getBoundingClientRect();
        const rects = board.orderedCards.map(item => {
          const el = board.elements.get(item);
          return el ? el.getBoundingClientRect() : { top: 0, bottom: 0, height: 0 };
        });
        const drop = core.computeDropTarget(rects, event.clientY, state.fromIndex);
        state.targetIndex = drop.targetIndex;
        if (dragIndicator) {
          const visible = drop.targetIndex !== state.fromIndex;
          dragIndicator.classList.toggle('is-visible', visible);
          dragIndicator.style.top = `${Math.round(drop.indicatorY - gridRect.top)}px`;
        }
      };
      const onUp = event => {
        const pid = event.pointerId ?? 1;
        if (!state || pid !== state.pointerId) return;
        finish(true);
      };
      const onCancel = event => {
        const pid = event.pointerId ?? 1;
        if (!state || pid !== state.pointerId) return;
        finish(false);
      };

      component.registerDomEvent(sourceEl, 'pointerdown', event => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        if (board.orderedCards.length <= 1) return;
        event.preventDefault();
        event.stopPropagation();
        const fromIndex = board.orderedCards.indexOf(card);
        if (fromIndex < 0) return;
        const pid = event.pointerId ?? 1;
        state = {
          pointerId: pid,
          startClientY: event.clientY,
          fromIndex,
          targetIndex: fromIndex,
          active: false,
          target: sourceEl
        };
        activeCleanup = cancel;
        let captured = false;
        if (typeof sourceEl.setPointerCapture === 'function' && event.pointerId != null) {
          try { sourceEl.setPointerCapture(event.pointerId); captured = true; } catch {}
        }
        if (!captured) {
          const win = sourceEl.ownerDocument?.defaultView || window;
          win.addEventListener('pointermove', onMove);
          win.addEventListener('pointerup', onUp);
          win.addEventListener('pointercancel', onCancel);
          fallbackCleanup = () => {
            win.removeEventListener('pointermove', onMove);
            win.removeEventListener('pointerup', onUp);
            win.removeEventListener('pointercancel', onCancel);
          };
        }
      });

      component.registerDomEvent(sourceEl, 'pointermove', onMove);
      component.registerDomEvent(sourceEl, 'pointerup', onUp);
      component.registerDomEvent(sourceEl, 'pointercancel', onCancel);
    };

    const bindResizeHandle = (handleEl, badgeEl, card, cardEl) => {
      let state = null;
      let fallbackCleanup = null;
      const clearFallback = () => { fallbackCleanup?.(); fallbackCleanup = null; };
      const restore = (prev) => {
        if (prev.hadHeight) {
          cardEl.style.setProperty('--hearth-compact-height', `${prev.initialStored}px`);
          cardEl.classList.add('has-compact-height');
        } else {
          cardEl.style.removeProperty('--hearth-compact-height');
          cardEl.classList.remove('has-compact-height');
        }
      };
      const end = (commit) => {
        if (!state) return;
        const prev = state;
        state = null;
        clearFallback();
        if (activeCleanup === cancel) activeCleanup = null;
        cardEl.classList.remove('is-resizing', 'is-compact-resizing');
        badgeEl.textContent = '';
        try { handleEl.releasePointerCapture?.(prev.pointerId); } catch {}
        if (commit && prev.moved) {
          core.setCardHeight(card, prev.currentHeight);
          applyCardHeight(cardEl, card);
          refreshButtons();
          save();
        } else if (!commit && prev.moved) {
          restore(prev);
        }
      };
      const cancel = () => end(false);

      const onMove = event => {
        const pid = event.pointerId ?? 1;
        if (!state || pid !== state.pointerId) return;
        const deltaY = event.clientY - state.startClientY;
        if (!state.moved && Math.abs(deltaY) < 2) return;
        if (!state.moved) {
          state.moved = true;
          cardEl.classList.add('is-resizing', 'is-compact-resizing');
        }
        const nextHeight = core.clampCompactHeight(state.startHeight + deltaY);
        state.currentHeight = nextHeight;
        cardEl.style.setProperty('--hearth-compact-height', `${nextHeight}px`);
        cardEl.classList.add('has-compact-height');
        badgeEl.textContent = `${nextHeight} px`;
      };
      const onUp = event => {
        const pid = event.pointerId ?? 1;
        if (!state || pid !== state.pointerId) return;
        end(true);
      };
      const onCancel = event => {
        const pid = event.pointerId ?? 1;
        if (!state || pid !== state.pointerId) return;
        end(false);
      };

      component.registerDomEvent(handleEl, 'pointerdown', event => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const rectHeight = cardEl.getBoundingClientRect?.().height || 0;
        const fallbackHeight = core.readCompactHeight(card) || cardEl.offsetHeight || 180;
        const startHeight = Math.round(rectHeight > 0 ? rectHeight : fallbackHeight);
        const initialStored = core.readCompactHeight(card);
        const pid = event.pointerId ?? 1;
        state = {
          pointerId: pid,
          startClientY: event.clientY,
          startHeight,
          currentHeight: core.clampCompactHeight(startHeight),
          moved: false,
          hadHeight: initialStored !== null,
          initialStored
        };
        activeCleanup = cancel;
        let captured = false;
        if (typeof handleEl.setPointerCapture === 'function' && event.pointerId != null) {
          try { handleEl.setPointerCapture(event.pointerId); captured = true; } catch {}
        }
        if (!captured) {
          const win = handleEl.ownerDocument?.defaultView || window;
          win.addEventListener('pointermove', onMove);
          win.addEventListener('pointerup', onUp);
          win.addEventListener('pointercancel', onCancel);
          fallbackCleanup = () => {
            win.removeEventListener('pointermove', onMove);
            win.removeEventListener('pointerup', onUp);
            win.removeEventListener('pointercancel', onCancel);
          };
        }
      });

      component.registerDomEvent(handleEl, 'pointermove', onMove);
      component.registerDomEvent(handleEl, 'pointerup', onUp);
      component.registerDomEvent(handleEl, 'pointercancel', onCancel);

      component.registerDomEvent(handleEl, 'dblclick', event => {
        event.preventDefault();
        event.stopPropagation();
        resetHeight(card, cardEl);
      });
    };

    for (const card of board.orderedCards) {
      const cardEl = board.elements.get(card);
      const headEl = board.heads?.get(card) || cardEl?.querySelector(':scope > .hearth-card-head');
      if (!cardEl || !headEl) continue;

      const gripEl = headEl.ownerDocument.createElement('button');
      gripEl.type = 'button';
      gripEl.className = 'hearth-card-action hearth-compact-drag-handle';
      gripEl.setAttribute('aria-label', '拖动调整顺序');
      O.setIcon(gripEl, 'grip-vertical');
      headEl.prepend(gripEl);

      const actionsEl = headEl.querySelector(':scope > .hearth-card-actions') || headEl.createDiv('hearth-card-actions');
      const firstAction = actionsEl.firstChild;

      const makeActionBtn = (cls, icon, label) => {
        const btn = headEl.ownerDocument.createElement('button');
        btn.type = 'button';
        btn.className = `hearth-card-action ${cls}`;
        btn.setAttribute('aria-label', label);
        O.setIcon(btn, icon);
        actionsEl.insertBefore(btn, firstAction);
        component.registerDomEvent(btn, 'pointerdown', e => e.stopPropagation());
        return btn;
      };

      const upBtn = makeActionBtn('hearth-compact-move-up', 'chevron-up', '上移卡片');
      const downBtn = makeActionBtn('hearth-compact-move-down', 'chevron-down', '下移卡片');
      const resetBtn = makeActionBtn('hearth-compact-reset-height', 'rotate-ccw', '恢复默认高度');

      component.registerDomEvent(upBtn, 'click', event => {
        event.preventDefault();
        event.stopPropagation();
        const index = board.orderedCards.indexOf(card);
        if (index > 0) commitOrder(card, index - 1);
      });

      component.registerDomEvent(downBtn, 'click', event => {
        event.preventDefault();
        event.stopPropagation();
        const index = board.orderedCards.indexOf(card);
        if (index >= 0 && index < board.orderedCards.length - 1) commitOrder(card, index + 1);
      });

      component.registerDomEvent(resetBtn, 'click', event => {
        event.preventDefault();
        event.stopPropagation();
        resetHeight(card, cardEl);
      });

      controls.set(card, { gripEl, upBtn, downBtn, resetBtn });

      const overlayEl = cardEl.createDiv('hearth-card-overlay hearth-compact-drag-overlay');
      bindReorderSource(overlayEl, card, cardEl);
      bindReorderSource(gripEl, card, cardEl);

      const handleEl = cardEl.createDiv('hearth-resize-handle is-s hearth-compact-resize-handle');
      handleEl.setAttribute('role', 'separator');
      handleEl.setAttribute('aria-orientation', 'horizontal');
      handleEl.setAttribute('aria-label', '调整窄屏高度');
      handleEl.setAttribute('title', '拖动调整窄屏高度，双击恢复默认高度');
      handleEl.setAttribute('data-carrot-tooltip-help', 'true');
      handleEl.createDiv('hearth-compact-resize-pill');
      const badgeEl = cardEl.createDiv('hearth-compact-height-badge');
      bindResizeHandle(handleEl, badgeEl, card, cardEl);
    }

    refreshButtons();

    component.register(() => {
      activeCleanup?.();
      clearIndicator();
    });

    return {
      cancelActive() { activeCleanup?.(); },
      refreshButtons
    };
  }

  function observeBreakpoint(view, dashboardEl, gridEl, board, component, options = {}) {
    if (typeof ResizeObserver === 'undefined' || !dashboardEl) return;
    let rerenderFrame = 0;
    let wideRestoreFrame = 0;
    const cancelFrames = () => {
      if (rerenderFrame) { window.cancelAnimationFrame(rerenderFrame); rerenderFrame = 0; }
      if (wideRestoreFrame) { window.cancelAnimationFrame(wideRestoreFrame); wideRestoreFrame = 0; }
    };

    const sync = () => {
      if (!gridEl.isConnected) return;
      const width = measureWidth(dashboardEl, view.contentEl);
      if (width <= 0) return;
      const nextCompact = core.isCompactWidth(width);
      if (nextCompact === board.isCompact) return;
      board.isCompact = nextCompact;
      applyContainerClasses(dashboardEl, gridEl, nextCompact);
      if (view.arrangeMode) {
        options.cancelCompactArrange?.();
        if (!rerenderFrame) {
          rerenderFrame = window.requestAnimationFrame(() => {
            rerenderFrame = 0;
            if (gridEl.isConnected && view._loaded !== false) view.render();
          });
        }
        return;
      }
      if (nextCompact) {
        if (wideRestoreFrame) { window.cancelAnimationFrame(wideRestoreFrame); wideRestoreFrame = 0; }
        board.orderedCards = core.sortCards(board.cards);
        syncDomOrder(gridEl, board.orderedCards, board.elements);
      } else {
        syncDomOrder(gridEl, board.cards, board.elements);
        options.restoreWide?.();
        if (!wideRestoreFrame) {
          wideRestoreFrame = window.requestAnimationFrame(() => {
            wideRestoreFrame = 0;
            if (gridEl.isConnected && !board.isCompact) options.restoreWide?.();
          });
        }
      }
    };

    const observer = new ResizeObserver(sync);
    observer.observe(dashboardEl);
    component.register(() => {
      cancelFrames();
      observer.disconnect();
    });
  }

  return {
    core,
    measureWidth,
    isCompactContainer,
    applyContainerClasses,
    applyCardHeight,
    syncDomOrder,
    mountCompactArrange,
    observeBreakpoint
  };
})();
