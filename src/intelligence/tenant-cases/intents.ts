/**
 * Words that start or steer a tenant case, matched in code (no model).
 *
 * A question about the rules ("how much notice do I need?") is not a move-out:
 * only a tenant saying they are leaving opens one. The lease agent keeps the
 * questions.
 */

const MOVE_OUT_EN =
  /\b(?:(?:i'?m|i am|we'?re|we are|i'?ll be|we'?ll be|i will be|we will be)\s+(?:moving out|leaving|giving (?:my |our |you )?notice|breaking (?:my |our |the )?lease)|(?:i|we)\s+(?:want|need|have|would like|'d like|plan|am planning|are planning|am going|are going)\s+to\s+(?:move out|leave (?:the (?:flat|apartment|house|room|place)|my room|early)|give (?:my |our |you )?notice|break (?:my |our |the )?lease|end (?:my |our |the )?(?:lease|tenancy|contract))|this is my notice|(?:i|we) give (?:you )?(?:my |our )?notice|(?:i'?m|we'?re|i am|we are) going to move out)\b/i;

const MOVE_OUT_ES =
  /\b(?:me voy a mudar|nos vamos a mudar|me mudo|nos mudamos|me voy del piso|nos vamos del piso|quiero dejar el (?:piso|apartamento|contrato)|dejo el (?:piso|apartamento)|doy (?:el )?preaviso|te doy (?:el )?preaviso|quiero irme|quiero rescindir el contrato)\b/i;

export function moveOutIntent(text: string): boolean {
  return MOVE_OUT_EN.test(text) || MOVE_OUT_ES.test(text);
}

const RENEW =
  /\b(?:renew(?:al|ing)?|re-?sign(?:ing)? (?:the |my |our )?(?:lease|contract)|extend (?:my |our |the )?(?:lease|tenancy|contract|stay)|stay (?:on|longer|another|for another)|another (?:year|12 months|6 months|six months|twelve months)|sign (?:again|another|a new lease)|renovar|renovaci[oó]n|prorrogar|pr[oó]rroga|quedarme|quedarnos|seguir (?:en el piso|viviendo aqu[ií]))\b/i;

export function renewalIntent(text: string): boolean {
  return RENEW.test(text);
}

/** "Will the rent go up?" style questions, kept as the tenant's question on the request. */
export function rentQuestion(text: string): boolean {
  return /\b(?:rent|alquiler|renta)\b[^.?!]{0,40}\b(?:go up|goes up|going up|increase|rise|change|same|next year|subir|sube|aumentar|aumenta|igual)\b/i.test(text)
    || /\b(?:how much|cu[aá]nto)\b[^.?!]{0,30}\b(?:rent|alquiler)\b/i.test(text);
}

const TERM_RE = /\b(\d{1,2}|six|twelve|eighteen|seis|doce)\s*(months?|mo|years?|yrs?|meses|a[nñ]os?)\b|\b(another|one more|otro)\s+(year|a[nñ]o)\b|\b(month[- ]to[- ]month|periodic|mes a mes)\b/i;

/** The term a tenant asked for, as they put it ("12 months", "another year"), or null. */
export function termWanted(text: string): string | null {
  const m = TERM_RE.exec(text);
  return m ? m[0].trim().slice(0, 200) : null;
}

export function cancelIntent(text: string): boolean {
  return /\b(?:never ?mind|changed (?:my|our) minds?|not (?:moving|leaving) (?:out )?(?:after all|anymore)|(?:i'?m|we'?re) staying(?: after all)?|cancel (?:that|it|my notice)|ya no me (?:voy|mudo)|ya no nos (?:vamos|mudamos)|cambi[eé] de (?:idea|opini[oó]n)|me quedo)\b/i.test(text);
}

/** "Any update?" about something already passed on. */
export function updateQuestion(text: string): boolean {
  return /\b(?:any (?:update|news|word)|heard (?:anything|back)|what'?s (?:happening|the status) with|where are we with|status of my|alguna novedad|hay novedades|sabes algo|qu[eé] pas[oó] con)\b/i.test(text);
}
