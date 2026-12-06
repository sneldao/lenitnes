// Shared OpenAI-compatible JSON completion helper for Agentic Markets demo agents.
// The helper records provider/model/input/output hashes so model use is evidence,
// not an unverifiable narrative claim.
import crypto from 'node:crypto';
import OpenAI from 'openai';

export interface MarketLlmResult {
  ok: boolean;
  provider: string;
  model: string;
  input_hash: string;
  output_hash: string | null;
  output: Record<string, unknown> | null;
  raw_content: string | null;
  cost_usd: number | null;
  error: string | null;
}

export function sha256Hex(value: string): string {
  return '0x' + crypto.createHash('sha256').update(value).digest('hex');
}

export function extractJsonObject(content: string): Record<string, unknown> | null {
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(content.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function providers(): Array<{ name: string; apiKey: string; baseURL: string; model: string }> {
  const out: Array<{ name: string; apiKey: string; baseURL: string; model: string }> = [];
  if (process.env.HF_TOKEN) {
    out.push({
      name: 'huggingface-router',
      apiKey: process.env.HF_TOKEN,
      baseURL: process.env.HF_ROUTER_BASE_URL ?? 'https://router.huggingface.co/v1',
      model: process.env.MARKET_LLM_MODEL ?? 'Qwen/Qwen2.5-72B-Instruct',
    });
  }
  if (process.env.HF_QWEN_BASE_URL) {
    out.push({
      name: 'hf-qwen-endpoint',
      apiKey: process.env.HF_QWEN_API_KEY || 'not-needed',
      baseURL: process.env.HF_QWEN_BASE_URL,
      model: process.env.HF_QWEN_MODEL ?? 'Qwen/Qwen3.8-27B',
    });
  }
  if (process.env.TOKENROUTER_API_KEY) {
    out.push({
      name: 'tokenrouter',
      apiKey: process.env.TOKENROUTER_API_KEY,
      baseURL: process.env.TOKENROUTER_BASE_URL ?? 'https://api.tokenrouter.com/v1',
      model: process.env.TOKENROUTER_MODEL ?? 'qwen/qwen3.8-max-free',
    });
  }
  return out;
}

export async function completeMarketJson(input: {
  task: string;
  input: Record<string, unknown>;
  schema: string;
  maxTokens?: number;
}): Promise<MarketLlmResult> {
  const prompt = [
    input.task,
    '',
    'Return ONLY one valid JSON object matching this shape:',
    input.schema,
    '',
    'Input data:',
    JSON.stringify(input.input, null, 2),
  ].join('\n');
  const inputHash = sha256Hex(prompt);
  const errors: string[] = [];

  for (const provider of providers()) {
    try {
      const client = new OpenAI({
        apiKey: provider.apiKey,
        baseURL: provider.baseURL,
        timeout: 20_000,
        maxRetries: 0,
      });
      const response = await client.chat.completions.create({
        model: provider.model,
        messages: [
          {
            role: 'system',
            content:
              'You are an autonomous market agent. Be concise, adversarial, and evidence-aware. Return only JSON.',
          },
          { role: 'user', content: prompt },
        ],
        temperature: 0,
        max_tokens: input.maxTokens ?? 500,
      });
      const content = response.choices[0]?.message?.content ?? '';
      const output = extractJsonObject(content);
      if (!output) throw new Error('model_returned_non_json');
      const usage = response.usage as unknown as { cost?: number } | undefined;
      return {
        ok: true,
        provider: provider.name,
        model: response.model || provider.model,
        input_hash: inputHash,
        output_hash: sha256Hex(content),
        output,
        raw_content: content,
        cost_usd: typeof usage?.cost === 'number' ? usage.cost : null,
        error: null,
      };
    } catch (err) {
      errors.push(
        `${provider.name}: ${err instanceof Error ? err.message.slice(0, 160) : String(err)}`,
      );
    }
  }

  return {
    ok: false,
    provider: 'unavailable',
    model: 'none',
    input_hash: inputHash,
    output_hash: null,
    output: null,
    raw_content: null,
    cost_usd: null,
    error: errors.join(' | ') || 'no_provider_configured',
  };
}
