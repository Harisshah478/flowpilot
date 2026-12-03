/**
 * Safe condition evaluation for workflow branches. No eval(): a condition is a
 * structured {field, op, value} triple, optionally combined with all/any.
 */
export type Op = '>' | '>=' | '<' | '<=' | '==' | '!=' | 'contains' | 'exists' | 'not_exists';
export const OPS: Op[] = ['>', '>=', '<', '<=', '==', '!=', 'contains', 'exists', 'not_exists'];

export interface Rule {
  field: string;
  op: Op;
  value?: unknown;
}

export interface ConditionSpec {
  rules?: Rule[];
  match?: 'all' | 'any';
  // single-rule shorthand used by the builder UI
  field?: string;
  op?: Op;
  value?: unknown;
}

/** Reads a dotted path like "document.totalAmount" from the instance context. */
export function getPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<any>((acc, key) => (acc == null ? undefined : acc[key]), obj);
}

const toNum = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.replace(/,/g, '')) : NaN);

export function evaluateRule(rule: Rule, ctx: unknown): boolean {
  const left = getPath(ctx, rule.field);
  switch (rule.op) {
    case 'exists':
      return left !== undefined && left !== null && left !== '';
    case 'not_exists':
      return left === undefined || left === null || left === '';
    case 'contains':
      return String(left ?? '').toLowerCase().includes(String(rule.value ?? '').toLowerCase());
    case '==':
    case '!=': {
      const ln = toNum(left);
      const rn = toNum(rule.value);
      const eq = !Number.isNaN(ln) && !Number.isNaN(rn) ? ln === rn : String(left ?? '').toLowerCase() === String(rule.value ?? '').toLowerCase();
      return rule.op === '==' ? eq : !eq;
    }
    default: {
      const ln = toNum(left);
      const rn = toNum(rule.value);
      if (Number.isNaN(ln) || Number.isNaN(rn)) return false;
      if (rule.op === '>') return ln > rn;
      if (rule.op === '>=') return ln >= rn;
      if (rule.op === '<') return ln < rn;
      return ln <= rn;
    }
  }
}

export function evaluateCondition(spec: ConditionSpec, ctx: unknown): boolean {
  const rules: Rule[] = spec.rules?.length ? spec.rules : spec.field && spec.op ? [{ field: spec.field, op: spec.op, value: spec.value }] : [];
  if (!rules.length) return false;
  return spec.match === 'any' ? rules.some((r) => evaluateRule(r, ctx)) : rules.every((r) => evaluateRule(r, ctx));
}

/** Replaces {{path}} placeholders in titles/messages with context values. */
export function interpolate(template: string | undefined, ctx: unknown): string {
  return (template ?? '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, p) => {
    const v = getPath(ctx, p);
    if (typeof v === 'number') return v.toLocaleString('en-PK');
    return v == null ? '' : String(v);
  });
}
