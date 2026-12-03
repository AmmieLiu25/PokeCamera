// No build tools or API keys needed. Open index.html with VS Code Live Server.
const STARTERS = [
  [1,'bulbasaur','grass'],[4,'charmander','fire'],[7,'squirtle','water'],
  [152,'chikorita','grass'],[155,'cyndaquil','fire'],[158,'totodile','water'],
  [252,'treecko','grass'],[255,'torchic','fire'],[258,'mudkip','water'],
  [387,'turtwig','grass'],[390,'chimchar','fire'],[393,'piplup','water'],
  [495,'snivy','grass'],[498,'tepig','fire'],[501,'oshawott','water'],
  [650,'chespin','grass'],[653,'fennekin','fire'],[656,'froakie','water'],
  [722,'rowlet','grass'],[725,'litten','fire'],[728,'popplio','water'],
  [810,'grookey','grass'],[813,'scorbunny','fire'],[816,'sobble','water'],
  [906,'sprigatito','grass'],[909,'fuecoco','fire'],[912,'quaxly','water']
].map(([id,name,type]) => ({id,name,type}));
const scene = document.getElementById('scene');
const encounters = document.getElementById('encounters');
const status = document.getElementById('status');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const SPRITE_ROOT = 'assets/sprites/';
let walkers = [];
let lastTime = null;
let animationID = null;

async function fetchJSON(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally { clearTimeout(timeout); }
}

// The same live weather drives encounters and the Pokédex's green display.
function weatherDescription(code) {
  if (code === 0) return 'Clear sky';
  if (code === 1) return 'Mostly clear';
  if (code === 2) return 'Partly cloudy';
  if (code === 3) return 'Overcast';
  if ([45,48].includes(code)) return 'Foggy';
  if ([51,53,55].includes(code)) return 'Drizzle';
  if ([56,57].includes(code)) return 'Freezing drizzle';
  if ([61,63,65].includes(code)) return 'Rain';
  if ([66,67].includes(code)) return 'Freezing rain';
  if ([71,73,75,77].includes(code)) return 'Snow';
  if ([80,81,82].includes(code)) return 'Rain showers';
  if ([85,86].includes(code)) return 'Snow showers';
  if ([95,96,99].includes(code)) return 'Thunderstorm';
  return 'Unknown weather';
}
function displayWeather(weather, hourly) {
  // Open-Meteo timestamps precipitation probability at the end of its hour.
  const hourEnd = weather ? hourly?.time?.findIndex(time => time > weather.time) : -1;
  const chance = hourly?.precipitation_probability?.[hourEnd];
  document.getElementById('weather-precipitation').textContent = weather
    ? `Precipitation chance: ${Number.isFinite(chance) ? chance + '%' : '—'}` : '';
  document.getElementById('weather-temperature').textContent = weather
    ? `${Math.round(weather.temperature_2m)}°F` : '—°F';
  document.getElementById('weather-condition').textContent = weather
    ? weatherDescription(weather.weather_code) : 'Unavailable';
}
function favoredType(weather) {
  const wetCodes = [51,53,55,56,57,61,63,65,66,67,71,73,75,77,80,81,82,85,86,95,96,99];
  if (wetCodes.includes(weather.weather_code) || weather.precipitation > 0) return 'water';
  if (weather.temperature_2m >= 77 || [0,1].includes(weather.weather_code)) return 'fire';
  return 'grass';
}
function chooseStarters(favored, previous = []) {
  const available = STARTERS.filter(p => SPRITE_DATA[p.id] && !previous.includes(p.id));
  const result = [];
  for (let i = 0; i < 3; i++) {
    const others = ['grass','fire','water'].filter(t => t !== favored);
    const roll = Math.random();
    let type;
    if (!favored) {
      type = ['grass', 'fire', 'water'][i];
    } else if (favored === 'water') {
      // Wet weather makes Fire starters rare.
      type = roll < .75 ? 'water' : roll < .98 ? 'grass' : 'fire';
    } else {
      type = roll < .6 ? favored : roll < .8 ? others[0] : others[1];
    }
    const pool = available.filter(p => p.type === type && !result.some(r => r.id === p.id));
    if (pool.length) result.push(pool[Math.floor(Math.random() * pool.length)]);
  }
  return result;
}
function randomDestination() {
  // Restrict wandering to the lower portion of the photo, rather than the sky.
  return { x: .09 + Math.random() * .82, y: .62 + Math.random() * .27 };
}
// Sheet rows in screen coordinates: down, down-right, right, up-right,
// up, up-left, left, down-left. Positive dx must face right, not left.
function directionRow(dx, dy) {
  const clockwiseFromDown = Math.atan2(dx, dy);
  return (Math.round(clockwiseFromDown / (Math.PI / 4)) + 8) % 8;
}
function frameAt(durations, seconds) {
  const total = durations.reduce((sum, n) => sum + n, 0);
  let tick = (seconds * 60) % total;
  for (let i = 0; i < durations.length; i++) {
    if (tick < durations[i]) return i;
    tick -= durations[i];
  }
  return 0;
}
function loadImage(src, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const timeout = setTimeout(() => finish(new Error('Image request timed out')), timeoutMs);
    function finish(error) {
      clearTimeout(timeout);
      image.onload = image.onerror = null;
      if (error) reject(error);
      else resolve(image);
    }
    image.onload = () => finish();
    image.onerror = () => finish(new Error(`Could not load ${src}`));
    image.src = src;
  });
}
async function createWalker(starter, index) {
  const data = SPRITE_DATA[starter.id];
  const image = await loadImage(`${SPRITE_ROOT}${starter.id}.png`);
  const button = document.createElement('button');
  button.className = 'pokemon';
  button.setAttribute('aria-label', `${starter.name}. Pause walking`);
  button.setAttribute('aria-pressed', 'false');
  const canvas = document.createElement('canvas');
  canvas.width = data.width;
  canvas.height = data.height;
  button.append(canvas);
  const walker = {
    starter, data, image, button, canvas, context: canvas.getContext('2d'),
    x: .22 + index * .28, y: .76 + (index % 2) * .07,
    target: randomDestination(), speed: 18 + Math.random() * 12,
    waiting: index * .7, paused: false, clock: 0, direction: 0
  };
  button.addEventListener('click', () => {
    walker.paused = !walker.paused;
    button.setAttribute('aria-pressed', String(walker.paused));
    button.setAttribute('aria-label', `${starter.name}. ${walker.paused ? 'Resume' : 'Pause'} walking`);
  });
  walker.context.imageSmoothingEnabled = false;
  return walker;
}
async function populate(starters, cameraFrame, session) {
  const results = await Promise.allSettled(starters.map(createWalker));
  if (session && session !== citySession) return;
  if (cameraFrame) {
    const { camera, image } = cameraFrame;
    image.className = 'city';
    image.alt = `Traffic camera at ${camera.name}`;
    image.draggable = false;
    scene.querySelector('.city')?.remove();
    scene.prepend(image);
    document.getElementById('camera-location').textContent = `${camera.area} · ${camera.name}`;
  }
  walkers = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  encounters.replaceChildren(...walkers.map(w => w.button));
  render(0);
  if (results.some(r => r.status === 'rejected')) {
    status.textContent = 'Some Pokémon sprites could not load. Refresh the page to retry.';
    console.warn(status.textContent);
  }
}
function render(delta) {
  const { width, height } = scene.getBoundingClientRect();
  for (const walker of walkers) {
    const { data, context, canvas } = walker;
    let moving = false;
    if (!reducedMotion.matches && !walker.paused) {
      if (walker.waiting > 0) walker.waiting -= delta;
      else {
        const dx = (walker.target.x - walker.x) * width;
        const dy = (walker.target.y - walker.y) * height;
        const distance = Math.hypot(dx, dy);
        const step = walker.speed * delta;
        if (distance <= Math.max(step, 1)) {
          walker.x = walker.target.x;
          walker.y = walker.target.y;
          walker.waiting = .8 + Math.random() * 2.5;
          walker.target = randomDestination();
        } else if (width && height) {
          walker.x += dx / distance * step / width;
          walker.y += dy / distance * step / height;
          walker.direction = directionRow(dx, dy);
          walker.clock += delta;
          moving = true;
        }
      }
    }
    const frame = moving ? frameAt(data.durations, walker.clock) : 0;
    const row = data.directions === 1 ? 0 : walker.direction;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(walker.image, frame * data.width, row * data.height,
      data.width, data.height, 0, 0, data.width, data.height);
    // Integer scale keeps the pixel edges crisp; smaller on narrow screens.
    const scale = width < 330 ? 1 : width < 700 ? 2 : 3;
    canvas.style.width = `${data.width * scale}px`;
    canvas.style.height = `${data.height * scale}px`;
    walker.button.style.transform = `translate(${Math.round(walker.x * width - data.width * scale / 2)}px, ${Math.round(walker.y * height - data.height * scale / 2)}px)`;
    walker.button.style.zIndex = Math.round(walker.y * 1000);
  }
}
function animate(time) {
  const delta = lastTime === null ? 0 : Math.min((time - lastTime) / 1000, .05);
  lastTime = time;
  render(delta);
  animationID = requestAnimationFrame(animate);
}
// No fast-forwarding after a background tab returns.
function startAnimation() {
  if (animationID !== null) return;
  lastTime = null;
  animationID = requestAnimationFrame(animate);
}
function stopAnimation() {
  cancelAnimationFrame(animationID);
  animationID = null;
}
function syncAnimation() {
  if (document.hidden || reducedMotion.matches) { stopAnimation(); render(0); }
  else startAnimation();
}
document.addEventListener('visibilitychange', syncAnimation);
reducedMotion.addEventListener('change', syncAnimation);
window.addEventListener('resize', () => render(0));

// Keep Pokémon API calls small and cached, even though the scene has no text cards.
async function cachePokemon(starters) {
  await Promise.allSettled(starters.map(async starter => {
    const key = `pokemon-v1-${starter.id}`;
    try { if (localStorage.getItem(key)) return; } catch { /* storage optional */ }
    const pokemon = await fetchJSON(`https://pokeapi.co/api/v2/pokemon/${starter.id}/`);
    try { localStorage.setItem(key, JSON.stringify(pokemon)); } catch { /* storage optional */ }
    // Screen readers get the API-provided name, without adding visible labels.
    const walker = walkers.find(w => w.starter.id === starter.id);
    if (walker) walker.button.setAttribute('aria-label', `${pokemon.name}. ${walker.paused ? 'Resume' : 'Pause'} walking`);
  }));
}
const CITIES = [
  { name: 'New York', latitude: 40.7128, longitude: -74.006, timezone: 'America/New_York', cameras: NYC_CAMERAS },
  { name: 'Chicago', latitude: 41.8781, longitude: -87.6298, timezone: 'America/Chicago', cameras: CHICAGO_CAMERAS, cameraTimeout: 15000 },
  { name: 'San Francisco', latitude: 37.7749, longitude: -122.4194, timezone: 'America/Los_Angeles', cameras: SF_CAMERAS, cameraTimeout: 15000 }
];
const CAMERA_INTERVAL = 10000;
let cityIndex = 0;
let citySession;
let cameraTimer;

async function switchCamera(session) {
  if (session.switching || document.hidden) return;
  session.switching = true;
  try {
    const cameras = session.city.cameras.filter(camera =>
      camera.imageUrl !== session.camera?.imageUrl && !session.failed.has(camera.imageUrl));
    if (!cameras.length) {
      session.failed.clear();
      return;
    }
    const camera = cameras[Math.floor(Math.random() * cameras.length)];
    const url = new URL(camera.imageUrl);
    url.searchParams.set('nocache', Date.now());
    let image;
    try {
      image = await loadImage(url.href, session.city.cameraTimeout ?? 7000);
    } catch {
      session.failed.add(camera.imageUrl);
      if (session === citySession && !session.camera) {
        document.getElementById('camera-location').textContent = 'CAMERA UNAVAILABLE · RETRYING';
      }
      return;
    }
    if (session !== citySession) return;
    const starters = chooseStarters(session.favored, session.previous);
    await populate(starters, { camera, image }, session);
    if (session !== citySession) return;
    session.camera = camera;
    session.previous = starters.map(starter => starter.id);
    cachePokemon(starters);
  } finally {
    session.switching = false;
  }
}

function selectCity(index) {
  cityIndex = (index + CITIES.length) % CITIES.length;
  const city = CITIES[cityIndex];
  citySession = { city, camera: null, favored: null, switching: false, failed: new Set(), previous: [] };
  scene.querySelector('.city')?.remove();
  walkers = [];
  encounters.replaceChildren();
  scene.setAttribute('aria-label', `${city.name} with wandering starter Pokémon`);
  document.getElementById('weather-city').textContent = city.name.toUpperCase();
  displayWeather(null);
  document.getElementById('weather-condition').textContent = 'Loading…';
  document.getElementById('camera-location').textContent = 'CONNECTING TO CAMERA';
  switchCamera(citySession);
  refreshWeather(citySession);
  clearInterval(cameraTimer);
  cameraTimer = setInterval(() => switchCamera(citySession), CAMERA_INTERVAL);
}

async function refreshWeather(session) {
  const { city } = session;
  try {
    const query = new URLSearchParams({latitude:city.latitude,longitude:city.longitude,
      current:'temperature_2m,precipitation,weather_code',hourly:'precipitation_probability',forecast_days:2,temperature_unit:'fahrenheit',timezone:city.timezone});
    const weather = await fetchJSON(`https://api.open-meteo.com/v1/forecast?${query}`);
    if (typeof weather.current?.time !== 'string' || !['temperature_2m','precipitation','weather_code'].every(k => Number.isFinite(weather.current[k]))) throw new Error('Incomplete weather');
    if (session !== citySession) return;
    displayWeather(weather.current, weather.hourly);
    session.favored = favoredType(weather.current);
    status.textContent = `Current weather for ${city.name} loaded.`;
  } catch (error) {
    if (session !== citySession) return;
    if (session.favored) {
      status.textContent = 'Weather update unavailable. Showing the last reading.';
      return;
    }
    displayWeather(null);
    status.textContent = 'Live weather is unavailable. A mixed group of starter Pokémon is shown.';
    console.info(status.textContent, error);
  }
}
document.querySelector('.city-left').addEventListener('click', () => selectCity(cityIndex - 1));
document.querySelector('.city-right').addEventListener('click', () => selectCity(cityIndex + 1));
window.addEventListener('keydown', event => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  if (!event.repeat) selectCity(cityIndex + (event.key === 'ArrowRight' ? 1 : -1));
});
selectCity(0);
syncAnimation();
setInterval(() => {
  if (!document.hidden) refreshWeather(citySession);
}, 5 * 60 * 1000);
