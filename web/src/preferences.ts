import { defaults, persist, validated, type Prefs } from './core'
import {
  panel,
  select,
  range,
  toggle,
  button,
  entry,
  el,
  file,
  download,
  say,
} from './ui'
import { levels, strategies, ExposureController, Timing } from './exposure'
import type { Camera } from './camera'
export function exposurePanel(
  p: Prefs,
  c: Camera,
  e: ExposureController,
  t: Timing,
  refresh: () => void,
) {
  const b = panel('Exposure intelligence'),
    save = () => {
      persist(p)
      refresh()
    }
  select(b, 'Intelligence', levels, p.intelligence, (v) => {
    p.intelligence = v
    if (v === 'Off') {
      p.compose = false
      p.autoGrade = false
      p.autoZoom = false
      p.autoCapture = false
    }
    save()
  })
  select(b, 'Exposure strategy', strategies, p.exposureProfile, (v) => {
    p.exposureProfile = v
    save()
  })
  select(
    b,
    'Physical exposure controller',
    ['Guidance', 'Adaptive', 'Shutter priority', 'ISO priority', 'Manual'],
    p.ae,
    async (v) => {
      p.ae = v
      if (
        v === 'Guidance' &&
        Array.isArray(c.caps.exposureMode) &&
        (c.caps.exposureMode as string[]).includes('continuous')
      )
        await c.set('exposureMode', 'continuous')
      save()
    },
  )
  select(
    b,
    'Software metering',
    [
      'Multi-zone',
      'Center weighted',
      'Spot',
      'Highlight weighted',
      'Subject priority',
      'Face priority',
      'AI scene-aware',
    ],
    p.meter,
    (v) => {
      p.meter = v
      save()
    },
  )
  select(
    b,
    'Shutter angle',
    ['45', '90', '144', '172.8', '180', '270', '360', String(p.angle)].filter(
      (s, i, a) => a.indexOf(s) === i,
    ),
    String(p.angle),
    (v) => {
      p.angle = +v
      save()
    },
  )
  range(b, 'Custom angle (degrees)', p.angle, 1, 360, 0.1, (v) => {
    p.angle = v
    save()
  })
  for (const [key, label] of [
    ['minTime', 'Shortest auto exposure (1/s)'],
    ['maxTime', 'Longest auto exposure (1/s)'],
    ['shutterTarget', 'Priority shutter (1/s)'],
  ] as const)
    entry(
      b,
      label,
      String(Math.round(1 / p[key])),
      (v) => {
        if (+v <= 0) throw Error('Enter a positive denominator')
        p[key] = 1 / Math.min(40000, +v)
        p.maxTime = Math.max(p.maxTime, p.minTime)
        save()
      },
      'number',
    )
  for (const [key, label] of [
    ['isoLow', 'Minimum ISO'],
    ['isoHigh', 'Maximum ISO'],
    ['isoTarget', 'Priority ISO'],
  ] as const)
    entry(
      b,
      label,
      String(p[key]),
      (v) => {
        if (+v < 1) throw Error('ISO must be positive')
        p[key] = Math.min(204800, Math.round(+v))
        p.isoHigh = Math.max(p.isoLow, p.isoHigh)
        save()
      },
      'number',
    )
  select(
    b,
    'Anti-banding mains frequency',
    ['0', '50', '60'],
    String(p.mains),
    (v) => {
      p.mains = +v
      save()
    },
    ['Off', '50 Hz', '60 Hz'],
  )
  range(b, 'Exposure transition speed', p.transition, 0.1, 3, 0.1, (v) => {
    p.transition = v
    save()
  })
  toggle(b, 'Freeze automatic adjustments', p.exposureLock, (v) => {
    p.exposureLock = v
    save()
  })
  const result = el('pre')
  b.append(result)
  const tick = () => {
    if (!result.isConnected) return
    const r = e.recommendation
    result.textContent = [
      e.status,
      r
        ? 'Suggested ' +
          (r.seconds * 1000).toFixed(2) +
          ' ms' +
          (r.iso === undefined ? '' : ' · ISO ' + Math.round(r.iso)) +
          ' · ' +
          r.reason
        : 'Waiting for measured light and motion',
      'Requested ' +
        p.fps +
        ' fps · negotiated ' +
        (c.actual.frameRate || 'unavailable') +
        ' · observed ' +
        (t.metrics.source || 'measuring'),
      'Preview ' +
        (t.metrics.preview || 'measuring') +
        ' fps · missed callbacks ' +
        t.metrics.missed,
    ].join('\n')
    setTimeout(tick, 600)
  }
  tick()
}
const categories: Record<string, (keyof Prefs)[]> = {
  Camera: [
    'mode',
    'device',
    'fps',
    'zoom',
    'photoRatio',
    'videoRatio',
    'resolution',
    'seconds',
    'frameCount',
    'burstCount',
    'hardwareValues',
    'stack',
    'nightSeconds',
    'nightStyle',
  ],
  Exposure: [
    'ae',
    'exposureProfile',
    'meter',
    'angle',
    'isoLow',
    'isoHigh',
    'isoTarget',
    'maxTime',
    'minTime',
    'shutterTarget',
    'mains',
    'transition',
    'exposureLock',
  ],
  Intelligence: [
    'intelligence',
    'objects',
    'compose',
    'autoZoom',
    'autoGrade',
    'autoCapture',
    'battery',
  ],
  Processing: [
    'grade',
    'upscale',
    'slowFactor',
    'videoNeural',
    'videoGuide',
    'stabilize',
    'interpolate',
    'exportFPS',
    'exportHeight',
    'exportBitrate',
    'renderBudget',
    'processing',
    'bufferMs',
  ],
}
const presets: Record<string, Partial<Prefs>> = {
  'Maximum Photo Quality': {
    mode: 'Photo',
    intelligence: 'Maximum',
    frameCount: 8,
    original: true,
  },
  'Professional Portrait': { mode: 'Portrait', exposureProfile: 'Portrait' },
  'Natural Landscape': { mode: 'Photo', exposureProfile: 'Low noise' },
  'Night Photography': { mode: 'Night', nightSeconds: 5 },
  'Automotive Photography': { mode: 'Photo', exposureProfile: 'Motion Freeze' },
  'Studio Product Photography': {
    mode: 'Studio',
    exposureProfile: 'Studio Quality',
  },
  'Sports Photography': {
    mode: 'Burst',
    burstCount: 12,
    exposureProfile: 'Sports',
  },
  'Cinematic 24 FPS': { mode: 'Cinematic video', fps: 24, angle: 180 },
  'Professional 4K': { mode: 'Pro Video', resolution: 2160 },
  'High-Speed 120 FPS': { mode: 'High-speed original', fps: 120 },
  'High-Speed 240 FPS': { mode: 'High-speed original', fps: 240 },
  'Extreme Slow Motion': { slowFactor: 40, interpolate: 960, exportFPS: 24 },
  '4K AI Enhanced': { exportHeight: 2160, upscale: 2, videoNeural: 0.7 },
  '8K AI Enhanced': { exportHeight: 4320, upscale: 4, videoNeural: 0.7 },
  'Low-Light Cinematic': {
    mode: 'Cinematic video',
    exposureProfile: 'Low Light',
  },
  'Ultra-Low Noise': { mode: 'Night', frameCount: 16 },
  'Battery Saving': { battery: true, intelligence: 'Lite' },
}
export function preferences(p: Prefs, refresh: () => void) {
  const b = panel('Preferences & profiles')
  let name = ''
  const apply = (v: Partial<Prefs>) => {
    Object.assign(p, validated({ ...p, ...v }))
    persist(p, true)
    refresh()
    say('Preferences applied. Camera requests take effect on the next start.')
  }
  let custom: Record<string, Prefs> = {}
  try {
    custom = JSON.parse(localStorage.getItem('lumora.cameraProfiles') || '{}')
  } catch {}
  const put = () =>
    localStorage.setItem('lumora.cameraProfiles', JSON.stringify(custom))
  select(
    b,
    'Apply profile',
    ['', ...Object.keys(presets), ...Object.keys(custom)],
    '',
    (k) => {
      if (k) apply(custom[k] || presets[k])
    },
  )
  entry(b, 'Profile name', '', (v) => (name = v.trim()))
  b.append(
    button('Save current profile', () => {
      if (!name || name in Object.prototype) throw Error('Enter a profile name')
      custom[name] = structuredClone(p)
      put()
      preferences(p, refresh)
    }),
  )
  select(b, 'Delete saved profile', ['', ...Object.keys(custom)], '', (k) => {
    if (k && confirm('Delete ' + k + '?')) {
      delete custom[k]
      put()
      preferences(p, refresh)
    }
  })
  range(
    b,
    'Processing memory budget (MB)',
    p.renderBudget,
    32,
    768,
    16,
    (v) => {
      p.renderBudget = v
      persist(p)
    },
  )
  toggle(b, 'Shutter haptics', p.haptics, (v) => {
    p.haptics = v
    persist(p)
  })
  select(b, 'Reset category', ['', ...Object.keys(categories)], '', (k) => {
    if (!k) return
    for (const key of categories[k])
      Object.assign(p, { [key]: structuredClone(defaults[key]) })
    apply(p)
  })
  b.append(
    button('Export settings and profiles', () =>
      download(
        JSON.stringify(
          { version: 2, preferences: p, profiles: custom },
          null,
          2,
        ),
        'Lumora-settings.json',
      ),
    ),
    button('Restore previous settings', () => {
      const backup = localStorage.getItem('lumora.settingsBackup')
      if (!backup) throw Error('No backup yet')
      apply(validated(JSON.parse(backup).preferences))
    }),
    button('Reset settings', () => {
      if (confirm('Reset preferences? Your media and projects are kept.'))
        apply(defaults)
    }),
  )
  file(b, 'Import settings backup', '.json', async (f) => {
    if (f.size > 1e6) throw Error('Settings file is too large')
    const v = JSON.parse(await f.text())
    if (v.version !== 2 || !v.preferences)
      throw Error('Unsupported settings backup')
    apply(validated(v.preferences))
    for (const [k, value] of Object.entries(v.profiles || {}))
      if (!(k in Object.prototype)) custom[k] = validated(value)
    put()
  })
}
