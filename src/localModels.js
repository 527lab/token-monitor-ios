const owns = (object, key) => object !== null && typeof object === 'object' && Object.hasOwn(object, key);

export function createModelResolver(config = {}) {
  const models = config.models || {};
  const hosts = config.hosts || {};
  const unknownHost = config.unknownHost || {};
  const suffixes = [...(config.hostSuffixes || [])]
    .filter((entry) => entry && typeof entry.suffix === 'string' && entry.suffix)
    .sort((a, b) => b.suffix.length - a.suffix.length);

  const hostName = (id) => owns(hosts, id) ? hosts[id]?.name || id : id;

  return (value) => {
    const id = String(value || '');
    if (owns(models, id)) {
      const model = models[id];
      const host = model?.host === null || model?.host === undefined ? null : String(model.host);
      const displayName = model?.displayName || id;
      return {
        id,
        displayName,
        name: host === null ? displayName : `${displayName} · ${hostName(host)}`,
        vendor: model?.vendor || null,
        host,
        local: true
      };
    }

    const suffix = suffixes.find((entry) => id.endsWith(entry.suffix));
    if (suffix) {
      const base = id.slice(0, -suffix.suffix.length);
      const model = owns(models, base) ? models[base] : null;
      const displayName = model?.displayName || base;
      const host = suffix.host === null || suffix.host === undefined ? null : String(suffix.host);
      return {
        id,
        displayName,
        name: host === null ? displayName : `${displayName} · ${hostName(host)}`,
        vendor: model?.vendor || null,
        host,
        local: true
      };
    }

    return { id, displayName: id, name: id, vendor: null, host: null, local: false };
  };
}

export function createHostBreakdown(tokens = {}, costs = {}, config = {}, resolve = createModelResolver(config)) {
  const hosts = new Map(Object.entries(config.hosts || {}).map(([id, host]) => [id, {
    id, name: host.name || id, color: host.color || config.unknownHost?.color || '#8090a6',
    tokens: 0, cost: 0, models: new Map()
  }]));
  let localTokens = 0;
  let localCost = 0;

  for (const [id, rawTokens] of Object.entries(tokens || {})) {
    const model = resolve(id);
    if (!model.local) continue;
    const modelTokens = Number(rawTokens) || 0;
    const modelCost = Number(costs?.[id]) || 0;
    localTokens += modelTokens;
    localCost += modelCost;

    const hostId = model.host === null ? '' : String(model.host);
    if (!hosts.has(hostId)) hosts.set(hostId, {
      id: hostId,
      name: hostId ? String(hostId) : config.unknownHost?.name || '',
      color: config.unknownHost?.color || '#8090a6',
      tokens: 0, cost: 0, models: new Map()
    });
    const host = hosts.get(hostId);
    host.tokens += modelTokens;
    host.cost += modelCost;
    const row = host.models.get(model.displayName) || { name: model.displayName, vendor: model.vendor, tokens: 0, cost: 0 };
    row.tokens += modelTokens;
    row.cost += modelCost;
    host.models.set(model.displayName, row);
  }

  if (!(localTokens > 0 || localCost > 0)) return null;
  return {
    tokens: localTokens,
    cost: localCost,
    hosts: [...hosts.values()]
      .filter((host) => host.tokens > 0 || host.cost > 0 || Object.hasOwn(config.hosts || {}, host.id))
      .map((host) => ({
        ...host,
        share: localTokens > 0 ? host.tokens / localTokens : 0,
        models: [...host.models.values()].sort((a, b) => b.tokens - a.tokens)
      }))
  };
}
