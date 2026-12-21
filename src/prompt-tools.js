const GUIDE = { type: 'function', function: {
  name: 'tool_guide',
  description: 'Read the full instructions for a tool before using an unfamiliar action or argument. Use its exact tool name.',
  parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
} };

function compactSchema(value) {
  if (Array.isArray(value)) return value.map(compactSchema);
  if (!value || typeof value !== 'object') return value;
  const compact = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === 'properties') {
      compact[key] = Object.fromEntries(Object.entries(item).map(([name, schema]) => [name, compactSchema(schema)]));
    } else if (key !== 'description') {
      compact[key] = compactSchema(item);
    }
  }
  return compact;
}

export function promptTools(tools) {
  const definitions = new Map(tools.map((tool) => [tool.function.name, tool]));
  const compact = tools.map((tool) => {
    if (JSON.stringify(tool).length < 700) return tool;
    const { description, parameters } = tool.function;
    const sentence = description.match(/^.{15,}?[.!?](?=\s|$)/s)?.[0] ?? description;
    return { ...tool, function: {
      ...tool.function, description: sentence.slice(0, 220), parameters: compactSchema(parameters),
    } };
  });
  return {
    tools: [...compact, GUIDE],
    guide: (name) => definitions.has(name)
      ? JSON.stringify(definitions.get(name).function)
      : 'Error: no available tool by that name.',
  };
}
