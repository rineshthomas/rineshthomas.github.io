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
  const live = location.origin === 'https://logicleaptechnologies.com';
  const fields = byId('briefFields');
  const send = byId('sendInquiry');
  const label = byId('sendLabel');
  const feedback = byId('inquiryStatus');
  const check = byId('inquiryCheck');
  const previewButton = byId('previewBrief');
  let sending = false, sent = false;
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
  function setPreview(open) {
    result.hidden = !open;
    previewButton.setAttribute('aria-expanded', String(open));
    previewButton.textContent = open ? 'Hide preview' : live ? 'Preview brief' : 'Create project brief';
    if (!open) {
      status.textContent = '';
      preview.value = '';
    }
    signalLayout();
  }
  function invalidateBrief() {
    if (sent || feedback.textContent) {
      sent = false;
      send.disabled = false;
      byId('inquiryNote').hidden = !live;
      label.textContent = 'Send inquiry';
      send.querySelector('use').setAttribute('href', '#i-arrow');
      feedback.textContent = '';
      delete feedback.dataset.state;
      signalLayout();
    }
    if (!result.hidden) setPreview(false);
  }
  document.querySelectorAll('[data-service]').forEach(link => {
    link.addEventListener('click', () => {
      if (!sending && service.value !== link.dataset.service) {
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
    if (sending || field === preview) return;
    if (field === email || field === idea) setError(field, false);
    invalidateBrief();
  });
  service.addEventListener('change', () => {
    updatePrompt();
    invalidateBrief();
  });
  function validate(requireEmail) {
    const ideaBad = idea.value.trim().length < 3;
    const address = email.value.trim();
    const emailBad = !address ? requireEmail : !email.validity.valid ||
      !/^[^.@\s]+(?:\.[^.@\s]+)*@[^@\s.]+(?:\.[^@\s.]+)+$/.test(address) || address.indexOf('@') > 64;
    setError(idea, ideaBad);
    setError(email, emailBad);
    if (ideaBad || emailBad) {
      invalidateBrief();
      (ideaBad ? idea : email).focus();
      return false;
    }
    return true;
  }
  function showBrief() {
    if (sending || !validate(false)) return;
    preview.value = [
      'PROJECT BRIEF — LOGICLEAP TECHNOLOGIES', '',
      'Name: ' + (byId('briefName').value.trim() || 'Not provided'),
      'Email: ' + (email.value.trim() || 'Not provided'),
      'Project: ' + service.value, '',
      'IDEA / CHALLENGE', idea.value.trim(), '',
      'TIMELINE / CONSTRAINTS', byId('briefTiming').value.trim() || 'To discuss'
    ].join('\n');
    setPreview(true);
    status.textContent = sent ? 'A copy of your sent inquiry.' : 'Local preview. Nothing has been sent.';
    result.querySelector('h3').focus({preventScroll: true});
    result.scrollIntoView({block: 'start', behavior: previewButton.matches(':focus-visible') ? 'instant' : 'auto'});
  }
  previewButton.addEventListener('click', () => {
    if (result.hidden) showBrief();
    else {
      setPreview(false);
      previewButton.scrollIntoView({block: 'nearest', behavior: 'instant'});
    }
  });
  byId('copyBrief').addEventListener('click', async () => {
    const text = preview.value;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      if (text === preview.value) status.textContent = 'Copied to your clipboard.';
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
    status.textContent = 'Download requested.';
  });

  // Load Turnstile only for an explicit send. Each attempt gets a fresh,
  // single-use token. Previewing or downloading a draft stays local.
  async function verifyVisitor() {
    if (!window.turnstile) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const fail = () => { clearTimeout(timer); script.remove(); reject(new Error('Verification unavailable')); };
        const timer = setTimeout(fail, 15000);
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.onload = () => { clearTimeout(timer); resolve(); };
        script.onerror = fail;
        document.head.append(script);
      });
    }
    check.hidden = false;
    let id, timer;
    try {
      return await new Promise((resolve, reject) => {
        const fail = () => { reject(new Error('Verification failed')); return true; };
        timer = setTimeout(fail, 30000);
        id = window.turnstile.render(check, {
          sitekey: check.dataset.sitekey, action: 'project_inquiry',
          size: check.clientWidth < 300 ? 'compact' : 'flexible',
          theme: 'dark', retry: 'never', 'response-field': false,
          callback: resolve, 'error-callback': fail, 'expired-callback': fail, 'timeout-callback': fail
        });
      });
    } finally {
      clearTimeout(timer);
      check.hidden = true;
      if (id !== undefined) window.turnstile.remove(id);
    }
  }

  function report(state, message, reference) {
    feedback.dataset.state = state;
    feedback.textContent = message;
    if (reference) {
      const number = document.createElement('strong');
      number.textContent = reference;
      feedback.append(' Reference ', number);
    }
    if (state === 'error') {
      const link = document.createElement('a');
      link.href = byId('contactDetails').href;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'Other contact options';
      feedback.append(' ', link);
    }
    signalLayout();
    const rect = send.getBoundingClientRect();
    if (rect.bottom > 0 && rect.top < innerHeight) {
      if (state !== 'busy') feedback.focus({preventScroll: true});
      feedback.scrollIntoView({block: 'nearest', behavior: 'instant'});
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!live) { showBrief(); return; }
    if (sending || sent || !validate(true)) return;
    const payload = {
      type: service.value, idea: idea.value.trim(), timing: byId('briefTiming').value.trim(),
      name: byId('briefName').value.trim(), email: email.value.trim(), website: byId('briefWebsite').value
    };
    sending = true;
    form.setAttribute('aria-busy', 'true');
    fields.disabled = true;
    label.textContent = 'Checking…';
    report('busy', 'Checking your submission…');
    const controller = new AbortController();
    let timer;
    try {
      payload.token = await verifyVisitor();
      label.textContent = 'Sending…';
      report('busy', 'Sending your inquiry…');
      timer = setTimeout(() => controller.abort(), 25000);
      const response = await fetch(form.action, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload), redirect: 'error', signal: controller.signal
      });
      const receipt = await response.json();
      if (response.status === 202 && receipt.code === 'accepted' && /^LL-[A-F0-9]{12}$/.test(receipt.reference)) {
        sent = true;
        byId('inquiryNote').hidden = true;
        send.querySelector('use').setAttribute('href', '#i-check');
        if (!result.hidden) status.textContent = 'A copy of your sent inquiry.';
        let notice = 'We’ll reply by email.';
        if (receipt.confirmation === 'accepted') notice = 'Check your inbox for a confirmation.';
        if (receipt.confirmation === 'unavailable') notice = 'Your confirmation email may not arrive. No need to resubmit.';
        report('sent', 'Inquiry sent. ' + notice, receipt.reference);
      } else if (response.status === 429) {
        report('error', 'Too many attempts. Wait one minute and try again.');
      } else if (response.status === 400) {
        report('error', 'Check your project details and email address, then try again.');
      } else if (response.status === 403) {
        report('error', 'Verification failed. Your draft is still here. Please try again.');
      } else {
        report('error', 'We couldn’t confirm sending. Your draft is still here. Please try again later.');
      }
    } catch {
      report('error', payload.token
        ? 'We couldn’t confirm sending. Check your connection. Your draft is still here.'
        : 'The spam check couldn’t finish. Please try again or use the contact page.');
    } finally {
      clearTimeout(timer);
      sending = false;
      fields.disabled = false;
      send.disabled = sent;
      label.textContent = sent ? 'Inquiry sent' : 'Send inquiry';
      form.removeAttribute('aria-busy');
    }
  });
  send.hidden = !live;
  byId('offlineContact').hidden = live;
  byId('offlineNote').hidden = live;
  byId('inquiryNote').hidden = !live;
  byId('contactDetails').target = '_blank';
  if (!live) {
    email.required = false;
    byId('emailHint').textContent = '(optional)';
    byId('emailError').textContent = 'Enter a valid email address or leave it blank.';
    previewButton.classList.replace('secondary', 'primary');
    previewButton.textContent = 'Create project brief';
  }
  fields.disabled = false;
  updatePrompt();
})();
