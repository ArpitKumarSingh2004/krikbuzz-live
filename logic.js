export const BUCKETS = ['0-5','6-10','11+'];
export const bucketOf = r => r <= 5 ? 0 : r <= 10 ? 1 : 2;
export const points = (pick, runs) => [10,3,0][Math.abs(pick - bucketOf(runs))];
export const overs = legal => `${Math.floor(legal/6)}.${legal%6}`;
// Rejects model text containing any number that is not in the source data.
export function grounded(text, data) {
  const ok = new Set(JSON.stringify(data).match(/\d+(\.\d+)?/g));
  return !!text && text.length < 400 && !/fifty|hundred|century|twenty|thirty|forty/i.test(text)
    && (text.match(/\d+(\.\d+)?/g) || []).every(n => ok.has(n));
}
