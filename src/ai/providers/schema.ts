import { MOMENT_KINDS } from '../moment-kinds';
import { STRANGER_PROPS } from '../stranger';
import { LLM_JUDGED_FACTORS } from './prompts';

/**
 * JSON schemas in the strict shape structured-output APIs accept.
 *
 * The app's schemas are written for Ollama's constrained decoding, which
 * takes ordinary JSON Schema. Strict structured outputs (Anthropic's
 * `output_config.format`) want every object closed with
 * `additionalProperties: false` and reject numeric and length constraints —
 * so those are stripped here and the parsers, which clamp every value
 * anyway, keep enforcing them.
 */
const UNSUPPORTED = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'minItems', 'maxItems', 'pattern']);

export function toStrictSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(toStrictSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (UNSUPPORTED.has(key)) continue;
    if (key === 'properties' && value && typeof value === 'object') {
      out.properties = Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, toStrictSchema(v)]));
    } else {
      out[key] = toStrictSchema(value);
    }
  }
  if (out.type === 'object') {
    out.additionalProperties = false;
    if (!out.properties) out.properties = {};
  }
  return out;
}

/** Mirrors what parseAnalyzeResponse reads, so the model cannot drift from it. */
export function ANALYZE_SCHEMA(judgeOnly = false) {
  const factorProps: Record<string, unknown> = {};
  // Only the factors the prompt asks for: constraining the model to emit a
  // field we deliberately did not ask about would force it to invent one.
  for (const f of LLM_JUDGED_FACTORS) {
    factorProps[f] = { type: 'number', minimum: 0, maximum: 1 };
  }
  return {
    type: 'object',
    properties: {
      segments: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            kind: { type: 'string', enum: [...MOMENT_KINDS] },
            ...STRANGER_PROPS,
            factors: { type: 'object', properties: factorProps },
            reason: { type: 'string' },
            ...(judgeOnly
              ? {}
              : {
                  title: { type: 'string' },
                  description: { type: 'string' },
                  hook: { type: 'string' },
                  hashtags: { type: 'array', items: { type: 'string' } },
                  keywords: { type: 'array', items: { type: 'string' } },
                }),
          },
          required: ['id', 'anyone', 'halfway', 'clear'],
        },
      },
    },
    required: ['segments'],
  };
}

export const METADATA_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    description: { type: 'string' },
    hook: { type: 'string' },
    hashtags: { type: 'array', items: { type: 'string' } },
    keywords: { type: 'array', items: { type: 'string' } },
  },
  required: ['title', 'description', 'hook', 'hashtags', 'keywords'],
} as const;

