const nf = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const n0 = (v: number) => nf.format(Math.round(v));
export const n1 = (v: number) => nf1.format(v);
export const n2 = (v: number) => nf2.format(v);
export const kg = (v: number) => (Math.abs(v) < 10 ? `${nf1.format(v)} kg` : `${nf.format(Math.round(v))} kg`);
export const t1 = (v: number) => `${nf1.format(v / 1000)} t`;
export const m1 = (mm: number) => `${(mm / 1000).toFixed(1)} m`;
export const mm = (v: number) => `${nf.format(Math.round(v))} mm`;
export const dims = (a: number, b: number, c?: number) => [a, b, c].filter((x) => x !== undefined).map((x) => nf.format(Math.round(x!))).join(' × ');
export const pct = (v: number) => `${Math.round(v * 100)}%`;
export const plural = (n: number, one: string, many = `${one}s`) => `${nf.format(n)} ${n === 1 ? one : many}`;

/** Line colours for the stacks: Google's own, distinct and clear. */
const HUES = ['#4285f4', '#34a853', '#fbbc04', '#ea4335', '#a142f4', '#24c1e0', '#fa7b17', '#f439a0', '#1a73e8', '#188038', '#e37400', '#c5221f'];
export const lineColor = (index: number) => HUES[index % HUES.length];

const hex = (h: number, s: number, l: number) => {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
};

/**
 * A colour for each of `count` gasket sizes, numbered largest first: the calm hues while they last, beyond that hues
 * a golden angle apart (and three shades), so sizes next to each other in the order, a gasket and those nested in
 * it, never look alike.
 */
export const sizeColor = (index: number, count: number) => (count <= HUES.length ? HUES[index] : hex((212 + index * 137.508) % 360, 0.72, [0.52, 0.62, 0.42][index % 3]));
