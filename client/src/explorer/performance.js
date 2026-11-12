// Pure policy: no WebGL probe or user-agent sniffing is needed before choosing a budget.
export function choosePerformanceProfile({ quality, coarsePointer = false, viewportWidth = Infinity,
  deviceMemory, hardwareConcurrency, saveData = false } = {}) {
  const constrained = (coarsePointer && viewportWidth <= 1024) ||
    (Number.isFinite(deviceMemory) && deviceMemory > 0 && deviceMemory <= 4) ||
    (Number.isFinite(hardwareConcurrency) && hardwareConcurrency > 0 && hardwareConcurrency <= 4) || saveData;
  const name = quality === 'low' || quality === 'balanced' ? quality : constrained ? 'low' : 'balanced';
  return name === 'low'
    ? { name, near: 300, macro: 2000, pixelRatio: 0.8, shadowSize: 512, maxFps: 30 }
    : { name, near: 500, macro: 4500, pixelRatio: 1, shadowSize: 1024, maxFps: 60 };
}

export function performanceDefaults(profile) {
  return {
    quality: profile.name, near: profile.near, macro: profile.macro, pr: profile.pixelRatio, sm: profile.shadowSize,
    // Presence-based switches must be omitted for balanced mode, never set to zero.
    ...(profile.name === 'low' ? { noshadow: 1 } : {}),
  };
}
