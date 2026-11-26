/**
 * Shared low-latency LLM provider configuration and parallel model racing.
 * Supports Groq, Google Gemini (OpenAI-compat), OpenRouter, and NVIDIA NIM.
 */

const cleanEnvSecret = (val) =>
  (val || '').trim().replace(/^["']|["']$/g, '').replace(/[\r\n\t]/g, '');

const getProviderConfig = () => {
  const groqKey = cleanEnvSecret(process.env.GROQ_API_KEY);
  if (groqKey) {
    return {
      provider: 'groq',
      apiKey: groqKey,
      apiUrl: 'https://api.groq.com/openai/v1',
      models: [
        process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
        'llama-3.1-8b-instant',
      ].filter(Boolean),
    };
  }

  const geminiKey = cleanEnvSecret(process.env.GEMINI_API_KEY);
  if (geminiKey) {
    return {
      provider: 'gemini',
      apiKey: geminiKey,
      apiUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      models: [
        process.env.GEMINI_MODEL || 'gemini-2.5-flash',
        'gemini-2.0-flash',
      ].filter(Boolean),
    };
  }

  const apiKey = cleanEnvSecret(process.env.OPENROUTER_API_KEY || process.env.NVIDIA_API_KEY);
  const isOR = apiKey.startsWith('sk-or-') || Boolean(process.env.OPENROUTER_API_KEY);
  const apiUrl =
    process.env.NVIDIA_API_URL ||
    (isOR ? 'https://openrouter.ai/api/v1' : 'https://integrate.api.nvidia.com/v1');

  if (isOR) {
    const envModel = process.env.OPENROUTER_MODEL || process.env.NVIDIA_MODEL;
    // Avoid pinning the tiny 2.6B model as sole primary; prefer live verified free models + openrouter/free router
    const preferredEnvModel =
      envModel && envModel !== 'liquid/lfm-2.5-2.6b:free' ? envModel : null;

    const list = [
      'inclusionai/ling-3.2-flash:free',
      'baidu/ernie-5.5-flash-preview:free',
      'openrouter/free',
      preferredEnvModel,
      'google/gemma-4-26b-a4b-it:free',
      'nvidia/nemotron-3.5-lightning:free',
    ].filter(Boolean);

    return {
      provider: 'openrouter',
      apiKey,
      apiUrl,
      models: [...new Set(list)],
    };
  }

  return {
    provider: 'nvidia',
    apiKey,
    apiUrl,
    models: [
      process.env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-lightning-30b-a3b',
      'meta/llama-3.3-70b-instruct',
    ],
  };
};

/**
 * Races top candidate models in parallel via Promise.any for minimal latency.
 */
const raceChatCompletion = async ({
  systemPrompt,
  userPrompt,
  max_tokens = 900,
  temperature = 0.2,
  timeoutMs = 8000,
  jsonMode = false,
  transform = null,
}) => {
  const { apiKey, apiUrl, models: candidateModels } = getProviderConfig();

  if (!apiKey) {
    throw new Error('AI API key not configured');
  }

  const callSingleModel = async (model, useJsonFormat) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const payload = {
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        max_tokens,
        temperature,
        stream: false,
      };

      if (useJsonFormat) {
        payload.response_format = { type: 'json_object' };
      }

      const response = await fetch(`${apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'HTTP-Referer': 'https://syncora.app',
          'X-Title': 'Syncora',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorText = await response.text();
        if (useJsonFormat && response.status === 400 && /response_format|json_object/i.test(errorText)) {
          return callSingleModel(model, false);
        }
        throw new Error(`Model ${model} returned ${response.status}: ${errorText.slice(0, 120)}`);
      }

      const data = await response.json();
      const rawAnswer = data.choices?.[0]?.message?.content || '';
      if (!rawAnswer) {
        throw new Error(`Model ${model} returned empty content`);
      }

      if (typeof transform === 'function') {
        const transformed = transform(rawAnswer);
        if (!transformed) {
          throw new Error(`Model ${model} returned invalid transformed output`);
        }
        return transformed;
      }

      return rawAnswer;
    } finally {
      clearTimeout(timeoutId);
    }
  };

  const primaryBatch = candidateModels.slice(0, 3);
  const secondaryBatch = candidateModels.slice(3);

  try {
    return await Promise.any(primaryBatch.map((model) => callSingleModel(model, jsonMode)));
  } catch (primaryErr) {
    if (secondaryBatch.length > 0) {
      try {
        return await Promise.any(secondaryBatch.map((model) => callSingleModel(model, jsonMode)));
      } catch (secondaryErr) {
        const msg = secondaryErr?.errors?.map((e) => e.message).join(' | ') || secondaryErr.message;
        throw new Error(`All AI models unavailable (${msg})`);
      }
    }
    const msg = primaryErr?.errors?.map((e) => e.message).join(' | ') || primaryErr.message;
    throw new Error(`All AI models unavailable (${msg})`);
  }
};

module.exports = {
  getProviderConfig,
  raceChatCompletion,
};
