// HxEgine dashboard: configures the ExtensionRuntime and mirrors app/lib/main.dart +
// app/lib/diagnostics.dart. The visible page owns capture and workers; see runtime.js.
import { ExtensionRuntime } from './runtime.js';

const Arrows = globalThis.HxArrows;
const runtime = new ExtensionRuntime();

const MIN_ELO = 100;
const MAX_ELO = 3500;
const RATING_SLIDER_MIN = 400;
const RATING_SLIDER_MAX = 2800;
const MODEL_BYTES = 42524681;

const ui = {
  arrowOpen: false,
  humanOpen: false,
  ratingDraft: null,
  ratingError: null,
  dialog: null,
  diag: null,
  latest: null,
};

const ICONS = {
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  chevron: '<svg class="tile-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
  palette:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 100 18h1.5a2 2 0 001.6-3.2 2 2 0 011.6-3.2H19a2 2 0 002-2A9 9 0 0012 3z"/><circle cx="7.5" cy="10.5" r="1"/><circle cx="10.5" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/></svg>',
  minus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>',
  trophy:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8v4a4 4 0 01-8 0V4zM8 6H5v2a3 3 0 003 3M16 6h3v2a3 3 0 01-3 3M12 12v4M8 20h8M10 16h4v4h-4z"/></svg>',
  flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4M5 4h12l-3 4 3 4H5"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M10 8.5l6 3.5-6 3.5v-7z"/></svg>',
};

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

function num(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function appColor(snapshot) {
  if (snapshot.color === 'w') return 'White';
  if (snapshot.color === 'b') return 'Black';
  if (snapshot.auto_color === true) return 'Auto';
  return null;
}

function canPlay(snapshot) {
  return (
    appColor(snapshot) !== null &&
    snapshot.game_result == null &&
    snapshot.auto_mode !== true &&
    snapshot.busy !== true &&
    snapshot.engine_ready === true &&
    snapshot.automation_ready === true
  );
}

function canStartAuto(snapshot) {
  return canPlay(snapshot) && snapshot.auto_available === true;
}

function isMaia(snapshot) {
  return snapshot.engine === 'maia';
}

function setupOperation(snapshot) {
  const op = snapshot.operation ?? '';
  return op.startsWith('initialize') && op !== 'initialize_human';
}

function showSetup(snapshot) {
  return (
    snapshot.engine_ready !== true ||
    snapshot.capture_ready !== true ||
    snapshot.download != null ||
    (snapshot.busy === true && setupOperation(snapshot)) ||
    (snapshot.error != null && snapshot.capture_ready !== true)
  );
}

function hexColor(value, fallback = '#c94a40') {
  const hex = String(value ?? '').replace(/^#/, '');
  return /^[0-9a-fA-F]{6}$/.test(hex) ? `#${hex.toLowerCase()}` : fallback;
}

function luminance(hex) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function checkboxHtml({ id, label, checked, disabled = false, setting = '', action = '', title = '', key = '' }) {
  const keyAttr = key ? ` data-key="${esc(key)}"` : '';
  const attrs = [
    `type="checkbox"`,
    id ? `id="${esc(id)}"` : '',
    setting ? `data-setting="${esc(setting)}"` : '',
    action ? `data-action="${esc(action)}"` : '',
    checked ? 'checked' : '',
    disabled ? 'disabled' : '',
    keyAttr,
  ]
    .filter(Boolean)
    .join(' ');
  return `<label class="checkbox-row${disabled ? ' disabled' : ''}"${title ? ` title="${esc(title)}"` : ''}><input ${attrs} /><span>${esc(label)}</span></label>`;
}

function segmentedHtml({ key, buttons, selected, className = '', action = 'configure', setting = '', label = '' }) {
  const keyAttr = key ? ` id="${esc(key)}" data-key="${esc(key)}"` : '';
  const items = buttons
    .map((button) => {
      const value = String(button.value);
      const pressed = String(selected) === value;
      const title = button.tooltip ? ` title="${esc(button.tooltip)}"` : '';
      const number = button.number ? ' data-type="int"' : '';
      return `<button type="button" data-action="${esc(button.action ?? action)}"${setting ? ` data-setting="${esc(setting)}"` : ''} data-value="${esc(value)}"${number} aria-pressed="${pressed}"${title}>${esc(button.label)}</button>`;
    })
    .join('');
  return `<div class="segmented ${className}" role="group"${label ? ` aria-label="${esc(label)}"` : ''}${keyAttr}>${items}</div>`;
}

function sliderHtml({
  id,
  key = '',
  setting,
  min,
  max,
  step,
  value,
  label,
  valueText,
  outputSetting = '',
  disabled = false,
  type = '',
  ariaLabel = '',
}) {
  const keyAttr = key ? ` data-key="${esc(key)}"` : '';
  const output = outputSetting
    ? `<output class="value" data-output="${esc(outputSetting)}">${esc(valueText)}</output>`
    : `<span class="value">${esc(valueText)}</span>`;
  return `<div class="slider-block">
    ${label ? `<div class="slider-head"><span>${esc(label)}</span>${output}</div>` : ''}
    <input type="range"${id ? ` id="${esc(id)}"` : ''}${keyAttr} data-setting="${esc(setting)}"${type ? ` data-type="${esc(type)}"` : ''} min="${min}" max="${max}" step="${step}" value="${value}"${disabled ? ' disabled' : ''}${label ? ` aria-label="${esc(ariaLabel || label)}"` : ''} />
    ${label ? '' : output}
  </div>`;
}

function formatOutput(setting, value) {
  const v = Number(value);
  switch (setting) {
    case 'arrow_thickness':
      return `${v.toFixed(1)}×`;
    case 'arrow_opacity':
    case 'human_pause_chance':
    case 'human_variation':
      return `${Math.round(v * 100)}%`;
    case 'streak_guard':
      return v === 0 ? 'Off' : `${v} moves`;
    case 'rest_after_games':
      return v === 0 ? 'Off' : `${v} games`;
    case 'rest_seconds':
      return `${Math.round(v)} s`;
    case 'rating':
      return `Plays like: ${Math.round(v)}`;
    case 'depth':
      return `Depth: ${Math.round(v)}`;
    default:
      return String(value);
  }
}

function setupHtml(snapshot) {
  if (!showSetup(snapshot)) return '';
  const download = snapshot.download;
  const engineReady = snapshot.engine_ready === true;
  const screenCaptureAvailable =
    typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getDisplayMedia);
  const title =
    snapshot.error != null
      ? 'Setup needs attention'
      : engineReady
        ? snapshot.capture_mode === 'dom' || !screenCaptureAvailable
          ? 'Preparing board access'
          : 'Preparing screen capture'
        : 'Preparing Stockfish';
  const body = snapshot.error ?? download?.stage ?? snapshot.status ?? '';
  let extra = '';
  if (download) {
    if (download.cpu != null) extra += `<div class="setup-cpu">${esc(download.cpu)}</div>`;
    const total = num(download.total, 0);
    const downloaded = num(download.downloaded, 0);
    const progress =
      total > 0 ? clamp(downloaded / total, 0, 1) : clamp(num(download.progress, 0), 0, 1);
    extra += `<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(progress * 100)}"><span style="width:${(progress * 100).toFixed(1)}%"></span></div>`;
    const parts = [];
    if (total > 0) {
      parts.push(`${(downloaded / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB`);
    }
    if (typeof download.bytes_per_second === 'number') {
      parts.push(`${(download.bytes_per_second / 1048576).toFixed(1)} MB/s`);
    }
    if (total > 0) parts.push(`${Math.round(progress * 100)}%`);
    if (parts.length) {
      extra += `<div class="progress-meta">${parts.map((p) => `<span>${esc(p)}</span>`).join('')}</div>`;
    }
  } else if (snapshot.busy === true) {
    extra += '<div class="progress indeterminate" role="progressbar" aria-label="Working"><span></span></div>';
  }
  return `<section class="card" id="setup-card" data-key="setup-card">
    <h2>${esc(title)}</h2>
    <p class="setup-status">${esc(body)}</p>
    ${extra}
    <div class="setup-actions">
      <button type="button" class="btn outlined" data-action="setup">${snapshot.busy === true ? 'Cancel' : 'Try again'}</button>
    </div>
  </section>`;
}

function ratingFieldHtml(snapshot) {
  const rating = num(snapshot.rating, 1500);
  const value = ui.ratingDraft ?? String(rating);
  const error = ui.ratingError;
  return `<div class="row top">
    <div class="grow text-field">
      <label for="rating-input">Custom Elo</label>
      <input id="rating-input" data-key="rating-input" type="text" inputmode="numeric" maxlength="4" autocomplete="off" value="${esc(value)}" placeholder="1500"${error ? ' class="invalid" aria-invalid="true"' : ''} />
      ${error ? `<div class="field-error" data-for="rating-input">${esc(error)}</div>` : ''}
    </div>
    <button type="button" id="rating-apply" data-key="rating-apply" class="btn outlined tall" data-action="rating-apply">Set</button>
  </div>`;
}

function maiaStatusHtml(snapshot) {
  const human = snapshot.human ?? {};
  if (human.ready === true) return '';
  const download = human.download;
  const progress =
    download && !download.error && typeof download.progress === 'number'
      ? clamp(download.progress, 0, 1)
      : null;
  const sizeMb = num(human.size, MODEL_BYTES) / 1048576;
  const failed =
    human.error ??
    (snapshot.busy !== true && progress == null && snapshot.error != null
      ? 'Maia could not be set up.'
      : null);
  const text =
    failed ??
    (progress != null
      ? `Downloading Maia: ${(progress * sizeMb).toFixed(1)} / ${sizeMb.toFixed(1)} MB`
      : `Preparing Maia (one-time ${Math.round(sizeMb)} MB download)...`);
  return `<div class="maia-status">
    ${
      progress != null && !failed
        ? `<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(progress * 100)}"><span style="width:${(progress * 100).toFixed(1)}%"></span></div>`
        : ''
    }
    <div class="maia-status-row">
      <div class="maia-status-text${failed ? ' failed' : ''}">${esc(text)}</div>
      ${
        failed
          ? `<button type="button" class="btn text" data-action="retry-human">Try again</button>`
          : ''
      }
    </div>
  </div>`;
}

function engineControlHtml(snapshot) {
  const maia = isMaia(snapshot);
  const rating = num(snapshot.rating, 1500);
  const depth = num(snapshot.depth, 15);
  const ratingValue = clamp(rating, RATING_SLIDER_MIN, RATING_SLIDER_MAX);
  return `<div class="stack">
    ${segmentedHtml({
      key: '',
      setting: 'engine',
      selected: maia ? 'maia' : 'stockfish',
      label: 'Engine',
      className: 'engine-select',
      buttons: [
        { value: 'stockfish', label: 'Stockfish', tooltip: 'Plays the strongest move' },
        { value: 'maia', label: 'Maia', tooltip: 'Plays like a human at the chosen rating' },
      ],
    })}
    <div>
      <span class="section-label">${maia ? 'Maia rating:' : 'Stockfish Depth:'}</span>
      ${
        maia
          ? `<input type="range" id="rating-slider" data-key="rating-slider" data-setting="rating" data-type="int" min="${RATING_SLIDER_MIN}" max="${RATING_SLIDER_MAX}" step="50" value="${ratingValue}" aria-label="Maia rating" /><div class="center tabular" data-output="rating" style="font-size:12px;color:var(--text-secondary)">Plays like: ${rating}</div>`
          : `<input type="range" id="depth-slider" data-setting="depth" data-type="int" min="10" max="30" step="1" value="${clamp(depth, 10, 30)}" aria-label="Stockfish depth" /><div class="center tabular" data-output="depth" style="font-size:12px;color:var(--text-secondary)">Depth: ${depth}</div>`
      }
    </div>
    ${maia ? ratingFieldHtml(snapshot) + maiaStatusHtml(snapshot) : ''}
  </div>`;
}

function delayControlHtml(snapshot) {
  const delay = clamp(num(snapshot.delay, 0.4), 0, 1);
  return `<div class="row between wrap">
    <span class="sub-label">Screenshot delay</span>
    <div class="stepper">
      <button type="button" data-action="delay-dec" title="Decrease screenshot delay" aria-label="Decrease screenshot delay"${delay <= 0 ? ' disabled' : ''}>${ICONS.minus}</button>
      <span class="value tabular">${delay.toFixed(1)} s</span>
      <button type="button" data-action="delay-inc" title="Increase screenshot delay" aria-label="Increase screenshot delay"${delay >= 1 ? ' disabled' : ''}>${ICONS.plus}</button>
    </div>
  </div>`;
}

function arrowStyleHtml(snapshot) {
  const count = clamp(Math.trunc(num(snapshot.arrow_count, 3)), 1, 3);
  const style = ['solid', 'dashed', 'outline'].includes(snapshot.arrow_style)
    ? snapshot.arrow_style
    : 'solid';
  const styleName = style === 'dashed' ? 'Dashed' : style === 'outline' ? 'Outline' : 'Solid';
  const opacity = clamp(num(snapshot.arrow_opacity, 0.8), 0.2, 1);
  const thickness = clamp(num(snapshot.arrow_thickness, 1), 0.6, 2);
  const color = hexColor(snapshot.arrow_color);
  const open = ui.arrowOpen;
  const presets = [
    ['#c94a40', 'Brick'],
    ['#f0a39a', 'Rose'],
    ['#e8b56c', 'Amber'],
    ['#94c7a4', 'Sage'],
    ['#7fb2e5', 'Sky'],
    ['#d6b8e8', 'Lilac'],
    ['#f6eae7', 'Chalk'],
  ];
  const swatches = presets
    .map(([hex, name]) => {
      const selected = color.toLowerCase() === hex;
      const checkColor = luminance(hex) > 0.5 ? '#171011' : '#F6EAE7';
      return `<button type="button" class="swatch" id="arrow-color-${hex.slice(1)}" data-key="arrow-color-${hex.slice(1)}" data-action="configure" data-setting="arrow_color" data-value="${hex}" title="${esc(name)}" aria-label="Arrow color ${esc(name)}" aria-pressed="${selected}" style="background:${hex}">${selected ? `<span style="color:${checkColor}">${ICONS.check}</span>` : ''}</button>`;
    })
    .join('');
  return `<section class="tile" id="arrow-style-tile" data-key="arrow-style-tile">
    <button type="button" class="tile-head" data-action="toggle-arrow" aria-expanded="${open}">
      <span><span class="tile-title">Arrow style</span><span class="tile-subtitle">${count} ${count === 1 ? 'arrow' : 'arrows'} · ${styleName} · ${Math.round(opacity * 100)}%</span></span>
      ${ICONS.chevron}
    </button>
    ${
      open
        ? `<div class="tile-body">
          <div class="row between">
            <span class="sub-label">Candidates</span>
            ${segmentedHtml({
              key: 'arrow-count',
              setting: 'arrow_count',
              selected: String(count),
              className: 'small',
              label: 'Candidates',
              buttons: [
                { value: 1, label: '1', number: true, tooltip: 'Best move' },
                { value: 2, label: '2', number: true, tooltip: 'Top two' },
                { value: 3, label: '3', number: true, tooltip: 'Top three' },
              ],
            })}
          </div>
          <div>
            <p class="sub-label" style="margin-bottom:4px">Line style</p>
            ${segmentedHtml({
              key: 'arrow-style-select',
              setting: 'arrow_style',
              selected: style,
              className: 'medium',
              label: 'Line style',
              buttons: [
                { value: 'solid', label: 'Solid' },
                { value: 'dashed', label: 'Dashed' },
                { value: 'outline', label: 'Outline' },
              ],
            })}
          </div>
          ${sliderHtml({
            id: 'arrow-thickness',
            key: 'arrow-thickness',
            setting: 'arrow_thickness',
            min: 0.6,
            max: 2,
            step: 0.1,
            value: thickness,
            label: 'Thickness',
            valueText: `${thickness.toFixed(1)}×`,
            outputSetting: 'arrow_thickness',
            ariaLabel: 'Arrow thickness',
          })}
          ${sliderHtml({
            id: 'arrow-opacity',
            key: 'arrow-opacity',
            setting: 'arrow_opacity',
            min: 0.2,
            max: 1,
            step: 0.1,
            value: opacity,
            label: 'Opacity',
            valueText: `${Math.round(opacity * 100)}%`,
            outputSetting: 'arrow_opacity',
            ariaLabel: 'Arrow opacity',
          })}
          <div>
            <p class="sub-label" style="margin-bottom:6px">Color</p>
            <div class="swatches">
              ${swatches}
              <button type="button" class="swatch custom" id="arrow-color-custom" data-key="arrow-color-custom" data-action="custom-color" title="Custom arrow color" aria-label="Custom arrow color">${ICONS.palette}</button>
            </div>
          </div>
          <div class="arrow-preview">
            <div class="arrow-preview-board">
              <svg class="preview-grid" viewBox="0 0 8 8" preserveAspectRatio="none" aria-hidden="true">
                ${Array.from({ length: 7 }, (_, i) => {
                  const p = i + 1;
                  return `<path d="M${p} 0V8M0 ${p}H8" stroke="#342223" stroke-width="0.012"/>`;
                }).join('')}
              </svg>
              <svg id="arrow-preview-svg" role="img" aria-label="Arrow style preview"></svg>
            </div>
            <span class="arrow-preview-caption">${
              snapshot.live?.candidates?.length ? 'Live arrows preview' : 'Sample arrow preview'
            }</span>
          </div>
        </div>`
        : ''
    }
  </section>`;
}

function humanLikeHtml(snapshot) {
  const humanize = snapshot.humanize === true;
  const min = clamp(num(snapshot.human_delay_min, 0.8), 0, 15);
  const max = clamp(num(snapshot.human_delay_max, 3), 0, 15);
  const pause = clamp(num(snapshot.human_pause_chance, 0.2), 0, 1);
  const variation = clamp(num(snapshot.human_variation, 0.5), 0, 1);
  const eloGuard = snapshot.elo_guard !== false;
  const timeControl = ['bullet', 'blitz', 'rapid', 'classical'].includes(snapshot.time_control)
    ? snapshot.time_control
    : 'blitz';
  const streak = clamp(Math.trunc(num(snapshot.streak_guard, 6)), 0, 20);
  const restGames = clamp(Math.trunc(num(snapshot.rest_after_games, 0)), 0, 50);
  const restSeconds = clamp(num(snapshot.rest_seconds, 30), 0, 120);
  const performance = snapshot.performance;
  const open = ui.humanOpen;
  const subtitle = humanize
    ? `${min.toFixed(1)}–${max.toFixed(1)} s · ${Math.round(pause * 100)}% pause · ${Math.round(variation * 100)}% variation`
    : 'Off';
  let performanceHtml = '';
  if (performance && num(performance.moves, 0) > 0) {
    performanceHtml = `<div class="center" id="human-performance" data-key="human-performance" style="font-size:11.5px;color:var(--text-muted);font-variant-numeric:tabular-nums">Performance · ${num(performance.accuracy, 0).toFixed(1)}% accuracy · IPR ${Math.round(num(performance.ipr, 0))} · effective Elo ${Math.round(num(performance.elo_effective, performance.effective_elo ?? 0))}</div>`;
  }
  return `<section class="tile" id="human-like-tile" data-key="human-like-tile">
    <button type="button" class="tile-head" data-action="toggle-human" aria-expanded="${open}">
      <span><span class="tile-title">Human-like play</span><span class="tile-subtitle">${esc(subtitle)}</span></span>
      ${ICONS.chevron}
    </button>
    ${
      open
        ? `<div class="tile-body">
          ${checkboxHtml({
            id: 'humanize-toggle',
            key: 'humanize-toggle',
            label: 'Human-like timing',
            checked: humanize,
            setting: 'humanize',
            title: 'Add a randomized think delay, occasional pause and less robotic pointer/touch timing',
          })}
          ${
            humanize
              ? `<div id="human-delay-range" data-key="human-delay-range" class="slider-block">
                  <div class="slider-head">
                    <span>Think delay</span>
                    <output class="value" data-output="human_delay">${min.toFixed(1)}–${max.toFixed(1)} s</output>
                  </div>
                  <div class="range-pair">
                    <input type="range" id="human-delay-min" data-setting="human_delay_min" data-type="float" min="0" max="15" step="0.5" value="${min}" aria-label="Minimum think delay" />
                    <input type="range" id="human-delay-max" data-setting="human_delay_max" data-type="float" min="0" max="15" step="0.5" value="${max}" aria-label="Maximum think delay" />
                  </div>
                </div>
                ${sliderHtml({
                  id: 'human-pause',
                  key: 'human-pause',
                  setting: 'human_pause_chance',
                  min: 0,
                  max: 1,
                  step: 0.05,
                  value: pause,
                  label: 'Occasional pause chance',
                  valueText: `${Math.round(pause * 100)}%`,
                  outputSetting: 'human_pause_chance',
                  ariaLabel: 'Pause chance',
                })}
                ${sliderHtml({
                  id: 'human-variation',
                  key: 'human-variation',
                  setting: 'human_variation',
                  min: 0,
                  max: 1,
                  step: 0.05,
                  value: variation,
                  label: 'Pointer and touch variation',
                  valueText: `${Math.round(variation * 100)}%`,
                  outputSetting: 'human_variation',
                  ariaLabel: 'Movement variation',
                })}`
              : ''
          }
          ${checkboxHtml({
            id: 'elo-guard-toggle',
            key: 'elo-guard-toggle',
            label: 'Performance guard (IPR)',
            checked: eloGuard,
            setting: 'elo_guard',
            title: 'Keep move quality near the chosen target Elo instead of drifting above it',
          })}
          <div>
            <p class="sub-label" style="margin-bottom:4px">Time control</p>
            ${segmentedHtml({
              key: 'time-control-select',
              setting: 'time_control',
              selected: timeControl,
              className: 'compact',
              label: 'Time control',
              buttons: [
                { value: 'bullet', label: 'Bullet' },
                { value: 'blitz', label: 'Blitz' },
                { value: 'rapid', label: 'Rapid' },
                { value: 'classical', label: 'Classical' },
              ],
            })}
          </div>
          ${sliderHtml({
            id: 'streak-guard',
            key: 'streak-guard',
            setting: 'streak_guard',
            min: 0,
            max: 20,
            step: 1,
            value: streak,
            type: 'int',
            label: 'Strong-move streak guard',
            valueText: streak === 0 ? 'Off' : `${streak} moves`,
            outputSetting: 'streak_guard',
            ariaLabel: 'Streak guard',
          })}
          ${sliderHtml({
            id: 'rest-after-games',
            key: 'rest-after-games',
            setting: 'rest_after_games',
            min: 0,
            max: 50,
            step: 1,
            value: restGames,
            type: 'int',
            label: 'Take a break after games',
            valueText: restGames === 0 ? 'Off' : `${restGames} games`,
            outputSetting: 'rest_after_games',
            ariaLabel: 'Rest after games',
          })}
          ${sliderHtml({
            id: 'rest-seconds',
            key: 'rest-seconds',
            setting: 'rest_seconds',
            min: 0,
            max: 120,
            step: 5,
            value: restSeconds,
            label: 'Break length',
            valueText: `${Math.round(restSeconds)} s`,
            outputSetting: 'rest_seconds',
            ariaLabel: 'Break length',
          })}
          ${performanceHtml}
        </div>`
        : ''
    }
  </section>`;
}

function moveStatusHtml(snapshot) {
  const result = snapshot.game_result;
  const error = snapshot.error;
  const invalidPosition =
    error != null &&
    (error.includes('Unsupported position') ||
      error.includes('King can be captured') ||
      error.includes('Invalid FEN') ||
      error.includes('Expected one king'));
  const controlsOverlap =
    error != null && error.includes('Move floating controls outside the chessboard');
  const accent =
    error != null ? '#FFB4AB' : result != null ? '#94C7A4' : '#CDB6B2';
  const title =
    error != null
      ? invalidPosition
        ? 'Check the board position'
        : controlsOverlap
          ? 'Move floating controls off the board'
          : 'Move could not be completed'
      : result === 'checkmate'
        ? 'Checkmate!'
        : result === 'stalemate'
          ? 'Draw by stalemate'
          : result === 'game_over'
            ? 'Game over'
            : (snapshot.status ?? '');
  const move = snapshot.analysis?.best_move;
  const icon =
    error != null
      ? ICONS.info
      : result === 'checkmate'
        ? ICONS.trophy
        : result != null
          ? ICONS.flag
          : ICONS.play;
  const emphasized = error != null || result != null;
  const detail =
    error != null
      ? invalidPosition
        ? 'Make sure the board is fully visible and your selected color is correct, then try Play again.'
        : controlsOverlap
          ? 'Drag the floating bubble or panel to an empty area outside the chessboard, then try Play again.'
          : 'Check the board before trying Play again. Your settings are unchanged.'
      : move != null
        ? `Move played: ${move}`
        : 'This game has finished.';
  const action =
    error != null
      ? `<button type="button" class="btn text" data-action="move-details">Details</button>`
      : result != null
        ? `<button type="button" class="btn outlined compact" data-action="new-game">New game</button>`
        : '';
  return `<div class="status-card${error != null ? ' has-error' : ''}" id="move-status">
    <div class="status-head">
      <span class="status-icon" style="color:${accent};background:rgba(${accent === '#FFB4AB' ? '255,180,171' : accent === '#94C7A4' ? '148,199,164' : '205,182,178'},0.12)">${icon}</span>
      <div class="grow status-title${emphasized ? ' emphasized' : ''}" style="color:${error != null || result != null ? accent : '#F6EAE7'}">${esc(title)}</div>
    </div>
    ${
      error != null || result != null
        ? `<p class="status-detail">${esc(detail)}</p><div class="status-actions">${action}</div>`
        : ''
    }
  </div>`;
}

function colorScreenHtml(snapshot) {
  const mode = snapshot.mode === 'click' ? 'click' : 'drag';
  const showArrows = snapshot.show_arrows !== false;
  return `<section class="controls-card" id="controls-card">
    <p class="section-label center" style="font-weight:500;margin-bottom:12px">Select Your Color:</p>
    <div class="row" style="gap:8px">
      <button type="button" class="btn filled tall grow" data-action="select-color" data-value="auto" title="Find your color from the board when you press Play (F)">Auto</button>
      <button type="button" class="btn outlined tall grow" data-action="select-color" data-value="w" title="Play as White (W)" style="background:var(--surface-raised);padding-left:8px;padding-right:8px">White</button>
      <button type="button" class="btn outlined tall grow" data-action="select-color" data-value="b" title="Play as Black (B)" style="background:var(--surface-raised);padding-left:8px;padding-right:8px">Black</button>
    </div>
    <div style="height:18px"></div>
    ${engineControlHtml(snapshot)}
    <hr class="divider wide" />
    ${delayControlHtml(snapshot)}
    <div style="height:16px"></div>
    <span class="section-label">Move Mode:</span>
    ${segmentedHtml({
      key: '',
      setting: 'mode',
      selected: mode,
      label: 'Move mode',
      buttons: [
        { value: 'drag', label: 'Drag' },
        { value: 'click', label: 'Click' },
      ],
    })}
    <div style="height:14px"></div>
    ${checkboxHtml({
      id: 'live-arrows-toggle',
      key: 'live-arrows-toggle',
      label: 'Live move arrows',
      checked: showArrows,
      action: 'arrows-toggle',
      title: 'Draw live Stockfish or Maia move arrows with percentages over the board',
    })}
    ${arrowStyleHtml(snapshot)}
    ${humanLikeHtml(snapshot)}
  </section>`;
}

function playingScreenHtml(snapshot) {
  const playable = canPlay(snapshot);
  const busy = snapshot.busy === true;
  const autoMode = snapshot.auto_mode === true;
  const autoEnabled = autoMode || canStartAuto(snapshot);
  const showArrows = snapshot.show_arrows !== false;
  return `<section class="controls-card" id="controls-card">
    <div class="row">
      <button type="button" class="btn filled playing play" id="play-button" data-action="play"${playable ? '' : ' disabled'}>Play Next Move</button>
      <button type="button" class="btn outlined playing stop" data-action="stop"${busy || autoMode ? '' : ' disabled'}>Stop</button>
    </div>
    <div style="height:16px"></div>
    <span class="section-label" style="font-weight:500;margin-bottom:4px">Castling Rights:</span>
    <div class="row" style="gap:8px">
      <div class="grow">${checkboxHtml({
        id: 'kingside-toggle',
        label: 'Kingside',
        checked: snapshot.kingside === true,
        setting: 'kingside',
      })}</div>
      <div class="grow">${checkboxHtml({
        id: 'queenside-toggle',
        label: 'Queenside',
        checked: snapshot.queenside === true,
        setting: 'queenside',
      })}</div>
    </div>
    <hr class="divider" style="margin:9px 0" />
    <div title="Start on your turn. Auto plays the first move, then waits for the opponent.">
      ${checkboxHtml({
        id: 'auto-toggle',
        label: 'Auto Next Moves',
        checked: autoMode,
        disabled: !autoEnabled,
        action: 'auto-toggle',
        title: 'Start on your turn. Auto plays the first move, then waits for the opponent.',
      })}
    </div>
    ${moveStatusHtml(snapshot)}
    <hr class="divider wide" />
    ${engineControlHtml(snapshot)}
    <div style="height:8px"></div>
    ${checkboxHtml({
      id: 'live-arrows-toggle-playing',
      key: 'live-arrows-toggle-playing',
      label: 'Live move arrows',
      checked: showArrows,
      action: 'arrows-toggle',
      title: 'Draw live Stockfish or Maia move arrows with percentages over the board',
    })}
  </section>`;
}

function renderArrowPreview(snapshot) {
  const svg = document.getElementById('arrow-preview-svg');
  if (!svg || !Arrows) return;
  const live = snapshot.live;
  const candidates =
    Array.isArray(live?.candidates) && live.candidates.length
      ? live.candidates
      : [
          { move: 'e2e4', probability: 54 },
          { move: 'd2d4', probability: 27 },
          { move: 'g1f3', probability: 11 },
        ];
  const orientation = live?.orientation ?? (snapshot.color === 'b' ? 'b' : 'w');
  const look = {
    color: hexColor(snapshot.arrow_color),
    thickness: num(snapshot.arrow_thickness, 1),
    opacity: num(snapshot.arrow_opacity, 0.8),
    style: snapshot.arrow_style ?? 'solid',
    count: Math.trunc(num(snapshot.arrow_count, 3)),
  };
  const arrows = Arrows.planArrows(candidates, orientation, look.count, look.color);
  const density = clamp(globalThis.devicePixelRatio || 1, 1, 3);
  svg.setAttribute('viewBox', '0 0 240 240');
  Arrows.renderArrows(svg, arrows, look, 240, 240, 0, 0, density);
}

function captureFocus() {
  const active = document.activeElement;
  if (!active || !(active instanceof HTMLElement) || !document.getElementById('screen')?.contains(active)) {
    return null;
  }
  let selector = null;
  if (active.id) selector = `#${CSS.escape(active.id)}`;
  else if (active.dataset.setting) selector = `[data-setting="${CSS.escape(active.dataset.setting)}"]`;
  if (!selector) return null;
  const selection =
    typeof active.selectionStart === 'number'
      ? { start: active.selectionStart, end: active.selectionEnd }
      : null;
  return { selector, selection };
}

function restoreFocus(saved) {
  if (!saved) return;
  const node = document.querySelector(saved.selector);
  if (!(node instanceof HTMLElement)) return;
  node.focus({ preventScroll: true });
  if (saved.selection && typeof node.setSelectionRange === 'function') {
    try {
      node.setSelectionRange(saved.selection.start, saved.selection.end);
    } catch {
      // Some input types do not expose a text selection.
    }
  }
}

function errorBannerHtml(snapshot) {
  if (snapshot.error == null || showSetup(snapshot) || appColor(snapshot) != null) return '';
  return `<div class="error-banner" role="alert">
    <span class="grow">${esc(snapshot.error)}</span>
    <button type="button" class="btn text" data-action="move-details">Details</button>
  </div>`;
}

function render(snapshot) {
  ui.latest = snapshot;
  const back = document.getElementById('back-button');
  const hasColor = appColor(snapshot) != null;
  back.classList.toggle('hidden', !hasColor);
  back.disabled = !hasColor;
  document.getElementById('banner').innerHTML = errorBannerHtml(snapshot);
  const setupVisible = showSetup(snapshot);
  const controlsVisible =
    !setupVisible || (snapshot.engine_ready === true && snapshot.busy !== true);
  const saved = captureFocus();
  const screen = document.getElementById('screen');
  screen.innerHTML =
    setupHtml(snapshot) +
    (controlsVisible
      ? appColor(snapshot) == null
        ? colorScreenHtml(snapshot)
        : playingScreenHtml(snapshot)
      : '');
  restoreFocus(saved);
  if (appColor(snapshot) == null && ui.arrowOpen) renderArrowPreview(snapshot);
}

function configure(patch) {
  const ok = runtime.configure(patch);
  if (ok) {
    if (Object.prototype.hasOwnProperty.call(patch, 'rating')) {
      ui.ratingDraft = null;
      ui.ratingError = null;
    }
  }
  return ok;
}

function applyRatingField() {
  const input = document.getElementById('rating-input');
  const text = (input?.value ?? '').trim();
  const value = /^\d+$/.test(text) ? Number(text) : NaN;
  if (!Number.isInteger(value) || value < MIN_ELO || value > MAX_ELO) {
    ui.ratingError = `Enter a whole number from ${MIN_ELO} to ${MAX_ELO}`;
    const saved = captureFocus();
    render(ui.latest ?? runtime.getSnapshot());
    restoreFocus(saved);
    return;
  }
  ui.ratingError = null;
  ui.ratingDraft = null;
  configure({ rating: value });
}

function changeColor() {
  runtime.stop();
  configure({ color: null });
}

function newGame() {
  const snapshot = ui.latest ?? runtime.getSnapshot();
  if (snapshot.auto_color !== true) {
    changeColor();
    return;
  }
  runtime.stop();
  configure({ color: 'auto' });
}

function selectColor(value) {
  configure({ color: value });
}

function setupAction() {
  const snapshot = ui.latest ?? runtime.getSnapshot();
  if (snapshot.busy === true) {
    runtime.stop();
    return;
  }
  if (snapshot.engine_ready === true) {
    runtime.initializeCapture();
  } else {
    runtime.initialize();
  }
}

function playIfAllowed() {
  const snapshot = ui.latest ?? runtime.getSnapshot();
  if (!canPlay(snapshot)) return;
  runtime.play();
}

function toggleAuto() {
  const snapshot = ui.latest ?? runtime.getSnapshot();
  const autoMode = snapshot.auto_mode === true;
  if (autoMode) {
    runtime.setAuto(false);
    return;
  }
  if (!canStartAuto(snapshot)) return;
  runtime.setAuto(true);
}

function toggleArrows(enabled) {
  runtime.setArrows(enabled);
}

function updateOutput(setting, value) {
  if (setting === 'human_delay') {
    const min = Number(document.getElementById('human-delay-min')?.value ?? 0);
    const max = Number(document.getElementById('human-delay-max')?.value ?? 0);
    document.querySelectorAll('[data-output="human_delay"]').forEach((node) => {
      node.textContent = `${min.toFixed(1)}–${max.toFixed(1)} s`;
    });
    return;
  }
  document.querySelectorAll(`[data-output="${CSS.escape(setting)}"]`).forEach((node) => {
    node.textContent = formatOutput(setting, value);
  });
}

function onScreenClick(event) {
  const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
  if (!target) return;
  const screen = document.getElementById('screen');
  const header = document.getElementById('header');
  if (!(screen?.contains(target) || header?.contains(target))) return;
  if (target.disabled) return;
  const action = target.dataset.action;
  switch (action) {
    case 'back':
      changeColor();
      break;
    case 'shortcuts':
      openShortcuts();
      break;
    case 'setup':
      setupAction();
      break;
    case 'configure': {
      const setting = target.dataset.setting;
      if (!setting) break;
      const raw = target.dataset.value ?? '';
      const value = target.dataset.type === 'int' ? parseInt(raw, 10) : raw;
      configure({ [setting]: value });
      break;
    }
    case 'select-color':
      selectColor(target.dataset.value);
      break;
    case 'toggle-arrow':
      ui.arrowOpen = !ui.arrowOpen;
      render(ui.latest ?? runtime.getSnapshot());
      break;
    case 'toggle-human':
      ui.humanOpen = !ui.humanOpen;
      render(ui.latest ?? runtime.getSnapshot());
      break;
    case 'delay-dec':
      configure({ delay: (Math.round(num(ui.latest?.delay, 0.4) * 10) - 1) / 10 });
      break;
    case 'delay-inc':
      configure({ delay: (Math.round(num(ui.latest?.delay, 0.4) * 10) + 1) / 10 });
      break;
    case 'rating-apply':
      applyRatingField();
      break;
    case 'retry-human':
      runtime.retryHuman();
      break;
    case 'play':
      playIfAllowed();
      break;
    case 'stop':
      runtime.stop();
      break;
    case 'new-game':
      newGame();
      break;
    case 'move-details':
      openMoveDetails();
      break;
    case 'custom-color':
      openArrowColorDialog();
      break;
    default:
      break;
  }
}

function onScreenChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.dataset.action === 'arrows-toggle' && target instanceof HTMLInputElement) {
    toggleArrows(target.checked);
    return;
  }
  if (target.dataset.action === 'auto-toggle' && target instanceof HTMLInputElement) {
    runtime.setAuto(target.checked);
    return;
  }
  const setting = target.dataset.setting;
  if (!setting) return;
  if (target instanceof HTMLInputElement && target.type === 'checkbox') {
    configure({ [setting]: target.checked });
    return;
  }
  if (target instanceof HTMLInputElement && target.type === 'range') {
    const value =
      target.dataset.type === 'int'
        ? parseInt(target.value, 10)
        : Number(target.value);
    const snapshot = ui.latest ?? runtime.getSnapshot();
    if (setting === 'human_delay_min') {
      const max = num(snapshot.human_delay_max, 3);
      const next = value > max ? { human_delay_min: value, human_delay_max: value } : { human_delay_min: value };
      configure(next);
      return;
    }
    if (setting === 'human_delay_max') {
      const min = num(snapshot.human_delay_min, 0.8);
      const next = value < min ? { human_delay_min: value, human_delay_max: value } : { human_delay_max: value };
      configure(next);
      return;
    }
    if (setting === 'rating') {
      ui.ratingDraft = null;
      ui.ratingError = null;
    }
    configure({ [setting]: value });
  }
}

function onScreenInput(event) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.id === 'rating-input' && target instanceof HTMLInputElement) {
    const filtered = target.value.replace(/\D/g, '').slice(0, 4);
    if (target.value !== filtered) target.value = filtered;
    ui.ratingDraft = filtered;
    if (ui.ratingError) {
      ui.ratingError = null;
      target.classList.remove('invalid');
      target.removeAttribute('aria-invalid');
      const err = document.querySelector('.field-error[data-for="rating-input"]');
      if (err) err.remove();
    }
    return;
  }
  if (target instanceof HTMLInputElement && target.type === 'range') {
    const setting = target.dataset.setting;
    if (!setting) return;
    if (setting === 'human_delay_min' || setting === 'human_delay_max') {
      updateOutput('human_delay', target.value);
    } else {
      updateOutput(setting, target.value);
    }
  }
}

function isEditableTarget(target) {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function onKeyDown(event) {
  if (ui.dialog) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeDialog();
      return;
    }
    if (event.key === 'Enter' && ui.dialog.kind === 'arrow-color') {
      const target = event.target;
      if (target instanceof HTMLInputElement && target.id === 'arrow-color-input') {
        event.preventDefault();
        applyArrowColorDialog();
      }
      return;
    }
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target;
  if (isEditableTarget(target)) {
    if (target instanceof HTMLInputElement && target.id === 'rating-input' && event.key === 'Enter') {
      event.preventDefault();
      applyRatingField();
    }
    return;
  }
  const snapshot = ui.latest ?? runtime.getSnapshot();
  const color = appColor(snapshot);
  const key = event.key;
  switch (key) {
    case 'Escape':
      if (color != null) {
        event.preventDefault();
        changeColor();
      }
      break;
    case 'f':
    case 'F':
      if (color == null) {
        event.preventDefault();
        selectColor('auto');
      }
      break;
    case 'w':
    case 'W':
      if (color == null) {
        event.preventDefault();
        selectColor('w');
      }
      break;
    case 'b':
    case 'B':
      if (color == null) {
        event.preventDefault();
        selectColor('b');
      }
      break;
    case 'd':
    case 'D':
      if (color == null) {
        event.preventDefault();
        configure({ mode: 'drag' });
      }
      break;
    case 'c':
    case 'C':
      if (color == null) {
        event.preventDefault();
        configure({ mode: 'click' });
      }
      break;
    case 'ArrowUp':
      if (color == null) {
        event.preventDefault();
        const delay = clamp((Math.round(num(snapshot.delay, 0.4) * 10) + 1) / 10, 0, 1);
        configure({ delay });
      }
      break;
    case 'ArrowDown':
      if (color == null) {
        event.preventDefault();
        const delay = clamp((Math.round(num(snapshot.delay, 0.4) * 10) - 1) / 10, 0, 1);
        configure({ delay });
      }
      break;
    case 'ArrowRight':
      event.preventDefault();
      if (isMaia(snapshot)) {
        configure({ rating: clamp(num(snapshot.rating, 1500) + 100, MIN_ELO, MAX_ELO) });
      } else {
        configure({ depth: clamp(num(snapshot.depth, 15) + 1, 10, 30) });
      }
      break;
    case 'ArrowLeft':
      event.preventDefault();
      if (isMaia(snapshot)) {
        configure({ rating: clamp(num(snapshot.rating, 1500) - 100, MIN_ELO, MAX_ELO) });
      } else {
        configure({ depth: clamp(num(snapshot.depth, 15) - 1, 10, 30) });
      }
      break;
    case 'p':
    case 'P':
      event.preventDefault();
      playIfAllowed();
      break;
    case 'a':
    case 'A':
      event.preventDefault();
      toggleAuto();
      break;
    case 'k':
    case 'K':
      if (color != null) {
        event.preventDefault();
        configure({ kingside: snapshot.kingside !== true });
      }
      break;
    case 'q':
    case 'Q':
      if (color != null) {
        event.preventDefault();
        configure({ queenside: snapshot.queenside !== true });
      }
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------------------------
// Dialogs

function modalRoot() {
  return document.getElementById('modal-root');
}

function showModal({ title, body, actions = '', wide = false }) {
  const root = modalRoot();
  root.innerHTML = `<div class="modal-root" data-modal-backdrop>
    <div class="dialog${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="dialog-header"><h2 class="dialog-title">${esc(title)}</h2></div>
      <div class="dialog-body">${body}</div>
      ${actions ? `<div class="dialog-actions">${actions}</div>` : ''}
    </div>
  </div>`;
  const autofocus = root.querySelector('[data-autofocus]');
  if (autofocus instanceof HTMLElement) autofocus.focus();
}

function closeDialog() {
  if (ui.diag?.timer) clearTimeout(ui.diag.timer);
  ui.diag = null;
  ui.dialog = null;
  modalRoot().innerHTML = '';
}

function openShortcuts() {
  ui.dialog = { kind: 'shortcuts' };
  const body = `<p class="dialog-content-text">Color screen
F — find my color from the board (Auto)
W / B — White / Black
D / C — drag / click moves
↑ / ↓ — screenshot delay

While playing
P — play next move
A — Auto play on / off (start on your turn)
K / Q — kingside / queenside castling
Esc — stop and go back to the color screen

Anywhere
← / → — depth (Stockfish) or rating (Maia); type any exact Elo from 100 to 3500

Live move arrows draw over the board while enabled.

Browser shortcuts work while this dashboard window has focus.</p>`;
  showModal({
    title: 'Keyboard shortcuts',
    body,
    actions: `<button type="button" class="btn text" data-action="modal-diagnostics">Diagnostics / logs</button><button type="button" class="btn text" data-action="modal-close">Close</button>`,
  });
}

function openMoveDetails() {
  const message = ui.latest?.error ?? '';
  ui.dialog = { kind: 'move-details' };
  showModal({
    title: 'Move details',
    body: `<pre class="dialog-content-text">${esc(message)}</pre>`,
    actions: `<button type="button" class="btn text" data-action="modal-close">Close</button>`,
  });
}

function openArrowColorDialog() {
  const initial = hexColor(ui.latest?.arrow_color);
  ui.dialog = { kind: 'arrow-color' };
  showModal({
    title: 'Arrow color',
    body: `<div class="dialog-field color-dialog-field">
      <label for="arrow-color-input">Hex color</label>
      <input id="arrow-color-input" data-autofocus data-role="arrow-color-input" type="text" maxlength="7" value="${esc(initial)}" placeholder="#c94a40" autocomplete="off" spellcheck="false" />
      <div class="field-error" data-role="arrow-color-error"></div>
    </div>`,
    actions: `<button type="button" class="btn text" data-action="modal-close">Cancel</button><button type="button" class="btn filled" data-action="arrow-color-apply">Apply</button>`,
  });
  const input = document.getElementById('arrow-color-input');
  if (input instanceof HTMLInputElement) input.select();
}

function applyArrowColorDialog() {
  const input = document.getElementById('arrow-color-input');
  const errorNode = document.querySelector('[data-role="arrow-color-error"]');
  let text = (input instanceof HTMLInputElement ? input.value : '').trim();
  if (!text.startsWith('#')) text = `#${text}`;
  if (!/^#[0-9a-fA-F]{6}$/.test(text)) {
    const message = 'Use six hex digits, for example #c94a40';
    if (errorNode) errorNode.textContent = message;
    if (input instanceof HTMLInputElement) {
      input.classList.add('invalid');
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    }
    return;
  }
  const color = text.toLowerCase();
  closeDialog();
  configure({ arrow_color: color });
}

// ---------------------------------------------------------------------------
// Diagnostics and manual calibration

function formatThinkTime(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'No moves yet';
  const millis = Math.round(value);
  if (millis < 1000) return `${millis} ms`;
  const seconds = millis / 1000;
  return `${seconds.toFixed(seconds >= 10 ? 1 : 2)} s`;
}

function formatPercent(fraction) {
  const text = (clamp(fraction, 0, 1) * 100).toFixed(2);
  return text.replace(/\.?0+$/, '');
}

function boardRect(calibration) {
  const board = calibration?.board;
  if (!board) return null;
  if (Array.isArray(board) && board.length === 4 && board.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    return { left: board[0], top: board[1], width: board[2] - board[0], height: board[3] - board[1] };
  }
  if (typeof board === 'object') {
    const x = board.x;
    const y = board.y;
    const width = board.width;
    const height = board.height;
    if ([x, y, width, height].every((v) => typeof v === 'number' && Number.isFinite(v))) {
      return { left: x, top: y, width, height };
    }
  }
  return null;
}

function describeRect(rect) {
  if (!rect) return '—';
  return `${Math.round(rect.width)}×${Math.round(rect.height)} at (${Math.round(rect.left)}, ${Math.round(rect.top)})`;
}

function detectedPercent(calibration) {
  const board = boardRect(calibration);
  const width = num(calibration?.width, 0);
  const height = num(calibration?.height, 0);
  if (!board || width <= 0 || height <= 0) return null;
  return [
    (board.left / width) * 100,
    (board.top / height) * 100,
    (board.width / width) * 100,
    (board.height / height) * 100,
  ];
}

function manualSummary(info) {
  const manual = info?.manual ?? {};
  const parts = [];
  if (manual.manual_board != null) parts.push('Board rectangle');
  if (manual.manual_color != null) {
    parts.push(manual.manual_color === 'w' ? 'White fallback' : 'Black fallback');
  }
  if (manual.manual_fen != null) parts.push('Corrected FEN');
  return parts.length ? parts.join(' · ') : 'Automatic detection';
}

function captureHealth(info) {
  const calibration = info?.calibration ?? {};
  const ready = info?.capture?.ready === true;
  if (!ready) {
    const stateError = ui.latest?.error;
    const reason =
      typeof stateError === 'string' && stateError.length > 0 ? stateError : null;
    return reason == null ? 'Not active' : `Stopped · ${reason}`;
  }
  const age = calibration.captured_age_ms;
  const parts = [info?.capture?.mode === 'dom' ? 'DOM board ready' : 'Capture ready'];
  if (typeof age === 'number') {
    parts.push(`${info?.capture?.mode === 'dom' ? 'read' : 'frame'} ${Math.round(age)} ms ago`);
  }
  return parts.join(' · ');
}

function statsHtml(info) {
  const stats = info?.stats ?? {};
  const rows = [
    ['Capture health', captureHealth(info)],
    ['Verified moves', `${num(stats.verified_moves, 0)}`],
    ['Average think time', formatThinkTime(stats.average_think_ms)],
    ['Detection retries', `${num(stats.detection_retries, 0)}`],
    ['Detection failures', `${num(stats.detection_failures, 0)}`],
    ['Capture losses', `${num(stats.capture_losses, 0)}`],
  ];
  return `<div class="diag-section">
    <h3 class="diag-section-title">Session statistics</h3>
    ${rows
      .map(
        ([label, value]) =>
          `<div class="stat-row"><span class="stat-label">${esc(label)}</span><span class="stat-value">${esc(value)}</span></div>`,
      )
      .join('')}
  </div>`;
}

function logsText(info) {
  const logs = Array.isArray(info?.logs) ? info.logs : [];
  return logs.join('\n');
}

function systemHtml(info) {
  const system = info?.system ?? {};
  const lines = [
    `${system.os ?? ''} · ${system.architecture ?? ''}`,
    `${system.cpu_brand ?? ''}`,
    `${num(system.cpu_cores, 0)} logical CPUs`,
  ];
  return esc(lines.join('\n')).replace(/\n/g, '<br />');
}

function calibrationPreviewHtml(info, preview) {
  const calibration = info?.calibration ?? {};
  const width = num(calibration.width, num(preview?.width, 0));
  const height = num(calibration.height, num(preview?.height, 0));
  const dataUrl = preview?.dataUrl;
  if (!dataUrl || width <= 0 || height <= 0) {
    const hint =
      info?.capture?.mode === 'dom'
        ? 'Board is read from the page DOM. No screen-capture frame is available in this mode.'
        : 'No captured frame yet. Run Play or Auto, then reopen Diagnostics to inspect the board, detections and floating overlay.';
    return `<p class="diag-hint">${esc(hint)}</p>`;
  }
  const scale = Math.min(320 / width, 230 / height);
  const displayWidth = Math.max(1, Math.round(width * scale));
  const displayHeight = Math.max(1, Math.round(height * scale));
  return `<div class="preview-wrap">
      <div class="preview-frame" id="calibration-preview-frame" style="width:${displayWidth}px;height:${displayHeight}px">
        <img id="calibration-preview" data-key="calibration-preview" src="${esc(dataUrl)}" alt="Captured frame" />
        <canvas data-role="calibration-canvas" aria-hidden="true"></canvas>
      </div>
    </div>
    <div class="legend">
      <span class="legend-item"><span class="legend-swatch" style="background:var(--warning)"></span>detections</span>
      <span class="legend-item"><span class="legend-swatch" style="background:var(--success)"></span>board</span>
      <span class="legend-item"><span class="legend-swatch" style="background:var(--error)"></span>overlay</span>
    </div>`;
}

function calibrationLinesHtml(info, preview) {
  const calibration = info?.calibration ?? {};
  const width = num(calibration.width, num(preview?.width, 0));
  const height = num(calibration.height, num(preview?.height, 0));
  if (!preview?.dataUrl || width <= 0 || height <= 0) return '';
  const board = boardRect(calibration);
  const fen = calibration.fen;
  const detectionError = calibration.error;
  const lines = [];
  lines.push(`<div class="cal-line"><span class="label">Board: </span><span class="value">${esc(describeRect(board))}</span></div>`);
  lines.push(`<div class="cal-line"><span class="label">Overlay: </span><span class="value">drawn on the chess tab</span></div>`);
  lines.push(
    `<div class="cal-line"><span class="label">Read: </span><span class="value${fen == null && detectionError != null ? ' warn' : ''}">${esc(fen ?? detectionError ?? 'no result yet')}</span></div>`,
  );
  if (fen != null && detectionError != null) {
    lines.push(`<div class="cal-line"><span class="label">Issue: </span><span class="value warn">${esc(detectionError)}</span></div>`);
  }
  return lines.join('');
}

function drawCalibrationCanvas(diag) {
  const canvas = document.querySelector('[data-role="calibration-canvas"]');
  const frame = document.getElementById('calibration-preview-frame');
  if (!(canvas instanceof HTMLCanvasElement) || !(frame instanceof HTMLElement)) return;
  const info = diag.info;
  const preview = diag.preview;
  const calibration = info?.calibration ?? {};
  const frameWidth = num(calibration.width, num(preview?.width, 0));
  const frameHeight = num(calibration.height, num(preview?.height, 0));
  const rect = frame.getBoundingClientRect();
  if (frameWidth <= 0 || frameHeight <= 0 || rect.width <= 0 || rect.height <= 0) return;
  const dpr = clamp(globalThis.devicePixelRatio || 1, 1, 3);
  canvas.width = Math.max(1, Math.round(rect.width * dpr));
  canvas.height = Math.max(1, Math.round(rect.height * dpr));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);
  const sx = rect.width / frameWidth;
  const sy = rect.height / frameHeight;
  const boxes = Array.isArray(preview?.boxes) ? preview.boxes : [];
  for (const box of boxes) {
    if (!box || !['x', 'y', 'width', 'height'].every((k) => typeof box[k] === 'number' && Number.isFinite(box[k]))) continue;
    const isBoard = box.class_id === 12;
    ctx.strokeStyle = isBoard ? 'rgba(240, 163, 154, 0.55)' : 'rgba(232, 181, 108, 0.55)';
    ctx.lineWidth = isBoard ? 1.2 : 0.8;
    ctx.strokeRect(box.x * sx, box.y * sy, box.width * sx, box.height * sy);
  }
  const board = boardRect(calibration);
  if (board) {
    ctx.strokeStyle = '#94C7A4';
    ctx.lineWidth = 2;
    ctx.strokeRect(board.left * sx, board.top * sy, board.width * sx, board.height * sy);
  }
}

function manualStatusText(diag) {
  return diag.manualError ?? diag.manualNotice ?? null;
}

function renderManualStatus(diag) {
  const node = document.getElementById('manual-calibration-status');
  if (!(node instanceof HTMLElement)) return;
  const text = manualStatusText(diag);
  if (text == null) {
    node.hidden = true;
    node.textContent = '';
    node.className = 'manual-status';
    return;
  }
  node.hidden = false;
  node.textContent = text;
  node.className = `manual-status${diag.manualError != null ? ' error' : ''}`;
}

function updateManualDerived(diag) {
  const summary = document.getElementById('manual-summary');
  if (summary) summary.textContent = manualSummary(diag.info);
  const manual = diag.info?.manual ?? {};
  const clearBoard = document.querySelector('[data-action="manual-board-clear"]');
  if (clearBoard instanceof HTMLButtonElement) clearBoard.disabled = manual.manual_board == null;
  const clearFen = document.querySelector('[data-action="manual-fen-clear"]');
  if (clearFen instanceof HTMLButtonElement) clearFen.disabled = manual.manual_fen == null;
  const useDetected = document.querySelector('[data-action="manual-board-use-detected"]');
  if (useDetected instanceof HTMLButtonElement) useDetected.disabled = diag.detectedPercent == null;
  const colorValue = manual.manual_color ?? 'auto';
  document.querySelectorAll('[data-manual-color]').forEach((button) => {
    if (button instanceof HTMLElement) {
      button.setAttribute('aria-pressed', String(button.dataset.manualColor === colorValue));
    }
  });
  const refresh = document.querySelector('[data-action="diag-refresh-preview"]');
  if (refresh instanceof HTMLButtonElement) refresh.disabled = ui.latest?.capture_ready !== true;
}

function manualCalibrationHtml(info, detected) {
  const manual = info?.manual ?? {};
  const manualBoard = Array.isArray(manual.manual_board) ? manual.manual_board : null;
  const initial = manualBoard
    ? manualBoard.map((fraction) => formatPercent(num(fraction, 0)))
    : detected
      ? detected.map((percent) => formatPercent(percent / 100))
      : ['', '', '', ''];
  const fen = manual.manual_fen ?? '';
  const overlayHidden = ui.diag?.manualOpen ? '' : ' hidden';
  const manualColor = manual.manual_color ?? 'auto';
  const colorButtons = [
    ['auto', 'Auto'],
    ['w', 'White'],
    ['b', 'Black'],
  ]
    .map(
      ([value, label]) =>
        `<button type="button" data-action="manual-color" data-manual-color="${value}" data-value="${value}" aria-pressed="${manualColor === value}">${label}</button>`,
    )
    .join('');
  return `<div class="manual-tile" id="manual-calibration" data-key="manual-calibration">
    <button type="button" class="tile-head" data-action="toggle-manual" aria-expanded="${ui.diag?.manualOpen === true}">
      <span><span class="tile-title">Manual calibration</span><span class="tile-subtitle" id="manual-summary">${esc(manualSummary(info))}</span></span>
      ${ICONS.chevron}
    </button>
    <div id="manual-calibration-body"${overlayHidden}>
      <span class="section-label" style="margin-bottom:4px">Fallback color in Auto</span>
      <div class="segmented medium" id="manual-color" data-key="manual-color" role="group" aria-label="Fallback color">${colorButtons}</div>
      <div style="height:12px"></div>
      <span class="section-label" style="margin-bottom:6px">Board rectangle (% of captured frame)</span>
      <div class="manual-fields">
        <div class="text-field"><label for="manual-board-x">X</label><div class="input-wrap"><input id="manual-board-x" data-key="manual-board-x" type="text" inputmode="decimal" value="${esc(initial[0])}" /><span class="suffix">%</span></div></div>
        <div class="text-field"><label for="manual-board-y">Y</label><div class="input-wrap"><input id="manual-board-y" data-key="manual-board-y" type="text" inputmode="decimal" value="${esc(initial[1])}" /><span class="suffix">%</span></div></div>
        <div class="text-field"><label for="manual-board-w">Width</label><div class="input-wrap"><input id="manual-board-w" data-key="manual-board-w" type="text" inputmode="decimal" value="${esc(initial[2])}" /><span class="suffix">%</span></div></div>
        <div class="text-field"><label for="manual-board-h">Height</label><div class="input-wrap"><input id="manual-board-h" data-key="manual-board-h" type="text" inputmode="decimal" value="${esc(initial[3])}" /><span class="suffix">%</span></div></div>
      </div>
      <div class="manual-actions">
        <button type="button" class="btn filled compact" id="manual-board-apply" data-key="manual-board-apply" data-action="manual-board-apply">Apply board</button>
        <button type="button" class="btn outlined compact" id="manual-board-clear" data-key="manual-board-clear" data-action="manual-board-clear"${manual.manual_board == null ? ' disabled' : ''}>Clear</button>
        <button type="button" class="btn text" id="manual-board-use-detected" data-key="manual-board-use-detected" data-action="manual-board-use-detected"${detected == null ? ' disabled' : ''}>Use detected</button>
      </div>
      <div style="height:12px"></div>
      <span class="section-label" style="margin-bottom:2px">Corrected FEN fallback</span>
      <p class="field-hint">Used only when automatic piece reading fails. The active side follows Play/Auto.</p>
      <textarea id="manual-fen-field" data-key="manual-fen-field" spellcheck="false" placeholder="8/8/8/8/8/8/8/K6k w - - 0 1" aria-label="Corrected FEN fallback">${esc(fen)}</textarea>
      <div class="manual-actions">
        <button type="button" class="btn filled compact" id="manual-fen-apply" data-key="manual-fen-apply" data-action="manual-fen-apply">Apply FEN</button>
        <button type="button" class="btn outlined compact" id="manual-fen-clear" data-key="manual-fen-clear" data-action="manual-fen-clear"${manual.manual_fen == null ? ' disabled' : ''}>Clear</button>
      </div>
      <p id="manual-calibration-status" data-key="manual-calibration-status" class="manual-status" hidden></p>
    </div>
  </div>`;
}

function calibrationsSectionHtml(diag) {
  const info = diag.info;
  const calibration = info?.calibration ?? {};
  const age = calibration.captured_age_ms;
  return `<div class="diag-section">
    <h3 class="diag-section-title">
      <span class="grow">Board calibration</span>
      <span class="diag-age" id="diag-age">${typeof age === 'number' ? `frame ${Math.round(age)} ms ago` : ''}</span>
      <button type="button" class="btn text" data-action="diag-refresh-preview" title="Refresh calibration preview">Refresh</button>
    </h3>
    <div id="diag-preview-area">${calibrationPreviewHtml(info, diag.preview)}</div>
    <div id="diag-calibration-lines">${calibrationLinesHtml(info, diag.preview)}</div>
    ${manualCalibrationHtml(info, diag.detectedPercent)}
  </div>`;
}

function diagnosticsBodyHtml(diag) {
  const info = diag.info;
  const logs = logsText(info);
  return `<div class="diagnostics-body">
    <div class="diag-system" id="diag-system">${systemHtml(info)}</div>
    <div id="diag-calibration-anchor">${calibrationsSectionHtml(diag)}</div>
    <div id="diag-stats-anchor">${statsHtml(info)}</div>
    <div>
      <h3 class="diag-section-title" style="margin-bottom:6px">Logs</h3>
      <div class="logs-note">Stored in this dashboard tab</div>
      <div class="logs-box" id="diag-logs">${esc(logs)}</div>
    </div>
  </div>`;
}

function diagnosticsActionsHtml() {
  return `<button type="button" class="btn text" data-action="diag-copy-logs">Copy logs</button>
    <button type="button" class="btn text" data-action="diag-download-logs">Download logs</button>
    <button type="button" class="btn text" data-action="modal-close">Close</button>`;
}

async function loadPreview(diag) {
  if (!runtime.captureReady || runtime.captureMode === 'dom') return;
  try {
    const preview = await runtime.previewFrame();
    if (ui.diag === diag) diag.preview = preview;
  } catch (error) {
    runtime.log('warn', `Diagnostics preview failed: ${error?.message ?? error}`);
  }
}

function updateDiagnosticsDerived(diag) {
  const info = diag.info;
  const setHtml = (id, html) => {
    const node = document.getElementById(id);
    if (node) node.innerHTML = html;
  };
  const system = document.getElementById('diag-system');
  if (system) system.innerHTML = systemHtml(info);
  const age = document.getElementById('diag-age');
  if (age) {
    const ageValue = info?.calibration?.captured_age_ms;
    age.textContent = typeof ageValue === 'number' ? `frame ${Math.round(ageValue)} ms ago` : '';
  }
  setHtml('diag-calibration-lines', calibrationLinesHtml(info, diag.preview));
  setHtml('diag-stats-anchor', statsHtml(info));
  const logs = document.getElementById('diag-logs');
  if (logs) {
    logs.textContent = logsText(info);
    logs.scrollTop = logs.scrollHeight;
  }
  drawCalibrationCanvas(diag);
  updateManualDerived(diag);
  renderManualStatus(diag);
}

function updateDiagnosticsPreview(diag) {
  const previewArea = document.getElementById('diag-preview-area');
  if (!previewArea) return;
  previewArea.innerHTML = calibrationPreviewHtml(diag.info, diag.preview);
  const lines = document.getElementById('diag-calibration-lines');
  if (lines) lines.innerHTML = calibrationLinesHtml(diag.info, diag.preview);
  drawCalibrationCanvas(diag);
}

async function refreshDiagnosticsPreview(diag) {
  const button = document.querySelector('[data-action="diag-refresh-preview"]');
  if (button instanceof HTMLButtonElement) button.disabled = true;
  await loadPreview(diag);
  if (ui.diag !== diag) return;
  diag.info = runtime.diagnostics();
  diag.detectedPercent = detectedPercent(diag.info.calibration);
  updateDiagnosticsPreview(diag);
  updateDiagnosticsDerived(diag);
}

function scheduleDiagRefresh(diag) {
  if (diag.timer) clearTimeout(diag.timer);
  diag.timer = setTimeout(() => {
    diag.timer = null;
    if (ui.diag !== diag) return;
    diag.info = runtime.diagnostics();
    diag.detectedPercent = detectedPercent(diag.info.calibration);
    updateDiagnosticsDerived(diag);
  }, 120);
}

async function openDiagnostics() {
  if (ui.diag?.timer) clearTimeout(ui.diag.timer);
  const diag = {
    info: null,
    preview: null,
    detectedPercent: null,
    manualOpen: false,
    manualError: null,
    manualNotice: null,
    timer: null,
  };
  ui.dialog = { kind: 'diagnostics' };
  ui.diag = diag;
  showModal({
    title: 'Diagnostics',
    wide: true,
    body: '<p class="diag-hint">Loading diagnostics...</p>',
    actions: '<button type="button" class="btn text" data-action="modal-close">Close</button>',
  });
  await loadPreview(diag);
  if (ui.diag !== diag) return;
  diag.info = runtime.diagnostics();
  diag.detectedPercent = detectedPercent(diag.info.calibration);
  showModal({
    title: 'Diagnostics',
    wide: true,
    body: diagnosticsBodyHtml(diag),
    actions: diagnosticsActionsHtml(),
  });
  drawCalibrationCanvas(diag);
  const image = document.getElementById('calibration-preview');
  if (image instanceof HTMLImageElement) {
    image.addEventListener('load', () => {
      if (ui.diag === diag) drawCalibrationCanvas(diag);
    });
  }
  renderManualStatus(diag);
  const logs = document.getElementById('diag-logs');
  if (logs) logs.scrollTop = logs.scrollHeight;
}

function readManualPercent(id) {
  const input = document.getElementById(id);
  const text = (input instanceof HTMLInputElement ? input.value : '').trim().replace(',', '.');
  if (text === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function applyManual(diag, values, notice) {
  const ok = runtime.configure(values);
  const error = ok ? null : runtime.error;
  diag.manualError = error;
  diag.manualNotice = error == null ? notice : null;
  if (ok && Object.prototype.hasOwnProperty.call(values, 'manual_fen')) {
    const normalized = ui.latest?.manual_fen ?? values.manual_fen;
    const field = document.getElementById('manual-fen-field');
    if (field instanceof HTMLTextAreaElement) field.value = normalized ?? '';
  }
  const info = runtime.diagnostics();
  diag.info = info;
  diag.detectedPercent = detectedPercent(info.calibration);
  updateManualDerived(diag);
  renderManualStatus(diag);
}

function setBoardFields(percentValues) {
  const ids = ['manual-board-x', 'manual-board-y', 'manual-board-w', 'manual-board-h'];
  ids.forEach((id, index) => {
    const field = document.getElementById(id);
    if (field instanceof HTMLInputElement) field.value = formatPercent(percentValues[index] / 100);
  });
}

function applyManualBoard(diag) {
  const x = readManualPercent('manual-board-x');
  const y = readManualPercent('manual-board-y');
  const w = readManualPercent('manual-board-w');
  const h = readManualPercent('manual-board-h');
  if (x == null || y == null || w == null || h == null) {
    diag.manualError = 'Enter numbers for X, Y, width and height in percent.';
    diag.manualNotice = null;
    renderManualStatus(diag);
    return;
  }
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 100.01 || y + h > 100.01) {
    diag.manualError = 'Use a positive rectangle that fits inside the frame (0–100%).';
    diag.manualNotice = null;
    renderManualStatus(diag);
    return;
  }
  let left = clamp(x, 0, 100);
  let top = clamp(y, 0, 100);
  let width = clamp(w, 0, 100);
  let height = clamp(h, 0, 100);
  if (left + width > 100) width = 100 - left;
  if (top + height > 100) height = 100 - top;
  if (width <= 0 || height <= 0) {
    diag.manualError = 'Use a positive rectangle that fits inside the frame.';
    diag.manualNotice = null;
    renderManualStatus(diag);
    return;
  }
  applyManual(
    diag,
    { manual_board: [left / 100, top / 100, width / 100, height / 100] },
    'Board rectangle saved. It applies to the next capture.',
  );
}

function applyManualFen(diag) {
  const field = document.getElementById('manual-fen-field');
  const text = (field instanceof HTMLTextAreaElement ? field.value : '').trim();
  if (text === '') {
    diag.manualError = 'Enter a corrected FEN first.';
    diag.manualNotice = null;
    renderManualStatus(diag);
    return;
  }
  applyManual(diag, { manual_fen: text }, 'Corrected FEN saved as fallback.');
}

function copyLogs(diag) {
  const text = logsText(diag.info);
  const done = () => {
    const button = document.querySelector('[data-action="diag-copy-logs"]');
    if (button instanceof HTMLButtonElement) {
      button.textContent = 'Copied';
      setTimeout(() => {
        if (button.isConnected) button.textContent = 'Copy logs';
      }, 1500);
    }
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.left = '-10000px';
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand('copy');
        done();
      } catch {
        // Clipboard unavailable.
      }
      area.remove();
    });
  } else {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.left = '-10000px';
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
      done();
    } catch {
      // Clipboard unavailable.
    }
    area.remove();
  }
}

function downloadLogs(diag) {
  const blob = new Blob([logsText(diag.info)], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `hxegine-logs-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function onModalClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  if (target.hasAttribute('data-modal-backdrop') && event.target === target) {
    closeDialog();
    return;
  }
  const actionNode = target.closest('[data-action]');
  if (!actionNode) return;
  const action = actionNode.dataset.action;
  if (action === 'modal-close') {
    closeDialog();
    return;
  }
  if (action === 'modal-diagnostics') {
    openDiagnostics();
    return;
  }
  if (action === 'arrow-color-apply') {
    applyArrowColorDialog();
    return;
  }
  const diag = ui.diag;
  if (!diag) return;
  switch (action) {
    case 'diag-refresh-preview':
      refreshDiagnosticsPreview(diag);
      break;
    case 'diag-copy-logs':
      copyLogs(diag);
      break;
    case 'diag-download-logs':
      downloadLogs(diag);
      break;
    case 'toggle-manual': {
      diag.manualOpen = !diag.manualOpen;
      const body = document.getElementById('manual-calibration-body');
      if (body instanceof HTMLElement) body.hidden = !diag.manualOpen;
      const head = actionNode;
      if (head instanceof HTMLElement) head.setAttribute('aria-expanded', String(diag.manualOpen));
      break;
    }
    case 'manual-color': {
      const color = actionNode.dataset.manualColor ?? 'auto';
      applyManual(
        diag,
        { manual_color: color },
        color === 'auto'
          ? 'Color fallback cleared; Automatic detection applies.'
          : `Color fallback set to ${color === 'w' ? 'White' : 'Black'}.`,
      );
      break;
    }
    case 'manual-board-apply':
      applyManualBoard(diag);
      break;
    case 'manual-board-clear':
      applyManual(diag, { manual_board: null }, 'Board rectangle cleared.');
      break;
    case 'manual-board-use-detected':
      if (diag.detectedPercent != null) {
        setBoardFields(diag.detectedPercent);
        diag.manualError = null;
        diag.manualNotice = 'Copied the detected board; review it, then Apply board.';
        renderManualStatus(diag);
      }
      break;
    case 'manual-fen-apply':
      applyManualFen(diag);
      break;
    case 'manual-fen-clear': {
      const field = document.getElementById('manual-fen-field');
      if (field instanceof HTMLTextAreaElement) field.value = '';
      applyManual(diag, { manual_fen: null }, 'Corrected FEN cleared.');
      break;
    }
    default:
      break;
  }
}

// ---------------------------------------------------------------------------
// Boot

runtime.subscribe((snapshot) => {
  ui.latest = snapshot;
  render(snapshot);
  if (ui.diag && ui.dialog?.kind === 'diagnostics') scheduleDiagRefresh(ui.diag);
});

document.getElementById('screen').addEventListener('click', onScreenClick);
document.getElementById('screen').addEventListener('change', onScreenChange);
document.getElementById('screen').addEventListener('input', onScreenInput);
document.getElementById('header').addEventListener('click', onScreenClick);
modalRoot().addEventListener('click', onModalClick);
modalRoot().addEventListener('input', (event) => {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.id === 'arrow-color-input') {
    target.classList.remove('invalid');
    target.removeAttribute('aria-invalid');
    const error = document.querySelector('[data-role="arrow-color-error"]');
    if (error) error.textContent = '';
  }
});
window.addEventListener('keydown', onKeyDown);
window.addEventListener('resize', () => {
  if (ui.diag && ui.dialog?.kind === 'diagnostics') {
    drawCalibrationCanvas(ui.diag);
    return;
  }
  if (appColor(ui.latest ?? runtime.getSnapshot()) == null && ui.arrowOpen) {
    renderArrowPreview(ui.latest ?? runtime.getSnapshot());
  }
});
window.addEventListener('pagehide', () => {
  runtime.close();
});

// The preview canvas needs its real size once the diagnostics markup is in the DOM.
const modalObserver = new MutationObserver(() => {
  if (ui.diag && ui.dialog?.kind === 'diagnostics' && document.getElementById('calibration-preview-frame')) {
    drawCalibrationCanvas(ui.diag);
  }
});
modalObserver.observe(modalRoot(), { childList: true, subtree: true });

(async () => {
  render(runtime.getSnapshot());
  try {
    await runtime.start();
  } catch (error) {
    runtime.log('error', `Dashboard start failed: ${error?.message ?? error}`);
    render(runtime.getSnapshot());
  }
})();
