export function logExtractEvent(logger, level, event, fields = {}, message = event) {
  const method = logger?.[level]
  if (typeof method !== 'function') return
  method.call(logger, {
    event,
    at: new Date().toISOString(),
    ...fields,
  }, message)
}

export function summarizeText(text) {
  const normalized = String(text ?? '').trim()
  return {
    chars: normalized.length,
    lines: normalized ? normalized.split('\n').filter(Boolean).length : 0,
  }
}

export function summarizeDraft(draft) {
  return {
    title: draft?.title ?? null,
    extractor: draft?.metadata?.extractor ?? null,
    ingredientCount: Array.isArray(draft?.ingredients) ? draft.ingredients.length : 0,
    stepCount: Array.isArray(draft?.steps) ? draft.steps.length : 0,
  }
}

export function summarizeError(error) {
  return {
    code: error?.code ?? null,
    name: error?.name ?? null,
    message: error?.message ?? String(error ?? ''),
  }
}
