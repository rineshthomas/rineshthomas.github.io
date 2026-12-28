(() => {
  'use strict';

  const element = id => document.getElementById(id);
  const canvas = element('world');
  const ctx = canvas.getContext('2d', {alpha: true});
  if (!ctx) return;

  const atlas = element('flightAtlas');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const sky = window.logicOrbitSky;
  const textResponse = window.logicReactiveText;
  const sections = [...document.querySelectorAll('[data-zone]')];
  const interactive = 'a, button, input, select, textarea, label, summary, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="textbox"]';
  const editing = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';
  const layoutElements = 'h1, h2, h3, main p, main strong, main label, main input, main textarea, main select, main a, main button, main summary, .site-header, .site-footer';
  const tau = Math.PI * 2;
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const turnBetween = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
  const mouseGap = 48, fingerGap = 68; // CSS pixels from the input point to the hull center.
  const holdToSteerMs = 220, holdSlop = 6;

  // Cell order matches the illustrated atlas. Sizes are logical desktop pixels.
  const art = {
    crystal: {cell: 0, size: 45, color: '#74ffec', points: 10},
    firefly: {cell: 1, size: 45, color: '#ffd479', points: 25},
    pod:     {cell: 2, size: 65, color: '#95e4c5'},
    meteor:  {cell: 3, size: 73, color: '#ff9a65'},
    relay:   {cell: 4, size: 52, color: '#d5aeff', points: 25},
    core:    {cell: 5, size: 43, color: '#ffe18b', points: 30},
    mine:    {cell: 6, size: 50, color: '#ff926e'},
    gate:    {cell: 7, size: 83, color: '#a6ffdb', points: 75},
    ship:    {cell: 8, size: 66, color: '#96ecff'}
  };
  const chapters = [
    {name: 'Portal approach', collect: 'Catch crystals and fireflies', items: ['crystal','firefly','crystal','crystal','firefly','crystal']},
    {name: 'The build field', goal: 'Pulse near pods and collect their cargo.', collect: 'Gather the remaining cargo', items: ['pod','core','pod','crystal','pod','firefly','mine']},
    {name: 'The neural grove', items: ['relay','relay','relay','relay','relay','mine']},
    {name: 'Orbital passage', goal: 'Pulse to split meteors. Dodge the mines.', collect: 'Collect the shards and firefly', items: ['meteor','crystal','meteor','firefly','meteor','mine','mine']},
    {name: 'Home beacon', collect: 'Collect star cores to dock', items: ['core','core','core','gate','mine']}
  ];
  const anchorSets = [
    [[.71,.31],[.86,.58],[.57,.67],[.86,.75],[.44,.8],[.53,.405]],
    [[.635,.28],[.79,.25],[.89,.48],[.66,.55],[.76,.75],[.49,.66],[.56,.4]],
    [[.64,.66],[.71,.34],[.79,.53],[.91,.28],[.88,.74],[.56,.46]],
    [[.61,.34],[.77,.23],[.9,.43],[.85,.72],[.65,.72],[.77,.55],[.51,.61]],
    [[.62,.29],[.69,.72],[.88,.36],[.83,.61],[.6,.53]]
  ];
  // On phones the space to play is above the copy and beside the actions.
  const phonePortal = [[.69,.4],[.75,.81],[.29,.77],[.87,.2],[.19,.83],[.86,.33]];
  const compactField = [[.15,.32],[.42,.08],[.72,.54],[.39,.89],[.88,.1],[.85,.95],[.56,.56]];
  function makeScenes() {
    return chapters.map((chapter, zone) => ({
      targets: chapter.items.map((kind, i) => ({
        id: i, zone, kind, anchor: [...anchorSets[zone][i]], phase: (i + 1) * 2.4 + zone,
        x: 0, y: 0, taken: false, cooldown: 0
      })),
      zone, placed: false, complete: false
    }));
  }

  function preference(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function savePreference(key, value) {
    try { localStorage.setItem(key, value); } catch { /* File and private browsing. */ }
  }
  const motionPreference = preference('ll-motion');
  const state = {
    zone: 0, position: 0, score: 0, pulses: 0, bumps: 0, frames: 0,
    paused: motionPreference === 'paused', suspended: false,
    quality: preference('ll-quality') || 'auto', time: 0
  };
  const scenes = makeScenes();
  let encounters = [scenes[0]], encounterTargets = scenes[0].targets;
  let destinationPosition = 0, lastJourneyFrame = 0, journeyReady = false;
  let width = innerWidth, height = innerHeight, scale = 1, dpr = 1;
  let patrolX = 0, patrolY = 0;
  const header = document.querySelector('.site-header');
  let headerHeight = 0, safeLeft = 0, safeRight = 0, hasFlown = false;
  const ship = {x: 0, y: 0, vx: 0, vy: 0, angle: -.22, turnRate: 0, bank: 0};
  const keys = new Set();
  let destination = null, tapPulse = false, playing = false;
  let finger = null, tapPoint = null, ignoreTouchClick = false;
  let uiOpen = false, editingFocus = false, layoutDirty = true, placeDirty = true;
  let raf = 0, lastFrame = 0, accumulator = 0, lastPulse = -Infinity, activeUntil = 0, shield = 0;
  let lastTrail = 0, trail = [], rings = [], sparks = [];
  const scene = () => scenes[state.zone];
  const lowPower = () => state.quality === 'low' || (state.quality === 'auto' && (width < 650 || navigator.connection?.saveData || navigator.hardwareConcurrency <= 4));
  const canFly = () => !state.paused && !state.suspended && !document.hidden;
  const radius = target => art[target.kind].size * scale * .36;
  const weight = zone => Math.max(0, 1 - Math.abs(state.position - zone));
  const inPlay = target => weight(target.zone) >= .12 && !target.occluded;
  const goalTargets = zone => scenes[zone].targets.filter(t => t.kind !== 'mine');
  const nextRelay = zone => scenes[zone].targets.find(t => t.kind === 'relay' && !t.taken);
  const gateOpen = zone => scenes[zone].targets.every(t => t.kind !== 'core' || t.taken);

  // Captions belong to the landscape beside each section. Only update them
  // when something changes, never on the animation clock or while scrolling.
  // Some Android browsers report a fine primary pointer even when the
  // screen accepts multiple touches. Keep mouse hints on hover-capable PCs.
  const touchInput = matchMedia(navigator.maxTouchPoints > 0
    ? '(pointer: coarse), (hover: none)'
    : '(pointer: coarse)');
  const pauseMotion = element('pauseMotion');
  const captions = sections.map((section, index) => {
    const caption = element('sceneCaption').content.firstElementChild.cloneNode(true);
    const nodes = [...caption.querySelectorAll('.scene-route i')];
    nodes[index].classList.add('here');
    caption.querySelector('.scene-number').textContent = 'World ' + (index + 1) + ' of ' + chapters.length;
    caption.querySelector('.scene-name').textContent = chapters[index].name;
    section.append(caption);
    return {nodes, goal: caption.querySelector('.scene-goal'), score: caption.querySelector('.scene-score')};
  });
  function updateCaptions() {
    pauseMotion.checked = state.paused;
    const completed = scenes.filter(s => s.complete).length;
    const score = state.score ? state.score + ' pts' : '';
    captions.forEach((caption, zone) => {
      const remaining = goalTargets(zone).filter(t => !t.taken);
      let goal = chapters[zone].goal;
      if (state.paused) goal = touchInput.matches ? 'Paused. Tap the scene to resume.' : 'Paused. Press P to resume.';
      else if (completed === chapters.length) goal = 'All five worlds complete. Welcome home!';
      else if (scenes[zone].complete) goal = 'Chapter complete · ' + completed + ' of 5 worlds cleared';
      else if (zone === 0 && remaining.length === chapters[zone].items.length) {
        goal = touchInput.matches ? 'Tap to fly and pulse · Hold and drag to steer' : 'Move to fly · Click to pulse · P to pause';
      } else if (zone === 4 && gateOpen(zone)) goal = 'Gate open. Fly through to dock.';
      else if (zone === 2) {
        const total = goalTargets(zone).length;
        goal = 'Fly to the lit relay · ' + (total - remaining.length) + ' of ' + total + ' linked';
      } else if (!remaining.some(t => t.kind === 'pod' || t.kind === 'meteor')) {
        const count = remaining.filter(t => t.kind !== 'gate').length;
        goal = chapters[zone].collect + ' · ' + count + ' left';
      }
      if (caption.goal.textContent !== goal) caption.goal.textContent = goal;
      if (caption.score.textContent !== score) caption.score.textContent = score;
      caption.nodes.forEach((node, i) => node.classList.toggle('done', scenes[i].complete));
    });
  }
  pauseMotion.closest('label').hidden = false;
  pauseMotion.addEventListener('change', () => pause(pauseMotion.checked));
  touchInput.addEventListener('change', updateCaptions);
  updateCaptions();

  function activate() {
    if (!canFly()) return false;
    activeUntil = performance.now() + 1200;
    hasFlown = true;
    playing = true;
    request();
    return true;
  }
  function clearInput() {
    releaseFinger();
    keys.clear();
    destination = null;
    tapPulse = false;
    ship.vx = ship.vy = 0;
    ship.turnRate = ship.bank = 0;
    playing = false;
    trail = [];
  }
  function syncSuspension() {
    const wasSuspended = state.suspended;
    editingFocus = !!document.activeElement?.closest(editing);
    state.suspended = editingFocus || uiOpen || document.hidden;
    if (state.suspended) clearInput();
    if (wasSuspended !== state.suspended) lastFrame = accumulator = 0;
    request();
  }
  function pause(paused) {
    state.paused = paused;
    savePreference('ll-motion', paused ? 'paused' : 'on');
    clearInput();
    updateCaptions();
    request();
  }

  const visibleRects = selector => [...document.querySelectorAll(selector)]
    .map(node => node.getBoundingClientRect())
    .filter(box => box.width && box.height && box.bottom > 0 && box.top < height);
  function controlRects() {
    const controls = visibleRects(interactive + ', .site-header, .scene-title, .scene-goal');
    // Reserve the whole drift path beside the camera cutout in landscape.
    if (safeLeft) controls.push({left: 0, right: safeLeft, top: 0, bottom: height});
    if (safeRight) controls.push({left: width - safeRight, right: width, top: 0, bottom: height});
    return controls;
  }
  const meetsControl = (x, y, padX, padY, boxes) => boxes.some(box =>
    x >= box.left - padX && x <= box.right + padX && y >= box.top - padY && y <= box.bottom + padY);

  function driftExtent(kind) {
    if (kind === 'firefly' || kind === 'mine') return [patrolX, patrolY];
    return [(kind === 'meteor' ? 23 : 4) * scale, (kind === 'gate' ? 3 : 8) * scale];
  }

  // Give touch targets room for their whole flight path and the browser's
  // fingertip hit adjustment. Keep the other objects still after a scroll.
  function placeTargets(encounter) {
    const boxes = window.logicReadingSpace?.rects() || visibleRects(layoutElements);
    const controls = controlRects();
    const previous = playing ? [] : [{x: ship.x, y: ship.y, pad: art.ship.size * scale * .4, dx: 0, dy: 0}];
    let anchors = anchorSets[encounter.zone];
    if (width < 650 && encounter.zone === 0) anchors = phonePortal;
    if (width <= 850 && encounter.zone !== 0) {
      const space = captions[encounter.zone].goal.parentElement.offsetHeight;
      anchors = compactField.map(([u, v]) => [u, (headerHeight + 32 + v * (space - 112)) / height]);
    }
    for (const target of encounter.targets) {
      if (target.taken) continue;
      const {kind} = target;
      const [driftX, driftY] = target.drop || reducedMotion.matches ? [0, 0] : driftExtent(kind);
      const padX = driftX + 26, padY = driftY + 26;
      const [currentX, currentY] = target.goal || target.anchor;
      const padding = art[kind].size * scale * .52;
      // Reserve each object's entire drift path. Two clear starting points
      // can otherwise turn into a mine sitting on top of the next lit relay.
      const remember = (x, y) => previous.push({x, y, pad: padding, dx: driftX, dy: driftY});
      function crowding(x, y) {
        let penalty = 0;
        for (const p of previous) {
          const dx = Math.max(0, Math.abs(p.x - x) - p.dx - driftX);
          const dy = Math.max(0, Math.abs(p.y - y) - p.dy - driftY);
          const overlap = p.pad + padding + 8 - Math.hypot(dx, dy);
          if (overlap > 0) penalty += 5 + overlap;
        }
        return penalty;
      }
      if (!placeDirty && encounter.placed && !meetsControl(currentX * width, currentY * height, padX, padY, controls) &&
          !meetsControl(currentX * width, currentY * height, driftX + padding, driftY + padding, boxes) &&
          !crowding(currentX * width, currentY * height)) {
        remember(currentX * width, currentY * height);
        continue;
      }
      const [u, v] = target.drop ? target.anchor : anchors[target.id];
      const justDropped = target.drop && !target.goal;
      let bestCost = Infinity, foundClear = false;
      function consider(x, y, offset) {
        x = clamp(x, padding, width - padding);
        y = clamp(y, padding, height - padding);
        const blocked = meetsControl(x, y, padX, padY, controls);
        if (blocked && foundClear) return;
        const overlap = boxes.reduce((area, box) => area +
          Math.max(0, Math.min(x + padding, box.right) - Math.max(x - padding, box.left)) *
          Math.max(0, Math.min(y + padding, box.bottom) - Math.max(y - padding, box.top)), 0);
        const touchesCopy = meetsControl(x, y, driftX + padding, driftY + padding, boxes);
        const cost = (touchesCopy ? 25 : 0) + overlap / (padding * padding) + crowding(x, y) + offset;
        if ((!blocked && !foundClear) || cost < bestCost) {
          target.goal = [x / width, y / height];
          bestCost = cost;
          foundClear = !blocked;
        }
      }
      for (let i = 0; i < 23; i++) {
        const angle = i * 2.4 + target.phase, spread = Math.sqrt(i) * .047;
        consider(clamp(u + Math.cos(angle) * spread, .065, .935) * width,
          clamp(v + Math.sin(angle) * spread, .12, .92) * height, i * .024);
        if (foundClear && !bestCost) break;
      }
      if (!foundClear || bestCost >= 5) {
        // Compact form layouts can fill the original spawn area. Look for the
        // nearest clear lane across the viewport before accepting an overlap.
        const compact = width < 400 && height < 720;
        for (let x = padding; x <= width - padding; x += compact ? 14 : 24) {
          for (let y = padding; y <= height - padding; y += compact ? 16 : 32) {
            if (!meetsControl(x, y, padX, padY, controls) &&
                (compact || !meetsControl(x, y, driftX + padding, driftY + padding, boxes)))
              consider(x, y, Math.hypot(x / width - u, y / height - v) * 12);
          }
        }
      }
      if (!encounter.placed || reducedMotion.matches || justDropped) target.anchor = [...target.goal];
      remember(target.goal[0] * width, target.goal[1] * height);
    }
    encounter.placed = true;
  }
  function positionTargets(dt = 0) {
    const t = reducedMotion.matches ? 0 : state.time;
    const covers = window.logicReadingSpace?.covers();
    for (const target of encounterTargets) {
      const {kind, anchor, phase, goal} = target;
      // Reflow chooses a destination. Glide there from the point that was drawn
      // in the last frame, including when a disclosure or the browser resizes.
      if (goal && dt > 0 && !reducedMotion.matches) {
        const dx = (goal[0] - anchor[0]) * width, dy = (goal[1] - anchor[1]) * height;
        const fraction = Math.min(1 - Math.exp(-dt * 3), (310 * dt) / Math.max(1, Math.hypot(dx, dy)));
        anchor[0] += (goal[0] - anchor[0]) * fraction;
        anchor[1] += (goal[1] - anchor[1]) * fraction;
      }
      let x = anchor[0] * width, y = anchor[1] * height;
      if (!reducedMotion.matches && !target.drop && !target.taken) {
        if (kind === 'firefly' || kind === 'mine') {
          const speed = kind === 'firefly' ? .76 : .53;
          x += Math.sin(t * speed + phase) * patrolX;
          y += Math.sin(t * speed * 2 + phase) * patrolY;
        } else {
          x += Math.sin(t * .43 + phase) * (kind === 'meteor' ? 23 : 4) * scale;
          y += Math.sin(t * .78 + phase) * (kind === 'gate' ? 3 : 8) * scale;
        }
      }
      const pad = radius(target) + 2;
      target.x = clamp(x, safeLeft + pad, width - safeRight - pad);
      target.y = clamp(y, pad, height - pad);
      target.occluded = covers && meetsControl(target.x, target.y, 0, 0, covers);
    }
  }
  let checkTouchClearance = false;
  function reflow() {
    layoutDirty = false;
    // The approach starts as the next section enters the viewport. By the
    // time its title reaches the sticky header the new environment is in view.
    destinationPosition = 0;
    let previousLanding = 0;
    const lastScroll = Math.max(0, document.documentElement.scrollHeight - height);
    for (let i = 1; i < sections.length; i++) {
      const top = sections[i].getBoundingClientRect().top;
      const landing = clamp(top + scrollY - clamp(height * .18, 120, 180), 0, lastScroll);
      const span = landing - previousLanding;
      const approach = Math.max(0, landing - height * .72,
        previousLanding + Math.min(height * .2, span * .3));
      const progress = clamp((scrollY - approach) / Math.max(1, landing - approach), 0, 1);
      destinationPosition += progress * progress * (3 - 2 * progress);
      previousLanding = landing;
    }
    for (const encounter of encounters) {
      if (placeDirty || checkTouchClearance) placeTargets(encounter);
    }
    placeDirty = checkTouchClearance = false;
  }
  function updateJourney(now) {
    const elapsed = Math.min(.08, (now - lastJourneyFrame) / 1000);
    lastJourneyFrame = now;
    const difference = destinationPosition - state.position;
    if (journeyReady && !difference) return;
    if (!journeyReady || reducedMotion.matches || Math.abs(difference) < .001) {
      state.position = destinationPosition;
    } else {
      // Smooth large wheel, scrollbar and anchor jumps through intermediate
      // encounters without adding a time-based animation to ordinary scrolling.
      const change = Math.min(Math.abs(difference) * (1 - Math.exp(-elapsed * 11)), elapsed * 4.5);
      state.position += Math.sign(difference) * change;
    }
    journeyReady = true;
    const previous = encounters;
    encounters = scenes.filter(encounter => weight(encounter.zone) > 0);
    for (const encounter of encounters) {
      if (!previous.includes(encounter)) encounter.placed = false;
      if (!encounter.placed) placeTargets(encounter);
    }
    encounterTargets = encounters.flatMap(encounter => encounter.targets);
    if (destination?.target && !weight(destination.target.zone)) destination.target = null;
    const zone = Math.round(state.position);
    if (zone !== state.zone) {
      state.zone = zone;
      document.body.dataset.zone = String(zone);
      document.dispatchEvent(new CustomEvent('worldzonechange', {detail: {zone, name: chapters[zone].name}}));
    }
    document.dispatchEvent(new CustomEvent('worldjourney', {detail: {position: state.position}}));
  }
  function resize() {
    const oldWidth = width, oldHeight = height;
    width = innerWidth; height = innerHeight;
    headerHeight = header.offsetHeight;
    const style = getComputedStyle(document.documentElement);
    safeLeft = parseFloat(style.getPropertyValue('--safe-left')) || 0;
    safeRight = parseFloat(style.getPropertyValue('--safe-right')) || 0;
    scale = width < 650 ? .75 : 1;
    // A short phone has narrow lanes beside the controls. Use the same
    // reduced travel for placement and drawing so targets remain distinct.
    const travel = width < 400 ? clamp((height - 464) / 280, .35, 1) : 1;
    patrolX = Math.min(width * .06, 70) * travel;
    patrolY = 21 * scale * travel;
    dpr = Math.min(devicePixelRatio || 1, lowPower() ? 1.25 : 1.75);
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    sky?.resize(lowPower());
    if (!hasFlown) {
      ship.x = width * (width <= 850 ? .85 : .76);
      ship.y = height * .54;
      if (width < 650 && height > 540) {
        ship.x = Math.min(width - 24, Math.max(285, ship.x));
        ship.y = Math.max(415, height * .63);
      }
    } else {
      ship.x *= width / oldWidth;
      ship.y *= height / oldHeight;
    }
    if (destination) {
      destination.pointerX *= width / oldWidth;
      destination.pointerY *= height / oldHeight;
      if (!destination.touch) {
        destination.sampleX = destination.pointerX;
        destination.sampleY = destination.pointerY;
      }
      setLanding(destination.pointerX, destination.pointerY);
    }
    trail = [];
    layoutDirty = placeDirty = true;
    request();
  }

  function burst(x, y, color, count) {
    if (reducedMotion.matches) return;
    for (let i = 0; i < count && sparks.length < 70; i++) {
      const angle = tau * i / count + state.time, speed = 24 + (i % 4) * 21;
      sparks.push({x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, age: 0, color});
    }
  }
  function collect(target) {
    if (target.taken) return;
    const value = art[target.kind].points;
    if (!value || (target.kind === 'relay' && target !== nextRelay(target.zone)) || (target.kind === 'gate' && !gateOpen(target.zone))) return;
    // Keep collected objects at the actual pickup point. Relays remain drawn
    // there, and pausing immediately after a pickup must freeze that frame.
    target.taken = true;
    target.goal = null;
    target.anchor = [target.x / width, target.y / height];
    state.score += value;
    burst(target.x, target.y, art[target.kind].color, 12);
    if (goalTargets(target.zone).every(t => t.taken)) {
      scenes[target.zone].complete = true;
    }
    updateCaptions();
  }
  function releaseCargo(target) {
    target.taken = true;
    const loot = target.kind === 'meteor' ? ['crystal', 'crystal'] : ['core'];
    const encounter = scenes[target.zone];
    loot.forEach((kind, i) => {
      const phase = target.phase + (i ? 2.6 : 0);
      const reach = (target.kind === 'meteor' ? 39 : 27) * scale;
      const x = clamp(target.x + Math.cos(phase) * reach, 22, width - 22);
      const y = clamp(target.y + Math.sin(phase) * reach, 22, height - 22);
      encounter.targets.push({id: encounter.targets.length, zone: target.zone, kind, anchor: [x / width, y / height],
        phase, x, y, drop: true, taken: false, cooldown: 0});
    });
    // Resolve the new loot against both the page and the other objects before
    // its first frame. An immediate tap should still hit the same shard.
    placeTargets(encounter);
    encounterTargets = encounters.flatMap(encounter => encounter.targets);
    positionTargets();
    burst(target.x, target.y, art[target.kind].color, 16);
    updateCaptions();
  }
  function pulse() {
    const now = performance.now();
    if (!canFly() || now - lastPulse < 420) return false;
    lastPulse = now;
    state.pulses++;
    sky?.ripple(ship.x, ship.y);
    const reach = Math.max(86, 135 * scale);
    rings.push({x: ship.x, y: ship.y, reach, age: 0});
    for (const target of encounterTargets) {
      if (!inPlay(target) || target.taken || distance(ship, target) > reach + radius(target)) continue;
      if (target.kind === 'pod' || target.kind === 'meteor') releaseCargo(target);
      if (target.kind === 'mine') {
        target.cooldown = 2.2;
        burst(target.x, target.y, '#9dcaff', 8);
      }
    }
    request();
    return true;
  }
  function bump(target) {
    const angle = Math.atan2(ship.y - target.y, ship.x - target.x);
    const gap = radius(target) + 22 * scale;
    ship.x = clamp(target.x + Math.cos(angle) * gap, 6, width - 6);
    ship.y = clamp(target.y + Math.sin(angle) * gap, 6, height - 6);
    ship.vx = 160 * Math.cos(angle); ship.vy = 160 * Math.sin(angle);
    shield = .85;
    state.bumps++;
    burst(ship.x, ship.y, '#9edfff', 9);
  }
  // When the trailing position falls outside the viewport, take the nearest
  // end of the remaining chord that keeps the hull on screen.
  function fitAlongEdge(preferred, fixed, gap, min, max) {
    const span = Math.sqrt(Math.max(0, gap * gap - fixed * fixed));
    const offset = preferred < 0 ? -span : span;
    return offset >= min && offset <= max ? offset : -offset;
  }
  function setLanding(x, y) {
    const {gap, touch} = destination;
    const inset = art.ship.size * scale * .4;
    const backX = touch ? 0 : -gap * Math.cos(destination.course);
    const backY = touch ? -gap : -gap * Math.sin(destination.course);
    const minX = safeLeft + inset - x, maxX = width - safeRight - inset - x;
    const top = touch && destination.target ? headerHeight : 0;
    const minY = top + inset - y, maxY = height - inset - y;
    let dy = clamp(backY, minY, maxY);
    const alongX = dy === backY ? backX : fitAlongEdge(backX, dy, gap, minX, maxX);
    const dx = clamp(alongX, minX, maxX);
    if (!touch && dx !== alongX) {
      dy = clamp(fitAlongEdge(backY, dx, gap, minY, maxY), minY, maxY);
    }
    destination.x = x + dx;
    destination.y = y + dy;
    if (!touch) destination.heading = Math.atan2(-dy, -dx);
  }
  function keepPointerClear(dt) {
    if (!destination) return;
    const {pointerX, pointerY, x, y, gap} = destination;
    const dx = ship.x - pointerX, dy = ship.y - pointerY;
    if (dx * dx + dy * dy >= gap * gap) return;
    // When the approach crosses the pointer, steer around its clear area.
    const heading = Math.atan2(y - pointerY, x - pointerX);
    const angle = dx || dy ? Math.atan2(dy, dx) : heading;
    const turn = turnBetween(angle, heading);
    const next = angle + clamp(turn, -dt * 8, dt * 8);
    const nextX = pointerX + Math.cos(next) * gap, nextY = pointerY + Math.sin(next) * gap;
    if (nextX < 6 || nextY < 6 || nextX > width - 6 || nextY > height - 6) {
      ship.x = x; ship.y = y;
    } else {
      ship.x = nextX; ship.y = nextY;
    }
  }
  function updateLanding(dt) {
    const {pointerX, pointerY, target} = destination;
    if (destination.touch) {
      if (target && !target.taken) {
        // Follow tapped cargo without landing under the original fingertip.
        setLanding(target.x, target.y);
        if (Math.hypot(destination.x - pointerX, destination.y - pointerY) < destination.gap) {
          setLanding(pointerX, pointerY);
          // If a reflow moved the target beyond the fingertip, approach from
          // the side it moved to. Staying above the tap would miss it.
          if (distance(destination, target) > destination.gap + radius(target) + 15) {
            const dx = target.x - pointerX, dy = target.y - pointerY;
            const reach = Math.max(1, destination.gap / Math.max(1, Math.hypot(dx, dy)));
            const inset = art.ship.size * scale * .4;
            destination.x = clamp(pointerX + dx * reach, inset, width - inset);
            destination.y = clamp(pointerY + dy * reach, headerHeight + inset, height - inset);
          }
        }
      }
      return;
    }
    const courseChange = turnBetween(destination.course, destination.wantedCourse);
    if (Math.abs(courseChange) > .001) {
      destination.course += clamp(courseChange * (1 - Math.exp(-10 * dt)), -6 * dt, 6 * dt);
      setLanding(pointerX, pointerY);
    } else if (destination.course !== destination.wantedCourse) {
      destination.course = destination.wantedCourse;
      setLanding(pointerX, pointerY);
    }
  }
  function glideToPointer(dt, maxSpeed) {
    const {pointerX, pointerY, gap, touch} = destination;
    const toX = pointerX - ship.x, toY = pointerY - ship.y;
    const range = Math.hypot(toX, toY);
    const inset = art.ship.size * scale * .4;
    let aimX = destination.x, aimY = destination.y;

    // On a reversal, steer toward a point partway around the cursor. This
    // bends the flight path without moving the hull directly onto a circle.
    const edgeDistance = Math.min(pointerX, width - pointerX, pointerY, height - pointerY);
    if (range > 1 && edgeDistance > gap + inset) {
      const radial = Math.atan2(-toY, -toX);
      const sweep = turnBetween(radial, Math.atan2(aimY - pointerY, aimX - pointerX));
      const tangent = Math.acos(Math.min(1, gap * .82 / range)) + Math.acos(.82);
      if (Math.abs(sweep) > tangent) {
        const guide = radial + Math.sign(sweep) * tangent;
        aimX = pointerX + gap * Math.cos(guide);
        aimY = pointerY + gap * Math.sin(guide);
      }
    }

    // A damped spring retains velocity across input events. Limit thrust on
    // long flicks and let drag finish the last few pixels of the approach.
    const dx = aimX - ship.x, dy = aimY - ship.y;
    const gain = Math.min(5, maxSpeed / Math.max(1, Math.hypot(dx, dy)));
    const dvx = dx * gain - ship.vx, dvy = dy * gain - ship.vy;
    const response = Math.min(1 - Math.exp(-20 * dt), maxSpeed * 5 * dt / Math.max(1, Math.hypot(dvx, dvy)));
    ship.vx += dvx * response;
    ship.vy += dvy * response;
    const nextX = ship.x + ship.vx * dt, nextY = ship.y + ship.vy * dt;
    ship.x = clamp(nextX, inset, width - inset);
    ship.y = clamp(nextY, inset, height - inset);
    if (ship.x !== nextX) ship.vx = 0;
    if (ship.y !== nextY) ship.vy = 0;

    const speed = Math.hypot(ship.vx, ship.vy);
    const remaining = distance(ship, destination);
    if (remaining < .35 && speed < 4) {
      ship.x = destination.x; ship.y = destination.y;
      ship.vx = ship.vy = ship.turnRate = 0;
    } else if (speed > 4) {
      // Mouse flight looks toward the cursor. Touch flight looks along the
      // approach above the finger, so the nose holds its heading on arrival.
      const lookX = (touch ? aimX : pointerX) - ship.x, lookY = (touch ? aimY : pointerY) - ship.y;
      const lookDistance = Math.hypot(lookX, lookY);
      const lead = Math.min(.09, .6 * lookDistance / speed);
      const sight = lookDistance > 1
        ? Math.atan2(lookY + ship.vy * lead, lookX + ship.vx * lead)
        : destination.heading;
      const heading = destination.heading + turnBetween(destination.heading, sight) * Math.min(1, remaining / (art.ship.size * scale));
      const yawAcceleration = clamp(144 * turnBetween(ship.angle, heading) - 24 * ship.turnRate, -42, 42);
      ship.turnRate = clamp(ship.turnRate + yawAcceleration * dt, -6.4, 6.4);
      ship.angle += ship.turnRate * dt;
    }
    const roll = clamp(ship.turnRate * .18, -.82, .82) * Math.min(1, speed / (180 * scale));
    ship.bank += (roll - ship.bank) * (1 - Math.exp(-10 * dt));
    if (Math.abs(ship.bank) < .001 && !roll) ship.bank = 0;
  }
  function moveShip(dt) {
    let x = Number(keys.has('d') || keys.has('arrowright')) - Number(keys.has('a') || keys.has('arrowleft'));
    let y = Number(keys.has('s') || keys.has('arrowdown')) - Number(keys.has('w') || keys.has('arrowup'));
    const speed = clamp(Math.max(width, height) * .98, 660, 1550);
    const landing = x || y ? null : destination;
    if (landing) {
      updateLanding(dt);
      if (!reducedMotion.matches) {
        glideToPointer(dt, speed);
        return;
      }
    }
    ship.turnRate = 0;
    ship.bank = reducedMotion.matches ? 0 : ship.bank * Math.exp(-12 * dt);
    if (Math.abs(ship.bank) < .001) ship.bank = 0;
    let heading = destination?.heading;
    let dx = 0, dy = 0;
    if (x || y) {
      heading = Math.atan2(y, x);
      const mag = Math.hypot(x, y);
      x *= speed * .66 / mag; y *= speed * .66 / mag;
    } else if (landing) {
      dx = landing.x - ship.x; dy = landing.y - ship.y;
      const gain = Math.min(7, speed / Math.max(1, Math.hypot(dx, dy)));
      x = dx * gain; y = dy * gain;
    }
    const ease = 1 - Math.exp(-dt * 15);
    ship.vx += (x - ship.vx) * ease;
    ship.vy += (y - ship.vy) * ease;
    const stepX = ship.vx * dt, stepY = ship.vy * dt;
    const remainingSquared = dx * dx + dy * dy;
    // Finish the approach on the step that would pass the landing point.
    if (landing && (remainingSquared < .25 || stepX * dx + stepY * dy >= remainingSquared)) {
      ship.x = landing.x; ship.y = landing.y;
      ship.vx = ship.vy = 0;
    } else {
      ship.x = clamp(ship.x + stepX, 6, width - 6);
      ship.y = clamp(ship.y + stepY, 6, height - 6);
    }
    return heading;
  }
  function step(dt) {
    state.time += dt;
    positionTargets(dt);
    shield = Math.max(0, shield - dt);
    for (const target of encounterTargets) target.cooldown = Math.max(0, target.cooldown - dt);
    if (playing) {
      const fromX = ship.x, fromY = ship.y;
      const heading = moveShip(dt);
      if (tapPulse && destination && distance(ship, destination) < 48 * scale && pulse()) tapPulse = false;
      for (const target of encounterTargets) {
        if (!inPlay(target) || target.taken) continue;
        // An explicitly aimed pickup stays reachable across the steering gap.
        // Obstacles still collide with the visible hull.
        const aimedPickup = art[target.kind].points && destination?.target === target &&
          distance(ship, destination) < 18 * scale && distance(ship, target) <= destination.gap + radius(target) + 18;
        if (!aimedPickup && distance(ship, target) > radius(target) + 11 * scale) continue;
        if (target.kind === 'mine') {
          if (!shield && !target.cooldown) bump(target);
        } else if (target.kind === 'pod' || target.kind === 'meteor') {
          if (!shield) bump(target);
        } else collect(target);
      }
      if (reducedMotion.matches) keepPointerClear(dt);
      if (Math.hypot(ship.x - fromX, ship.y - fromY) > 8 * dt) {
        if (heading !== undefined) {
          ship.angle += turnBetween(ship.angle, heading) * (1 - Math.exp(-dt * 14));
        }
        if (!reducedMotion.matches && state.time - lastTrail > .016) {
          const exhaust = art.ship.size * scale * .36;
          trail.push({x: ship.x - exhaust * Math.cos(ship.angle), y: ship.y - exhaust * Math.sin(ship.angle), age: 0});
          lastTrail = state.time;
        }
      }
    }
    for (const p of sparks) { p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; }
    for (const items of [rings, trail]) for (const item of items) item.age += dt;
    sparks = sparks.filter(p => p.age < .55);
    rings = rings.filter(r => r.age < .44);
    trail = trail.filter(p => p.age < .28);
  }

  // Reuse small soft lights rather than applying a blur to every sprite on
  // every frame. The dark edge keeps the ship visible over bright waterfalls.
  function makeLight(color, edge) {
    const stamp = document.createElement('canvas');
    stamp.width = stamp.height = 96;
    const brush = stamp.getContext('2d');
    const gradient = brush.createRadialGradient(48, 48, 0, 48, 48, 48);
    gradient.addColorStop(0, color);
    gradient.addColorStop(.32, edge);
    gradient.addColorStop(.69, color + '11');
    gradient.addColorStop(1, color + '00');
    brush.fillStyle = gradient;
    brush.fillRect(0, 0, 96, 96);
    return stamp;
  }
  const lights = {
    engine: makeLight('#a5ffff', '#21caff80'),
    shadow: makeLight('#04142b', '#03102890'),
    crystal: makeLight('#82fff7', '#15dbdd44'),
    relay: makeLight('#e1b4ff', '#af60ff86'),
    core: makeLight('#fff4b4', '#ffb13e58'),
    gate: makeLight('#c2fffd', '#22ffdd8a')
  };
  function engine(side) {
    const speed = Math.min(1, Math.hypot(ship.vx, ship.vy) / 640);
    const thrust = reducedMotion.matches ? .3 : .44 + speed * .75 + .06 * Math.sin(state.time * 12);
    const x = -side * .34;
    const length = side * (.27 + .36 * thrust);
    ctx.drawImage(lights.engine, x - .69 * length, -side * .27, length, side * .54);
    ctx.beginPath();
    ctx.moveTo(x + 2, -side * .05);
    ctx.lineTo(x - length * .72, 0);
    ctx.lineTo(x + 2, side * .05);
    ctx.fillStyle = '#a2faff';
    ctx.fill();
  }
  function sprite(kind, x, y, angle = 0, opacity = 1) {
    const {cell, size} = art[kind], side = size * scale;
    textResponse?.addBody(x, y, side * .36, opacity);
    ctx.save();
    ctx.translate(x, y); ctx.rotate(angle); ctx.globalAlpha = opacity;
    if (kind === 'ship' || kind === 'gate' || kind === 'relay') {
      const halfHeight = side * (kind === 'ship' ? .55 : .76);
      ctx.drawImage(lights.shadow, -side * .76, -halfHeight, side * 1.52, halfHeight * 2);
    }
    if (kind === 'ship') engine(side);
    else if (kind !== 'gate' && lights[kind] && opacity > .5) {
      ctx.drawImage(lights[kind], -side * .82, -side * .82, side * 1.64, side * 1.64);
    }
    if (kind === 'ship' && ship.bank && !reducedMotion.matches) {
      // Project roll about the nose-to-tail axis onto the illustrated wings.
      ctx.transform(1, 0, .34 * Math.sin(ship.bank), Math.cos(ship.bank), 0, 0);
    }
    if (atlas.complete && atlas.naturalWidth) {
      const cellSize = atlas.naturalWidth / 3;
      ctx.drawImage(atlas, (cell % 3) * cellSize, Math.floor(cell / 3) * cellSize,
        cellSize, cellSize, -side / 2, -side / 2, side, side);
    } else {
      ctx.fillStyle = art[kind].color;
      ctx.beginPath(); ctx.moveTo(side * .3, 0); ctx.lineTo(-side * .2, side * .2);
      ctx.lineTo(-side * .2, -side * .2); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  function circle(x, y, radius, color, alpha = 1, lineWidth = 1.5) {
    ctx.save();
    ctx.globalAlpha = alpha; ctx.lineWidth = lineWidth; ctx.strokeStyle = color;
    ctx.beginPath(); ctx.arc(x, y, radius, 0, tau); ctx.stroke(); ctx.restore();
  }
  function drawGate(target, visibility, time) {
    const r = radius(target) + 6 * scale;
    const {x, y, zone} = target;
    const cores = scenes[zone].targets.filter(t => t.kind === 'core' && t.taken).length;
    const open = gateOpen(zone);
    ctx.save();
    ctx.globalAlpha = visibility;
    if (open) {
      ctx.translate(x, y);
      ctx.rotate(.45);
      // Keep the light inside the oblique ring of the illustrated gate.
      ctx.scale(.63, 1);
      ctx.drawImage(lights.gate, -r, -r, r * 2, r * 2);
      circle(0, 0, r * (.53 + .08 * Math.sin(time * 3)), '#abffeb', .82 * visibility);
    } else {
      for (let i = 0; i < 3; i++) {
        const slot = x + (i - 1) * 13 * scale;
        ctx.fillStyle = i < cores ? art.core.color : '#071322';
        ctx.beginPath();
        ctx.arc(slot, y + r, 4 * scale, 0, tau);
        ctx.fill();
        ctx.strokeStyle = art.core.color;
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  function drawEncounter(encounter) {
    const visibility = weight(encounter.zone);
    const t = reducedMotion.matches ? 0 : state.time;
    const relay = nextRelay(encounter.zone);
    if (encounter.zone === 2) {
      const nodes = encounter.targets.filter(target => target.kind === 'relay');
      ctx.save();
      ctx.beginPath();
      for (const node of nodes) {
        ctx.lineTo(node.x, node.y);
        if (!node.taken) break;
      }
      ctx.globalAlpha = visibility; ctx.setLineDash([3, 7]); ctx.strokeStyle = '#cdaaffaa'; ctx.lineWidth = 1.5;
      ctx.stroke(); ctx.restore();
    }
    for (const target of encounter.targets) {
      const {kind, x, y, phase, taken, cooldown} = target;
      if (taken && kind !== 'relay' && kind !== 'gate') continue;
      let alpha = .96, angle = Math.sin(t * .7 + phase) * .09;
      if (kind === 'relay') {
        alpha = target === relay ? 1 : taken ? .75 : .46;
        if (target === relay) circle(x, y, radius(target) + 5 + Math.sin(t * 2) * 2, art.relay.color, .8 * visibility);
      } else if (kind === 'gate') {
        alpha = gateOpen(encounter.zone) ? 1 : .83;
        angle = 0;
      } else if (kind === 'mine' || kind === 'meteor') {
        angle = Math.sin(t * .42 + phase) * .36;
        if (cooldown) alpha = .25;
      } else if (kind === 'firefly') angle = Math.sin(t * 1.7 + phase) * .25;
      sprite(kind, x, y, angle, alpha * visibility);
      if (kind === 'gate') drawGate(target, visibility, t);
      if (target === destination?.target && !taken && kind !== 'relay' && kind !== 'gate') {
        circle(x, y, radius(target) + 6, art[kind].color, .75 * visibility, 1);
      }
    }
  }
  function drawWorld() {
    textResponse?.beginFrame();
    sky?.draw(state.time, state.position, playing ? ship : null);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    for (const encounter of encounters) drawEncounter(encounter);
    ctx.save();
    ctx.lineCap = 'round';
    for (const halo of [true, false]) {
      ctx.strokeStyle = halo ? '#27b7ff' : '#b4ffff';
      for (let i = 1; i < trail.length; i++) {
        const a = trail[i - 1], b = trail[i], strength = 1 - a.age / .28;
        ctx.globalAlpha = strength * (halo ? .19 : .86);
        ctx.lineWidth = (halo ? 10 : 3.4) * strength * scale;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
    }
    ctx.restore();
    for (const r of rings) {
      const progress = r.age / .44;
      circle(r.x, r.y, reducedMotion.matches ? 22 : 8 + (r.reach - 8) * progress,
        '#a6f9ff', 1 - progress, 2);
    }
    for (const p of sparks) {
      ctx.globalAlpha = 1 - p.age / .55; ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, 2.5 * scale, 2.5 * scale);
    }
    ctx.globalAlpha = 1;
    sprite('ship', ship.x, ship.y, ship.angle);
    if (shield) circle(ship.x, ship.y, 25 * scale, '#c0ecff', shield / .85);
    textResponse?.render(canFly());
    window.logicReadingSpace?.clear(ctx);
  }
  function frame(now) {
    raf = 0;
    const layoutChanged = layoutDirty;
    if (layoutChanged) reflow();
    updateJourney(now);
    positionTargets();
    if (!canFly()) {
      lastFrame = accumulator = 0;
      drawWorld();
      if (state.position !== destinationPosition) request();
      return;
    }
    // A pointer crossing the page once must not leave the renderer running
    // at active flight speed while the visitor reads the rest of the site.
    const active = playing && (now < activeUntil || keys.size || tapPulse || rings.length ||
      sparks.length || Math.hypot(ship.vx, ship.vy) > 3);
    const interval = 1000 / (active ? (lowPower() ? 30 : 60) : 24);
    if (lastFrame && now - lastFrame < interval - 1) {
      if (layoutChanged) drawWorld();
      request(); return;
    }
    accumulator += lastFrame ? Math.min((now - lastFrame) / 1000, .08) : 0;
    lastFrame = now;
    while (accumulator >= 1 / 60) { step(1 / 60); accumulator -= 1 / 60; }
    drawWorld(); state.frames++;
    const travelling = destination && distance(ship, destination) > 2;
    if (reducedMotion.matches && !travelling && !tapPulse && !keys.size && Math.hypot(ship.vx, ship.vy) < 2 &&
        !rings.length && !shield && !encounterTargets.some(target => target.cooldown > 0)) {
      lastFrame = accumulator = 0;
      return;
    }
    request();
  }
  function request() { if (!raf && !document.hidden) raf = requestAnimationFrame(frame); }

  function targetAt(x, y) {
    let closest = null, nearest = Infinity;
    for (const item of encounterTargets) {
      if (item.taken || !inPlay(item)) continue;
      const range = Math.hypot(x - item.x, y - item.y);
      // Released shards can overlap. Prefer the center the player aimed at,
      // with the last-painted item winning an exact tie.
      if (range <= art[item.kind].size * scale / 2 && range <= nearest) {
        closest = item;
        nearest = range;
      }
    }
    return closest;
  }
  function steerTo(x, y, {touch = false, pulseOnArrival = touch} = {}) {
    if (!activate()) return;
    const previous = destination;
    const target = touch && !pulseOnArrival ? null : targetAt(x, y);
    destination = {pointerX: x, pointerY: y, touch, gap: touch ? fingerGap : mouseGap, target,
      heading: previous?.heading ?? ship.angle};
    if (!touch) {
      // Use mouse travel for the trailing side. Accumulate subpixel events
      // so a slow sweep steers and a tiny tremor at rest keeps its course.
      const lastMouse = previous && !previous.touch ? previous : null;
      const sampleX = lastMouse?.sampleX ?? ship.x, sampleY = lastMouse?.sampleY ?? ship.y;
      const dx = x - sampleX, dy = y - sampleY;
      const newCourse = !lastMouse || dx * dx + dy * dy >= 16;
      destination.wantedCourse = newCourse && (dx || dy) ? Math.atan2(dy, dx) : lastMouse?.wantedCourse ?? ship.angle;
      destination.course = reducedMotion.matches ? destination.wantedCourse : lastMouse?.course ?? destination.wantedCourse;
      destination.sampleX = newCourse ? x : sampleX;
      destination.sampleY = newCourse ? y : sampleY;
    }
    setLanding(x, y);
    // A tap flies toward its landing above the finger. Repeated taps there
    // keep the arrival heading.
    const inputMoved = !previous || x !== previous.pointerX || y !== previous.pointerY || touch !== previous.touch;
    const dx = destination.x - ship.x, dy = destination.y - ship.y;
    if (touch && inputMoved && (dx || dy)) {
      destination.heading = Math.atan2(dy, dx);
    }
    tapPulse = pulseOnArrival;
  }
  function releaseFinger() {
    if (finger) clearTimeout(finger.timer);
    finger = null;
  }
  let lastPointerType = '';
  document.addEventListener('pointerdown', event => {
    lastPointerType = event.pointerType;
    if (lastPointerType !== 'touch') tapPoint = null;
  }, {passive: true});
  document.addEventListener('touchstart', event => {
    releaseFinger();
    lastPointerType = 'touch';
    tapPoint = null;
    ignoreTouchClick = event.touches.length !== 1;
    if (ignoreTouchClick || event.target.closest(interactive) || getSelection()?.isCollapsed === false) return;
    const point = event.touches[0];
    const contact = {startX: point.clientX, startY: point.clientY, x: point.clientX, y: point.clientY, steering: false};
    finger = contact;
    if (!canFly()) return;
    // Only a stationary hold claims the drag. Early movement belongs to the
    // browser for this entire contact, even if the finger subsequently stops.
    contact.timer = setTimeout(() => {
      if (getSelection()?.toString()) { releaseFinger(); return; }
      contact.steering = true;
      steerTo(contact.x, contact.y, {touch: true, pulseOnArrival: false});
    }, holdToSteerMs);
  }, {passive: true});
  // Register before contact so the first move of an armed drag is cancelable
  // on mobile WebKit as well. Ordinary swipes never cancel a browser event.
  document.body.addEventListener('touchmove', event => {
    if (!finger) return;
    if (event.touches.length !== 1 || !event.cancelable || getSelection()?.isCollapsed === false) {
      ignoreTouchClick = true;
      releaseFinger();
      return;
    }
    const point = event.touches[0];
    finger.x = point.clientX; finger.y = point.clientY;
    if (!finger.steering) {
      if (Math.hypot(finger.x - finger.startX, finger.y - finger.startY) > holdSlop) {
        ignoreTouchClick = true;
        releaseFinger();
      }
      return;
    }
    event.preventDefault();
    ignoreTouchClick = true;
    steerTo(finger.x, finger.y, {touch: true, pulseOnArrival: false});
  }, {passive: false});
  document.addEventListener('touchend', event => {
    if (finger && !ignoreTouchClick && !event.touches.length) {
      const point = event.changedTouches[0];
      tapPoint = {x: point.clientX, y: point.clientY};
    }
    releaseFinger();
  }, {passive: true});
  document.addEventListener('touchcancel', () => { ignoreTouchClick = true; releaseFinger(); }, {passive: true});
  document.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || event.buttons || finger || event.target.closest('#mobileNav')) return;
    steerTo(event.clientX, event.clientY);
  }, {passive: true});
  document.addEventListener('click', event => {
    if (!event.detail || event.defaultPrevented || event.target.closest(interactive) || getSelection()?.toString()) return;
    // WebKit can label a tap's compatibility click as a mouse click. Use
    // the originating contact and its unadjusted coordinates for flight.
    const touch = lastPointerType === 'touch' || event.pointerType === 'touch' || event.sourceCapabilities?.firesTouchEvents;
    if (touch && ignoreTouchClick) return;
    const x = touch && tapPoint ? tapPoint.x : event.clientX;
    const y = touch && tapPoint ? tapPoint.y : event.clientY;
    tapPoint = null;
    // A returning touch player can resume a saved pause by tapping the playfield.
    if (touch && state.paused && !state.suspended) pause(false);
    steerTo(x, y, {touch});
    if (!touch) pulse();
  });
  const flightKeys = new Set(['a','s','d','w','arrowup','arrowdown','arrowleft','arrowright',' ']);
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey ||
        event.target.closest(editing) || uiOpen) return;
    const key = event.key.toLowerCase();
    if (key === 'p' && !event.repeat) { pause(!state.paused); return; }
    // Leave native Space activation on focused links, buttons and disclosures.
    if (!flightKeys.has(key) || (event.target.closest(interactive) && key === ' ')) return;
    if (!activate()) return;
    event.preventDefault();
    if (key === ' ') { if (!event.repeat) pulse(); }
    else { destination = null; tapPulse = false; keys.add(key); }
  });
  document.addEventListener('keyup', event => keys.delete(event.key.toLowerCase()));
  document.addEventListener('focusin', syncSuspension);
  document.addEventListener('focusout', () => queueMicrotask(syncSuspension));
  document.addEventListener('visibilitychange', syncSuspension);
  addEventListener('blur', clearInput);
  function checkLayout() { checkTouchClearance = layoutDirty = true; request(); }
  let scrollTimer;
  addEventListener('scroll', () => {
    if (finger) { ignoreTouchClick = true; releaseFinger(); }
    layoutDirty = true;
    request();
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(checkLayout, 100);
  }, {passive: true});
  addEventListener('resize', resize, {passive: true});
  document.addEventListener('worldlayoutchange', checkLayout);
  document.addEventListener('worldreadingspacechange', checkLayout);
  document.addEventListener('worldlock', event => { uiOpen = event.detail; syncSuspension(); });
  reducedMotion.addEventListener('change', () => { clearInput(); request(); });
  const observer = new ResizeObserver(checkLayout);
  sections.forEach(section => observer.observe(section));
  canvas.addEventListener('contextrestored', request);
  atlas.addEventListener('load', request);
  document.fonts?.ready.then(() => { layoutDirty = placeDirty = true; request(); });

  Object.defineProperty(window, 'logicWorld', {value: Object.freeze({
    snapshot: () => ({
      zone: state.zone, position: state.position,
      encounters: encounters.map(({zone}) => ({zone, weight: weight(zone)})),
      name: chapters[state.zone].name, mode: state.paused ? 'paused' : state.suspended ? 'suspended' : 'pilot',
      score: state.score, pilot: canFly(), paused: state.paused, suspended: state.suspended,
      frames: state.frames, pulses: state.pulses, bumps: state.bumps, complete: scene().complete,
      ship: {x: ship.x, y: ship.y}, dpr, rafScheduled: !!raf,
      targets: scene().targets.map(t => ({id: t.id, kind: t.kind, x: t.x, y: t.y, collected: t.taken, cooldown: t.cooldown})),
      collected: scenes.map(s => s.targets.filter(t => t.taken).length)
    })
  })});
  document.body.dataset.zone = '0';
  resize();
})();
