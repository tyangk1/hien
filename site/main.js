import { clamp, createWalk, smooth } from './walk.js';

const SCENES = [
  {
    image: 'hero-D1',
    depth: 'hero-D1-depth',
    door: [0.5, 0.597, 0.1, 0.085],
    frameDepth: 0.431,
    dawn: { image: 'hero-D2', depth: 'hero-D2-depth', frameDepth: 0.412 },
  },
  {
    image: 's2-arrival',
    depth: 's2-arrival-depth',
    door: [0.48, 0.481, 0.309, 0.212],
    frameDepth: 0.102,
    label: '01 · Lối vào',
    lines: ['Cửa gỗ teak cao 4 m,', 'xoay quanh trục giữa.'],
    alt: 'Lối vào có cửa gỗ xoay và hàng cau',
  },
  {
    image: 's3-living',
    depth: 's3-living-depth',
    door: [0.51, 0.517, 0.536, 0.216],
    frameDepth: 0.020,
    label: '02 · Phòng khách',
    lines: ['Trần gỗ, sàn travertine,', 'một bức tường bằng kính.'],
    alt: 'Phòng khách nhìn ra hồ bơi qua ô kính lớn',
  },
  {
    image: 's4-pool',
    depth: 's4-pool-depth',
    door: [0.5, 0.49, 0.31, 0.145],
    frameDepth: 0.108,
    label: '03 · Hồ bơi tràn bờ',
    lines: ['Mép hồ chạm', 'đường chân trời.'],
    alt: 'Hồ bơi tràn bờ giữa villa và biển',
  },
  {
    image: 's5-bedroom',
    depth: 's5-bedroom-depth',
    label: '04 · Phòng ngủ',
    lines: ['Thức dậy cùng biển.'],
    alt: 'Phòng ngủ mở ra phía biển',
    booking: 'Đặt lịch xem nhà',
  },
];

const params = new URLSearchParams(location.search);
const still = params.has('still');
const startAt = params.has('p') && Number.isFinite(Number(params.get('p')))
  ? clamp(Number(params.get('p'))) : null;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const mobileAssets = '(max-width: 767px), (hover: none) and (pointer: coarse)';
const mobile = matchMedia(mobileAssets);
const fine = matchMedia('(hover: hover) and (pointer: fine)');
const stage = document.querySelector('.stage');
const journey = document.querySelector('.journey');
const canvas = document.querySelector('#walk');
const poster = stage.querySelector('.poster');
const hero = stage.querySelector('.hero');
const duskShade = hero.querySelector('.hero-shade');
const dawnShade = hero.querySelector('.hero-shade--dawn');
const marker = hero.querySelector('.door-marker');
const lightButtons = hero.querySelectorAll('[data-light]');
const dialog = document.querySelector('dialog');
dialog.querySelector('button').addEventListener('click', () => dialog.close());
const styles = new WeakMap();
const progress = { value: 0 };
const captions = [];
const stillSections = [];
const [doorX, doorY, doorW, doorH] = SCENES[0].door;
marker.style.setProperty('--door-x', doorX - 0.5);
marker.style.setProperty('--door-y', doorY - 0.5);
marker.style.setProperty('--door-width', doorW);
marker.style.setProperty('--door-height', doorH);

let engine;
let trigger;
let lenis;
let resizeObserver;
let stageObserver;
let raf = 0;
let inView = true;
let targetProgress = 0;
let journeyHeight = 0;
let windowWidth = innerWidth;
let windowHeight = innerHeight;
let resizing = false;
let viewport;
let pendingViewport;
let lookX = 0;
let lookY = 0;
let dawn = false;
let revealed = -1;
let running = false;
let started = false;
let failed = false;

function writeStyle(element, key, value) {
  const known = styles.get(element) ?? {};
  if (known[key] !== value) {
    element.style[key] = value;
    known[key] = value;
    styles.set(element, known);
  }
}

function setInert(element, inert) {
  if (element.inert === inert) return;
  if (inert && element.contains(document.activeElement)) document.activeElement.blur();
  element.inert = inert;
}

function maskedLine(text) {
  const mask = document.createElement('span');
  const line = document.createElement('span');
  mask.className = 'line';
  line.textContent = text;
  mask.append(line);
  return mask;
}

function makeCaption(scene) {
  const box = document.createElement('div');
  const label = document.createElement('h2');
  const title = document.createElement('p');
  box.className = 'scene-copy';
  label.className = 'scene-label';
  title.className = 'scene-title';
  label.append(maskedLine(scene.label));
  scene.lines.forEach((line, i) => {
    if (i) title.append(' ');
    title.append(maskedLine(line));
  });
  box.append(label, title);
  let booking;
  if (scene.booking) {
    booking = document.createElement('div');
    const button = document.createElement('button');
    booking.className = 'booking';
    button.type = 'button';
    button.textContent = scene.booking;
    button.addEventListener('click', () => dialog.showModal());
    booking.append(button);
    box.append(booking);
  }
  return { box, booking, lines: [...box.querySelectorAll('.line > span')] };
}

function makePicture(scene) {
  const picture = document.createElement('picture');
  const source = document.createElement('source');
  const img = document.createElement('img');
  picture.className = 'poster';
  source.media = mobileAssets;
  source.srcset = `img/${scene.image}-1600.webp`;
  img.alt = scene.alt;
  img.loading = 'lazy';
  img.src = `img/${scene.image}-2048.webp`;
  picture.append(source, img);
  return picture;
}

SCENES.slice(1).forEach(scene => {
  const caption = makeCaption(scene);
  caption.box.inert = true;
  captions.push(caption);
  stage.append(caption.box);
});

function updatePoster() {
  const image = dawn ? SCENES[0].dawn.image : SCENES[0].image;
  const source = poster.querySelector('source');
  const photo = poster.querySelector('img');
  source.srcset = `img/${image}-1600.webp`;
  photo.src = `img/${image}-2048.webp`;
  photo.alt = dawn ? 'Villa bên biển lúc sáng sớm, nhìn từ trên cao'
    : 'Villa bên biển lúc hoàng hôn, nhìn từ trên cao';
  writeStyle(duskShade, 'opacity', String(Number(!dawn)));
  writeStyle(dawnShade, 'opacity', String(Number(dawn)));
}

lightButtons.forEach(button => button.addEventListener('click', () => {
  dawn = button.dataset.light === '1';
  lightButtons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  if (running) schedule();
  else updatePoster();
}));

function showCopy(index, local, blend) {
  const heroOpacity = index === 0 ? 1 - smooth(0.11, 0.15, local) : 0;
  writeStyle(hero, 'opacity', heroOpacity.toFixed(3));
  writeStyle(duskShade, 'opacity', (1 - blend).toFixed(3));
  writeStyle(dawnShade, 'opacity', blend.toFixed(3));
  setInert(hero, heroOpacity < 0.25);
  if (index === 0) {
    const depthInfluence = 0.55;
    const offsetX = (lookX * (viewport?.[0] ?? 0) * depthInfluence).toFixed(2);
    const offsetY = (lookY * (viewport?.[1] ?? 0) * depthInfluence).toFixed(2);
    const pose = `translate(${offsetX}px, ${offsetY}px)`;
    writeStyle(marker, 'transform', pose);
  }

  if (revealed > 0 && revealed !== index) {
    const previous = captions[revealed - 1];
    writeStyle(previous.box, 'opacity', '0');
    setInert(previous.box, true);
  }
  revealed = index;
  if (index === 0) return;

  const caption = captions[index - 1];
  const last = index === SCENES.length - 1;
  const end = last
    ? 1 - smooth(0.11, 0.15, local) + smooth(0.74, 0.83, local)
    : 1 - smooth(0.11, 0.15, local);
  const arrival = smooth(0, 0.022, local);
  const opacity = (arrival * end).toFixed(3);
  writeStyle(caption.box, 'opacity', opacity);
  setInert(caption.box, Number(opacity) === 0);
  caption.lines.forEach((line, i) => {
    const enter = smooth(0.004 * i, 0.036 + 0.007 * i, local);
    const offset = (105 * (1 - enter)).toFixed(2);
    writeStyle(line, 'transform', `translateY(${offset}%)`);
  });
  if (caption.booking) {
    const amount = smooth(0.81, 0.92, local);
    writeStyle(caption.booking, 'opacity', amount.toFixed(3));
    writeStyle(caption.booking, 'transform', `translateY(${(12 * (1 - amount)).toFixed(2)}px)`);
    setInert(caption.booking, amount < 0.9);
  }
}

function render(time) {
  raf = 0;
  if (!running || !inView || document.hidden) return;
  if (pendingViewport) {
    viewport = pendingViewport;
    pendingViewport = null;
    engine.resize(...viewport);
  }
  const view = engine.draw(clamp(progress.value), lookX, lookY, dawn, time);
  if (view.ready && !stage.classList.contains('has-frame')) stage.classList.add('has-frame');
  showCopy(view.index, view.local, view.blend);
  if (view.fading) schedule();
}

function schedule() {
  if (!raf && running && inView && !document.hidden) raf = requestAnimationFrame(render);
}

function tick(time) {
  lenis.raf(time * 1000);
}

function jump(p) {
  const y = trigger.start + p * (trigger.end - trigger.start);
  lenis.scrollTo(y, { immediate: true, force: true });
  trigger.update();
  // With scrub: true there is no scrub tween (getTween() returns false), so guard the call too.
  trigger.getTween?.()?.progress?.(1);
  progress.value = p;
  targetProgress = p;
  schedule();
}

function onResize() {
  if (!running) return;
  const oldHeight = journeyHeight;
  const p = targetProgress;
  const rotated = innerWidth !== windowWidth;
  windowWidth = innerWidth;
  windowHeight = innerHeight;
  journeyHeight = journey.offsetHeight - stage.clientHeight;
  const measured = [stage.clientWidth, stage.clientHeight,
    Math.min(devicePixelRatio, mobile.matches ? 1.5 : 2), mobile.matches];
  if (measured.some((value, i) => value !== viewport?.[i])) pendingViewport = measured;
  if (oldHeight && oldHeight !== journeyHeight) {
    resizing = true;
    lenis.resize();
    trigger.refresh();
    if (rotated && p < 1) jump(p);
    else targetProgress = trigger.progress;
    resizing = false;
  }
  schedule();
}

function showStill(p) {
  if (running) {
    running = false;
    const animation = trigger.animation;
    gsap.ticker.remove(tick);
    trigger.kill();
    animation.kill();
    lenis.destroy();
    engine.destroy();
    stageObserver.disconnect();
    resizeObserver.disconnect();
    cancelAnimationFrame(raf);
    raf = 0;
    viewport = pendingViewport = undefined;
  }
  journey.classList.remove('is-walking');
  stage.classList.remove('has-frame', 'intro');
  showCopy(0, 0, Number(dawn));
  updatePoster();
  if (stillSections.length === 0) {
    for (const scene of SCENES.slice(1)) {
      const section = document.createElement('section');
      section.className = 'static-scene';
      section.setAttribute('aria-label', scene.label);
      section.setAttribute('data-gate', scene.label);
      section.append(makePicture(scene), makeCaption(scene).box);
      stillSections.push(section);
    }
  }
  journey.append(...stillSections);
  if (p !== null) {
    targetProgress = p;
    const index = Math.min(SCENES.length - 1, Math.floor(p * SCENES.length));
    window.scrollTo(0, index === 0 ? 0 : stillSections[index - 1].offsetTop);
  }
}

function unavailable(error) {
  if (error) console.warn('HIÊN switches to still images.', error);
  failed = true;
  showStill(running ? targetProgress : startAt);
}

function startWalk(p) {
  if (reducedMotion.matches || failed) {
    showStill(p);
    return;
  }
  if (!window.gsap || !window.ScrollTrigger || !window.Lenis) {
    unavailable();
    return;
  }
  try {
    engine = createWalk(canvas, SCENES, schedule, unavailable);
  } catch (error) {
    unavailable(error);
    return;
  }
  if (!engine) {
    unavailable();
    return;
  }
  for (const section of stillSections) section.remove();
  journey.classList.add('is-walking');
  stage.classList.toggle('intro', !still && !started && (p === null || p === 0));
  started = true;
  running = true;
  inView = true;
  gsap.registerPlugin(ScrollTrigger);
  lenis = new Lenis({ autoRaf: false, smoothWheel: true, syncTouch: false });
  lenis.on('scroll', ScrollTrigger.update);
  const animation = gsap.to(progress, { value: 1, duration: 1, ease: 'none', paused: true, onUpdate: schedule });
  windowWidth = innerWidth;
  windowHeight = innerHeight;
  journeyHeight = 0;
  trigger = ScrollTrigger.create({
    trigger: journey,
    start: 'top top',
    end: () => `+=${journey.offsetHeight - stage.clientHeight}`,
    animation,
    scrub: fine.matches ? true : 0.35,
    onUpdate: self => {
      if (!resizing && innerWidth === windowWidth && innerHeight === windowHeight) {
        targetProgress = self.progress;
      }
    },
  });
  gsap.ticker.add(tick);
  onResize();
  if (p !== null) jump(p);
  stageObserver = new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    if (inView) schedule();
  });
  stageObserver.observe(stage);
  resizeObserver = new ResizeObserver(onResize);
  resizeObserver.observe(stage);
  schedule();
}

stage.addEventListener('pointermove', event => {
  if (still || !running || !fine.matches || event.pointerType !== 'mouse') return;
  const bounds = stage.getBoundingClientRect();
  lookX = -0.015 * clamp((event.clientX - bounds.left) / bounds.width * 2 - 1, -1, 1);
  lookY = -0.015 * clamp((event.clientY - bounds.top) / bounds.height * 2 - 1, -1, 1);
  schedule();
});
stage.addEventListener('pointerleave', () => {
  if (lookX === 0 && lookY === 0) return;
  lookX = lookY = 0;
  schedule();
});
document.addEventListener('visibilitychange', schedule);
mobile.addEventListener('change', onResize);
window.addEventListener('resize', onResize);
reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) showStill(targetProgress);
  else {
    const index = Math.min(SCENES.length - 1, Math.round(window.scrollY / stage.clientHeight));
    const sameScene = index === Math.min(SCENES.length - 1, Math.floor(targetProgress * SCENES.length));
    startWalk(sameScene ? targetProgress : (index + 0.08) / SCENES.length);
  }
});

startWalk(startAt);
