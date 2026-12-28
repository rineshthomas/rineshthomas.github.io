(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const header = document.querySelector('.site-header');
  const menu = byId('mobileNav');
  const menuToggle = byId('menuToggle');
  const signalLayout = () => document.dispatchEvent(new Event('worldlayoutchange'));
  const compact = matchMedia('(max-width: 850px)');

  function setMenu(open) {
    if (open === !menu.hidden) return;
    menu.hidden = !open;
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
    menuToggle.querySelector('use').setAttribute('href', open ? '#i-close' : '#i-menu');
    document.dispatchEvent(new CustomEvent('worldlock', {detail: open}));
  }
  menuToggle.hidden = false;
  menuToggle.addEventListener('click', () => setMenu(menu.hidden));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !menu.hidden) {
      setMenu(false);
      menuToggle.focus({preventScroll: true});
    }
  });
  document.addEventListener('click', event => {
    if (menu.hidden || menuToggle.contains(event.target)) return;
    if (!menu.contains(event.target) || event.target.closest('a')) setMenu(false);
  });
  document.addEventListener('focusin', event => {
    if (!menu.hidden && !header.contains(event.target)) setMenu(false);
  });
  compact.addEventListener('change', () => setMenu(false));
  const shadeHeader = () => header.classList.toggle('scrolled', scrollY > 8);
  shadeHeader();
  addEventListener('scroll', shadeHeader, {passive: true});

  const sections = document.querySelectorAll('.world-section');
  const links = header.querySelectorAll('nav a[href^="#"], .header-cta');
  function markSection(zone) {
    for (const link of links) {
      if (link.hash === '#' + sections[zone].id) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }
  markSection(window.logicWorld?.snapshot().zone ?? 0);
  document.addEventListener('worldzonechange', event => markSection(event.detail.zone));
  document.querySelectorAll('details').forEach(item => item.addEventListener('toggle', signalLayout));

  // Only the active example is in the tab order. Tab-list arrows belong to
  // the example selector, even though the same keys steer on the playfield.
  const tabList = document.querySelector('.example-tabs');
  const tabs = [...tabList.querySelectorAll('[role="tab"]')];
  function chooseExample(selected) {
    for (const tab of tabs) {
      const active = tab === selected;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      byId(tab.getAttribute('aria-controls')).inert = !active;
    }
    signalLayout();
  }
  tabs.forEach(tab => tab.addEventListener('click', () => chooseExample(tab)));
  tabList.addEventListener('keydown', event => {
    const index = tabs.indexOf(event.target);
    const next = {
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0, End: tabs.length - 1
    }[event.key];
    if (next === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    chooseExample(tabs[next]);
    tabs[next].focus();
  });
  tabList.hidden = false;

  const form = byId('briefForm');
  const service = byId('briefType');
  const email = byId('briefEmail');
  const idea = byId('briefIdea');
  const result = byId('briefResult');
  const preview = byId('briefPreview');
  const status = byId('briefStatus');
  if (navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches) {
    // After a turn, Chrome can leave a landscape scroll offset in the
    // portrait layout. Only follow destinations the reader is still at.
    let width = innerWidth, landscape = width > innerHeight, aligned = null;
    const atTop = node => Math.abs(node.getBoundingClientRect().top - header.offsetHeight) < 12;
    function rememberDestination() {
      if (width !== innerWidth) return;
      const linked = location.hash ? byId(location.hash.slice(1)) : null;
      if (!result.hidden && atTop(result)) aligned = result;
      else aligned = linked?.matches('.world-section') && atTop(linked) ? linked : null;
    }
    addEventListener('scroll', rememberDestination, {passive: true});
    addEventListener('hashchange', rememberDestination);
    addEventListener('resize', () => {
      if (width === innerWidth) return; // Toolbar and keyboard height changes.
      width = innerWidth;
      const nextLandscape = width > innerHeight;
      if (landscape === nextLandscape) return;
      landscape = nextLandscape;
      const field = document.activeElement;
      const editing = form.contains(field) && field.matches('input, select, textarea:not([readonly])');
      const target = editing ? field : aligned;
      if (target) requestAnimationFrame(() => {
        target.scrollIntoView({behavior: 'instant', block: editing ? 'center' : 'start'});
      });
    });
  }
  const prompts = {
    'Game engineering': idea.placeholder,
    'AI tools & automation': 'Which task takes too long? What should your team review?',
    'Web, apps & cloud': 'Who will use it? Which platforms or services should it connect to?',
    'A bit of everything': 'What do you want to build or fix? What exists today?'
  };

  function updatePrompt() {
    idea.placeholder = prompts[service.value];
  }
  function invalidateBrief() {
    if (result.hidden) return;
    result.hidden = true;
    status.textContent = '';
    preview.value = '';
    signalLayout();
  }
  document.querySelectorAll('[data-service]').forEach(link => {
    link.addEventListener('click', () => {
      if (service.value !== link.dataset.service) {
        service.value = link.dataset.service;
        updatePrompt();
        invalidateBrief();
      }
    });
  });
  function setError(field, invalid) {
    byId(field.getAttribute('aria-describedby')).hidden = !invalid;
    if (invalid) field.setAttribute('aria-invalid', 'true');
    else field.removeAttribute('aria-invalid');
  }
  form.addEventListener('input', event => {
    const field = event.target;
    if (field === preview) return;
    if (field === email || field === idea) setError(field, false);
    invalidateBrief();
  });
  service.addEventListener('change', () => {
    updatePrompt();
    invalidateBrief();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const ideaBad = idea.value.trim().length < 3;
    const emailBad = !email.validity.valid;
    setError(idea, ideaBad);
    setError(email, emailBad);
    if (ideaBad || emailBad) {
      invalidateBrief();
      (ideaBad ? idea : email).focus();
      return;
    }
    preview.value = [
      'PROJECT BRIEF — LOGICLEAP TECHNOLOGIES', '',
      'Name: ' + (byId('briefName').value.trim() || 'Not provided'),
      'Email: ' + (email.value.trim() || 'Not provided'),
      'Project: ' + service.value, '',
      'IDEA / CHALLENGE', idea.value.trim(), '',
      'TIMELINE / CONSTRAINTS', byId('briefTiming').value.trim() || 'To discuss'
    ].join('\n');
    result.hidden = false;
    status.textContent = 'Brief created locally. Nothing has been sent.';
    signalLayout();
    result.querySelector('h3').focus({preventScroll: true});
    result.scrollIntoView({block: 'start', behavior: event.submitter?.matches(':focus-visible') ? 'instant' : 'auto'});
  });
  byId('copyBrief').addEventListener('click', async () => {
    const text = preview.value;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      if (text === preview.value) status.textContent = 'Copied. Paste your brief into your email to LogicLeap.';
    } catch {
      if (text !== preview.value) return;
      preview.focus();
      preview.select();
      status.textContent = 'Your brief is selected. Use Copy in your device’s menu or save the text file.';
    }
  });
  byId('saveBrief').addEventListener('click', () => {
    if (!preview.value) return;
    const url = URL.createObjectURL(new Blob([preview.value], {type: 'text/plain;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'logicleap-project-brief.txt';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    status.textContent = 'Download requested. Nothing has been sent.';
  });
  byId('briefFields').disabled = false;
  updatePrompt();
})();
