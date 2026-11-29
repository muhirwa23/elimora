const menuButton = document.querySelector('.menu-toggle');
const mobileNav = document.querySelector('.mobile-nav');
menuButton?.addEventListener('click', () => {
  const open = menuButton.getAttribute('aria-expanded') === 'true';
  menuButton.setAttribute('aria-expanded', String(!open));
  menuButton.setAttribute('aria-label', open ? 'Open navigation' : 'Close navigation');
  mobileNav?.classList.toggle('open', !open);
});
mobileNav?.querySelectorAll('a').forEach(link => link.addEventListener('click', () => {
  menuButton?.setAttribute('aria-expanded', 'false');
  menuButton?.setAttribute('aria-label', 'Open navigation');
  mobileNav?.classList.remove('open');
}));

const heroVideo = document.querySelector('.hero-video');
const heroArt = document.querySelector('.hero-art');
const videoProgress = document.querySelector('.video-progress i');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
heroVideo?.addEventListener('playing', () => heroArt?.classList.add('is-playing'));
heroVideo?.addEventListener('pause', () => heroArt?.classList.remove('is-playing'));
heroVideo?.addEventListener('timeupdate', () => {
  if (heroVideo.duration && videoProgress) {
    videoProgress.style.transform = `scaleX(${heroVideo.currentTime / heroVideo.duration})`;
  }
});
async function syncHeroMotion() {
  if (!heroVideo || !heroArt) return;
  if (reducedMotion.matches) {
    heroVideo.pause();
    heroArt.classList.remove('is-playing');
    return;
  }
  try {
    await heroVideo.play();
    heroArt.classList.add('is-playing');
  } catch {
    heroArt.classList.remove('is-playing');
  }
}
heroVideo?.addEventListener('error', () => heroArt?.classList.add('video-error'));
reducedMotion.addEventListener?.('change', syncHeroMotion);
syncHeroMotion();


// Interactive sample path planner. Choices update a local illustration only.
const setupPreview = document.querySelector('#learning-setup-preview');
if (setupPreview) {
  const plans = {
    data: {
      context: 'GOAL · REB S3 / S6 NATIONAL EXAM PREP', title: 'Master STEM concepts & past papers',
      description: 'Review the syllabus formula, work through a guided NESA-style problem, and test recall without hints.',
      steps: ['Review the core formula & law', 'Solve a step-by-step past paper problem', 'Complete a timed FairExam™ check']
    },
    ai: {
      context: 'GOAL · CAMBRIDGE IGCSE / A-LEVEL STEM & CS', title: 'Run Python & mark-scheme lab drills',
      description: 'Execute Python (NumPy, Matplotlib) in-browser, trace algorithm tables, and verify Cambridge rubric steps.',
      steps: ['Unpack Cambridge syllabus objective', 'Run in-browser Python / science lab', 'Verify mastery in 60s Viva']
    },
    story: {
      context: 'GOAL · IB DIPLOMA & TOK ORAL MASTERY', title: 'Evaluate competing claims & defend in 3D Viva',
      description: 'Compare two AI arguments in the Paired-Response Arena, map the concept tree visually, and defend your reasoning in a 60-second Viva check.',
      steps: ['Compare 2 AI responses critically', 'Solve a mark-scheme problem', 'Defend in a 60s Viva check']
    }
  };
  const goalButtons = [...setupPreview.querySelectorAll('.goal-choice')];
  const level = setupPreview.querySelector('#setup-level');
  const time = setupPreview.querySelector('#setup-time');
  const title = setupPreview.querySelector('.path-title');
  const context = setupPreview.querySelector('.path-context');
  const description = setupPreview.querySelector('.path-description');
  const duration = setupPreview.querySelector('.path-duration');
  const stepLabels = [...setupPreview.querySelectorAll('.path-steps li b')];
  const stepTimes = [...setupPreview.querySelectorAll('.path-steps li i')];
  const fileInput = setupPreview.querySelector('#setup-resource');
  const fileMessage = setupPreview.querySelector('#selected-resource');
  let activeGoal = 'story';

  function updatePath() {
    const plan = plans[activeGoal];
    if (title) title.textContent = plan.title;
    if (context) context.textContent = plan.context;
    if (description) description.textContent = plan.description;
    const minutes = Number(time?.value || 10);
    if (duration) duration.textContent = `~${minutes} MIN`;
    stepLabels.forEach((step, index) => { step.textContent = plan.steps[index]; });
    const shares = [0.3, 0.4, 0.3];
    stepTimes.forEach((step, index) => { step.textContent = `${Math.round(minutes * shares[index])} min`; });
  }
  goalButtons.forEach(button => button.addEventListener('click', () => {
    activeGoal = button.dataset.goal || 'data';
    goalButtons.forEach(item => {
      const selected = item === button;
      item.classList.toggle('is-selected', selected);
      item.setAttribute('aria-pressed', String(selected));
    });
    updatePath();
  }));
  level?.addEventListener('change', updatePath);
  time?.addEventListener('change', updatePath);
  fileInput?.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (fileMessage) fileMessage.textContent = file ? `Selected for this preview: ${file.name}` : '';
  });
  updatePath();
}

// Course and path inquiries prefill the contact form so users keep their context.
document.querySelectorAll('[data-enquiry]').forEach(link => link.addEventListener('click', () => {
  const goalField = document.querySelector('#contact-form textarea[name="goal"]');
  if (goalField) goalField.value = link.dataset.enquiry || '';
}));

document.querySelector('#contact-form')?.addEventListener('submit', event => {
  event.preventDefault();
  const response = event.currentTarget.querySelector('.form-response');
  if (response) response.textContent = 'Thanks for sharing. This preview does not send submissions; your details remain in this page. Connect a form service to receive inquiries.';
});

// Local, illustrative interaction for the Elimora learning demo.
const guideDemo = document.querySelector('#guide-demo');
if (guideDemo) {
  const replay = guideDemo.querySelector('.demo-replay');
  const run = guideDemo.querySelector('.query-run');
  const reset = guideDemo.querySelector('.query-reset');
  const status = guideDemo.querySelector('.query-status');
  const lines = [...guideDemo.querySelectorAll('.code-line')];
  const rows = [...guideDemo.querySelectorAll('.result-row')];
  const form = guideDemo.querySelector('.ask-form');
  const input = form?.querySelector('input');
  const tutorPane = guideDemo.querySelector('.tutor-pane');
  const listen = guideDemo.querySelector('.listen-button');
  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  let replayTimer;
  let speech;

  function playDemo() {
    clearTimeout(replayTimer);
    guideDemo.classList.remove('is-playing');
    void guideDemo.offsetWidth;
    guideDemo.classList.add('is-playing');
    status.textContent = 'PLAYING';
    status.classList.remove('complete');
    replayTimer = setTimeout(() => {
      guideDemo.classList.remove('is-playing');
      status.textContent = 'READY';
    }, 3900);
  }
  replay?.addEventListener('click', playDemo);
  guideDemo.querySelector('.ask-sample')?.addEventListener('click', () => input?.focus());
  if (!motionPreference.matches && 'IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        playDemo();
        observer.disconnect();
      }
    }, { threshold: .35 });
    observer.observe(guideDemo);
  }
  run?.addEventListener('click', () => {
    clearTimeout(replayTimer);
    guideDemo.classList.remove('is-playing');
    lines.forEach(line => line.classList.remove('is-current'));
    rows.forEach(row => row.style.opacity = '1');
    status.textContent = 'COMPLETE';
    status.classList.add('complete');
    const confirmation = guideDemo.querySelector('.run-confirmation');
    if (confirmation) confirmation.innerHTML = '<span>✓</span> Query complete <i>·</i> 5 sample rows returned';
    rows.forEach((row, index) => {
      row.style.opacity = '0';
      row.style.transform = 'translateY(5px)';
      setTimeout(() => { row.style.opacity = '1'; row.style.transform = 'translateY(0)'; }, 120 + index * 110);
    });
  });
  reset?.addEventListener('click', () => {
    clearTimeout(replayTimer);
    guideDemo.classList.remove('is-playing');
    lines.forEach(line => line.classList.remove('is-current'));
    rows.forEach(row => { row.style.opacity = ''; row.style.transform = ''; });
    status.textContent = 'READY';
    status.classList.remove('complete');
    const confirmation = guideDemo.querySelector('.run-confirmation');
    if (confirmation) confirmation.innerHTML = '<span>✓</span> Query complete <i>·</i> Keep exploring';
  });
  form?.addEventListener('submit', event => {
    event.preventDefault();
    const question = input?.value.trim();
    if (!question || !tutorPane) return;
    const bubble = document.createElement('div');
    bubble.className = 'learner-question live-question';
    const avatar = document.createElement('span'); avatar.className = 'question-avatar'; avatar.textContent = 'YOU';
    const text = document.createElement('p'); text.textContent = question;
    bubble.append(avatar, text);
    const answer = document.createElement('div'); answer.className = 'tutor-response live-response';
    const mark = document.createElement('div'); mark.className = 'response-avatar'; mark.textContent = 'E';
    const copy = document.createElement('div'); copy.className = 'response-copy';
    const label = document.createElement('span'); label.textContent = 'A QUICK EXPLANATION';
    const response = document.createElement('p');
    response.textContent = /limit/i.test(question)
      ? 'LIMIT sets the maximum number of rows in your results. Here, LIMIT 5 keeps the five smallest orders in the shortlist.'
      : 'Good question. Try connecting it to the result you want to see, then change one part of the query and run it again. This sample lesson is here to help you explore at your own pace.';
    copy.append(label, response); answer.append(mark, copy);
    tutorPane.insertBefore(bubble, form);
    tutorPane.insertBefore(answer, form);
    input.value = '';
    bubble.scrollIntoView({ behavior: motionPreference.matches ? 'auto' : 'smooth', block: 'nearest' });
  });
  listen?.addEventListener('click', () => {
    if (!('speechSynthesis' in window)) { listen.querySelector('span:last-child').textContent = 'Audio unavailable'; return; }
    if (speechSynthesis.speaking) { speechSynthesis.cancel(); listen.setAttribute('aria-pressed', 'false'); listen.querySelector('span:last-child').textContent = 'Listen to tutor'; return; }
    speech = new SpeechSynthesisUtterance('Great job sticking with it. Your query now finds the five lowest value orders. Limit five keeps just five rows in your result, making the smallest orders easy to review.');
    speech.rate = .94;
    speechSynthesis.speak(speech);
    listen.setAttribute('aria-pressed', 'true'); listen.querySelector('span:last-child').textContent = 'Stop listening';
    speech.onend = speech.onerror = () => { listen.setAttribute('aria-pressed', 'false'); listen.querySelector('span:last-child').textContent = 'Listen to tutor'; };
  });
}
